//! Thin IPC layer: validate arguments, call a service, return a typed result.
//! Every command here must also be listed in `build.rs` and granted in
//! `capabilities/default.json`; `tests::command_lists_match` enforces the first.

use crate::error::{AppError, AppResult, ErrorCode};

pub mod activities;
pub mod app;
pub mod app_update;
pub mod authoring;
pub mod course_ai;
pub mod course_review;
pub mod course_submit;
pub mod discovery;
pub mod github;
pub mod gradebook;
pub mod learning;
pub mod lessons;
pub mod packages;
pub mod profile;
pub mod progress;
pub mod runtimes;
pub mod settings;
pub mod setup;
pub mod sharing;
pub mod submissions;
pub mod teaching;
pub mod updates;

fn check_len(value: &str, what: &str, max: usize) -> AppResult<()> {
    if value.is_empty() || value.len() > max {
        return Err(AppError::new(
            ErrorCode::InvalidArgument,
            format!("{what} is empty or too long"),
        ));
    }
    Ok(())
}

/// Command names registered with `generate_handler!`, in registration order.
pub const REGISTERED_COMMANDS: &[&str] = &[
    "get_app_info",
    "check_git",
    "preview_course_source",
    "check_course_source",
    "get_course_verification",
    "install_course",
    "list_courses",
    "select_course",
    "get_course_outline",
    "get_lesson",
    "get_lesson_reading",
    "save_lesson_reading",
    "get_visualization_data",
    "get_text_asset",
    "open_external_url",
    "open_video_embed",
    "get_module_activities",
    "get_practice_activity",
    "drop_practice",
    "submit_attempt",
    "record_self_review",
    "save_draft",
    "get_dataset",
    "get_tdd_harness",
    "get_runtime_packs",
    "check_runtime_pack",
    "install_runtime_pack",
    "get_course_progress",
    "get_course_outcome",
    "get_project",
    "get_course_path",
    "learning_view",
    "teaching_reports",
    "sync_teaching",
    "teaching_recipient",
    "course_gradebook",
    "student_detail",
    "save_gradebook",
    "teaching_key_status",
    "publish_teaching_key",
    "find_trainer",
    "course_sharing",
    "share_course",
    "unshare_course",
    "get_level_card",
    "get_placement",
    "submit_placement",
    "save_project_file",
    "get_course_packages",
    "install_course_packages",
    "get_assessment",
    "record_focus",
    "set_checkpoint_lock",
    "checkpoint_focus_owner",
    "archive_course",
    "start_assessment",
    "save_assessment_answer",
    "review_assessment_answer",
    "finish_assessment",
    "get_accommodation",
    "set_accommodation",
    "github_status",
    "github_sign_in_start",
    "github_sign_in_poll",
    "github_disconnect",
    "get_student_profile",
    "set_student_profile",
    "set_teacher_profile",
    "get_fork",
    "link_fork",
    "submission_status",
    "submission_preview",
    "submit_work",
    "check_integrity",
    "check_course_time",
    "check_content_update",
    "prepare_content_update",
    "apply_content_update",
    "cancel_content_update",
    "rollback_content_update",
    "get_display_settings",
    "set_display_settings",
    "get_storage_info",
    "open_data_folder",
    "backup_progress",
    "get_diagnostics",
    "save_diagnostics",
    "get_app_update_status",
    "set_app_update_auto_check",
    "check_app_update",
    "install_app_update",
    "list_drafts",
    "create_draft",
    "open_draft",
    "hide_draft",
    "show_draft_folder",
    "check_draft",
    "get_draft_schedule",
    "set_draft_schedule",
    "draft_solutions",
    "judge_solutions",
    "preview_draft",
    "plan_submission",
    "submit_draft",
    "draft_approval",
    "list_reviews",
    "review_course",
    "preview_submitted",
    "get_ai_setup",
    "connect_ai",
    "disconnect_ai",
    "list_ai_models",
    "set_ai_model",
    "get_brief",
    "save_brief",
    "list_pictures_to_draw",
    "save_picture_drawing",
    "get_outline",
    "get_ai_usage",
    "start_ai",
    "list_ai_programs",
    "open_ai_program",
    "get_draft_lesson",
    "get_ai_writer",
    "set_ai_writer",
    "get_ai_progress",
    "stop_ai",
];

#[cfg(test)]
mod tests {
    #[test]
    fn command_lists_match_build_manifest() {
        let build_rs = include_str!("../../build.rs");
        for cmd in super::REGISTERED_COMMANDS {
            assert!(
                build_rs.contains(&format!("\"{cmd}\"")),
                "command `{cmd}` is missing from APP_COMMANDS in build.rs"
            );
        }
        let capabilities = include_str!("../../capabilities/default.json");
        for cmd in super::REGISTERED_COMMANDS {
            let permission = format!("allow-{}", cmd.replace('_', "-"));
            assert!(
                capabilities.contains(&permission),
                "permission `{permission}` is missing from capabilities/default.json"
            );
        }
    }
}
