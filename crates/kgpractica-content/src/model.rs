//! Immutable course model built after validation succeeds. Activity bodies stay as validated
//! JSON; typed views are added by the renderers' service layer (Phase 5/6).

use std::path::PathBuf;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::schedule::Schedule;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Manifest {
    pub schema_version: String,
    pub content_id: String,
    pub content_version: String,
    pub minimum_app_version: String,
    pub required_features: Vec<String>,
    pub course_file: String,
    #[serde(default)]
    pub trainer_recipients: Vec<String>,
    #[serde(default)]
    pub protect_submissions: bool,
    /// Short code in the learner's fork name, `<register number>_<project code>` (ADR-0021).
    #[serde(default)]
    pub project_code: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModuleRef {
    pub id: String,
    pub path: String,
    pub order: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Course {
    pub id: String,
    pub title: String,
    pub description: String,
    pub subject: String,
    pub language: String,
    pub version: String,
    pub modules: Vec<ModuleRef>,
    /// What the learner can do after the course (ADR-0020).
    #[serde(default)]
    pub outcome: Option<String>,
    #[serde(default)]
    pub skills: Vec<Skill>,
    /// The guided project (ADR-0022).
    #[serde(default)]
    pub project: Option<Project>,
    /// The optional placement test (ADR-0026).
    #[serde(default)]
    pub placement: Option<Placement>,
    /// A `project` course is built around its project; each module is a milestone (ADR-0022).
    #[serde(default)]
    pub kind: CourseKind,
    /// Modules open by themselves at set times (ADR-0060).
    #[serde(default)]
    pub schedule: Option<Schedule>,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CourseKind {
    #[default]
    Modules,
    Project,
}

/// The course's guided project. Its steps are `project-step` activities in the modules.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Project {
    pub id: String,
    pub title: String,
    pub summary: String,
    #[serde(default)]
    pub result: Option<String>,
    /// `python` or `c`.
    pub language: String,
    /// The file that runs, relative to the project folder.
    pub entry: String,
    /// Python web projects: the WSGI app's name in the entry file, which turns on Preview.
    #[serde(default)]
    pub web_app: Option<String>,
}

/// One skill of the course outcome, e.g. "I can repeat steps with a loop" (ADR-0020).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Skill {
    pub id: String,
    pub title: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Completion {
    pub minimum_assessment_score: u8,
    pub required_activities: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModuleDescriptor {
    pub id: String,
    pub title: String,
    pub description: String,
    pub order: u32,
    pub estimated_minutes: u32,
    pub xp_reward: u32,
    pub difficulty: String,
    pub learning_objectives: Vec<String>,
    pub prerequisites: Vec<String>,
    /// Course skills this module teaches (ADR-0020).
    #[serde(default)]
    pub skills: Vec<String>,
    /// The module's levels, in order (ADR-0025). `None`: the whole lesson, then each activity.
    #[serde(default)]
    pub levels: Option<Vec<LevelDef>>,
    pub lesson_file: String,
    pub activities_file: String,
    pub assessment_file: String,
    pub completion: Completion,
}

/// One level as module.json declares it.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LevelDef {
    #[serde(default)]
    pub primary_skill: Option<String>,
    #[serde(default)]
    pub practice_rating: Option<u32>,
    pub activity: String,
    #[serde(default)]
    pub learn: Option<String>,
    #[serde(default)]
    pub story: Option<Story>,
}

/// The short scenario a level opens with.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Story {
    pub title: String,
    pub scenario: String,
    #[serde(default)]
    pub context: Option<String>,
    pub task: String,
}

/// A resolved level: its task, Learn card and story.
#[derive(Debug, Clone, Serialize)]
pub struct Level {
    pub primary_skill: Option<String>,
    pub practice_rating: Option<u32>,
    pub activity: String,
    /// Content-relative Learn file, and its Markdown.
    pub learn_file: Option<String>,
    pub learn_markdown: Option<String>,
    pub story: Option<Story>,
}

/// The course's placement test (ADR-0026).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Placement {
    pub questions: Vec<PlacementQuestion>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlacementQuestion {
    pub module: String,
    pub activity: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AssessmentQuestion {
    pub activity_id: String,
    pub points: u32,
    pub required: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Assessment {
    pub id: String,
    pub title: String,
    pub description: String,
    pub passing_score: u8,
    pub attempt_limit: Option<u32>,
    #[serde(default)]
    pub time_limit_minutes: Option<u32>,
    pub shuffle_questions: bool,
    pub questions: Vec<AssessmentQuestion>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Activity {
    pub id: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub version: u32,
    /// The full validated activity document.
    pub data: Value,
}

/// An extra exercise for students who miss a skill (ADR-0058). It is no level and counts for nothing.
#[derive(Debug, Clone, Serialize)]
pub struct Practice {
    pub skill: String,
    pub activity: Activity,
}

#[derive(Debug, Clone, Serialize)]
pub struct Module {
    pub descriptor: ModuleDescriptor,
    /// Content-relative module directory.
    pub dir: String,
    pub lesson_file: String,
    pub lesson_markdown: String,
    pub activities: Vec<Activity>,
    /// From `practice/<skill>.json`, easiest first within a skill.
    pub practice: Vec<Practice>,
    /// The levels in order (ADR-0025), resolved from `levels` or from the activities.
    pub levels: Vec<Level>,
    pub assessment: Assessment,
    /// Dataset names available to SQL activities and blocks (`datasets/<name>.sql`).
    pub datasets: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct CourseModel {
    #[serde(skip)]
    pub root: PathBuf,
    pub manifest: Manifest,
    pub course: Course,
    pub modules: Vec<Module>,
}
