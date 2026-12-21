//! The verified course catalogue (ADR-0038).
//!
//! A course is verified only when `SOI-AD/course-catalogue` lists its exact commit. The entry is
//! public data read over HTTPS and is never trusted beyond that comparison. The last answer is
//! kept in settings, so the label works offline; not knowing never shows a course as verified
//! and never blocks learning.

use std::sync::Mutex;

use kgpractica_git::RefName;
use kgpractica_store::Store;
use kgpractica_store::courses::InstalledCourse;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use ts_rs::TS;

use crate::clock;
use crate::error::{AppError, AppResult, ErrorCode};
use crate::services::github::{GitHubHttp, Method};

const OWNER: &str = "SOI-AD";
const CATALOGUE: &str = "https://api.github.com/repos/SOI-AD/course-catalogue/contents/courses";
/// Ask GitHub again after this long, so a withdrawal is noticed the same day.
const FRESH_SECS: i64 = 60 * 60;
const MAX_VERSIONS: usize = 500;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum VerificationStatus {
    /// An SOI-AD owner approved exactly this commit.
    Verified,
    /// This commit was approved, then withdrawn.
    Withdrawn,
    NotVerified,
    /// The catalogue could not be read and no earlier copy exists.
    Unknown,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct CourseVerification {
    pub status: VerificationStatus,
    /// When the catalogue was last read (RFC 3339); `None` when it did not need reading.
    pub checked_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Entry {
    schema: u32,
    repository: String,
    content_id: String,
    versions: Vec<Version>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Version {
    commit: String,
    status: String,
}

/// The last answer: `entry` is `None` when the course is not listed.
#[derive(Debug, Clone, Serialize, Deserialize)]
struct Cached {
    at: String,
    entry: Option<Entry>,
}

/// `owner/repo` for a course that could be listed.
fn listed_repo(source_url: &str) -> Option<&str> {
    let path = source_url.strip_prefix("https://github.com/")?;
    let (owner, repo) = path.split_once('/')?;
    let ok = owner.eq_ignore_ascii_case(OWNER)
        && (1..=100).contains(&repo.len())
        && repo
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
        && !repo.starts_with('.');
    ok.then_some(repo)
}

fn parse(body: &Value, repo: &str) -> Option<Entry> {
    use base64::Engine;
    let text = body["content"].as_str()?.replace('\n', "");
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(text)
        .ok()?;
    let entry: Entry = serde_json::from_slice(&bytes).ok()?;
    let ok = entry.schema == 1
        && entry
            .repository
            .eq_ignore_ascii_case(&format!("{OWNER}/{repo}"))
        && entry.versions.len() <= MAX_VERSIONS;
    ok.then_some(entry)
}

fn fetch(http: &dyn GitHubHttp, token: Option<&str>, repo: &str) -> AppResult<Option<Entry>> {
    let url = format!("{CATALOGUE}/{repo}.json?ref=main");
    let mut r = http.request(Method::Get, &url, token, None)?;
    if r.status == 401 && token.is_some() {
        // The catalogue is public: an ended sign-in must not hide it.
        r = http.request(Method::Get, &url, None, None)?;
    }
    match r.status {
        200 => parse(&r.body, repo).map(Some).ok_or_else(unreadable),
        404 => Ok(None),
        _ => Err(unreadable()),
    }
}

fn unreadable() -> AppError {
    AppError::new(
        ErrorCode::Network,
        "The list of verified courses could not be read",
    )
}

fn age_secs(at: &str, now: &str) -> Option<i64> {
    use time::{OffsetDateTime, format_description::well_known::Rfc3339};
    let at = OffsetDateTime::parse(at, &Rfc3339).ok()?;
    let now = OffsetDateTime::parse(now, &Rfc3339).ok()?;
    Some((now - at).whole_seconds())
}

fn status(entry: Option<&Entry>, commit: &str, content_id: Option<&str>) -> VerificationStatus {
    let Some(entry) = entry else {
        return VerificationStatus::NotVerified;
    };
    if content_id.is_some_and(|id| id != entry.content_id) {
        return VerificationStatus::NotVerified;
    }
    // A withdrawn commit stays withdrawn even if it is also listed under another version.
    let mut found = VerificationStatus::NotVerified;
    for v in entry.versions.iter().filter(|v| v.commit == commit) {
        if v.status != "verified" {
            return VerificationStatus::Withdrawn;
        }
        found = VerificationStatus::Verified;
    }
    found
}

/// Reads the catalogue entry, from the saved copy when it is recent or GitHub is unreachable.
/// The store is not locked during the request.
fn lookup(
    store: &Mutex<Store>,
    http: &dyn Fn() -> AppResult<Box<dyn GitHubHttp>>,
    token: Option<&str>,
    repo: &str,
    now: &str,
) -> AppResult<Option<Cached>> {
    let lock = || {
        store
            .lock()
            .map_err(|_| AppError::new(ErrorCode::Internal, "the progress store is unavailable"))
    };
    let key = format!("catalogue:{}", repo.to_ascii_lowercase());
    let saved: Option<Cached> = lock()?
        .setting(&key)?
        .and_then(|s| serde_json::from_str(&s).ok());
    // A clock set back must not keep an old answer for ever.
    if let Some(c) = &saved
        && age_secs(&c.at, now).is_some_and(|age| (0..FRESH_SECS).contains(&age))
    {
        return Ok(saved);
    }
    match http().and_then(|h| fetch(h.as_ref(), token, repo)) {
        Ok(entry) => {
            let fresh = Cached {
                at: now.to_owned(),
                entry,
            };
            if let Ok(text) = serde_json::to_string(&fresh) {
                lock()?.set_setting(&key, &text)?;
            }
            Ok(Some(fresh))
        }
        Err(_) => Ok(saved),
    }
}

fn verdict(cached: Option<Cached>, commit: &str, content_id: Option<&str>) -> CourseVerification {
    match cached {
        Some(c) => CourseVerification {
            status: status(c.entry.as_ref(), commit, content_id),
            checked_at: Some(c.at),
        },
        None => CourseVerification {
            status: VerificationStatus::Unknown,
            checked_at: None,
        },
    }
}

const OUTSIDE: CourseVerification = CourseVerification {
    status: VerificationStatus::NotVerified,
    checked_at: None,
};

/// The label for an installed course, by the commit that is actually installed.
pub fn installed(
    store: &Mutex<Store>,
    http: &dyn Fn() -> AppResult<Box<dyn GitHubHttp>>,
    token: Option<&str>,
    course: &InstalledCourse,
) -> AppResult<CourseVerification> {
    let Some(repo) = listed_repo(&course.source_url) else {
        return Ok(OUTSIDE);
    };
    let cached = lookup(store, http, token, repo, &clock::now_rfc3339())?;
    Ok(verdict(
        cached,
        &course.commit_sha,
        Some(&course.content_id),
    ))
}

/// Before downloading: whether the commit a release or branch points to now is verified. The
/// installed course is checked again by its own commit.
pub fn source(
    store: &Mutex<Store>,
    http: &dyn Fn() -> AppResult<Box<dyn GitHubHttp>>,
    token: Option<&str>,
    source_url: &str,
    ref_name: &str,
) -> AppResult<CourseVerification> {
    let Some(repo) = listed_repo(source_url) else {
        return Ok(OUTSIDE);
    };
    let reference = RefName::parse(ref_name)
        .map_err(|e| AppError::new(ErrorCode::InvalidArgument, e.to_string()))?;
    let cached = lookup(store, http, token, repo, &clock::now_rfc3339())?;
    if cached.as_ref().is_some_and(|c| c.entry.is_none()) {
        return Ok(verdict(cached, "", None));
    }
    let commit = http().and_then(|h| {
        let name = reference.as_str();
        // Tags and branches can share a name; `git clone --branch` prefers the branch.
        for kind in ["heads", "tags"] {
            let url =
                format!("https://api.github.com/repos/{OWNER}/{repo}/commits/refs/{kind}/{name}");
            let r = h.request(Method::Get, &url, token, None)?;
            if r.status == 200 {
                return Ok(r.body["sha"].as_str().map(str::to_owned));
            }
            if !matches!(r.status, 404 | 422) {
                return Err(unreadable());
            }
        }
        Ok(None)
    });
    match commit {
        Ok(Some(sha)) => Ok(verdict(cached, &sha, None)),
        _ => Ok(verdict(None, "", None)),
    }
}

#[cfg(test)]
mod tests;
