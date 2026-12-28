//! Writing a course in Teach (ADR-0043): save the template into a folder the teacher chose, say
//! how far the course is, check it, and prepare a preview that shares nothing with the learner.

use std::fs;
use std::path::{Path, PathBuf};

use serde::Serialize;
use serde_json::{Value, json};
use ts_rs::TS;

use kgpractica_content::diagnostics::ContentDiagnostics;
use kgpractica_content::limits::MAX_JSON_BYTES;
use kgpractica_content::loader::{app_version, load_course};
use kgpractica_content::path_safe;
use kgpractica_content::quality::{self, QualityReport};
use kgpractica_content::schedule::{SCHEDULE_SINCE, Schedule};
use kgpractica_store::Store;
use kgpractica_store::authored_courses::CourseDraft;
use kgpractica_store::courses::InstalledCourse;

use crate::clock;
use crate::error::{AppError, AppResult, ErrorCode};
use crate::fsutil::remove_tree;
use crate::state::AppPaths;

include!(concat!(env!("OUT_DIR"), "/course_template.rs"));

/// A file of the template, as shipped with this version.
pub fn template(rel: &str) -> &'static str {
    TEMPLATE
        .iter()
        .find(|(name, _)| *name == rel)
        .and_then(|(_, bytes)| std::str::from_utf8(bytes).ok())
        .expect("the template file is embedded")
}

const MAX_TITLE: usize = 120;
/// Set in a preview's own database: everything is open, and nothing is sent (ADR-0043).
const PREVIEW: &str = "preview";

/// How far a draft is, read from its files.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum DraftStage {
    /// The folder was moved, renamed or deleted.
    Missing,
    /// Nothing is written yet.
    Brief,
    /// The outline is written; no module yet.
    Outline,
    /// Some or all modules are written; the course is not put together yet.
    Modules,
    /// The course can be checked and previewed.
    Course,
}

#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
pub struct DraftSummary {
    pub id: String,
    pub title: String,
    pub folder: String,
    pub stage: DraftStage,
    pub modules_written: u32,
    /// From the outline; `None` before there is one.
    pub modules_planned: Option<u32>,
    /// The last version sent for approval (ADR-0044).
    pub sent: Option<DraftSent>,
}

#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
pub struct DraftSent {
    pub repository: String,
    pub version: String,
    /// The approval request in the catalogue.
    pub request: u32,
}

#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
pub struct DraftCheck {
    pub diagnostics: ContentDiagnostics,
    /// `None` when the course has errors: it has to open before it can be judged.
    pub quality: Option<QualityReport>,
}

impl DraftCheck {
    /// Nothing is left that must be fixed.
    pub fn passes(&self) -> bool {
        !self.diagnostics.has_errors() && self.quality.as_ref().is_some_and(|q| q.must_fix() == 0)
    }
}

#[derive(Debug, Clone, Serialize, TS)]
#[serde(tag = "status", rename_all = "snake_case")]
#[ts(export)]
pub enum DraftPreview {
    Opened,
    Invalid { diagnostics: ContentDiagnostics },
}

fn invalid(message: &str) -> AppError {
    AppError::new(ErrorCode::InvalidArgument, message)
}

fn io(what: &'static str) -> impl Fn(std::io::Error) -> AppError {
    move |e| AppError::new(ErrorCode::Internal, format!("{what}: {}", e.kind()))
}

/// The folder's name: `Python for Banks!` becomes `python-for-banks-course`. The ending also
/// keeps it clear of names that Windows reserves, such as `con`.
fn folder_name(title: &str) -> String {
    let mut slug = String::new();
    for c in title.chars() {
        if c.is_ascii_alphanumeric() {
            slug.push(c.to_ascii_lowercase());
        } else if !slug.is_empty() && !slug.ends_with('-') {
            slug.push('-');
        }
        if slug.len() >= 48 {
            break;
        }
    }
    let slug = slug.trim_matches('-');
    let slug = slug.strip_suffix("-course").unwrap_or(slug);
    if slug.is_empty() || slug == "course" {
        "new-course".to_owned()
    } else {
        format!("{slug}-course")
    }
}

fn check_title(title: &str) -> AppResult<String> {
    let title = title.split_whitespace().collect::<Vec<_>>().join(" ");
    if title.is_empty() {
        return Err(invalid("Give the course a name."));
    }
    if title.chars().count() > MAX_TITLE {
        return Err(invalid("That name is too long. Use at most 120 letters."));
    }
    if title.chars().any(char::is_control) {
        return Err(invalid("That name has characters that cannot be used."));
    }
    Ok(title)
}

/// App data is KGPractica's own; a course there could be lost or mixed up with a student's.
fn check_place(paths: &AppPaths, folder: &Path) -> AppResult<String> {
    if folder.starts_with(&paths.data_dir) {
        return Err(invalid(
            "Choose a folder outside KGPractica’s own data, such as Documents.",
        ));
    }
    folder
        .to_str()
        .map(str::to_owned)
        .ok_or_else(|| invalid("That folder’s name has characters KGPractica cannot use."))
}

/// "Save as": writes the whole template into a new folder inside `parent`.
pub fn create(
    store: &Store,
    paths: &AppPaths,
    parent: &Path,
    title: &str,
) -> AppResult<CourseDraft> {
    let title = check_title(title)?;
    let folder = parent.join(folder_name(&title));
    let name = check_place(paths, &folder)?;
    fs::create_dir(&folder).map_err(|e| {
        if e.kind() == std::io::ErrorKind::AlreadyExists {
            AppError::new(
                ErrorCode::AlreadyInstalled,
                format!(
                    "There is already a folder called “{}” there. Choose another place or name.",
                    folder_name(&title)
                ),
            )
        } else {
            io("the folder could not be made")(e)
        }
    })?;
    for (rel, bytes) in TEMPLATE {
        let path = folder.join(rel);
        if let Some(dir) = path.parent() {
            fs::create_dir_all(dir).map_err(io("the course could not be saved"))?;
        }
        let written = if *rel == "authoring/brief.md" {
            let label = "- Course title:";
            let brief =
                String::from_utf8_lossy(bytes).replacen(label, &format!("{label} {title}"), 1);
            fs::write(&path, brief)
        } else {
            fs::write(&path, bytes)
        };
        written.map_err(io("the course could not be saved"))?;
    }
    Ok(store.add_authored_course(&name, &title, &clock::now_rfc3339())?)
}

/// Adds a folder that already holds a course or a copy of the template.
pub fn open(store: &Store, paths: &AppPaths, folder: &Path) -> AppResult<CourseDraft> {
    let name = check_place(paths, folder)?;
    if !folder.join("course").is_dir()
        && !folder.join("manifest.json").is_file()
        && !folder.join("authoring/brief.md").is_file()
    {
        return Err(invalid(
            "That folder has no KGPractica course in it. Choose the folder that contains “course”.",
        ));
    }
    let title = folder
        .file_name()
        .map_or_else(|| "Course".to_owned(), |n| n.to_string_lossy().into_owned());
    Ok(store.add_authored_course(&name, &title, &clock::now_rfc3339())?)
}

pub fn find(store: &Store, id: &str) -> AppResult<CourseDraft> {
    store
        .authored_course(id)?
        .ok_or_else(|| AppError::new(ErrorCode::NotFound, "that course is not in your list"))
}

/// The part students get: `course/` in a template folder, or the folder itself.
fn content_root(folder: &Path) -> PathBuf {
    let course = folder.join("course");
    if course.is_dir() && !folder.join("manifest.json").is_file() {
        course
    } else {
        folder.to_path_buf()
    }
}

/// Teachers and AI tools edit these files, so a broken one is simply "not there yet".
fn read_json(path: &Path) -> Option<Value> {
    let meta = fs::metadata(path).ok()?;
    if !meta.is_file() || meta.len() > MAX_JSON_BYTES {
        return None;
    }
    serde_json::from_str(&fs::read_to_string(path).ok()?).ok()
}

pub fn summary(draft: &CourseDraft) -> DraftSummary {
    let folder = Path::new(&draft.folder);
    let root = content_root(folder);
    let blueprint = read_json(&folder.join("authoring/blueprint.json"));
    let course = read_json(&root.join("course.json"));
    let modules_written = fs::read_dir(root.join("modules"))
        .map(|dirs| {
            dirs.flatten()
                .filter(|d| d.path().join("module.json").is_file())
                .count()
        })
        .unwrap_or_default();
    let title = [
        course.as_ref().map(|c| &c["title"]),
        blueprint.as_ref().map(|b| &b["course"]["title"]),
    ]
    .into_iter()
    .flatten()
    .filter_map(Value::as_str)
    .map(str::trim)
    .find(|t| !t.is_empty())
    .map_or_else(
        || draft.title.clone(),
        |t| t.chars().take(MAX_TITLE).collect(),
    );
    let stage = if !folder.is_dir() {
        DraftStage::Missing
    } else if root.join("manifest.json").is_file() {
        DraftStage::Course
    } else if modules_written > 0 {
        DraftStage::Modules
    } else if blueprint.is_some() {
        DraftStage::Outline
    } else {
        DraftStage::Brief
    };
    DraftSummary {
        id: draft.id.clone(),
        title,
        folder: draft.folder.clone(),
        stage,
        modules_written: u32::try_from(modules_written).unwrap_or(u32::MAX),
        modules_planned: blueprint
            .as_ref()
            .and_then(|b| b["modules"].as_array())
            .and_then(|m| u32::try_from(m.len()).ok()),
        sent: draft.submission.as_ref().map(|s| DraftSent {
            repository: s.repository.clone(),
            version: s.version.clone(),
            request: s.request,
        }),
    }
}

pub fn require_folder(draft: &CourseDraft) -> AppResult<PathBuf> {
    let folder = PathBuf::from(&draft.folder);
    if folder.is_dir() {
        Ok(folder)
    } else {
        Err(AppError::new(
            ErrorCode::NotFound,
            "The course’s folder was moved or deleted. Open it again from its new place.",
        ))
    }
}

/// The folder that holds what students get.
pub fn root(draft: &CourseDraft) -> AppResult<PathBuf> {
    Ok(content_root(&require_folder(draft)?))
}

/// "Check my course": the validation every student's app does, then the quality check.
pub fn check(draft: &CourseDraft) -> AppResult<DraftCheck> {
    let root = root(draft)?;
    let outcome = load_course(&root, &app_version());
    Ok(DraftCheck {
        quality: outcome.model.as_ref().map(quality::check),
        diagnostics: outcome.diagnostics,
    })
}

/// When a module of a draft opens, for the teacher to look over.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct DraftOpening {
    pub title: String,
    pub at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct DraftSchedule {
    /// `None`: modules open as soon as the earlier ones are complete.
    pub schedule: Option<Schedule>,
    /// In course order. For a schedule from joining: for a student who joins now.
    pub openings: Vec<DraftOpening>,
}

/// The draft's manifest and course file, and where they are.
fn course_documents(draft: &CourseDraft) -> AppResult<(PathBuf, Value, PathBuf, Value)> {
    let unreadable = |what: &str| {
        AppError::new(
            ErrorCode::ContentInvalid,
            format!("{what} could not be read. Check the course first."),
        )
    };
    let root = root(draft)?;
    let manifest_path = root.join("manifest.json");
    let manifest = read_json(&manifest_path).ok_or_else(|| unreadable("manifest.json"))?;
    let course_path = manifest["course_file"]
        .as_str()
        .and_then(|file| path_safe::resolve(&root, file).ok())
        .ok_or_else(|| unreadable("The course file"))?;
    let course = read_json(&course_path)
        .filter(Value::is_object)
        .ok_or_else(|| unreadable("The course file"))?;
    Ok((manifest_path, manifest, course_path, course))
}

/// When the draft's modules open (ADR-0060).
pub fn schedule(draft: &CourseDraft) -> AppResult<DraftSchedule> {
    let (_, _, _, course) = course_documents(draft)?;
    let Some(schedule) = course
        .get("schedule")
        .and_then(|s| serde_json::from_value::<Schedule>(s.clone()).ok())
    else {
        return Ok(DraftSchedule {
            schedule: None,
            openings: Vec::new(),
        });
    };
    let root = root(draft)?;
    let mut modules: Vec<(u64, String)> = course["modules"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|m| {
            let title = m["path"]
                .as_str()
                .and_then(|p| path_safe::resolve(&root, &format!("{p}/module.json")).ok())
                .and_then(|p| read_json(&p))
                .and_then(|d| d["title"].as_str().map(str::to_owned));
            let id = m["id"].as_str().unwrap_or_default().to_owned();
            (m["order"].as_u64().unwrap_or(u64::MAX), title.unwrap_or(id))
        })
        .collect();
    modules.sort_by_key(|(order, _)| *order);
    let now = clock::parse(&clock::now_rfc3339());
    let times = now
        .and_then(|now| schedule.openings(now, modules.len()))
        .unwrap_or_default();
    Ok(DraftSchedule {
        schedule: Some(schedule),
        openings: modules
            .into_iter()
            .zip(times)
            .map(|((_, title), at)| DraftOpening {
                title,
                at: clock::format(at),
            })
            .collect(),
    })
}

/// Sets or removes the schedule. Everything else in the course stays as it is.
pub fn set_schedule(draft: &CourseDraft, schedule: Option<Schedule>) -> AppResult<DraftSchedule> {
    if let Some(problem) = schedule.as_ref().and_then(Schedule::problem) {
        return Err(AppError::new(
            ErrorCode::InvalidArgument,
            format!("The schedule was not saved: {problem}."),
        ));
    }
    let (manifest_path, mut manifest, course_path, mut course) = course_documents(draft)?;
    let write = |path: &Path, value: &Value| -> AppResult<()> {
        let failed = |_| AppError::new(ErrorCode::Internal, "The schedule could not be saved.");
        let text = serde_json::to_string_pretty(value)
            .map_err(|_| AppError::new(ErrorCode::Internal, "The schedule could not be saved."))?;
        let new = path.with_extension("json.new");
        fs::write(&new, text + "\n").map_err(failed)?;
        fs::rename(&new, path).map_err(failed)
    };
    match &schedule {
        Some(s) => {
            // First the version, so an older app is never offered a schedule it cannot read.
            let old = manifest["minimum_app_version"]
                .as_str()
                .and_then(|v| semver::Version::parse(v).ok());
            if old.is_none_or(|v| v < SCHEDULE_SINCE) {
                manifest["minimum_app_version"] = json!(SCHEDULE_SINCE.to_string());
                write(&manifest_path, &manifest)?;
            }
            course["schedule"] = json!(s);
        }
        None => {
            if let Some(course) = course.as_object_mut() {
                course.remove("schedule");
            }
        }
    }
    write(&course_path, &course)?;
    self::schedule(draft)
}

pub enum Prepared {
    Ready(String),
    Invalid(ContentDiagnostics),
}

/// Copies the course into a new folder under `previews`, with a database of its own. The
/// preview window uses only that folder, so real progress cannot change.
pub fn prepare_preview(paths: &AppPaths, draft: &CourseDraft) -> AppResult<Prepared> {
    prepare_preview_at(paths, &root(draft)?)
}

/// The same for a course at `root`, such as a submitted version that an owner reviews.
pub fn prepare_preview_at(paths: &AppPaths, root: &Path) -> AppResult<Prepared> {
    let root = root.to_path_buf();
    let outcome = load_course(&root, &app_version());
    let Some(model) = outcome.model else {
        return Ok(Prepared::Invalid(outcome.diagnostics));
    };
    let id = uuid::Uuid::new_v4().to_string();
    let preview = AppPaths::preview(&paths.data_dir, &id);
    let done = (|| -> AppResult<()> {
        let content_id = &model.manifest.content_id;
        let content_dir = "content-preview".to_owned();
        let dest = preview.courses_dir.join(content_id).join(&content_dir);
        copy_course(&root, &dest).map_err(io("the preview could not be prepared"))?;
        let now = clock::now_rfc3339();
        let mut store = Store::open(&preview.database, &now)?;
        store.record_installation(
            &InstalledCourse {
                content_id: content_id.clone(),
                title: model.course.title.clone(),
                source_url: "preview".to_owned(),
                ref_name: "preview".to_owned(),
                commit_sha: "0".repeat(40),
                content_version: model.manifest.content_version.clone(),
                installed_at: now.clone(),
                updated_at: now,
                content_dir,
            },
            &super::courses::activity_rows(&model),
        )?;
        store.set_setting("active_course", content_id)?;
        store.set_setting(PREVIEW, "1")?;
        Ok(())
    })();
    if let Err(e) = done {
        let _ = remove_tree(&preview.data_dir);
        return Err(e);
    }
    Ok(Prepared::Ready(id))
}

/// Whether this database belongs to a preview.
pub fn is_preview(store: &Store) -> AppResult<bool> {
    Ok(store.setting(PREVIEW)?.as_deref() == Some("1"))
}

/// Every file that belongs to the course, as paths inside `root`. Hidden files, links and what
/// KGPractica manages itself are left out, and so are the teacher's private notes when the course
/// sits next to them.
pub fn course_files(root: &Path) -> std::io::Result<Vec<PathBuf>> {
    fn walk(dir: &Path, rel: &Path, out: &mut Vec<PathBuf>) -> std::io::Result<()> {
        for entry in fs::read_dir(dir)? {
            let entry = entry?;
            let name = entry.file_name();
            let text = name.to_string_lossy();
            let top = rel.as_os_str().is_empty();
            if text.starts_with('.')
                || (top && ["authoring", "submissions", "trainers.json"].contains(&&*text))
                || ["Thumbs.db", "desktop.ini"].contains(&&*text)
            {
                continue;
            }
            let kind = entry.file_type()?;
            if kind.is_dir() {
                walk(&entry.path(), &rel.join(&name), out)?;
            } else if kind.is_file() {
                out.push(rel.join(&name));
            }
        }
        Ok(())
    }
    let mut out = Vec::new();
    walk(root, Path::new(""), &mut out)?;
    out.sort();
    Ok(out)
}

pub fn copy_course(from: &Path, to: &Path) -> std::io::Result<()> {
    for rel in course_files(from)? {
        let dest = to.join(&rel);
        if let Some(dir) = dest.parent() {
            fs::create_dir_all(dir)?;
        }
        fs::copy(from.join(&rel), dest)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::levels::{CheckpointState, LevelState, PathPosition, course_path};
    use crate::state::Services;

    struct World {
        dir: tempfile::TempDir,
        services: Services,
    }

    impl World {
        fn new() -> Self {
            let dir = tempfile::tempdir().unwrap();
            let services = Services::initialize(&dir.path().join("data"), None).unwrap();
            Self { dir, services }
        }
        fn create(&self, title: &str) -> AppResult<CourseDraft> {
            let store = self.services.store().unwrap();
            create(&store, &self.services.paths, self.dir.path(), title)
        }
        /// A draft whose `course/` is the full test course.
        fn finished(&self) -> CourseDraft {
            let draft = self.create("Test").unwrap();
            let fixture =
                Path::new(env!("CARGO_MANIFEST_DIR")).join("../test-fixtures/courses/valid-full");
            copy_course(&fixture, &Path::new(&draft.folder).join("course")).unwrap();
            draft
        }
    }

    #[test]
    fn save_as_writes_the_whole_template() {
        let w = World::new();
        let draft = w.create("  Python  for Banks! ").unwrap();
        let folder = Path::new(&draft.folder);
        assert_eq!(folder, w.dir.path().join("python-for-banks-course"));
        for file in [
            "AGENTS.md",
            "SKILL.md",
            "steps/1-outline.md",
            "guide/tasks.md",
            "references/blueprint.schema.json",
            "scripts/protect.mjs",
            "course/.github/workflows/course-check.yml",
        ] {
            assert!(folder.join(file).is_file(), "{file}");
        }
        let brief = fs::read_to_string(folder.join("authoring/brief.md")).unwrap();
        assert!(brief.contains("- Course title: Python for Banks!\n"));
        assert_eq!(summary(&draft).stage, DraftStage::Brief);
        let listed = w.services.store().unwrap().authored_courses().unwrap();
        assert_eq!(listed.len(), 1);

        // Nothing is ever overwritten.
        let again = w.create("Python for Banks").unwrap_err();
        assert_eq!(again.code, ErrorCode::AlreadyInstalled);
        assert!(w.create("   ").is_err());
        assert!(w.create(&"x".repeat(121)).is_err());
    }

    #[test]
    fn folder_names_are_safe() {
        for (title, folder) in [
            ("Flask Course", "flask-course"),
            ("con", "con-course"),
            ("../../evil", "evil-course"),
            ("தமிழ்", "new-course"),
            ("C:\\Windows", "c-windows-course"),
        ] {
            assert_eq!(folder_name(title), folder);
        }
        assert!(folder_name(&"a b".repeat(100)).len() <= 56);
    }

    #[test]
    fn private_and_hidden_files_are_not_part_of_the_course() {
        let dir = tempfile::tempdir().unwrap();
        for file in [
            "manifest.json",
            "modules/m1/authoring/notes.md",
            "authoring/solutions/m1.md",
            ".env",
            ".git/config",
            ".github/workflows/x.yml",
            "submissions/snapshot.json",
            "trainers.json",
            "assets/Thumbs.db",
        ] {
            let path = dir.path().join(file);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, "x").unwrap();
        }
        let files: Vec<String> = course_files(dir.path())
            .unwrap()
            .iter()
            .map(|p| p.to_string_lossy().replace('\\', "/"))
            .collect();
        assert_eq!(files, ["manifest.json", "modules/m1/authoring/notes.md"]);
    }

    #[test]
    fn a_draft_cannot_live_in_app_data() {
        let w = World::new();
        let store = w.services.store().unwrap();
        let paths = &w.services.paths;
        assert!(create(&store, paths, &paths.data_dir, "Inside").is_err());
        assert!(!paths.data_dir.join("inside-course").exists());
        assert!(open(&store, paths, &paths.courses_dir).is_err());
        // An unrelated folder is refused.
        assert!(open(&store, paths, w.dir.path()).is_err());
    }

    #[test]
    fn the_stage_follows_the_files() {
        let w = World::new();
        let draft = w.create("Stages").unwrap();
        let folder = Path::new(&draft.folder);
        fs::write(folder.join("authoring/blueprint.json"), "{ broken").unwrap();
        assert_eq!(summary(&draft).stage, DraftStage::Brief);
        fs::write(
            folder.join("authoring/blueprint.json"),
            r#"{"course":{"title":"From the outline"},"modules":[{},{}]}"#,
        )
        .unwrap();
        let s = summary(&draft);
        assert_eq!((s.stage, s.modules_planned), (DraftStage::Outline, Some(2)));
        assert_eq!(s.title, "From the outline");
        fs::create_dir_all(folder.join("course/modules/m1")).unwrap();
        fs::write(folder.join("course/modules/m1/module.json"), "{}").unwrap();
        let s = summary(&draft);
        assert_eq!((s.stage, s.modules_written), (DraftStage::Modules, 1));

        fs::remove_dir_all(folder).unwrap();
        assert_eq!(summary(&draft).stage, DraftStage::Missing);
        assert_eq!(check(&draft).unwrap_err().code, ErrorCode::NotFound);
    }

    #[test]
    fn the_check_reports_errors_first_and_quality_when_it_opens() {
        let w = World::new();
        let empty = check(&w.create("Empty").unwrap()).unwrap();
        assert!(empty.diagnostics.has_errors() && empty.quality.is_none());

        let report = check(&w.finished()).unwrap();
        assert!(!report.diagnostics.has_errors());
        assert!(!report.quality.unwrap().findings.is_empty());
    }

    #[test]
    fn a_schedule_is_saved_and_removed_without_touching_the_rest() {
        let w = World::new();
        let draft = w.finished();
        let (_, _, path, before) = course_documents(&draft).unwrap();
        assert_eq!(schedule(&draft).unwrap().schedule, None);
        let day: Schedule = serde_json::from_value(json!({
            "unit": "day", "start_date": "2027-01-04", "time": "09:00", "utc_offset": "+05:30"
        }))
        .unwrap();
        let saved = set_schedule(&draft, Some(day.clone())).unwrap();
        assert_eq!(saved.openings[0].at, "2027-01-04T03:30:00Z");
        assert_eq!(saved.openings[1].at, "2027-01-05T03:30:00Z");
        assert!(!check(&draft).unwrap().diagnostics.has_errors());

        // A preview ignores the schedule, so the teacher can see every module.
        let Prepared::Ready(id) = prepare_preview(&w.services.paths, &draft).unwrap() else {
            panic!("the scheduled course is valid");
        };
        let preview = Services::open_preview(&w.services.paths.data_dir, &id, None).unwrap();
        let content_id = crate::services::courses::list(&preview.store().unwrap())
            .unwrap()
            .active
            .unwrap();
        let model = preview
            .models
            .get(preview.store_mutex().unwrap(), &preview.paths, &content_id)
            .unwrap();
        assert!(model.course.schedule.is_some());
        let shown = course_path(&preview.store().unwrap(), &model).unwrap();
        assert!(shown.modules.iter().all(|m| m.unlocked));

        let bad = Schedule {
            start_date: Some("2027-02-30".into()),
            ..day
        };
        assert!(set_schedule(&draft, Some(bad)).is_err());
        assert_eq!(schedule(&draft).unwrap(), saved);

        assert_eq!(set_schedule(&draft, None).unwrap().schedule, None);
        assert_eq!(read_json(&path).unwrap(), before);
    }

    #[test]
    fn a_preview_opens_everything_and_changes_nothing_real() {
        let w = World::new();
        let draft = w.finished();
        let data = &w.services.paths.data_dir;
        let before = w.services.store().unwrap().installed_courses().unwrap();
        let Prepared::Ready(id) = prepare_preview(&w.services.paths, &draft).unwrap() else {
            panic!("the fixture is valid");
        };
        let preview = Services::open_preview(data, &id, None).unwrap();
        assert_ne!(preview.paths.database, w.services.paths.database);
        assert_ne!(preview.paths.packages_dir, w.services.paths.packages_dir);
        assert!(
            preview
                .paths
                .database
                .starts_with(data.join("previews").join(&id))
        );
        // No GitHub sign-in can be read or saved, so nothing can be sent.
        assert_eq!(preview.github.tokens.get(), None);
        assert!(preview.github.tokens.set("token").is_err());

        let list = crate::services::courses::list(&preview.store().unwrap()).unwrap();
        assert_eq!(list.preview, Some(true));
        let content_id = list.active.unwrap();
        let model = preview
            .models
            .get(preview.store_mutex().unwrap(), &preview.paths, &content_id)
            .unwrap();
        let path = course_path(&preview.store().unwrap(), &model).unwrap();
        assert!(path.modules.iter().all(|m| m.unlocked));
        for m in &path.modules {
            assert!(m.levels.iter().all(|l| l.state != LevelState::Locked));
            let checkpoint = m.checkpoint.as_ref();
            assert!(checkpoint.is_none_or(|c| c.state == CheckpointState::Open));
        }
        // "Continue" still starts at the first level.
        assert!(matches!(
            path.current,
            PathPosition::Level { number: 1, .. }
        ));

        // Work in the preview reaches only the preview's database.
        preview.store().unwrap().set_setting("probe", "1").unwrap();
        let real = w.services.store().unwrap();
        assert_eq!(real.setting("probe").unwrap(), None);
        assert_eq!(real.installed_courses().unwrap(), before);
        assert!(!is_preview(&real).unwrap());
        assert_eq!(crate::services::courses::list(&real).unwrap().preview, None);
    }

    #[test]
    fn a_broken_course_is_not_previewed() {
        let w = World::new();
        let draft = w.finished();
        let data = &w.services.paths.data_dir;
        fs::write(Path::new(&draft.folder).join("course/course.json"), "{").unwrap();
        assert!(matches!(
            prepare_preview(&w.services.paths, &draft).unwrap(),
            Prepared::Invalid(d) if d.has_errors()
        ));
        assert!(!data.join("previews").exists());
        assert!(Services::open_preview(data, "../x", None).is_err());
    }
}
