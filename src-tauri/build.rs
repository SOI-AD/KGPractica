// Every app command is listed here so that it is gated by a capability permission
// (`allow-<command>`). A command missing from this list cannot be invoked by the webview.
const APP_COMMANDS: &[&str] = &[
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

/// Embeds the bundled Pyodide's version and package list (ADR-0023): packages Pyodide builds
/// for WebAssembly are downloaded from its CDN and checked against this list's hashes. Without
/// `npm install` the list is empty, and such packages are reported as unavailable.
fn embed_pyodide_lock() {
    let out = std::path::PathBuf::from(std::env::var("OUT_DIR").expect("OUT_DIR"));
    let pyodide = std::path::Path::new("../node_modules/pyodide");
    println!("cargo:rerun-if-changed=../node_modules/pyodide/package.json");
    println!("cargo:rerun-if-changed=../node_modules/pyodide/pyodide-lock.json");
    let lock = std::fs::read_to_string(pyodide.join("pyodide-lock.json"))
        .unwrap_or_else(|_| "{\"packages\": {}}".to_owned());
    let version = std::fs::read_to_string(pyodide.join("package.json"))
        .ok()
        .and_then(|text| {
            let start = text.find("\"version\"")?;
            let rest = &text[start + 9..];
            let open = rest.find('"')? + 1;
            let close = rest[open..].find('"')? + open;
            Some(rest[open..close].to_owned())
        })
        .unwrap_or_default();
    std::fs::write(out.join("pyodide-lock.json"), lock).expect("write pyodide lock");
    println!("cargo:rustc-env=KGPRACTICA_PYODIDE_VERSION={version}");
}

/// Embeds the course template (ADR-0042), so "Save as" works offline. Text files are written with
/// `\n` whatever the checkout used.
fn embed_course_template() {
    fn walk(dir: &std::path::Path, root: &std::path::Path, out: &mut Vec<(String, Vec<u8>)>) {
        for entry in std::fs::read_dir(dir).expect("read the course template") {
            let path = entry.expect("read the course template").path();
            if path.is_dir() {
                walk(&path, root, out);
            } else {
                let rel = path.strip_prefix(root).expect("inside the template");
                let rel = rel.to_str().expect("UTF-8 name").replace('\\', "/");
                let text = std::fs::read_to_string(&path).expect("template files are text");
                out.push((rel, text.replace("\r\n", "\n").into_bytes()));
            }
        }
    }
    let root = std::path::Path::new("../skills/create-kgpractica-course");
    println!("cargo:rerun-if-changed=../skills/create-kgpractica-course");
    let mut files = Vec::new();
    walk(root, root, &mut files);
    files.sort();
    let mut code = String::from("pub static TEMPLATE: &[(&str, &[u8])] = &[\n");
    for (rel, bytes) in files {
        code += &format!("    ({rel:?}, b\"{}\"),\n", bytes.escape_ascii());
    }
    code += "];\n";
    let out = std::path::PathBuf::from(std::env::var("OUT_DIR").expect("OUT_DIR"));
    std::fs::write(out.join("course_template.rs"), code).expect("write the course template");
}

fn main() {
    embed_pyodide_lock();
    embed_course_template();
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(APP_COMMANDS)),
    )
    .expect("failed to run tauri-build");
}
