//! Trying a draft's model solutions (ADR-0051). This side only reads files and gives the verdict,
//! with the scoring that students get. The code runs in the webview's sandboxed workers.

use std::collections::BTreeMap;
use std::fs;
use std::path::Path;

use kgpractica_content::limits::MAX_JSON_BYTES;
use kgpractica_content::loader::{app_version, load_course};
use kgpractica_content::model::{Activity, CourseModel, Module};
use kgpractica_content::path_safe;
use kgpractica_domain::scoring::{self, Response};
use kgpractica_store::authored_courses::CourseDraft;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use ts_rs::TS;

use super::{authoring, lessons};
use crate::error::{AppError, AppResult, ErrorCode};

type Files = BTreeMap<String, String>;

/// One task whose expected answer can be tried by running code.
#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
pub struct SolutionTask {
    pub module_id: String,
    pub activity_id: String,
    pub language: String,
    /// The validated activity.
    #[ts(type = "unknown")]
    pub data: Value,
    /// The file that runs, in `solution` and `starter`.
    pub entry: String,
    /// `None` when the course's folder has no solution for this task.
    pub solution: Option<BTreeMap<String, String>>,
    /// What the student begins with, when that is known.
    pub starter: Option<BTreeMap<String, String>>,
    pub dataset: Option<String>,
    /// An extra exercise (ADR-0058): students get it only when its answer is proven.
    pub practice: bool,
}

/// What a solution printed or returned.
#[derive(Debug, Clone, Deserialize, TS)]
#[ts(export)]
pub struct SolutionAnswer {
    pub module_id: String,
    pub activity_id: String,
    pub response: Response,
}

fn model(draft: &CourseDraft) -> AppResult<CourseModel> {
    load_course(&authoring::root(draft)?, &app_version())
        .model
        .ok_or_else(|| {
            AppError::new(
                ErrorCode::ContentInvalid,
                "The course has errors. Fix them before its solutions are tried.",
            )
        })
}

/// A small text file inside `folder`; links that lead outside it are refused.
fn read(folder: &Path, rel: &str) -> Option<String> {
    let path = path_safe::resolve(folder, rel).ok()?;
    let meta = fs::metadata(&path).ok()?;
    if !meta.is_file() || meta.len() > MAX_JSON_BYTES {
        return None;
    }
    fs::read_to_string(path).ok()
}

fn read_dir(folder: &Path, dir: &str) -> Option<Files> {
    let root = path_safe::resolve(folder, dir).ok()?;
    let files: Files = authoring::course_files(&root)
        .ok()?
        .iter()
        .filter_map(|rel| {
            let rel = rel.to_string_lossy().replace('\\', "/");
            let text = read(folder, &format!("{dir}/{rel}"))?;
            Some((rel, text))
        })
        .collect();
    (!files.is_empty()).then_some(files)
}

fn text<'a>(a: &'a Activity, key: &str) -> Option<&'a str> {
    a.data[key].as_str()
}

fn task(
    folder: &Path,
    model: &CourseModel,
    m: &Module,
    a: &Activity,
    project: &mut Option<Files>,
) -> AppResult<Option<SolutionTask>> {
    let base = format!("authoring/solutions/{}/{}", m.descriptor.id, a.id);
    let mut language = text(a, "language").unwrap_or("sql").to_owned();
    let mut entry = match language.as_str() {
        "python" => "main.py",
        "c" => "main.c",
        "sql" => "main.sql",
        _ => return Ok(None),
    }
    .to_owned();
    let one = |code: &str| Files::from([(entry.clone(), code.to_owned())]);
    let (solution, starter) = match a.kind.as_str() {
        "code-editor" | "debugging" | "sql-query" => {
            let ext = entry.rsplit('.').next().unwrap_or_default();
            (
                read(folder, &format!("{base}.{ext}")).map(|t| one(&t)),
                text(a, "starter_code").map(one),
            )
        }
        // Their answer is part of the task itself.
        "predict-output" => (text(a, "code").map(one), None),
        "tdd" => (text(a, "reference_solution").map(one), None),
        "project-step" => {
            let Some(p) = &model.course.project else {
                return Ok(None);
            };
            language.clone_from(&p.language);
            entry.clone_from(&p.entry);
            let solution = read_dir(folder, &base);
            // The student goes on from the step before, with this step's new files added.
            let before = project.take();
            let starter = if a.data["step"] == 1 {
                Some(Files::new())
            } else {
                before
            }
            .map(|mut files| {
                for (path, content) in a.data["files"].as_object().into_iter().flatten() {
                    if let Some(content) = content.as_str() {
                        files.insert(path.clone(), content.to_owned());
                    }
                }
                files
            });
            project.clone_from(&solution);
            (solution, starter)
        }
        _ => return Ok(None),
    };
    let dataset = text(a, "dataset")
        .map(|name| lessons::dataset(model, &m.descriptor.id, name))
        .transpose()?;
    Ok(Some(SolutionTask {
        module_id: m.descriptor.id.clone(),
        activity_id: a.id.clone(),
        language,
        data: a.data.clone(),
        entry,
        solution,
        starter,
        dataset,
        practice: m.practice.iter().any(|p| p.activity.id == a.id),
    }))
}

/// Every task of the course that has an answer to try, in course order.
pub fn tasks(draft: &CourseDraft) -> AppResult<Vec<SolutionTask>> {
    // Links are only refused reliably below a canonical folder.
    let folder = fs::canonicalize(authoring::require_folder(draft)?).map_err(|_| {
        AppError::new(
            ErrorCode::NotFound,
            "The course’s folder could not be read.",
        )
    })?;
    let model = model(draft)?;
    let mut project = None;
    let mut out = Vec::new();
    for m in &model.modules {
        for a in m
            .activities
            .iter()
            .chain(m.practice.iter().map(|p| &p.activity))
        {
            out.extend(task(&folder, &model, m, a, &mut project)?);
        }
    }
    Ok(out)
}

/// Whether each answer would get a student full marks.
pub fn judge(draft: &CourseDraft, answers: &[SolutionAnswer]) -> AppResult<Vec<bool>> {
    let model = model(draft)?;
    Ok(answers
        .iter()
        .map(|answer| {
            model
                .modules
                .iter()
                .find(|m| m.descriptor.id == answer.module_id)
                .and_then(|m| super::activities::find_activity(m, &answer.activity_id).ok())
                .and_then(|a| scoring::score(&a.data, &answer.response).ok())
                .and_then(|s| s.score)
                .is_some_and(|s| s.score == s.max)
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn draft() -> (tempfile::TempDir, CourseDraft) {
        let dir = tempfile::tempdir().unwrap();
        let fixture =
            Path::new(env!("CARGO_MANIFEST_DIR")).join("../test-fixtures/courses/valid-full");
        authoring::copy_course(&fixture, &dir.path().join("course")).unwrap();
        let draft = CourseDraft {
            id: "d1".into(),
            folder: dir.path().to_str().unwrap().into(),
            title: "Test".into(),
            created_at: "2026-12-25T00:00:00Z".into(),
            submission: None,
        };
        (dir, draft)
    }

    fn put(dir: &tempfile::TempDir, rel: &str, text: &str) {
        let path = dir.path().join("authoring/solutions").join(rel);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
    }

    #[test]
    fn each_task_comes_with_its_solution_and_starter() {
        let (dir, draft) = draft();
        put(&dir, "m1-basics/code-py.py", "print(6)");
        put(&dir, "m2-data/gb-1/main.py", "print(input())");
        put(&dir, "m2-data/gb-1/notes/a.txt", "a");
        let tasks = tasks(&draft).unwrap();
        let get = |id: &str| tasks.iter().find(|t| t.activity_id == id).unwrap();
        assert_eq!(
            get("code-py").solution.as_ref().unwrap()["main.py"],
            "print(6)"
        );
        assert!(get("code-py").starter.is_some());
        assert_eq!(get("dbg-1").solution, None);
        // These carry their answer themselves.
        assert!(get("po-1").solution.is_some() && get("tdd-1").solution.is_some());
        assert!(
            get("sql-1")
                .dataset
                .as_ref()
                .unwrap()
                .contains("CREATE TABLE")
        );
        // A project step starts from the solution of the step before it.
        assert!(
            get("gb-1")
                .starter
                .as_ref()
                .unwrap()
                .contains_key("main.py")
        );
        let second = get("gb-2").starter.as_ref().unwrap();
        assert_eq!(second["main.py"], "print(input())");
        assert_eq!(second["notes/a.txt"], "a");
        assert!(!tasks.iter().any(|t| t.activity_id.starts_with("mc")));
    }

    #[test]
    fn answers_are_marked_like_a_students() {
        let (_dir, draft) = draft();
        let answer = |id: &str, module: &str, response: Value| SolutionAnswer {
            module_id: module.into(),
            activity_id: id.into(),
            response: serde_json::from_value(response).unwrap(),
        };
        let predicted = |output: &str| json!({"kind": "predicted_output", "output": output});
        let rows = json!({"kind": "query_result", "columns": ["name"], "rows": [["Book"]]});
        let verdicts = judge(
            &draft,
            &[
                answer("po-1", "m1-basics", predicted("2\n")),
                answer("po-1", "m1-basics", predicted("3")),
                answer("sql-1", "m2-data", rows),
                answer(
                    "po-1",
                    "m1-basics",
                    json!({"kind": "test_run", "results": []}),
                ),
                answer("gone", "m1-basics", predicted("2")),
            ],
        )
        .unwrap();
        assert_eq!(verdicts, [true, false, true, false, false]);
    }
}
