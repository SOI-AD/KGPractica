//! Lesson content and media commands (ARCHITECTURE §7, ADR-0001, ADR-0017).

use serde_json::Value;
use tauri::{AppHandle, Manager, State, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_opener::OpenerExt;

use crate::clock;
use crate::error::{AppError, AppResult, ErrorCode};
use crate::services::lesson_reading::{self, LessonReading};
use crate::services::lessons::{self, CourseOutline, Lesson};
use crate::state::AppState;

fn bounded(value: &str, what: &str, max: usize) -> AppResult<()> {
    if value.is_empty() || value.len() > max {
        return Err(AppError::new(
            ErrorCode::InvalidArgument,
            format!("{what} is empty or too long"),
        ));
    }
    Ok(())
}

async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> AppResult<T> + Send + 'static,
) -> AppResult<T> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|_| AppError::new(ErrorCode::Internal, "the operation was interrupted"))?
}

#[tauri::command]
pub async fn get_course_outline(
    state: State<'_, AppState>,
    content_id: String,
) -> AppResult<CourseOutline> {
    let state = state.inner().clone();
    blocking(move || {
        let model = state
            .models
            .get(state.store_mutex()?, &state.paths, &content_id)?;
        Ok(lessons::outline(&model))
    })
    .await
}

#[tauri::command]
pub async fn get_lesson(
    state: State<'_, AppState>,
    content_id: String,
    module_id: String,
) -> AppResult<Lesson> {
    let state = state.inner().clone();
    blocking(move || {
        let model = state
            .models
            .get(state.store_mutex()?, &state.paths, &content_id)?;
        crate::services::progression::require_open(&*state.store()?, &model, &module_id)?;
        lessons::lesson(&model, &module_id)
    })
    .await
}

/// The learner's reading marks for every lesson of the course (ADR-0039).
#[tauri::command]
pub async fn get_lesson_reading(
    state: State<'_, AppState>,
    content_id: String,
) -> AppResult<Vec<LessonReading>> {
    bounded(&content_id, "the course id", 200)?;
    let state = state.inner().clone();
    blocking(move || lesson_reading::list(&*state.store()?, &content_id)).await
}

/// Saves one lesson's reading marks (ADR-0039).
#[tauri::command]
pub async fn save_lesson_reading(
    state: State<'_, AppState>,
    content_id: String,
    reading: LessonReading,
) -> AppResult<()> {
    let state = state.inner().clone();
    blocking(move || {
        let model = state
            .models
            .get(state.store_mutex()?, &state.paths, &content_id)?;
        lesson_reading::save(
            &*state.store()?,
            &model,
            &content_id,
            reading,
            &clock::now_rfc3339(),
        )
    })
    .await
}

#[tauri::command]
pub async fn get_visualization_data(
    state: State<'_, AppState>,
    content_id: String,
    module_id: String,
    viz_id: String,
) -> AppResult<Value> {
    let state = state.inner().clone();
    blocking(move || {
        let model = state
            .models
            .get(state.store_mutex()?, &state.paths, &content_id)?;
        lessons::visualization_data(&model, &module_id, &viz_id)
    })
    .await
}

#[tauri::command]
pub async fn get_text_asset(
    state: State<'_, AppState>,
    content_id: String,
    path: String,
) -> AppResult<String> {
    bounded(&path, "the file path", 255)?;
    let state = state.inner().clone();
    blocking(move || {
        let model = state
            .models
            .get(state.store_mutex()?, &state.paths, &content_id)?;
        lessons::text_asset(&model, &path)
    })
    .await
}

/// Opens an `https` link in the system browser. The UI asks the learner first; the scheme is
/// re-checked here.
#[tauri::command]
pub fn open_external_url(app: AppHandle, url: String) -> AppResult<()> {
    let url = lessons::check_external_url(&url)?;
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|_| AppError::new(ErrorCode::Internal, "the browser could not be opened"))
}

/// Opens an online video in a separate window with no app commands (ADR-0017). Only called
/// after the learner clicks "Play online video".
#[tauri::command]
pub fn open_video_embed(
    app: AppHandle,
    provider: String,
    video_id: String,
    title: String,
) -> AppResult<()> {
    bounded(&title, "the title", 200)?;
    let url = lessons::embed_url(&provider, &video_id)?;
    let parsed: tauri::Url = url
        .parse()
        .map_err(|_| AppError::new(ErrorCode::InvalidArgument, "invalid video address"))?;
    if let Some(existing) = app.get_webview_window("video") {
        let _ = existing.close();
    }
    WebviewWindowBuilder::new(&app, "video", WebviewUrl::External(parsed))
        .title(format!("{title} — online video"))
        .inner_size(960.0, 600.0)
        .min_inner_size(480.0, 300.0)
        .on_navigation(|url| url.host_str().is_some_and(lessons::embed_host_allowed))
        .build()
        .map(|_| ())
        .map_err(|_| AppError::new(ErrorCode::Internal, "the video window could not be opened"))
}
