//! Teach → Create (ADR-0043). Folders are chosen in system dialogs opened here, so the webview
//! never sends a path: it only knows the ids of drafts in the teacher's list.

use std::path::PathBuf;
use std::process::{Child, Command};
use std::sync::Mutex;

use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

use kgpractica_content::schedule::Schedule;

use crate::commands::check_len;
use crate::error::{AppError, AppResult, ErrorCode};
use crate::fsutil::remove_tree;
use crate::services::authoring::{
    self, DraftCheck, DraftPreview, DraftSchedule, DraftSummary, Prepared,
};
use crate::services::solutions::{self, SolutionAnswer, SolutionTask};
use crate::state::{AppPaths, AppState};

/// The open preview window: a second KGPractica process and its folder. One at a time.
#[derive(Default)]
pub struct PreviewWindow(Mutex<Option<(Child, PathBuf)>>);

impl PreviewWindow {
    /// Closes the preview this app opened and removes its temporary copy.
    pub fn close(&self) {
        let Some((mut child, dir)) = self.0.lock().ok().and_then(|mut p| p.take()) else {
            return;
        };
        let _ = child.kill();
        let _ = child.wait();
        let _ = remove_tree(&dir);
    }
}

async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> AppResult<T> + Send + 'static,
) -> AppResult<T> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|_| AppError::new(ErrorCode::Internal, "the operation was interrupted"))?
}

/// The folder the teacher picks, or `None` when they cancel.
fn pick(app: &AppHandle, title: &str) -> AppResult<Option<PathBuf>> {
    app.dialog()
        .file()
        .set_title(title)
        .blocking_pick_folder()
        .map(|f| {
            f.into_path()
                .map_err(|_| AppError::new(ErrorCode::InvalidArgument, "Choose a normal folder."))
        })
        .transpose()
}

#[tauri::command]
pub fn list_drafts(state: State<'_, AppState>) -> AppResult<Vec<DraftSummary>> {
    let drafts = state.store()?.authored_courses()?;
    Ok(drafts.iter().map(authoring::summary).collect())
}

/// "Save as": asks where, then writes the template there. `None` when the teacher cancels.
#[tauri::command]
pub async fn create_draft(
    app: AppHandle,
    state: State<'_, AppState>,
    title: String,
) -> AppResult<Option<DraftSummary>> {
    check_len(&title, "the course name", 500)?;
    let state = state.inner().clone();
    blocking(move || {
        let Some(parent) = pick(&app, "Choose where to save the course")? else {
            return Ok(None);
        };
        let draft = {
            let store = state.store()?;
            authoring::create(&store, &state.paths, &parent, &title)?
        };
        crate::logging::info("authoring", "a course draft was created");
        Ok(Some(authoring::summary(&draft)))
    })
    .await
}

#[tauri::command]
pub async fn open_draft(
    app: AppHandle,
    state: State<'_, AppState>,
) -> AppResult<Option<DraftSummary>> {
    let state = state.inner().clone();
    blocking(move || {
        let Some(folder) = pick(&app, "Open a course folder")? else {
            return Ok(None);
        };
        let draft = {
            let store = state.store()?;
            authoring::open(&store, &state.paths, &folder)?
        };
        Ok(Some(authoring::summary(&draft)))
    })
    .await
}

/// Takes a draft off the list. Its files stay where they are.
#[tauri::command]
pub fn hide_draft(state: State<'_, AppState>, id: String) -> AppResult<()> {
    check_len(&id, "the course", 64)?;
    Ok(state
        .store()?
        .hide_authored_course(&id, &crate::clock::now_rfc3339())?)
}

/// `earlier`: the folder that keeps the versions before each change, when there is one.
#[tauri::command]
pub fn show_draft_folder(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    earlier: bool,
) -> AppResult<()> {
    check_len(&id, "the course", 64)?;
    let draft = {
        let store = state.store()?;
        authoring::find(&store, &id)?
    };
    let history = PathBuf::from(&draft.folder).join("authoring/history");
    let folder = if earlier && history.is_dir() {
        history.display().to_string()
    } else {
        draft.folder
    };
    app.opener()
        .open_path(folder, None::<&str>)
        .map_err(|_| AppError::new(ErrorCode::NotFound, "The folder could not be opened."))
}

#[tauri::command]
pub async fn check_draft(state: State<'_, AppState>, id: String) -> AppResult<DraftCheck> {
    check_len(&id, "the course", 64)?;
    let state = state.inner().clone();
    blocking(move || {
        let draft = {
            let store = state.store()?;
            authoring::find(&store, &id)?
        };
        authoring::check(&draft)
    })
    .await
}

#[tauri::command]
pub async fn get_draft_schedule(
    state: State<'_, AppState>,
    id: String,
) -> AppResult<DraftSchedule> {
    check_len(&id, "the course", 64)?;
    let state = state.inner().clone();
    blocking(move || {
        let draft = {
            let store = state.store()?;
            authoring::find(&store, &id)?
        };
        authoring::schedule(&draft)
    })
    .await
}

/// `schedule: null` removes it (ADR-0060).
#[tauri::command]
pub async fn set_draft_schedule(
    state: State<'_, AppState>,
    id: String,
    schedule: Option<Schedule>,
) -> AppResult<DraftSchedule> {
    check_len(&id, "the course", 64)?;
    let state = state.inner().clone();
    blocking(move || {
        let draft = {
            let store = state.store()?;
            authoring::find(&store, &id)?
        };
        authoring::set_schedule(&draft, schedule)
    })
    .await
}

/// The tasks whose model solutions the webview tries in its sandboxed workers (ADR-0051).
#[tauri::command]
pub async fn draft_solutions(
    state: State<'_, AppState>,
    id: String,
) -> AppResult<Vec<SolutionTask>> {
    check_len(&id, "the course", 64)?;
    let state = state.inner().clone();
    blocking(move || {
        let draft = {
            let store = state.store()?;
            authoring::find(&store, &id)?
        };
        solutions::tasks(&draft)
    })
    .await
}

/// Scores what the solutions gave, exactly as a student's answer.
#[tauri::command]
pub async fn judge_solutions(
    state: State<'_, AppState>,
    id: String,
    answers: Vec<SolutionAnswer>,
) -> AppResult<Vec<bool>> {
    check_len(&id, "the course", 64)?;
    let state = state.inner().clone();
    blocking(move || {
        let draft = {
            let store = state.store()?;
            authoring::find(&store, &id)?
        };
        solutions::judge(&draft, &answers)
    })
    .await
}

/// Opens the draft as a student sees it, in a second window with its own temporary data.
#[tauri::command]
pub async fn preview_draft(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
) -> AppResult<DraftPreview> {
    check_len(&id, "the course", 64)?;
    let state = state.inner().clone();
    blocking(move || {
        let draft = {
            let store = state.store()?;
            authoring::find(&store, &id)?
        };
        let prepared = authoring::prepare_preview(&state.paths, &draft)?;
        open_preview(&app, &state, prepared)
    })
    .await
}

/// Opens a prepared preview in its own window, closing an earlier one.
pub(crate) fn open_preview(
    app: &AppHandle,
    state: &AppState,
    prepared: Prepared,
) -> AppResult<DraftPreview> {
    let preview = match prepared {
        Prepared::Invalid(diagnostics) => return Ok(DraftPreview::Invalid { diagnostics }),
        Prepared::Ready(preview) => preview,
    };
    let dir = AppPaths::preview(&state.paths.data_dir, &preview).data_dir;
    let window = app.state::<PreviewWindow>();
    window.close();
    let child = std::env::current_exe().and_then(|exe| {
        Command::new(exe)
            .arg(format!("{}{preview}", crate::PREVIEW_ARG))
            .spawn()
    });
    match child {
        Ok(child) => {
            if let Ok(mut open) = window.0.lock() {
                *open = Some((child, dir));
            }
            Ok(DraftPreview::Opened)
        }
        Err(_) => {
            let _ = remove_tree(&dir);
            Err(AppError::new(
                ErrorCode::Internal,
                "The preview window could not be opened.",
            ))
        }
    }
}
