//! Course progression (ADR-0007): module completion and mastery, unlocking by prerequisites,
//! the next step for Home, module-completion XP and achievements. Computed only here, from
//! persisted progress; renderers never decide any of it.

use std::collections::BTreeSet;

use serde::Serialize;
use time::OffsetDateTime;
use ts_rs::TS;

use kgpractica_content::model::{CourseModel, Module};
use kgpractica_domain::achievements::{AchievementId, CATALOGUE};
use kgpractica_domain::mastery::{self, ModuleFacts};
use kgpractica_domain::params::Params;
use kgpractica_store::Store;
use kgpractica_store::progress::ModuleTotals;

use crate::clock;
use crate::error::{AppError, AppResult, ErrorCode};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct ModuleProgress {
    pub module_id: String,
    pub title: String,
    /// All prerequisite modules are complete.
    pub unlocked: bool,
    /// Titles of prerequisite modules not yet complete.
    pub waiting_for: Vec<String>,
    /// The course's schedule has not opened this module yet (ADR-0060): when it will, in UTC.
    pub opens_at: Option<String>,
    pub activities_total: u32,
    pub activities_passed: u32,
    pub activities_mastered: u32,
    pub required_total: u32,
    pub required_passed: u32,
    /// Whether the learner has tried anything in this module yet.
    pub started: bool,
    pub has_assessment: bool,
    pub minimum_assessment_percent: u32,
    /// Best non-voided assessment score, as a whole percent rounded down.
    pub best_assessment_percent: Option<u32>,
    pub complete: bool,
    pub mastered: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct AchievementView {
    pub id: AchievementId,
    pub title: String,
    pub how_to_earn: String,
    pub earned_at: Option<String>,
}

/// What Home suggests next: the current level or checkpoint on the path (ADR-0025).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(tag = "kind", rename_all = "snake_case")]
#[ts(export)]
pub enum NextStep {
    Level {
        module_id: String,
        title: String,
        activity_id: String,
        number: u32,
    },
    Assessment {
        module_id: String,
        title: String,
    },
    /// Everything open is finished; the schedule opens this module next (ADR-0060).
    Waiting {
        module_id: String,
        title: String,
        opens_at: String,
    },
    Done,
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[ts(export)]
pub struct CourseProgress {
    pub content_id: String,
    #[ts(type = "number")]
    pub xp: i64,
    pub modules: Vec<ModuleProgress>,
    pub completed_modules: u32,
    pub achievements: Vec<AchievementView>,
    pub next: NextStep,
    /// XP excluded from `xp` by ADR-0014 freezes.
    #[ts(type = "number")]
    pub frozen_xp: i64,
    /// Permanent integrity flags (ADR-0014), oldest first.
    pub integrity_flags: Vec<kgpractica_store::integrity::IntegrityFlag>,
}

/// What an attempt or assessment just achieved, for the learner to see.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct Milestones {
    /// XP for completing the module, when this completed it.
    pub module_completed_xp: Option<u32>,
    pub achievements: Vec<AchievementView>,
}

fn percent_floor(score: u32, max: u32) -> u32 {
    if max == 0 {
        0
    } else {
        (u64::from(score) * 100 / u64::from(max)) as u32
    }
}

struct Facts {
    progress: ModuleProgress,
}

fn module_facts(store: &Store, model: &CourseModel, module: &Module) -> AppResult<Facts> {
    let content_id = &model.manifest.content_id;
    let params = Params::default();
    let ids: Vec<String> = module.activities.iter().map(|a| a.id.clone()).collect();
    let refs: Vec<&str> = ids.iter().map(String::as_str).collect();
    let progress = store.activity_progress(content_id, &module.descriptor.id, &refs, &params)?;
    let passed: BTreeSet<&str> = progress
        .iter()
        .filter(|p| p.passed)
        .map(|p| p.activity_id.as_str())
        .collect();
    let mastered: BTreeSet<&str> = progress
        .iter()
        .filter(|p| p.mastered)
        .map(|p| p.activity_id.as_str())
        .collect();
    let best = store.best_assessment(content_id, &module.descriptor.id)?;
    let completion = &module.descriptor.completion;
    let has_assessment = !module.assessment.questions.is_empty();
    let facts = ModuleFacts {
        activity_ids: &ids,
        required_activities: &completion.required_activities,
        minimum_assessment_percent: u32::from(completion.minimum_assessment_score),
        has_assessment,
        best_assessment: best,
        passed: passed.clone(),
        mastered: mastered.clone(),
    };
    let required_passed = completion
        .required_activities
        .iter()
        .filter(|id| passed.contains(id.as_str()))
        .count() as u32;
    Ok(Facts {
        progress: ModuleProgress {
            module_id: module.descriptor.id.clone(),
            title: module.descriptor.title.clone(),
            unlocked: true,
            waiting_for: Vec::new(),
            opens_at: None,
            activities_total: ids.len() as u32,
            activities_passed: passed.len() as u32,
            activities_mastered: mastered.len() as u32,
            required_total: completion.required_activities.len() as u32,
            required_passed,
            started: progress.iter().any(|p| p.attempts > 0) || best.is_some(),
            has_assessment,
            minimum_assessment_percent: u32::from(completion.minimum_assessment_score),
            best_assessment_percent: best.map(|s| percent_floor(s.score, s.max)),
            complete: mastery::module_complete(&facts),
            mastered: mastery::module_mastered(&facts, &params),
        },
    })
}

fn modules_in_order(model: &CourseModel) -> Vec<&Module> {
    let mut modules: Vec<&Module> = model.modules.iter().collect();
    modules.sort_by_key(|m| m.descriptor.order);
    modules
}

/// Progress of every module, in course order, with unlocking applied. A module the placement
/// test opened (ADR-0026) is unlocked and satisfies prerequisites, without being complete.
pub fn modules(store: &Store, model: &CourseModel) -> AppResult<Vec<ModuleProgress>> {
    modules_at(
        store,
        model,
        &clock::format(super::real_time::confirmed(store)?),
    )
}

/// When the schedule opens each module, in course order; `None` without a schedule.
fn openings(store: &Store, model: &CourseModel) -> AppResult<Option<Vec<OffsetDateTime>>> {
    let Some(schedule) = &model.course.schedule else {
        return Ok(None);
    };
    // Joining counts by GitHub's clock too, from the first check (ADR-0061).
    let joined = store
        .course_join(&model.manifest.content_id)?
        .and_then(|at| clock::parse(&at))
        .unwrap_or_else(OffsetDateTime::now_utc);
    schedule
        .openings(joined, model.modules.len())
        .map(Some)
        .ok_or_else(|| {
            AppError::new(
                ErrorCode::ContentInvalid,
                "the course schedule is not valid",
            )
        })
}

/// Modules whose time has not come by GitHub's clock, whether or not work in them has begun.
pub fn not_yet_due(store: &Store, model: &CourseModel) -> AppResult<Vec<String>> {
    let now = super::real_time::confirmed(store)?;
    Ok(openings(store, model)?
        .into_iter()
        .flatten()
        .zip(modules_in_order(model))
        .filter(|(at, _)| now < *at)
        .map(|(_, m)| m.descriptor.id.clone())
        .collect())
}

/// Refuses a module that the schedule has not opened yet (ADR-0060). The files are on the
/// learner's computer, so this hides them from the app, not from a determined learner.
pub fn require_open(store: &Store, model: &CourseModel, module_id: &str) -> AppResult<()> {
    if model.course.schedule.is_some()
        && modules(store, model)?
            .iter()
            .any(|m| m.module_id == module_id && m.opens_at.is_some())
    {
        return Err(AppError::new(
            ErrorCode::InvalidArgument,
            "This module is not open yet. The course page shows when it opens.",
        ));
    }
    Ok(())
}

pub fn modules_at(store: &Store, model: &CourseModel, now: &str) -> AppResult<Vec<ModuleProgress>> {
    let placed = crate::services::levels::placed_out(store, model)?;
    let preview = super::authoring::is_preview(store)?;
    let mut list: Vec<ModuleProgress> = modules_in_order(model)
        .into_iter()
        .map(|m| module_facts(store, model, m).map(|f| f.progress))
        .collect::<AppResult<_>>()?;
    let complete: BTreeSet<String> = list
        .iter()
        .filter(|m| m.complete)
        .map(|m| m.module_id.clone())
        .collect();
    let now = clock::parse(now)
        .ok_or_else(|| AppError::new(ErrorCode::Internal, "the current time is not readable"))?;
    let openings = if preview {
        None
    } else {
        openings(store, model)?
    };
    let order: Vec<(String, String)> = list
        .iter()
        .map(|m| (m.module_id.clone(), m.title.clone()))
        .collect();
    for (i, item) in list.iter_mut().enumerate() {
        let Some(module) = model
            .modules
            .iter()
            .find(|m| m.descriptor.id == item.module_id)
        else {
            continue;
        };
        item.waiting_for = module
            .descriptor
            .prerequisites
            .iter()
            .filter(|p| !complete.contains(*p) && !placed.contains(*p))
            .map(|p| {
                model
                    .modules
                    .iter()
                    .find(|m| &m.descriptor.id == p)
                    .map_or_else(|| p.clone(), |m| m.descriptor.title.clone())
            })
            .collect();
        if let (Some(schedule), Some(openings)) = (&model.course.schedule, &openings) {
            // Work that has begun stays open, whatever a later schedule says.
            let begun = item.started || item.complete;
            if begun || !schedule.require_previous {
                item.waiting_for.clear();
            } else if let Some((id, title)) = i.checked_sub(1).map(|p| &order[p])
                && !complete.contains(id)
                && !placed.contains(id)
                && !item.waiting_for.contains(title)
            {
                item.waiting_for.push(title.clone());
            }
            if !begun && now < openings[i] {
                item.opens_at = Some(clock::format(openings[i]));
            }
        }
        // Completed and placed-out modules can always be visited, once their time has come.
        // A teacher previewing a course can open everything (ADR-0043).
        if preview {
            item.waiting_for.clear();
        }
        item.unlocked = item.complete
            || (item.opens_at.is_none()
                && (placed.contains(&item.module_id) || item.waiting_for.is_empty()));
    }
    Ok(list)
}

fn next_step(store: &Store, model: &CourseModel) -> AppResult<NextStep> {
    use crate::services::levels::{PathPosition, course_path};
    Ok(match course_path(store, model)?.current {
        PathPosition::Level {
            module_id,
            module_title,
            activity_id,
            number,
        } => NextStep::Level {
            module_id,
            title: module_title,
            activity_id,
            number,
        },
        PathPosition::Checkpoint {
            module_id,
            module_title,
        } => NextStep::Assessment {
            module_id,
            title: module_title,
        },
        PathPosition::Waiting {
            module_id,
            module_title,
            opens_at,
        } => NextStep::Waiting {
            module_id,
            title: module_title,
            opens_at,
        },
        PathPosition::Done => NextStep::Done,
    })
}

fn achievement_views(store: &Store, content_id: &str) -> AppResult<Vec<AchievementView>> {
    let earned = store.achievements(content_id)?;
    Ok(CATALOGUE
        .iter()
        .map(|info| {
            let name = serde_json::to_value(info.id)
                .ok()
                .and_then(|v| v.as_str().map(str::to_owned))
                .unwrap_or_default();
            AchievementView {
                id: info.id,
                title: info.title.to_owned(),
                how_to_earn: info.how_to_earn.to_owned(),
                earned_at: earned
                    .iter()
                    .find(|(id, _)| *id == name)
                    .map(|(_, at)| at.clone()),
            }
        })
        .collect())
}

pub fn course_progress(store: &Store, model: &CourseModel) -> AppResult<CourseProgress> {
    let content_id = model.manifest.content_id.clone();
    let modules = modules(store, model)?;
    Ok(CourseProgress {
        xp: store.xp_total(&content_id)?,
        completed_modules: modules.iter().filter(|m| m.complete).count() as u32,
        next: next_step(store, model)?,
        achievements: achievement_views(store, &content_id)?,
        frozen_xp: store.frozen_xp(&content_id)?,
        integrity_flags: store.integrity_flags(&content_id)?,
        modules,
        content_id,
    })
}

/// Where a learner stands on one skill of the course outcome (ADR-0020).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum SkillState {
    NotStarted,
    /// Work has started in a module that teaches it.
    Practising,
    /// Every module that teaches it has its checkpoint passed (or, without a checkpoint, is
    /// complete). Reading or practice alone never gives "Can do".
    CanDo,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct SkillProgress {
    pub id: String,
    pub title: String,
    pub state: SkillState,
    /// Modules that teach it, in course order.
    pub modules: Vec<SkillModule>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct SkillModule {
    pub module_id: String,
    pub title: String,
    pub done: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct CheckpointResult {
    pub module_id: String,
    pub title: String,
    pub best_percent: Option<u32>,
    pub needed_percent: u32,
    pub passed: bool,
}

/// The course outcome and how far the learner is towards it (ADR-0020). Also written to
/// `submissions/outcome.json`, so the trainer sees it without the app.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct CourseOutcome {
    pub content_id: String,
    pub title: String,
    /// `None` when the course has not stated an outcome.
    pub outcome: Option<String>,
    pub skills: Vec<SkillProgress>,
    pub skills_can_do: u32,
    /// Modules with a checkpoint, in course order.
    pub checkpoints: Vec<CheckpointResult>,
    pub modules_complete: u32,
    pub modules_total: u32,
    /// The guided project (ADR-0022), when the course has one.
    pub project: Option<crate::services::projects::ProjectSummary>,
    /// Every module complete and, when there is one, the project finished.
    pub course_complete: bool,
}

/// A module counts towards "Can do" once its checkpoint is passed (or it is complete when it
/// has no checkpoint).
fn module_proven(m: &ModuleProgress) -> bool {
    if m.has_assessment {
        m.best_assessment_percent
            .is_some_and(|best| best >= m.minimum_assessment_percent)
    } else {
        m.complete
    }
}

pub fn course_outcome(store: &Store, model: &CourseModel) -> AppResult<CourseOutcome> {
    let progress = modules(store, model)?;
    let ordered = modules_in_order(model);
    let skills: Vec<SkillProgress> = model
        .course
        .skills
        .iter()
        .map(|skill| {
            let teaching: Vec<&ModuleProgress> = ordered
                .iter()
                .filter(|m| m.descriptor.skills.contains(&skill.id))
                .filter_map(|m| progress.iter().find(|p| p.module_id == m.descriptor.id))
                .collect();
            let state = if !teaching.is_empty() && teaching.iter().all(|m| module_proven(m)) {
                SkillState::CanDo
            } else if teaching.iter().any(|m| m.started) {
                SkillState::Practising
            } else {
                SkillState::NotStarted
            };
            SkillProgress {
                id: skill.id.clone(),
                title: skill.title.clone(),
                state,
                modules: teaching
                    .iter()
                    .map(|m| SkillModule {
                        module_id: m.module_id.clone(),
                        title: m.title.clone(),
                        done: module_proven(m),
                    })
                    .collect(),
            }
        })
        .collect();
    let modules_complete = progress.iter().filter(|m| m.complete).count() as u32;
    let project = crate::services::projects::project(store, model)?
        .map(|p| crate::services::projects::summary(&p));
    let project_done = project.as_ref().is_none_or(|p| p.finished);
    Ok(CourseOutcome {
        content_id: model.manifest.content_id.clone(),
        title: model.course.title.clone(),
        outcome: model.course.outcome.clone(),
        skills_can_do: skills
            .iter()
            .filter(|s| s.state == SkillState::CanDo)
            .count() as u32,
        skills,
        checkpoints: progress
            .iter()
            .filter(|m| m.has_assessment)
            .map(|m| CheckpointResult {
                module_id: m.module_id.clone(),
                title: m.title.clone(),
                best_percent: m.best_assessment_percent,
                needed_percent: m.minimum_assessment_percent,
                passed: module_proven(m),
            })
            .collect(),
        modules_complete,
        modules_total: progress.len() as u32,
        course_complete: modules_complete as usize == progress.len() && project_done,
        project,
    })
}

/// Awards module-completion XP (once) and any newly earned achievements after progress changed.
pub fn after_progress(
    store: &mut Store,
    model: &CourseModel,
    module_id: &str,
    at: &str,
) -> AppResult<Milestones> {
    let content_id = model.manifest.content_id.clone();
    let mut milestones = Milestones::default();
    if let Some(module) = model.modules.iter().find(|m| m.descriptor.id == module_id) {
        let facts = module_facts(store, model, module)?;
        if facts.progress.complete {
            milestones.module_completed_xp = store
                .award_module_completion(
                    &content_id,
                    module_id,
                    module.descriptor.xp_reward,
                    module.activities.len(),
                    at,
                )?
                .map(|award| award.amount);
        }
    }
    let all = modules(store, model)?;
    let totals = ModuleTotals {
        completed: all.iter().filter(|m| m.complete).count() as u32,
        mastered: all.iter().filter(|m| m.mastered).count() as u32,
        total: all.len() as u32,
    };
    let new = store.refresh_achievements(&content_id, totals, at, &Params::default())?;
    milestones.achievements = achievement_views(store, &content_id)?
        .into_iter()
        .filter(|a| new.contains(&a.id))
        .collect();
    Ok(milestones)
}

// Tested with assessments, which complete modules: services/assessments/tests.rs.
