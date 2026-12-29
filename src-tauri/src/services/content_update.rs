//! Content updates (ADR-0011, Phase 9). An update is an explicit learner action:
//! check → download into staging and validate → review the changes → apply (pointer swap).
//! The previous content stays on disk for rollback. Learner data is never touched: activities
//! that disappear or get a new version are retired, and their attempts and XP stay.

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::Serialize;
use ts_rs::TS;

use kgpractica_content::diagnostics::ContentDiagnostics;
use kgpractica_content::loader::{app_version, load_course};
use kgpractica_content::model::CourseModel;
use kgpractica_git::{Git, RefName, Remote, compare_tags};
use kgpractica_store::Store;
use kgpractica_store::courses::{ActivityRow, ContentVersion, InstalledCourse, SwitchKind};

use crate::clock;
use crate::error::{AppError, AppResult, ErrorCode};
use crate::fsutil::remove_tree;
use crate::services::lessons::ModelCache;
use crate::state::AppPaths;

/// Downloaded and validated updates waiting for the learner's decision, by course.
#[derive(Default)]
pub struct PendingUpdates {
    pending: Mutex<HashMap<String, Pending>>,
}

struct Pending {
    staging: PathBuf,
    version: ContentVersion,
    model: CourseModel,
}

impl PendingUpdates {
    /// Discards a downloaded update; nothing was installed.
    pub fn cancel(&self, content_id: &str) {
        if let Some(p) = self
            .pending
            .lock()
            .ok()
            .and_then(|mut m| m.remove(content_id))
        {
            let _ = remove_tree(&p.staging);
        }
    }

    fn put(&self, content_id: &str, pending: Pending) {
        self.cancel(content_id);
        if let Ok(mut map) = self.pending.lock() {
            map.insert(content_id.to_owned(), pending);
        }
    }

    fn take(&self, content_id: &str) -> Option<Pending> {
        self.pending
            .lock()
            .ok()
            .and_then(|mut m| m.remove(content_id))
    }
}

#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
pub struct UpdateCheck {
    pub current: ContentVersion,
    /// Whether the course follows a release tag (`true`) or a branch.
    pub follows_release: bool,
    /// Newer releases, newest first.
    pub newer_releases: Vec<String>,
    /// For a branch: whether it has moved since the installed commit.
    pub branch_moved: bool,
    /// The version kept for rollback.
    pub previous: Option<ContentVersion>,
}

fn remote_of(course: &InstalledCourse) -> AppResult<Remote> {
    Remote::parse(&course.source_url).map_err(|_| {
        AppError::new(
            ErrorCode::InvalidArgument,
            "the course address is not valid",
        )
    })
}

fn installed(store: &Store, content_id: &str) -> AppResult<InstalledCourse> {
    store
        .installed_course(content_id)?
        .ok_or_else(|| AppError::new(ErrorCode::NotFound, "that course is not installed"))
}

fn current_version(course: &InstalledCourse) -> ContentVersion {
    ContentVersion {
        commit_sha: course.commit_sha.clone(),
        ref_name: course.ref_name.clone(),
        content_version: course.content_version.clone(),
        content_dir: course.content_dir.clone(),
    }
}

/// Looks for newer content (network: `git ls-remote`).
pub fn check(git: &Git, store: &Mutex<Store>, content_id: &str) -> AppResult<UpdateCheck> {
    let (course, previous) = {
        let store = lock(store)?;
        (
            installed(&store, content_id)?,
            store.previous_version(content_id)?,
        )
    };
    let refs = git.ls_remote(&remote_of(&course)?)?;
    let follows_release = refs.tags.contains(&course.ref_name)
        || (!refs.branches.contains(&course.ref_name)
            && course
                .ref_name
                .trim_start_matches(['v', 'V'])
                .starts_with(|c: char| c.is_ascii_digit()));
    let newer_releases = if follows_release {
        refs.tags
            .iter()
            .filter(|t| compare_tags(t, &course.ref_name) == std::cmp::Ordering::Greater)
            .cloned()
            .collect()
    } else {
        Vec::new()
    };
    let branch_moved = !follows_release
        && refs
            .commits
            .get(&format!("refs/heads/{}", course.ref_name))
            .is_some_and(|sha| *sha != course.commit_sha);
    Ok(UpdateCheck {
        current: current_version(&course),
        follows_release,
        newer_releases,
        branch_moved,
        previous,
    })
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct ActivityChange {
    pub module_title: String,
    pub activity_id: String,
}

/// What an update changes, for the learner's review.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct UpdateDiff {
    pub modules_added: Vec<String>,
    pub modules_removed: Vec<String>,
    pub lessons_changed: Vec<String>,
    pub activities_added: Vec<ActivityChange>,
    /// Removed or replaced by a new version: attempts and XP are kept as "from an earlier version".
    pub activities_retired: Vec<ActivityChange>,
    pub activities_changed: Vec<ActivityChange>,
    pub features_added: Vec<String>,
    /// Public keys that can read the encrypted parts of later submissions (`trainer_recipients`),
    /// so the learner sees who gains or loses access before updating.
    pub trainer_keys_added: Vec<String>,
    pub trainer_keys_removed: Vec<String>,
}

impl UpdateDiff {
    pub fn is_empty(&self) -> bool {
        *self == Self::default()
    }
}

/// Compares two validated course models.
pub fn diff(old: &CourseModel, new: &CourseModel) -> UpdateDiff {
    let titles = |m: &CourseModel| -> BTreeMap<String, String> {
        m.modules
            .iter()
            .map(|x| (x.descriptor.id.clone(), x.descriptor.title.clone()))
            .collect()
    };
    let (old_titles, new_titles) = (titles(old), titles(new));
    let activities = |m: &CourseModel| -> BTreeMap<(String, String), (u32, serde_json::Value)> {
        m.modules
            .iter()
            .flat_map(|x| {
                x.activities.iter().map(move |a| {
                    (
                        (x.descriptor.id.clone(), a.id.clone()),
                        (a.version, a.data.clone()),
                    )
                })
            })
            .collect()
    };
    let (old_acts, new_acts) = (activities(old), activities(new));
    let change =
        |titles: &BTreeMap<String, String>, (module, id): &(String, String)| ActivityChange {
            module_title: titles
                .get(module)
                .cloned()
                .unwrap_or_else(|| module.clone()),
            activity_id: id.clone(),
        };

    let mut d = UpdateDiff {
        modules_added: new_titles
            .iter()
            .filter(|(id, _)| !old_titles.contains_key(*id))
            .map(|(_, t)| t.clone())
            .collect(),
        modules_removed: old_titles
            .iter()
            .filter(|(id, _)| !new_titles.contains_key(*id))
            .map(|(_, t)| t.clone())
            .collect(),
        ..UpdateDiff::default()
    };
    for module in &new.modules {
        if let Some(before) = old
            .modules
            .iter()
            .find(|m| m.descriptor.id == module.descriptor.id)
            && before.lesson_markdown != module.lesson_markdown
        {
            d.lessons_changed.push(module.descriptor.title.clone());
        }
    }
    for (key, (version, data)) in &new_acts {
        match old_acts.get(key) {
            None => d.activities_added.push(change(&new_titles, key)),
            Some((v, _)) if v != version => {
                d.activities_retired.push(change(&old_titles, key));
                d.activities_added.push(change(&new_titles, key));
            }
            Some((_, before)) if before != data => {
                d.activities_changed.push(change(&new_titles, key))
            }
            Some(_) => {}
        }
    }
    for key in old_acts.keys().filter(|k| !new_acts.contains_key(*k)) {
        d.activities_retired.push(change(&old_titles, key));
    }
    let old_features: BTreeSet<&String> = old.manifest.required_features.iter().collect();
    d.features_added = new
        .manifest
        .required_features
        .iter()
        .filter(|f| !old_features.contains(f))
        .cloned()
        .collect();
    let only_in = |a: &CourseModel, b: &CourseModel| -> Vec<String> {
        let b: BTreeSet<&String> = b.manifest.trainer_recipients.iter().collect();
        let a: BTreeSet<&String> = a.manifest.trainer_recipients.iter().collect();
        a.difference(&b).map(|k| (*k).clone()).collect()
    };
    d.trainer_keys_added = only_in(new, old);
    d.trainer_keys_removed = only_in(old, new);
    d
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum UpdateStage {
    Downloading,
    Validating,
    Comparing,
}

#[derive(Debug, Clone, Serialize, TS)]
#[serde(tag = "status", rename_all = "snake_case")]
#[ts(export)]
pub enum PrepareResult {
    /// That version is already installed.
    UpToDate,
    /// The new content failed validation (or needs features this app lacks); nothing changes.
    Invalid { diagnostics: ContentDiagnostics },
    /// Downloaded and validated; waiting for the learner to apply or cancel.
    Ready {
        from: ContentVersion,
        to: ContentVersion,
        diff: Box<UpdateDiff>,
    },
}

fn lock(store: &Mutex<Store>) -> AppResult<std::sync::MutexGuard<'_, Store>> {
    store
        .lock()
        .map_err(|_| AppError::new(ErrorCode::Internal, "the progress store is unavailable"))
}

pub struct UpdateEnv<'a> {
    pub git: &'a Git,
    pub store: &'a Mutex<Store>,
    pub paths: &'a AppPaths,
    pub pending: &'a PendingUpdates,
    pub models: &'a ModelCache,
}

/// Downloads `ref_name` into staging, validates it like an install, and compares it with the
/// installed content. Nothing the learner uses changes.
pub fn prepare(
    env: &UpdateEnv<'_>,
    content_id: &str,
    ref_name: &str,
    progress: &dyn Fn(UpdateStage),
) -> AppResult<PrepareResult> {
    let reference = RefName::parse(ref_name)
        .map_err(|e| AppError::new(ErrorCode::InvalidArgument, e.to_string()))?;
    let course = installed(&*lock(env.store)?, content_id)?;
    let current = env.models.get(env.store, env.paths, content_id)?;
    let staging = env
        .paths
        .staging_dir
        .join(format!("update-{}", uuid::Uuid::new_v4().simple()));
    let discard = |e: AppError| {
        let _ = remove_tree(&staging);
        e
    };
    progress(UpdateStage::Downloading);
    env.git
        .clone_shallow(&remote_of(&course)?, &reference, &staging)
        .map_err(|e| discard(e.into()))?;
    let commit = env
        .git
        .head_commit(&staging)
        .map_err(|e| discard(e.into()))?;
    if commit == course.commit_sha {
        let _ = remove_tree(&staging);
        return Ok(PrepareResult::UpToDate);
    }

    progress(UpdateStage::Validating);
    let outcome = load_course(&staging, &app_version());
    let Some(model) = outcome.model else {
        let _ = remove_tree(&staging);
        return Ok(PrepareResult::Invalid {
            diagnostics: outcome.diagnostics,
        });
    };
    if model.manifest.content_id != content_id {
        return Err(discard(AppError::new(
            ErrorCode::ContentInvalid,
            format!(
                "that version is a different course (“{}”), so it can't update this one",
                model.manifest.content_id
            ),
        )));
    }

    progress(UpdateStage::Comparing);
    let to = ContentVersion {
        content_dir: format!("content-{}", &commit[..12]),
        commit_sha: commit,
        ref_name: reference.as_str().to_owned(),
        content_version: model.manifest.content_version.clone(),
    };
    let result = PrepareResult::Ready {
        from: current_version(&course),
        to: to.clone(),
        diff: Box::new(diff(&current, &model)),
    };
    env.pending.put(
        content_id,
        Pending {
            staging,
            version: to,
            model,
        },
    );
    Ok(result)
}

fn activity_rows(model: &CourseModel) -> Vec<ActivityRow<'_>> {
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

fn open_assessment_check(store: &Store, content_id: &str) -> AppResult<()> {
    if store.has_open_assessment(content_id)? {
        return Err(AppError::new(
            ErrorCode::InvalidArgument,
            "an assessment is still open. Finish it, or open it after its time runs out, before changing the course content",
        ));
    }
    Ok(())
}

/// Removes content folders other than the current and previous versions. Content can always be
/// downloaded again; the fork clone and learner data are never touched.
fn prune(course_dir: &Path, keep: &[&str]) {
    let Ok(entries) = fs::read_dir(course_dir) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with("content-") && !keep.contains(&name.as_str()) {
            let _ = remove_tree(&entry.path());
        }
    }
}

/// Installs the downloaded update: move into place, then one transaction switches the course
/// to it. The previous content stays for rollback.
pub fn apply(env: &UpdateEnv<'_>, content_id: &str) -> AppResult<InstalledCourse> {
    open_assessment_check(&*lock(env.store)?, content_id)?;
    let pending = env
        .pending
        .take(content_id)
        .ok_or_else(|| AppError::new(ErrorCode::InvalidArgument, "download the update first"))?;
    let course_dir = env.paths.courses_dir.join(content_id);
    let dest = course_dir.join(&pending.version.content_dir);
    let io = |_| AppError::new(ErrorCode::Internal, "the update could not be installed");
    if dest.exists() {
        // The same version is still on disk from earlier (for example, after a rollback).
        remove_tree(&dest).map_err(io)?;
    }
    fs::rename(&pending.staging, &dest).map_err(|e| {
        let _ = remove_tree(&pending.staging);
        io(e)
    })?;
    let course = lock(env.store)?.switch_content(
        content_id,
        &pending.version,
        &pending.model.course.title,
        &activity_rows(&pending.model),
        SwitchKind::Update,
        &clock::now_rfc3339(),
    )?;
    env.models.forget(content_id);
    crate::logging::info(
        "update",
        &format!("content {} is now {}", content_id, course.content_version),
    );
    let previous = lock(env.store)?.previous_version(content_id)?;
    let keep: Vec<&str> = [
        Some(course.content_dir.as_str()),
        previous.as_ref().map(|p| p.content_dir.as_str()),
    ]
    .into_iter()
    .flatten()
    .collect();
    prune(&course_dir, &keep);
    Ok(course)
}

/// Switches back to the previous content version, which must still validate.
pub fn rollback(env: &UpdateEnv<'_>, content_id: &str) -> AppResult<InstalledCourse> {
    let previous = {
        let store = lock(env.store)?;
        open_assessment_check(&store, content_id)?;
        store.previous_version(content_id)?.ok_or_else(|| {
            AppError::new(
                ErrorCode::NotFound,
                "there is no earlier version to go back to",
            )
        })?
    };
    let dir = env
        .paths
        .courses_dir
        .join(content_id)
        .join(&previous.content_dir);
    let outcome = load_course(&dir, &app_version());
    let model = outcome.model.ok_or_else(|| {
        AppError::new(
            ErrorCode::ContentInvalid,
            "the earlier version is no longer usable with this app, so the course stays as it is",
        )
    })?;
    let course = lock(env.store)?.switch_content(
        content_id,
        &previous,
        &model.course.title,
        &activity_rows(&model),
        SwitchKind::Rollback,
        &clock::now_rfc3339(),
    )?;
    env.models.forget(content_id);
    crate::logging::info(
        "update",
        &format!(
            "content {} went back to {}",
            content_id, course.content_version
        ),
    );
    Ok(course)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn diff_lists_trainer_keys_added_and_removed() {
        let model = |keys: &[&str]| {
            let root =
                Path::new(env!("CARGO_MANIFEST_DIR")).join("../test-fixtures/courses/valid-full");
            let mut m = load_course(&root, &app_version())
                .model
                .expect("fixture is valid");
            m.manifest.trainer_recipients = keys.iter().map(|k| (*k).to_owned()).collect();
            m
        };
        let d = diff(&model(&["age1a", "age1b"]), &model(&["age1c", "age1b"]));
        assert_eq!(d.trainer_keys_added, ["age1c"]);
        assert_eq!(d.trainer_keys_removed, ["age1a"]);
        assert!(!d.is_empty());
        // The same keys in another order change nothing.
        assert!(diff(&model(&["age1a", "age1b"]), &model(&["age1b", "age1a"])).is_empty());
    }
}
