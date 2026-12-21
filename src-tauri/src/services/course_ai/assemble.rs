//! The files that follow from the outline alone: `course.json`, `manifest.json`, the README and
//! the changelog. The app writes them itself, in the formats of the template's `guide/files.md`.

use std::collections::BTreeSet;

use kgpractica_content::blueprint::{Blueprint, ModulePlan};
use serde_json::{Value, json};

use crate::services::authoring::template;

pub fn pretty(value: &Value) -> String {
    serde_json::to_string_pretty(value).unwrap_or_default() + "\n"
}

/// A stand-in until the real `module.json` is written.
pub fn module_json(m: &ModulePlan) -> Value {
    let levels: Vec<Value> = m
        .levels
        .iter()
        .map(|t| {
            json!({
                "activity": t.activity,
                "primary_skill": t.skill,
                "practice_rating": t.rating.unwrap_or(1000),
            })
        })
        .collect();
    let hands_on: Vec<&String> = m
        .levels
        .iter()
        .filter(|t| t.hands_on())
        .map(|t| &t.activity)
        .collect();
    json!({
        "id": m.id,
        "title": m.title,
        "description": m.situation,
        "order": m.order,
        "estimated_minutes": m.minutes,
        "xp_reward": 100,
        "difficulty": m.difficulty,
        "learning_objectives": m.objectives,
        "skills": m.skills,
        "prerequisites": m.prerequisites,
        "levels": levels,
        "lesson_file": "lesson.md",
        "activities_file": "activities.json",
        "assessment_file": "assessment.json",
        "completion": { "minimum_assessment_score": 60, "required_activities": hands_on },
    })
}

/// `modules` are the ones that exist so far; skills and placement questions follow them.
pub fn course_json(plan: &Blueprint, modules: &[&ModulePlan]) -> Value {
    let c = &plan.course;
    let taught: BTreeSet<&String> = modules.iter().flat_map(|m| &m.skills).collect();
    let skills: Vec<Value> = plan
        .skills
        .iter()
        .filter(|s| taught.contains(&s.id))
        .map(|s| json!({ "id": s.id, "title": s.title }))
        .collect();
    let list: Vec<Value> = modules
        .iter()
        .map(|m| json!({ "id": m.id, "path": format!("modules/{}", m.id), "order": m.order }))
        .collect();
    let mut out = json!({
        "id": c.id,
        "title": c.title,
        "description": c.description,
        "subject": c.subject,
        "language": c.language,
        "version": "1.0.0",
        "outcome": c.outcome,
        "skills": skills,
        "modules": list,
    });
    if let Some(p) = &plan.project {
        out["project"] = json!({
            "id": p.id,
            "title": p.title,
            "summary": p.summary,
            "language": p.language,
            "entry": p.entry,
        });
        if let Some(app) = &p.web_app {
            out["project"]["web_app"] = json!(app);
        }
        if let Some(last) = p.steps.last() {
            out["project"]["result"] = json!(last.result);
        }
        if c.style == "project" {
            out["kind"] = json!("project");
        }
    }
    let placement: Vec<Value> = plan
        .placement
        .iter()
        .filter(|p| modules.iter().any(|m| m.id == p.module))
        .map(|p| json!({ "module": p.module, "activity": p.activity }))
        .collect();
    if !placement.is_empty() {
        out["placement"] = json!({ "questions": placement });
    }
    out
}

pub fn manifest_json(plan: &Blueprint, features: &[String]) -> Value {
    let id = &plan.course.id;
    let mut out = json!({
        "schema_version": "1.0",
        "content_id": id,
        "content_version": "1.0.0",
        "minimum_app_version": "0.6.0",
        "required_features": features,
        "course_file": "course.json",
    });
    let code: String = id.chars().take(20).collect();
    let code = code.trim_end_matches('-');
    if code.len() >= 2 {
        out["project_code"] = json!(code);
    }
    out
}

/// Text inside a Markdown line or table cell.
fn cell(text: &str) -> String {
    text.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .replace('|', "\\|")
}

pub fn readme(plan: &Blueprint) -> String {
    let rows: String = plan
        .modules
        .iter()
        .map(|m| {
            let topics: Vec<String> = m.sections.iter().map(|s| cell(&s.title)).collect();
            let steps: Vec<String> = plan
                .project
                .iter()
                .flat_map(|p| &p.steps)
                .filter(|s| s.module == m.id)
                .map(|s| cell(&s.title))
                .collect();
            format!(
                "| {} | {} | {} |\n",
                cell(&m.title),
                topics.join(", "),
                steps.join(", ")
            )
        })
        .collect();
    let c = &plan.course;
    template("course/README.md")
        .replacen("REPLACE_ME: course title", &cell(&c.title), 1)
        .replacen(
            "REPLACE_ME: two sentences about what students build or learn, and for whom.",
            &cell(&c.description),
            1,
        )
        .replacen("REPLACE_ME\n", &format!("{}\n", cell(&c.outcome)), 1)
        .replacen("| REPLACE_ME | | |\n", &rows, 1)
}

pub fn changelog(plan: &Blueprint) -> String {
    let lines: String = plan
        .modules
        .iter()
        .map(|m| format!("- {}\n", cell(&m.title)))
        .collect();
    format!("# Changelog\n\n## 1.0.0\n\n{lines}")
}
