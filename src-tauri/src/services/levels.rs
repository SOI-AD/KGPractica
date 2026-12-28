//! The level-by-level course path (ADR-0025) and the placement test (ADR-0026).
//!
//! A module is a stage of levels. Each level is one task, with an optional short Learn card and
//! story. Levels open one at a time: a level is done when its task is passed (ADR-0007), and the
//! checkpoint opens when every level is done. A placement test can open earlier modules fully;
//! they still need their checkpoint to count as complete.

use std::collections::BTreeSet;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use ts_rs::TS;

use kgpractica_content::loader::PLACEMENT_TYPES;
use kgpractica_content::model::{CourseModel, Module};
use kgpractica_domain::params::Params;
use kgpractica_domain::scoring;
use kgpractica_store::Store;
use kgpractica_store::placements::PlacementRecord;

use crate::clock;
use crate::error::{AppError, AppResult, ErrorCode};
use crate::services::activities::{self, find_activity, learner_view, random_seed};
use crate::services::lessons;
use crate::services::progression::{self, ModuleProgress};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum LevelState {
    /// Passed; can be replayed.
    Done,
    /// The next level to do.
    Current,
    /// Open, not passed: in a placed-out or completed module.
    Open,
    Locked,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct LevelSummary {
    /// 1-based position in the module.
    pub number: u32,
    pub activity_id: String,
    /// The activity's own title, if it has one.
    pub title: Option<String>,
    /// The activity type, for its label.
    pub kind: String,
    pub state: LevelState,
    pub has_story: bool,
    pub has_learn: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum CheckpointState {
    Locked,
    Open,
    Passed,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct CheckpointSummary {
    pub state: CheckpointState,
    pub best_percent: Option<u32>,
    pub minimum_percent: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct PathModule {
    pub module_id: String,
    pub title: String,
    pub description: String,
    pub estimated_minutes: u32,
    pub unlocked: bool,
    pub waiting_for: Vec<String>,
    /// When the course's schedule opens it, while it has not (ADR-0060).
    pub opens_at: Option<String>,
    /// Opened by the placement test: every level and the checkpoint are open.
    pub placed_out: bool,
    pub complete: bool,
    pub mastered: bool,
    pub levels: Vec<LevelSummary>,
    /// `None` when the module has no checkpoint.
    pub checkpoint: Option<CheckpointSummary>,
}

/// Where the learner is on the path.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(tag = "kind", rename_all = "snake_case")]
#[ts(export)]
pub enum PathPosition {
    Level {
        module_id: String,
        module_title: String,
        activity_id: String,
        number: u32,
    },
    Checkpoint {
        module_id: String,
        module_title: String,
    },
    /// Everything open is finished; the schedule opens this module next (ADR-0060).
    Waiting {
        module_id: String,
        module_title: String,
        opens_at: String,
    },
    Done,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct PlacementStatus {
    /// The course has a placement test.
    pub available: bool,
    /// Offered now: not taken yet, and nothing in the course started.
    pub offered: bool,
    pub taken: bool,
    pub question_count: u32,
    /// Where the test placed the learner, once taken.
    pub placed_module_title: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct CoursePath {
    pub modules: Vec<PathModule>,
    pub current: PathPosition,
    pub placement: PlacementStatus,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct LevelStory {
    pub title: String,
    pub scenario: String,
    pub context: Option<String>,
    pub task: String,
}

/// A level's story and Learn card.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct LevelCard {
    pub module_id: String,
    pub activity_id: String,
    pub number: u32,
    pub count: u32,
    pub story: Option<LevelStory>,
    pub learn_markdown: Option<String>,
    /// Content-relative, for links inside the Learn card.
    pub learn_file: Option<String>,
}

fn activity_title(data: &Value) -> Option<String> {
    data.get("title")
        .and_then(Value::as_str)
        .filter(|t| !t.trim().is_empty())
        .map(str::to_owned)
}

pub(crate) fn modules_in_order(model: &CourseModel) -> Vec<&Module> {
    let mut modules: Vec<&Module> = model.modules.iter().collect();
    modules.sort_by_key(|m| m.descriptor.order);
    modules
}

/// Modules the placement test opened: those before the placed module, in course order.
pub fn placed_out(store: &Store, model: &CourseModel) -> AppResult<BTreeSet<String>> {
    let Some(record) = store.placement(&model.manifest.content_id)? else {
        return Ok(BTreeSet::new());
    };
    Ok(modules_in_order(model)
        .into_iter()
        .map(|m| m.descriptor.id.clone())
        .take_while(|id| record.placed_module.as_deref() != Some(id.as_str()))
        .collect())
}

fn path_module(
    store: &Store,
    model: &CourseModel,
    module: &Module,
    progress: &ModuleProgress,
    placed: bool,
) -> AppResult<PathModule> {
    let ids: Vec<&str> = module.levels.iter().map(|l| l.activity.as_str()).collect();
    let passed: Vec<bool> = store
        .activity_progress(
            &model.manifest.content_id,
            &module.descriptor.id,
            &ids,
            &Params::default(),
        )?
        .iter()
        .map(|p| p.passed)
        .collect();
    let preview = super::authoring::is_preview(store)?;
    let free = placed || progress.complete || preview;
    let first_open = passed.iter().position(|p| !p);
    let levels = module
        .levels
        .iter()
        .enumerate()
        .map(|(i, level)| {
            let activity = module.activities.iter().find(|a| a.id == level.activity);
            let done = passed.get(i).copied().unwrap_or(false);
            let state = if !progress.unlocked {
                LevelState::Locked
            } else if done {
                LevelState::Done
            } else if free && !(preview && first_open == Some(i)) {
                LevelState::Open
            } else if first_open == Some(i) {
                LevelState::Current
            } else {
                LevelState::Locked
            };
            LevelSummary {
                number: i as u32 + 1,
                activity_id: level.activity.clone(),
                title: activity.and_then(|a| activity_title(&a.data)),
                kind: activity.map(|a| a.kind.clone()).unwrap_or_default(),
                state,
                has_story: level.story.is_some(),
                has_learn: level.learn_markdown.is_some(),
            }
        })
        .collect::<Vec<_>>();
    let all_done = first_open.is_none();
    let checkpoint = progress.has_assessment.then(|| {
        let passed = progress
            .best_assessment_percent
            .is_some_and(|p| p >= progress.minimum_assessment_percent);
        CheckpointSummary {
            state: if !progress.unlocked {
                CheckpointState::Locked
            } else if passed {
                CheckpointState::Passed
            } else if all_done || free {
                CheckpointState::Open
            } else {
                CheckpointState::Locked
            },
            best_percent: progress.best_assessment_percent,
            minimum_percent: progress.minimum_assessment_percent,
        }
    });
    Ok(PathModule {
        module_id: module.descriptor.id.clone(),
        title: module.descriptor.title.clone(),
        description: module.descriptor.description.clone(),
        estimated_minutes: module.descriptor.estimated_minutes,
        unlocked: progress.unlocked,
        waiting_for: progress.waiting_for.clone(),
        opens_at: progress.opens_at.clone(),
        placed_out: placed,
        complete: progress.complete,
        mastered: progress.mastered,
        levels,
        checkpoint,
    })
}

/// The next thing to do: the first unfinished, open module's current level or checkpoint.
fn current(modules: &[PathModule]) -> PathPosition {
    for m in modules.iter().filter(|m| m.unlocked && !m.complete) {
        let next = m
            .levels
            .iter()
            .find(|l| matches!(l.state, LevelState::Current))
            .or_else(|| {
                // Placed out: the first level not passed yet, unless the checkpoint is next.
                m.levels
                    .iter()
                    .find(|l| matches!(l.state, LevelState::Open))
                    .filter(|_| m.checkpoint.is_none())
            });
        if let Some(level) = next {
            return PathPosition::Level {
                module_id: m.module_id.clone(),
                module_title: m.title.clone(),
                activity_id: level.activity_id.clone(),
                number: level.number,
            };
        }
        if m.checkpoint
            .as_ref()
            .is_some_and(|c| c.state == CheckpointState::Open)
        {
            return PathPosition::Checkpoint {
                module_id: m.module_id.clone(),
                module_title: m.title.clone(),
            };
        }
    }
    for m in modules.iter().filter(|m| !m.complete) {
        if let Some(opens_at) = &m.opens_at {
            return PathPosition::Waiting {
                module_id: m.module_id.clone(),
                module_title: m.title.clone(),
                opens_at: opens_at.clone(),
            };
        }
    }
    PathPosition::Done
}

pub fn course_path(store: &Store, model: &CourseModel) -> AppResult<CoursePath> {
    course_path_at(
        store,
        model,
        &clock::format(super::real_time::confirmed(store)?),
    )
}

pub fn course_path_at(store: &Store, model: &CourseModel, now: &str) -> AppResult<CoursePath> {
    let placed = placed_out(store, model)?;
    let progress = progression::modules_at(store, model, now)?;
    let modules = modules_in_order(model)
        .into_iter()
        .zip(&progress)
        .map(|(m, p)| path_module(store, model, m, p, placed.contains(&m.descriptor.id)))
        .collect::<AppResult<Vec<_>>>()?;
    let record = store.placement(&model.manifest.content_id)?;
    let question_count = model
        .course
        .placement
        .as_ref()
        .map_or(0, |p| p.questions.len() as u32);
    let started = progress.iter().any(|m| m.started);
    let placement = PlacementStatus {
        available: question_count > 0,
        offered: question_count > 0 && record.is_none() && !started,
        taken: record.is_some(),
        question_count,
        placed_module_title: record.and_then(|r| {
            let id = r.placed_module?;
            model
                .modules
                .iter()
                .find(|m| m.descriptor.id == id)
                .map(|m| m.descriptor.title.clone())
        }),
    };
    Ok(CoursePath {
        current: current(&modules),
        modules,
        placement,
    })
}

pub fn level_card(model: &CourseModel, module_id: &str, activity_id: &str) -> AppResult<LevelCard> {
    let module = lessons::module(model, module_id)?;
    let (index, level) = module
        .levels
        .iter()
        .enumerate()
        .find(|(_, l)| l.activity == activity_id)
        .ok_or_else(|| {
            AppError::new(
                ErrorCode::NotFound,
                format!("`{activity_id}` is not a level of this module"),
            )
        })?;
    Ok(LevelCard {
        module_id: module_id.to_owned(),
        activity_id: activity_id.to_owned(),
        number: index as u32 + 1,
        count: module.levels.len() as u32,
        story: level.story.as_ref().map(|s| LevelStory {
            title: s.title.clone(),
            scenario: s.scenario.clone(),
            context: s.context.clone(),
            task: s.task.clone(),
        }),
        learn_markdown: level.learn_markdown.clone(),
        learn_file: level.learn_file.clone(),
    })
}

/// One placement question, without its answer key.
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[ts(export)]
pub struct PlacementQuestionView {
    pub module_id: String,
    pub module_title: String,
    pub activity_id: String,
    #[serde(rename = "type")]
    #[ts(rename = "type")]
    pub kind: String,
    pub version: u32,
    #[ts(type = "unknown")]
    pub data: Value,
}

pub fn placement_questions(model: &CourseModel) -> AppResult<Vec<PlacementQuestionView>> {
    let placement =
        model.course.placement.as_ref().ok_or_else(|| {
            AppError::new(ErrorCode::NotFound, "this course has no placement test")
        })?;
    placement
        .questions
        .iter()
        .map(|q| {
            let module = lessons::module(model, &q.module)?;
            let activity = find_activity(module, &q.activity)?;
            Ok(PlacementQuestionView {
                module_id: q.module.clone(),
                module_title: module.descriptor.title.clone(),
                activity_id: activity.id.clone(),
                kind: activity.kind.clone(),
                version: activity.version,
                data: learner_view(activity, random_seed()),
            })
        })
        .collect()
}

#[derive(Debug, Clone, Deserialize, TS)]
#[ts(export)]
pub struct PlacementAnswer {
    pub module_id: String,
    pub activity_id: String,
    /// The renderer's response; `null` for a skipped question, which counts as missed.
    #[ts(type = "unknown")]
    pub response: Value,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct PlacementResult {
    pub correct: u32,
    pub total: u32,
    /// Modules opened by the test, in course order.
    pub placed_out: Vec<String>,
    /// The module the learner starts at; `None` when every module with questions was right.
    pub start_title: Option<String>,
}

/// Scores the test once and records where the learner starts. A second attempt is refused.
pub fn submit_placement(
    store: &Store,
    model: &CourseModel,
    answers: Vec<PlacementAnswer>,
) -> AppResult<PlacementResult> {
    let content_id = &model.manifest.content_id;
    if store.placement(content_id)?.is_some() {
        return Err(AppError::new(
            ErrorCode::InvalidArgument,
            "the placement test was already taken",
        ));
    }
    let questions = &model
        .course
        .placement
        .as_ref()
        .ok_or_else(|| AppError::new(ErrorCode::NotFound, "this course has no placement test"))?
        .questions;
    let params = Params::default();
    let mut results = Vec::with_capacity(questions.len());
    for q in questions {
        let module = lessons::module(model, &q.module)?;
        let activity = find_activity(module, &q.activity)?;
        if !PLACEMENT_TYPES.contains(&activity.kind.as_str()) {
            return Err(AppError::new(
                ErrorCode::ContentInvalid,
                "a placement question has a type the test can't use",
            ));
        }
        let response = answers
            .iter()
            .find(|a| a.module_id == q.module && a.activity_id == q.activity)
            .map(|a| a.response.clone())
            .filter(|r| !r.is_null());
        let correct = match response {
            None => false,
            Some(r) => {
                let response = activities::parse_response(activity, r)?;
                scoring::score(&activity.data, &response)
                    .ok()
                    .and_then(|s| s.score)
                    .is_some_and(|s| s.passes(&params))
            }
        };
        results.push((q.module.as_str(), q.activity.as_str(), correct));
    }
    // Start at the first module, in course order, with a missed question or no questions.
    let order = modules_in_order(model);
    let start = order.iter().find(|m| {
        let id = m.descriptor.id.as_str();
        let mine: Vec<bool> = results
            .iter()
            .filter(|(mid, _, _)| *mid == id)
            .map(|(_, _, c)| *c)
            .collect();
        mine.is_empty() || mine.contains(&false)
    });
    let record = PlacementRecord {
        taken_at: clock::now_rfc3339(),
        placed_module: start.map(|m| m.descriptor.id.clone()),
        answers: json!(
            results
                .iter()
                .map(|(m, a, c)| json!({ "module": m, "activity": a, "correct": c }))
                .collect::<Vec<_>>()
        )
        .to_string(),
    };
    store.record_placement(content_id, &record)?;
    Ok(PlacementResult {
        correct: results.iter().filter(|(_, _, c)| *c).count() as u32,
        total: results.len() as u32,
        placed_out: order
            .iter()
            .take_while(|m| start.is_none_or(|s| s.descriptor.id != m.descriptor.id))
            .map(|m| m.descriptor.title.clone())
            .collect(),
        start_title: start.map(|m| m.descriptor.title.clone()),
    })
}

#[cfg(test)]
mod tests;
