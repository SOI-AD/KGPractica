//! Sharing a course's student work with co-trainers (ADR-0034).
//!
//! Students' apps encrypt checkpoint logs and protected work to the course's `trainer_recipients`.
//! Sharing a course with a co-trainer therefore means adding their public teaching key to the
//! manifest and publishing a new course version that students update to.
//!
//! * Each trainer publishes their public key once, on an explicit click, to a public
//!   `kgpractica-keys` repository in their own GitHub account (`teaching.pub`, one `age1…` key
//!   per line). Only public keys ever leave the device.
//! * The course owner looks a co-trainer up by GitHub username, and the app commits the new
//!   recipient list, a `trainers.json` that maps keys to people, and a patch version bump in one
//!   commit, then tags the release when the course follows release tags.
//!
//! Removing a co-trainer only stops *new* work being readable for them: what they could already
//! decrypt stays readable to them.
use crate::{
    error::{AppError, AppResult, ErrorCode},
    services::{
        github::{self, Body, GitHubHttp, HttpGitHub, Method},
        teaching_keys,
    },
    state::AppState,
};
use base64::{Engine, engine::general_purpose::STANDARD};
use serde::Serialize;
use serde_json::{Value, json};
use std::str::FromStr;
use tauri::State;
use ts_rs::TS;

/// The public repository each trainer publishes their keys to.
pub const KEYS_REPO: &str = "kgpractica-keys";
const KEYS_FILE: &str = "teaching.pub";
/// The teacher's name and department (ADR-0048), so course owners know who they share with.
/// Never the employee ID.
const TEACHER_FILE: &str = "teacher.json";
/// Maps the course's recipients to GitHub accounts. Public: logins and public keys only.
pub const TRAINERS_FILE: &str = "trainers.json";
const TRAINERS_FORMAT: &str = "kgpractica-trainers-v1";
/// Where the SOI-AD organization key is published (also read by `protect.mjs`).
const ORG_CONFIG: &str =
    "https://api.github.com/repos/SOI-AD/KGPractica/contents/config.json?ref=kgpractica-analytics";
const MAX_RECIPIENTS: usize = 10;
const MAX_KEYS_PER_TRAINER: usize = 5;
const MAX_TEXT: usize = 262_144;

// ---------------------------------------------------------------------------------------------
// IPC types

#[derive(Serialize, TS, Debug, Clone, PartialEq)]
#[ts(export)]
pub struct Person {
    pub login: String,
    #[ts(type = "number")]
    pub github_id: u64,
    pub name: Option<String>,
}

#[derive(Serialize, TS, Debug, Clone)]
#[ts(export)]
pub struct KeyPublication {
    pub login: String,
    /// This device's key is in the trainer's public `kgpractica-keys` repository.
    pub published: bool,
    pub url: String,
}

#[derive(Serialize, TS, Debug, Clone)]
#[ts(export)]
pub struct TrainerLookup {
    pub person: Person,
    /// The trainer's published public keys; empty when they have not published any yet.
    pub recipients: Vec<String>,
    /// The name and department the teacher published with their keys, if any (ADR-0048).
    pub teacher: Option<crate::services::sender::Sender>,
}

#[derive(Serialize, TS, Debug, Clone)]
#[ts(export)]
pub struct AccessEntry {
    /// Absent for a key that no GitHub account is linked to (for example the organization key).
    pub person: Option<Person>,
    pub recipients: Vec<String>,
    /// `you`, `trainer`, `organization` or `unknown`.
    pub role: String,
    pub added_at: Option<String>,
}

#[derive(Serialize, TS, Debug, Clone)]
#[ts(export)]
pub struct CourseSharing {
    pub repository: String,
    pub title: String,
    pub version: String,
    pub entries: Vec<AccessEntry>,
    /// The signed-in account can publish to the course.
    pub can_edit: bool,
    /// Why sharing cannot be changed from the app right now, in plain words.
    pub blocked: Option<String>,
    pub follows_release: bool,
}

#[derive(Serialize, TS, Debug, Clone)]
#[ts(export)]
pub struct SharingChange {
    pub version: String,
    /// The release tag created, when the course follows release tags.
    pub tag: Option<String>,
}

// ---------------------------------------------------------------------------------------------
// Errors and validation

pub(super) fn network() -> AppError {
    AppError::new(
        ErrorCode::Network,
        "GitHub could not finish the request. Check your connection and try again.",
    )
}
fn invalid(what: &str) -> AppError {
    AppError::new(ErrorCode::InvalidArgument, format!("Choose a valid {what}"))
}
fn refused(message: &str) -> AppError {
    AppError::new(ErrorCode::VerificationFailed, message)
}

pub fn valid_login(login: &str) -> bool {
    !login.is_empty()
        && login.len() <= 39
        && !login.starts_with('-')
        && !login.ends_with('-')
        && !login.contains("--")
        && login
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

fn valid_repo(full: &str) -> Option<(&str, &str)> {
    let (owner, name) = full.split_once('/')?;
    let name_ok = !name.is_empty()
        && name.len() <= 100
        && name != "."
        && name != ".."
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b));
    (valid_login(owner) && name_ok).then_some((owner, name))
}

/// A valid `age1…` X25519 recipient.
#[allow(deprecated)] // the age crate deprecates X25519 only in favour of post-quantum keys
pub fn valid_recipient(s: &str) -> bool {
    s.len() == 62 && s.starts_with("age1") && age::x25519::Recipient::from_str(s).is_ok()
}

fn content_path(p: &str) -> bool {
    !p.is_empty()
        && p.len() <= 200
        && !p.starts_with('/')
        && p.split('/')
            .all(|part| !part.is_empty() && part != "." && part != "..")
        && p.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-_./".contains(&b))
}

// ---------------------------------------------------------------------------------------------
// GitHub REST

pub(super) struct Rest<'a> {
    pub(super) http: &'a dyn GitHubHttp,
    pub(super) token: &'a str,
}

impl Rest<'_> {
    pub(super) fn call(
        &self,
        method: Method,
        path: &str,
        body: Option<Value>,
    ) -> AppResult<(u16, Value)> {
        let url = if path.starts_with("https://") {
            path.to_owned()
        } else {
            format!("https://api.github.com{path}")
        };
        let r = self
            .http
            .request(method, &url, Some(self.token), body.map(Body::Json))?;
        Ok((r.status, r.body))
    }

    pub(super) fn get(&self, path: &str) -> AppResult<Option<Value>> {
        match self.call(Method::Get, path, None)? {
            (200, body) => Ok(Some(body)),
            (404, _) => Ok(None),
            _ => Err(network()),
        }
    }

    /// A text file at a commit, with its blob SHA; `None` when it does not exist.
    pub(super) fn file(&self, repo: &str, path: &str, commit: &str) -> AppResult<Option<String>> {
        let Some(body) = self.get(&format!("/repos/{repo}/contents/{path}?ref={commit}"))? else {
            return Ok(None);
        };
        if body["type"] != "file" || body["encoding"] != "base64" {
            return Err(AppError::new(
                ErrorCode::ContentInvalid,
                format!("{path} in the course could not be read."),
            ));
        }
        let bytes = STANDARD
            .decode(body["content"].as_str().unwrap_or("").replace('\n', ""))
            .ok()
            .filter(|b| b.len() <= MAX_TEXT)
            .ok_or_else(network)?;
        String::from_utf8(bytes).map(Some).map_err(|_| network())
    }

    pub(super) fn head(&self, repo: &str, branch: &str) -> AppResult<String> {
        let body = self
            .get(&format!("/repos/{repo}/git/ref/heads/{branch}"))?
            .ok_or_else(network)?;
        sha(&body["object"]["sha"]).ok_or_else(network)
    }

    /// One commit with the given files on top of `parent`, then moves `branch` to it.
    pub(super) fn commit(
        &self,
        repo: &str,
        branch: &str,
        parent: &str,
        files: &[(&str, String)],
        message: &str,
    ) -> AppResult<String> {
        let (status, base) = self.call(
            Method::Get,
            &format!("/repos/{repo}/git/commits/{parent}"),
            None,
        )?;
        let base_tree = (status == 200)
            .then(|| sha(&base["tree"]["sha"]))
            .flatten()
            .ok_or_else(network)?;
        let tree: Vec<Value> = files
            .iter()
            .map(|(path, content)| json!({"path": path, "mode": "100644", "type": "blob", "content": content}))
            .collect();
        let (status, tree) = self.call(
            Method::Post,
            &format!("/repos/{repo}/git/trees"),
            Some(json!({"base_tree": base_tree, "tree": tree})),
        )?;
        let tree = (status == 201)
            .then(|| sha(&tree["sha"]))
            .flatten()
            .ok_or_else(write_refused)?;
        let (status, commit) = self.call(
            Method::Post,
            &format!("/repos/{repo}/git/commits"),
            Some(json!({"message": message, "tree": tree, "parents": [parent]})),
        )?;
        let commit = (status == 201)
            .then(|| sha(&commit["sha"]))
            .flatten()
            .ok_or_else(write_refused)?;
        let (status, _) = self.call(
            Method::Patch,
            &format!("/repos/{repo}/git/refs/heads/{branch}"),
            Some(json!({"sha": commit, "force": false})),
        )?;
        match status {
            200 => Ok(commit),
            422 | 409 => Err(AppError::new(
                ErrorCode::VerificationFailed,
                "GitHub refused the update: the course changed meanwhile, or its main branch is protected. Reload and try again, or change trainer_recipients by hand.",
            )),
            _ => Err(write_refused()),
        }
    }
}

fn write_refused() -> AppError {
    refused("GitHub did not accept the change. You need write access to the course repository.")
}

fn sha(v: &Value) -> Option<String> {
    v.as_str()
        .filter(|s| s.len() == 40 && s.bytes().all(|b| b.is_ascii_hexdigit()))
        .map(str::to_owned)
}

fn connect(state: &AppState) -> AppResult<(String, github::Account)> {
    let token = state.github.token()?.ok_or_else(github::not_connected)?;
    let account = super::github::current_account(state)?.ok_or_else(github::not_connected)?;
    Ok((token, account))
}

fn person(rest: &Rest<'_>, login: &str) -> AppResult<Person> {
    if !valid_login(login) {
        return Err(invalid("GitHub username"));
    }
    let user = rest.get(&format!("/users/{login}"))?.ok_or_else(|| {
        AppError::new(
            ErrorCode::NotFound,
            format!("There is no GitHub account called {login}."),
        )
    })?;
    if user["type"] != "User" {
        return Err(refused(
            "Share with a person's GitHub account, not an organization.",
        ));
    }
    Ok(Person {
        login: user["login"]
            .as_str()
            .filter(|l| valid_login(l))
            .ok_or_else(network)?
            .to_owned(),
        github_id: user["id"].as_u64().ok_or_else(network)?,
        name: user["name"]
            .as_str()
            .map(str::trim)
            .filter(|n| !n.is_empty() && !n.chars().any(char::is_control))
            .map(|n| n.chars().take(80).collect()),
    })
}

/// Valid keys from a `teaching.pub` text, in order, without duplicates.
pub fn parse_keys(text: &str) -> Vec<String> {
    let mut keys: Vec<String> = vec![];
    for line in text.lines().map(str::trim) {
        if valid_recipient(line) && !keys.iter().any(|k| k == line) {
            keys.push(line.to_owned());
        }
        if keys.len() == MAX_KEYS_PER_TRAINER {
            break;
        }
    }
    keys
}

/// The keys `person` published, after checking the keys repository is theirs and not a fork.
fn published_keys(rest: &Rest<'_>, person: &Person) -> AppResult<Vec<String>> {
    Ok(published(rest, person)?.0)
}

/// A person's published keys and teacher details, from their own public, non-fork repository.
fn published(
    rest: &Rest<'_>,
    person: &Person,
) -> AppResult<(Vec<String>, Option<crate::services::sender::Sender>)> {
    let repo = format!("{}/{KEYS_REPO}", person.login);
    let Some(meta) = rest.get(&format!("/repos/{repo}"))? else {
        return Ok((vec![], None));
    };
    if meta["owner"]["id"].as_u64() != Some(person.github_id)
        || meta["fork"] != false
        || meta["private"] != false
    {
        return Ok((vec![], None));
    }
    let branch = meta["default_branch"].as_str().unwrap_or("main");
    if !valid_branch(branch) {
        return Ok((vec![], None));
    }
    let head = rest.head(&repo, branch)?;
    let keys = rest
        .file(&repo, KEYS_FILE, &head)?
        .map(|t| parse_keys(&t))
        .unwrap_or_default();
    let teacher = rest
        .file(&repo, TEACHER_FILE, &head)?
        .and_then(|t| teacher_of(&t));
    Ok((keys, teacher))
}

/// The teacher details in a published `teacher.json`, checked like anything else from GitHub.
fn teacher_of(text: &str) -> Option<crate::services::sender::Sender> {
    if text.len() > 4096 {
        return None;
    }
    let value: Value = serde_json::from_str(text).ok()?;
    let name = crate::services::profile::normalize_name(value["name"].as_str()?).ok()?;
    let department = match value["department"].as_str() {
        Some(d) if !d.is_empty() => crate::services::profile::normalize_department(d).ok()?,
        _ => String::new(),
    };
    Some(crate::services::sender::Sender { name, department })
}

fn teacher_file(teacher: &crate::services::sender::Sender) -> String {
    serde_json::to_string_pretty(&json!({
        "schema": 1,
        "name": teacher.name,
        "department": teacher.department,
    }))
    .unwrap_or_default()
        + "\n"
}

fn valid_branch(b: &str) -> bool {
    !b.is_empty()
        && b.len() <= 100
        && !b.contains("..")
        && b.bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"-_./".contains(&c))
}

// ---------------------------------------------------------------------------------------------
// Course files

/// What `trainers.json` records about one person.
#[derive(Debug, Clone, PartialEq)]
pub struct TrainerRecord {
    pub login: String,
    pub github_id: u64,
    pub recipients: Vec<String>,
    pub added_at: String,
}

pub fn parse_trainers(text: Option<&str>) -> Vec<TrainerRecord> {
    let Some(v) = text.and_then(|t| serde_json::from_str::<Value>(t).ok()) else {
        return vec![];
    };
    if v["format"] != TRAINERS_FORMAT {
        return vec![];
    }
    v["trainers"]
        .as_array()
        .into_iter()
        .flatten()
        .take(MAX_RECIPIENTS * 2)
        .filter_map(|t| {
            Some(TrainerRecord {
                login: t["login"].as_str().filter(|l| valid_login(l))?.to_owned(),
                github_id: t["github_id"].as_u64()?,
                recipients: t["recipients"]
                    .as_array()?
                    .iter()
                    .filter_map(Value::as_str)
                    .filter(|r| valid_recipient(r))
                    .map(str::to_owned)
                    .collect(),
                added_at: t["added_at"]
                    .as_str()
                    .unwrap_or("")
                    .chars()
                    .take(40)
                    .collect(),
            })
        })
        .collect()
}

pub fn trainers_text(list: &[TrainerRecord]) -> String {
    let trainers: Vec<Value> = list
        .iter()
        .map(|t| {
            json!({"login": t.login, "github_id": t.github_id, "recipients": t.recipients, "added_at": t.added_at})
        })
        .collect();
    let doc = json!({
        "format": TRAINERS_FORMAT,
        "about": "People whose public keys are in manifest.json trainer_recipients. Managed by KGPractica Teach → Share. Public keys only.",
        "trainers": trainers,
    });
    serde_json::to_string_pretty(&doc).unwrap_or_default() + "\n"
}

/// The next patch version above both `current` and every released version.
pub fn next_version(current: &str, released: &[semver::Version]) -> AppResult<String> {
    let mut v = semver::Version::parse(current)
        .ok()
        .filter(|v| v.pre.is_empty())
        .ok_or_else(|| {
            AppError::new(
                ErrorCode::ContentInvalid,
                "content_version in manifest.json is not a plain version like 1.2.3.",
            )
        })?;
    if let Some(max) = released.iter().max()
        && *max > v
    {
        v = max.clone();
    }
    v.patch += 1;
    v.build = semver::BuildMetadata::EMPTY;
    Ok(v.to_string())
}

/// Replaces the value of a top-level string field, keeping the rest of the file as written.
/// Verified by parsing: nothing else may change.
pub fn set_string(text: &str, key: &str, value: &str) -> AppResult<String> {
    let mut before: Value = serde_json::from_str(text).map_err(|_| bad_file())?;
    let old = before[key].as_str().ok_or_else(bad_file)?.to_owned();
    let needle = format!("\"{key}\"");
    let mut out = None;
    for (at, _) in text.match_indices(&needle) {
        let rest = &text[at + needle.len()..];
        let after_colon = rest.trim_start().strip_prefix(':').map(str::trim_start);
        let quoted = format!("\"{old}\"");
        if let Some(r) = after_colon
            && r.starts_with(&quoted)
        {
            let start = text.len() - r.len();
            let candidate = format!("{}\"{value}\"{}", &text[..start], &r[quoted.len()..]);
            before[key] = Value::String(value.to_owned());
            let parsed: Value = serde_json::from_str(&candidate).map_err(|_| bad_file())?;
            if parsed == before {
                out = Some(candidate);
                break;
            }
            before[key] = Value::String(old.clone());
        }
    }
    out.ok_or_else(bad_file)
}

/// Sets `trainer_recipients`, keeping the rest of the manifest as written.
pub fn set_recipients(text: &str, keys: &[String]) -> AppResult<String> {
    let mut expected: Value = serde_json::from_str(text).map_err(|_| bad_file())?;
    expected
        .as_object_mut()
        .ok_or_else(bad_file)?
        .insert("trainer_recipients".into(), json!(keys));
    let list = |indent: &str| {
        let inner = format!("{indent}{indent}");
        let items: Vec<String> = keys.iter().map(|k| format!("{inner}\"{k}\"")).collect();
        format!("[\n{}\n{indent}]", items.join(",\n"))
    };
    let candidate = if let Some(at) = text.find("\"trainer_recipients\"") {
        let open = at + text[at..].find('[').ok_or_else(bad_file)?;
        let close = open + text[open..].find(']').ok_or_else(bad_file)?;
        let line_start = text[..at].rfind('\n').map_or(0, |i| i + 1);
        let indent = &text[line_start..at];
        format!("{}{}{}", &text[..open], list(indent), &text[close + 1..])
    } else {
        let end = text.rfind('}').ok_or_else(bad_file)?;
        let body = text[..end].trim_end();
        let indent = text
            .lines()
            .nth(1)
            .map(|l| &l[..l.len() - l.trim_start().len()])
            .filter(|i| !i.is_empty())
            .unwrap_or("  ");
        format!(
            "{body},\n{indent}\"trainer_recipients\": {}\n{}",
            list(indent),
            &text[end..]
        )
    };
    let parsed: Value = serde_json::from_str(&candidate).map_err(|_| bad_file())?;
    if parsed != expected {
        return Err(bad_file());
    }
    Ok(candidate)
}

fn bad_file() -> AppError {
    AppError::new(
        ErrorCode::ContentInvalid,
        "The course's manifest.json or course file is laid out in a way the app cannot change safely. Change trainer_recipients by hand.",
    )
}

/// Everything about the course that sharing reads, at the head of its default branch.
struct CourseState {
    repo: String,
    branch: String,
    head: String,
    title: String,
    manifest_text: String,
    manifest: Value,
    course_file: Option<(String, String)>,
    trainers: Vec<TrainerRecord>,
    released: Vec<semver::Version>,
    follows_release: bool,
    can_edit: bool,
    /// Set when the head of the branch is not the newest release.
    unreleased: bool,
}

fn load(rest: &Rest<'_>, repository: &str) -> AppResult<CourseState> {
    let (_, _) = valid_repo(repository).ok_or_else(|| invalid("course repository"))?;
    let meta = rest.get(&format!("/repos/{repository}"))?.ok_or_else(|| {
        AppError::new(
            ErrorCode::RepositoryNotFound,
            "That course repository was not found on GitHub.",
        )
    })?;
    if meta["private"] != false || meta["fork"] != false {
        return Err(invalid("course repository"));
    }
    let branch = meta["default_branch"]
        .as_str()
        .filter(|b| valid_branch(b))
        .ok_or_else(network)?
        .to_owned();
    let p = &meta["permissions"];
    let can_edit = p["admin"] == true || p["maintain"] == true || p["push"] == true;
    let head = rest.head(repository, &branch)?;
    let manifest_text = rest
        .file(repository, "manifest.json", &head)?
        .ok_or_else(|| {
            AppError::new(
                ErrorCode::ContentInvalid,
                "This repository has no manifest.json.",
            )
        })?;
    let manifest: Value = serde_json::from_str(&manifest_text).map_err(|_| bad_file())?;
    let course_file = match manifest["course_file"].as_str() {
        Some(p) if content_path(p) => rest.file(repository, p, &head)?.map(|t| (p.to_owned(), t)),
        _ => None,
    };
    let title = course_file
        .as_ref()
        .and_then(|(_, t)| serde_json::from_str::<Value>(t).ok())
        .and_then(|d| d["title"].as_str().map(|s| s.chars().take(180).collect()))
        .unwrap_or_else(|| repository.to_owned());
    let trainers = parse_trainers(rest.file(repository, TRAINERS_FILE, &head)?.as_deref());

    let (status, tags) = rest.call(
        Method::Get,
        &format!("/repos/{repository}/tags?per_page=100"),
        None,
    )?;
    if status != 200 {
        return Err(network());
    }
    let mut newest: Option<(semver::Version, String)> = None;
    let mut released = vec![];
    for t in tags.as_array().into_iter().flatten() {
        let Some(v) = t["name"]
            .as_str()
            .and_then(|n| n.strip_prefix('v'))
            .and_then(|n| semver::Version::parse(n).ok())
        else {
            continue;
        };
        let commit = sha(&t["commit"]["sha"]).unwrap_or_default();
        if newest.as_ref().is_none_or(|(n, _)| v > *n) {
            newest = Some((v.clone(), commit));
        }
        released.push(v);
    }
    let follows_release = newest.is_some();
    let unreleased = newest.as_ref().is_some_and(|(_, c)| *c != head);
    Ok(CourseState {
        repo: repository.to_owned(),
        branch,
        head,
        title,
        manifest_text,
        manifest,
        course_file,
        trainers,
        released,
        follows_release,
        can_edit,
        unreleased,
    })
}

pub(super) fn recipients_of(manifest: &Value) -> Vec<String> {
    manifest["trainer_recipients"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .map(str::to_owned)
        .collect()
}

fn blocked(c: &CourseState) -> Option<String> {
    if !c.can_edit {
        Some("Only people who can publish this course can change who has access.".into())
    } else if c.unreleased {
        Some(format!(
            "The {} branch has changes that are not released yet. Release them first, so sharing does not publish them by accident.",
            c.branch
        ))
    } else {
        None
    }
}

/// The published organization key. `None` when SOI-AD has not published a usable one; an error
/// when GitHub could not be asked, so only that is worth trying again.
pub(super) fn org_recipient(rest: &Rest<'_>) -> AppResult<Option<String>> {
    Ok(rest.get(ORG_CONFIG)?.as_ref().and_then(recipient_in))
}

fn recipient_in(body: &Value) -> Option<String> {
    let bytes = STANDARD
        .decode(body["content"].as_str()?.replace('\n', ""))
        .ok()?;
    let config: Value = serde_json::from_slice(&bytes).ok()?;
    (config["format"] == "kgpractica-analytics-v1")
        .then(|| {
            config["recipient"]
                .as_str()
                .filter(|r| valid_recipient(r))
                .map(str::to_owned)
        })
        .flatten()
}

fn entries(
    c: &CourseState,
    me: &github::Account,
    mine: Option<&str>,
    org: Option<&str>,
) -> Vec<AccessEntry> {
    let keys = recipients_of(&c.manifest);
    let mut out: Vec<AccessEntry> = vec![];
    let mut covered: Vec<&str> = vec![];
    for t in &c.trainers {
        let listed: Vec<String> = t
            .recipients
            .iter()
            .filter(|r| keys.contains(r))
            .cloned()
            .collect();
        if listed.is_empty() {
            continue;
        }
        covered.extend(t.recipients.iter().map(String::as_str));
        out.push(AccessEntry {
            person: Some(Person {
                login: t.login.clone(),
                github_id: t.github_id,
                name: None,
            }),
            recipients: listed,
            role: if t.github_id == me.id {
                "you"
            } else {
                "trainer"
            }
            .into(),
            added_at: (!t.added_at.is_empty()).then(|| t.added_at.clone()),
        });
    }
    for k in &keys {
        if covered.contains(&k.as_str()) {
            continue;
        }
        let (person, role) = if Some(k.as_str()) == mine {
            (
                Some(Person {
                    login: me.login.clone(),
                    github_id: me.id,
                    name: None,
                }),
                "you",
            )
        } else if Some(k.as_str()) == org {
            (None, "organization")
        } else {
            (None, "unknown")
        };
        out.push(AccessEntry {
            person,
            recipients: vec![k.clone()],
            role: role.into(),
            added_at: None,
        });
    }
    out.sort_by_key(|e| match e.role.as_str() {
        "you" => 0,
        "trainer" => 1,
        "organization" => 2,
        _ => 3,
    });
    out
}

/// Writes the new recipient list (and `trainers.json`) as one commit and releases it.
fn publish(
    rest: &Rest<'_>,
    c: &CourseState,
    keys: &[String],
    trainers: &[TrainerRecord],
    message: &str,
) -> AppResult<SharingChange> {
    if let Some(reason) = blocked(c) {
        return Err(refused(&reason));
    }
    if keys.is_empty() && c.manifest["protect_submissions"] == true {
        return Err(refused(
            "A protected course needs at least one trainer key. Share with someone else first.",
        ));
    }
    if keys.len() > MAX_RECIPIENTS {
        return Err(refused(
            "A course can list at most ten trainer keys. Remove one first.",
        ));
    }
    let old_version = c.manifest["content_version"]
        .as_str()
        .ok_or_else(bad_file)?;
    let version = next_version(old_version, &c.released)?;
    let manifest = set_string(
        &set_recipients(&c.manifest_text, keys)?,
        "content_version",
        &version,
    )?;
    let mut files: Vec<(&str, String)> = vec![("manifest.json", manifest)];
    if let Some((path, text)) = &c.course_file {
        let doc: Value = serde_json::from_str(text).map_err(|_| bad_file())?;
        if doc["version"].as_str() == Some(old_version) {
            files.push((path.as_str(), set_string(text, "version", &version)?));
        }
    }
    files.push((TRAINERS_FILE, trainers_text(trainers)));
    let commit = rest.commit(
        &c.repo,
        &c.branch,
        &c.head,
        &files,
        &format!("{message}\n\nPublished with KGPractica Teach → Share (ADR-0034)."),
    )?;
    let tag = if c.follows_release {
        let name = format!("v{version}");
        let (status, _) = rest.call(
            Method::Post,
            &format!("/repos/{}/git/refs", c.repo),
            Some(json!({"ref": format!("refs/tags/{name}"), "sha": commit})),
        )?;
        if status != 201 {
            return Err(AppError::new(
                ErrorCode::VerificationFailed,
                format!(
                    "The change was saved, but the release tag {name} could not be created. Create it on GitHub so students receive the update."
                ),
            ));
        }
        Some(name)
    } else {
        None
    };
    Ok(SharingChange { version, tag })
}

fn now() -> String {
    crate::clock::now_rfc3339()
}

// ---------------------------------------------------------------------------------------------
// Operations, testable without Tauri

pub fn publish_key_with(
    http: &dyn GitHubHttp,
    token: &str,
    me: &github::Account,
    recipient: &str,
    teacher: Option<&crate::services::sender::Sender>,
) -> AppResult<KeyPublication> {
    if !valid_recipient(recipient) {
        return Err(invalid("teaching key"));
    }
    let rest = Rest { http, token };
    let repo = format!("{}/{KEYS_REPO}", me.login);
    let meta = match rest.get(&format!("/repos/{repo}"))? {
        Some(m) => m,
        None => {
            let (status, created) = rest.call(
                Method::Post,
                "/user/repos",
                Some(json!({
                    "name": KEYS_REPO,
                    "description": "My public KGPractica teaching keys. Course owners use them to share student work with me.",
                    "private": false,
                    "auto_init": true,
                    "has_issues": false,
                    "has_projects": false,
                    "has_wiki": false,
                })),
            )?;
            if status != 201 {
                return Err(refused(
                    "GitHub did not create the kgpractica-keys repository. Sign in again and allow access to public repositories.",
                ));
            }
            created
        }
    };
    if meta["owner"]["id"].as_u64() != Some(me.id)
        || meta["fork"] != false
        || meta["private"] != false
    {
        return Err(refused(
            "A kgpractica-keys repository exists but is not a public repository of yours. Rename or delete it, then try again.",
        ));
    }
    let branch = meta["default_branch"]
        .as_str()
        .filter(|b| valid_branch(b))
        .unwrap_or("main")
        .to_owned();
    // A just-created repository's first commit can take a moment to appear.
    let mut head = None;
    for attempt in 0..5 {
        if let Ok(h) = rest.head(&repo, &branch) {
            head = Some(h);
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(400 * (attempt + 1)));
    }
    let head = head.ok_or_else(network)?;
    let mut keys = rest
        .file(&repo, KEYS_FILE, &head)?
        .map(|t| parse_keys(&t))
        .unwrap_or_default();
    let new_key = !keys.iter().any(|k| k == recipient);
    let details = teacher.map(teacher_file);
    let new_details = match &details {
        Some(text) => rest.file(&repo, TEACHER_FILE, &head)?.as_deref() != Some(text.as_str()),
        None => false,
    };
    if new_key || new_details {
        if new_key {
            keys.push(recipient.to_owned());
        }
        // Keep the newest keys: an old device's key is dropped first.
        let skip = keys.len().saturating_sub(MAX_KEYS_PER_TRAINER);
        keys.drain(..skip);
        let readme = format!(
            "# KGPractica teaching keys\n\n`{KEYS_FILE}` lists the public keys of {}'s KGPractica Teach devices, one per line. Course owners add them to a course's `trainer_recipients` (Teach → Share), so students' apps encrypt work that {} can read.\n\nThese are public keys and safe to share. The private keys never leave each device. Removing a line stops future sharing with that device.\n\n`{TEACHER_FILE}`, when present, gives the teacher's name and department, so course owners know who they share with.\n",
            me.login, me.login
        );
        let mut files = vec![(KEYS_FILE, keys.join("\n") + "\n"), ("README.md", readme)];
        if let Some(text) = details {
            files.push((TEACHER_FILE, text));
        }
        rest.commit(
            &repo,
            &branch,
            &head,
            &files,
            "Publish a KGPractica teaching key",
        )?;
    }
    Ok(KeyPublication {
        login: me.login.clone(),
        published: true,
        url: format!("https://github.com/{repo}"),
    })
}

pub fn key_status_with(
    http: &dyn GitHubHttp,
    token: &str,
    me: &github::Account,
    recipient: Option<&str>,
) -> AppResult<KeyPublication> {
    let rest = Rest { http, token };
    let keys = published_keys(
        &rest,
        &Person {
            login: me.login.clone(),
            github_id: me.id,
            name: None,
        },
    )?;
    Ok(KeyPublication {
        login: me.login.clone(),
        published: recipient.is_some_and(|r| keys.iter().any(|k| k == r)),
        url: format!("https://github.com/{}/{KEYS_REPO}", me.login),
    })
}

pub fn find_trainer_with(
    http: &dyn GitHubHttp,
    token: &str,
    login: &str,
) -> AppResult<TrainerLookup> {
    let rest = Rest { http, token };
    let person = person(&rest, login)?;
    let (recipients, teacher) = published(&rest, &person)?;
    Ok(TrainerLookup {
        person,
        recipients,
        teacher,
    })
}

pub fn sharing_with(
    http: &dyn GitHubHttp,
    token: &str,
    me: &github::Account,
    repository: &str,
    mine: Option<&str>,
) -> AppResult<CourseSharing> {
    let rest = Rest { http, token };
    let c = load(&rest, repository)?;
    // Sharing works without it.
    let org = org_recipient(&rest).ok().flatten();
    Ok(CourseSharing {
        repository: c.repo.clone(),
        title: c.title.clone(),
        version: c.manifest["content_version"]
            .as_str()
            .unwrap_or("")
            .chars()
            .take(64)
            .collect(),
        entries: entries(&c, me, mine, org.as_deref()),
        can_edit: c.can_edit,
        blocked: blocked(&c),
        follows_release: c.follows_release,
    })
}

pub fn share_with(
    http: &dyn GitHubHttp,
    token: &str,
    me: &github::Account,
    repository: &str,
    login: &str,
    mine: Option<&str>,
) -> AppResult<SharingChange> {
    let rest = Rest { http, token };
    let person = person(&rest, login)?;
    let published = published_keys(&rest, &person)?;
    if published.is_empty() {
        return Err(AppError::new(
            ErrorCode::NotFound,
            format!(
                "{} has not published a teaching key yet. Ask them to open Teach in KGPractica and choose “Let course owners find me”.",
                person.login
            ),
        ));
    }
    let c = load(&rest, repository)?;
    let mut keys = recipients_of(&c.manifest);
    let mut trainers = c.trainers.clone();
    // Record the sharer too, so their key is shown with their name.
    if let Some(mine) = mine
        && keys.iter().any(|k| k == mine)
        && !trainers.iter().any(|t| t.github_id == me.id)
    {
        trainers.push(TrainerRecord {
            login: me.login.clone(),
            github_id: me.id,
            recipients: vec![mine.to_owned()],
            added_at: now(),
        });
    }
    let before = keys.len();
    for k in &published {
        if !keys.contains(k) {
            keys.push(k.clone());
        }
    }
    let known = trainers.iter().any(|t| {
        t.github_id == person.github_id && published.iter().all(|k| t.recipients.contains(k))
    });
    if keys.len() == before && known {
        return Err(AppError::new(
            ErrorCode::VerificationFailed,
            format!("{} already has access.", person.login),
        ));
    }
    trainers.retain(|t| t.github_id != person.github_id);
    trainers.push(TrainerRecord {
        login: person.login.clone(),
        github_id: person.github_id,
        recipients: published,
        added_at: now(),
    });
    publish(
        &rest,
        &c,
        &keys,
        &trainers,
        &format!("Share student work with @{}", person.login),
    )
}

pub fn unshare_with(
    http: &dyn GitHubHttp,
    token: &str,
    me: &github::Account,
    repository: &str,
    login: &str,
) -> AppResult<SharingChange> {
    if !valid_login(login) {
        return Err(invalid("GitHub username"));
    }
    let rest = Rest { http, token };
    let c = load(&rest, repository)?;
    let mut trainers = c.trainers.clone();
    let Some(at) = trainers
        .iter()
        .position(|t| t.login.eq_ignore_ascii_case(login))
    else {
        return Err(AppError::new(
            ErrorCode::NotFound,
            format!("{login} is not listed for this course."),
        ));
    };
    if trainers[at].github_id == me.id {
        return Err(refused(
            "You cannot remove yourself. Ask another trainer to do it.",
        ));
    }
    let removed = trainers.remove(at);
    let keys: Vec<String> = recipients_of(&c.manifest)
        .into_iter()
        .filter(|k| {
            !removed.recipients.contains(k) || trainers.iter().any(|t| t.recipients.contains(k))
        })
        .collect();
    publish(
        &rest,
        &c,
        &keys,
        &trainers,
        &format!("Stop sharing new student work with @{}", removed.login),
    )
}

// ---------------------------------------------------------------------------------------------
// Commands

/// Runs `f` off the main thread with the signed-in teacher, checked against GitHub.
pub(super) fn run<T: Send + 'static>(
    state: &State<'_, AppState>,
    f: impl FnOnce(&dyn GitHubHttp, &str, &github::Account, Option<String>) -> AppResult<T>
    + Send
    + 'static,
) -> impl std::future::Future<Output = AppResult<T>> {
    let state = state.inner().clone();
    async move {
        tauri::async_runtime::spawn_blocking(move || {
            let (token, me) = connect(&state)?;
            let http = HttpGitHub::new()?;
            let user = github::current_user(&http, &token)?;
            if user.id != me.id {
                return Err(github::not_connected());
            }
            let mine = teaching_keys::device(me.id).map(|k| k.to_public().to_string());
            f(&http, &token, &me, mine)
        })
        .await
        .map_err(|_| network())?
    }
}

/// Whether this device's teaching key is published for course owners to find.
#[tauri::command]
pub async fn teaching_key_status(state: State<'_, AppState>) -> AppResult<KeyPublication> {
    run(&state, |http, token, me, mine| {
        key_status_with(http, token, me, mine.as_deref())
    })
    .await
}

/// Publishes this device's public teaching key to the trainer's `kgpractica-keys` repository.
#[tauri::command]
pub async fn publish_teaching_key(state: State<'_, AppState>) -> AppResult<KeyPublication> {
    let state_profile = state.store()?.student_profile()?;
    run(&state, move |http, token, me, mine| {
        let mine = mine.ok_or_else(|| {
            refused(
                "Your key is not available. Unlock this device's password store, then try again.",
            )
        })?;
        // Teachers publish their name and department with the key (ADR-0048).
        let teacher = crate::services::sender::of(state_profile.as_ref());
        publish_key_with(http, token, me, &mine, teacher.as_ref())
    })
    .await
}

/// A co-trainer by GitHub username, with the keys they published.
#[tauri::command]
pub async fn find_trainer(state: State<'_, AppState>, login: String) -> AppResult<TrainerLookup> {
    if !valid_login(login.trim()) {
        return Err(invalid("GitHub username"));
    }
    run(&state, move |http, token, _, _| {
        find_trainer_with(http, token, login.trim())
    })
    .await
}

/// Who can read a course's student work.
#[tauri::command]
pub async fn course_sharing(
    state: State<'_, AppState>,
    repository: String,
) -> AppResult<CourseSharing> {
    valid_repo(&repository).ok_or_else(|| invalid("course repository"))?;
    run(&state, move |http, token, me, mine| {
        sharing_with(http, token, me, &repository, mine.as_deref())
    })
    .await
}

/// Shares a course's student work with a co-trainer and publishes the new course version.
#[tauri::command]
pub async fn share_course(
    state: State<'_, AppState>,
    repository: String,
    login: String,
) -> AppResult<SharingChange> {
    valid_repo(&repository).ok_or_else(|| invalid("course repository"))?;
    if !valid_login(login.trim()) {
        return Err(invalid("GitHub username"));
    }
    run(&state, move |http, token, me, mine| {
        share_with(http, token, me, &repository, login.trim(), mine.as_deref())
    })
    .await
}

/// Stops sharing new student work with a co-trainer and publishes the new course version.
#[tauri::command]
pub async fn unshare_course(
    state: State<'_, AppState>,
    repository: String,
    login: String,
) -> AppResult<SharingChange> {
    valid_repo(&repository).ok_or_else(|| invalid("course repository"))?;
    run(&state, move |http, token, me, _| {
        unshare_with(http, token, me, &repository, login.trim())
    })
    .await
}

#[cfg(test)]
mod tests;
