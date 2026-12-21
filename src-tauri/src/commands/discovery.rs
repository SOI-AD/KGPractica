//! Live Teach workspace. Read existing summaries only, never student responses.
use super::teaching::{ConceptReport, CourseReport};
use crate::services::teaching_keys;
use crate::{
    error::{AppError, AppResult, ErrorCode},
    services::github::{self, Body, GitHubHttp, HttpGitHub, Method},
    state::AppState,
};
use age::x25519::Identity;
use base64::{Engine, engine::general_purpose::STANDARD};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::{BTreeMap, HashSet};
use tauri::State;
use ts_rs::TS;

#[derive(Serialize, TS)]
#[ts(export)]
pub struct TeachingView {
    pub recipient: Option<String>,
    pub encrypted: BTreeMap<String, EncryptedProgress>,
    pub organizations: Vec<String>,
    pub courses: Vec<CourseReport>,
    pub check_membership: bool,
    pub incomplete: bool,
}

#[derive(Serialize, TS, Default)]
#[ts(export)]
pub struct EncryptedProgress {
    published_at: Option<String>,
    locked: bool,
    incomplete: bool,
    reporting: Option<u32>,
    completed: Option<u32>,
}

#[derive(Deserialize)]
struct Outcome {
    content_id: String,
    course_complete: bool,
}

fn open_outcome(body: &Value, identity: &Identity, id: &str) -> Option<bool> {
    if body["encoding"] != "base64" {
        return None;
    }
    let ciphertext = STANDARD
        .decode(body["content"].as_str()?.replace('\n', ""))
        .ok()?;
    if ciphertext.len() > 700_000 {
        return None;
    }
    let clear = age::decrypt(identity, &ciphertext).ok()?;
    let outcome: Outcome = serde_json::from_slice(&clear).ok()?;
    (outcome.content_id == id).then_some(outcome.course_complete)
}

fn error() -> AppError {
    AppError::new(
        ErrorCode::Network,
        "GitHub could not finish syncing. Check your access and try again later.",
    )
}
fn denied() -> AppError {
    AppError::new(
        ErrorCode::VerificationFailed,
        "Sign in again or check your organization ownership.",
    )
}

#[derive(Deserialize)]
struct Published {
    schema: u32,
    repository: String,
    content_id: String,
    version: String,
    generated_at: String,
    reporting: Option<u32>,
    completed: Option<u32>,
    incomplete: bool,
}
fn open_report(
    blob: &[u8],
    key: &Identity,
    repo: &str,
    id: &str,
    version: &str,
) -> Option<EncryptedProgress> {
    let clear = age::decrypt(key, blob).ok()?;
    let r: Published = serde_json::from_slice(&clear).ok()?;
    let date = time::OffsetDateTime::parse(
        &r.generated_at,
        &time::format_description::well_known::Rfc3339,
    )
    .ok()?;
    let age = time::OffsetDateTime::now_utc() - date;
    if r.schema != 1
        || !r.repository.eq_ignore_ascii_case(repo)
        || r.content_id != id
        || r.version != version
        || age < time::Duration::minutes(-5)
        || age > time::Duration::hours(24)
    {
        return None;
    }
    match (r.reporting, r.completed) {
        (Some(n), Some(c)) if n >= 5 && c <= n => (),
        (None, None) => (),
        _ => return None,
    }
    Some(EncryptedProgress {
        published_at: Some(r.generated_at),
        locked: false,
        incomplete: r.incomplete,
        reporting: r.reporting,
        completed: r.completed,
    })
}
struct Client<'a> {
    http: &'a dyn GitHubHttp,
    token: &'a str,
}
impl Client<'_> {
    fn memberships(&self) -> AppResult<Option<(Vec<String>, HashSet<String>)>> {
        let mut names = vec![];
        let mut members = HashSet::new();
        for page in 1..=20 {
            let r=self.http.request(Method::Get,&format!("https://api.github.com/user/memberships/orgs?state=active&per_page=50&page={page}"),Some(self.token),None)?;
            if matches!(r.status, 403 | 404) {
                return Ok(None);
            }
            if r.status != 200 {
                return Err(error());
            }
            let rows = r.body.as_array().ok_or_else(error)?;
            for row in rows {
                if row["state"] == "active"
                    && matches!(row["role"].as_str(), Some("member" | "admin"))
                {
                    let login = row["organization"]["login"].as_str().ok_or_else(error)?;
                    members.insert(login.to_owned());
                }
                if row["role"] == "admin" && row["state"] == "active" {
                    let name = row["organization"]["login"].as_str().ok_or_else(error)?;
                    names.push(name.to_owned())
                }
            }
            if rows.len() < 50 {
                names.sort();
                names.dedup();
                return Ok(Some((names, members)));
            }
        }
        Err(error())
    }
    // Only the actor and immutable repository ID of a public repository creation count.
    fn creations(&self, login: &str, account: u64) -> HashSet<u64> {
        let mut ids = HashSet::new();
        for page in 1..=6 {
            let url = format!(
                "https://api.github.com/users/{login}/events/public?per_page=50&page={page}"
            );
            let Ok(r) = self.http.request(Method::Get, &url, Some(self.token), None) else {
                break;
            };
            if r.status != 200 {
                break;
            }
            let Some(events) = r.body.as_array() else {
                break;
            };
            for event in events {
                if event["type"] == "CreateEvent"
                    && event["payload"]["ref_type"] == "repository"
                    && event["actor"]["id"] == account
                    && let Some(id) = event["repo"]["id"].as_u64()
                {
                    ids.insert(id);
                }
            }
            if events.len() < 50 {
                break;
            }
        }
        ids
    }
    fn published(&self, repo: &str) -> Option<Vec<u8>> {
        let name = repo.strip_prefix("SOI-AD/")?;
        if name.is_empty()
            || name.len() > 100
            || !name
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b))
        {
            return None;
        }
        let url = format!(
            "https://api.github.com/repos/SOI-AD/KGPractica/contents/reports/{}.json?ref=kgpractica-analytics",
            name.to_ascii_lowercase()
        );
        let response = self
            .http
            .request(Method::Get, &url, Some(self.token), None)
            .ok()?;
        if response.status != 200 || response.body["encoding"] != "base64" {
            return None;
        }
        let bytes = STANDARD
            .decode(response.body["content"].as_str()?.replace('\n', ""))
            .ok()?;
        let payload: Value = serde_json::from_slice(&bytes).ok()?;
        STANDARD.decode(payload["ciphertext"].as_str()?).ok()
    }
    fn encrypted(&self, fork: &Value, identity: &Identity, id: &str) -> Option<bool> {
        let path = fork["nameWithOwner"].as_str()?;
        let (owner, name) = path.split_once('/')?;
        if !super::teaching::slug(owner)
            || name.is_empty()
            || name.len() > 100
            || name == "."
            || name == ".."
            || !name
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b))
        {
            return None;
        }
        let hash = fork["outcome"]["oid"].as_str()?;
        if hash.len() != 40 || !hash.bytes().all(|b| b.is_ascii_hexdigit()) {
            return None;
        }
        let r = self
            .http
            .request(
                Method::Get,
                &format!("https://api.github.com/repos/{path}/git/blobs/{hash}"),
                Some(self.token),
                None,
            )
            .ok()?;
        if r.status != 200 || r.body["sha"] != hash {
            return None;
        }
        open_outcome(&r.body, identity, id)
    }
    fn query(&self, query: &str, vars: Value) -> AppResult<Value> {
        let r = self.http.request(
            Method::Post,
            "https://api.github.com/graphql",
            Some(self.token),
            Some(Body::Json(json!({"query":query,"variables":vars}))),
        )?;
        if r.status != 200 || !r.body["errors"].is_null() || !r.body["data"].is_object() {
            return Err(error());
        }
        Ok(r.body)
    }
}
const PERSONAL: &str = r#"query($cursor:String){viewer{repositories(first:20,after:$cursor,ownerAffiliations:[OWNER,ORGANIZATION_MEMBER,COLLABORATOR],privacy:PUBLIC,isFork:false,orderBy:{field:UPDATED_AT,direction:DESC}){pageInfo{hasNextPage endCursor} nodes{...Course}}}}
fragment Course on Repository{databaseId name owner{login} defaultBranchRef{target{... on Commit{history(first:50,path:"manifest.json"){pageInfo{hasNextPage} nodes{author{user{login}}}}}}} isPrivate isFork updatedAt forkCount manifest:object(expression:"HEAD:manifest.json"){... on Blob{text}} descriptor:object(expression:"HEAD:course.json"){... on Blob{text}}}"#;
const ORGANIZATION: &str = r#"query($cursor:String,$owner:String!){organization(login:$owner){repositories(first:20,after:$cursor,privacy:PUBLIC,isFork:false,orderBy:{field:UPDATED_AT,direction:DESC}){pageInfo{hasNextPage endCursor} nodes{...Course}}}}
fragment Course on Repository{name owner{login} isPrivate isFork updatedAt forkCount manifest:object(expression:"HEAD:manifest.json"){... on Blob{text}} descriptor:object(expression:"HEAD:course.json"){... on Blob{text}}}"#;
const FORKS: &str = r#"query($owner:String!,$repo:String!,$cursor:String){repository(owner:$owner,name:$repo){isPrivate isFork forks(first:10,after:$cursor){pageInfo{hasNextPage endCursor} nodes{isPrivate nameWithOwner owner{login} outcome:object(expression:"main:submissions/outcome.json.age"){oid} snapshot:object(expression:"main:submissions/snapshot.json"){... on Blob{text}}}}}}"#;

fn next(connection: &Value) -> AppResult<Option<String>> {
    if connection["pageInfo"]["hasNextPage"]
        .as_bool()
        .ok_or_else(error)?
    {
        Ok(Some(
            connection["pageInfo"]["endCursor"]
                .as_str()
                .ok_or_else(error)?
                .to_owned(),
        ))
    } else {
        Ok(None)
    }
}

#[derive(Deserialize)]
struct Snapshot {
    content_id: String,
    content_version: String,
    installation_id: String,
    summary: Summary,
}
#[derive(Deserialize)]
struct Summary {
    modules: Vec<Module>,
}
#[derive(Deserialize)]
struct Module {
    module_id: String,
    activities_passed: u32,
    activities_total: u32,
}

#[derive(Default)]
struct Totals {
    installations: HashSet<String>,
    accounts: HashSet<String>,
    done: u32,
    modules: BTreeMap<String, (u32, u32)>,
}
impl Totals {
    fn observe(&mut self, node: &Value, id: &str, version: &str) -> Option<()> {
        if node["isPrivate"] != false {
            return None;
        }
        let login = node["owner"]["login"].as_str()?.to_ascii_lowercase();
        let s: Snapshot = serde_json::from_str(node["snapshot"]["text"].as_str()?).ok()?;
        let rows = s.summary.modules;
        let mut seen = HashSet::new();
        if s.content_id != id
            || s.content_version != version
            || s.installation_id.is_empty()
            || self.installations.contains(&s.installation_id)
            || self.accounts.contains(&login)
            || rows.is_empty()
            || rows.len() > 500
            || rows.iter().any(|m| {
                m.module_id.is_empty()
                    || m.module_id.len() > 128
                    || !seen.insert(&m.module_id)
                    || m.activities_passed > m.activities_total
            })
            || !rows.iter().any(|m| m.activities_total > 0)
        {
            return None;
        }
        self.installations.insert(s.installation_id);
        self.accounts.insert(login);
        if rows
            .iter()
            .all(|m| m.activities_passed == m.activities_total)
        {
            self.done += 1
        }
        for m in rows {
            if m.activities_total > 0 {
                let pair = self.modules.entry(m.module_id).or_default();
                pair.0 += 1;
                pair.1 += u32::from(m.activities_passed == m.activities_total);
            }
        }
        Some(())
    }
    fn finish(self, report: &mut CourseReport) {
        let n = self.accounts.len() as u32;
        if n < 5 {
            return;
        }
        report.reporting = Some(n);
        report.completed = Some(self.done);
        report.concepts = self
            .modules
            .into_iter()
            .filter(|(_, counts)| counts.0 == n)
            .map(|(title, (_, proven))| ConceptReport { title, proven })
            .collect();
        report.concepts.sort_by_key(|c| c.proven);
    }
}
// History is only an attribution hint for the public catalog. It never grants decryption rights.
fn created_course(node: &Value, login: &str) -> bool {
    let history = &node["defaultBranchRef"]["target"]["history"];
    history["pageInfo"]["hasNextPage"] == false
        && history["nodes"]
            .as_array()
            .and_then(|a| a.last())
            .is_some_and(|c| c["author"]["user"]["login"] == login)
}

fn sync(
    client: &Client<'_>,
    expected: u64,
    org: Option<&str>,
    get_key: impl FnOnce(u64) -> Option<Identity>,
    state: Option<&AppState>,
) -> AppResult<TeachingView> {
    let account = github::current_user(client.http, client.token)?;
    if account.id != expected {
        return Err(denied());
    }
    // Only GitHub refusing the list means access is missing. A failed request must not ask the
    // trainer to sign in again.
    let (memberships, refused) = match client.memberships() {
        Ok(None) => (None, true),
        Ok(found) => (found, false),
        Err(e) if org.is_some() => return Err(e),
        Err(_) => (None, false),
    };
    let (organizations, members) = memberships.unwrap_or_default();
    let device = get_key(expected);
    let mut result = TeachingView {
        recipient: device.as_ref().map(|k| k.to_public().to_string()),
        encrypted: BTreeMap::new(),
        check_membership: refused,
        organizations,
        courses: vec![],

        incomplete: false,
    };
    let (owner, query, field) = if let Some(name) = org {
        if !result.organizations.iter().any(|n| n == name) {
            return Err(denied());
        }
        (name, ORGANIZATION, "organization")
    } else {
        (account.login.as_str(), PERSONAL, "viewer")
    };
    let mut cursor = None::<String>;
    let mut remaining = 120;
    let mut encrypted_budget = 500;
    let mut repos = HashSet::new();
    let mut creations = None;
    for page in 0..50 {
        let data = client.query(query, json!({"owner":owner,"cursor":cursor}))?;
        let conn = &data["data"][field]["repositories"];
        for node in conn["nodes"].as_array().ok_or_else(error)? {
            let Some(repo_owner) = node["owner"]["login"].as_str() else {
                continue;
            };
            if repo_owner != owner && (org.is_some() || !members.contains(repo_owner)) {
                continue;
            }
            if node["isPrivate"] != false || node["isFork"] != false {
                continue;
            }
            let Some(text) = node["manifest"]["text"].as_str() else {
                continue;
            };
            let Ok(manifest) = serde_json::from_str::<Value>(text) else {
                continue;
            };
            let (Some(id), Some(version), Some(repo)) = (
                manifest["content_id"].as_str(),
                manifest["content_version"].as_str(),
                node["name"].as_str(),
            ) else {
                continue;
            };
            if !manifest["schema_version"].is_string()
                || !manifest["minimum_app_version"].is_string()
                || version.is_empty()
                || id.is_empty()
                || id.len() > 128
                || version.len() > 64
                || !manifest["required_features"].is_array()
                || !manifest["course_file"].is_string()
                || !repos.insert(format!("{repo_owner}/{repo}"))
            {
                continue;
            }
            if repo_owner != owner && !created_course(node, &account.login) {
                let Some(repo_id) = node["databaseId"].as_u64() else {
                    continue;
                };
                let key = format!("created-repository:{expected}:{repo_id}");
                let saved = state
                    .and_then(|s| s.store().ok()?.setting(&key).ok().flatten())
                    .as_deref()
                    == Some(repo_owner);
                if !saved {
                    let ids =
                        creations.get_or_insert_with(|| client.creations(&account.login, expected));
                    if !ids.contains(&repo_id) {
                        continue;
                    }
                    if let Some(s) = state {
                        s.store()?.set_setting(&key, repo_owner)?;
                    }
                }
            }
            let desc = if manifest["course_file"] == "course.json" {
                serde_json::from_str::<Value>(node["descriptor"]["text"].as_str().unwrap_or(""))
                    .ok()
            } else {
                None
            };
            let title = desc
                .as_ref()
                .and_then(|d| d["title"].as_str())
                .filter(|s| !s.is_empty() && s.len() <= 180)
                .unwrap_or(repo);
            let mut report = CourseReport {
                repository: format!("{repo_owner}/{repo}"),
                title: title.to_owned(),
                version: version.to_owned(),
                updated: node["updatedAt"]
                    .as_str()
                    .unwrap_or("")
                    .chars()
                    .take(10)
                    .collect(),
                reporting: None,
                completed: None,
                concepts: vec![],
            };
            let protected = manifest["protect_submissions"] == true;
            let mut progress = EncryptedProgress::default();
            let recipients = manifest["trainer_recipients"].as_array();
            let mut imported = None;
            if protected && let Some(keys) = recipients {
                for public in keys.iter().take(16).filter_map(Value::as_str) {
                    if result.recipient.as_deref() == Some(public) {
                        break;
                    }
                    if let Some(k) = teaching_keys::lookup(expected, public) {
                        imported = Some(k);
                        break;
                    }
                }
            }
            let identity = imported.as_ref().or_else(|| {
                device.as_ref().filter(|_| {
                    recipients.is_some_and(|keys| {
                        keys.iter()
                            .any(|k| k.as_str() == result.recipient.as_deref())
                    })
                })
            });
            progress.locked = identity.is_none();
            if protected
                && (device.is_some() || identity.is_some())
                && let Some(blob) = client.published(&report.repository)
                && let Some(summary) = device
                    .as_ref()
                    .into_iter()
                    .chain(imported.as_ref())
                    .find_map(|key| open_report(&blob, key, &report.repository, id, version))
                && (summary.reporting.is_some() || identity.is_none())
            {
                progress = summary;
            }

            let mut blobs = HashSet::new();
            let mut decrypted = 0;
            let mut complete = 0;
            if node["forkCount"].as_u64().unwrap_or(0) > 0 {
                let mut after = None::<String>;
                let mut stats = Totals::default();
                loop {
                    if remaining == 0 {
                        progress.incomplete = true;
                        result.incomplete = true;
                        break;
                    }
                    remaining -= 1;
                    let Ok(forks) = client.query(
                        FORKS,
                        json!({"owner":repo_owner,"repo":repo,"cursor":after}),
                    ) else {
                        result.incomplete = true;
                        progress.incomplete = true;
                        break;
                    };
                    let source = &forks["data"]["repository"];
                    if source["isPrivate"] != false || source["isFork"] != false {
                        return Err(denied());
                    }
                    let list = &source["forks"];
                    for fork in list["nodes"].as_array().ok_or_else(error)? {
                        if stats.observe(fork, id, version).is_some()
                            && protected
                            && progress.published_at.is_none()
                            && let Some(key) = identity
                        {
                            if !fork["outcome"]["oid"]
                                .as_str()
                                .is_some_and(|oid| blobs.insert(oid.to_string()))
                            {
                                progress.incomplete = true;
                                continue;
                            }
                            if encrypted_budget == 0 {
                                progress.incomplete = true;
                                continue;
                            }
                            encrypted_budget -= 1;
                            if let Some(done) = client.encrypted(fork, key, id) {
                                decrypted += 1;
                                complete += u32::from(done)
                            } else {
                                progress.incomplete = true
                            }
                        }
                    }
                    after = next(list)?;
                    if after.is_none() {
                        stats.finish(&mut report);
                        if decrypted >= 5 {
                            progress.reporting = Some(decrypted);
                            progress.completed = Some(complete)
                        }
                        break;
                    }
                }
            }
            if protected {
                result.encrypted.insert(report.repository.clone(), progress);
            }
            result.courses.push(report)
        }
        cursor = next(conn)?;
        if cursor.is_none() {
            break;
        }
        if page == 49 {
            result.incomplete = true
        }
    }
    Ok(result)
}

#[tauri::command]
pub async fn sync_teaching(
    state: State<'_, AppState>,
    organization: Option<String>,
) -> AppResult<TeachingView> {
    if organization
        .as_ref()
        .is_some_and(|name| !super::teaching::slug(name))
    {
        return Err(AppError::new(
            ErrorCode::InvalidArgument,
            "Choose a valid organization",
        ));
    }
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let token = state.github.token()?.ok_or_else(github::not_connected)?;
        let account = super::github::current_account(&state)?.ok_or_else(github::not_connected)?;
        let http = HttpGitHub::new()?;
        let view = sync(
            &Client {
                http: &http,
                token: &token,
            },
            account.id,
            organization.as_deref(),
            teaching_keys::device,
            Some(&state),
        )?;
        // The account must not have changed meanwhile; a renewed token is still the same account.
        if super::github::current_account(&state)?.map(|a| a.id) != Some(account.id) {
            return Err(denied());
        }
        if let Some(public) = &view.recipient {
            share_public(&state, account.id, public);
        }
        Ok(view)
    })
    .await
    .map_err(|_| error())?
}

/// A local authoring agent can read only this public recipient. Never overwrite an existing file.
fn share_public(state: &AppState, account: u64, public: &str) {
    use std::io::Write;
    let file = state.paths.data_dir.join(format!("teaching-{account}.pub"));
    if let Ok(mut output) = std::fs::File::create_new(file) {
        let _ = writeln!(output, "{public}");
    }
}

#[derive(Serialize, TS)]
#[ts(export)]
pub struct TeachingRecipient {
    /// The signed-in trainer's numeric GitHub ID.
    #[ts(type = "number")]
    pub github_id: u64,
    /// The public X25519 recipient of this device's key; `None` if the password store is locked.
    pub recipient: Option<String>,
}

/// Offline: the trainer's public recipient for `trainer_recipients`, available right after
/// sign-in without waiting for (or depending on) a GitHub course sync. Creates the device key on
/// first use; the private key never leaves the OS credential store.
#[tauri::command]
pub async fn teaching_recipient(state: State<'_, AppState>) -> AppResult<TeachingRecipient> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let account = super::github::current_account(&state)?.ok_or_else(github::not_connected)?;
        let recipient = teaching_keys::device(account.id).map(|k| k.to_public().to_string());
        if let Some(public) = &recipient {
            share_public(&state, account.id, public);
        }
        Ok(TeachingRecipient {
            github_id: account.id,
            recipient,
        })
    })
    .await
    .map_err(|_| {
        AppError::new(
            ErrorCode::Internal,
            "Could not read the teaching key. Try again.",
        )
    })?
}

#[cfg(test)]
mod tests {
    use super::*;
    use github::ApiResponse;
    #[test]
    #[allow(deprecated)]
    fn published_reports_are_scoped_and_suppressed() {
        let key = Identity::generate();
        let make = |n: u32| {
            age::encrypt(&key.to_public(),json!({"schema":1,"repository":"SOI-AD/course","content_id":"intro","version":"2","generated_at":crate::clock::now_rfc3339(),"reporting":n,"completed":2,"incomplete":false}).to_string().as_bytes()).unwrap()
        };
        let data = make(5);
        assert_eq!(
            open_report(&data, &key, "SOI-AD/course", "intro", "2")
                .unwrap()
                .completed,
            Some(2)
        );
        assert!(open_report(&data, &key, "SOI-AD/other", "intro", "2").is_none());
        assert!(open_report(&data, &key, "SOI-AD/course", "intro", "1").is_none());
        assert!(open_report(&make(4), &key, "SOI-AD/course", "intro", "2").is_none());
        assert!(open_report(&data, &Identity::generate(), "SOI-AD/course", "intro", "2").is_none());
    }
    fn snapshot(i: u64) -> Value {
        json!({"isPrivate":false,"owner":{"login":format!("student{i}")},"snapshot":{"text":json!({"installation_id":i.to_string(),"content_id":"basic","content_version":"1","summary":{"modules":[{"module_id":"loops","activities_passed":i%2,"activities_total":1}]}}).to_string()}})
    }
    struct Fake;
    // Run the same automatic path against in-memory encrypted GitHub responses.
    struct Protected {
        public: String,
        blobs: Vec<String>,
    }
    impl GitHubHttp for Protected {
        fn request(
            &self,
            method: Method,
            url: &str,
            token: Option<&str>,
            body: Option<Body>,
        ) -> AppResult<ApiResponse> {
            if url.contains("/events/public?") {
                return Ok(ApiResponse {
                    status: 200,
                    body: json!([
                    {"type":"CreateEvent","actor":{"id":4},"payload":{"ref_type":"repository"},"repo":{"id":567}},
                    {"type":"CreateEvent","actor":{"id":4},"payload":{"ref_type":"branch"},"repo":{"id":333}},
                    {"type":"CreateEvent","actor":{"id":9},"payload":{"ref_type":"repository"},"repo":{"id":333}}
                    ]),
                });
            }
            if let Some((_, oid)) = url.split_once("/git/blobs/") {
                let i = oid.parse::<usize>().unwrap();
                return Ok(ApiResponse {
                    status: 200,
                    body: json!({"encoding":"base64","sha":oid,"content":self.blobs[i-1]}),
                });
            }
            let mut response = Fake.request(method, url, token, body)?;
            if let Some(nodes) = response
                .body
                .pointer_mut("/data/viewer/repositories/nodes")
                .and_then(Value::as_array_mut)
            {
                let mut course = nodes[0].clone();
                course["owner"]["login"] = json!("Other");
                course["manifest"]["text"]=json!(json!({"content_id":"basic","content_version":"1","course_file":"course.json","required_features":[],"schema_version":"1.0","minimum_app_version":"0.4.0","protect_submissions":true,"trainer_recipients":[self.public]}).to_string());
                course["defaultBranchRef"] = json!({"target":{"history":{"pageInfo":{"hasNextPage":false},"nodes":[{"author":{"user":{"login":"editor"}}},{"author":{"user":{"login":"me"}}}]}}});
                let mut foreign = course.clone();
                foreign["name"] = json!("someone-elses-course");
                foreign["defaultBranchRef"]["target"]["history"]["nodes"][1]["author"]["user"]["login"] =
                    json!("colleague");
                foreign["databaseId"] = json!(333);
                let mut created = foreign.clone();
                created["name"] = json!("new-course");
                created["databaseId"] = json!(567);
                created["forkCount"] = json!(0);
                *nodes = vec![course, foreign, created];
            }
            if let Some(nodes) = response
                .body
                .pointer_mut("/data/repository/forks/nodes")
                .and_then(Value::as_array_mut)
            {
                for fork in nodes {
                    let login = fork["owner"]["login"].as_str().unwrap().to_owned();
                    let i = login.trim_start_matches("student");
                    fork["nameWithOwner"] = json!(format!("{login}/copy"));
                    fork["outcome"] = json!({"oid":format!("{i:0>40}")});
                }
            }
            Ok(response)
        }
    }
    #[test]
    #[allow(deprecated)]
    fn member_sees_only_authored_course_and_decrypts_matching_outcomes() {
        let key = Identity::generate();
        let public = key.to_public();
        let http=Protected{public:public.to_string(),blobs:(0..5).map(|i|STANDARD.encode(age::encrypt(&public,json!({"content_id":"basic","course_complete":i<2,"name":"never expose"}).to_string().as_bytes()).unwrap())).collect()};
        let client = Client {
            http: &http,
            token: "session",
        };
        let view = sync(&client, 4, None, |_| Some(key), None).unwrap();
        assert_eq!(view.courses.len(), 2);
        assert_eq!(view.courses[1].repository, "Other/new-course");
        let report = &view.encrypted["Other/course"];
        assert_eq!(report.reporting, Some(5));
        assert_eq!(report.completed, Some(2));
        assert!(
            !serde_json::to_string(&view)
                .unwrap()
                .contains("never expose")
        );
        let blob = json!({"encoding":"base64","content":http.blobs[0]});
        assert!(open_outcome(&blob, &Identity::generate(), "basic").is_none());
        assert!(sync(&client, 4, Some("Other"), |_| None, None).is_err());
    }
    impl GitHubHttp for Fake {
        fn request(
            &self,
            _: Method,
            url: &str,
            token: Option<&str>,
            body: Option<Body>,
        ) -> AppResult<ApiResponse> {
            assert_eq!(token, Some("session"));
            let payload = if url.ends_with("/user") {
                json!({"login":"me","id":4})
            } else if url.contains("memberships/orgs") {
                json!([{"state":"active","role":"member","organization":{"login":"Other"}},{"state":"active","role":"admin","organization":{"login":"College"}},{"state":"pending","role":"admin","organization":{"login":"Pending"}}])
            } else {
                assert_eq!(url, "https://api.github.com/graphql");
                let Some(Body::Json(data)) = body else {
                    panic!()
                };
                let vars = &data["variables"];
                if data["query"] == FORKS {
                    assert_eq!(vars["repo"], "course");
                    let first = vars["cursor"].is_null();
                    let nodes = if first {
                        vec![snapshot(1), snapshot(2), snapshot(3)]
                    } else {
                        vec![snapshot(3), snapshot(4), snapshot(5)]
                    };
                    json!({"data":{"repository":{"isFork":false,"isPrivate":false,"forks":{"nodes":nodes,"pageInfo":{"hasNextPage":first,"endCursor":"more"}}}}})
                } else {
                    let (field, owner) = if data["query"] == PERSONAL {
                        ("viewer", "me")
                    } else {
                        assert_eq!(data["query"], ORGANIZATION);
                        ("organization", "College")
                    };
                    let course = json!({"owner":{"login":owner},"isPrivate":false,"isFork":false,"name":"course","forkCount":6,"manifest":{"text":json!({"content_id":"basic","content_version":"1","course_file":"course.json","required_features":[],"schema_version":"1.0","minimum_app_version":"0.4.0"}).to_string()},"descriptor":{"text":"{\"title\":\"Foundations\"}"}});
                    let mut fork = course.clone();
                    fork["isFork"] = json!(true);
                    fork["name"] = json!("student-copy");
                    let mut other = course.clone();
                    other["owner"]["login"] = json!("other");
                    other["name"] = json!("other");
                    json!({"data":{(field):{"repositories":{"nodes":[course,fork,other,{}],"pageInfo":{"hasNextPage":false}}}}})
                }
            };
            Ok(ApiResponse {
                status: 200,
                body: payload,
            })
        }
    }
    #[test]
    fn signs_in_once_and_scopes_discovery() {
        let client = Client {
            http: &Fake,
            token: "session",
        };
        for owner in [None, Some("College")] {
            let view = sync(&client, 4, owner, |_| None, None).unwrap();
            assert_eq!(view.organizations, ["College"]);
            assert_eq!(view.courses.len(), 1);
            let report = &view.courses[0];
            assert_eq!(report.title, "Foundations");
            assert_eq!(report.reporting, Some(5));
            assert_eq!(report.completed, Some(3));
            assert_eq!(report.concepts[0].proven, 3);
        }
        assert!(sync(&client, 4, Some("Other"), |_| None, None).is_err());
        assert!(sync(&client, 4, Some("Pending"), |_| None, None).is_err());
        assert!(sync(&client, 7, None, |_| None, None).is_err());
    }
    /// `Fake`, with a fixed answer for the organization list.
    struct Orgs(u16, Value);
    impl GitHubHttp for Orgs {
        fn request(
            &self,
            method: Method,
            url: &str,
            token: Option<&str>,
            body: Option<Body>,
        ) -> AppResult<ApiResponse> {
            if url.contains("memberships/orgs") {
                return Ok(ApiResponse {
                    status: self.0,
                    body: self.1.clone(),
                });
            }
            Fake.request(method, url, token, body)
        }
    }
    #[test]
    fn asks_for_organization_access_only_when_github_refuses_it() {
        let ask = |status, body| {
            let http = Orgs(status, body);
            let client = Client {
                http: &http,
                token: "session",
            };
            sync(&client, 4, None, |_| None, None)
                .unwrap()
                .check_membership
        };
        assert!(ask(403, json!({})));
        assert!(!ask(200, json!([])), "owning no organization is fine");
        assert!(
            !ask(502, json!({})),
            "a failed request is not missing access"
        );
    }
    #[test]
    fn suppresses_sparse_and_mismatched_reports() {
        let mut totals = Totals::default();
        for i in 1..=4 {
            totals.observe(&snapshot(i), "basic", "1").unwrap();
        }
        assert!(totals.observe(&snapshot(5), "basic", "2").is_none());
        let mut duplicate = snapshot(3);
        duplicate["owner"]["login"] = json!("different");
        assert!(totals.observe(&duplicate, "basic", "1").is_none());
        let mut report = CourseReport {
            repository: "r".into(),
            title: "t".into(),
            version: "1".into(),
            updated: String::new(),
            reporting: None,
            completed: None,
            concepts: vec![],
        };
        totals.finish(&mut report);
        assert!(report.reporting.is_none() && report.concepts.is_empty())
    }
}
