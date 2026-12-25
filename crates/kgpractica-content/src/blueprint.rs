//! The outline of a course that is being written (ADR-0042, ADR-0045). It is private to the
//! teacher and comes from an AI or a text editor, so it is checked before anything uses it.

use std::collections::{HashMap, HashSet};
use std::sync::OnceLock;

use jsonschema::Validator;
use serde::Deserialize;
use serde_json::Value;

use super::schema::truncate;

const SCHEMA: &str =
    include_str!("../../../skills/create-kgpractica-course/references/blueprint.schema.json");
const MAX_PROBLEMS: usize = 30;
const HANDS_ON: &[&str] = &[
    "code-editor",
    "debugging",
    "project-step",
    "sql-query",
    "regex",
    "tdd",
    "practical-task",
];
const PLACEMENT: &[&str] = &[
    "multiple-choice",
    "multi-select",
    "predict-output",
    "fill-blanks",
    "matching",
    "ordering",
];

#[derive(Debug, Clone, Deserialize)]
pub struct Blueprint {
    pub course: CourseInfo,
    pub skills: Vec<Skill>,
    #[serde(default)]
    pub project: Option<Project>,
    pub modules: Vec<ModulePlan>,
    pub placement: Vec<PlacementRef>,
    pub syllabus: Vec<Topic>,
    pub assumptions: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct CourseInfo {
    pub id: String,
    pub title: String,
    pub description: String,
    pub subject: String,
    pub language: String,
    pub outcome: String,
    pub style: String,
    pub packages: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct Skill {
    pub id: String,
    pub title: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct Project {
    pub id: String,
    pub title: String,
    pub summary: String,
    pub language: String,
    pub entry: String,
    #[serde(default)]
    pub web_app: Option<String>,
    pub steps: Vec<ProjectStep>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ProjectStep {
    pub step: u32,
    pub module: String,
    pub title: String,
    pub result: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ModulePlan {
    pub id: String,
    pub title: String,
    pub order: u32,
    pub minutes: u32,
    pub difficulty: String,
    pub prerequisites: Vec<String>,
    pub skills: Vec<String>,
    pub objectives: Vec<String>,
    pub situation: String,
    pub sections: Vec<SectionPlan>,
    pub levels: Vec<TaskPlan>,
    pub lab: String,
    pub checkpoint: Vec<TaskPlan>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct SectionPlan {
    pub title: String,
    /// The kind of visual, such as `lab`.
    #[serde(default)]
    pub visual: String,
    /// What it explains for the first time in the course.
    #[serde(default)]
    pub introduces: Vec<String>,
}

/// A level, or a checkpoint task (which has no rating).
#[derive(Debug, Clone, Deserialize)]
pub struct TaskPlan {
    pub activity: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub skill: String,
    #[serde(default)]
    pub rating: Option<u32>,
    pub idea: String,
}

impl TaskPlan {
    pub fn hands_on(&self) -> bool {
        HANDS_ON.contains(&self.kind.as_str())
    }
}

#[derive(Debug, Clone, Deserialize)]
pub struct PlacementRef {
    pub module: String,
    pub activity: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct Topic {
    pub topic: String,
    #[serde(default)]
    pub module: Option<String>,
    #[serde(default)]
    pub left_out_because: Option<String>,
}

fn validator() -> &'static Validator {
    static V: OnceLock<Validator> = OnceLock::new();
    V.get_or_init(|| {
        let schema = serde_json::from_str(SCHEMA).expect("the blueprint schema is JSON");
        jsonschema::options()
            .offline()
            .build(&schema)
            .expect("the blueprint schema compiles")
    })
}

/// Reads an outline. The problems are written for the AI or teacher who has to correct them.
pub fn parse(text: &str) -> Result<Blueprint, Vec<String>> {
    let value: Value = serde_json::from_str(text)
        .map_err(|e| vec![format!("The outline is not valid JSON: {e}")])?;
    let mut problems: Vec<String> = validator()
        .iter_errors(&value)
        .take(MAX_PROBLEMS)
        .map(|e| format!("{}: {}", e.instance_path(), truncate(&e.to_string(), 300)))
        .collect();
    if !problems.is_empty() {
        return Err(problems);
    }
    let plan: Blueprint = serde_json::from_value(value)
        .map_err(|e| vec![format!("The outline has an unexpected shape: {e}")])?;
    problems = rules(&plan);
    problems.truncate(MAX_PROBLEMS);
    if problems.is_empty() {
        Ok(plan)
    } else {
        Err(problems)
    }
}

/// A word in the form in which two spellings are the same: "Pixels" and "pixel".
pub fn term(word: &str) -> String {
    let word = word
        .trim_matches(|c: char| !c.is_alphanumeric() && c != ')')
        .to_lowercase();
    match word.strip_suffix('s') {
        Some(one) if one.len() > 2 && !one.ends_with('s') => one.to_owned(),
        _ => word,
    }
}

/// What the schema cannot say. A mistake here would break every module written from the outline.
fn rules(plan: &Blueprint) -> Vec<String> {
    let mut out = Vec::new();
    let skills: HashSet<&str> = plan.skills.iter().map(|s| s.id.as_str()).collect();
    if skills.len() != plan.skills.len() {
        out.push("Two skills have the same ID.".to_owned());
    }
    let mut modules: HashMap<&str, &ModulePlan> = HashMap::new();
    let mut tasks: HashSet<&str> = HashSet::new();
    let mut explained: HashMap<String, &str> = HashMap::new();
    for (i, m) in plan.modules.iter().enumerate() {
        let id = &m.id;
        if usize::try_from(m.order) != Ok(i + 1) {
            out.push(format!("Module `{id}` must have \"order\": {}.", i + 1));
        }
        // The ID becomes a folder name.
        if !id.starts_with(&format!("m{}-", i + 1)) {
            out.push(format!(
                "The ID of module `{id}` must start with `m{}-`.",
                i + 1
            ));
        }
        for word in m.sections.iter().flat_map(|s| &s.introduces) {
            if let Some(first) = explained.insert(term(word), id) {
                out.push(format!(
                    "“{word}” is under `introduces` in module `{first}` and again in module `{id}`. Introduce it once, where it is needed first. Later sections only use it."
                ));
            }
        }
        for p in &m.prerequisites {
            if !modules.contains_key(p.as_str()) {
                out.push(format!(
                    "Module `{id}` needs `{p}`, which is not an earlier module."
                ));
            }
        }
        for s in &m.skills {
            if !skills.contains(s.as_str()) {
                out.push(format!(
                    "Module `{id}` uses the skill `{s}`, which is not in `skills`."
                ));
            }
        }
        for t in m.levels.iter().chain(&m.checkpoint) {
            if !tasks.insert(&t.activity) {
                out.push(format!("The task ID `{}` is used twice.", t.activity));
            }
            if !m.skills.contains(&t.skill) {
                out.push(format!(
                    "Task `{}` has the skill `{}`, which is not one of module `{id}`'s skills.",
                    t.activity, t.skill
                ));
            }
        }
        for t in m.checkpoint.iter().filter(|t| t.kind == "project-step") {
            out.push(format!(
                "Checkpoint task `{}` must not be a project-step.",
                t.activity
            ));
        }
        if !m.levels.iter().any(|t| t.activity == m.lab) {
            out.push(format!(
                "`lab` of module `{id}` must be the ID of one of its levels."
            ));
        }
        let hands_on = m.levels.iter().filter(|t| t.hands_on()).count();
        if hands_on * 3 < m.levels.len() * 2 {
            out.push(format!(
                "Only {hands_on} of {} levels in module `{id}` are hands-on. At least two thirds must be.",
                m.levels.len()
            ));
        }
        let steps = plan
            .project
            .as_ref()
            .map_or(0, |p| p.steps.iter().filter(|s| s.module == *id).count());
        let step_levels = m.levels.iter().filter(|t| t.kind == "project-step").count();
        if steps != step_levels {
            out.push(format!(
                "Module `{id}` has {step_levels} project-step levels but {steps} project steps. They must match."
            ));
        }
        modules.insert(id, m);
    }
    for s in &plan.skills {
        if !plan.modules.iter().any(|m| m.skills.contains(&s.id)) {
            out.push(format!("No module teaches the skill `{}`.", s.id));
        }
    }
    if plan.course.style == "project" && plan.project.is_none() {
        out.push("A course with the style `project` needs a `project`.".to_owned());
    }
    if let Some(project) = &plan.project {
        let mut last = 0;
        for (i, s) in project.steps.iter().enumerate() {
            if usize::try_from(s.step) != Ok(i + 1) {
                out.push(format!(
                    "Project step {} must have \"step\": {}.",
                    i + 1,
                    i + 1
                ));
            }
            match modules.get(s.module.as_str()) {
                None => out.push(format!(
                    "Project step {} names the unknown module `{}`.",
                    s.step, s.module
                )),
                Some(m) if m.order < last => out.push(format!(
                    "Project step {} belongs to an earlier module than the step before it.",
                    s.step
                )),
                Some(m) => last = m.order,
            }
        }
    }
    for p in &plan.placement {
        let level = modules
            .get(p.module.as_str())
            .and_then(|m| m.levels.iter().find(|t| t.activity == p.activity));
        if !level.is_some_and(|t| PLACEMENT.contains(&t.kind.as_str())) {
            out.push(format!(
                "Placement question `{}` must be a quick level of module `{}`.",
                p.activity, p.module
            ));
        }
    }
    for t in &plan.syllabus {
        if let Some(m) = t.module.as_deref().filter(|m| !modules.contains_key(m)) {
            out.push(format!(
                "The topic “{}” names the unknown module `{m}`.",
                t.topic
            ));
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn outline() -> Value {
        json!({
            "format": "kgpractica-blueprint-v1",
            "course": {"id": "c", "title": "C", "description": "d", "subject": "s", "language": "en",
                "audience": "a", "outcome": "o", "style": "project", "runtimes": ["python"], "packages": []},
            "skills": [{"id": "s1", "title": "I can"}],
            "project": {"id": "p", "title": "P", "summary": "s", "language": "python", "entry": "main.py",
                "steps": [{"step": 1, "module": "m1-a", "title": "t", "result": "r"}]},
            "modules": [{"id": "m1-a", "title": "A", "order": 1, "minutes": 60, "difficulty": "beginner",
                "prerequisites": [], "skills": ["s1"], "objectives": ["o"], "situation": "x",
                "sections": [{"title": "t", "idea": "i", "visual": "sort", "student_does": "d"}],
                "levels": [
                    {"activity": "m1-q", "type": "ordering", "skill": "s1", "rating": 900, "idea": "i"},
                    {"activity": "m1-code", "type": "code-editor", "skill": "s1", "rating": 900, "idea": "i"},
                    {"activity": "m1-step", "type": "project-step", "skill": "s1", "rating": 900, "idea": "i"}],
                "lab": "m1-code",
                "checkpoint": [{"activity": "m1-check-a", "type": "debugging", "skill": "s1", "idea": "i"}]}],
            "placement": [{"module": "m1-a", "activity": "m1-q"}],
            "syllabus": [{"topic": "t", "module": "m1-a"}],
            "assumptions": []
        })
    }

    #[test]
    fn a_sound_outline_is_read() {
        let plan = parse(&outline().to_string()).unwrap();
        assert_eq!(plan.modules[0].levels.len(), 3);
    }

    #[test]
    fn a_word_is_introduced_only_once() {
        let mut plan = outline();
        let section = |words: Value| json!({"title": "t", "idea": "i", "visual": "sort", "student_does": "d", "introduces": words});
        plan["modules"][0]["sections"] =
            json!([section(json!(["Pixel", "int()"])), section(json!(["mask"]))]);
        assert!(parse(&plan.to_string()).is_ok());
        plan["modules"][0]["sections"][1] = section(json!(["pixels"]));
        let problems = parse(&plan.to_string()).unwrap_err();
        assert_eq!(problems.len(), 1);
        assert!(problems[0].contains("“pixels”"), "{problems:?}");
    }

    #[test]
    fn each_mistake_is_named() {
        for (pointer, value, expected) in [
            ("/modules/0/id", json!("../evil"), "/modules/0/id"),
            ("/modules/0/id", json!("con"), "must start with `m1-`"),
            ("/modules/0/order", json!(2), "\"order\": 1"),
            ("/modules/0/lab", json!("nope"), "`lab`"),
            (
                "/modules/0/prerequisites",
                json!(["m2-b"]),
                "not an earlier module",
            ),
            ("/modules/0/levels/1/activity", json!("m1-q"), "used twice"),
            ("/modules/0/levels/1/skill", json!("s9"), "`s9`"),
            ("/modules/0/levels/1/type", json!("matching"), "hands-on"),
            (
                "/modules/0/checkpoint/0/type",
                json!("project-step"),
                "must not be a project-step",
            ),
            (
                "/project/steps",
                json!([{"step": 2, "module": "m1-a", "title": "t", "result": "r"}]),
                "\"step\": 1",
            ),
            (
                "/project/steps/0/module",
                json!("m7-x"),
                "unknown module `m7-x`",
            ),
            ("/placement/0/activity", json!("m1-code"), "quick level"),
            ("/syllabus/0/module", json!("m7-x"), "unknown module"),
            ("/skills/0/id", json!("other"), "No module teaches"),
        ] {
            let mut v = outline();
            *v.pointer_mut(pointer).unwrap() = value;
            let problems = parse(&v.to_string()).unwrap_err().join("\n");
            assert!(problems.contains(expected), "{pointer}: {problems}");
        }
        assert!(parse("{ broken").unwrap_err()[0].contains("not valid JSON"));
    }
}
