//! Teach → Approvals (ADR-0046): SOI-AD owners see the courses waiting in the catalogue, preview
//! one as a student, and approve it or ask for changes. GitHub still decides who may merge; the
//! app adds the rules of ADR-0044 on top: never the author, only after the automatic check, only a
//! request that changes that one course's entry, and only the commit that was checked.

use std::collections::BTreeMap;

use kgpractica_git::{RefName, Remote};
use semver::Version;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tauri::{AppHandle, State};
use ts_rs::TS;

use super::course_submit::{CATALOGUE, ORG, number, refused, requests, rest};
use super::sharing::{self, Rest};
use crate::commands::authoring::open_preview;
use crate::commands::check_len;
use crate::error::{AppError, AppResult, ErrorCode};
use crate::fsutil::remove_tree;
use crate::services::authoring::{self, DraftPreview};
use crate::services::course_ai::usage::{self, AiSummary};
use crate::services::github::{Account, Method};
use crate::state::AppState;

/// At most this many waiting requests are listed.
const MAX_LISTED: usize = 50;
const MAX_NOTE: usize = 2000;

/// The catalogue's automatic check of a request.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum CheckState {
    Passed,
    Failed,
    Running,
    /// No check has run. GitHub can hold back a person's first request until an owner allows it.
    NotRun,
}

/// One course waiting for approval.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct WaitingCourse {
    pub request: u32,
    pub title: String,
    /// `SOI-AD/<name>`.
    pub repository: String,
    pub version: String,
    pub author: String,
    /// Sent by the signed-in owner, who may not approve it.
    pub mine: bool,
    /// RFC 3339.
    pub sent_at: String,
    /// A new version of a course that is already in the catalogue.
    pub update: bool,
    pub check: CheckState,
    /// An owner asked for changes, and the author has not sent a new version since.
    pub changes_requested: bool,
    /// As the author's KGPractica reported it; `None` when the request does not say.
    pub ai: Option<AiSummary>,
    /// The teacher who sent it (ADR-0048), as their KGPractica wrote it; `None` when it does not say.
    pub sender: Option<crate::services::sender::Sender>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct ReviewList {
    /// Only owners see the list.
    pub owner: bool,
    pub courses: Vec<WaitingCourse>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, TS)]
#[serde(tag = "kind", rename_all = "snake_case")]
#[ts(export)]
pub enum Decision {
    Approve,
    AskForChanges { note: String },
}

fn is_owner(rest: &Rest<'_>) -> AppResult<bool> {
    Ok(rest
        .get(&format!("/user/memberships/orgs/{ORG}"))?
        .is_some_and(|m| m["role"] == "admin" && m["state"] == "active"))
}

/// `<name>-v<version>`, the branch Submit makes.
fn course_of(branch: &str) -> Option<(String, String)> {
    let (name, version) = branch.rsplit_once("-v")?;
    Version::parse(version).ok()?;
    let safe = !name.is_empty()
        && name
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-');
    safe.then(|| (name.to_owned(), version.to_owned()))
}

fn check(rest: &Rest<'_>, head: &str) -> AppResult<CheckState> {
    let runs = rest
        .get(&format!("/repos/{CATALOGUE}/commits/{head}/check-runs"))?
        .ok_or_else(sharing::network)?;
    let runs: Vec<&Value> = runs["check_runs"]
        .as_array()
        .into_iter()
        .flatten()
        .collect();
    Ok(if runs.is_empty() {
        CheckState::NotRun
    } else if runs.iter().any(|r| {
        matches!(
            r["conclusion"].as_str(),
            Some("failure" | "timed_out" | "cancelled" | "action_required" | "startup_failure")
        )
    }) {
        CheckState::Failed
    } else if runs.iter().any(|r| r["status"] != "completed") {
        CheckState::Running
    } else {
        CheckState::Passed
    })
}

fn changes_requested(rest: &Rest<'_>, request: u32) -> AppResult<bool> {
    let reviews = rest
        .get(&format!(
            "/repos/{CATALOGUE}/pulls/{request}/reviews?per_page=100"
        ))?
        .ok_or_else(sharing::network)?;
    let mut newest = BTreeMap::new();
    for r in reviews.as_array().into_iter().flatten() {
        if let (Some(id), Some(state)) = (r["user"]["id"].as_u64(), r["state"].as_str())
            && state != "COMMENTED"
        {
            newest.insert(id, state.to_owned());
        }
    }
    Ok(newest.values().any(|s| s == "CHANGES_REQUESTED"))
}

/// The catalogue entry a request proposes, read from the request's own commit.
fn proposed_entry(rest: &Rest<'_>, pull: &Value, name: &str) -> AppResult<Option<Value>> {
    let (Some(repo), Some(head)) = (
        pull["head"]["repo"]["full_name"].as_str(),
        pull["head"]["sha"].as_str(),
    ) else {
        return Ok(None);
    };
    Ok(rest
        .file(repo, &format!("courses/{name}.json"), head)?
        .and_then(|text| serde_json::from_str(&text).ok()))
}

fn waiting(rest: &Rest<'_>, me: &Account, pull: &Value) -> AppResult<Option<WaitingCourse>> {
    let Some((name, version)) = pull["head"]["ref"].as_str().and_then(course_of) else {
        return Ok(None);
    };
    let request = number(pull)?;
    let head = pull["head"]["sha"].as_str().ok_or_else(sharing::network)?;
    let title = proposed_entry(rest, pull, &name)?
        .and_then(|e| e["title"].as_str().map(|t| t.chars().take(200).collect()))
        .unwrap_or_else(|| name.clone());
    let update = rest
        .file(CATALOGUE, &format!("courses/{name}.json"), "main")?
        .is_some();
    Ok(Some(WaitingCourse {
        request,
        title,
        repository: format!("{ORG}/{name}"),
        version,
        author: pull["user"]["login"]
            .as_str()
            .unwrap_or_default()
            .to_owned(),
        mine: pull["user"]["id"].as_u64() == Some(me.id),
        sent_at: pull["created_at"].as_str().unwrap_or_default().to_owned(),
        update,
        check: check(rest, head)?,
        changes_requested: changes_requested(rest, request)?,
        ai: pull["body"].as_str().and_then(usage::read_note),
        sender: pull["body"]
            .as_str()
            .and_then(crate::services::sender::read_note),
    }))
}

pub(super) fn list_with(rest: &Rest<'_>, me: &Account) -> AppResult<ReviewList> {
    if !is_owner(rest)? {
        return Ok(ReviewList {
            owner: false,
            courses: vec![],
        });
    }
    let mut courses = Vec::new();
    for pull in requests(rest, "state=open")?.iter().take(MAX_LISTED) {
        if let Some(course) = waiting(rest, me, pull)? {
            courses.push(course);
        }
    }
    Ok(ReviewList {
        owner: true,
        courses,
    })
}

/// The open request, after every rule that does not depend on the decision.
fn reviewable(rest: &Rest<'_>, me: &Account, request: u32) -> AppResult<(Value, String)> {
    if !is_owner(rest)? {
        return Err(refused("Only SOI-AD owners can approve courses."));
    }
    let pull = rest
        .get(&format!("/repos/{CATALOGUE}/pulls/{request}"))?
        .ok_or_else(|| refused("This request was not found."))?;
    if pull["state"] != "open" || pull["merged"] == true {
        return Err(refused(
            "This request is no longer waiting. Refresh the list.",
        ));
    }
    if pull["user"]["id"].as_u64() == Some(me.id) {
        return Err(refused(
            "You sent this course, so another SOI-AD owner must approve it.",
        ));
    }
    let (name, _) = pull["head"]["ref"]
        .as_str()
        .and_then(course_of)
        .ok_or_else(|| refused("This request was not sent by KGPractica. Look at it on GitHub."))?;
    let files = rest
        .get(&format!(
            "/repos/{CATALOGUE}/pulls/{request}/files?per_page=10"
        ))?
        .ok_or_else(sharing::network)?;
    let only_entry = files.as_array().is_some_and(|f| {
        f.len() == 1 && f[0]["filename"].as_str() == Some(&format!("courses/{name}.json"))
    });
    if !only_entry {
        return Err(refused(
            "This request changes more than this course’s entry. Look at it on GitHub.",
        ));
    }
    let head = pull["head"]["sha"]
        .as_str()
        .ok_or_else(sharing::network)?
        .to_owned();
    Ok((pull, head))
}

pub(super) fn review_with(
    rest: &Rest<'_>,
    me: &Account,
    request: u32,
    decision: &Decision,
) -> AppResult<()> {
    let (_, head) = reviewable(rest, me, request)?;
    let reviews = format!("/repos/{CATALOGUE}/pulls/{request}/reviews");
    match decision {
        Decision::AskForChanges { note } => {
            let note = note.trim();
            if note.is_empty() || note.chars().count() > MAX_NOTE {
                return Err(AppError::new(
                    ErrorCode::InvalidArgument,
                    "Write what should change, in at most 2000 letters.",
                ));
            }
            let (status, _) = rest.call(
                Method::Post,
                &reviews,
                Some(json!({"event": "REQUEST_CHANGES", "body": note, "commit_id": head})),
            )?;
            if status != 200 {
                return Err(sharing::network());
            }
        }
        Decision::Approve => {
            match check(rest, &head)? {
                CheckState::Passed => {}
                CheckState::Failed => {
                    return Err(refused(
                        "The automatic check failed. Ask the author for changes instead.",
                    ));
                }
                CheckState::Running | CheckState::NotRun => {
                    return Err(refused(
                        "The automatic check has not passed yet. Approve when it has.",
                    ));
                }
            }
            let (status, _) = rest.call(
                Method::Post,
                &reviews,
                Some(json!({"event": "APPROVE", "commit_id": head})),
            )?;
            if status != 200 {
                return Err(sharing::network());
            }
            // `sha`: GitHub merges only the commit that was checked and approved.
            let (status, _) = rest.call(
                Method::Put,
                &format!("/repos/{CATALOGUE}/pulls/{request}/merge"),
                Some(json!({"merge_method": "squash", "sha": head})),
            )?;
            match status {
                200 => {}
                405 | 409 => {
                    return Err(refused(
                        "GitHub did not add it to the list: the request changed or is not ready. Refresh the list and try again.",
                    ));
                }
                _ => return Err(sharing::network()),
            }
        }
    }
    Ok(())
}

/// The course and commit a request names, for the preview.
pub(super) fn submitted_version(
    rest: &Rest<'_>,
    request: u32,
) -> AppResult<(String, String, String)> {
    let pull = rest
        .get(&format!("/repos/{CATALOGUE}/pulls/{request}"))?
        .ok_or_else(|| refused("This request was not found."))?;
    let (name, version) = pull["head"]["ref"]
        .as_str()
        .and_then(course_of)
        .ok_or_else(|| refused("This request was not sent by KGPractica. Look at it on GitHub."))?;
    let commit = proposed_entry(rest, &pull, &name)?
        .and_then(|e| {
            e["versions"]
                .as_array()?
                .iter()
                .find(|v| v["version"] == version.as_str())?["commit"]
                .as_str()
                .map(str::to_owned)
        })
        .filter(|c| c.len() == 40 && c.chars().all(|ch| ch.is_ascii_hexdigit()))
        .ok_or_else(|| refused("The request does not name the course’s commit."))?;
    Ok((name, version, commit))
}

/// Whether the signed-in account owns SOI-AD, and the courses waiting for approval.
#[tauri::command]
pub async fn list_reviews(state: State<'_, AppState>) -> AppResult<ReviewList> {
    sharing::run(&state, |http, token, me, _| {
        list_with(&rest(http, token), me)
    })
    .await
}

/// Approves a waiting course and adds it to the catalogue, or asks its author for changes.
#[tauri::command]
pub async fn review_course(
    state: State<'_, AppState>,
    request: u32,
    decision: Decision,
) -> AppResult<()> {
    if let Decision::AskForChanges { note } = &decision {
        check_len(note, "the note", MAX_NOTE * 4)?;
    }
    sharing::run(&state, move |http, token, me, _| {
        review_with(&rest(http, token), me, request, &decision)
    })
    .await
}

/// Opens the exact version a request names as a student sees it, like a draft's preview.
#[tauri::command]
pub async fn preview_submitted(
    app: AppHandle,
    state: State<'_, AppState>,
    request: u32,
) -> AppResult<DraftPreview> {
    let app_state = state.inner().clone();
    sharing::run(&state, move |http, token, _, _| {
        let (name, version, commit) = submitted_version(&rest(http, token), request)?;
        let remote = Remote::parse(&format!("https://github.com/{ORG}/{name}"))
            .map_err(|_| sharing::network())?;
        let tag = RefName::parse(&format!("v{version}"))
            .map_err(|e| AppError::new(ErrorCode::InvalidArgument, e.to_string()))?;
        let staging = app_state
            .paths
            .staging_dir
            .join(format!("review-{}", uuid::Uuid::new_v4()));
        let prepared = (|| {
            app_state.git.clone_shallow(&remote, &tag, &staging)?;
            if app_state.git.head_commit(&staging)? != commit {
                return Err(refused(
                    "The course on GitHub is not the version this request names. Ask the author to submit again.",
                ));
            }
            authoring::prepare_preview_at(&app_state.paths, &staging)
        })();
        let _ = remove_tree(&staging);
        open_preview(&app, &app_state, prepared?)
    })
    .await
}

#[cfg(test)]
mod tests;
