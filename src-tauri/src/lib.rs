//! KGPractica native services. The webview reaches these only through the typed
//! commands in [`commands`]; there is no HTTP server (AGENTS.md product invariant 2).

pub mod clock;
pub mod commands;
pub mod error;
pub mod fsutil;
pub mod logging;
pub mod protocol;
pub mod services;
pub mod state;

use std::sync::Arc;

use tauri::Manager;

/// Starts the app as a course preview (ADR-0043): `--course-preview=<id>`.
pub const PREVIEW_ARG: &str = "--course-preview=";

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Release builds must never accept file:// remotes (plan Phase 3).
    #[cfg(all(feature = "test-remotes", not(debug_assertions)))]
    compile_error!("the `test-remotes` feature must not be enabled in release builds");

    let preview = std::env::args().find_map(|a| a.strip_prefix(PREVIEW_ARG).map(str::to_owned));
    let mut context = tauri::generate_context!();
    if preview.is_some() {
        // A private window: its web storage is its own and is never written to disk.
        for window in &mut context.config_mut().app.windows {
            window.title = "KGPractica: course preview".to_owned();
            window.maximized = false;
            window.incognito = true;
        }
    }

    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        // Folder choosers opened from Rust only; the webview has no dialog permission.
        .plugin(tauri_plugin_dialog::init())
        // Driven only from Rust (commands::app_update); the webview has no updater permission.
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(commands::app_update::PendingAppUpdate::default())
        .manage(commands::authoring::PreviewWindow::default())
        .manage(commands::progress::CheckpointWindow::default())
        .register_asynchronous_uri_scheme_protocol(protocol::SCHEME, protocol::handle)
        .setup(move |app| {
            let data_dir = app.path().app_data_dir()?;
            let home = app.path().home_dir().ok();
            let mut redactions = vec![(data_dir.clone(), "<app-data>".to_owned())];
            if let Some(home) = &home {
                redactions.push((home.clone(), "~".to_owned()));
            }
            logging::init(logging::Logger::new(
                app.path().app_log_dir().ok().as_deref(),
                redactions,
            ));
            logging::info("app", &format!("started {}", env!("CARGO_PKG_VERSION")));
            let services = match &preview {
                Some(id) => state::Services::open_preview(&data_dir, id, home.as_deref())?,
                None => state::Services::initialize(&data_dir, home.as_deref())?,
            };
            services
                .writer
                .on_signal(commands::course_ai::taskbar(app.handle().clone()));
            app.manage::<state::AppState>(Arc::new(services));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::app::get_app_info,
            commands::setup::check_git,
            commands::setup::preview_course_source,
            commands::setup::check_course_source,
            commands::setup::get_course_verification,
            commands::setup::install_course,
            commands::setup::list_courses,
            commands::setup::select_course,
            commands::lessons::get_course_outline,
            commands::lessons::get_lesson,
            commands::lessons::get_lesson_reading,
            commands::lessons::save_lesson_reading,
            commands::lessons::get_visualization_data,
            commands::lessons::get_text_asset,
            commands::lessons::open_external_url,
            commands::lessons::open_video_embed,
            commands::activities::get_module_activities,
            commands::activities::get_practice_activity,
            commands::course_ai::drop_practice,
            commands::activities::submit_attempt,
            commands::activities::record_self_review,
            commands::activities::save_draft,
            commands::activities::get_dataset,
            commands::activities::get_tdd_harness,
            commands::runtimes::get_runtime_packs,
            commands::runtimes::check_runtime_pack,
            commands::runtimes::install_runtime_pack,
            commands::progress::get_course_progress,
            commands::progress::get_course_outcome,
            commands::progress::get_project,
            commands::progress::get_course_path,
            commands::learning::learning_view,
            commands::teaching::teaching_reports,
            commands::discovery::sync_teaching,
            commands::discovery::teaching_recipient,
            commands::gradebook::course_gradebook,
            commands::gradebook::student_detail,
            commands::gradebook::save_gradebook,
            commands::sharing::teaching_key_status,
            commands::sharing::publish_teaching_key,
            commands::sharing::find_trainer,
            commands::sharing::course_sharing,
            commands::sharing::share_course,
            commands::sharing::unshare_course,
            commands::progress::get_level_card,
            commands::progress::get_placement,
            commands::progress::submit_placement,
            commands::activities::save_project_file,
            commands::packages::get_course_packages,
            commands::packages::install_course_packages,
            commands::progress::get_assessment,
            commands::progress::record_focus,
            commands::progress::set_checkpoint_lock,
            commands::progress::checkpoint_focus_owner,
            commands::setup::archive_course,
            commands::progress::start_assessment,
            commands::progress::save_assessment_answer,
            commands::progress::review_assessment_answer,
            commands::progress::finish_assessment,
            commands::progress::get_accommodation,
            commands::progress::set_accommodation,
            commands::github::github_status,
            commands::github::github_sign_in_start,
            commands::github::github_sign_in_poll,
            commands::github::github_disconnect,
            commands::profile::get_student_profile,
            commands::profile::set_student_profile,
            commands::profile::set_teacher_profile,
            commands::github::get_fork,
            commands::github::link_fork,
            commands::submissions::submission_status,
            commands::submissions::submission_preview,
            commands::submissions::submit_work,
            commands::submissions::check_integrity,
            commands::submissions::check_course_time,
            commands::updates::check_content_update,
            commands::updates::prepare_content_update,
            commands::updates::apply_content_update,
            commands::updates::cancel_content_update,
            commands::updates::rollback_content_update,
            commands::settings::get_display_settings,
            commands::settings::set_display_settings,
            commands::settings::get_storage_info,
            commands::settings::open_data_folder,
            commands::settings::backup_progress,
            commands::settings::get_diagnostics,
            commands::settings::save_diagnostics,
            commands::app_update::get_app_update_status,
            commands::app_update::set_app_update_auto_check,
            commands::app_update::check_app_update,
            commands::app_update::install_app_update,
            commands::authoring::list_drafts,
            commands::authoring::create_draft,
            commands::authoring::open_draft,
            commands::authoring::hide_draft,
            commands::authoring::show_draft_folder,
            commands::authoring::check_draft,
            commands::authoring::get_draft_schedule,
            commands::authoring::set_draft_schedule,
            commands::authoring::draft_solutions,
            commands::authoring::judge_solutions,
            commands::authoring::preview_draft,
            commands::course_submit::plan_submission,
            commands::course_submit::submit_draft,
            commands::course_submit::draft_approval,
            commands::course_review::list_reviews,
            commands::course_review::review_course,
            commands::course_review::preview_submitted,
            commands::course_ai::get_ai_setup,
            commands::course_ai::connect_ai,
            commands::course_ai::disconnect_ai,
            commands::course_ai::list_ai_models,
            commands::course_ai::set_ai_model,
            commands::course_ai::get_brief,
            commands::course_ai::save_brief,
            commands::course_ai::list_pictures_to_draw,
            commands::course_ai::save_picture_drawing,
            commands::course_ai::get_outline,
            commands::course_ai::get_ai_usage,
            commands::course_ai::start_ai,
            commands::course_ai::list_ai_programs,
            commands::course_ai::open_ai_program,
            commands::course_ai::get_draft_lesson,
            commands::course_ai::get_ai_writer,
            commands::course_ai::set_ai_writer,
            commands::course_ai::get_ai_progress,
            commands::course_ai::stop_ai,
        ])
        .build(context)
        .expect("error while running KGPractica")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                app.state::<commands::authoring::PreviewWindow>().close();
            }
        });
}

#[cfg(test)]
mod security_config_tests {
    /// `freezePrototype` freezes `Object.prototype` in the webview. Mermaid (via d3) and other
    /// renderers assign properties such as `valueOf` on their own objects, which then throws, so
    /// every diagram failed in the real window while jsdom tests passed. Untrusted content never
    /// runs as JavaScript (CSP, sanitized Markdown, sandboxed workers), so the freeze is not
    /// needed; keep it off.
    #[test]
    fn prototype_is_not_frozen_because_renderers_need_it() {
        let conf: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).expect("tauri.conf.json");
        assert_eq!(
            conf["app"]["security"]["freezePrototype"],
            serde_json::json!(false)
        );
    }
}
