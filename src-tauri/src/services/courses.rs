//! Course setup: Git check, source preview, and install (ADR-0006, ADR-0011, DESIGN §4
//! Welcome). Install = fresh shallow clone into staging → full validation → move into
//! `courses/<content_id>/content-<commit>` → record in SQLite. Nothing reaches the learner
//! before validation succeeds.

use std::fs;
use std::sync::Mutex;

use serde::Serialize;
use ts_rs::TS;

use kgpractica_content::diagnostics::ContentDiagnostics;
use kgpractica_content::loader::{app_version, load_course};
use kgpractica_content::model::CourseModel;
use kgpractica_git::{Git, GitError, MINIMUM_GIT_VERSION, RefName, Remote};
use kgpractica_store::Store;
use kgpractica_store::courses::{ActivityRow, InstalledCourse};

use crate::clock;
use crate::error::{AppError, AppResult, ErrorCode};
use crate::fsutil::remove_tree;
use crate::state::AppPaths;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum GitStatus {
    Ready,
    Missing,
    TooOld,
    Error,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct GitCheck {
    pub status: GitStatus,
    pub version: Option<String>,
    pub minimum: String,
    pub message: Option<String>,
}

pub fn check_git(git: &Git) -> GitCheck {
    let minimum = format!(
        "{}.{}",
        MINIMUM_GIT_VERSION.major, MINIMUM_GIT_VERSION.minor
    );
    match git.version() {
        Ok(v) if v.is_supported() => GitCheck {
            status: GitStatus::Ready,
            version: Some(v.to_string()),
            minimum,
            message: None,
        },
        Ok(v) => GitCheck {
            status: GitStatus::TooOld,
            version: Some(v.to_string()),
            minimum,
            message: None,
        },
        Err(GitError::NotInstalled) => GitCheck {
            status: GitStatus::Missing,
            version: None,
            minimum,
            message: None,
        },
        Err(e) => GitCheck {
            status: GitStatus::Error,
            version: None,
            minimum,
            message: Some(e.to_string()),
        },
    }
}

/// What the learner sees before anything is downloaded.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct CoursePreview {
    pub url: String,
    pub owner: String,
    pub repo: String,
    /// Reachable without signing in, so public (DESIGN §4: show visibility before cloning).
    pub visibility: String,
    pub default_branch: Option<String>,
    pub branches: Vec<String>,
    /// Newest first. Releases are recommended over branches.
    pub tags: Vec<String>,
}

fn parse_remote(url: &str) -> AppResult<Remote> {
    Remote::parse(url).map_err(|e| AppError::new(ErrorCode::InvalidArgument, e.to_string()))
}

fn require_git(git: &Git) -> AppResult<()> {
    let check = check_git(git);
    match check.status {
        GitStatus::Ready => Ok(()),
        GitStatus::Missing => Err(AppError::new(ErrorCode::GitMissing, "Git is not installed")),
        GitStatus::TooOld => Err(AppError::new(
            ErrorCode::GitTooOld,
            format!("Git {} or newer is required", check.minimum),
        )),
        GitStatus::Error => Err(AppError::new(
            ErrorCode::Internal,
            check.message.unwrap_or_default(),
        )),
    }
}

pub fn preview(git: &Git, url: &str) -> AppResult<CoursePreview> {
    let remote = parse_remote(url)?;
    require_git(git)?;
    let refs = git.ls_remote(&remote)?;
    if refs.branches.is_empty() && refs.tags.is_empty() {
        return Err(AppError::new(
            ErrorCode::NotFound,
            "the repository has no branches or releases yet",
        ));
    }
    let (owner, repo) = remote.owner_and_repo();
    Ok(CoursePreview {
        url: remote.display_url(),
        owner,
        repo,
        visibility: "public".to_owned(),
        default_branch: refs.default_branch,
        branches: refs.branches,
        tags: refs.tags,
    })
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum InstallStage {
    Downloading,
    Validating,
    Installing,
}

#[derive(Debug, Clone, Serialize, TS)]
#[serde(tag = "status", rename_all = "snake_case")]
#[ts(export)]
pub enum InstallResult {
    Installed {
        course: InstalledCourse,
    },
    /// The content failed validation; nothing was installed.
    Invalid {
        diagnostics: ContentDiagnostics,
    },
}

/// Installs a course. The store lock is held only for the final record, never during the
/// download.
pub fn install(
    git: &Git,
    store: &Mutex<Store>,
    paths: &AppPaths,
    url: &str,
    ref_name: &str,
    progress: &dyn Fn(InstallStage),
) -> AppResult<InstallResult> {
    let remote = parse_remote(url)?;
    let reference = RefName::parse(ref_name)
        .map_err(|e| AppError::new(ErrorCode::InvalidArgument, e.to_string()))?;
    require_git(git)?;

    let staging = paths.staging_dir.join(uuid::Uuid::new_v4().to_string());
    let cleanup = |e: AppError| {
        let _ = remove_tree(&staging);
        e
    };
    progress(InstallStage::Downloading);
    git.clone_shallow(&remote, &reference, &staging)
        .map_err(|e| cleanup(e.into()))?;
    let commit = git.head_commit(&staging).map_err(|e| cleanup(e.into()))?;

    progress(InstallStage::Validating);
    let outcome = load_course(&staging, &app_version());
    let Some(model) = outcome.model else {
        let _ = remove_tree(&staging);
        return Ok(InstallResult::Invalid {
            diagnostics: outcome.diagnostics,
        });
    };
    let content_id = model.manifest.content_id.clone();

    progress(InstallStage::Installing);
    let lock = || {
        store
            .lock()
            .map_err(|_| AppError::new(ErrorCode::Internal, "the progress store is unavailable"))
    };
    if lock()
        .map_err(cleanup)?
        .installed_course(&content_id)
        .map_err(|e| cleanup(e.into()))?
        .is_some()
    {
        return Err(cleanup(AppError::new(
            ErrorCode::AlreadyInstalled,
            format!(
                "“{}” is already installed. Content updates come in a later version of the app.",
                model.course.title
            ),
        )));
    }
    let content_dir = format!("content-{}", &commit[..12]);
    let course_dir = paths.courses_dir.join(&content_id);
    let dest = course_dir.join(&content_dir);
    let io = |e: std::io::Error| {
        AppError::new(
            ErrorCode::Internal,
            format!("could not install the course: {}", e.kind()),
        )
    };
    fs::create_dir_all(&course_dir).map_err(|e| cleanup(io(e)))?;
    if dest.exists() {
        // Left over from an install whose database record was never written (checked above).
        remove_tree(&dest).map_err(|e| cleanup(io(e)))?;
    }
    fs::rename(&staging, &dest).map_err(|e| cleanup(io(e)))?;

    let now = clock::now_rfc3339();
    let course = InstalledCourse {
        content_id: content_id.clone(),
        title: model.course.title.clone(),
        source_url: remote.display_url(),
        ref_name: reference.as_str().to_owned(),
        commit_sha: commit,
        content_version: model.manifest.content_version.clone(),
        installed_at: now.clone(),
        updated_at: now,
        content_dir,
    };
    let mut store = lock()?;
    store.record_installation(&course, &activity_rows(&model))?;
    store.set_setting(&format!("archived:{content_id}"), "0")?;
    store.set_setting("active_course", &content_id)?;
    crate::logging::info(
        "install",
        &format!("installed {} {}", course.content_id, course.content_version),
    );
    Ok(InstallResult::Installed { course })
}

pub(crate) fn activity_rows(model: &CourseModel) -> Vec<ActivityRow<'_>> {
    model
        .modules
        .iter()
        .flat_map(|m| {
            let practice = m.practice.iter().map(|p| &p.activity);
            m.activities
                .iter()
                .chain(practice)
                .map(move |a| ActivityRow {
                    activity_id: &a.id,
                    version: a.version,
                    module_id: &m.descriptor.id,
                    activity_type: &a.kind,
                })
        })
        .collect()
}

#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
pub struct CourseList {
    /// Set only in a course preview window (ADR-0043).
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub preview: Option<bool>,
    pub archived: Vec<InstalledCourse>,
    pub courses: Vec<InstalledCourse>,
    pub active: Option<String>,
}

pub fn list(store: &Store) -> AppResult<CourseList> {
    let mut courses = Vec::new();
    let mut archived = Vec::new();
    for course in store.installed_courses()? {
        if store
            .setting(&format!("archived:{}", course.content_id))?
            .as_deref()
            == Some("1")
        {
            archived.push(course)
        } else {
            courses.push(course)
        }
    }
    let active = store
        .setting("active_course")?
        .filter(|id| courses.iter().any(|c| &c.content_id == id));
    Ok(CourseList {
        preview: super::authoring::is_preview(store)?.then_some(true),
        archived,
        active: active.or_else(|| courses.first().map(|c| c.content_id.clone())),
        courses,
    })
}

pub fn select(store: &Store, content_id: &str) -> AppResult<CourseList> {
    if store.installed_course(content_id)?.is_none() {
        return Err(AppError::new(
            ErrorCode::NotFound,
            "that course is not installed",
        ));
    }
    store.set_setting(&format!("archived:{content_id}"), "0")?;
    store.set_setting("active_course", content_id)?;
    list(store)
}
