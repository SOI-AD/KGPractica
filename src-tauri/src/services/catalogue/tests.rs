use base64::Engine;
use serde_json::json;

use super::*;
use crate::services::github::{ApiResponse, Body};

const GOOD: &str = "8538ba7ceb1ab1062807c9df4d913dc849224f16";
const PULLED: &str = "cc6913a45d6c647962e3a04c267570dba1f61629";
const URL: &str = "https://github.com/SOI-AD/oop-python-course";

/// Serves the catalogue entry, and one tag that points to `tag`.
struct Fake {
    entry: Option<Value>,
    tag: &'static str,
}

impl GitHubHttp for Fake {
    fn request(
        &self,
        _: Method,
        url: &str,
        token: Option<&str>,
        _: Option<Body>,
    ) -> AppResult<ApiResponse> {
        let (status, body) = if token == Some("ended") {
            (401, Value::Null)
        } else if url.ends_with("/contents/courses/oop-python-course.json?ref=main") {
            match &self.entry {
                Some(e) => {
                    let text = base64::engine::general_purpose::STANDARD.encode(e.to_string());
                    (200, json!({ "content": text }))
                }
                None => (404, Value::Null),
            }
        } else if url.ends_with("/commits/refs/tags/v1.0.0") {
            (200, json!({ "sha": self.tag }))
        } else {
            (404, Value::Null)
        };
        Ok(ApiResponse { status, body })
    }
}

fn entry() -> Value {
    json!({"schema": 1, "repository": "SOI-AD/oop-python-course", "repository_id": 1,
           "content_id": "oop-python", "title": "OOP", "creator": {"login": "t", "id": 2},
           "versions": [
               {"version": "1.0.0", "commit": GOOD, "tree": GOOD, "status": "verified"},
               {"version": "0.9.0", "commit": PULLED, "tree": PULLED, "status": "withdrawn"}]})
}

fn course(url: &str, commit: &str) -> InstalledCourse {
    InstalledCourse {
        content_id: "oop-python".into(),
        title: "OOP".into(),
        source_url: url.into(),
        ref_name: "v1.0.0".into(),
        commit_sha: commit.into(),
        content_version: "1.0.0".into(),
        installed_at: String::new(),
        updated_at: String::new(),
        content_dir: String::new(),
    }
}

fn store() -> Mutex<Store> {
    Mutex::new(Store::open_in_memory("2026-01-01T00:00:00Z").unwrap())
}

fn online(entry: Option<Value>, tag: &'static str) -> impl Fn() -> AppResult<Box<dyn GitHubHttp>> {
    move || {
        Ok(Box::new(Fake {
            entry: entry.clone(),
            tag,
        }))
    }
}

fn offline() -> AppResult<Box<dyn GitHubHttp>> {
    Err(AppError::new(ErrorCode::Network, "offline"))
}

#[test]
fn only_the_exact_approved_commit_is_verified() {
    let check = |url: &str, commit: &str, e: Option<Value>| {
        installed(&store(), &online(e, GOOD), None, &course(url, commit))
            .unwrap()
            .status
    };
    assert_eq!(
        check(URL, GOOD, Some(entry())),
        VerificationStatus::Verified
    );
    assert_eq!(
        check(URL, PULLED, Some(entry())),
        VerificationStatus::Withdrawn
    );
    // An edit after approval is another commit, whatever its version says.
    let edited = "a".repeat(40);
    assert_eq!(
        check(URL, &edited, Some(entry())),
        VerificationStatus::NotVerified
    );
    assert_eq!(check(URL, GOOD, None), VerificationStatus::NotVerified);
    // A copy elsewhere is not the reviewed repository.
    let copy = "https://github.com/someone/oop-python-course";
    assert_eq!(
        check(copy, GOOD, Some(entry())),
        VerificationStatus::NotVerified
    );
}

#[test]
fn a_wrong_or_damaged_entry_never_verifies() {
    let mut other = entry();
    other["repository"] = json!("SOI-AD/other");
    let mut id = entry();
    id["content_id"] = json!("other");
    for (e, want) in [
        (other, VerificationStatus::Unknown),
        (json!("nonsense"), VerificationStatus::Unknown),
        (id, VerificationStatus::NotVerified),
    ] {
        let got = installed(&store(), &online(Some(e), GOOD), None, &course(URL, GOOD)).unwrap();
        assert_eq!(got.status, want);
    }
}

#[test]
fn offline_uses_the_last_answer_and_never_guesses() {
    let s = store();
    let c = course(URL, GOOD);
    assert_eq!(
        installed(&s, &offline, None, &c).unwrap().status,
        VerificationStatus::Unknown
    );
    // An old answer is kept while GitHub is unreachable, and replaced when it is back.
    let old = Cached {
        at: "2026-01-01T00:00:00Z".into(),
        entry: serde_json::from_value(entry()).unwrap(),
    };
    s.lock()
        .unwrap()
        .set_setting(
            "catalogue:oop-python-course",
            &serde_json::to_string(&old).unwrap(),
        )
        .unwrap();
    let kept = installed(&s, &offline, None, &c).unwrap();
    assert_eq!(kept.status, VerificationStatus::Verified);
    assert_eq!(kept.checked_at.as_deref(), Some("2026-01-01T00:00:00Z"));
    let mut withdrawn = entry();
    withdrawn["versions"][0]["status"] = json!("withdrawn");
    assert_eq!(
        installed(&s, &online(Some(withdrawn), GOOD), None, &c)
            .unwrap()
            .status,
        VerificationStatus::Withdrawn
    );
    // The new answer is recent, so it needs no network.
    assert_eq!(
        installed(&s, &offline, None, &c).unwrap().status,
        VerificationStatus::Withdrawn
    );
}

#[test]
fn an_ended_sign_in_still_reads_the_public_catalogue() {
    let got = installed(
        &store(),
        &online(Some(entry()), GOOD),
        Some("ended"),
        &course(URL, GOOD),
    );
    assert_eq!(got.unwrap().status, VerificationStatus::Verified);
}

#[test]
fn before_download_a_moved_tag_is_not_verified() {
    let check = |tag, name: &str| {
        source(&store(), &online(Some(entry()), tag), None, URL, name)
            .unwrap()
            .status
    };
    assert_eq!(check(GOOD, "v1.0.0"), VerificationStatus::Verified);
    assert_eq!(
        check("bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", "v1.0.0"),
        VerificationStatus::NotVerified
    );
    assert_eq!(check(GOOD, "missing"), VerificationStatus::Unknown);
    let outside = source(&store(), &offline, None, "https://github.com/a/b", "main").unwrap();
    assert_eq!(outside, OUTSIDE);
}
