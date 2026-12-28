//! Practice activity commands (ARCHITECTURE §6). Scoring, XP and persistence happen in Rust;
//! renderers only send the learner's raw response.

use serde_json::Value;
use tauri::State;

use crate::error::AppResult;
use crate::services::activities::{self, AttemptResult, ModuleActivities, Submission, TddHarness};
use crate::state::AppState;

async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> AppResult<T> + Send + 'static,
) -> AppResult<T> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|_| {
        crate::error::AppError::new(
            crate::error::ErrorCode::Internal,
            "the operation was interrupted",
        )
    })?
}

#[tauri::command]
pub async fn get_module_activities(
    state: State<'_, AppState>,
    content_id: String,
    module_id: String,
) -> AppResult<ModuleActivities> {
    let state = state.inner().clone();
    blocking(move || {
        let model = state
            .models
            .get(state.store_mutex()?, &state.paths, &content_id)?;
        let store = state.store()?;
        crate::services::progression::require_open(&store, &model, &module_id)?;
        activities::module_activities(&store, &model, &module_id)
    })
    .await
}

/// One extra exercise for a skill the learner missed (ADR-0058).
#[tauri::command]
pub async fn get_practice_activity(
    state: State<'_, AppState>,
    content_id: String,
    module_id: String,
    activity_id: String,
) -> AppResult<ModuleActivities> {
    let state = state.inner().clone();
    blocking(move || {
        let model = state
            .models
            .get(state.store_mutex()?, &state.paths, &content_id)?;
        activities::practice_activity(&*state.store()?, &model, &module_id, &activity_id)
    })
    .await
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn submit_attempt(
    state: State<'_, AppState>,
    content_id: String,
    module_id: String,
    activity_id: String,
    response: Value,
    hints_used: u32,
    started_at: String,
    runtime_meta: Option<Value>,
) -> AppResult<AttemptResult> {
    let state = state.inner().clone();
    blocking(move || {
        let model = state
            .models
            .get(state.store_mutex()?, &state.paths, &content_id)?;
        let submission = Submission {
            module_id,
            activity_id,
            response,
            hints_used,
            started_at,
            runtime_meta,
        };
        let mut store = state.store()?;
        crate::services::progression::require_open(&store, &model, &submission.module_id)?;
        activities::submit(&mut store, &model, submission)
    })
    .await
}

#[tauri::command]
pub async fn record_self_review(
    state: State<'_, AppState>,
    content_id: String,
    module_id: String,
    activity_id: String,
    attempt_id: i64,
    met: Vec<String>,
) -> AppResult<AttemptResult> {
    let state = state.inner().clone();
    blocking(move || {
        let model = state
            .models
            .get(state.store_mutex()?, &state.paths, &content_id)?;
        activities::self_review(
            &mut *state.store()?,
            &model,
            &module_id,
            &activity_id,
            attempt_id,
            &met,
        )
    })
    .await
}

/// Autosaves the learner's unsubmitted code (never deleted; ADR-0015 coder workspace).
#[tauri::command]
pub async fn save_draft(
    state: State<'_, AppState>,
    content_id: String,
    module_id: String,
    activity_id: String,
    code: String,
) -> AppResult<()> {
    let state = state.inner().clone();
    blocking(move || {
        let model = state
            .models
            .get(state.store_mutex()?, &state.paths, &content_id)?;
        activities::save_draft(&*state.store()?, &model, &module_id, &activity_id, &code)
    })
    .await
}

/// Autosaves one file of the learner's guided project (ADR-0022; never deleted).
#[tauri::command]
pub async fn save_project_file(
    state: State<'_, AppState>,
    content_id: String,
    path: String,
    content: String,
) -> AppResult<()> {
    let state = state.inner().clone();
    blocking(move || {
        let model = state
            .models
            .get(state.store_mutex()?, &state.paths, &content_id)?;
        crate::services::projects::save_file(&*state.store()?, &model, &path, &content)
    })
    .await
}

/// A module's SQL dataset script, for the SQL runtime worker.
#[tauri::command]
pub async fn get_dataset(
    state: State<'_, AppState>,
    content_id: String,
    module_id: String,
    name: String,
) -> AppResult<String> {
    let state = state.inner().clone();
    blocking(move || {
        let model = state
            .models
            .get(state.store_mutex()?, &state.paths, &content_id)?;
        crate::services::lessons::dataset(&model, &module_id, &name)
    })
    .await
}

/// The reference solution, mutants and hidden tests a TDD check runs against (ADR-0018).
#[tauri::command]
pub async fn get_tdd_harness(
    state: State<'_, AppState>,
    content_id: String,
    module_id: String,
    activity_id: String,
) -> AppResult<TddHarness> {
    let state = state.inner().clone();
    blocking(move || {
        let model = state
            .models
            .get(state.store_mutex()?, &state.paths, &content_id)?;
        activities::tdd_harness(&model, &module_id, &activity_id)
    })
    .await
}
