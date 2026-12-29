//! Submission commands (ARCHITECTURE §9, ADR-0009). Submitting is always an explicit learner
//! action; the token never leaves Rust.

use serde::Serialize;
use tauri::State;
use tauri::ipc::Channel;
use ts_rs::TS;

use kgpractica_git::{Identity, PushAuth};
use kgpractica_store::forks::ForkRecord;
use kgpractica_store::submissions::{SubmissionRecord, SyncOperation};

use crate::commands::github::current_account;
use crate::error::{AppError, AppResult, ErrorCode};
use crate::services::fork::fork_dir;
use crate::services::github::{GitHubHttp, HttpGitHub, not_connected};
use crate::services::integrity::{self, Sealer};
use crate::services::lessons;
use crate::services::real_time::{self, CourseTime};
use crate::services::snapshot;
use crate::services::submission::{
    self, SubmissionPreview, SubmitEnv, SubmitOutcome, SubmitProgress,
};
use crate::state::AppState;
use kgpractica_store::integrity::IntegrityFlag;

const APP_VERSION: &str = env!("CARGO_PKG_VERSION");

#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
pub struct SubmissionStatus {
    pub fork: Option<ForkRecord>,
    pub last: Option<SubmissionRecord>,
    /// The latest submit attempt, when it did not reach GitHub.
    pub pending: Option<SyncOperation>,
    /// Permanent integrity flags (ADR-0014).
    pub flags: Vec<IntegrityFlag>,
}

fn linked_fork(state: &AppState, content_id: &str) -> AppResult<ForkRecord> {
    state.store()?.fork(content_id)?.ok_or_else(|| {
        AppError::new(
            ErrorCode::NotFound,
            "set up your submission repository first",
        )
    })
}

/// Offline: the last confirmed submission and any submission still waiting to reach GitHub.
#[tauri::command]
pub fn submission_status(
    state: State<'_, AppState>,
    content_id: String,
) -> AppResult<SubmissionStatus> {
    let store = state.store()?;
    let pending = store
        .latest_sync(&content_id, submission::SUBMIT)?
        .filter(|op| op.state != kgpractica_store::submissions::SyncState::Pushed);
    Ok(SubmissionStatus {
        fork: store.fork(&content_id)?,
        last: store.latest_submission(&content_id)?,
        pending,
        flags: store.integrity_flags(&content_id)?,
    })
}

/// Offline: exactly which files a submission would send, and where.
#[tauri::command]
pub fn submission_preview(
    state: State<'_, AppState>,
    content_id: String,
) -> AppResult<SubmissionPreview> {
    let fork = linked_fork(state.inner(), &content_id)?;
    let model = state
        .models
        .get(state.store_mutex()?, &state.paths, &content_id)?;
    let extensions = snapshot::extensions_for(&model);
    submission::preview(
        &*state.store()?,
        &content_id,
        &fork,
        &extensions,
        Some(&model),
        APP_VERSION,
    )
}

/// Checks the fork, then commits and pushes `submissions/` (network).
#[tauri::command]
pub async fn submit_work(
    state: State<'_, AppState>,
    content_id: String,
    on_progress: Channel<SubmitProgress>,
) -> AppResult<SubmitOutcome> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let token = state.github.token()?.ok_or_else(not_connected)?;
        let account = current_account(&state)?.ok_or_else(not_connected)?;
        let fork = linked_fork(&state, &content_id)?;
        let model = state
            .models
            .get(state.store_mutex()?, &state.paths, &content_id)?;
        let sealer = Sealer::new(&model.manifest.trainer_recipients);
        // ADR-0014: verify local data and content before every submission.
        let raised = local_check(&state, &content_id, &sealer)?;
        let model = if raised.iter().any(|f| f.kind == "local_content_modified") {
            state
                .models
                .get(state.store_mutex()?, &state.paths, &content_id)?
        } else {
            model
        };
        let env = SubmitEnv {
            store: state.store_mutex()?,
            git: &state.git,
            fork_dir: fork_dir(&state.paths.courses_dir, &content_id),
            fork,
            content_id: &content_id,
            auth: Some(PushAuth::new(&token)),
            identity: Identity::github(&account.login, account.id),
            extensions: snapshot::extensions_for(&model),
            model: Some(&model),
            app_version: APP_VERSION,
            sealer: &sealer,
        };
        submission::submit(&env, &mut |p| {
            let _ = on_progress.send(p);
        })
    })
    .await
    .map_err(|_| AppError::new(ErrorCode::Internal, "the submission was interrupted"))?
}

/// Runs the ADR-0014 local checks; a restored content clone drops the cached model.
fn local_check(
    state: &AppState,
    content_id: &str,
    sealer: &Sealer,
) -> AppResult<Vec<IntegrityFlag>> {
    let mut store = state.store()?;
    let root = lessons::content_root(&store, &state.paths, content_id)?;
    let flags = integrity::check_local(
        &mut store,
        sealer,
        &state.git,
        content_id,
        &root,
        &crate::clock::now_rfc3339(),
    )?;
    if flags.iter().any(|f| f.kind == "local_content_modified") {
        state.models.forget(content_id);
    }
    Ok(flags)
}

/// Asks GitHub for the time when the course has a schedule (ADR-0061). Offline is no error: the
/// modules that are open stay open, and the answer says when to try again.
#[tauri::command]
pub async fn check_course_time(
    state: State<'_, AppState>,
    content_id: String,
) -> AppResult<CourseTime> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        lessons::check_id(&content_id, "the course id")?;
        let model = state
            .models
            .get(state.store_mutex()?, &state.paths, &content_id)?;
        let needed = real_time::needed(&*state.store()?, &model)?;
        // The store is not held while GitHub is asked.
        let server = needed
            .then(|| HttpGitHub::new().and_then(|http| http.server_time()).ok())
            .flatten();
        let sealer = Sealer::new(&model.manifest.trainer_recipients);
        real_time::check(&mut *state.store()?, &sealer, &model, server)
    })
    .await
    .map_err(|_| AppError::new(ErrorCode::Internal, "the check was interrupted"))?
}

/// Startup check (ADR-0014): the attempt log and the course files. Offline. Returns flags
/// raised now; the content is restored before the learner continues.
#[tauri::command]
pub async fn check_integrity(
    state: State<'_, AppState>,
    content_id: String,
) -> AppResult<Vec<IntegrityFlag>> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        lessons::check_id(&content_id, "the course id")?;
        // Recipients come from the content as installed; if it no longer validates, the check
        // still runs (sealing off) and restores it.
        let recipients = state
            .models
            .get(state.store_mutex()?, &state.paths, &content_id)
            .map(|m| m.manifest.trainer_recipients.clone())
            .unwrap_or_default();
        local_check(&state, &content_id, &Sealer::new(&recipients))
    })
    .await
    .map_err(|_| AppError::new(ErrorCode::Internal, "the check was interrupted"))?
}
