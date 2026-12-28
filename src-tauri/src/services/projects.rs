//! The course's guided project (ADR-0022). Its steps are `project-step` activities in the
//! modules that teach their ideas, so they unlock and score like other code activities. The
//! project itself is one folder of files that grows from step to step: each step adds the files
//! it declares, and the learner's saved version of a file always wins.

use std::collections::BTreeMap;

use serde::Serialize;
use serde_json::{Value, json};
use ts_rs::TS;

use kgpractica_content::model::{Activity, CourseKind, CourseModel, Project};
use kgpractica_domain::params::Params;
use kgpractica_store::Store;

use crate::clock;
use crate::error::{AppError, AppResult, ErrorCode};
use crate::services::activities::MAX_DRAFT_CHARS;
use crate::services::progression;

/// One step, where it lives.
pub struct StepRef<'a> {
    pub module_id: &'a str,
    pub module_title: &'a str,
    pub activity: &'a Activity,
    pub step: u64,
}

/// Every project step in step order.
pub fn steps(model: &CourseModel) -> Vec<StepRef<'_>> {
    let mut list: Vec<StepRef<'_>> = model
        .modules
        .iter()
        .flat_map(|m| {
            m.activities
                .iter()
                .filter(|a| a.kind == "project-step")
                .map(move |a| StepRef {
                    module_id: &m.descriptor.id,
                    module_title: &m.descriptor.title,
                    activity: a,
                    step: a.data["step"].as_u64().unwrap_or(0),
                })
        })
        .collect();
    list.sort_by_key(|s| s.step);
    list
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct ProjectFile {
    pub path: String,
    pub content: String,
    /// The learner has saved their own version; `false` is the course's starter code.
    pub edited: bool,
}

/// A safe relative path inside the project folder. The schema already checks this; it is
/// checked again because paths become file names in the sandbox and in `submissions/`.
pub fn safe_path(path: &str) -> bool {
    !path.is_empty()
        && path.len() <= 200
        && path.split('/').count() <= 5
        && !path.contains("..")
        && path.split('/').all(|part| {
            !part.is_empty()
                && !part.starts_with('.')
                && part
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.'))
        })
}

/// The project folder as the learner sees it at step `upto`: every file declared by steps
/// 1..=upto (a later declaration replaces an earlier one), with the learner's saved files on top.
pub fn workspace(store: &Store, model: &CourseModel, upto: u64) -> AppResult<Vec<ProjectFile>> {
    let Some(project) = &model.course.project else {
        return Ok(Vec::new());
    };
    let mut files: BTreeMap<String, (String, bool)> = BTreeMap::new();
    for s in steps(model).iter().filter(|s| s.step <= upto) {
        if let Some(declared) = s.activity.data["files"].as_object() {
            for (path, content) in declared {
                if safe_path(path) {
                    files.insert(
                        path.clone(),
                        (content.as_str().unwrap_or_default().to_owned(), false),
                    );
                }
            }
        }
    }
    for (path, content) in store.project_files(&model.manifest.content_id, &project.id)? {
        if safe_path(&path) {
            files.insert(path, (content, true));
        }
    }
    // The entry file first, then the rest by path.
    let mut list: Vec<ProjectFile> = files
        .into_iter()
        .map(|(path, (content, edited))| ProjectFile {
            path,
            content,
            edited,
        })
        .collect();
    list.sort_by_key(|f| (f.path != project.entry, f.path.clone()));
    Ok(list)
}

/// Adds the project folder, entry and language to a project step's learner view.
pub fn fill_step_view(
    store: &Store,
    model: &CourseModel,
    activity: &Activity,
    data: &mut Value,
) -> AppResult<()> {
    let (Some(project), true) = (&model.course.project, activity.kind == "project-step") else {
        return Ok(());
    };
    let step = activity.data["step"].as_u64().unwrap_or(0);
    let files = workspace(store, model, step)?;
    if let Value::Object(map) = data {
        map.insert("entry".into(), json!(project.entry));
        map.insert("language".into(), json!(project.language));
        map.insert("project_files".into(), json!(files));
        if let Some(app) = &project.web_app {
            map.insert("web_app".into(), json!(app));
        }
    }
    Ok(())
}

fn invalid(message: impl Into<String>) -> AppError {
    AppError::new(ErrorCode::InvalidArgument, message)
}

/// Saves one project file. Only files some step declares can be saved.
pub fn save_file(store: &Store, model: &CourseModel, path: &str, content: &str) -> AppResult<()> {
    let project = model
        .course
        .project
        .as_ref()
        .ok_or_else(|| invalid("this course has no project"))?;
    let declared = steps(model)
        .iter()
        .any(|s| s.activity.data["files"].get(path).is_some());
    if !safe_path(path) || !declared {
        return Err(invalid("that file is not part of the project"));
    }
    if content.chars().count() > MAX_DRAFT_CHARS {
        return Err(invalid(format!(
            "the file is longer than {MAX_DRAFT_CHARS} characters"
        )));
    }
    store.save_project_file(
        &model.manifest.content_id,
        &project.id,
        path,
        content,
        &clock::now_rfc3339(),
    )?;
    Ok(())
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct ProjectStepView {
    pub step: u32,
    pub module_id: String,
    pub module_title: String,
    pub activity_id: String,
    pub title: String,
    pub prompt: String,
    /// The module is unlocked, so the step can be opened.
    pub unlocked: bool,
    pub passed: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct ProjectView {
    pub id: String,
    pub title: String,
    pub summary: String,
    pub result: Option<String>,
    /// The whole course is this project (`kind: "project"`).
    pub is_course: bool,
    pub language: String,
    pub entry: String,
    pub steps: Vec<ProjectStepView>,
    pub steps_passed: u32,
    /// The project folder at the learner's current step (the first not yet passed).
    pub files: Vec<ProjectFile>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct ProjectSummary {
    pub id: String,
    pub title: String,
    pub steps_passed: u32,
    pub steps_total: u32,
    pub finished: bool,
}

/// The project and the learner's progress through it, or `None` if the course has none.
pub fn project(store: &Store, model: &CourseModel) -> AppResult<Option<ProjectView>> {
    let Some(project) = &model.course.project else {
        return Ok(None);
    };
    let content_id = &model.manifest.content_id;
    let modules = progression::modules(store, model)?;
    let mut views = Vec::new();
    for s in steps(model) {
        let progress = store.activity_progress(
            content_id,
            s.module_id,
            &[s.activity.id.as_str()],
            &Params::default(),
        )?;
        views.push(ProjectStepView {
            step: s.step as u32,
            module_id: s.module_id.to_owned(),
            module_title: s.module_title.to_owned(),
            activity_id: s.activity.id.clone(),
            title: s.activity.data["title"]
                .as_str()
                .unwrap_or(s.module_title)
                .to_owned(),
            prompt: s.activity.data["prompt"]
                .as_str()
                .unwrap_or_default()
                .to_owned(),
            unlocked: modules
                .iter()
                .find(|m| m.module_id == s.module_id)
                .is_some_and(|m| m.unlocked),
            passed: progress.first().is_some_and(|p| p.passed),
        });
    }
    let current = views
        .iter()
        .find(|v| !v.passed)
        .or(views.last())
        .map_or(0, |v| {
            // A step the schedule has not opened yet does not show its files (ADR-0060).
            let closed = modules
                .iter()
                .any(|m| m.module_id == v.module_id && m.opens_at.is_some());
            u64::from(v.step) - u64::from(closed)
        });
    let files = workspace(store, model, current)?;
    Ok(Some(view(project, model, views, files)))
}

fn view(
    project: &Project,
    model: &CourseModel,
    steps: Vec<ProjectStepView>,
    files: Vec<ProjectFile>,
) -> ProjectView {
    ProjectView {
        id: project.id.clone(),
        title: project.title.clone(),
        summary: project.summary.clone(),
        result: project.result.clone(),
        is_course: model.course.kind == CourseKind::Project,
        language: project.language.clone(),
        entry: project.entry.clone(),
        steps_passed: steps.iter().filter(|v| v.passed).count() as u32,
        steps,
        files,
    }
}

pub fn summary(view: &ProjectView) -> ProjectSummary {
    let total = view.steps.len() as u32;
    ProjectSummary {
        id: view.id.clone(),
        title: view.title.clone(),
        steps_passed: view.steps_passed,
        steps_total: total,
        finished: total > 0 && view.steps_passed == total,
    }
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use kgpractica_content::loader::{app_version, load_course};

    use super::*;
    use crate::services::activities;

    const T0: &str = "2026-01-01T00:00:00Z";

    fn fixture() -> CourseModel {
        let root =
            Path::new(env!("CARGO_MANIFEST_DIR")).join("../test-fixtures/courses/valid-full");
        load_course(&root, &app_version())
            .model
            .expect("fixture is valid")
    }

    fn step_files(store: &Store, model: &CourseModel, id: &str) -> Vec<(String, String)> {
        let view = activities::module_activities(store, model, "m2-data").unwrap();
        let a = view.activities.iter().find(|a| a.id == id).unwrap();
        assert_eq!(a.data["entry"], "main.py");
        assert_eq!(a.data["language"], "python");
        a.data["project_files"]
            .as_array()
            .unwrap()
            .iter()
            .map(|f| {
                (
                    f["path"].as_str().unwrap().to_owned(),
                    f["content"].as_str().unwrap().to_owned(),
                )
            })
            .collect()
    }

    fn pass(store: &mut Store, model: &CourseModel, id: &str, stdout: &str) {
        activities::submit(
            store,
            model,
            activities::Submission {
                module_id: "m2-data".into(),
                activity_id: id.into(),
                response: json!({"kind": "test_run", "results": [
                    {"id": "t1", "stdout": stdout, "stderr": "", "exit_code": 0,
                     "timed_out": false, "check_passed": null}
                ]}),
                hints_used: 0,
                started_at: T0.into(),
                runtime_meta: None,
            },
        )
        .unwrap();
    }

    fn owned(pairs: &[(&str, &str)]) -> Vec<(String, String)> {
        pairs
            .iter()
            .map(|(a, b)| ((*a).to_owned(), (*b).to_owned()))
            .collect()
    }

    #[test]
    fn the_project_folder_grows_step_by_step_and_keeps_the_learners_files() {
        let model = fixture();
        let store = Store::open_in_memory(T0).unwrap();
        // Step 1 adds main.py and marks.txt; step 2 adds report.py. The entry file comes first.
        assert_eq!(
            step_files(&store, &model, "gb-1"),
            owned(&[("main.py", "# Grade Book\n"), ("marks.txt", "90\n80\n")])
        );
        save_file(&store, &model, "main.py", "print(open('marks.txt').read())").unwrap();
        assert_eq!(
            step_files(&store, &model, "gb-2"),
            owned(&[
                ("main.py", "print(open('marks.txt').read())"),
                ("marks.txt", "90\n80\n"),
                ("report.py", "def total(marks):\n    return 0\n"),
            ]),
            "step 2 continues from the learner's main.py and adds report.py"
        );
        // The learner's own file is marked as theirs; the others are the course's starter code.
        let edited: Vec<(String, bool)> = workspace(&store, &model, 2)
            .unwrap()
            .into_iter()
            .map(|f| (f.path, f.edited))
            .collect();
        assert_eq!(
            edited,
            [
                ("main.py".to_owned(), true),
                ("marks.txt".to_owned(), false),
                ("report.py".to_owned(), false)
            ]
        );
        // Only files of the project, inside its folder, can be saved.
        for bad in ["other.py", "../main.py", "/main.py", "a\\b.py"] {
            assert!(save_file(&store, &model, bad, "x").is_err(), "{bad}");
        }
    }

    #[test]
    fn the_project_must_be_finished_to_complete_the_course() {
        let model = fixture();
        let mut store = Store::open_in_memory(T0).unwrap();
        let view = project(&store, &model).unwrap().unwrap();
        assert_eq!(view.title, "Grade Book");
        assert!(!view.is_course);
        assert_eq!(
            view.steps
                .iter()
                .map(|s| (s.step, s.activity_id.as_str()))
                .collect::<Vec<_>>(),
            [(1, "gb-1"), (2, "gb-2")]
        );
        assert!(view.steps.iter().all(|s| !s.unlocked && !s.passed));
        // Before any step is passed, the folder is step 1's.
        assert_eq!(view.files.len(), 2);

        pass(&mut store, &model, "gb-1", "90");
        let view = project(&store, &model).unwrap().unwrap();
        assert_eq!(view.steps_passed, 1);
        assert_eq!(view.files.len(), 3, "now at step 2");
        let s = summary(&view);
        assert_eq!((s.steps_passed, s.steps_total, s.finished), (1, 2, false));

        pass(&mut store, &model, "gb-2", "170");
        let o = progression::course_outcome(&store, &model).unwrap();
        assert!(o.project.unwrap().finished);
        // Modules are not complete yet, so neither is the course.
        assert!(!o.course_complete);
    }

    #[test]
    fn paths_stay_inside_the_project() {
        for ok in [
            "app.py",
            "templates/index.html",
            "static/css/site.css",
            "a_b-c.txt",
        ] {
            assert!(safe_path(ok), "{ok}");
        }
        for bad in [
            "",
            "../x",
            "a/../b",
            "/x",
            ".env",
            "a/.git/x",
            "a\\b",
            "a//b",
            "a/b/c/d/e/f",
        ] {
            assert!(!safe_path(bad), "{bad}");
        }
    }
}
