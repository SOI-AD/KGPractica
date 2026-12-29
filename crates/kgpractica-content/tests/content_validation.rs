//! Content validation integration tests. Each test copies the `valid-full` fixture course,
//! breaks exactly one rule, and asserts the diagnostic code that must be reported.

use std::fs;
use std::path::{Path, PathBuf};

use kgpractica_content::diagnostics::{ContentDiagnostics, Severity};
use kgpractica_content::loader::{LoadOutcome, app_version, load_course};
use serde_json::{Value, json};

fn fixture() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../test-fixtures/courses/valid-full")
}

fn copy_dir(from: &Path, to: &Path) {
    fs::create_dir_all(to).unwrap();
    for entry in fs::read_dir(from).unwrap() {
        let entry = entry.unwrap();
        let target = to.join(entry.file_name());
        if entry.file_type().unwrap().is_dir() {
            copy_dir(&entry.path(), &target);
        } else {
            fs::copy(entry.path(), target).unwrap();
        }
    }
}

struct Course {
    _dir: tempfile::TempDir,
    root: PathBuf,
}

impl Course {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("course");
        copy_dir(&fixture(), &root);
        Self { _dir: dir, root }
    }

    fn path(&self, rel: &str) -> PathBuf {
        self.root.join(rel)
    }

    fn write(&self, rel: &str, contents: impl AsRef<[u8]>) {
        let path = self.path(rel);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, contents).unwrap();
    }

    fn read(&self, rel: &str) -> String {
        fs::read_to_string(self.path(rel)).unwrap()
    }

    fn json(&self, rel: &str) -> Value {
        serde_json::from_str(&self.read(rel)).unwrap()
    }

    fn edit_json(&self, rel: &str, edit: impl FnOnce(&mut Value)) {
        let mut value = self.json(rel);
        edit(&mut value);
        self.write(rel, serde_json::to_string_pretty(&value).unwrap());
    }

    fn edit_text(&self, rel: &str, edit: impl FnOnce(String) -> String) {
        let text = self.read(rel);
        self.write(rel, edit(text));
    }

    fn load(&self) -> LoadOutcome {
        load_course(&self.root, &app_version())
    }
}

const M1: &str = "modules/m1-basics";
const LESSON1: &str = "modules/m1-basics/lesson.md";
const ACTS1: &str = "modules/m1-basics/activities.json";

fn messages(diags: &ContentDiagnostics) -> Vec<String> {
    diags
        .diagnostics
        .iter()
        .map(|d| d.message.clone())
        .collect()
}

fn errors(diags: &ContentDiagnostics) -> Vec<String> {
    diags
        .diagnostics
        .iter()
        .filter(|d| d.severity == Severity::Error)
        .map(|d| d.code.clone())
        .collect()
}

/// Asserts the course is rejected and `code` is among the errors.
#[track_caller]
fn assert_rejected(course: &Course, code: &str) -> ContentDiagnostics {
    let outcome = course.load();
    let errs = errors(&outcome.diagnostics);
    assert!(outcome.model.is_none(), "course with error should not load");
    assert!(
        errs.iter().any(|c| c == code),
        "expected `{code}`, got:\n{}",
        outcome
            .diagnostics
            .diagnostics
            .iter()
            .map(|d| d.to_string())
            .collect::<Vec<_>>()
            .join("\n")
    );
    outcome.diagnostics
}

fn append_lesson(course: &Course, extra: &str) {
    course.edit_text(LESSON1, |t| format!("{t}\n{extra}\n"));
}

// ---- The fixture itself ------------------------------------------------------------------

#[test]
fn valid_fixture_loads_cleanly() {
    let outcome = Course::new().load();
    assert!(
        outcome.diagnostics.diagnostics.is_empty(),
        "{:#?}",
        outcome.diagnostics
    );
    let model = outcome.model.expect("valid course loads");
    assert_eq!(model.modules.len(), 2);
    assert_eq!(model.modules[0].descriptor.id, "m1-basics");
    assert_eq!(model.modules[0].activities.len(), 13);
    assert_eq!(model.modules[1].datasets, vec!["shop".to_owned()]);
}

#[test]
fn levels_resolve_in_order_with_learn_cards_and_stories() {
    let model = Course::new().load().model.expect("valid course loads");
    let m1 = &model.modules[0];
    assert_eq!(m1.levels.len(), 13);
    assert_eq!(m1.levels[0].activity, "mc-1");
    assert_eq!(
        m1.levels[0].learn_file.as_deref(),
        Some("modules/m1-basics/learn/01-names.md")
    );
    assert!(
        m1.levels[0]
            .learn_markdown
            .as_deref()
            .unwrap()
            .contains("variable")
    );
    assert_eq!(m1.levels[0].story.as_ref().unwrap().title, "Your first day");
    assert!(m1.levels[1].learn_markdown.is_none() && m1.levels[1].story.is_none());
    // No `levels`: the whole lesson, then each activity in file order.
    let m2 = &model.modules[1];
    assert_eq!(m2.levels.len(), m2.activities.len());
    assert_eq!(
        m2.levels[0].learn_markdown.as_deref(),
        Some(m2.lesson_markdown.as_str())
    );
    assert!(m2.levels[1].learn_markdown.is_none());
}

#[test]
fn levels_must_reach_every_activity_once() {
    const MOD1: &str = "modules/m1-basics/module.json";
    let c = Course::new();
    c.edit_json(MOD1, |m| m["levels"][1]["activity"] = json!("nope"));
    assert_rejected(&c, "unknown_reference");

    let c = Course::new();
    c.edit_json(MOD1, |m| m["levels"][1]["activity"] = json!("mc-1"));
    assert_rejected(&c, "duplicate_id");

    // ms-1 in no level and not in the checkpoint: unreachable.
    let c = Course::new();
    c.edit_json(MOD1, |m| {
        m["levels"].as_array_mut().unwrap().remove(1);
    });
    let d = assert_rejected(&c, "unknown_reference");
    assert!(
        messages(&d).iter().any(|e| e.contains("ms-1")),
        "{:?}",
        messages(&d)
    );

    // code-py is in the checkpoint, so it may leave the levels.
    let c = Course::new();
    c.edit_json(MOD1, |m| {
        m["levels"].as_array_mut().unwrap().remove(6);
    });
    assert!(c.load().model.is_some());

    // A required activity must be in a level.
    let c = Course::new();
    c.edit_json(MOD1, |m| {
        m["levels"].as_array_mut().unwrap().remove(0);
    });
    let d = assert_rejected(&c, "unknown_reference");
    assert!(
        messages(&d).iter().any(|e| e.contains("required activity")),
        "{:?}",
        messages(&d)
    );

    let c = Course::new();
    c.edit_json(MOD1, |m| {
        m["levels"][0]["learn"] = json!("learn/missing.md")
    });
    assert!(c.load().model.is_none());
    let c = Course::new();
    c.write("modules/m1-basics/learn/01-names.md", ":::nope\nhi\n:::\n");
    assert!(c.load().model.is_none());
    let c = Course::new();
    c.edit_json(MOD1, |m| m["levels"][0]["story"]["extra"] = json!("x"));
    assert_rejected(&c, "schema_violation");
}

#[test]
fn placement_questions_are_quick_known_and_unique() {
    let c = Course::new();
    c.edit_json("course.json", |m| {
        m["placement"]["questions"][0]["module"] = json!("m9")
    });
    assert_rejected(&c, "unknown_reference");
    let c = Course::new();
    c.edit_json("course.json", |m| {
        m["placement"]["questions"][0]["activity"] = json!("sql-1")
    });
    assert_rejected(&c, "unknown_reference");
    let c = Course::new();
    c.edit_json("course.json", |m| {
        m["placement"]["questions"][0]["activity"] = json!("code-py")
    });
    let d = assert_rejected(&c, "inconsistent_activity");
    assert!(
        messages(&d).iter().any(|e| e.contains("code-editor")),
        "{:?}",
        messages(&d)
    );
    let c = Course::new();
    c.edit_json("course.json", |m| {
        m["placement"]["questions"][1]["activity"] = json!("mc-1")
    });
    assert_rejected(&c, "duplicate_id");
}

#[test]
fn project_code_is_optional_and_checked() {
    // ADR-0021: the code names each learner's fork, so it must be short and plain.
    let c = Course::new();
    c.edit_json("manifest.json", |m| m["project_code"] = json!("pyf01"));
    let model = c.load().model.expect("a valid code loads");
    assert_eq!(model.manifest.project_code.as_deref(), Some("pyf01"));
    for bad in [
        "PYF01",
        "x",
        "has space",
        "../x",
        "a-very-long-project-code-indeed",
    ] {
        let c = Course::new();
        c.edit_json("manifest.json", |m| m["project_code"] = json!(bad));
        assert_rejected(&c, "schema_violation");
    }
}

#[test]
fn skills_must_be_known_unique_and_taught() {
    // ADR-0020: the fixture's three skills are each taught by a module.
    let model = Course::new().load().model.expect("loads");
    assert_eq!(model.course.skills.len(), 3);
    assert_eq!(model.modules[1].descriptor.skills, vec!["loops", "queries"]);

    let c = Course::new();
    c.edit_json(&format!("{M1}/module.json"), |m| {
        m["skills"] = json!(["variables", "flying"]);
    });
    let diags = assert_rejected(&c, "unknown_reference");
    assert!(
        diags
            .diagnostics
            .iter()
            .any(|d| d.message.contains("`flying`"))
    );

    let c = Course::new();
    c.edit_json("course.json", |m| {
        m["skills"]
            .as_array_mut()
            .unwrap()
            .push(json!({"id": "loops", "title": "Again"}));
    });
    assert_rejected(&c, "duplicate_id");

    // A skill no module teaches is a warning; the course still loads.
    let c = Course::new();
    c.edit_json("course.json", |m| {
        m["skills"]
            .as_array_mut()
            .unwrap()
            .push(json!({"id": "files", "title": "I can read a file"}));
    });
    let outcome = c.load();
    assert!(outcome.model.is_some());
    assert!(
        outcome
            .diagnostics
            .diagnostics
            .iter()
            .any(|d| d.code == "skill_not_taught" && d.severity == Severity::Warning)
    );

    // Skills need an outcome to belong to.
    let c = Course::new();
    c.edit_json("course.json", |m| {
        m.as_object_mut().unwrap().remove("outcome");
    });
    assert_rejected(&c, "schema_violation");
}

const ACTS2: &str = "modules/m2-data/activities.json";

fn step_mut<'a>(acts: &'a mut Value, id: &str) -> &'a mut Value {
    acts.as_array_mut()
        .unwrap()
        .iter_mut()
        .find(|a| a["id"] == id)
        .unwrap()
}

#[test]
fn project_steps_are_numbered_ordered_and_belong_to_the_project() {
    // ADR-0022: the fixture's Grade Book has steps 1 and 2 in m2.
    let model = Course::new().load().model.expect("loads");
    assert_eq!(model.course.project.as_ref().unwrap().id, "grade-book");

    // A gap in the numbering.
    let c = Course::new();
    c.edit_json(ACTS2, |a| step_mut(a, "gb-2")["step"] = json!(3));
    assert_rejected(&c, "project_steps");

    // Step 1 must add the entry file.
    let c = Course::new();
    c.edit_json(ACTS2, |a| {
        step_mut(a, "gb-1")["files"] = json!({"other.py": ""});
    });
    assert_rejected(&c, "project_steps");

    // Project files stay inside the project folder.
    for bad in [
        "../evil.py",
        "/abs.py",
        ".hidden",
        "a/../../b.py",
        "a\\b.py",
    ] {
        let c = Course::new();
        c.edit_json(ACTS2, |a| {
            step_mut(a, "gb-2")["files"] = json!({ bad: "" });
        });
        assert_rejected(&c, "schema_violation");
    }

    // A project course must have a project.
    let c = Course::new();
    c.edit_json("course.json", |m| {
        m["kind"] = json!("project");
        m.as_object_mut().unwrap().remove("project");
    });
    assert_rejected(&c, "schema_violation");

    // In a project course, a module that doesn't move the project on gets a warning.
    let c = Course::new();
    c.edit_json("course.json", |m| m["kind"] = json!("project"));
    let outcome = c.load();
    assert!(outcome.model.is_some());
    assert!(
        outcome
            .diagnostics
            .diagnostics
            .iter()
            .any(|d| d.code == "project_steps" && d.message.contains("m1-basics")),
        "m1 has no project step"
    );

    // A step for another project.
    let c = Course::new();
    c.edit_json(ACTS2, |a| step_mut(a, "gb-2")["project"] = json!("other"));
    assert_rejected(&c, "unknown_reference");

    // A project step can't be a checkpoint question.
    let c = Course::new();
    c.edit_json("modules/m2-data/assessment.json", |a| {
        a["questions"]
            .as_array_mut()
            .unwrap()
            .push(json!({"activity_id": "gb-1", "points": 1, "required": true}));
    });
    assert_rejected(&c, "inconsistent_activity");

    // Steps without a course project.
    let c = Course::new();
    c.edit_json("course.json", |m| {
        m.as_object_mut().unwrap().remove("project");
    });
    assert_rejected(&c, "unknown_reference");

    // A project without steps.
    let c = Course::new();
    c.edit_json(ACTS2, |a| {
        a.as_array_mut()
            .unwrap()
            .retain(|x| x["type"] != "project-step");
    });
    assert_rejected(&c, "project_steps");

    // Step 2 before step 1 in course order.
    let c = Course::new();
    c.edit_json(ACTS2, |a| {
        let list = a.as_array_mut().unwrap();
        let n = list.len();
        list.swap(n - 1, n - 2);
    });
    assert_rejected(&c, "project_steps");

    // `web_app` names a Python WSGI app (ADR-0024).
    let c = Course::new();
    c.edit_json("course.json", |m| m["project"]["web_app"] = json!("app"));
    assert!(c.load().model.is_some());
    c.edit_json("course.json", |m| {
        m["project"]["web_app"] = json!("not valid")
    });
    assert_rejected(&c, "schema_violation");
    let c = Course::new();
    c.edit_json("course.json", |m| {
        m["project"]["web_app"] = json!("app");
        m["project"]["language"] = json!("c");
        m["project"]["entry"] = json!("main.c");
    });
    c.edit_json(ACTS2, |a| {
        step_mut(a, "gb-1")["files"] = json!({"main.c": ""});
    });
    assert_rejected(&c, "project_steps");

    // SQL is not a project language.
    let c = Course::new();
    c.edit_json("course.json", |m| m["project"]["language"] = json!("sql"));
    assert_rejected(&c, "schema_violation");

    // `args` are for C: a step's tests follow the project's language.
    let c = Course::new();
    c.edit_json(ACTS2, |a| {
        step_mut(a, "gb-2")["tests"][0]["args"] = json!(["x"]);
    });
    assert_rejected(&c, "inconsistent_activity");
}

#[test]
fn requirements_must_be_pinned_hashed_and_declared() {
    // ADR-0023: a course with packages declares runtime:python-packages@1.
    let hash = "a".repeat(64);
    let c = Course::new();
    c.write(
        "requirements.txt",
        format!("flask==3.1.3 --hash=sha256:{hash}\n"),
    );
    assert_rejected(&c, "feature_undeclared");
    c.edit_json("manifest.json", |m| {
        m["required_features"]
            .as_array_mut()
            .unwrap()
            .push(json!("runtime:python-packages@1"));
    });
    assert!(c.load().model.is_some(), "declared and valid");

    // Unpinned or unhashed packages are refused, with the line.
    c.write("requirements.txt", "# packages\nflask\n");
    let diags = assert_rejected(&c, "requirements");
    assert!(
        diags
            .diagnostics
            .iter()
            .any(|d| d.location.as_deref() == Some("line 2")),
        "{diags:#?}"
    );
}

#[test]
fn missing_root_is_reported() {
    let outcome = load_course(Path::new("definitely/not/here"), &app_version());
    assert_eq!(errors(&outcome.diagnostics), vec!["root_unreadable"]);
}

// ---- Tree-level rules --------------------------------------------------------------------

#[test]
fn submissions_folder_is_reserved() {
    let c = Course::new();
    c.write("submissions/snapshot.json", "{}");
    assert_rejected(&c, "reserved_submissions_folder");
}

#[test]
fn git_directory_is_ignored() {
    let c = Course::new();
    c.write(".git/HEAD", "ref: refs/heads/main\n");
    assert!(c.load().model.is_some());
}

#[cfg(windows)]
#[test]
fn junctions_are_rejected() {
    let c = Course::new();
    let outside = tempfile::tempdir().unwrap();
    let out = std::process::Command::new("cmd")
        .args(["/C", "mklink", "/J"])
        .arg(c.root.join("assets").join("linked"))
        .arg(outside.path())
        .output()
        .unwrap();
    assert!(out.status.success());
    assert_rejected(&c, "symlink_not_allowed");
}

#[cfg(unix)]
#[test]
fn symlinks_are_rejected() {
    let c = Course::new();
    std::os::unix::fs::symlink("/etc/hosts", c.path("assets/hosts.png")).unwrap();
    assert_rejected(&c, "symlink_not_allowed");
}

#[cfg(target_os = "linux")]
#[test]
fn case_colliding_paths_are_rejected() {
    let c = Course::new();
    c.write("assets/images/Diagram.png", "x");
    assert_rejected(&c, "case_colliding_paths");
}

#[test]
fn oversized_lesson_is_rejected() {
    let c = Course::new();
    c.write(LESSON1, "word ".repeat(120_000));
    assert_rejected(&c, "file_too_large");
}

// ---- Manifest, schema, versions, features ------------------------------------------------

#[test]
fn invalid_json_reports_position() {
    let c = Course::new();
    c.write(
        "manifest.json",
        "{\n  \"schema_version\": \"1.0\",\n  oops\n}",
    );
    let diags = assert_rejected(&c, "invalid_json");
    assert!(
        diags.diagnostics[0]
            .location
            .as_deref()
            .unwrap()
            .starts_with("line 3")
    );
}

#[test]
fn schema_violation_points_at_field() {
    let c = Course::new();
    c.edit_json("manifest.json", |m| m["content_id"] = json!("Not A Slug"));
    let diags = assert_rejected(&c, "schema_violation");
    assert!(
        diags
            .diagnostics
            .iter()
            .any(|d| d.location.as_deref() == Some("/content_id"))
    );
}

#[test]
fn unknown_schema_version_is_rejected() {
    let c = Course::new();
    c.edit_json("manifest.json", |m| m["schema_version"] = json!("2.0"));
    assert_rejected(&c, "schema_violation");
}

#[test]
fn newer_app_required() {
    let c = Course::new();
    c.edit_json("manifest.json", |m| {
        m["minimum_app_version"] = json!("99.0.0")
    });
    assert_rejected(&c, "app_version_too_old");
}

#[test]
fn undeclared_feature_is_rejected() {
    let c = Course::new();
    c.edit_json("manifest.json", |m| {
        m["required_features"]
            .as_array_mut()
            .unwrap()
            .retain(|f| f != "activity:tdd@1");
    });
    assert_rejected(&c, "feature_undeclared");
}

#[test]
fn unknown_activity_type_is_never_skipped() {
    let c = Course::new();
    c.edit_json("manifest.json", |m| {
        m["required_features"]
            .as_array_mut()
            .unwrap()
            .push(json!("activity:hologram@1"))
    });
    c.edit_json(ACTS1, |a| {
        a.as_array_mut()
            .unwrap()
            .push(json!({"id": "holo", "type": "hologram", "version": 1}))
    });
    let diags = assert_rejected(&c, "feature_unsupported");
    assert!(
        diags
            .diagnostics
            .iter()
            .any(|d| d.message.contains("activity:hologram@1"))
    );
}

#[test]
fn unsupported_activity_version_is_rejected() {
    let c = Course::new();
    c.edit_json(ACTS1, |a| a[0]["version"] = json!(2));
    let diags = assert_rejected(&c, "feature_undeclared");
    assert!(
        diags
            .diagnostics
            .iter()
            .any(|d| d.message.contains("activity:multiple-choice@2"))
    );
}

#[test]
fn unused_feature_is_only_a_warning() {
    let c = Course::new();
    c.edit_text("modules/m2-data/lesson.md", |t| {
        t.replace(":::animation{src=\"assets/animations/sort.json\" alt=\"Bars swapping places as they are sorted\" loop=\"false\"}\n:::\n", "")
    });
    let outcome = c.load();
    assert!(outcome.model.is_some(), "{:#?}", outcome.diagnostics);
    assert_eq!(outcome.diagnostics.codes(), vec!["feature_unused"]);
}

// ---- Course and module structure ---------------------------------------------------------

#[test]
fn module_id_must_match_course_entry() {
    let c = Course::new();
    c.edit_json(&format!("{M1}/module.json"), |m| {
        m["id"] = json!("other-id")
    });
    assert_rejected(&c, "id_mismatch");
}

#[test]
fn duplicate_module_order_is_rejected() {
    let c = Course::new();
    c.edit_json("course.json", |m| m["modules"][1]["order"] = json!(1));
    assert_rejected(&c, "duplicate_order");
}

#[test]
fn module_paths_cannot_escape() {
    let c = Course::new();
    c.edit_json(&format!("{M1}/module.json"), |m| {
        m["lesson_file"] = json!("../../manifest.json")
    });
    assert_rejected(&c, "schema_violation");
    let c = Course::new();
    c.edit_json("course.json", |m| {
        m["modules"][0]["path"] = json!("modules/../modules/m1-basics")
    });
    assert_rejected(&c, "invalid_path");
}

#[test]
fn prerequisite_cycle_is_rejected() {
    let c = Course::new();
    c.edit_json(&format!("{M1}/module.json"), |m| {
        m["prerequisites"] = json!(["m2-data"])
    });
    assert_rejected(&c, "prerequisite_cycle");
}

#[test]
fn unknown_prerequisite_is_rejected() {
    let c = Course::new();
    c.edit_json(&format!("{M1}/module.json"), |m| {
        m["prerequisites"] = json!(["nope"])
    });
    assert_rejected(&c, "unknown_reference");
}

#[test]
fn required_activity_must_exist() {
    let c = Course::new();
    c.edit_json(&format!("{M1}/module.json"), |m| {
        m["completion"]["required_activities"] = json!(["missing"])
    });
    assert_rejected(&c, "unknown_reference");
}

#[test]
fn assessment_references_are_checked() {
    let c = Course::new();
    c.edit_json(&format!("{M1}/assessment.json"), |a| {
        a["questions"] = json!([
            {"activity_id": "missing", "points": 1, "required": true},
            {"activity_id": "mc-1", "points": 1, "required": true},
            {"activity_id": "mc-1", "points": 1, "required": true}
        ]);
    });
    let diags = assert_rejected(&c, "unknown_reference");
    assert!(diags.codes().contains(&"duplicate_id"));
}

// ---- Activities ---------------------------------------------------------------------------

#[test]
fn activity_schema_errors_point_at_the_item() {
    let c = Course::new();
    c.edit_json(ACTS1, |a| a[1]["options"] = json!("not a list"));
    let diags = assert_rejected(&c, "schema_violation");
    assert!(
        diags
            .diagnostics
            .iter()
            .any(|d| d.location.as_deref() == Some("/1/options")),
        "{diags:#?}"
    );
}

#[test]
fn duplicate_activity_ids_are_rejected() {
    let c = Course::new();
    c.edit_json(ACTS1, |a| a[1]["id"] = json!("mc-1"));
    assert_rejected(&c, "duplicate_id");
}

#[test]
fn correct_option_must_exist() {
    let c = Course::new();
    c.edit_json(ACTS1, |a| a[0]["correct_option"] = json!("zzz"));
    assert_rejected(&c, "unknown_reference");
}

#[test]
fn blanks_must_match_template() {
    let c = Course::new();
    c.edit_json(ACTS1, |a| a[2]["template"] = json!("x {{other}} 1"));
    assert_rejected(&c, "inconsistent_activity");
}

#[test]
fn ordering_must_be_a_permutation() {
    let c = Course::new();
    c.edit_json(ACTS1, |a| a[4]["correct_order"] = json!(["i1", "i2"]));
    assert_rejected(&c, "inconsistent_activity");
}

#[test]
fn matching_pairs_reference_items() {
    let c = Course::new();
    c.edit_json(ACTS1, |a| a[3]["pairs"][0]["right"] = json!("r9"));
    assert_rejected(&c, "unknown_reference");
}

#[test]
fn check_snippets_are_python_only() {
    let c = Course::new();
    c.edit_json(ACTS1, |a| a[7]["tests"][0]["check"] = json!("assert True"));
    assert_rejected(&c, "inconsistent_activity");
}

#[test]
fn float_compare_needs_tolerance() {
    let c = Course::new();
    c.edit_json(ACTS1, |a| {
        a[7]["tests"][1]
            .as_object_mut()
            .unwrap()
            .remove("tolerance");
    });
    assert_rejected(&c, "schema_violation");
}

#[test]
fn sql_activities_need_existing_dataset() {
    let c = Course::new();
    c.edit_json("modules/m2-data/activities.json", |a| {
        a[1]["dataset"] = json!("warehouse")
    });
    assert_rejected(&c, "unknown_reference");
}

#[test]
fn sql_expected_rows_match_columns() {
    let c = Course::new();
    c.edit_json("modules/m2-data/activities.json", |a| {
        a[1]["expected"]["rows"] = json!([["Book", 12.0]])
    });
    assert_rejected(&c, "inconsistent_activity");
}

#[test]
fn verbose_regex_flag_is_python_only() {
    let c = Course::new();
    c.edit_json(ACTS1, |a| a[11]["flavor"] = json!("javascript"));
    assert_rejected(&c, "inconsistent_activity");
}

#[test]
fn code_language_requires_its_runtime() {
    let c = Course::new();
    c.edit_json("manifest.json", |m| {
        m["required_features"]
            .as_array_mut()
            .unwrap()
            .retain(|f| f != "runtime:c@1");
    });
    assert_rejected(&c, "feature_undeclared");
}

// ---- Lesson Markdown ----------------------------------------------------------------------

#[test]
fn unknown_directive_is_rejected() {
    let c = Course::new();
    append_lesson(&c, ":::script{src=\"x.js\"}\n:::");
    assert_rejected(&c, "unknown_directive");
}

#[test]
fn leaf_directives_are_rejected() {
    let c = Course::new();
    append_lesson(&c, "::embed{src=\"x\"}");
    assert_rejected(&c, "unknown_directive");
}

#[test]
fn directive_attributes_are_strict() {
    let c = Course::new();
    append_lesson(&c, ":::callout{type=\"danger\"}\nText\n:::");
    assert_rejected(&c, "invalid_directive");
    let c = Course::new();
    append_lesson(&c, ":::callout{type=\"tip\" onclick=\"x\"}\nText\n:::");
    assert_rejected(&c, "invalid_directive");
}

#[test]
fn unclosed_directive_is_rejected() {
    let c = Course::new();
    append_lesson(&c, ":::callout{type=\"tip\"}\nNever closed");
    assert_rejected(&c, "unclosed_block");
}

#[test]
fn image_rules() {
    let cases = [
        (
            ":::image{src=\"assets/images/diagram.png\" alt=\"\"}\n:::",
            "invalid_directive",
        ),
        (
            ":::image{src=\"../outside.png\" alt=\"x\"}\n:::",
            "invalid_path",
        ),
        (
            ":::image{src=\"assets/images/missing.png\" alt=\"x\"}\n:::",
            "file_missing",
        ),
        (
            ":::image{src=\"assets/transcripts/intro.md\" alt=\"x\"}\n:::",
            "invalid_asset",
        ),
        ("![Remote](https://example.org/a.png)", "disallowed_url"),
        ("![](assets/images/diagram.png)", "invalid_asset"),
    ];
    for (markdown, code) in cases {
        let c = Course::new();
        append_lesson(&c, markdown);
        assert_rejected(&c, code);
    }
}

#[test]
fn image_content_must_match_extension() {
    let c = Course::new();
    c.write("assets/images/diagram.png", "<script>alert(1)</script>");
    assert_rejected(&c, "invalid_asset");
}

#[test]
fn link_schemes_are_restricted() {
    for markdown in [
        "[x](javascript:alert(1))",
        "[x](http://example.org)",
        "<javascript:alert(1)>",
        "[x](data:text/html,hi)",
    ] {
        let c = Course::new();
        append_lesson(&c, markdown);
        assert_rejected(&c, "disallowed_url");
    }
}

#[test]
fn broken_relative_link_is_rejected() {
    let c = Course::new();
    append_lesson(&c, "[missing](docs/nowhere.md)");
    assert_rejected(&c, "file_missing");
}

#[test]
fn links_inside_inline_code_are_ignored() {
    let c = Course::new();
    append_lesson(&c, "Write `[x](javascript:void)` literally.");
    assert!(c.load().model.is_some());
}

#[test]
fn mermaid_rules() {
    let c = Course::new();
    append_lesson(
        &c,
        "```mermaid\ngraph TD\n  A --> B\n  click A callback\n```\n\nText.",
    );
    assert_rejected(&c, "invalid_directive");

    let c = Course::new();
    append_lesson(
        &c,
        "```mermaid\n%%{init: {'securityLevel': 'loose'}}%%\ngraph TD\n  A --> B\n```\n\nText.",
    );
    assert_rejected(&c, "invalid_directive");

    let c = Course::new();
    append_lesson(
        &c,
        "```mermaid\ngraph TD\n  A --> B\n```\n\n## Next heading",
    );
    assert_rejected(&c, "missing_text_description");

    let c = Course::new();
    let nodes: String = (0..250)
        .map(|i| format!("  n{i} --> n{}\n", i + 1))
        .collect();
    append_lesson(&c, &format!("```mermaid\ngraph TD\n{nodes}```\n\nText."));
    assert_rejected(&c, "mermaid_limit");
}

#[test]
fn only_python_and_sql_can_be_traced() {
    let c = Course::new();
    append_lesson(&c, "```c trace\nint main(void) { return 0; }\n```");
    assert_rejected(&c, "invalid_directive");
}

#[test]
fn sql_trace_needs_existing_dataset() {
    let c = Course::new();
    c.edit_text("modules/m2-data/lesson.md", |t| {
        t.replace("dataset=\"shop\"", "dataset=\"nope\"")
    });
    assert_rejected(&c, "unknown_reference");
}

#[test]
fn media_rules() {
    let m2 = "modules/m2-data/lesson.md";
    let c = Course::new();
    c.edit_text(m2, |t| {
        t.replace("assets/video/demo.vtt", "assets/video/missing.vtt")
    });
    assert_rejected(&c, "file_missing");

    let c = Course::new();
    c.edit_text(m2, |t| {
        t.replace("provider=\"youtube\"", "provider=\"dailymotion\"")
    });
    assert_rejected(&c, "invalid_directive");

    let c = Course::new();
    c.write("assets/video/demo.vtt", "not captions");
    assert_rejected(&c, "invalid_asset");

    let c = Course::new();
    c.write("assets/video/demo.mp4", "GIF89a fake");
    assert_rejected(&c, "invalid_asset");

    let c = Course::new();
    c.write("assets/animations/sort.json", "{\"not\": \"lottie\"}");
    assert_rejected(&c, "invalid_asset");
}

#[test]
fn interactive_data_is_validated() {
    let c = Course::new();
    c.edit_json(&format!("{M1}/visualizations/stack-demo.json"), |v| {
        v["steps"] = json!([])
    });
    assert_rejected(&c, "schema_violation");

    let c = Course::new();
    c.edit_json(&format!("{M1}/visualizations/stack-demo.json"), |v| {
        v["steps"][0]["state"] = json!({"ghost": {"kind": "stack", "items": []}});
    });
    assert_rejected(&c, "unknown_reference");

    let c = Course::new();
    fs::remove_file(c.path(&format!("{M1}/visualizations/stack-demo.json"))).unwrap();
    assert_rejected(&c, "file_missing");
}

#[test]
fn scene_references_are_checked() {
    const SCENE: &str = "visualizations/push-flow.json";
    let c = Course::new();
    c.edit_json(&format!("{M1}/{SCENE}"), |v| {
        v["links"][0]["to"] = json!("ghost")
    });
    assert_rejected(&c, "unknown_reference");

    let c = Course::new();
    c.edit_json(&format!("{M1}/{SCENE}"), |v| {
        v["scenarios"][0]["steps"][1]["flows"][0]["link"] = json!("ghost");
    });
    assert_rejected(&c, "unknown_reference");

    let c = Course::new();
    c.edit_json(&format!("{M1}/{SCENE}"), |v| {
        v["scenarios"][0]["steps"][0]["nodes"]["ghost"] = json!({"status": "ok"});
    });
    assert_rejected(&c, "unknown_reference");

    let c = Course::new();
    c.edit_json(&format!("{M1}/{SCENE}"), |v| {
        v["nodes"][1]["id"] = json!("you")
    });
    assert_rejected(&c, "unknown_reference");

    let c = Course::new();
    c.edit_json(&format!("{M1}/{SCENE}"), |v| {
        v["nodes"][0]["icon"] = json!("github-logo")
    });
    assert_rejected(&c, "schema_violation");

    let c = Course::new();
    c.edit_json(&format!("{M1}/{SCENE}"), |v| {
        v["scenarios"][0]["steps"][0]["script"] = json!("alert(1)");
    });
    assert_rejected(&c, "schema_violation");
}

#[test]
fn try_it_panels_are_checked() {
    let reject = |file: &str, code: &str, edit: &dyn Fn(&mut Value)| {
        let c = Course::new();
        c.edit_json(&format!("{M1}/visualizations/{file}.json"), |v| edit(v));
        assert_rejected(&c, code);
    };
    let wrong = "inconsistent_activity";
    let unknown = "unknown_reference";
    reject("try-explore", unknown, &|v| {
        v["parts"][1]["id"] = json!("browser");
    });
    reject("try-map", wrong, &|v| {
        v["parts"][0].as_object_mut().unwrap().remove("x");
    });
    reject("try-map", "file_missing", &|v| {
        v["image"]["src"] = json!("assets/images/none.png");
    });
    reject("try-map", "invalid_path", &|v| {
        v["image"]["src"] = json!("../secret.png");
    });
    reject("try-lab", wrong, &|v| {
        v["outputs"][0]["formula"] = json!("fetch(1)");
    });
    reject("try-lab", wrong, &|v| {
        v["outputs"][0]["formula"] = json!("total + 1");
    });
    reject("try-lab", wrong, &|v| {
        v["outputs"][0]["formula"] = json!("1 / (price - 100)");
    });
    reject("try-lab", wrong, &|v| {
        v["inputs"][0]["value"] = json!(500);
    });
    reject("try-lab", unknown, &|v| {
        v["chart"]["over"] = json!("total");
    });
    reject("try-lab", unknown, &|v| {
        v["outputs"][1]["id"] = json!("price");
    });
    reject("try-compare", wrong, &|v| {
        v["versions"][0]["highlight"] = json!([3]);
    });
    reject("try-sort", unknown, &|v| {
        v["items"][0]["group"] = json!("ghost");
    });
    reject("try-points", wrong, &|v| {
        v["points"][0]["x"] = json!(11);
    });
    reject("try-nearest", wrong, &|v| {
        v.as_object_mut().unwrap().remove("probe");
    });
    reject("try-nearest", unknown, &|v| {
        v["points"][0].as_object_mut().unwrap().remove("group");
    });
    reject("try-walk", wrong, &|v| {
        v["steps"][0]["lines"] = json!([9]);
    });
    reject("try-check", wrong, &|v| {
        v["options"][0]["correct"] = json!(true);
    });
    reject("try-check", "schema_violation", &|v| {
        v["script"] = json!("alert(1)");
    });
}

#[test]
fn mermaid_is_not_an_interactive_type() {
    let c = Course::new();
    append_lesson(&c, ":::interactive{type=\"mermaid\" id=\"x\"}\n:::");
    assert_rejected(&c, "invalid_directive");
}

#[test]
fn long_sections_warn_but_load() {
    let c = Course::new();
    append_lesson(&c, &"lorem ".repeat(450));
    let outcome = c.load();
    assert!(outcome.model.is_some());
    assert!(outcome.diagnostics.codes().contains(&"long_section"));
}

#[test]
fn raw_html_warns() {
    let c = Course::new();
    append_lesson(&c, "<div>hello</div>");
    let outcome = c.load();
    assert!(outcome.model.is_some());
    assert!(outcome.diagnostics.codes().contains(&"raw_html_ignored"));
}

#[test]
fn all_errors_are_reported_together() {
    let c = Course::new();
    c.edit_json(ACTS1, |a| a[0]["correct_option"] = json!("zzz"));
    append_lesson(&c, ":::script\n:::");
    c.edit_json("manifest.json", |m| {
        m["required_features"]
            .as_array_mut()
            .unwrap()
            .retain(|f| f != "activity:tdd@1");
    });
    let codes = errors(&c.load().diagnostics);
    for expected in [
        "unknown_reference",
        "unknown_directive",
        "feature_undeclared",
    ] {
        assert!(
            codes.iter().any(|c| c == expected),
            "{expected} missing from {codes:?}"
        );
    }
}

#[test]
fn optional_practice_tags_are_checked() {
    const MODULE: &str = "modules/m1-basics/module.json";
    let c = Course::new();
    c.edit_json(MODULE, |m| m["levels"][0]["practice_rating"] = json!(1200));
    c.edit_json("manifest.json", |m| {
        m["minimum_app_version"] = json!("0.4.0")
    });
    assert_rejected(&c, "schema_violation");
    c.edit_json("manifest.json", |m| {
        m["minimum_app_version"] = json!("0.5.0")
    });
    assert_eq!(
        c.load().model.unwrap().modules[0].levels[0].practice_rating,
        Some(1200)
    );
    c.edit_json(MODULE, |m| m["levels"][0]["practice_rating"] = json!(2500));
    assert_rejected(&c, "schema_violation");
    let c = Course::new();
    c.edit_json(MODULE, |m| {
        m["levels"][0]["primary_skill"] = json!("unlisted")
    });
    assert_rejected(&c, "unknown_reference");
}

#[test]
fn quality_reports_what_validation_allows() {
    use kgpractica_content::quality::{QualityLevel, check};
    let codes = |c: &Course, level: QualityLevel| -> Vec<(Option<String>, String)> {
        check(&c.load().model.expect("still valid"))
            .findings
            .into_iter()
            .filter(|f| f.level == level)
            .map(|f| (f.module_id, f.code))
            .collect()
    };
    let has = |list: &[(Option<String>, String)], code: &str| list.iter().any(|(_, c)| c == code);

    let c = Course::new();
    let before = codes(&c, QualityLevel::MustFix);
    assert!(!has(&before, "secret") && !has(&before, "template_text"));
    let advice = codes(&c, QualityLevel::Advice);
    assert!(advice.contains(&(Some("m1-basics".into()), "no_explanation".into())));
    assert!(advice.contains(&(None, "submissions_not_encrypted".into())));

    // A secret is reported by place, never repeated.
    let secret = format!("ghp_{}", "a1B2c3D4e5".repeat(4));
    c.write(
        "README.md",
        format!("# Course\n\ntoken {secret}\n\nREPLACE_ME"),
    );
    append_lesson(&c, &format!("## Long\n\n{}", "lorem ".repeat(260)));
    let report = check(&c.load().model.expect("still valid"));
    let must = codes(&c, QualityLevel::MustFix);
    for code in ["secret", "template_text", "section_too_long"] {
        assert!(has(&must, code), "{code}: {must:?}");
    }
    assert!(report.findings.iter().all(|f| !f.message.contains(&secret)));
    assert!(report.must_fix() >= 3);
    assert_eq!(report.modules[0].levels, 13);
}

#[test]
fn quality_finds_words_taught_twice_and_unprepared_project_steps() {
    use kgpractica_content::quality::check;
    let c = Course::new();
    let find = |code: &str| -> Vec<(Option<String>, String)> {
        check(&c.load().model.expect("still valid"))
            .findings
            .into_iter()
            .filter(|f| f.code == code)
            .map(|f| (f.module_id, f.message))
            .collect()
    };
    assert_eq!(find("explained_twice"), []);
    append_lesson(&c, "## New\n\nA **zebra word** is new.\n");
    let later = "modules/m2-data/lesson.md";
    let text = std::fs::read_to_string(c.root.join(later)).unwrap();
    c.write(
        later,
        format!("{text}\n\nAgain, **zebra words** are new.\n"),
    );
    let found = find("explained_twice");
    assert_eq!(found.len(), 1);
    assert_eq!(found[0].0.as_deref(), Some("m2-data"));
    assert!(found[0].1.contains("zebra words"), "{found:?}");
    assert!(!find("no_card_before_project").is_empty());
}

#[test]
fn quality_asks_for_pictures_that_work() {
    use kgpractica_content::quality::check;
    let codes = |c: &Course, module: &str| -> Vec<String> {
        check(&c.load().model.expect("still valid"))
            .findings
            .into_iter()
            .filter(|f| f.module_id.as_deref() == Some(module))
            .map(|f| f.code)
            .collect()
    };
    let has = |list: &[String], code: &str| list.iter().any(|c| c == code);
    let c = Course::new();
    let first = codes(&c, "m1-basics");
    for code in ["no_living_picture", "mostly_boxes", "picture_does_not_work"] {
        assert!(!has(&first, code), "{code}: {first:?}");
    }
    assert!(has(&codes(&c, "m2-data"), "no_living_picture"));

    append_lesson(
        &c,
        &"```mermaid\nflowchart LR\n  a --> b\n```\n\nOne step leads to the next.\n\n".repeat(60),
    );
    assert!(has(&codes(&c, "m1-basics"), "mostly_boxes"));

    // Valid, but the student would see nothing change.
    let file = "modules/m1-basics/visualizations/try-picture-play.json";
    let mut picture: serde_json::Value =
        serde_json::from_str(&std::fs::read_to_string(c.root.join(file)).unwrap()).unwrap();
    picture["shapes"] = serde_json::json!([{ "kind": "circle", "x": 50, "y": 50, "r": 9 }]);
    c.write(file, picture.to_string());
    assert!(has(&codes(&c, "m1-basics"), "picture_does_not_work"));
}

// ---- Extra practice (ADR-0058) -----------------------------------------------------------

#[test]
fn extra_practice_belongs_to_a_skill_and_can_be_proven() {
    let one = |id: &str, kind: &str| {
        let mut a = Course::new()
            .json(ACTS1)
            .as_array()
            .unwrap()
            .iter()
            .find(|a| a["type"] == kind)
            .unwrap()
            .clone();
        a["id"] = id.into();
        Value::Array(vec![a]).to_string()
    };
    let with = |file: &str, text: String| {
        let course = Course::new();
        course.write(&format!("{M1}/practice/{file}"), text);
        course
    };
    let good = with("loops.json", one("m1-extra-a", "predict-output")).load();
    assert!(!good.diagnostics.has_errors(), "{:?}", good.diagnostics);
    let model = good.model.unwrap();
    let m = model.modules.iter().find(|m| m.dir == M1).unwrap();
    assert_eq!(m.practice[0].skill, "loops");
    assert_eq!(m.practice[0].activity.id, "m1-extra-a");
    // It is no task of the module.
    assert!(!m.activities.iter().any(|a| a.id == "m1-extra-a"));

    let text = one("m1-extra-a", "predict-output");
    assert_rejected(&with("unknown.json", text.clone()), "unknown_reference");
    assert_rejected(&with("notes.md", text), "unknown_reference");
    let taken = one("mc-1", "predict-output");
    assert_rejected(&with("loops.json", taken), "duplicate_id");
    let quiz = one("m1-extra-a", "multiple-choice");
    assert_rejected(&with("loops.json", quiz), "inconsistent_activity");
}

/// ADR-0060: a schedule is checked when the course loads, and older apps are kept out.
#[test]
fn schedules_are_validated() {
    let with = |schedule: Value, app: &str| {
        let c = Course::new();
        c.edit_json("course.json", |m| m["schedule"] = schedule);
        c.edit_json("manifest.json", |m| m["minimum_app_version"] = json!(app));
        c
    };
    let good = json!({"unit": "day", "start_date": "2027-01-04", "time": "09:00",
        "utc_offset": "+05:30", "days_off": ["sunday"], "holidays": ["2027-01-14"]});
    let model = with(good.clone(), "0.8.0").load().model.expect("valid");
    let schedule = model.course.schedule.unwrap();
    assert!(schedule.every == 1 && schedule.modules_per_opening == 1 && schedule.require_previous);

    assert_rejected(&with(good.clone(), "0.7.3"), "schema_violation");
    for (field, bad) in [
        ("unit", json!("minute")),
        ("every", json!(0)),
        ("start_date", json!("2027-02-30")),
        ("holidays", json!(["2027-02-30"])),
        ("time", json!("9 AM")),
        ("utc_offset", json!("IST")),
        ("surprise", json!(1)),
    ] {
        let mut schedule = good.clone();
        schedule[field] = bad;
        assert_rejected(&with(schedule, "0.8.0"), "schema_violation");
    }
}
