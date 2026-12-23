use std::sync::Mutex;

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use serde_json::{Value, json};

use super::*;
use crate::services::github::{ApiResponse, Body, GitHubHttp};

const HEAD: &str = "5555555555555555555555555555555555555555";
const COMMIT: &str = "cccccccccccccccccccccccccccccccccccccccc";

/// A scripted GitHub: one catalogue with open requests, and what the app sent to it.
struct Fake {
    owner: bool,
    pulls: Vec<Value>,
    files: Value,
    runs: Value,
    reviews: Value,
    listed: bool,
    sent: Mutex<Vec<(Method, String, Value)>>,
}

impl Fake {
    fn new() -> Self {
        Self {
            owner: true,
            pulls: vec![pull(1, "shop-course-v1.2.0", 42), pull(2, "fix-readme", 42)],
            files: json!([{"filename": "courses/shop-course.json"}]),
            runs: json!({"check_runs": [{"status": "completed", "conclusion": "success"}]}),
            reviews: json!([]),
            listed: false,
            sent: Mutex::default(),
        }
    }

    fn sent(&self) -> Vec<(Method, String, Value)> {
        self.sent.lock().unwrap().clone()
    }
}

fn pull(number: u32, branch: &str, author: u64) -> Value {
    json!({
        "number": number, "state": "open", "merged": false,
        "created_at": "2026-12-22T10:00:00Z",
        "user": {"id": author, "login": "ada"},
        "head": {"ref": branch, "sha": HEAD, "repo": {"full_name": "ada/course-catalogue"}},
        "body": "**Shop**, version 1.2.0\n\nAI use: 1,500 tokens in 2 requests.\n\n<!-- kgpractica-ai-usage {\"requests\":2,\"usage\":{\"input\":1000,\"cached\":0,\"output\":200,\"thinking\":300},\"wasted\":0,\"by_part\":[]} -->",
    })
}

fn entry() -> String {
    json!({"title": "Shop totals", "versions": [{"version": "1.2.0", "commit": COMMIT}]})
        .to_string()
}

fn ok(status: u16, body: Value) -> AppResult<ApiResponse> {
    Ok(ApiResponse { status, body })
}

impl GitHubHttp for Fake {
    fn request(
        &self,
        method: Method,
        url: &str,
        _token: Option<&str>,
        body: Option<Body>,
    ) -> AppResult<ApiResponse> {
        let path = url.strip_prefix("https://api.github.com").unwrap();
        if method != Method::Get {
            let Some(Body::Json(body)) = body else {
                panic!("no body")
            };
            self.sent
                .lock()
                .unwrap()
                .push((method, path.to_owned(), body));
            return ok(200, json!({}));
        }
        let cat = "/repos/SOI-AD/course-catalogue";
        if path == "/user/memberships/orgs/SOI-AD" {
            let role = if self.owner { "admin" } else { "member" };
            return ok(200, json!({"role": role, "state": "active"}));
        }
        if path == format!("{cat}/pulls?per_page=100&state=open") {
            return ok(200, json!(self.pulls));
        }
        if path == format!("{cat}/commits/{HEAD}/check-runs") {
            return ok(200, self.runs.clone());
        }
        if path.starts_with("/repos/ada/course-catalogue/contents/courses/shop-course.json") {
            let content = STANDARD.encode(entry());
            return ok(
                200,
                json!({"type": "file", "encoding": "base64", "content": content}),
            );
        }
        if path.starts_with(&format!("{cat}/contents/")) {
            return if self.listed {
                ok(
                    200,
                    json!({"type": "file", "encoding": "base64", "content": STANDARD.encode(entry())}),
                )
            } else {
                ok(404, Value::Null)
            };
        }
        if let Some(rest) = path.strip_prefix(&format!("{cat}/pulls/")) {
            let (n, tail) = rest.split_once('/').unwrap_or((rest, ""));
            let n: usize = n.parse().unwrap();
            return match tail {
                "" => ok(200, self.pulls[n - 1].clone()),
                "reviews?per_page=100" => ok(200, self.reviews.clone()),
                "files?per_page=10" => ok(200, self.files.clone()),
                _ => panic!("unexpected {path}"),
            };
        }
        panic!("unexpected {method:?} {path}")
    }
}

fn owner() -> Account {
    Account {
        login: "bob".to_owned(),
        id: 7,
    }
}

fn message(e: AppError) -> String {
    e.message
}

#[test]
fn only_owners_see_the_waiting_courses() {
    let mut f = Fake::new();
    f.owner = false;
    let list = list_with(&rest(&f, "t"), &owner()).unwrap();
    assert_eq!(
        list,
        ReviewList {
            owner: false,
            courses: vec![]
        }
    );
    let e = review_with(&rest(&f, "t"), &owner(), 1, &Decision::Approve).unwrap_err();
    assert!(message(e).contains("Only SOI-AD owners"));
    assert!(f.sent().is_empty());
}

#[test]
fn a_waiting_course_shows_its_author_check_and_ai_use() {
    let f = Fake::new();
    let list = list_with(&rest(&f, "t"), &owner()).unwrap();
    assert!(list.owner);
    // A request that KGPractica did not send is left out.
    assert_eq!(list.courses.len(), 1);
    let c = &list.courses[0];
    assert_eq!(
        (
            c.request,
            c.title.as_str(),
            c.repository.as_str(),
            c.version.as_str()
        ),
        (1, "Shop totals", "SOI-AD/shop-course", "1.2.0")
    );
    assert_eq!((c.author.as_str(), c.mine, c.update), ("ada", false, false));
    assert_eq!((c.check, c.changes_requested), (CheckState::Passed, false));
    assert_eq!(c.ai.as_ref().unwrap().usage.total(), 1500);
    // Sent by the owner looking at it.
    let me = Account {
        login: "ada".to_owned(),
        id: 42,
    };
    assert!(list_with(&rest(&f, "t"), &me).unwrap().courses[0].mine);
}

#[test]
fn approving_merges_exactly_the_checked_commit() {
    let f = Fake::new();
    review_with(&rest(&f, "t"), &owner(), 1, &Decision::Approve).unwrap();
    let sent = f.sent();
    assert_eq!(sent.len(), 2);
    assert_eq!(sent[0].0, Method::Post);
    assert_eq!(sent[0].2, json!({"event": "APPROVE", "commit_id": HEAD}));
    assert_eq!(
        (sent[1].0, sent[1].1.as_str()),
        (Method::Put, "/repos/SOI-AD/course-catalogue/pulls/1/merge")
    );
    assert_eq!(sent[1].2, json!({"merge_method": "squash", "sha": HEAD}));
}

#[test]
fn the_author_and_unchecked_or_wider_requests_are_never_approved() {
    let me = Account {
        login: "ada".to_owned(),
        id: 42,
    };
    let f = Fake::new();
    let e = review_with(&rest(&f, "t"), &me, 1, &Decision::Approve).unwrap_err();
    assert!(message(e).contains("another SOI-AD owner"));

    for (runs, says) in [
        (
            json!({"check_runs": [{"status": "in_progress", "conclusion": null}]}),
            "not passed yet",
        ),
        (json!({"check_runs": []}), "not passed yet"),
        (
            json!({"check_runs": [{"status": "completed", "conclusion": "failure"}]}),
            "check failed",
        ),
    ] {
        let mut f = Fake::new();
        f.runs = runs;
        let e = review_with(&rest(&f, "t"), &owner(), 1, &Decision::Approve).unwrap_err();
        assert!(message(e).contains(says), "{says}");
        assert!(f.sent().is_empty());
    }

    let mut f = Fake::new();
    f.files = json!([{"filename": "courses/shop-course.json"}, {"filename": ".github/x.yml"}]);
    let e = review_with(&rest(&f, "t"), &owner(), 1, &Decision::Approve).unwrap_err();
    assert!(message(e).contains("more than this course"));

    let mut f = Fake::new();
    f.pulls[0]["state"] = json!("closed");
    let e = review_with(&rest(&f, "t"), &owner(), 1, &Decision::Approve).unwrap_err();
    assert!(message(e).contains("no longer waiting"));
    assert!(f.sent().is_empty());

    let f = Fake::new();
    let e = review_with(&rest(&f, "t"), &owner(), 2, &Decision::Approve).unwrap_err();
    assert!(message(e).contains("not sent by KGPractica"));
}

#[test]
fn asking_for_changes_sends_the_note_even_before_the_check() {
    let mut f = Fake::new();
    f.runs = json!({"check_runs": []});
    let empty = Decision::AskForChanges {
        note: "  ".to_owned(),
    };
    assert!(review_with(&rest(&f, "t"), &owner(), 1, &empty).is_err());
    let note = Decision::AskForChanges {
        note: " Module 2 needs hints. ".to_owned(),
    };
    review_with(&rest(&f, "t"), &owner(), 1, &note).unwrap();
    assert_eq!(
        f.sent()[0].2,
        json!({"event": "REQUEST_CHANGES", "body": "Module 2 needs hints.", "commit_id": HEAD})
    );
}

#[test]
fn an_owner_sees_whether_changes_were_asked_and_whether_it_is_an_update() {
    let mut f = Fake::new();
    f.listed = true;
    f.reviews = json!([
        {"user": {"id": 7}, "state": "CHANGES_REQUESTED"},
        {"user": {"id": 8}, "state": "COMMENTED"},
    ]);
    let c = &list_with(&rest(&f, "t"), &owner()).unwrap().courses[0];
    assert!(c.update && c.changes_requested);
}

#[test]
fn the_preview_uses_the_commit_the_request_names() {
    let f = Fake::new();
    let (name, version, commit) = submitted_version(&rest(&f, "t"), 1).unwrap();
    assert_eq!(
        (name.as_str(), version.as_str(), commit.as_str()),
        ("shop-course", "1.2.0", COMMIT)
    );
    assert!(submitted_version(&rest(&f, "t"), 2).is_err());
}

#[test]
fn only_branches_that_submit_makes_name_a_course() {
    assert_eq!(
        course_of("shop-course-v1.2.0"),
        Some(("shop-course".to_owned(), "1.2.0".to_owned()))
    );
    assert_eq!(course_of("fix-readme"), None);
    assert_eq!(course_of("Shop-v1.0.0"), None);
    assert_eq!(course_of("../x-v1.0.0"), None);
    assert_eq!(course_of("-v1.0.0"), None);
}
