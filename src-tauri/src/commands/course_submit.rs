//! Teach → Submit for approval (ADR-0044).
//!
//! Sends exactly the checked course files to a public SOI-AD repository as a tagged version, then
//! asks for that commit to be added to the verified catalogue. Every step looks at what GitHub
//! already has, so sending again after an interruption continues instead of repeating. Nothing is
//! forced, and a version that was sent is never changed: a correction becomes the next version.

use std::fs;
use std::path::Path;
use std::sync::Mutex;

use kgpractica_content::loader::{app_version, load_course};
use kgpractica_content::quality;
use kgpractica_git::{Git, GitError, Identity, PushAuth, RefName, Remote};
use semver::Version;
use serde::Serialize;
use serde_json::{Value, json};
use tauri::State;
use ts_rs::TS;

use super::sharing::{self, Rest, TRAINERS_FILE};
use crate::commands::check_len;
use crate::error::{AppError, AppResult, ErrorCode};
use crate::fsutil::remove_tree;
use crate::services::authoring::{self, DraftCheck};
use crate::services::course_ai::{self, usage};
use crate::services::github::{self, Account, GitHubHttp, Method};
use crate::state::AppState;

pub(super) const ORG: &str = "SOI-AD";
pub(super) const CATALOGUE: &str = "SOI-AD/course-catalogue";
/// Student work can be encrypted from this version on (ADR-0030).
const PROTECTED_SINCE: Version = Version::new(0, 5, 0);

/// What sending would do, for the teacher to confirm.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(tag = "status", rename_all = "snake_case")]
#[ts(export)]
pub enum SubmitPlan {
    /// The check found something that must be fixed first.
    Blocked { check: DraftCheck },
    Ready {
        /// `SOI-AD/<name>`: where the course will be, for everyone to see.
        repository: String,
        /// The newest version already on GitHub, when this is an update.
        updates: Option<String>,
        /// Who first published the course, when that is somebody else.
        published_by: Option<String>,
        files: u32,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct Submitted {
    pub repository: String,
    pub version: String,
    /// The approval request in the catalogue.
    pub request: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum ApprovalState {
    /// The automatic check is running, or an owner has not answered yet.
    Waiting,
    /// The automatic check found a problem.
    CheckFailed,
    /// An owner asked for changes.
    ChangesRequested,
    /// The version is in the catalogue.
    Approved,
    /// The request was closed without approval.
    Declined,
}

pub(super) fn refused(message: impl Into<String>) -> AppError {
    AppError::new(ErrorCode::VerificationFailed, message)
}

fn unexpected() -> AppError {
    AppError::new(
        ErrorCode::Network,
        "GitHub could not finish the request. Nothing is lost: choose Submit again to continue.",
    )
}

fn io(e: std::io::Error) -> AppError {
    AppError::new(
        ErrorCode::Internal,
        format!("the course could not be prepared: {}", e.kind()),
    )
}

/// `flask-from-zero` is published as `flask-from-zero-course`.
fn repo_name(content_id: &str) -> AppResult<String> {
    let ok = content_id.len() <= 90
        && content_id.starts_with(|c: char| c.is_ascii_lowercase() || c.is_ascii_digit())
        && content_id
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-');
    if !ok {
        return Err(refused(
            "The course’s id may use only small letters, digits and hyphens. Ask the AI to correct it in course.json and manifest.json.",
        ));
    }
    Ok(if content_id.ends_with("-course") {
        content_id.to_owned()
    } else {
        format!("{content_id}-course")
    })
}

/// The course as GitHub has it.
#[derive(Debug)]
struct Published {
    id: u64,
    /// `None` when an earlier attempt stopped before any course file was sent.
    manifest: Option<Value>,
    versions: Vec<Version>,
}

/// Reads `SOI-AD/<name>`; `None` when it does not exist. Refuses a repository that belongs to
/// another course or that this teacher may not change.
fn published(rest: &Rest<'_>, repository: &str, content_id: &str) -> AppResult<Option<Published>> {
    let Some(meta) = rest.get(&format!("/repos/{repository}"))? else {
        return Ok(None);
    };
    let p = &meta["permissions"];
    if p["admin"] != true && p["maintain"] != true && p["push"] != true {
        return Err(refused(format!(
            "{repository} already exists and belongs to another teacher. Give your course a different id, or ask them for access.",
        )));
    }
    let id = meta["id"].as_u64().ok_or_else(unexpected)?;
    if meta["private"] != false || meta["fork"] != false || meta["default_branch"] != "main" {
        return Err(refused(format!(
            "{repository} is private, a copy of another project, or does not use “main”. Ask an SOI-AD owner to look at it.",
        )));
    }
    let manifest = match rest.file(repository, "manifest.json", "main")? {
        Some(text) => {
            let manifest: Value = serde_json::from_str(&text).map_err(|_| {
                refused(format!("{repository} on GitHub has a damaged manifest.json. Ask an SOI-AD owner to look at it."))
            })?;
            if manifest["content_id"] != content_id {
                return Err(refused(format!(
                    "{repository} already holds a different course. Give your course a different id.",
                )));
            }
            Some(manifest)
        }
        None => None,
    };
    let tags = rest
        .get(&format!("/repos/{repository}/tags?per_page=100"))?
        .ok_or_else(unexpected)?;
    let versions = tags
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|t| Version::parse(t["name"].as_str()?.strip_prefix('v')?).ok())
        .collect();
    Ok(Some(Published {
        id,
        manifest,
        versions,
    }))
}

/// The approved catalogue entry, if the course has one.
fn entry(rest: &Rest<'_>, name: &str) -> AppResult<Option<Value>> {
    rest.file(CATALOGUE, &format!("courses/{name}.json"), "main")?
        .map(|t| serde_json::from_str(&t).map_err(|_| unexpected()))
        .transpose()
}

fn read_manifest(root: &Path) -> AppResult<Value> {
    fs::read_to_string(root.join("manifest.json"))
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok())
        .ok_or_else(|| refused("The course’s manifest.json could not be read."))
}

fn text<'a>(v: &'a Value, key: &str) -> AppResult<&'a str> {
    v[key]
        .as_str()
        .ok_or_else(|| refused(format!("manifest.json has no {key}.")))
}

fn plan(rest: &Rest<'_>, me: &Account, root: &Path, check: DraftCheck) -> AppResult<SubmitPlan> {
    if !check.passes() {
        return Ok(SubmitPlan::Blocked { check });
    }
    if root.join("requirements.in").is_file() && !root.join("requirements.txt").is_file() {
        return Err(refused(
            "This course uses Python packages, and their exact list (requirements.txt) is missing. Make it with pip-compile --generate-hashes requirements.in, then check the course again.",
        ));
    }
    let manifest = read_manifest(root)?;
    let content_id = text(&manifest, "content_id")?;
    let name = repo_name(content_id)?;
    let repository = format!("{ORG}/{name}");
    let there = published(rest, &repository, content_id)?;
    let creator = entry(rest, &name)?.and_then(|e| {
        (e["creator"]["id"].as_u64() != Some(me.id))
            .then(|| e["creator"]["login"].as_str().map(str::to_owned))
            .flatten()
    });
    Ok(SubmitPlan::Ready {
        repository,
        updates: there
            .and_then(|p| p.versions.into_iter().max())
            .map(|v| v.to_string()),
        published_by: creator,
        files: u32::try_from(authoring::course_files(root).map_err(io)?.len()).unwrap_or(u32::MAX),
    })
}

/// Makes the public repository. GitHub adds a first file, so it can be cloned at once.
fn create(rest: &Rest<'_>, name: &str, title: &str) -> AppResult<Published> {
    let description: String = title
        .chars()
        .filter(|c| !c.is_control())
        .take(200)
        .collect();
    let (status, body) = rest.call(
        Method::Post,
        &format!("/orgs/{ORG}/repos"),
        Some(json!({
            "name": name, "description": description, "private": false, "auto_init": true,
            "has_wiki": false, "has_projects": false,
        })),
    )?;
    match status {
        201 => Ok(Published {
            id: body["id"].as_u64().ok_or_else(unexpected)?,
            manifest: None,
            versions: vec![],
        }),
        403 | 404 => Err(refused(
            "GitHub did not let this account add a course to SOI-AD. Ask an SOI-AD owner to add you to the organization, then sign in to GitHub again from Teach.",
        )),
        422 => Err(refused(format!(
            "A project called {name} already exists in SOI-AD, and this account cannot see it. Give your course a different id.",
        ))),
        _ => Err(unexpected()),
    }
}

/// Keeps what KGPractica and owners manage on GitHub: hidden files and the trainer list.
fn managed(name: &str) -> bool {
    name.starts_with('.') || name == TRAINERS_FILE
}

/// Replaces the course files in `work` with the teacher's.
fn copy_in(root: &Path, work: &Path) -> std::io::Result<()> {
    for e in fs::read_dir(work)? {
        let e = e?;
        if managed(&e.file_name().to_string_lossy()) {
            continue;
        }
        if e.file_type()?.is_dir() {
            fs::remove_dir_all(e.path())?;
        } else {
            fs::remove_file(e.path())?;
        }
    }
    for rel in authoring::course_files(root)? {
        let to = work.join(&rel);
        if let Some(dir) = to.parent() {
            fs::create_dir_all(dir)?;
        }
        fs::copy(root.join(&rel), to)?;
    }
    Ok(())
}

/// Writes the version and who can read student work. Everything else stays as the teacher has it.
fn stamp(root: &Path, work: &Path, version: &str, keys: &[String]) -> AppResult<()> {
    let write = |path: &Path, v: &Value| {
        fs::write(
            path,
            serde_json::to_string_pretty(v).unwrap_or_default() + "\n",
        )
        .map_err(io)
    };
    let mut manifest = read_manifest(root)?;
    let needs = Version::parse(text(&manifest, "minimum_app_version")?)
        .map_err(|_| refused("minimum_app_version in manifest.json is not a version."))?;
    if needs < PROTECTED_SINCE {
        manifest["minimum_app_version"] = json!(PROTECTED_SINCE.to_string());
    }
    manifest["content_version"] = json!(version);
    manifest["protect_submissions"] = json!(true);
    manifest["trainer_recipients"] = json!(keys);
    write(&work.join("manifest.json"), &manifest)?;
    // The loader has already refused a course file outside the course.
    let file = text(&manifest, "course_file")?.to_owned();
    let mut course: Value = fs::read_to_string(root.join(&file))
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok())
        .ok_or_else(|| refused("The course file could not be read."))?;
    if course["version"].is_string() {
        course["version"] = json!(version);
        write(&work.join(&file), &course)?;
    }
    Ok(())
}

/// A plain version above everything released.
fn is_new(wanted: &str, released: &[Version]) -> bool {
    Version::parse(wanted)
        .is_ok_and(|v| v.pre.is_empty() && v.build.is_empty() && released.iter().all(|r| v > *r))
}

struct Uploaded {
    version: String,
    commit: String,
}

/// Sends the course files and their version tag together: GitHub takes both or neither. When
/// GitHub already has exactly these files as a version, nothing is sent.
#[allow(clippy::too_many_arguments)]
fn upload(
    git: &Git,
    remote: &Remote,
    auth: Option<&PushAuth>,
    me: &Account,
    root: &Path,
    work: &Path,
    there: &Published,
    new_keys: &[String],
) -> AppResult<Uploaded> {
    let main = RefName::parse("main").map_err(|_| unexpected())?;
    // A repository made a moment ago can take a few seconds to answer.
    let mut tries = 0;
    loop {
        match git.clone_branch(remote, &main, work) {
            Ok(()) => break,
            Err(GitError::RepositoryNotFound | GitError::RefNotFound(_)) if tries < 5 => {
                tries += 1;
                let _ = remove_tree(work);
                std::thread::sleep(std::time::Duration::from_secs(2));
            }
            Err(e) => return Err(e.into()),
        }
    }
    let head = git.head_commit(work)?;
    let refs = git.ls_remote(remote)?;
    let released: Vec<Version> = refs
        .tags
        .iter()
        .filter_map(|t| Version::parse(t.strip_prefix('v')?).ok())
        .collect();
    let current = there
        .manifest
        .as_ref()
        .and_then(|m| m["content_version"].as_str());
    // Sharing set in Teach lives on GitHub, not in the teacher's folder: keep it.
    let mut keys: Vec<String> = there
        .manifest
        .as_ref()
        .map(sharing::recipients_of)
        .unwrap_or_default();
    if keys.is_empty() {
        keys = new_keys.to_vec();
    }

    let wanted = read_manifest(root)?;
    let wanted = text(&wanted, "content_version")?;
    copy_in(root, work).map_err(io)?;
    let mut done = None;
    // A higher number in the teacher's own file is a new version, even with the same content.
    if let Some(current) = current.filter(|_| !is_new(wanted, &released)) {
        stamp(root, work, current, &keys)?;
        git.add_all(work)?;
        if git.changed_paths(work)?.is_empty() {
            if refs.commits.get(&format!("refs/tags/v{current}")) == Some(&head) {
                return Ok(Uploaded {
                    version: current.to_owned(),
                    commit: head,
                });
            }
            // The files are there, but the version was never tagged.
            if !released.iter().any(|v| v.to_string() == current) {
                done = Some((current.to_owned(), head));
            }
        }
    }
    let (version, commit) = match done {
        Some(done) => done,
        None => {
            let version = if is_new(wanted, &released) {
                wanted.to_owned()
            } else {
                sharing::next_version(wanted, &released)?
            };
            stamp(root, work, &version, &keys)?;
            // What is sent is checked as it will be sent, not as it was a moment ago.
            let outcome = load_course(work, &app_version());
            let good = outcome
                .model
                .as_ref()
                .is_some_and(|m| quality::check(m).must_fix() == 0);
            if !good {
                return Err(refused(
                    "The course changed while it was being sent. Check it again, then submit.",
                ));
            }
            git.add_all(work)?;
            let commit = git.commit(
                work,
                &format!("Version {version}\n\nSent with KGPractica Teach (ADR-0044)."),
                &Identity::github(&me.login, me.id),
            )?;
            (version, commit)
        }
    };
    let tag = RefName::parse(&format!("v{version}")).map_err(|_| unexpected())?;
    git.push_release(work, &main, &tag, auth)?;
    Ok(Uploaded { version, commit })
}

/// The catalogue entry with this version added; approved versions are kept as they are.
fn entry_with(
    approved: Option<Value>,
    repository: &str,
    id: u64,
    content_id: &str,
    title: &str,
    me: &Account,
    version: &Value,
) -> AppResult<String> {
    let mut entry = approved.unwrap_or_else(|| {
        json!({
            "schema": 1, "repository": repository, "repository_id": id, "content_id": content_id,
            "title": "", "creator": {"login": me.login, "id": me.id}, "versions": [],
        })
    });
    if entry["repository_id"] != id || entry["content_id"] != content_id {
        return Err(refused(
            "The list of verified courses names another course here. Ask an SOI-AD owner to look at it.",
        ));
    }
    entry["title"] = json!(title.chars().take(200).collect::<String>());
    let versions = entry["versions"].as_array_mut().ok_or_else(unexpected)?;
    if !versions.iter().any(|v| v["version"] == version["version"]) {
        versions.push(version.clone());
    }
    Ok(serde_json::to_string_pretty(&entry).unwrap_or_default() + "\n")
}

pub(super) fn requests(rest: &Rest<'_>, query: &str) -> AppResult<Vec<Value>> {
    let found = rest
        .get(&format!("/repos/{CATALOGUE}/pulls?per_page=100&{query}"))?
        .ok_or_else(unexpected)?;
    Ok(found.as_array().cloned().unwrap_or_default())
}

pub(super) fn number(request: &Value) -> AppResult<u32> {
    request["number"]
        .as_u64()
        .and_then(|n| u32::try_from(n).ok())
        .ok_or_else(unexpected)
}

/// Opens the approval request, from the teacher's own copy of the catalogue.
#[allow(clippy::too_many_arguments)]
fn request_approval(
    rest: &Rest<'_>,
    me: &Account,
    name: &str,
    title: &str,
    version: &str,
    entry_text: &str,
    ai_note: &str,
    wait: &mut dyn FnMut(u32),
) -> AppResult<u32> {
    let branch = format!("{name}-v{version}");
    let open = requests(rest, &format!("state=all&head={}:{branch}", me.login))?;
    if let Some(r) = open
        .iter()
        .find(|r| r["state"] == "open" || r["merged_at"].is_string())
    {
        return number(r);
    }

    let fork = github::ensure_fork(
        rest.http,
        rest.token,
        &me.login,
        (ORG, "course-catalogue"),
        "course-catalogue",
        wait,
    )?;
    let fork = format!("{}/{}", fork.owner, fork.repo);
    let _ = rest.call(
        Method::Post,
        &format!("/repos/{fork}/merge-upstream"),
        Some(json!({"branch": "main"})),
    )?;
    let base = rest.head(&fork, "main")?;
    if base != rest.head(CATALOGUE, "main")? {
        return Err(refused(format!(
            "Your copy of the course list is out of date. Open github.com/{fork}, choose Sync fork, then submit again.",
        )));
    }
    let (status, _) = rest.call(
        Method::Post,
        &format!("/repos/{fork}/git/refs"),
        Some(json!({"ref": format!("refs/heads/{branch}"), "sha": base})),
    )?;
    // 422: an earlier attempt made the branch; build on it.
    if status != 201 && status != 422 {
        return Err(unexpected());
    }
    let path = format!("courses/{name}.json");
    let head = rest.head(&fork, &branch)?;
    if rest.file(&fork, &path, &head)?.as_deref() != Some(entry_text) {
        rest.commit(
            &fork,
            &branch,
            &head,
            &[(path.as_str(), entry_text.to_owned())],
            &format!("{name} {version}"),
        )?;
    }
    let (status, body) = rest.call(
        Method::Post,
        &format!("/repos/{CATALOGUE}/pulls"),
        Some(json!({
            "title": format!("{name} {version}"),
            "head": format!("{}:{branch}", me.login),
            "base": "main",
            "body": format!(
                "**{}**, version {version}\n\nCourse: https://github.com/{ORG}/{name}/tree/v{version}\n\nOpen it in KGPractica and go through it before approving. An SOI-AD owner other than the author approves.\n\n{ai_note}\n\nSent with KGPractica Teach.",
                title.replace(['*', '`', '[', ']', '<', '>', '@', '#', '\n', '\r'], " "),
            ),
        })),
    )?;
    if status != 201 {
        return Err(unexpected());
    }
    let request = number(&body)?;

    // An older version that still waits is replaced by this one. Best effort: owners can also
    // close it.
    for old in requests(rest, "state=open")? {
        let mine = old["user"]["id"].as_u64() == Some(me.id);
        let same_course = old["head"]["ref"]
            .as_str()
            .and_then(|r| r.strip_prefix(name)?.strip_prefix("-v"))
            .is_some_and(|v| Version::parse(v).is_ok());
        if mine && same_course && number(&old)? != request {
            let _ = rest.call(
                Method::Patch,
                &format!("/repos/{CATALOGUE}/pulls/{}", number(&old)?),
                Some(json!({"state": "closed"})),
            );
        }
    }
    Ok(request)
}

/// Where a request stands, from the newest answer of each person and the automatic check.
fn approval(rest: &Rest<'_>, request: u32) -> AppResult<ApprovalState> {
    let base = format!("/repos/{CATALOGUE}/pulls/{request}");
    let pull = rest.get(&base)?.ok_or_else(unexpected)?;
    if pull["merged"] == true {
        return Ok(ApprovalState::Approved);
    }
    if pull["state"] == "closed" {
        return Ok(ApprovalState::Declined);
    }
    let reviews = rest
        .get(&format!("{base}/reviews?per_page=100"))?
        .ok_or_else(unexpected)?;
    let mut newest = std::collections::BTreeMap::new();
    for r in reviews.as_array().into_iter().flatten() {
        if let (Some(id), Some(state)) = (r["user"]["id"].as_u64(), r["state"].as_str())
            && state != "COMMENTED"
        {
            newest.insert(id, state.to_owned());
        }
    }
    if newest.values().any(|s| s == "CHANGES_REQUESTED") {
        return Ok(ApprovalState::ChangesRequested);
    }
    let head = pull["head"]["sha"].as_str().ok_or_else(unexpected)?;
    let runs = rest
        .get(&format!("/repos/{CATALOGUE}/commits/{head}/check-runs"))?
        .ok_or_else(unexpected)?;
    let failed = runs["check_runs"]
        .as_array()
        .into_iter()
        .flatten()
        .any(|r| matches!(r["conclusion"].as_str(), Some("failure" | "timed_out")));
    Ok(if failed {
        ApprovalState::CheckFailed
    } else {
        ApprovalState::Waiting
    })
}

/// Everything after the teacher's confirmation.
#[allow(clippy::too_many_arguments)]
fn submit(
    rest: &Rest<'_>,
    git: &Git,
    remote: &dyn Fn(&str) -> AppResult<Remote>,
    auth: Option<&PushAuth>,
    me: &Account,
    mine: Option<String>,
    root: &Path,
    work: &Path,
    ai_note: &str,
    wait: &mut dyn FnMut(u32),
) -> AppResult<Submitted> {
    let manifest = read_manifest(root)?;
    let content_id = text(&manifest, "content_id")?.to_owned();
    let name = repo_name(&content_id)?;
    let repository = format!("{ORG}/{name}");
    let title = load_course(root, &app_version())
        .model
        .map(|m| m.course.title.trim().to_owned())
        .ok_or_else(|| refused("The course has errors. Check it, then submit."))?;
    let there = published(rest, &repository, &content_id)?;

    // Without both keys, nobody could read the students' work later.
    let has_keys = there
        .as_ref()
        .and_then(|p| p.manifest.as_ref())
        .is_some_and(|m| !sharing::recipients_of(m).is_empty());
    let keys = if has_keys {
        vec![]
    } else {
        let mine = mine.ok_or_else(|| {
            refused("Your teaching key is not available. Unlock this device’s password store, then try again.")
        })?;
        let org = sharing::org_recipient(rest)?.ok_or_else(|| {
            refused(
                "SOI-AD has not published its key yet, so new courses cannot be submitted. Nothing was sent, and your course is safe on this computer. Ask an SOI-AD owner to set up the organization key, then submit again.",
            )
        })?;
        vec![org, mine]
    };
    let there = match there {
        Some(there) => there,
        None => create(rest, &name, &title)?,
    };
    let sent = upload(git, &remote(&name)?, auth, me, root, work, &there, &keys)?;

    let commit = rest
        .get(&format!("/repos/{repository}/git/commits/{}", sent.commit))?
        .ok_or_else(unexpected)?;
    let tree = commit["tree"]["sha"].as_str().ok_or_else(unexpected)?;
    let entry_text = entry_with(
        entry(rest, &name)?,
        &repository,
        there.id,
        &content_id,
        &title,
        me,
        &json!({"version": sent.version, "commit": sent.commit, "tree": tree, "status": "verified"}),
    )?;
    let request = request_approval(
        rest,
        me,
        &name,
        &title,
        &sent.version,
        &entry_text,
        ai_note,
        wait,
    )?;
    Ok(Submitted {
        repository,
        version: sent.version,
        request,
    })
}

pub(super) fn rest<'a>(http: &'a dyn GitHubHttp, token: &'a str) -> Rest<'a> {
    Rest { http, token }
}

/// What Submit would do. Changes nothing.
#[tauri::command]
pub async fn plan_submission(state: State<'_, AppState>, id: String) -> AppResult<SubmitPlan> {
    check_len(&id, "the course", 64)?;
    let app = state.inner().clone();
    sharing::run(&state, move |http, token, me, _| {
        let draft = {
            let store = app.store()?;
            authoring::find(&store, &id)?
        };
        let check = authoring::check(&draft)?;
        plan(&rest(http, token), me, &authoring::root(&draft)?, check)
    })
    .await
}

/// One at a time: a second click must not start a second upload.
static SENDING: Mutex<()> = Mutex::new(());

/// Sends the course and asks for approval.
#[tauri::command]
pub async fn submit_draft(state: State<'_, AppState>, id: String) -> AppResult<Submitted> {
    check_len(&id, "the course", 64)?;
    let app = state.inner().clone();
    sharing::run(&state, move |http, token, me, mine| {
        let _one = SENDING
            .try_lock()
            .map_err(|_| refused("A course is already being sent. Wait until it is finished."))?;
        let draft = {
            let store = app.store()?;
            authoring::find(&store, &id)?
        };
        if !authoring::check(&draft)?.passes() {
            return Err(refused(
                "The check found problems that must be fixed first.",
            ));
        }
        let work = app
            .paths
            .staging_dir
            .join(format!("submit-{}", uuid::Uuid::new_v4()));
        // Owners see what the AI used; only totals leave this computer (ADR-0045).
        let ai_note =
            usage::request_note(&course_ai::usage_view(&authoring::require_folder(&draft)?));
        // Owners also see which teacher sent it: name and department only (ADR-0048).
        let sender = crate::services::sender::of(app.store()?.student_profile()?.as_ref());
        let sender_note = crate::services::sender::request_note(sender.as_ref());
        let ai_note = if sender_note.is_empty() {
            ai_note
        } else {
            format!("{sender_note}\n\n{ai_note}")
        };
        let sent = submit(
            &rest(http, token),
            &app.git,
            &|name| {
                Remote::parse(&format!("https://github.com/{ORG}/{name}")).map_err(|_| unexpected())
            },
            Some(&PushAuth::new(token)),
            me,
            mine,
            &authoring::root(&draft)?,
            &work,
            &ai_note,
            &mut |_| std::thread::sleep(std::time::Duration::from_secs(2)),
        );
        let _ = remove_tree(&work);
        let sent = sent?;
        app.store()?
            .set_course_submission(&id, &sent.repository, &sent.version, sent.request)?;
        crate::logging::info("authoring", "a course was sent for approval");
        Ok(sent)
    })
    .await
}

/// Where the last request of a course stands; `None` when it was never sent.
#[tauri::command]
pub async fn draft_approval(
    state: State<'_, AppState>,
    id: String,
) -> AppResult<Option<ApprovalState>> {
    check_len(&id, "the course", 64)?;
    let request = {
        let store = state.store()?;
        authoring::find(&store, &id)?.submission.map(|s| s.request)
    };
    let Some(request) = request else {
        return Ok(None);
    };
    sharing::run(&state, move |http, token, _, _| {
        approval(&rest(http, token), request).map(Some)
    })
    .await
}

#[cfg(test)]
mod tests;
