//! `kgpractica-validate <course-folder> [--json | --quality]`
//!
//! Runs the same validation the app runs before showing a course to learners. Intended for
//! course-repository CI. `--quality` adds the quality report (ADR-0041).
//! Exit codes: 0 valid (warnings and advice allowed), 1 invalid or something must be fixed,
//! 2 usage error.

use std::path::PathBuf;
use std::process::ExitCode;

use kgpractica_content::loader::{app_version, load_course};
use kgpractica_content::model::CourseModel;
use kgpractica_content::quality::{self, QualityLevel};

fn main() -> ExitCode {
    let mut json = false;
    let mut quality = false;
    let mut root: Option<PathBuf> = None;
    for arg in std::env::args().skip(1) {
        match arg.as_str() {
            "--json" => json = true,
            "--quality" => quality = true,
            "-h" | "--help" => {
                println!("usage: kgpractica-validate <course-folder> [--json | --quality]");
                return ExitCode::SUCCESS;
            }
            other if root.is_none() && !other.starts_with('-') => root = Some(PathBuf::from(other)),
            other => {
                eprintln!(
                    "unexpected argument: {other}\nusage: kgpractica-validate <course-folder> [--json | --quality]"
                );
                return ExitCode::from(2);
            }
        }
    }
    let Some(root) = root else {
        eprintln!("usage: kgpractica-validate <course-folder> [--json | --quality]");
        return ExitCode::from(2);
    };

    let outcome = load_course(&root, &app_version());
    let diags = &outcome.diagnostics;
    if json {
        match serde_json::to_string_pretty(diags) {
            Ok(text) => println!("{text}"),
            Err(e) => {
                eprintln!("could not serialize diagnostics: {e}");
                return ExitCode::from(2);
            }
        }
    } else {
        for d in &diags.diagnostics {
            println!("{d}");
        }
        println!(
            "{}: {} error(s), {} warning(s)",
            if diags.has_errors() {
                "INVALID"
            } else {
                "VALID"
            },
            diags.error_count(),
            diags.warning_count()
        );
    }
    if diags.has_errors() {
        return ExitCode::from(1);
    }
    match &outcome.model {
        Some(model) if quality && !json && !print_quality(model) => ExitCode::from(1),
        _ => ExitCode::SUCCESS,
    }
}

/// Prints the quality report. Returns whether nothing has to be fixed.
fn print_quality(model: &CourseModel) -> bool {
    let report = quality::check(model);
    println!();
    for m in &report.modules {
        println!(
            "{}: {} levels ({} hands-on), {} visuals, {} lesson sections (longest {} words), {} checkpoint questions ({} repeated)",
            m.module_id,
            m.levels,
            m.hands_on_levels,
            m.visuals,
            m.sections,
            m.longest_section_words,
            m.checkpoint_questions,
            m.reused_questions
        );
    }
    println!();
    for f in &report.findings {
        println!(
            "{} {}: {}",
            match f.level {
                QualityLevel::MustFix => "MUST FIX",
                QualityLevel::Advice => "advice  ",
            },
            f.module_id.as_deref().unwrap_or("course"),
            f.message
        );
    }
    let must_fix = report.must_fix();
    println!(
        "QUALITY: {must_fix} to fix, {} advice",
        report.findings.len() - must_fix
    );
    must_fix == 0
}
