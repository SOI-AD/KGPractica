//! Read-only teaching pilot. Never give the webview the private repository credential.
use crate::{
    error::{AppError, AppResult, ErrorCode},
    services::github::{self, GitHubHttp, HttpGitHub, Method},
    state::AppState,
};
use base64::{Engine, engine::general_purpose::STANDARD};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashSet;
use tauri::State;
use ts_rs::TS;

fn denied() -> AppError {
    AppError::new(
        ErrorCode::VerificationFailed,
        "Check your teaching access, private report repository and GitHub membership.",
    )
}
fn invalid() -> AppError {
    AppError::new(
        ErrorCode::ContentInvalid,
        "The report is incomplete or contains invalid counts. Ask the publisher to rebuild it.",
    )
}
#[derive(Deserialize, Serialize, TS)]
#[ts(export)]
pub struct CourseReport {
    pub repository: String,
    pub title: String,
    pub version: String,
    pub updated: String,
    pub reporting: Option<u32>,
    pub completed: Option<u32>,
    pub concepts: Vec<ConceptReport>,
}
#[derive(Deserialize, Serialize, TS)]
#[ts(export)]
pub struct ConceptReport {
    pub title: String,
    pub proven: u32,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Registry {
    schema: u32,
    owner_id: String,
    courses: Vec<Record>,
}
#[derive(Deserialize)]
struct Record {
    creator_id: String,
    repository_id: String,
    #[serde(flatten)]
    report: CourseReport,
}

pub(super) fn slug(s: &str) -> bool {
    (1..=39).contains(&s.len())
        && !s.starts_with('-')
        && !s.ends_with('-')
        && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}
fn label(s: &str) -> bool {
    !s.trim().is_empty() && s.len() <= 180 && !s.chars().any(char::is_control)
}
fn validate(r: &CourseReport) -> bool {
    let repo = &r.repository;
    !repo.is_empty()
        && repo.len() <= 100
        && repo != "."
        && repo != ".."
        && repo
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b))
        && label(&r.title)
        && label(&r.version)
        && label(&r.updated)
        && r.concepts.len() <= 500
        && match (r.reporting, r.completed) {
            (None, None) => r.concepts.is_empty(),
            (Some(n), Some(c)) => {
                n >= 5 && c <= n && r.concepts.iter().all(|s| label(&s.title) && s.proven <= n)
            }
            _ => false,
        }
}

fn load(
    http: &dyn GitHubHttp,
    token: &str,
    expected: u64,
    scope: &str,
    all: bool,
) -> AppResult<Vec<CourseReport>> {
    let user = github::current_user(http, token)?;
    if user.id != expected {
        return Err(denied());
    }
    let get = |path: &str| -> AppResult<Value> {
        let response = http.request(
            Method::Get,
            &format!("https://api.github.com/{path}"),
            Some(token),
            None,
        )?;
        if response.status != 200 {
            return Err(denied());
        }
        Ok(response.body)
    };
    let personal = user.login.eq_ignore_ascii_case(scope);
    let mut is_owner = personal;
    let owner = if personal {
        if all {
            return Err(denied());
        }
        expected
    } else {
        let membership = get(&format!("user/memberships/orgs/{scope}"))?;
        is_owner = membership["role"] == "admin";
        if membership["state"] != "active" || (all && membership["role"] != "admin") {
            return Err(denied());
        }
        membership["organization"]["id"]
            .as_u64()
            .ok_or_else(denied)?
    };
    let audience = if all {
        "owners".to_string()
    } else {
        expected.to_string()
    };
    let path = format!("repos/{scope}/kgpractica-{audience}");
    let repo = get(&path)?;
    if repo["private"] != true
        || repo["fork"] != false
        || repo["owner"]["id"] != owner
        || (!is_owner && repo["permissions"]["push"] != false && !all)
    {
        return Err(denied());
    }
    let file = get(&format!("{path}/contents/reports.json"))?;
    if file["encoding"] != "base64" || file["type"] != "file" {
        return Err(invalid());
    }
    let bytes = STANDARD
        .decode(
            file["content"]
                .as_str()
                .ok_or_else(invalid)?
                .replace('\n', ""),
        )
        .map_err(|_| invalid())?;
    let registry: Registry = serde_json::from_slice(&bytes).map_err(|_| invalid())?;
    if registry.schema != 1
        || registry.owner_id != owner.to_string()
        || registry.courses.len() > 1000
    {
        return Err(invalid());
    }
    let mut ids = HashSet::new();
    let mut reports = vec![];
    for entry in registry.courses {
        if !all && entry.creator_id != expected.to_string() {
            return Err(denied());
        }
        if !validate(&entry.report)
            || !ids.insert(entry.repository_id.clone())
            || entry.repository_id.parse::<u64>().is_err()
        {
            return Err(invalid());
        }
        if !all {
            let course = get(&format!("repos/{scope}/{}", entry.report.repository))?;
            if course["owner"]["id"] != owner
                || course["fork"] != false
                || course["id"].as_u64().map(|v| v.to_string()) != Some(entry.repository_id)
            {
                return Err(denied());
            }
        }
        reports.push(entry.report)
    }
    Ok(reports)
}

#[tauri::command]
pub async fn teaching_reports(
    state: State<'_, AppState>,
    scope: String,
    all: bool,
) -> AppResult<Vec<CourseReport>> {
    if !slug(&scope) {
        return Err(AppError::new(
            ErrorCode::InvalidArgument,
            "Enter a GitHub account or organization name",
        ));
    }
    let state = state.inner().clone();
    let run = move || {
        let identity = || {
            super::github::current_account(&state)?
                .map(|a| a.id)
                .ok_or_else(github::not_connected)
        };
        let id = identity()?;
        let account = format!("{id}-{}", scope.to_ascii_lowercase());
        let token = keyring::Entry::new("org.kgpractica.teaching", &account)
            .ok()
            .and_then(|entry| entry.get_password().ok())
            .ok_or_else(|| AppError::new(
                ErrorCode::StorageUnavailable,
                "Set up the read-only teaching credential for this account and unlock your password store.",
            ))?;
        let http = HttpGitHub::new()?;
        let login = state.github.token()?.ok_or_else(github::not_connected)?;
        if github::current_user(&http, &login)?.id != id {
            return Err(denied());
        }
        let reports = load(&http, &token, id, &scope, all)?;
        if identity()? != id {
            return Err(denied());
        }
        Ok(reports)
    };
    tauri::async_runtime::spawn_blocking(run)
        .await
        .map_err(|_| AppError::new(ErrorCode::Internal, "The report request was interrupted"))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use github::{ApiResponse, Body};
    use serde_json::json;
    struct Mock {
        role: &'static str,
        creator: u64,
        private: bool,
    }
    impl GitHubHttp for Mock {
        fn request(
            &self,
            _: Method,
            url: &str,
            _: Option<&str>,
            _: Option<Body>,
        ) -> AppResult<ApiResponse> {
            let data = if url.ends_with("/user") {
                json!({"login":"trainer","id":42})
            } else if url.contains("/memberships/") {
                json!({"organization":{"id":11},"role":self.role,"state":"active"})
            } else if url.ends_with("reports.json") {
                let report = json!({"schema":1,"owner_id":"11","courses":[{"creator_id":self.creator.to_string(),"repository_id":"23","repository":"course","title":"Test","version":"1","updated":"today","reporting":5,"completed":4,"concepts":[]}]});
                json!({"encoding":"base64","type":"file","content":STANDARD.encode(report.to_string())})
            } else {
                json!({"private":self.private,"owner":{"id":11},"id":23,"fork":false,"permissions":{"push":false}})
            };
            Ok(ApiResponse {
                status: 200,
                body: data,
            })
        }
    }
    #[test]
    fn access_matrix() {
        let mut m = Mock {
            role: "member",
            creator: 42,
            private: true,
        };
        assert_eq!(load(&m, "", 42, "college", false).unwrap().len(), 1);
        assert!(load(&m, "", 42, "college", true).is_err());
        assert!(load(&m, "", 49, "college", false).is_err());
        m.creator = 99;
        assert!(load(&m, "", 42, "college", false).is_err());
        m.role = "admin";
        assert!(load(&m, "", 42, "college", true).is_ok());
        assert!(load(&m, "", 42, "college", false).is_err());
        m.private = false;
        assert!(load(&m, "", 42, "college", true).is_err());
    }
}
