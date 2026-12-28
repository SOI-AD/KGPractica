//! Progression and assessment commands (ADR-0007, ADR-0008). Times come from the app's clock.

use serde_json::Value;
use tauri::State;

use crate::clock;
use crate::error::{AppError, AppResult, ErrorCode};
use crate::services::assessments::{
    self, AnswerRef, AssessmentResult, AssessmentView, SavedAnswer, SessionView,
};
use crate::services::levels;
use crate::services::progression::{self, CourseOutcome, CourseProgress};
use crate::state::AppState;

async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> AppResult<T> + Send + 'static,
) -> AppResult<T> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|_| AppError::new(ErrorCode::Internal, "the operation was interrupted"))?
}

#[tauri::command]
pub async fn get_course_progress(
    state: State<'_, AppState>,
    content_id: String,
) -> AppResult<CourseProgress> {
    let state = state.inner().clone();
    blocking(move || {
        let model = state
            .models
            .get(state.store_mutex()?, &state.paths, &content_id)?;
        progression::course_progress(&*state.store()?, &model)
    })
    .await
}

/// The course outcome and the learner's skills (ADR-0020).
#[tauri::command]
pub async fn get_course_outcome(
    state: State<'_, AppState>,
    content_id: String,
) -> AppResult<CourseOutcome> {
    let state = state.inner().clone();
    blocking(move || {
        let model = state
            .models
            .get(state.store_mutex()?, &state.paths, &content_id)?;
        progression::course_outcome(&*state.store()?, &model)
    })
    .await
}

/// The guided project and the learner's progress through it (ADR-0022); `None` without one.
#[tauri::command]
pub async fn get_project(
    state: State<'_, AppState>,
    content_id: String,
) -> AppResult<Option<crate::services::projects::ProjectView>> {
    let state = state.inner().clone();
    blocking(move || {
        let model = state
            .models
            .get(state.store_mutex()?, &state.paths, &content_id)?;
        crate::services::projects::project(&*state.store()?, &model)
    })
    .await
}

/// The level-by-level path through the course (ADR-0025).
#[tauri::command]
pub async fn get_course_path(
    state: State<'_, AppState>,
    content_id: String,
) -> AppResult<levels::CoursePath> {
    let state = state.inner().clone();
    blocking(move || {
        let model = state
            .models
            .get(state.store_mutex()?, &state.paths, &content_id)?;
        levels::course_path(&*state.store()?, &model)
    })
    .await
}

/// One level's story and Learn card.
#[tauri::command]
pub async fn get_level_card(
    state: State<'_, AppState>,
    content_id: String,
    module_id: String,
    activity_id: String,
) -> AppResult<levels::LevelCard> {
    let state = state.inner().clone();
    blocking(move || {
        let model = state
            .models
            .get(state.store_mutex()?, &state.paths, &content_id)?;
        crate::services::progression::require_open(&*state.store()?, &model, &module_id)?;
        levels::level_card(&model, &module_id, &activity_id)
    })
    .await
}

/// The placement test's questions, without answer keys (ADR-0026).
#[tauri::command]
pub async fn get_placement(
    state: State<'_, AppState>,
    content_id: String,
) -> AppResult<Vec<levels::PlacementQuestionView>> {
    let state = state.inner().clone();
    blocking(move || {
        let model = state
            .models
            .get(state.store_mutex()?, &state.paths, &content_id)?;
        levels::placement_questions(&model)
    })
    .await
}

/// Scores the placement test once and records where the learner starts.
#[tauri::command]
pub async fn submit_placement(
    state: State<'_, AppState>,
    content_id: String,
    answers: Vec<levels::PlacementAnswer>,
) -> AppResult<levels::PlacementResult> {
    if answers.len() > 40 {
        return Err(AppError::new(
            ErrorCode::InvalidArgument,
            "too many placement answers",
        ));
    }
    let state = state.inner().clone();
    blocking(move || {
        let model = state
            .models
            .get(state.store_mutex()?, &state.paths, &content_id)?;
        levels::submit_placement(&*state.store()?, &model, answers)
    })
    .await
}

#[tauri::command]
pub async fn get_assessment(
    state: State<'_, AppState>,
    content_id: String,
    module_id: String,
) -> AppResult<AssessmentView> {
    let state = state.inner().clone();
    blocking(move || {
        let model = state
            .models
            .get(state.store_mutex()?, &state.paths, &content_id)?;
        assessments::view(
            &mut *state.store()?,
            &model,
            &module_id,
            &clock::now_rfc3339(),
        )
    })
    .await
}

#[tauri::command]
pub async fn start_assessment(
    state: State<'_, AppState>,
    content_id: String,
    module_id: String,
) -> AppResult<SessionView> {
    let state = state.inner().clone();
    blocking(move || {
        let model = state
            .models
            .get(state.store_mutex()?, &state.paths, &content_id)?;
        assessments::start(
            &mut *state.store()?,
            &model,
            &module_id,
            &clock::now_rfc3339(),
        )
    })
    .await
}

#[tauri::command]
pub async fn save_assessment_answer(
    state: State<'_, AppState>,
    content_id: String,
    module_id: String,
    session_id: i64,
    activity_id: String,
    response: Value,
) -> AppResult<SavedAnswer> {
    let state = state.inner().clone();
    blocking(move || {
        let model = state
            .models
            .get(state.store_mutex()?, &state.paths, &content_id)?;
        assessments::save_answer(
            &mut *state.store()?,
            &model,
            &module_id,
            session_id,
            &activity_id,
            response,
            &clock::now_rfc3339(),
        )
    })
    .await
}

#[tauri::command]
pub async fn review_assessment_answer(
    state: State<'_, AppState>,
    content_id: String,
    module_id: String,
    session_id: i64,
    activity_id: String,
    attempt_id: i64,
    met: Vec<String>,
) -> AppResult<()> {
    if met.len() > 20 {
        return Err(AppError::new(
            ErrorCode::InvalidArgument,
            "too many rubric criteria",
        ));
    }
    let state = state.inner().clone();
    blocking(move || {
        let model = state
            .models
            .get(state.store_mutex()?, &state.paths, &content_id)?;
        assessments::self_review(
            &mut *state.store()?,
            &model,
            AnswerRef {
                module_id: &module_id,
                session_id,
                activity_id: &activity_id,
                attempt_id,
            },
            &met,
            &clock::now_rfc3339(),
        )
    })
    .await
}

#[tauri::command]
pub async fn finish_assessment(
    state: State<'_, AppState>,
    content_id: String,
    module_id: String,
    session_id: i64,
) -> AppResult<AssessmentResult> {
    let state = state.inner().clone();
    blocking(move || {
        let model = state
            .models
            .get(state.store_mutex()?, &state.paths, &content_id)?;
        assessments::finish(
            &mut *state.store()?,
            &model,
            &module_id,
            session_id,
            &clock::now_rfc3339(),
        )
    })
    .await
}

/// The time accommodation: "100", "125", "150", "200" or "none" (ADR-0008).
#[tauri::command]
pub fn get_accommodation(state: State<'_, AppState>) -> AppResult<String> {
    Ok(match assessments::accommodation(&*state.store()?)? {
        Some(percent) => percent.to_string(),
        None => "none".to_owned(),
    })
}

/// Sets the time accommodation. A change is sealed for each course's trainer (ADR-0012); it is
/// never a consequence.
#[tauri::command]
pub fn set_accommodation(state: State<'_, AppState>, value: String) -> AppResult<()> {
    let (before, courses) = {
        let store = state.store()?;
        let before = store
            .setting("accommodation")?
            .unwrap_or_else(|| "100".to_owned());
        assessments::set_accommodation(&store, &value)?;
        (before, store.installed_courses()?)
    };
    if before == value {
        return Ok(());
    }
    let at = crate::clock::now_rfc3339();
    for course in courses {
        let Ok(model) = state
            .models
            .get(state.store_mutex()?, &state.paths, &course.content_id)
        else {
            continue;
        };
        let sealer = crate::services::integrity::Sealer::new(&model.manifest.trainer_recipients);
        sealer.seal(
            &*state.store()?,
            &course.content_id,
            serde_json::json!({"type": "accommodation_changed", "from": before, "to": value}),
            &at,
        )?;
    }
    Ok(())
}

fn validate_focus(
    content_id: &str,
    module_id: &str,
    session_id: i64,
    event: &str,
) -> AppResult<()> {
    super::check_len(content_id, "the course id", 64)?;
    super::check_len(module_id, "the module id", 64)?;
    if session_id <= 0 {
        return Err(AppError::new(
            ErrorCode::InvalidArgument,
            "Invalid session id",
        ));
    }
    if !matches!(
        event,
        "entered"
            | "away"
            | "returned"
            | "clipboard"
            | "drop"
            | "shortcut"
            | "lock_unavailable"
            | "leaving"
    ) {
        return Err(AppError::new(
            ErrorCode::InvalidArgument,
            "Unknown observation",
        ));
    }
    Ok(())
}

#[tauri::command]
pub async fn record_focus(
    state: State<'_, AppState>,
    content_id: String,
    module_id: String,
    session_id: i64,
    event: String,
) -> AppResult<bool> {
    validate_focus(&content_id, &module_id, session_id, &event)?;
    let state = state.inner().clone();
    blocking(move || {
        let model = state
            .models
            .get(state.store_mutex()?, &state.paths, &content_id)?;
        let store = state.store()?;
        if store
            .in_progress_session(&content_id, &module_id)?
            .is_none_or(|s| s.id != session_id)
        {
            return Err(AppError::new(ErrorCode::NotFound, "No active checkpoint"));
        }
        let sealer = crate::services::integrity::Sealer::new(&model.manifest.trainer_recipients);
        let observation = serde_json::json!({
            "type": "checkpoint_focus",
            "module_id": module_id,
            "session_id": session_id,
            "action": event
        });
        let sequence = sealer.seal(&store, &content_id, observation, &clock::now_rfc3339())?;
        Ok(sequence.is_some())
    })
    .await
}

/// Whether the main window was maximized before a checkpoint made it full screen, so it can be
/// put back the way it was afterwards.
#[derive(Default)]
pub struct CheckpointWindow {
    was_maximized: std::sync::atomic::AtomicBool,
}

/// Checkpoint lock (ADR-0030): while an attempt is open, the main window goes full screen, stays
/// on top and cannot be minimised. This is not OS lockdown: the learner can still switch away
/// (Alt+Tab, the Windows key, another device), which the page observes and records instead.
/// Each step is best effort, because some Linux desktops refuse "always on top". Returns whether
/// the window is now full screen.
#[tauri::command]
pub fn set_checkpoint_lock(
    window: tauri::WebviewWindow,
    saved: State<'_, CheckpointWindow>,
    locked: bool,
) -> AppResult<bool> {
    use std::sync::atomic::Ordering;
    if window.label() != "main" {
        return Err(AppError::new(
            ErrorCode::InvalidArgument,
            "Only the main window can be locked",
        ));
    }
    let _ = window.set_minimizable(!locked);
    if !locked {
        let _ = window.set_always_on_top(false);
        let _ = window.set_fullscreen(false);
        if saved.was_maximized.swap(false, Ordering::SeqCst) {
            let _ = window.maximize();
        }
        return Ok(false);
    }
    // The window opens maximized. On Windows, a maximized window that goes full screen keeps the
    // taskbar over it until it is clicked, so it is restored to a normal window first and
    // maximized again when the checkpoint ends.
    if window.is_maximized().unwrap_or(false) {
        saved.was_maximized.store(true, Ordering::SeqCst);
        let _ = window.unmaximize();
    }
    let _ = window.set_fullscreen(true);
    let _ = window.set_always_on_top(true);
    let _ = window.set_focus();
    Ok(window.is_fullscreen().unwrap_or(false))
}

/// Which kind of program has the focus, asked when the checkpoint window loses it (ADR-0049).
/// Only the kind is returned; no program or window name is sent or stored.
#[tauri::command]
pub fn checkpoint_focus_owner(
    window: tauri::WebviewWindow,
) -> AppResult<crate::services::focus_owner::FocusOwner> {
    if window.label() != "main" {
        return Err(AppError::new(
            ErrorCode::InvalidArgument,
            "Only the main window takes checkpoints",
        ));
    }
    Ok(crate::services::focus_owner::current())
}

#[cfg(test)]
mod focus_tests {
    use super::*;
    #[test]
    fn rejects_invalid_observations_before_opening_the_store() {
        let long = "a".repeat(65);
        for (course, module, session, event) in [
            ("", "m", 1, "away"),
            (long.as_str(), "m", 1, "away"),
            ("c", "", 1, "away"),
            ("c", long.as_str(), 1, "away"),
            ("c", "m", 0, "away"),
            ("c", "m", 1, "unknown"),
        ] {
            assert_eq!(
                validate_focus(course, module, session, event)
                    .unwrap_err()
                    .code,
                ErrorCode::InvalidArgument
            );
        }
        for event in ["returned", "shortcut", "lock_unavailable"] {
            assert!(validate_focus("c", "m", 1, event).is_ok(), "{event}");
        }
    }
}
