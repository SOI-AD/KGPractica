//! The content loading pipeline (ARCHITECTURE §5). Runs every check, collects every problem,
//! and builds a [`CourseModel`] only when there are no errors.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::fs;
use std::path::Path;

use serde::de::DeserializeOwned;
use serde_json::Value;

use super::diagnostics::{ContentDiagnostics, codes};
use super::features::FeatureUsage;
use super::limits;
use super::markdown_check::{LessonContext, check_lesson};
use super::model::{
    Activity, Assessment, Course, CourseKind, CourseModel, Level, Manifest, Module,
    ModuleDescriptor, Practice,
};
use super::path_safe;
use super::schema::schemas;
use super::semantic::{ActivityContext, check_activity};
use super::tree::{ContentTree, scan};

/// Extra exercises whose answer KGPractica can prove by running it (ADR-0058).
pub const PRACTICE_KINDS: &[&str] = &["code-editor", "debugging", "predict-output", "sql-query"];

pub const SUPPORTED_SCHEMA_VERSIONS: &[&str] = &["1.0"];

/// Activity types a placement test can use: quick, and checked without running code (ADR-0026).
pub const PLACEMENT_TYPES: &[&str] = &[
    "multiple-choice",
    "multi-select",
    "fill-blanks",
    "matching",
    "ordering",
    "predict-output",
];

#[derive(Debug)]
pub struct LoadOutcome {
    pub model: Option<CourseModel>,
    pub diagnostics: ContentDiagnostics,
    /// What the course uses, for writing `required_features`. Empty when the check stopped early.
    pub used_features: Vec<String>,
}

/// This build's version, compared with `minimum_app_version`.
pub fn app_version() -> semver::Version {
    semver::Version::parse(env!("CARGO_PKG_VERSION")).expect("crate version is semver")
}

pub fn load_course(root: &Path, app_version: &semver::Version) -> LoadOutcome {
    let mut diags = ContentDiagnostics::default();
    let mut used_features = Vec::new();
    let model = Loader::run(root, app_version, &mut diags, &mut used_features);
    diags.sort();
    LoadOutcome {
        model: if diags.has_errors() { None } else { model },
        diagnostics: diags,
        used_features,
    }
}

struct Loader<'a> {
    root: std::path::PathBuf,
    tree: ContentTree,
    diags: &'a mut ContentDiagnostics,
    usage: FeatureUsage,
    /// The course project's language, for checking project steps (ADR-0022).
    project_language: Option<String>,
}

impl Loader<'_> {
    fn run(
        root: &Path,
        app_version: &semver::Version,
        diags: &mut ContentDiagnostics,
        used_features: &mut Vec<String>,
    ) -> Option<CourseModel> {
        let root = match dunce::canonicalize(root) {
            Ok(path) if path.is_dir() => path,
            _ => {
                diags.error(
                    codes::ROOT_UNREADABLE,
                    None,
                    "the course folder does not exist or is not a folder",
                );
                return None;
            }
        };
        let tree = scan(&root, diags);
        let mut loader = Loader {
            root,
            tree,
            diags,
            usage: FeatureUsage::default(),
            project_language: None,
        };

        // 1–4: manifest, schema version, app version.
        let manifest: Manifest = loader.read_document("manifest.json", "manifest.schema.json")?;
        if !SUPPORTED_SCHEMA_VERSIONS.contains(&manifest.schema_version.as_str()) {
            loader.diags.error(
                codes::UNSUPPORTED_SCHEMA_VERSION,
                Some("manifest.json"),
                format!(
                    "schema_version {} is not supported by this app",
                    manifest.schema_version
                ),
            );
            return None;
        }
        match semver::Version::parse(&manifest.minimum_app_version) {
            Ok(min) if &min > app_version => loader.diags.error(
                codes::APP_TOO_OLD,
                Some("manifest.json"),
                format!("this course needs KGPractica {min} or newer; you have {app_version}. Update the app."),
            ),
            Ok(_) => {}
            Err(_) => loader.diags.error(codes::SCHEMA, Some("manifest.json"), "minimum_app_version is not a valid version"),
        }

        // 5: course descriptor.
        let course: Course = loader.read_document(&manifest.course_file, "course.schema.json")?;
        if course.id != manifest.content_id {
            loader.diags.warning(
                codes::COURSE_ID_DIFFERS,
                Some(&manifest.course_file),
                format!(
                    "course id `{}` differs from manifest content_id `{}`",
                    course.id, manifest.content_id
                ),
            );
        }

        loader.project_language = course.project.as_ref().map(|p| p.language.clone());

        // 6–8: modules.
        let mut module_ids = HashSet::new();
        let mut orders = HashMap::new();
        let mut modules = Vec::new();
        for (i, entry) in course.modules.iter().enumerate() {
            let pointer = format!("/modules/{i}");
            if !module_ids.insert(entry.id.clone()) {
                loader.diags.error_at(
                    codes::DUPLICATE_ID,
                    &manifest.course_file,
                    pointer.clone(),
                    format!("module `{}` is listed twice", entry.id),
                );
                continue;
            }
            if let Some(other) = orders.insert(entry.order, entry.id.clone()) {
                loader.diags.error_at(
                    codes::DUPLICATE_ORDER,
                    &manifest.course_file,
                    pointer.clone(),
                    format!(
                        "modules `{other}` and `{}` both have order {}",
                        entry.id, entry.order
                    ),
                );
            }
            if let Some(module) = loader.load_module(&entry.id, &entry.path, entry.order, &manifest)
            {
                modules.push(module);
            }
        }
        if modules
            .iter()
            .flat_map(|m| &m.levels)
            .any(|level| level.practice_rating.is_some() || level.primary_skill.is_some())
            && semver::Version::parse(&manifest.minimum_app_version)
                .is_ok_and(|v| v < semver::Version::new(0, 5, 0))
        {
            loader.diags.error(
                codes::SCHEMA,
                Some("manifest.json"),
                "Adaptive practice fields require minimum_app_version 0.5.0 or newer",
            );
        }
        loader.check_prerequisites(&modules, &module_ids, &manifest.course_file);
        loader.check_skills(&course, &modules, &manifest.course_file);
        loader.check_placement(&course, &modules, &manifest.course_file);
        loader.check_project(&course, &modules, &manifest.course_file);
        if let Some(schedule) = &course.schedule {
            if let Some(problem) = schedule.problem() {
                loader.diags.error_at(
                    codes::SCHEMA,
                    &manifest.course_file,
                    "/schedule".to_owned(),
                    problem,
                );
            }
            if semver::Version::parse(&manifest.minimum_app_version)
                .is_ok_and(|v| v < crate::schedule::SCHEDULE_SINCE)
            {
                loader.diags.error(
                    codes::SCHEMA,
                    Some("manifest.json"),
                    format!(
                        "a course with a schedule needs minimum_app_version {} or newer",
                        crate::schedule::SCHEDULE_SINCE
                    ),
                );
            }
        }
        loader.check_requirements();

        // 9: features, all reported together.
        loader
            .usage
            .check(&manifest.required_features, loader.diags);
        used_features.extend(loader.usage.used().cloned());

        modules.sort_by_key(|m| m.descriptor.order);
        Some(CourseModel {
            root: loader.root.clone(),
            manifest,
            course,
            modules,
        })
    }

    // ---- File reading ---------------------------------------------------------------------

    fn read_bytes(&mut self, rel: &str, max_bytes: u64) -> Option<Vec<u8>> {
        if let Err(e) = path_safe::check_relative(rel) {
            self.diags
                .error(codes::INVALID_PATH, Some(rel), e.to_string());
            return None;
        }
        let Some(size) = self.tree.size_of(rel) else {
            self.diags
                .error(codes::FILE_MISSING, Some(rel), "file does not exist");
            return None;
        };
        if size > max_bytes {
            self.diags.error(
                codes::FILE_TOO_LARGE,
                Some(rel),
                format!(
                    "file is {} KiB; the limit is {} KiB",
                    size / 1024,
                    max_bytes / 1024
                ),
            );
            return None;
        }
        let path = match path_safe::resolve(&self.root, rel) {
            Ok(path) => path,
            Err(e) => {
                self.diags
                    .error(codes::INVALID_PATH, Some(rel), e.to_string());
                return None;
            }
        };
        match fs::read(path) {
            Ok(bytes) => Some(bytes),
            Err(_) => {
                self.diags
                    .error(codes::FILE_UNREADABLE, Some(rel), "file could not be read");
                None
            }
        }
    }

    fn read_text(&mut self, rel: &str, max_bytes: u64) -> Option<String> {
        let bytes = self.read_bytes(rel, max_bytes)?;
        match String::from_utf8(bytes) {
            Ok(text) => Some(
                text.strip_prefix('\u{feff}')
                    .map(str::to_owned)
                    .unwrap_or(text),
            ),
            Err(_) => {
                self.diags
                    .error(codes::INVALID_UTF8, Some(rel), "file is not valid UTF-8");
                None
            }
        }
    }

    fn read_json(&mut self, rel: &str) -> Option<Value> {
        let text = self.read_text(rel, limits::MAX_JSON_BYTES)?;
        match serde_json::from_str(&text) {
            Ok(value) => Some(value),
            Err(e) => {
                self.diags.error_at(
                    codes::INVALID_JSON,
                    rel,
                    format!("line {}, column {}", e.line(), e.column()),
                    format!("invalid JSON: {e}"),
                );
                None
            }
        }
    }

    /// Reads a JSON document, validates it against `schema`, then deserializes it.
    fn read_document<T: DeserializeOwned>(&mut self, rel: &str, schema: &str) -> Option<T> {
        let value = self.read_json(rel)?;
        if !schemas().validate(schema, &value, rel, self.diags) {
            return None;
        }
        match serde_json::from_value(value) {
            Ok(doc) => Some(doc),
            Err(e) => {
                self.diags.error(
                    codes::SCHEMA,
                    Some(rel),
                    format!("unexpected document shape: {e}"),
                );
                None
            }
        }
    }

    // ---- Modules ------------------------------------------------------------------------

    fn load_module(
        &mut self,
        id: &str,
        dir: &str,
        order: u32,
        manifest: &Manifest,
    ) -> Option<Module> {
        let descriptor_path = match path_safe::join(dir, "module.json") {
            Ok(path) => path,
            Err(e) => {
                self.diags.error(
                    codes::INVALID_PATH,
                    Some(&manifest.course_file),
                    format!("module `{id}` path `{dir}`: {e}"),
                );
                return None;
            }
        };
        let descriptor: ModuleDescriptor =
            self.read_document(&descriptor_path, "module.schema.json")?;
        if descriptor.id != id {
            self.diags.error(
                codes::ID_MISMATCH,
                Some(&descriptor_path),
                format!(
                    "module id `{}` does not match `{id}` in the course descriptor",
                    descriptor.id
                ),
            );
        }
        if descriptor.order != order {
            self.diags.error(
                codes::ID_MISMATCH,
                Some(&descriptor_path),
                format!(
                    "module order {} does not match {order} in the course descriptor",
                    descriptor.order
                ),
            );
        }

        let datasets = self.load_datasets(dir);

        // Activities.
        let activities_path =
            self.module_path(dir, &descriptor.activities_file, &descriptor_path)?;
        let activities = self
            .load_activities(&activities_path, dir, &datasets)
            .unwrap_or_default();
        let activity_ids: HashSet<&str> = activities.iter().map(|a| a.id.as_str()).collect();

        for (i, required) in descriptor.completion.required_activities.iter().enumerate() {
            if !activity_ids.contains(required.as_str()) {
                self.diags.error_at(
                    codes::UNKNOWN_REFERENCE,
                    &descriptor_path,
                    format!("/completion/required_activities/{i}"),
                    format!("activity `{required}` does not exist in this module"),
                );
            }
        }

        let practice = self.load_practice(dir, &descriptor.skills, &activity_ids, &datasets);

        // Assessment.
        let assessment_path =
            self.module_path(dir, &descriptor.assessment_file, &descriptor_path)?;
        let assessment: Option<Assessment> =
            self.read_document(&assessment_path, "assessment.schema.json");
        if let Some(assessment) = &assessment {
            let mut seen = HashSet::new();
            for (i, q) in assessment.questions.iter().enumerate() {
                let pointer = format!("/questions/{i}/activity_id");
                if !activity_ids.contains(q.activity_id.as_str()) {
                    self.diags.error_at(
                        codes::UNKNOWN_REFERENCE,
                        &assessment_path,
                        pointer.clone(),
                        format!("activity `{}` does not exist in this module", q.activity_id),
                    );
                }
                // A project step works on the learner's project folder, which a timed
                // checkpoint can't change (ADR-0022).
                if activities
                    .iter()
                    .any(|a| a.id == q.activity_id && a.kind == "project-step")
                {
                    self.diags.error_at(
                        codes::INCONSISTENT_ACTIVITY,
                        &assessment_path,
                        pointer.clone(),
                        format!(
                            "`{}` is a project step; project steps can't be checkpoint questions",
                            q.activity_id
                        ),
                    );
                }
                if !seen.insert(q.activity_id.as_str()) {
                    self.diags.error_at(
                        codes::DUPLICATE_ID,
                        &assessment_path,
                        pointer,
                        format!(
                            "activity `{}` appears more than once in the assessment",
                            q.activity_id
                        ),
                    );
                }
            }
        }

        // Lesson.
        let lesson_path = self.module_path(dir, &descriptor.lesson_file, &descriptor_path)?;
        if !lesson_path.ends_with(".md") {
            self.diags.error(
                codes::INVALID_PATH,
                Some(&lesson_path),
                "lesson files must be Markdown (.md)",
            );
        }
        let lesson = self.read_text(&lesson_path, limits::MAX_MARKDOWN_BYTES)?;
        let ctx = LessonContext {
            root: &self.root,
            tree: &self.tree,
            file: &lesson_path,
            module_dir: dir,
            declared_features: &manifest.required_features,
            datasets: &datasets,
        };
        check_lesson(&lesson, &ctx, &mut self.usage, self.diags);

        let levels = self.load_levels(
            &descriptor,
            dir,
            &descriptor_path,
            &activities,
            assessment.as_ref(),
            (&lesson_path, &lesson),
            manifest,
            &datasets,
        );

        Some(Module {
            descriptor,
            dir: dir.to_owned(),
            lesson_file: lesson_path,
            lesson_markdown: lesson,
            levels,
            activities,
            practice,
            assessment: assessment?,
            datasets: datasets.into_iter().collect(),
        })
    }

    /// ADR-0025: the module's levels. Declared levels name each activity once, with Learn files
    /// checked like lessons; every activity is in a level or the checkpoint. Without `levels`,
    /// the whole lesson comes first, then each activity in file order.
    #[allow(clippy::too_many_arguments)]
    fn load_levels(
        &mut self,
        descriptor: &ModuleDescriptor,
        dir: &str,
        descriptor_path: &str,
        activities: &[Activity],
        assessment: Option<&Assessment>,
        (lesson_path, lesson): (&str, &str),
        manifest: &Manifest,
        datasets: &BTreeSet<String>,
    ) -> Vec<Level> {
        let Some(defs) = &descriptor.levels else {
            return activities
                .iter()
                .enumerate()
                .map(|(i, a)| Level {
                    primary_skill: None,
                    practice_rating: None,
                    activity: a.id.clone(),
                    learn_file: (i == 0).then(|| lesson_path.to_owned()),
                    learn_markdown: (i == 0).then(|| lesson.to_owned()),
                    story: None,
                })
                .collect();
        };
        let mut levels = Vec::with_capacity(defs.len());
        let mut seen = HashSet::new();
        for (i, def) in defs.iter().enumerate() {
            let pointer = format!("/levels/{i}");
            if let Some(skill) = &def.primary_skill
                && !descriptor.skills.contains(skill)
            {
                self.diags.error_at(
                    codes::UNKNOWN_REFERENCE,
                    descriptor_path,
                    format!("{pointer}/primary_skill"),
                    "Choose a skill taught by this module",
                );
            }
            match activities.iter().find(|a| a.id == def.activity) {
                None => self.diags.error_at(
                    codes::UNKNOWN_REFERENCE,
                    descriptor_path,
                    format!("{pointer}/activity"),
                    format!("activity `{}` does not exist in this module", def.activity),
                ),
                Some(_) if !seen.insert(def.activity.as_str()) => self.diags.error_at(
                    codes::DUPLICATE_ID,
                    descriptor_path,
                    format!("{pointer}/activity"),
                    format!("activity `{}` is in more than one level", def.activity),
                ),
                Some(_) => {}
            }
            let mut learn_file = None;
            let mut learn_markdown = None;
            if let Some(rel) = &def.learn
                && let Some(path) = self.module_path(dir, rel, descriptor_path)
            {
                if !path.ends_with(".md") {
                    self.diags.error_at(
                        codes::INVALID_PATH,
                        descriptor_path,
                        format!("{pointer}/learn"),
                        "Learn files must be Markdown (.md)",
                    );
                } else if let Some(text) = self.read_text(&path, limits::MAX_MARKDOWN_BYTES) {
                    let ctx = LessonContext {
                        root: &self.root,
                        tree: &self.tree,
                        file: &path,
                        module_dir: dir,
                        declared_features: &manifest.required_features,
                        datasets,
                    };
                    check_lesson(&text, &ctx, &mut self.usage, self.diags);
                    learn_markdown = Some(text);
                    learn_file = Some(path);
                }
            }
            levels.push(Level {
                primary_skill: def.primary_skill.clone(),
                practice_rating: def.practice_rating,
                activity: def.activity.clone(),
                learn_file,
                learn_markdown,
                story: def.story.clone(),
            });
        }
        let in_checkpoint: HashSet<&str> = assessment
            .map(|a| a.questions.iter().map(|q| q.activity_id.as_str()).collect())
            .unwrap_or_default();
        for activity in activities {
            if !seen.contains(activity.id.as_str()) && !in_checkpoint.contains(activity.id.as_str())
            {
                self.diags.error_at(
                    codes::UNKNOWN_REFERENCE,
                    descriptor_path,
                    "/levels".to_owned(),
                    format!(
                        "activity `{}` is in no level and not in the checkpoint, so learners can't reach it",
                        activity.id
                    ),
                );
            }
        }
        for (i, required) in descriptor.completion.required_activities.iter().enumerate() {
            if activities.iter().any(|a| &a.id == required) && !seen.contains(required.as_str()) {
                self.diags.error_at(
                    codes::UNKNOWN_REFERENCE,
                    descriptor_path,
                    format!("/completion/required_activities/{i}"),
                    format!("required activity `{required}` must be in a level"),
                );
            }
        }
        levels
    }

    /// ADR-0026: placement questions are quick, automatically checked activities of the modules
    /// they name, each used once.
    fn check_placement(&mut self, course: &Course, modules: &[Module], course_file: &str) {
        let Some(placement) = &course.placement else {
            return;
        };
        let mut seen = HashSet::new();
        for (i, q) in placement.questions.iter().enumerate() {
            let pointer = format!("/placement/questions/{i}");
            let Some(module) = modules.iter().find(|m| m.descriptor.id == q.module) else {
                self.diags.error_at(
                    codes::UNKNOWN_REFERENCE,
                    course_file,
                    format!("{pointer}/module"),
                    format!("module `{}` does not exist", q.module),
                );
                continue;
            };
            match module.activities.iter().find(|a| a.id == q.activity) {
                None => self.diags.error_at(
                    codes::UNKNOWN_REFERENCE,
                    course_file,
                    format!("{pointer}/activity"),
                    format!(
                        "activity `{}` does not exist in module `{}`",
                        q.activity, q.module
                    ),
                ),
                Some(a) if !PLACEMENT_TYPES.contains(&a.kind.as_str()) => self.diags.error_at(
                    codes::INCONSISTENT_ACTIVITY,
                    course_file,
                    format!("{pointer}/activity"),
                    format!(
                        "`{}` is a {} activity; placement questions must be one of: {}",
                        q.activity,
                        a.kind,
                        PLACEMENT_TYPES.join(", ")
                    ),
                ),
                Some(_) => {}
            }
            if !seen.insert((q.module.as_str(), q.activity.as_str())) {
                self.diags.error_at(
                    codes::DUPLICATE_ID,
                    course_file,
                    pointer,
                    format!("`{}` is in the placement test more than once", q.activity),
                );
            }
        }
    }

    /// Resolves a module-relative path from module.json into a content-relative one.
    fn module_path(&mut self, dir: &str, rel: &str, descriptor_path: &str) -> Option<String> {
        match path_safe::join(dir, rel) {
            Ok(joined) => Some(joined),
            Err(e) => {
                self.diags.error(
                    codes::INVALID_PATH,
                    Some(descriptor_path),
                    format!("`{rel}`: {e}"),
                );
                None
            }
        }
    }

    fn load_datasets(&mut self, dir: &str) -> BTreeSet<String> {
        let datasets_dir = format!("{dir}/datasets");
        let files: Vec<String> = self
            .tree
            .files_in(&datasets_dir)
            .into_iter()
            .map(str::to_owned)
            .collect();
        let mut names = BTreeSet::new();
        for file in files {
            let name = file.rsplit('/').next().unwrap_or_default();
            let Some(stem) = name.strip_suffix(".sql") else {
                self.diags.warning(
                    codes::INVALID_ASSET,
                    Some(&file),
                    "only `.sql` files are used from datasets/",
                );
                continue;
            };
            if !stem
                .chars()
                .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
                || stem.is_empty()
            {
                self.diags.error(
                    codes::INVALID_PATH,
                    Some(&file),
                    "dataset names use lowercase letters, digits, and hyphens",
                );
                continue;
            }
            if self.read_text(&file, limits::MAX_DATASET_BYTES).is_some() {
                names.insert(stem.to_owned());
            }
        }
        names
    }

    /// ADR-0058: extra exercises, one file for each skill. Only types that KGPractica can prove by
    /// running their solution are allowed.
    fn load_practice(
        &mut self,
        dir: &str,
        skills: &[String],
        taken: &HashSet<&str>,
        datasets: &BTreeSet<String>,
    ) -> Vec<Practice> {
        let files: Vec<String> = self
            .tree
            .files_in(&format!("{dir}/practice"))
            .into_iter()
            .map(str::to_owned)
            .collect();
        let mut out: Vec<Practice> = Vec::new();
        for file in files {
            let name = file.rsplit('/').next().unwrap_or_default();
            let Some(skill) = name
                .strip_suffix(".json")
                .filter(|s| skills.iter().any(|k| k == s))
                .map(str::to_owned)
            else {
                self.diags.error(
                    codes::UNKNOWN_REFERENCE,
                    Some(&file),
                    "a practice file is named after a skill that this module teaches",
                );
                continue;
            };
            let found = self
                .load_activities(&file, dir, datasets)
                .unwrap_or_default();
            if found.len() > limits::MAX_PRACTICE_PER_SKILL {
                self.diags.error(
                    codes::INCONSISTENT_ACTIVITY,
                    Some(&file),
                    format!(
                        "at most {} practice exercises for one skill",
                        limits::MAX_PRACTICE_PER_SKILL
                    ),
                );
            }
            for activity in found {
                if !PRACTICE_KINDS.contains(&activity.kind.as_str()) {
                    self.diags.error(
                        codes::INCONSISTENT_ACTIVITY,
                        Some(&file),
                        format!(
                            "`{}` is a `{}`; practice uses only {}",
                            activity.id,
                            activity.kind,
                            PRACTICE_KINDS.join(", ")
                        ),
                    );
                }
                if taken.contains(activity.id.as_str())
                    || out.iter().any(|p| p.activity.id == activity.id)
                {
                    self.diags.error(
                        codes::DUPLICATE_ID,
                        Some(&file),
                        format!("activity `{}` already exists in this module", activity.id),
                    );
                }
                out.push(Practice {
                    skill: skill.clone(),
                    activity,
                });
            }
        }
        out
    }

    fn load_activities(
        &mut self,
        rel: &str,
        dir: &str,
        datasets: &BTreeSet<String>,
    ) -> Option<Vec<Activity>> {
        let value = self.read_json(rel)?;
        if !schemas().validate("activities.schema.json", &value, rel, self.diags) {
            return None;
        }
        let ctx = ActivityContext {
            file: rel,
            module_dir: dir,
            datasets,
            project_language: self.project_language.as_deref(),
        };
        let mut seen = HashSet::new();
        let mut out = Vec::new();
        for (i, item) in value.as_array().into_iter().flatten().enumerate() {
            let id = item["id"].as_str().unwrap_or_default().to_owned();
            let kind = item["type"].as_str().unwrap_or_default().to_owned();
            let version = item["version"].as_u64().unwrap_or(0) as u32;
            if !seen.insert(id.clone()) {
                self.diags.error_at(
                    codes::DUPLICATE_ID,
                    rel,
                    format!("/{i}/id"),
                    format!("activity `{id}` is defined twice"),
                );
            }
            // ADR-0002: type/version map to the feature activity:<type>@<version>.
            self.usage
                .record(format!("activity:{kind}@{version}"), format!("{rel} /{i}"));
            let schema_name = format!("activities/{kind}.v{version}.schema.json");
            if !schemas().contains(&schema_name) {
                // Unsupported type/version: the feature check reports it with the identifier.
                continue;
            }
            if schemas().validate_at(&schema_name, item, rel, &format!("/{i}"), self.diags) {
                check_activity(i, item, &ctx, &mut self.usage, self.diags);
                out.push(Activity {
                    id,
                    kind,
                    version,
                    data: item.clone(),
                });
            }
        }
        Some(out)
    }

    /// ADR-0020: skill ids are unique, modules name only course skills, and every skill is
    /// taught somewhere (a warning: the course still loads).
    fn check_skills(&mut self, course: &Course, modules: &[Module], course_file: &str) {
        let mut ids = HashSet::new();
        for (i, skill) in course.skills.iter().enumerate() {
            if !ids.insert(skill.id.as_str()) {
                self.diags.error_at(
                    codes::DUPLICATE_ID,
                    course_file,
                    format!("/skills/{i}"),
                    format!("skill `{}` is listed twice", skill.id),
                );
            }
        }
        let mut taught = HashSet::new();
        for module in modules {
            let file = format!("{}/module.json", module.dir);
            for (i, skill) in module.descriptor.skills.iter().enumerate() {
                if ids.contains(skill.as_str()) {
                    taught.insert(skill.as_str());
                } else {
                    self.diags.error_at(
                        codes::UNKNOWN_REFERENCE,
                        &file,
                        format!("/skills/{i}"),
                        format!("skill `{skill}` is not listed in course.json"),
                    );
                }
            }
        }
        for (i, skill) in course.skills.iter().enumerate() {
            if !taught.contains(skill.id.as_str()) {
                self.diags.warning_at(
                    codes::SKILL_NOT_TAUGHT,
                    course_file,
                    format!("/skills/{i}"),
                    format!("no module teaches skill `{}`", skill.id),
                );
            }
        }
    }

    /// ADR-0022: project steps belong to the course project, are numbered 1..N without gaps in
    /// course order, and step 1 adds the entry file. In a `project` course every module is a
    /// milestone, so a module without a step gets a warning.
    fn check_project(&mut self, course: &Course, modules: &[Module], course_file: &str) {
        let mut ordered: Vec<&Module> = modules.iter().collect();
        ordered.sort_by_key(|m| m.descriptor.order);
        // (file, pointer, step number, file paths the step adds)
        let mut steps: Vec<(String, String, u64, Vec<String>)> = Vec::new();
        for module in ordered {
            let file = format!("{}/{}", module.dir, module.descriptor.activities_file);
            let mut module_steps = 0;
            for (i, activity) in module.activities.iter().enumerate() {
                if activity.kind != "project-step" {
                    continue;
                }
                module_steps += 1;
                let project = activity.data["project"].as_str().unwrap_or_default();
                match &course.project {
                    Some(p) if p.id == project => {}
                    Some(p) => self.diags.error_at(
                        codes::UNKNOWN_REFERENCE,
                        &file,
                        format!("/{i}/project"),
                        format!("the course project is `{}`, not `{project}`", p.id),
                    ),
                    None => self.diags.error_at(
                        codes::UNKNOWN_REFERENCE,
                        &file,
                        format!("/{i}/project"),
                        "course.json has no `project` for this step",
                    ),
                }
                let paths = activity.data["files"]
                    .as_object()
                    .map(|f| f.keys().cloned().collect())
                    .unwrap_or_default();
                steps.push((
                    file.clone(),
                    format!("/{i}/step"),
                    activity.data["step"].as_u64().unwrap_or(0),
                    paths,
                ));
            }
            if course.kind == CourseKind::Project && module_steps == 0 {
                self.diags.warning(
                    codes::PROJECT_STEPS,
                    Some(&file),
                    format!(
                        "module `{}` has no project step; in a project course every module should move the project on",
                        module.descriptor.id
                    ),
                );
            }
        }
        let Some(project) = &course.project else {
            return;
        };
        if project.web_app.is_some() && project.language != "python" {
            self.diags.error_at(
                codes::PROJECT_STEPS,
                course_file,
                "/project/web_app".to_owned(),
                "`web_app` is for Python projects",
            );
        }
        if steps.is_empty() {
            self.diags.error(
                codes::PROJECT_STEPS,
                Some(course_file),
                "the project has no steps: add `project-step` activities to the modules",
            );
            return;
        }
        let mut last = 0;
        for (file, pointer, step, paths) in &steps {
            if *step != last + 1 {
                self.diags.error_at(
                    codes::PROJECT_STEPS,
                    file,
                    pointer.clone(),
                    format!(
                        "project steps must be numbered 1, 2, 3… in course order; expected step {}, found {step}",
                        last + 1
                    ),
                );
            }
            if *step == 1 && !paths.contains(&project.entry) {
                self.diags.error_at(
                    codes::PROJECT_STEPS,
                    file,
                    pointer.clone(),
                    format!(
                        "step 1 must add the project's entry file `{}` in `files`",
                        project.entry
                    ),
                );
            }
            last = *step;
        }
    }

    /// ADR-0023: `requirements.txt` lists the course's Python packages, pinned and hashed.
    fn check_requirements(&mut self) {
        use super::requirements::{self as req, REQUIREMENTS_FILE};
        if self.tree.size_of(REQUIREMENTS_FILE).is_none() {
            return;
        }
        let Some(text) = self.read_text(REQUIREMENTS_FILE, req::MAX_REQUIREMENTS_BYTES) else {
            return;
        };
        match req::parse(&text) {
            Ok(list) if !list.is_empty() => {
                self.usage
                    .record(req::PACKAGES_FEATURE, REQUIREMENTS_FILE.to_owned());
            }
            Ok(_) => {}
            Err(errors) => {
                for e in errors {
                    self.diags.error_at(
                        codes::REQUIREMENTS,
                        REQUIREMENTS_FILE,
                        format!("line {}", e.line),
                        e.message,
                    );
                }
            }
        }
    }

    fn check_prerequisites(
        &mut self,
        modules: &[Module],
        ids: &HashSet<String>,
        course_file: &str,
    ) {
        let graph: BTreeMap<&str, Vec<&str>> = modules
            .iter()
            .map(|m| {
                (
                    m.descriptor.id.as_str(),
                    m.descriptor
                        .prerequisites
                        .iter()
                        .map(String::as_str)
                        .collect(),
                )
            })
            .collect();
        for module in modules {
            let file = format!("{}/module.json", module.dir);
            for (i, prereq) in module.descriptor.prerequisites.iter().enumerate() {
                if prereq == &module.descriptor.id {
                    self.diags.error_at(
                        codes::PREREQUISITE_CYCLE,
                        &file,
                        format!("/prerequisites/{i}"),
                        "a module cannot require itself",
                    );
                } else if !ids.contains(prereq) {
                    self.diags.error_at(
                        codes::UNKNOWN_REFERENCE,
                        &file,
                        format!("/prerequisites/{i}"),
                        format!("module `{prereq}` does not exist in this course"),
                    );
                }
            }
        }
        // Cycle detection: depth-first search with colors.
        let mut state: HashMap<&str, u8> = HashMap::new(); // 1 = visiting, 2 = done
        fn visit<'g>(
            n: &'g str,
            g: &BTreeMap<&'g str, Vec<&'g str>>,
            s: &mut HashMap<&'g str, u8>,
        ) -> bool {
            match s.get(n) {
                Some(1) => return true,
                Some(2) => return false,
                _ => {}
            }
            s.insert(n, 1);
            for next in g.get(n).into_iter().flatten() {
                if *next != n && g.contains_key(next) && visit(next, g, s) {
                    return true;
                }
            }
            s.insert(n, 2);
            false
        }
        for node in graph.keys() {
            if visit(node, &graph, &mut state) {
                self.diags.error(
                    codes::PREREQUISITE_CYCLE,
                    Some(course_file),
                    "module prerequisites form a cycle",
                );
                break;
            }
        }
    }
}
