//! The Gemini API (ADR-0037, ADR-0045). The teacher's own key is read from the OS credential store
//! for each job and only ever sent to Google's address, in a header.

use std::cell::Cell;
use std::io::{BufRead, BufReader, Read};
use std::time::Duration;

use serde_json::{Value, json};

use super::usage::Usage;
use super::{Ai, AiError, Heard};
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
    /// The model thinks before it answers, and can send short summaries of its thinking.
    pub thinking: bool,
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
                thinking: m["thinking"] == true,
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
    /// The newest thought summary, until it is passed on.
    thought: Option<String>,
    /// Paths of the files begun so far.
    files: Vec<String>,
    /// Where the search for the next file path goes on.
    scanned: usize,
    /// Google's count of tokens, sent with the pieces; the last one is the whole request's.
    usage: Option<Usage>,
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
        let meta = &event["usageMetadata"];
        if meta.is_object() {
            let n = |key: &str| u32::try_from(meta[key].as_u64().unwrap_or(0)).unwrap_or(u32::MAX);
            self.usage = Some(Usage {
                input: n("promptTokenCount"),
                cached: n("cachedContentTokenCount"),
                output: n("candidatesTokenCount"),
                thinking: n("thoughtsTokenCount"),
            });
        }
        let candidate = &event["candidates"][0];
        for part in candidate["content"]["parts"]
            .as_array()
            .into_iter()
            .flatten()
        {
            let text = part["text"].as_str().unwrap_or_default();
            if part["thought"] == true {
                if !text.trim().is_empty() {
                    self.thought = Some(text.to_owned());
                }
            } else {
                self.text += text;
            }
        }
        if let Some(reason) = candidate["finishReason"].as_str() {
            self.end = Some(reason.to_owned());
        }
        self.find_files();
        Ok(())
    }

    /// Finds each complete `"path": "..."` in the answer so far. Only for showing progress: the
    /// answer itself is read as JSON when it is whole.
    fn find_files(&mut self) {
        const KEY: &str = "\"path\"";
        while let Some(at) = self.text[self.scanned..].find(KEY) {
            let start = self.scanned + at;
            let rest = &self.text[start + KEY.len()..];
            let Some(open) = rest.find('"') else { return };
            if !rest[..open]
                .trim()
                .trim_start_matches(':')
                .trim()
                .is_empty()
            {
                self.scanned = start + KEY.len();
                continue;
            }
            let value = &rest[open + 1..];
            let Some(close) = value.find('"') else { return };
            self.files.push(value[..close].to_owned());
            self.scanned = start + KEY.len() + open + 1 + close + 1;
        }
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
    /// Whether to ask for thought summaries. Off for good once Google refuses them.
    thoughts: Cell<bool>,
    /// Whether light steps may ask for less thinking. Off for good once Google refuses it.
    light: Cell<bool>,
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
        let thoughts = Cell::new(model.thinking);
        let light = Cell::new(model.thinking && less_thinking(&model.name).is_some());
        Ok(Self {
            client: client()?,
            key,
            model,
            thoughts,
            light,
        })
    }
}

/// The setting that makes a thinking model think less, for the model families known to take
/// it. Gemini 3 takes a level, Gemini 2.5 a budget of thinking tokens.
fn less_thinking(name: &str) -> Option<(&'static str, Value)> {
    if name.starts_with("gemini-3") {
        Some(("thinkingLevel", json!("low")))
    } else if name.starts_with("gemini-2.5") {
        Some(("thinkingBudget", json!(1024)))
    } else {
        None
    }
}

fn request_body(
    system: &str,
    prompt: &str,
    max_output: u64,
    thoughts: bool,
    less: Option<(&str, Value)>,
) -> Value {
    let mut body = json!({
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
    });
    // Short summaries of the thinking show the teacher that the model is working. They do not
    // change the answer.
    if thoughts {
        body["generationConfig"]["thinkingConfig"]["includeThoughts"] = json!(true);
    }
    if let Some((setting, value)) = less {
        body["generationConfig"]["thinkingConfig"][setting] = value;
    }
    body
}

/// Puts PNG images, as base64, after the prompt.
fn add_images(body: &mut Value, images: &[String]) {
    if let Some(parts) = body["contents"][0]["parts"].as_array_mut() {
        parts.extend(
            images
                .iter()
                .map(|data| json!({ "inlineData": { "mimeType": "image/png", "data": data } })),
        );
    }
}

impl Ai for Gemini {
    fn model(&self) -> &str {
        &self.model.name
    }

    fn ask(
        &self,
        system: &str,
        prompt: &str,
        light: bool,
        images: &[String],
        progress: &mut dyn FnMut(Heard<'_>) -> bool,
    ) -> Result<String, AiError> {
        let url = format!(
            "{BASE}/models/{}:streamGenerateContent?alt=sse",
            self.model.name
        );
        let request = |thoughts: bool, light: bool| {
            let less = if light {
                less_thinking(&self.model.name)
            } else {
                None
            };
            let mut body = request_body(system, prompt, self.model.max_output, thoughts, less);
            add_images(&mut body, images);
            self.client
                .post(&url)
                .header(reqwest::header::CONTENT_TYPE, "application/json")
                .body(body.to_string())
        };
        let mut thoughts = self.thoughts.get();
        let mut light = light && self.light.get();
        let response = loop {
            match send(request(thoughts, light), &self.key) {
                Ok(response) => break response,
                // A model that does not take a setting: ask again without it. A refused request
                // uses no tokens. Without less thinking the answer is only dearer, never worse.
                Err(AiError::Other) if light => {
                    self.light.set(false);
                    light = false;
                }
                Err(AiError::Other) if thoughts => {
                    self.thoughts.set(false);
                    thoughts = false;
                }
                Err(e) => return Err(e),
            }
        };
        read_stream(BufReader::new(response.take(MAX_ANSWER_BYTES)), progress)
    }
}

fn read_stream(
    lines: impl BufRead,
    progress: &mut dyn FnMut(Heard<'_>) -> bool,
) -> Result<String, AiError> {
    let mut answer = Answer::default();
    let mut letters = 0;
    for line in lines.lines() {
        let line = line.map_err(|_| AiError::Network)?;
        let Some(event) = line.strip_prefix("data:") else {
            continue;
        };
        let before = answer.text.len();
        answer.add(&serde_json::from_str(event).map_err(|_| AiError::Network)?)?;
        letters += answer.text[before..].chars().count();
        let thought = answer.thought.take();
        let heard = Heard {
            letters,
            thought: thought.as_deref(),
            files: answer.files.len(),
            file: answer.files.last().map(String::as_str),
            usage: answer.usage,
        };
        if !progress(heard) {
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
            "data: {\"candidates\":[{\"content\":{\"parts\":[{\"text\":\":[]}\"}]},\"finishReason\":\"STOP\"}],\"usageMetadata\":{\"promptTokenCount\":900,\"cachedContentTokenCount\":600,\"candidatesTokenCount\":5,\"thoughtsTokenCount\":70,\"totalTokenCount\":975}}\n\n",
        );
        let mut seen = Vec::new();
        let mut used = None;
        let text = read_stream(stream.as_bytes(), &mut |h| {
            seen.push((h.letters, h.thought.map(str::to_owned)));
            used = h.usage;
            true
        })
        .unwrap();
        assert_eq!(
            used,
            Some(Usage {
                input: 900,
                cached: 600,
                output: 5,
                thinking: 70
            })
        );
        assert_eq!(text, "{\"files\":[]}");
        // The thought is passed on to show progress, but is not part of the answer.
        assert_eq!(
            seen,
            [(0, Some("hmm".to_owned())), (8, None), (text.len(), None)]
        );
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
    fn the_files_of_a_half_written_answer_are_counted() {
        let mut answer = Answer::default();
        let mut feed = |piece: &str| {
            let event = json!({"candidates": [{"content": {"parts": [{"text": piece}]}}]});
            answer.add(&event).unwrap();
            (answer.files.len(), answer.files.last().cloned())
        };
        assert_eq!(feed("{\"files\":[{\"pa"), (0, None));
        assert_eq!(feed("th\": \"course/a/lesso"), (0, None));
        assert_eq!(
            feed("n.md\",\"content\":\"no \\\"path\\\" here\"},"),
            (1, Some("course/a/lesson.md".to_owned()))
        );
        assert_eq!(
            feed("{\"path\":\"course/a/tasks.json\",\"content\":\"\"}]}"),
            (2, Some("course/a/tasks.json".to_owned()))
        );
    }

    #[test]
    fn light_steps_ask_known_thinking_models_to_think_less() {
        assert_eq!(
            less_thinking("gemini-3-flash-preview"),
            Some(("thinkingLevel", json!("low")))
        );
        assert_eq!(
            less_thinking("gemini-2.5-flash"),
            Some(("thinkingBudget", json!(1024)))
        );
        assert_eq!(less_thinking("gemini-2.0-flash"), None);
        let config = request_body("s", "p", 100, true, less_thinking("gemini-3-pro"))
            ["generationConfig"]["thinkingConfig"]
            .clone();
        assert_eq!(
            config,
            json!({"includeThoughts": true, "thinkingLevel": "low"})
        );
        let config =
            request_body("s", "p", 100, false, less_thinking("gemini-2.5-pro"))["generationConfig"]
                ["thinkingConfig"]
                .clone();
        assert_eq!(config, json!({"thinkingBudget": 1024}));
    }

    #[test]
    fn thought_summaries_are_asked_for_only_from_thinking_models() {
        let config =
            |thoughts| request_body("s", "p", 100, thoughts, None)["generationConfig"].clone();
        assert_eq!(
            config(true)["thinkingConfig"],
            json!({"includeThoughts": true})
        );
        assert!(config(false).get("thinkingConfig").is_none());
        let body = json!({"models": [
            {"name": "models/gemini-3-flash", "supportedGenerationMethods": ["generateContent"], "thinking": true},
            {"name": "models/gemini-2.0-flash", "supportedGenerationMethods": ["generateContent"]},
        ]});
        let thinking: Vec<bool> = read_models(&body).iter().map(|m| m.thinking).collect();
        assert_eq!(thinking, [true, false]);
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

    #[test]
    fn images_follow_the_prompt() {
        let mut body = request_body("s", "p", 100, false, None);
        add_images(&mut body, &["AAAA".to_owned()]);
        assert_eq!(
            body["contents"][0]["parts"],
            json!([{ "text": "p" }, { "inlineData": { "mimeType": "image/png", "data": "AAAA" } }])
        );
    }
}
