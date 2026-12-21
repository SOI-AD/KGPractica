//! The Gemini API (ADR-0037, ADR-0045). The teacher's own key is read from the OS credential store
//! for each job and only ever sent to Google's address, in a header.

use std::io::{BufRead, BufReader, Read};
use std::time::Duration;

use serde_json::{Value, json};

use super::{Ai, AiError};
use crate::error::{AppError, AppResult, ErrorCode};

const BASE: &str = "https://generativelanguage.googleapis.com/v1beta";
const SERVICE: &str = "org.kgpractica.ai";
const ACCOUNT: &str = "gemini";
const MAX_ANSWER_BYTES: u64 = 16 * 1024 * 1024;
const MAX_ERROR_BYTES: u64 = 64 * 1024;

fn entry() -> AppResult<keyring::Entry> {
    keyring::Entry::new(SERVICE, ACCOUNT).map_err(|_| no_vault())
}

fn no_vault() -> AppError {
    AppError::new(
        ErrorCode::StorageUnavailable,
        "This computer’s secure password store could not be used, so the key was not saved.",
    )
}

pub fn saved_key() -> Option<String> {
    entry().ok()?.get_password().ok()
}

pub fn save_key(key: &str) -> AppResult<()> {
    entry()?.set_password(key).map_err(|_| no_vault())
}

pub fn forget_key() -> AppResult<()> {
    match entry()?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(_) => Err(AppError::new(
            ErrorCode::StorageUnavailable,
            "The key could not be removed from this computer’s secure password store.",
        )),
    }
}

/// Only what can be a key, so that nothing else ends up in the request header.
pub fn check_key(key: &str) -> AppResult<String> {
    let key = key.trim();
    let shape = |b: u8| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.');
    if (20..=300).contains(&key.len()) && key.bytes().all(shape) {
        Ok(key.to_owned())
    } else {
        Err(AppError::new(
            ErrorCode::InvalidArgument,
            "That does not look like a Gemini key. Copy the whole key and paste it again.",
        ))
    }
}

/// A model name that is safe inside an address.
pub fn is_model(name: &str) -> bool {
    name.len() <= 80
        && name.starts_with("gemini-")
        && name
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'-' | b'.'))
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Model {
    pub name: String,
    pub max_output: u64,
}

/// Models for other jobs. They cannot write a course.
const NOT_FOR_TEXT: &[&str] = &[
    "image",
    "tts",
    "audio",
    "live",
    "embedding",
    "robotics",
    "computer",
    "transcribe",
    "omni",
];

/// `(3.5, is it a plain Flash)`: newer first, and Flash before Lite and Pro, because every key can
/// use Flash and it writes better than Lite.
fn rank(name: &str) -> (bool, bool, Vec<u32>) {
    let rest = name.trim_start_matches("gemini-");
    let version = rest
        .split('-')
        .next()
        .unwrap_or_default()
        .split('.')
        .map(|n| n.parse().unwrap_or(0))
        .collect();
    let released = !["preview", "exp", "latest"]
        .iter()
        .any(|w| rest.contains(w));
    (
        released,
        rest.contains("flash") && !rest.contains("lite"),
        version,
    )
}

/// The usable models in Google's list, best default first.
fn read_models(body: &Value) -> Vec<Model> {
    let mut out: Vec<Model> = body["models"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|m| {
            m["supportedGenerationMethods"]
                .as_array()
                .is_some_and(|a| a.iter().any(|v| v == "generateContent"))
        })
        .filter_map(|m| {
            let name = m["name"].as_str()?.strip_prefix("models/")?;
            (is_model(name) && !NOT_FOR_TEXT.iter().any(|w| name.contains(w))).then(|| Model {
                name: name.to_owned(),
                max_output: m["outputTokenLimit"].as_u64().unwrap_or(8192),
            })
        })
        .collect();
    out.sort_by(|a, b| rank(&b.name).cmp(&rank(&a.name)).then(a.name.cmp(&b.name)));
    out
}

/// Google's error answer. The body never reaches the teacher or the log as it is.
fn read_error(status: u16, body: &Value) -> AiError {
    let e = &body["error"];
    let message = e["message"].as_str().unwrap_or_default().to_lowercase();
    let code = e["code"].as_str().unwrap_or_default();
    let details = || e["details"].as_array().into_iter().flatten();
    if status == 401
        || code == "authentication"
        || details().any(|d| d["reason"] == "API_KEY_INVALID")
        || message.contains("api key not valid")
    {
        return AiError::BadKey;
    }
    match status {
        402 => AiError::NoCredit,
        403 => AiError::Refused,
        404 => AiError::NoModel,
        429 => {
            let quotas: Vec<&Value> = details()
                .flat_map(|d| d["violations"].as_array().into_iter().flatten())
                .collect();
            // A limit of zero: the plan does not include this model at all.
            if quotas.iter().any(|q| q["quotaValue"] == "0") || message.contains("limit: 0") {
                return AiError::NoModel;
            }
            let daily = code == "quota_exceeded"
                || quotas.iter().any(|q| {
                    q["quotaId"]
                        .as_str()
                        .is_some_and(|id| id.contains("PerDay"))
                });
            if daily {
                return AiError::DayLimit;
            }
            let wait = details()
                .find_map(|d| d["retryDelay"].as_str())
                .and_then(|s| s.trim_end_matches('s').parse::<f64>().ok())
                .map_or(60, |s| s.clamp(1.0, 3600.0).ceil() as u64);
            AiError::Busy(wait)
        }
        500..=599 => AiError::Busy(20),
        _ => AiError::Other,
    }
}

/// Collects one streamed answer. `Some` when the stream says how it ended.
#[derive(Default)]
struct Answer {
    text: String,
    end: Option<String>,
    blocked: bool,
}

impl Answer {
    fn add(&mut self, event: &Value) -> Result<(), AiError> {
        if event.get("error").is_some() {
            let status = event["error"]["code"].as_u64().unwrap_or(500);
            return Err(read_error(u16::try_from(status).unwrap_or(500), event));
        }
        if event["promptFeedback"]["blockReason"].is_string() {
            self.blocked = true;
        }
        let candidate = &event["candidates"][0];
        for part in candidate["content"]["parts"]
            .as_array()
            .into_iter()
            .flatten()
        {
            if part["thought"] != true {
                self.text += part["text"].as_str().unwrap_or_default();
            }
        }
        if let Some(reason) = candidate["finishReason"].as_str() {
            self.end = Some(reason.to_owned());
        }
        Ok(())
    }

    fn finish(self) -> Result<String, AiError> {
        if self.blocked {
            return Err(AiError::Blocked);
        }
        match self.end.as_deref() {
            Some("STOP") => Ok(self.text),
            Some("MAX_TOKENS" | "CONTINUATION") => Err(AiError::TooLong),
            Some(
                "SAFETY" | "RECITATION" | "BLOCKLIST" | "PROHIBITED_CONTENT" | "SPII" | "LANGUAGE",
            ) => Err(AiError::Blocked),
            Some(_) => Err(AiError::Other),
            // The connection ended before the answer did.
            None => Err(AiError::Network),
        }
    }
}

pub struct Gemini {
    client: reqwest::blocking::Client,
    key: String,
    model: Model,
}

fn client() -> Result<reqwest::blocking::Client, AiError> {
    #[allow(deprecated)]
    let provider = rustls::crypto::ring::default_provider();
    let _ = provider.install_default();
    reqwest::blocking::Client::builder()
        .https_only(true)
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(20))
        // A model may think for minutes before the first word.
        .timeout(Duration::from_secs(600))
        .user_agent(concat!("KGPractica/", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|_| AiError::Other)
}

fn send(
    request: reqwest::blocking::RequestBuilder,
    key: &str,
) -> Result<reqwest::blocking::Response, AiError> {
    let mut value = reqwest::header::HeaderValue::from_str(key).map_err(|_| AiError::BadKey)?;
    value.set_sensitive(true);
    let response = request
        .header("x-goog-api-key", value)
        .send()
        .map_err(|_| AiError::Network)?;
    let status = response.status().as_u16();
    if status == 200 {
        return Ok(response);
    }
    let mut text = String::new();
    let _ = response.take(MAX_ERROR_BYTES).read_to_string(&mut text);
    Err(read_error(
        status,
        &serde_json::from_str(&text).unwrap_or(Value::Null),
    ))
}

/// Lists the models this key can see, which also proves that the key works.
pub fn models(key: &str) -> Result<Vec<Model>, AiError> {
    let response = send(client()?.get(format!("{BASE}/models?pageSize=1000")), key)?;
    let mut text = String::new();
    response
        .take(MAX_ANSWER_BYTES)
        .read_to_string(&mut text)
        .map_err(|_| AiError::Network)?;
    let models = read_models(&serde_json::from_str(&text).map_err(|_| AiError::Other)?);
    if models.is_empty() {
        return Err(AiError::NoModel);
    }
    Ok(models)
}

impl Gemini {
    pub fn new(key: String, model: Model) -> Result<Self, AiError> {
        Ok(Self {
            client: client()?,
            key,
            model,
        })
    }
}

fn request_body(system: &str, prompt: &str, max_output: u64) -> Value {
    json!({
        "systemInstruction": { "parts": [{ "text": system }] },
        "contents": [{ "role": "user", "parts": [{ "text": prompt }] }],
        "generationConfig": {
            "maxOutputTokens": max_output,
            "responseMimeType": "application/json",
            "responseJsonSchema": {
                "type": "object",
                "properties": {
                    "files": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "properties": {
                                "path": { "type": "string" },
                                "content": { "type": "string", "description": "The whole file." }
                            },
                            "required": ["path", "content"]
                        }
                    },
                    "notes": { "type": "string", "description": "What the teacher should check." }
                },
                "required": ["files", "notes"]
            }
        }
    })
}

impl Ai for Gemini {
    fn ask(
        &self,
        system: &str,
        prompt: &str,
        progress: &mut dyn FnMut(usize) -> bool,
    ) -> Result<String, AiError> {
        let url = format!(
            "{BASE}/models/{}:streamGenerateContent?alt=sse",
            self.model.name
        );
        let request = self
            .client
            .post(url)
            .header(reqwest::header::CONTENT_TYPE, "application/json")
            .body(request_body(system, prompt, self.model.max_output).to_string());
        let response = send(request, &self.key)?;
        read_stream(BufReader::new(response.take(MAX_ANSWER_BYTES)), progress)
    }
}

fn read_stream(
    lines: impl BufRead,
    progress: &mut dyn FnMut(usize) -> bool,
) -> Result<String, AiError> {
    let mut answer = Answer::default();
    for line in lines.lines() {
        let line = line.map_err(|_| AiError::Network)?;
        if let Some(event) = line.strip_prefix("data:") {
            answer.add(&serde_json::from_str(event).map_err(|_| AiError::Network)?)?;
        }
        if !progress(answer.text.chars().count()) {
            return Err(AiError::Stopped);
        }
    }
    answer.finish()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_streamed_answer_is_joined_without_the_models_thoughts() {
        let stream = concat!(
            "data: {\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"hmm\",\"thought\":true}]}}]}\r\n\r\n",
            "data: {\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"{\\\"files\\\"\"}]}}]}\n\n",
            "data: {\"candidates\":[{\"content\":{\"parts\":[{\"text\":\":[]}\"}]},\"finishReason\":\"STOP\"}]}\n\n",
        );
        let text = read_stream(stream.as_bytes(), &mut |_| true).unwrap();
        assert_eq!(text, "{\"files\":[]}");
        assert_eq!(
            read_stream(stream.as_bytes(), &mut |_| false),
            Err(AiError::Stopped)
        );
        // Cut off before the end.
        let cut = &stream[..stream.rfind("data:").unwrap()];
        assert_eq!(
            read_stream(cut.as_bytes(), &mut |_| true),
            Err(AiError::Network)
        );
        for (reason, error) in [
            ("MAX_TOKENS", AiError::TooLong),
            ("RECITATION", AiError::Blocked),
            ("OTHER", AiError::Other),
        ] {
            let s = format!("data: {{\"candidates\":[{{\"finishReason\":\"{reason}\"}}]}}\n");
            assert_eq!(read_stream(s.as_bytes(), &mut |_| true), Err(error));
        }
        let blocked = "data: {\"promptFeedback\":{\"blockReason\":\"SAFETY\"}}\n";
        assert_eq!(
            read_stream(blocked.as_bytes(), &mut |_| true),
            Err(AiError::Blocked)
        );
    }

    #[test]
    fn errors_say_what_to_do() {
        // Google's real answer to a wrong key, 2026-12-21.
        let bad = json!({"error": {"code": 400, "message": "API key not valid. Please pass a valid API key.",
            "status": "INVALID_ARGUMENT", "details": [{"reason": "API_KEY_INVALID"}]}});
        assert_eq!(read_error(400, &bad), AiError::BadKey);
        let quota = |id: &str, value: &str| {
            json!({"error": {"code": 429, "message": "Quota exceeded", "details": [
                {"violations": [{"quotaId": id, "quotaValue": value}]}, {"retryDelay": "12.3s"}]}})
        };
        let minute = "GenerateRequestsPerMinutePerProjectPerModel-FreeTier";
        let day = "GenerateRequestsPerDayPerProjectPerModel-FreeTier";
        assert_eq!(read_error(429, &quota(minute, "5")), AiError::Busy(13));
        assert_eq!(read_error(429, &quota(day, "20")), AiError::DayLimit);
        assert_eq!(read_error(429, &quota(day, "0")), AiError::NoModel);
        // The documented short form.
        let short = |code: &str| json!({"error": {"code": code, "message": "x"}});
        assert_eq!(read_error(429, &short("quota_exceeded")), AiError::DayLimit);
        assert_eq!(
            read_error(429, &short("rate_limit_exceeded")),
            AiError::Busy(60)
        );
        assert_eq!(read_error(403, &Value::Null), AiError::Refused);
        assert_eq!(read_error(404, &Value::Null), AiError::NoModel);
        assert_eq!(read_error(503, &Value::Null), AiError::Busy(20));
        assert_eq!(read_error(400, &Value::Null), AiError::Other);
    }

    #[test]
    fn the_newest_released_flash_model_is_the_default() {
        let m = |name: &str, method: &str| {
            json!({"name": format!("models/{name}"), "outputTokenLimit": 65536,
                "supportedGenerationMethods": [method]})
        };
        let body = json!({"models": [
            m("gemini-2.5-flash", "generateContent"),
            m("gemini-3.10-flash", "generateContent"),
            m("gemini-3.8-flash", "generateContent"),
            m("gemini-4-flash-preview", "generateContent"),
            m("gemini-3.8-flash-lite", "generateContent"),
            m("gemini-3.8-live", "generateContent"),
            m("gemini-3.1-flash-image", "generateContent"),
            m("gemini-embedding-1", "embedContent"),
            m("gemma-4", "generateContent"),
            m("gemini-x/../../files", "generateContent"),
        ]});
        let names: Vec<String> = read_models(&body).into_iter().map(|m| m.name).collect();
        assert_eq!(
            names,
            [
                "gemini-3.10-flash",
                "gemini-3.8-flash",
                "gemini-2.5-flash",
                "gemini-3.8-flash-lite",
                "gemini-4-flash-preview"
            ]
        );
    }

    #[test]
    fn a_key_is_checked_before_it_is_used() {
        assert_eq!(
            check_key(&format!(" {} \n", "A".repeat(39))).unwrap().len(),
            39
        );
        for bad in [
            "",
            "short",
            &format!("{}\r\nHost: x", "A".repeat(39)),
            &"ā".repeat(39),
        ] {
            assert!(check_key(bad).is_err());
        }
    }
}
