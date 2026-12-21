//! Welcome and course-setup commands (DESIGN §4). Long operations run on a blocking thread so
//! the UI stays responsive.

use tauri::State;
use tauri::ipc::Channel;

use super::check_len;
use crate::error::{AppError, AppResult, ErrorCode};
use crate::services::catalogue::{self, CourseVerification};
use crate::services::courses::{
    self, CourseList, CoursePreview, GitCheck, InstallResult, InstallStage,
};
use crate::services::github::HttpGitHub;
use crate::state::AppState;

const MAX_URL_LEN: usize = 300;

async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> AppResult<T> + Send + 'static,
) -> AppResult<T> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|_| AppError::new(ErrorCode::Internal, "the operation was interrupted"))?
}

#[tauri::command]
pub async fn check_git(state: State<'_, AppState>) -> AppResult<GitCheck> {
    let state = state.inner().clone();
    blocking(move || Ok(courses::check_git(&state.git))).await
}

#[tauri::command]
pub async fn preview_course_source(
    state: State<'_, AppState>,
    url: String,
) -> AppResult<CoursePreview> {
    check_len(&url, "the address", MAX_URL_LEN)?;
    let state = state.inner().clone();
    blocking(move || courses::preview(&state.git, &url)).await
}

/// Whether the version about to be downloaded is verified by SOI-AD (ADR-0038).
#[tauri::command]
pub async fn check_course_source(
    state: State<'_, AppState>,
    url: String,
    ref_name: String,
) -> AppResult<CourseVerification> {
    check_len(&url, "the address", MAX_URL_LEN)?;
    check_len(&ref_name, "the branch or release", 200)?;
    let state = state.inner().clone();
    blocking(move || {
        // The catalogue is public; signing in only raises GitHub's request limit.
        let token = state.github.token().ok().flatten();
        let http = || Ok(Box::new(HttpGitHub::new()?) as _);
        catalogue::source(
            state.store_mutex()?,
            &http,
            token.as_deref(),
            &url,
            &ref_name,
        )
    })
    .await
}

/// The verification label of an installed course. Offline, the last known answer.
#[tauri::command]
pub async fn get_course_verification(
    state: State<'_, AppState>,
    content_id: String,
) -> AppResult<CourseVerification> {
    check_len(&content_id, "the course id", 64)?;
    let state = state.inner().clone();
    blocking(move || {
        let course = state
            .store()?
            .installed_course(&content_id)?
            .ok_or_else(|| AppError::new(ErrorCode::NotFound, "Course not installed"))?;
        let token = state.github.token().ok().flatten();
        let http = || Ok(Box::new(HttpGitHub::new()?) as _);
        catalogue::installed(state.store_mutex()?, &http, token.as_deref(), &course)
    })
    .await
}

#[tauri::command]
pub async fn install_course(
    state: State<'_, AppState>,
    url: String,
    ref_name: String,
    on_progress: Channel<InstallStage>,
) -> AppResult<InstallResult> {
    check_len(&url, "the address", MAX_URL_LEN)?;
    check_len(&ref_name, "the branch or release", 200)?;
    let state = state.inner().clone();
    blocking(move || {
        let store = state.store_mutex()?;
        courses::install(&state.git, store, &state.paths, &url, &ref_name, &|stage| {
            let _ = on_progress.send(stage);
        })
    })
    .await
}

#[tauri::command]
pub fn list_courses(state: State<'_, AppState>) -> AppResult<CourseList> {
    courses::list(&*state.store()?)
}

#[tauri::command]
pub fn select_course(state: State<'_, AppState>, content_id: String) -> AppResult<CourseList> {
    check_len(&content_id, "the course id", 64)?;
    courses::select(&*state.store()?, &content_id)
}

#[tauri::command]
pub fn archive_course(state: State<'_, AppState>, content_id: String) -> AppResult<CourseList> {
    check_len(&content_id, "the course id", 64)?;
    let store = state.store()?;
    if store.installed_course(&content_id)?.is_none() {
        return Err(AppError::new(ErrorCode::NotFound, "Course not installed"));
    }
    store.set_setting(&format!("archived:{content_id}"), "1")?;
    courses::list(&store)
}
