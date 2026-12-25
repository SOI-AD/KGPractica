//! Teach → Create → Write with AI (ADR-0045). The key goes in once and never comes back out: the
//! webview only learns whether one is saved.

use std::path::PathBuf;

use serde::Serialize;
use tauri::State;
use ts_rs::TS;

use crate::commands::check_len;
use crate::error::{AppError, AppResult, ErrorCode};
use crate::services::ai_programs::{self, AiProgram};
use crate::services::ai_writer::{self, AiWriter, AiWriterChoice};
use crate::services::authoring;
use crate::services::course_ai::pictures::{self, PictureToDraw};
use crate::services::course_ai::usage::UsageView;
use crate::services::course_ai::{
    self, AiError, AiJobState, AiProgress, AiWork, OutlineView, Signal, gemini,
};
use crate::state::{AppState, Services};

const MODEL: &str = "ai_gemini_model";

#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
pub struct AiSetup {
    pub connected: bool,
    /// The chosen model.
    pub model: Option<String>,
}

async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> AppResult<T> + Send + 'static,
) -> AppResult<T> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|_| AppError::new(ErrorCode::Internal, "the operation was interrupted"))?
}

fn setup(state: &Services) -> AppResult<AiSetup> {
    Ok(AiSetup {
        connected: gemini::saved_key().is_some(),
        model: state.store()?.setting(MODEL)?,
    })
}

fn key() -> AppResult<String> {
    gemini::saved_key()
        .ok_or_else(|| AppError::new(ErrorCode::NotConnected, "Connect your Gemini key first."))
}

/// A course preview has its own window and must never reach the teacher's key.
fn not_in_preview(state: &Services) -> AppResult<()> {
    if authoring::is_preview(&*state.store()?)? {
        return Err(AppError::new(
            ErrorCode::InvalidArgument,
            "This is not available in a preview.",
        ));
    }
    Ok(())
}

fn folder(state: &Services, id: &str) -> AppResult<PathBuf> {
    check_len(id, "the course", 64)?;
    let draft = {
        let store = state.store()?;
        authoring::find(&store, id)?
    };
    authoring::require_folder(&draft)
}

#[tauri::command]
pub async fn get_ai_setup(state: State<'_, AppState>) -> AppResult<AiSetup> {
    let state = state.inner().clone();
    blocking(move || {
        not_in_preview(&state)?;
        setup(&state)
    })
    .await
}

/// Tries the key with Google, then saves it in the OS credential store.
#[tauri::command]
pub async fn connect_ai(state: State<'_, AppState>, key: String) -> AppResult<AiSetup> {
    let state = state.inner().clone();
    blocking(move || {
        not_in_preview(&state)?;
        let key = gemini::check_key(&key)?;
        let models = gemini::models(&key)?;
        gemini::save_key(&key)?;
        {
            let store = state.store()?;
            let chosen = store.setting(MODEL)?;
            if !models.iter().any(|m| Some(&m.name) == chosen.as_ref()) {
                store.set_setting(MODEL, &models[0].name)?;
            }
        }
        setup(&state)
    })
    .await
}

#[tauri::command]
pub async fn disconnect_ai(state: State<'_, AppState>) -> AppResult<AiSetup> {
    let state = state.inner().clone();
    blocking(move || {
        not_in_preview(&state)?;
        state.writer.stop();
        gemini::forget_key()?;
        setup(&state)
    })
    .await
}

/// The models the key can see, best default first.
#[tauri::command]
pub async fn list_ai_models(state: State<'_, AppState>) -> AppResult<Vec<String>> {
    let state = state.inner().clone();
    blocking(move || {
        not_in_preview(&state)?;
        let models = gemini::models(&key()?)?;
        Ok(models.into_iter().map(|m| m.name).collect())
    })
    .await
}

#[tauri::command]
pub fn set_ai_model(state: State<'_, AppState>, model: String) -> AppResult<()> {
    if !gemini::is_model(&model) {
        return Err(AppError::new(
            ErrorCode::InvalidArgument,
            "that model is not known",
        ));
    }
    Ok(state.store()?.set_setting(MODEL, &model)?)
}

#[tauri::command]
pub fn get_brief(state: State<'_, AppState>, id: String) -> AppResult<String> {
    course_ai::read_brief(&folder(&state, &id)?)
}

#[tauri::command]
pub fn save_brief(state: State<'_, AppState>, id: String, text: String) -> AppResult<()> {
    course_ai::save_brief(&folder(&state, &id)?, &text)
}

/// What the AI has used for this course so far.
#[tauri::command]
pub fn get_ai_usage(state: State<'_, AppState>, id: String) -> AppResult<UsageView> {
    Ok(course_ai::usage_view(&folder(&state, &id)?))
}

/// `None` before there is an outline.
#[tauri::command]
pub fn get_outline(state: State<'_, AppState>, id: String) -> AppResult<Option<OutlineView>> {
    course_ai::outline_view(&folder(&state, &id)?)
}

#[tauri::command]
pub async fn start_ai(state: State<'_, AppState>, id: String, work: AiWork) -> AppResult<()> {
    let state = state.inner().clone();
    blocking(move || {
        not_in_preview(&state)?;
        let folder = folder(&state, &id)?;
        let key = key()?;
        let chosen = state.store()?.setting(MODEL)?;
        let staging = state.paths.staging_dir.clone();
        course_ai::start(&state.writer, &id, &folder, &staging, work, move || {
            // The list also says how long an answer of this model may be.
            let model = gemini::models(&key)?
                .into_iter()
                .find(|m| chosen.as_ref().is_none_or(|c| *c == m.name))
                .ok_or(AiError::NoModel)?;
            Ok(Box::new(gemini::Gemini::new(key, model)?))
        })
    })
    .await
}

/// Takes out extra exercises that could not be corrected (ADR-0058).
#[tauri::command]
pub fn drop_practice(
    state: State<'_, AppState>,
    id: String,
    tasks: Vec<(String, String)>,
) -> AppResult<()> {
    not_in_preview(&state)?;
    if tasks.len() > 500 {
        return Err(AppError::new(
            ErrorCode::InvalidArgument,
            "Too many exercises.",
        ));
    }
    course_ai::drop_practice(&folder(&state, &id)?, &tasks)
}

/// The lesson of one written module, as text.
#[tauri::command]
pub fn get_draft_lesson(
    state: State<'_, AppState>,
    id: String,
    module: String,
) -> AppResult<String> {
    check_len(&module, "the module", 100)?;
    course_ai::lesson(&folder(&state, &id)?, &module)
}

/// Who writes this course, and the usual choice. Without a course, only the usual one.
#[tauri::command]
pub fn get_ai_writer(state: State<'_, AppState>, id: Option<String>) -> AppResult<AiWriterChoice> {
    let store = state.store()?;
    if let Some(id) = &id {
        check_len(id, "the course", 64)?;
        authoring::find(&store, id)?;
    }
    ai_writer::choice(&store, id.as_deref())
}

/// Remembers who writes a course, or without a course the usual choice.
#[tauri::command]
pub fn set_ai_writer(
    state: State<'_, AppState>,
    id: Option<String>,
    writer: Option<AiWriter>,
) -> AppResult<AiWriterChoice> {
    let store = state.store()?;
    if let Some(id) = &id {
        check_len(id, "the course", 64)?;
        authoring::find(&store, id)?;
    }
    ai_writer::choose(&store, id.as_deref(), writer)?;
    ai_writer::choice(&store, id.as_deref())
}

/// The AI programs the teacher has installed (ADR-0052).
#[tauri::command]
pub fn list_ai_programs() -> Vec<AiProgram> {
    ai_programs::installed()
}

/// Opens the teacher's own program in the course's folder, with `text` as its first message.
/// Returns whether the program got it; otherwise the teacher pastes it.
#[tauri::command]
pub fn open_ai_program(
    state: State<'_, AppState>,
    id: String,
    program: AiProgram,
    text: String,
) -> AppResult<bool> {
    not_in_preview(&state)?;
    // Two writers would overwrite each other's files.
    if state
        .writer
        .progress()
        .is_some_and(|p| p.draft == id && p.state == AiJobState::Running)
    {
        return Err(AppError::new(
            ErrorCode::InvalidArgument,
            "Gemini is writing this course now. Wait until it is done, or stop it.",
        ));
    }
    let folder = folder(&state, &id)?;
    course_ai::update_instructions(&folder)?;
    ai_programs::open(program, &folder, &text)
}

/// Pictures of a course that changed since they were last drawn for its AI (ADR-0056).
#[tauri::command]
pub fn list_pictures_to_draw(
    state: State<'_, AppState>,
    id: String,
) -> AppResult<Vec<PictureToDraw>> {
    not_in_preview(&state)?;
    pictures::to_draw(&folder(&state, &id)?)
}

#[tauri::command]
pub fn save_picture_drawing(
    state: State<'_, AppState>,
    id: String,
    module: String,
    name: String,
    mark: String,
    png: String,
) -> AppResult<()> {
    not_in_preview(&state)?;
    check_len(&module, "the module", 100)?;
    check_len(&name, "the picture", 100)?;
    pictures::save(&folder(&state, &id)?, &module, &name, &mark, &png)
}

/// The running job, or the last one since the app started.
#[tauri::command]
pub fn get_ai_progress(state: State<'_, AppState>) -> Option<AiProgress> {
    state.writer.progress()
}

#[tauri::command]
pub fn stop_ai(state: State<'_, AppState>, after_part: bool) {
    if after_part {
        state.writer.stop_after_part();
    } else {
        state.writer.stop();
    }
}

/// Shows the writing job on the main window's taskbar button, and asks for attention when it
/// ends while the teacher is in another program. Driven from Rust, so the webview needs no window
/// permission.
pub fn taskbar(app: tauri::AppHandle) -> Box<dyn Fn(Signal) + Send + Sync> {
    use tauri::Manager;
    use tauri::window::{ProgressBarState, ProgressBarStatus};
    Box::new(move |signal| {
        let Some(window) = app.get_webview_window("main") else {
            return;
        };
        let (status, progress) = match signal {
            Signal::Part { done, total } if total > 1 => (
                ProgressBarStatus::Normal,
                Some(u64::from(done) * 100 / u64::from(total)),
            ),
            Signal::Part { .. } => (ProgressBarStatus::Indeterminate, None),
            Signal::Paused => (ProgressBarStatus::Paused, None),
            Signal::Ended { .. } => (ProgressBarStatus::None, None),
        };
        // Linux desktops without a taskbar progress simply ignore it.
        let _ = window.set_progress_bar(ProgressBarState {
            status: Some(status),
            progress,
        });
        if signal == (Signal::Ended { notice: true }) && !window.is_focused().unwrap_or(true) {
            let _ = window.request_user_attention(Some(tauri::UserAttentionType::Informational));
        }
    })
}
