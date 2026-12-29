//! Per-student course analytics for trainers and organization owners (ADR-0033).
//!
//! Reads what learners already send to their public forks under `submissions/`: the public
//! `snapshot.json`, and `student.json`, `outcome.json`, `attempts.jsonl`, `placement.json` and
//! work files, which are encrypted to the course's `trainer_recipients` when the course protects
//! submissions. Nothing is executed and nothing is written to GitHub. Decrypted data stays in
//! memory and is never stored, logged or exported by the app.
//!
//! Access: the signed-in account needs write, maintain or admin rights on the course repository
//! (its creator, trainer collaborators and organization owners), or a key on this device for one
//! of the course's recipients (a co-trainer the course was shared with, ADR-0034). Reading protected files also
//! needs a device key listed in the course's recipients: this device's teaching key or an
//! imported one, such as the organization key (`teaching import-key`).
use crate::{
    error::{AppError, AppResult, ErrorCode},
    services::{
        github::{self, Body, GitHubHttp, HttpGitHub, Method},
        teaching_keys,
    },
    state::AppState,
};
use age::x25519::Identity;
use base64::{Engine, engine::general_purpose::STANDARD};
use serde::Serialize;
use serde_json::{Value, json};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::Mutex;
use tauri::State;
use ts_rs::TS;

const MAX_FORKS: usize = 1_000;
const MAX_MODULES: usize = 60;
const MAX_BLOB: usize = 700_000;
const MAX_FILES: usize = 120;
/// Checkpoint log records read per student (one per interruption or checkpoint start).
const MAX_EVENTS: usize = 1_500;
const MAX_TREE: usize = 3_000;
const MAX_ATTEMPTS: usize = 2_000;
const WORKERS: usize = 8;
/// Memory the downloaded files may use before the cache starts again.
const MAX_CACHE: usize = 64 * 1024 * 1024;

// ---------------------------------------------------------------------------------------------
// IPC types

#[derive(Serialize, TS, Debug, Clone)]
#[ts(export)]
pub struct Gradebook {
    pub repository: String,
    pub title: String,
    pub version: String,
    /// The course encrypts submissions (`protect_submissions`).
    pub protected: bool,
    /// This device holds a key listed in the course's recipients.
    pub readable: bool,
    pub modules: Vec<ModuleInfo>,
    pub students: Vec<StudentRow>,
    /// Some forks were skipped (limits, or GitHub stopped answering).
    pub incomplete: bool,
}

#[derive(Serialize, TS, Debug, Clone)]
#[ts(export)]
pub struct ModuleInfo {
    pub id: String,
    pub title: String,
    pub activities: Vec<ActivityInfo>,
}

#[derive(Serialize, TS, Debug, Clone)]
#[ts(export)]
pub struct ActivityInfo {
    pub id: String,
    /// A short label: the start of the activity's prompt, or its ID.
    pub label: String,
    /// Author-declared primary skill, never inferred from the exercise text.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub skill_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub skill_title: Option<String>,
}

/// How much the app could read for a student.
#[derive(Serialize, TS, Debug, Clone, Copy, PartialEq, Eq)]
#[ts(export)]
#[serde(rename_all = "snake_case")]
pub enum DataLevel {
    /// Name, outcome and progress were read.
    Full,
    /// Protected course without a matching key on this device: public progress only.
    Locked,
    /// The fork has no submission yet.
    Missing,
}

#[derive(Serialize, TS, Debug, Clone)]
#[ts(export)]
pub struct StudentRow {
    /// `owner/name` of the student's fork.
    pub fork: String,
    pub login: String,
    pub name: Option<String>,
    pub register_number: Option<String>,
    /// The fork belongs to a teacher taking the course (ADR-0048); the number is an employee ID.
    pub teacher: bool,
    pub data: DataLevel,
    /// The course version the last submission was made with.
    pub content_version: Option<String>,
    pub last_sent: Option<String>,
    #[ts(type = "number | null")]
    pub xp: Option<u64>,
    pub activities_passed: u32,
    pub activities_total: u32,
    pub checkpoints_passed: Option<u32>,
    pub checkpoints_total: Option<u32>,
    /// Finished checkpoints whose reported best score has not met the pass condition.
    pub checkpoints_below_pass: Option<u32>,
    pub modules_complete: u32,
    pub modules_total: u32,
    /// The first module, in course order, that is not complete.
    pub current_module: Option<String>,
    pub modules: Vec<ModuleCell>,
    pub project: Option<ProjectCell>,
    pub course_complete: Option<bool>,
    pub skills_can_do: Option<u32>,
    pub skills_total: Option<u32>,
    pub integrity_flags: u32,
}

#[derive(Serialize, TS, Debug, Clone)]
#[ts(export)]
pub struct ModuleCell {
    pub module_id: String,
    pub passed: u32,
    pub total: u32,
    pub attempts: u32,
    /// Best checkpoint score in percent, when the module has a finished checkpoint.
    pub checkpoint_percent: Option<u32>,
    pub activities: Vec<ActivityCell>,
}

#[derive(Serialize, TS, Debug, Clone)]
#[ts(export)]
pub struct ActivityCell {
    pub activity_id: String,
    pub attempts: u32,
    pub passed: bool,
    pub best_percent: Option<u32>,
}

#[derive(Serialize, TS, Debug, Clone)]
#[ts(export)]
pub struct ProjectCell {
    pub title: String,
    pub steps_passed: u32,
    pub steps_total: u32,
    pub finished: bool,
}

#[derive(Serialize, TS, Debug, Clone)]
#[ts(export)]
pub struct StudentDetail {
    pub row: StudentRow,
    pub fork_url: String,
    pub checkpoints: Vec<CheckpointCell>,
    pub skills: Vec<SkillCell>,
    /// Newest first, at most 2,000.
    pub attempts: Vec<AttemptRow>,
    pub placement: Option<PlacementCell>,
    pub files: Vec<WorkFile>,
    pub achievements: Vec<String>,
    pub sealed_records: u32,
    pub name_history: Vec<String>,
    /// The course lists trainer keys, so the app records checkpoint interruptions (ADR-0012).
    pub recording: bool,
    /// Checkpoint log: interruptions and other sealed observations, oldest first.
    pub events: Vec<IntegrityEvent>,
    /// The checkpoint log could be decrypted on this device.
    pub events_readable: bool,
    /// Every record is present, in order, and chained to the one before (ADR-0009, ADR-0012).
    pub events_intact: bool,
    /// More records exist than were read.
    pub events_truncated: bool,
    /// Integrity flags the student's app raised itself (public in `snapshot.json`).
    pub flags: Vec<FlagCell>,
}

#[derive(Serialize, TS, Debug, Clone)]
#[ts(export)]
pub struct IntegrityEvent {
    pub seq: u32,
    pub at: String,
    /// `checkpoint_focus`, `clock_rollback`, `consequences_applied`, …
    pub kind: String,
    pub module_id: Option<String>,
    #[ts(type = "number | null")]
    pub session_id: Option<i64>,
    /// For `checkpoint_focus`: `entered`, `away`, `returned`, `clipboard`, `drop`, `shortcut`,
    /// `lock_unavailable`, `leaving`.
    pub action: Option<String>,
    /// A short description of other observations.
    pub detail: Option<String>,
}

#[derive(Serialize, TS, Debug, Clone)]
#[ts(export)]
pub struct FlagCell {
    pub kind: String,
    pub detected_at: String,
    pub voided_assessments: u32,
    pub frozen_xp: bool,
}

#[derive(Serialize, TS, Debug, Clone)]
#[ts(export)]
pub struct CheckpointCell {
    pub module_id: String,
    pub title: String,
    pub best_percent: Option<u32>,
    pub needed_percent: u32,
    pub passed: bool,
}

#[derive(Serialize, TS, Debug, Clone)]
#[ts(export)]
pub struct SkillCell {
    pub title: String,
    pub state: String,
}

#[derive(Serialize, TS, Debug, Clone)]
#[ts(export)]
pub struct AttemptRow {
    pub at: String,
    pub kind: String,
    pub module_id: Option<String>,
    pub activity_id: Option<String>,
    pub passed: Option<bool>,
    pub score: Option<u32>,
    pub max_score: Option<u32>,
}

#[derive(Serialize, TS, Debug, Clone)]
#[ts(export)]
pub struct PlacementCell {
    pub taken_at: String,
    pub start_module: Option<String>,
}

#[derive(Serialize, TS, Debug, Clone)]
#[ts(export)]
pub struct WorkFile {
    /// Path under `submissions/`, without a trailing `.age`.
    pub path: String,
    /// UTF-8 text, or `None` for binary or undecryptable files.
    pub text: Option<String>,
}

// ---------------------------------------------------------------------------------------------
// Errors and validation

fn network() -> AppError {
    AppError::new(
        ErrorCode::Network,
        "GitHub could not finish loading. Check your connection and try again.",
    )
}
fn denied() -> AppError {
    AppError::new(
        ErrorCode::VerificationFailed,
        "Only the course's trainers and its organization owners can see its students. Ask the course owner to share it with you (Teach → Share).",
    )
}
fn invalid(what: &str) -> AppError {
    AppError::new(ErrorCode::InvalidArgument, format!("Choose a valid {what}"))
}

fn repo_name(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 100
        && s != "."
        && s != ".."
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b))
}

/// `owner/name`, both parts safe for URLs and GraphQL variables.
fn split_repo(full: &str) -> Option<(&str, &str)> {
    let (owner, name) = full.split_once('/')?;
    (super::teaching::slug(owner) && repo_name(name)).then_some((owner, name))
}

/// A relative path inside a course repository, safe to embed in a GraphQL expression.
fn content_path(p: &str) -> bool {
    !p.is_empty()
        && p.len() <= 200
        && !p.starts_with('/')
        && p.split('/')
            .all(|part| !part.is_empty() && part != "." && part != "..")
        && p.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-_./".contains(&b))
}

fn label(s: &str, max: usize) -> Option<String> {
    let t = s.trim();
    if t.is_empty() || t.chars().any(char::is_control) {
        return None;
    }
    Some(t.chars().take(max).collect())
}

fn percent(score: &Value) -> Option<u32> {
    let s = score["score"].as_u64()?;
    let m = score["max"].as_u64()?;
    (m > 0 && s <= m).then(|| ((s * 100 + m / 2) / m) as u32)
}

fn small(v: &Value) -> u32 {
    v.as_u64().map_or(0, |n| n.min(1_000_000) as u32)
}

// ---------------------------------------------------------------------------------------------
// GitHub access

/// Files already downloaded from forks, by repository and object ID. Git names a file by its
/// contents, so an entry can never be out of date: a student's new submission has new IDs.
/// Bytes are kept as GitHub sent them (protected files stay encrypted), in memory only, until
/// the app closes. Every command still checks access with GitHub before it reads from here.
#[derive(Default)]
pub struct BlobCache {
    inner: Mutex<Cached>,
}

#[derive(Default)]
struct Cached {
    files: HashMap<(String, String), Vec<u8>>,
    size: usize,
}

impl BlobCache {
    fn get(&self, repo: &str, oid: &str) -> Option<Vec<u8>> {
        let cached = self.inner.lock().ok()?;
        cached
            .files
            .get(&(repo.to_owned(), oid.to_owned()))
            .cloned()
    }

    fn put(&self, repo: &str, oid: &str, bytes: &[u8]) {
        let Ok(mut cached) = self.inner.lock() else {
            return;
        };
        if cached.size + bytes.len() > MAX_CACHE {
            *cached = Cached::default();
        }
        let key = (repo.to_owned(), oid.to_owned());
        let old = cached.files.insert(key, bytes.to_vec());
        cached.size = cached.size + bytes.len() - old.map_or(0, |b| b.len());
    }
}

struct Client<'a> {
    http: &'a dyn GitHubHttp,
    token: &'a str,
    cache: &'a BlobCache,
}

impl Client<'_> {
    fn graphql(&self, query: &str, vars: Value) -> AppResult<Value> {
        let r = self.http.request(
            Method::Post,
            "https://api.github.com/graphql",
            Some(self.token),
            Some(Body::Json(json!({"query": query, "variables": vars}))),
        )?;
        if r.status != 200 || !r.body["errors"].is_null() || !r.body["data"].is_object() {
            return Err(network());
        }
        Ok(r.body)
    }

    /// A blob's bytes by its object ID, downloaded once.
    fn blob(&self, repo: &str, oid: &str) -> Option<Vec<u8>> {
        if oid.len() != 40 || !oid.bytes().all(|b| b.is_ascii_hexdigit()) {
            return None;
        }
        if let Some(bytes) = self.cache.get(repo, oid) {
            return Some(bytes);
        }
        let r = self
            .http
            .request(
                Method::Get,
                &format!("https://api.github.com/repos/{repo}/git/blobs/{oid}"),
                Some(self.token),
                None,
            )
            .ok()?;
        if r.status != 200 || r.body["sha"] != oid || r.body["encoding"] != "base64" {
            return None;
        }
        let bytes = STANDARD
            .decode(r.body["content"].as_str()?.replace('\n', ""))
            .ok()?;
        if bytes.len() > MAX_BLOB {
            return None;
        }
        self.cache.put(repo, oid, &bytes);
        Some(bytes)
    }
}

const COURSE: &str = r#"query($owner:String!,$repo:String!){repository(owner:$owner,name:$repo){isPrivate isFork viewerPermission name manifest:object(expression:"HEAD:manifest.json"){... on Blob{text}} descriptor:object(expression:"HEAD:course.json"){... on Blob{text}}}}"#;

const FORKS: &str = r#"query($owner:String!,$repo:String!,$cursor:String){repository(owner:$owner,name:$repo){forks(first:25,after:$cursor){pageInfo{hasNextPage endCursor} nodes{isPrivate nameWithOwner owner{login}
snapshot:object(expression:"main:submissions/snapshot.json"){... on Blob{text}}
student:object(expression:"main:submissions/student.json"){... on Blob{text}}
outcome:object(expression:"main:submissions/outcome.json"){... on Blob{text}}
studentAge:object(expression:"main:submissions/student.json.age"){oid}
outcomeAge:object(expression:"main:submissions/outcome.json.age"){oid}}}}}"#;

const FORK: &str = r#"query($owner:String!,$repo:String!){repository(owner:$owner,name:$repo){isPrivate isFork nameWithOwner owner{login} parent{nameWithOwner}
snapshot:object(expression:"main:submissions/snapshot.json"){... on Blob{text}}
tree:object(expression:"main:submissions"){... on Tree{entries{name type oid object{... on Tree{entries{name type oid object{... on Tree{entries{name type oid object{... on Tree{entries{name type oid}}}}}}}}}}}}}}"#;

/// The course as the gradebook needs it, after checking the viewer's rights.
struct Course {
    owner: String,
    name: String,
    title: String,
    content_id: String,
    version: String,
    protected: bool,
    recipients: Vec<String>,
    modules: Vec<ModuleInfo>,
}

/// `has_key` says whether this device holds a key for one of the listed recipients: a co-trainer
/// the course was shared with (ADR-0034) may read it without write access.
fn load_course(
    client: &Client<'_>,
    owner: &str,
    name: &str,
    has_key: &dyn Fn(&[String]) -> bool,
) -> AppResult<Course> {
    let data = client.graphql(COURSE, json!({"owner": owner, "repo": name}))?;
    let repo = &data["data"]["repository"];
    if repo.is_null() {
        return Err(AppError::new(
            ErrorCode::RepositoryNotFound,
            "That course repository was not found on GitHub.",
        ));
    }
    let writer = matches!(
        repo["viewerPermission"].as_str(),
        Some("ADMIN" | "MAINTAIN" | "WRITE")
    );
    if repo["isFork"] != false {
        return Err(invalid("course repository"));
    }
    let manifest: Value = repo["manifest"]["text"]
        .as_str()
        .and_then(|t| serde_json::from_str(t).ok())
        .ok_or_else(|| {
            AppError::new(
                ErrorCode::ContentInvalid,
                "This repository has no readable manifest.json, so it is not a KGPractica course.",
            )
        })?;
    let content_id = manifest["content_id"]
        .as_str()
        .and_then(|s| label(s, 128))
        .ok_or_else(|| AppError::new(ErrorCode::ContentInvalid, "The course has no content_id."))?;
    let version = manifest["content_version"]
        .as_str()
        .and_then(|s| label(s, 64))
        .unwrap_or_default();
    let descriptor: Value = if manifest["course_file"] == "course.json" {
        repo["descriptor"]["text"]
            .as_str()
            .and_then(|t| serde_json::from_str(t).ok())
            .unwrap_or(Value::Null)
    } else {
        Value::Null
    };
    let title = descriptor["title"]
        .as_str()
        .and_then(|s| label(s, 180))
        .unwrap_or_else(|| name.to_owned());
    let recipients: Vec<String> = manifest["trainer_recipients"]
        .as_array()
        .map(|a| {
            a.iter()
                .take(32)
                .filter_map(Value::as_str)
                .map(str::to_owned)
                .collect()
        })
        .unwrap_or_default();
    if !writer && (recipients.is_empty() || repo["isPrivate"] != false || !has_key(&recipients)) {
        return Err(denied());
    }
    let modules = load_modules(client, owner, name, &descriptor);
    Ok(Course {
        owner: owner.to_owned(),
        name: name.to_owned(),
        title,
        content_id,
        version,
        protected: manifest["protect_submissions"] == true,
        recipients,
        modules,
    })
}

/// Module titles and activity labels, in course order. Best effort: a course whose files
/// cannot be read still gets a gradebook, labelled with IDs.
fn load_modules(
    client: &Client<'_>,
    owner: &str,
    name: &str,
    descriptor: &Value,
) -> Vec<ModuleInfo> {
    let skills: HashMap<String, String> = descriptor["skills"]
        .as_array()
        .into_iter()
        .flatten()
        .take(200)
        .filter_map(|s| {
            Some((
                label(s["id"].as_str()?, 128)?,
                label(s["title"].as_str()?, 180)?,
            ))
        })
        .collect();
    let mut entries: Vec<(i64, String, String)> = descriptor["modules"]
        .as_array()
        .map(|list| {
            list.iter()
                .take(MAX_MODULES)
                .filter_map(|m| {
                    let id = m["id"].as_str().and_then(|s| label(s, 128))?;
                    let path = m["path"].as_str().filter(|p| content_path(p))?;
                    Some((m["order"].as_i64().unwrap_or(i64::MAX), id, path.to_owned()))
                })
                .collect()
        })
        .unwrap_or_default();
    entries.sort_by_key(|e| e.0);
    if entries.is_empty() {
        return vec![];
    }
    // One query for every module.json and activities.json, with validated paths only.
    let mut fields = String::new();
    for (i, (_, _, path)) in entries.iter().enumerate() {
        fields.push_str(&format!(
            r#"m{i}:object(expression:"HEAD:{path}/module.json"){{... on Blob{{text}}}} a{i}:object(expression:"HEAD:{path}/activities.json"){{... on Blob{{text}}}} "#
        ));
    }
    let query = format!(
        "query($owner:String!,$repo:String!){{repository(owner:$owner,name:$repo){{{fields}}}}}"
    );
    let data = client
        .graphql(&query, json!({"owner": owner, "repo": name}))
        .ok();
    let repo = data.as_ref().map(|d| &d["data"]["repository"]);
    entries
        .into_iter()
        .enumerate()
        .map(|(i, (_, id, _))| {
            let module: Value = repo
                .and_then(|r| r[format!("m{i}")]["text"].as_str())
                .and_then(|t| serde_json::from_str(t).ok())
                .unwrap_or(Value::Null);
            let activities: Vec<ActivityInfo> = repo
                .and_then(|r| r[format!("a{i}")]["text"].as_str())
                .and_then(|t| serde_json::from_str::<Value>(t).ok())
                .and_then(|v| v.as_array().cloned())
                .unwrap_or_default()
                .iter()
                .take(200)
                .filter_map(|a| {
                    let aid = a["id"].as_str().and_then(|s| label(s, 128))?;
                    let text = a["title"]
                        .as_str()
                        .or_else(|| a["prompt"].as_str())
                        .and_then(|s| s.lines().find(|l| !l.trim().is_empty()))
                        .and_then(|s| label(s.trim_start_matches('#'), 80))
                        .unwrap_or_else(|| aid.clone());
                    let skill = module["levels"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .take(200)
                        .find(|level| level["activity"].as_str() == Some(aid.as_str()))
                        .and_then(|level| level["primary_skill"].as_str())
                        .filter(|skill| {
                            module["skills"]
                                .as_array()
                                .is_some_and(|list| list.iter().any(|s| s.as_str() == Some(*skill)))
                        })
                        .and_then(|skill| {
                            skills
                                .get(skill)
                                .map(|title| (skill.to_owned(), title.clone()))
                        });
                    Some(ActivityInfo {
                        id: aid,
                        label: text,
                        skill_id: skill.as_ref().map(|(id, _)| id.clone()),
                        skill_title: skill.map(|(_, title)| title),
                    })
                })
                .collect();
            ModuleInfo {
                title: module["title"]
                    .as_str()
                    .and_then(|s| label(s, 180))
                    .unwrap_or_else(|| id.clone()),
                id,
                activities,
            }
        })
        .collect()
}

/// The first key on this device that the course lists: this device's teaching key, or an
/// imported one (for example the organization key).
fn course_key(account: u64, recipients: &[String], device: Option<Identity>) -> Option<Identity> {
    if let Some(key) = device
        && recipients.iter().any(|r| *r == key.to_public().to_string())
    {
        return Some(key);
    }
    recipients
        .iter()
        .find_map(|r| teaching_keys::lookup(account, r))
}

// ---------------------------------------------------------------------------------------------
// Building rows

/// Raw per-fork inputs, gathered before decryption.
struct ForkData {
    fork: String,
    login: String,
    snapshot: Option<Value>,
    student: Option<Value>,
    outcome: Option<Value>,
    student_oid: Option<String>,
    outcome_oid: Option<String>,
}

fn parse_text(node: &Value) -> Option<Value> {
    let text = node["text"].as_str()?;
    if text.len() > MAX_BLOB {
        return None;
    }
    serde_json::from_str(text).ok()
}

fn decrypt_json(bytes: &[u8], key: &Identity) -> Option<Value> {
    let clear = age::decrypt(key, bytes).ok()?;
    serde_json::from_slice(&clear).ok()
}

fn build_row(course: &Course, data: &ForkData, locked: bool) -> StudentRow {
    let snapshot = data
        .snapshot
        .as_ref()
        .filter(|s| s["content_id"].as_str() == Some(&course.content_id));
    let outcome = data
        .outcome
        .as_ref()
        .filter(|o| o["content_id"].as_str() == Some(&course.content_id));
    let student = data.student.as_ref();
    let data_level = if snapshot.is_none() {
        DataLevel::Missing
    } else if locked {
        DataLevel::Locked
    } else {
        DataLevel::Full
    };

    // Progress per module, in course order, from the snapshot summary.
    let summary: HashMap<String, &Value> = snapshot
        .and_then(|s| s["summary"]["modules"].as_array())
        .map(|list| {
            list.iter()
                .take(500)
                .filter_map(|m| Some((m["module_id"].as_str()?.to_owned(), m)))
                .collect()
        })
        .unwrap_or_default();
    let mut order: Vec<String> = course.modules.iter().map(|m| m.id.clone()).collect();
    let mut extra: Vec<&String> = summary.keys().filter(|k| !order.contains(k)).collect();
    extra.sort();
    order.extend(extra.into_iter().cloned());

    let mut modules = vec![];
    for id in order {
        let Some(m) = summary.get(&id) else {
            continue;
        };
        let activities: Vec<ActivityCell> = m["activities"]
            .as_array()
            .map(|list| {
                list.iter()
                    .take(200)
                    .filter_map(|a| {
                        Some(ActivityCell {
                            activity_id: label(a["activity_id"].as_str()?, 128)?,
                            attempts: small(&a["attempts"]),
                            passed: a["passed"] == true,
                            best_percent: if locked {
                                None
                            } else {
                                percent(&a["best_score"])
                            },
                        })
                    })
                    .collect()
            })
            .unwrap_or_default();
        let total = small(&m["activities_total"]);
        modules.push(ModuleCell {
            passed: small(&m["activities_passed"]).min(total),
            total,
            attempts: activities.iter().map(|a| a.attempts).sum(),
            checkpoint_percent: if locked {
                None
            } else {
                percent(&m["best_assessment"])
            },
            activities,
            module_id: id,
        });
    }
    let activities_passed = modules.iter().map(|m| m.passed).sum();
    let activities_total = modules.iter().map(|m| m.total).sum();
    let module_done = |m: &ModuleCell| m.total > 0 && m.passed == m.total;
    let current_module = modules
        .iter()
        .find(|m| m.total > 0 && !module_done(m))
        .map(|m| m.module_id.clone());

    let (modules_complete, modules_total) = match outcome {
        Some(o) => (small(&o["modules_complete"]), small(&o["modules_total"])),
        None => (
            modules.iter().filter(|m| module_done(m)).count() as u32,
            modules.iter().filter(|m| m.total > 0).count() as u32,
        ),
    };
    let project = outcome.and_then(|o| {
        let p = &o["project"];
        Some(ProjectCell {
            title: label(p["title"].as_str()?, 180)?,
            steps_passed: small(&p["steps_passed"]),
            steps_total: small(&p["steps_total"]),
            finished: p["finished"] == true,
        })
    });
    let checkpoints = outcome
        .filter(|_| data_level == DataLevel::Full)
        .and_then(|o| o["checkpoints"].as_array())
        .filter(|list| list.len() <= MAX_MODULES && list.iter().all(|c| c["passed"].is_boolean()));
    StudentRow {
        fork: data.fork.clone(),
        login: data.login.clone(),
        name: student.and_then(|s| label(s["name"].as_str()?, 120)),
        register_number: student.and_then(|s| label(s["register_number"].as_str()?, 40)),
        teacher: student.is_some_and(|s| s["role"] == "teacher"),
        data: data_level,
        content_version: snapshot.and_then(|s| label(s["content_version"].as_str()?, 64)),
        last_sent: snapshot.and_then(|s| label(s["generated_at"].as_str()?, 40)),
        xp: snapshot.and_then(|s| s["summary"]["xp_total"].as_u64()),
        activities_passed,
        activities_total,
        checkpoints_passed: checkpoints
            .map(|list| list.iter().filter(|c| c["passed"] == true).count() as u32),
        checkpoints_total: checkpoints.map(|list| list.len() as u32),
        checkpoints_below_pass: checkpoints.map(|list| {
            list.iter()
                .filter(|c| {
                    c["passed"] == false && c["best_percent"].as_u64().is_some_and(|n| n <= 100)
                })
                .count() as u32
        }),
        modules_complete,
        modules_total,
        current_module,
        modules,
        project,
        course_complete: outcome.and_then(|o| o["course_complete"].as_bool()),
        skills_can_do: outcome.map(|o| small(&o["skills_can_do"])),
        skills_total: outcome
            .and_then(|o| o["skills"].as_array())
            .map(|s| s.len() as u32),
        integrity_flags: snapshot
            .and_then(|s| s["integrity_flags"].as_array())
            .map_or(0, |f| f.len().min(10_000) as u32),
    }
}

/// Fetches and decrypts `(oid → bytes)` with a few workers in parallel.
fn fetch_blobs(client: &Client<'_>, jobs: Vec<(String, String)>) -> HashMap<String, Vec<u8>> {
    let mut out = HashMap::new();
    if jobs.is_empty() {
        return out;
    }
    let chunk = jobs.len().div_ceil(WORKERS).max(1);
    std::thread::scope(|scope| {
        let handles: Vec<_> = jobs
            .chunks(chunk)
            .map(|part| {
                scope.spawn(move || {
                    part.iter()
                        .filter_map(|(repo, oid)| Some((oid.clone(), client.blob(repo, oid)?)))
                        .collect::<Vec<_>>()
                })
            })
            .collect();
        for h in handles {
            if let Ok(found) = h.join() {
                out.extend(found);
            }
        }
    });
    out
}

fn gradebook(
    client: &Client<'_>,
    account: u64,
    repository: &str,
    device: Option<Identity>,
) -> AppResult<Gradebook> {
    let (owner, name) = split_repo(repository).ok_or_else(|| invalid("course repository"))?;
    let course = load_course(client, owner, name, &|r| {
        course_key(account, r, device.clone()).is_some()
    })?;
    let key = course_key(account, &course.recipients, device);
    let mut incomplete = false;
    let mut forks: Vec<ForkData> = vec![];
    let mut seen = HashSet::new();
    let mut cursor: Option<String> = None;
    loop {
        let Ok(data) = client.graphql(
            FORKS,
            json!({"owner": course.owner, "repo": course.name, "cursor": cursor}),
        ) else {
            incomplete = true;
            break;
        };
        let list = &data["data"]["repository"]["forks"];
        for node in list["nodes"].as_array().into_iter().flatten() {
            let Some(full) = node["nameWithOwner"].as_str() else {
                continue;
            };
            if node["isPrivate"] != false
                || split_repo(full).is_none()
                || !seen.insert(full.to_owned())
            {
                continue;
            }
            let oid = |field: &str| node[field]["oid"].as_str().map(str::to_owned);
            forks.push(ForkData {
                fork: full.to_owned(),
                login: node["owner"]["login"]
                    .as_str()
                    .unwrap_or_default()
                    .to_owned(),
                snapshot: parse_text(&node["snapshot"]),
                student: parse_text(&node["student"]),
                outcome: parse_text(&node["outcome"]),
                student_oid: oid("studentAge"),
                outcome_oid: oid("outcomeAge"),
            });
        }
        if forks.len() >= MAX_FORKS {
            incomplete |= list["pageInfo"]["hasNextPage"] == true;
            break;
        }
        match list["pageInfo"]["endCursor"].as_str() {
            Some(next) if list["pageInfo"]["hasNextPage"] == true => cursor = Some(next.to_owned()),
            _ => break,
        }
    }

    // Protected courses: fetch and decrypt student.json.age and outcome.json.age.
    if course.protected
        && let Some(key) = &key
    {
        let jobs: Vec<(String, String)> = forks
            .iter()
            .flat_map(|f| {
                [&f.student_oid, &f.outcome_oid]
                    .into_iter()
                    .flatten()
                    .map(|oid| (f.fork.clone(), oid.clone()))
            })
            .collect();
        let blobs = fetch_blobs(client, jobs);
        for f in &mut forks {
            let open = |oid: &Option<String>| {
                oid.as_ref()
                    .and_then(|o| blobs.get(o))
                    .and_then(|b| decrypt_json(b, key))
            };
            if let Some(v) = open(&f.student_oid) {
                f.student = Some(v);
            }
            if let Some(v) = open(&f.outcome_oid) {
                f.outcome = Some(v);
            }
        }
    }
    let locked = course.protected && key.is_none();
    let mut students: Vec<StudentRow> = forks
        .iter()
        .map(|f| build_row(&course, f, locked))
        .collect();
    students.sort_by(|a, b| {
        (a.data == DataLevel::Missing)
            .cmp(&(b.data == DataLevel::Missing))
            .then_with(|| {
                a.name
                    .as_deref()
                    .unwrap_or(&a.login)
                    .to_lowercase()
                    .cmp(&b.name.as_deref().unwrap_or(&b.login).to_lowercase())
            })
    });
    Ok(Gradebook {
        repository: format!("{}/{}", course.owner, course.name),
        title: course.title,
        version: course.version,
        protected: course.protected,
        readable: key.is_some(),
        modules: course.modules,
        students,
        incomplete,
    })
}

/// Every blob under `submissions/`, as `(path, oid)`, flattened from the nested tree.
fn tree_files(tree: &Value, prefix: &str, out: &mut Vec<(String, String)>) {
    for entry in tree["entries"].as_array().into_iter().flatten() {
        let Some(name) = entry["name"].as_str() else {
            continue;
        };
        if name.is_empty() || name == "." || name == ".." || name.contains('/') {
            continue;
        }
        let path = if prefix.is_empty() {
            name.to_owned()
        } else {
            format!("{prefix}/{name}")
        };
        match entry["type"].as_str() {
            Some("blob") => {
                if let Some(oid) = entry["oid"].as_str() {
                    out.push((path, oid.to_owned()));
                }
            }
            Some("tree") => tree_files(&entry["object"], &path, out),
            _ => {}
        }
        if out.len() >= MAX_TREE {
            return;
        }
    }
}

fn student_detail_from(
    client: &Client<'_>,
    account: u64,
    repository: &str,
    fork: &str,
    device: Option<Identity>,
) -> AppResult<StudentDetail> {
    let (owner, name) = split_repo(repository).ok_or_else(|| invalid("course repository"))?;
    let (fork_owner, fork_name) = split_repo(fork).ok_or_else(|| invalid("student fork"))?;
    let course = load_course(client, owner, name, &|r| {
        course_key(account, r, device.clone()).is_some()
    })?;
    let data = client.graphql(FORK, json!({"owner": fork_owner, "repo": fork_name}))?;
    let repo = &data["data"]["repository"];
    let parent = repo["parent"]["nameWithOwner"].as_str().unwrap_or_default();
    if repo["isPrivate"] != false
        || repo["isFork"] != true
        || !parent.eq_ignore_ascii_case(&format!("{owner}/{name}"))
    {
        return Err(invalid("student fork of this course"));
    }
    let key = course_key(account, &course.recipients, device);
    let mut all = vec![];
    tree_files(&repo["tree"], "", &mut all);
    all.sort();
    // The checkpoint log is read separately, with its own limit.
    let (mut log_files, mut files): (Vec<_>, Vec<_>) = all
        .into_iter()
        .partition(|(p, _)| p.starts_with("integrity/"));
    files.truncate(MAX_FILES * 2);
    let events_truncated = log_files.len() > MAX_EVENTS;
    log_files.truncate(MAX_EVENTS);

    // Fetch every file once; `.age` files are decrypted when this device has a course key.
    let jobs: Vec<(String, String)> = files
        .iter()
        .chain(&log_files)
        .map(|(_, oid)| (fork.to_owned(), oid.clone()))
        .collect();
    let blobs = fetch_blobs(client, jobs);
    let mut clear: BTreeMap<String, Option<Vec<u8>>> = BTreeMap::new();
    for (path, oid) in &files {
        let bytes = blobs.get(oid);
        let (plain_path, content) = match path.strip_suffix(".age") {
            Some(base) => (
                base.to_owned(),
                bytes.and_then(|b| key.as_ref().and_then(|k| age::decrypt(k, b).ok())),
            ),
            None => (path.clone(), bytes.cloned()),
        };
        clear.insert(plain_path, content);
    }
    let json_of =
        |p: &str| -> Option<Value> { serde_json::from_slice(clear.get(p)?.as_ref()?).ok() };
    let fork_data = ForkData {
        fork: fork.to_owned(),
        login: repo["owner"]["login"]
            .as_str()
            .unwrap_or_default()
            .to_owned(),
        snapshot: parse_text(&repo["snapshot"]).or_else(|| json_of("snapshot.json")),
        student: json_of("student.json"),
        outcome: json_of("outcome.json"),
        student_oid: None,
        outcome_oid: None,
    };
    let locked = course.protected && key.is_none();
    let row = build_row(&course, &fork_data, locked);
    let outcome = fork_data
        .outcome
        .as_ref()
        .filter(|o| o["content_id"].as_str() == Some(&course.content_id));

    let checkpoints = outcome
        .and_then(|o| o["checkpoints"].as_array())
        .map(|list| {
            list.iter()
                .take(MAX_MODULES)
                .filter_map(|c| {
                    Some(CheckpointCell {
                        module_id: label(c["module_id"].as_str()?, 128)?,
                        title: label(c["title"].as_str()?, 180)?,
                        best_percent: c["best_percent"].as_u64().map(|n| n.min(100) as u32),
                        needed_percent: small(&c["needed_percent"]).min(100),
                        passed: c["passed"] == true,
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    let skills = outcome
        .and_then(|o| o["skills"].as_array())
        .map(|list| {
            list.iter()
                .take(200)
                .filter_map(|s| {
                    Some(SkillCell {
                        title: label(s["title"].as_str()?, 180)?,
                        state: label(s["state"].as_str()?, 40)?,
                    })
                })
                .collect()
        })
        .unwrap_or_default();

    let mut attempts: Vec<AttemptRow> = clear
        .get("attempts.jsonl")
        .and_then(|b| b.as_ref())
        .and_then(|b| std::str::from_utf8(b).ok())
        .map(|text| {
            text.lines()
                .filter_map(|line| serde_json::from_str::<Value>(line).ok())
                .filter_map(|e| {
                    let p = &e["payload"];
                    Some(AttemptRow {
                        at: label(e["at"].as_str()?, 40)?,
                        kind: label(e["type"].as_str()?, 40)?,
                        module_id: p["module_id"].as_str().and_then(|s| label(s, 128)),
                        activity_id: e["activity_id"].as_str().and_then(|s| label(s, 128)),
                        passed: p["passed"].as_bool(),
                        score: p["score"].as_u64().map(|n| n.min(1_000_000) as u32),
                        max_score: p["max_score"].as_u64().map(|n| n.min(1_000_000) as u32),
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    attempts.reverse();
    attempts.truncate(MAX_ATTEMPTS);

    let placement = json_of("placement.json").and_then(|p| {
        Some(PlacementCell {
            taken_at: label(p["taken_at"].as_str()?, 40)?,
            start_module: p["start_module"].as_str().and_then(|s| label(s, 128)),
        })
    });
    let name_history = json_of("student.json")
        .and_then(|s| s["history"].as_array().cloned())
        .unwrap_or_default()
        .iter()
        .take(50)
        .filter_map(|h| {
            let n = label(h["name"].as_str()?, 120)?;
            let r = h["register_number"]
                .as_str()
                .and_then(|s| label(s, 40))
                .unwrap_or_default();
            Some(format!("{n} · {r}"))
        })
        .collect();
    let achievements = fork_data
        .snapshot
        .as_ref()
        .and_then(|s| s["summary"]["achievements"].as_array().cloned())
        .unwrap_or_default()
        .iter()
        .take(200)
        .filter_map(|a| label(a["id"].as_str()?, 80))
        .collect();
    let sealed_records = fork_data
        .snapshot
        .as_ref()
        .map_or(0, |s| small(&s["sealed_count"]));

    // The student's own code and project files, as text.
    const KNOWN: &[&str] = &[
        "snapshot.json",
        "student.json",
        "outcome.json",
        "attempts.jsonl",
        "placement.json",
    ];
    let files: Vec<WorkFile> = clear
        .iter()
        .filter(|(p, _)| {
            !KNOWN.contains(&p.as_str())
                && !p.starts_with("integrity/")
                && !p.starts_with("sealed/")
        })
        .take(MAX_FILES)
        .map(|(path, bytes)| WorkFile {
            path: path.clone(),
            text: bytes
                .as_ref()
                .and_then(|b| String::from_utf8(b.clone()).ok())
                .filter(|t| !t.contains('\0')),
        })
        .collect();

    let log = read_log(&log_files, &blobs, key.as_ref(), &course.content_id);
    let flags = fork_data
        .snapshot
        .as_ref()
        .and_then(|s| s["integrity_flags"].as_array().cloned())
        .unwrap_or_default()
        .iter()
        .take(500)
        .filter_map(|f| {
            Some(FlagCell {
                kind: label(f["kind"].as_str()?, 60)?,
                detected_at: label(f["detected_at"].as_str()?, 40)?,
                voided_assessments: f["voided_assessments"]
                    .as_array()
                    .map_or(0, |v| v.len().min(10_000) as u32),
                frozen_xp: f["frozen_xp"].as_bool().unwrap_or(false)
                    || f["frozen_xp"].as_u64().is_some_and(|n| n > 0),
            })
        })
        .collect();

    Ok(StudentDetail {
        fork_url: format!("https://github.com/{fork}"),
        row,
        checkpoints,
        skills,
        attempts,
        placement,
        files,
        achievements,
        sealed_records,
        name_history,
        recording: !course.recipients.is_empty(),
        events_readable: key.is_some(),
        events_intact: log.intact
            && (log.events.len() as u32 >= sealed_records.min(MAX_EVENTS as u32) || key.is_none()),
        events_truncated,
        events: log.events,
        flags,
    })
}

struct Log {
    events: Vec<IntegrityEvent>,
    intact: bool,
}

/// Decrypts the checkpoint log (`integrity/000001.age`, …) and checks its chain: sequence numbers
/// run from 1 without gaps and each record names the SHA-256 of the previous ciphertext.
fn read_log(
    files: &[(String, String)],
    blobs: &HashMap<String, Vec<u8>>,
    key: Option<&Identity>,
    content_id: &str,
) -> Log {
    let mut records: Vec<(u32, &Vec<u8>)> = files
        .iter()
        .filter_map(|(path, oid)| {
            let seq = path
                .strip_prefix("integrity/")?
                .strip_suffix(".age")?
                .parse::<u32>()
                .ok()?;
            Some((seq, blobs.get(oid)?))
        })
        .collect();
    records.sort_by_key(|r| r.0);
    let mut intact = records.len() == files.len();
    let mut prev = "0".repeat(64);
    let mut events = vec![];
    for (i, (seq, bytes)) in records.iter().enumerate() {
        intact &= *seq as usize == i + 1;
        let Some(key) = key else {
            prev = crate::services::snapshot::sha256_hex(bytes);
            continue;
        };
        let record: Option<Value> = age::decrypt(key, bytes)
            .ok()
            .and_then(|clear| serde_json::from_slice(&clear).ok());
        let Some(r) = record else {
            intact = false;
            prev = crate::services::snapshot::sha256_hex(bytes);
            continue;
        };
        intact &= r["seq"].as_u64() == Some(u64::from(*seq))
            && r["prev_sealed_sha256"].as_str() == Some(prev.as_str())
            && r["content_id"].as_str() == Some(content_id);
        prev = crate::services::snapshot::sha256_hex(bytes);
        let e = &r["event"];
        let kind = e["type"]
            .as_str()
            .and_then(|s| label(s, 60))
            .unwrap_or_else(|| "unknown".into());
        let detail = (kind != "checkpoint_focus").then(|| {
            let mut rest = e.clone();
            if let Some(map) = rest.as_object_mut() {
                map.remove("type");
            }
            let text = rest.to_string();
            text.chars().take(300).collect::<String>()
        });
        events.push(IntegrityEvent {
            seq: *seq,
            at: r["sealed_at"]
                .as_str()
                .and_then(|s| label(s, 40))
                .unwrap_or_default(),
            kind,
            module_id: e["module_id"].as_str().and_then(|s| label(s, 128)),
            session_id: e["session_id"].as_i64(),
            action: e["action"].as_str().and_then(|s| label(s, 40)),
            detail,
        });
    }
    Log { events, intact }
}

// ---------------------------------------------------------------------------------------------
// Commands

fn connected(state: &AppState) -> AppResult<(String, u64)> {
    let token = state.github.token()?.ok_or_else(github::not_connected)?;
    let account = super::github::current_account(state)?.ok_or_else(github::not_connected)?;
    Ok((token, account.id))
}

/// One row per student of a course, from their forks (ADR-0033).
#[tauri::command]
pub async fn course_gradebook(
    state: State<'_, AppState>,
    repository: String,
) -> AppResult<Gradebook> {
    split_repo(&repository).ok_or_else(|| invalid("course repository"))?;
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let (token, account) = connected(&state)?;
        let http = HttpGitHub::new()?;
        let client = Client {
            http: &http,
            token: &token,
            cache: &state.gradebook_files,
        };
        let user = github::current_user(&http, &token)?;
        if user.id != account {
            return Err(github::not_connected());
        }
        gradebook(
            &client,
            account,
            &repository,
            teaching_keys::device(account),
        )
    })
    .await
    .map_err(|_| network())?
}

/// Everything one student has sent for a course (ADR-0033).
#[tauri::command]
pub async fn student_detail(
    state: State<'_, AppState>,
    repository: String,
    fork: String,
) -> AppResult<StudentDetail> {
    split_repo(&repository).ok_or_else(|| invalid("course repository"))?;
    split_repo(&fork).ok_or_else(|| invalid("student fork"))?;
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let (token, account) = connected(&state)?;
        let http = HttpGitHub::new()?;
        let client = Client {
            http: &http,
            token: &token,
            cache: &state.gradebook_files,
        };
        let user = github::current_user(&http, &token)?;
        if user.id != account {
            return Err(github::not_connected());
        }
        student_detail_from(
            &client,
            account,
            &repository,
            &fork,
            teaching_keys::device(account),
        )
    })
    .await
    .map_err(|_| network())?
}

/// Saves a gradebook the trainer exported (CSV built by the UI) to Downloads and shows it.
#[tauri::command]
pub async fn save_gradebook(
    app: tauri::AppHandle,
    course: String,
    csv: String,
) -> AppResult<super::settings::SavedFile> {
    use tauri_plugin_opener::OpenerExt;
    if !repo_name(&course) {
        return Err(invalid("course name"));
    }
    if csv.is_empty() || csv.len() > 5_000_000 {
        return Err(invalid("export"));
    }
    let dir = super::settings::downloads(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let path = super::settings::new_file(&dir, &format!("{course}-students"), "csv");
        // A byte-order mark so spreadsheet apps read names in any script correctly.
        std::fs::write(&path, format!("\u{feff}{csv}"))
            .map_err(|_| AppError::new(ErrorCode::Internal, "the file could not be saved"))?;
        let file = super::settings::saved(&path);
        let _ = app.opener().reveal_item_in_dir(&path);
        Ok(file)
    })
    .await
    .map_err(|_| AppError::new(ErrorCode::Internal, "the operation was interrupted"))?
}

#[cfg(test)]
mod tests;
