//! Module assessments (ADR-0008): intro, start, saving answers, expiry and the result.
//!
//! - Answers are attempts in the session, saved as the learner goes, so closing the app loses
//!   nothing and every answer is in the hash-chained log. Saving reveals no correctness.
//! - The deadline is wall-clock from the start, extended by the accommodation multiplier; it is
//!   enforced here, not only in the UI. A session found past its deadline is finished as expired
//!   with the answers saved so far; unanswered questions score 0.
//! - No hints in assessments. Review questions are self-reviewed right after answering.
//! - The timer is not tamper-proof: learners control their clocks (product invariant 7).

use serde::Serialize;
use serde_json::Value;
use time::OffsetDateTime;
use time::format_description::well_known::Rfc3339;
use ts_rs::TS;

use kgpractica_content::model::{Activity, Assessment, CourseModel, Module};
use kgpractica_domain::mastery::{self, QuestionResult};
use kgpractica_domain::params::Params;
use kgpractica_domain::scoring::{self, ItemFeedback};
use kgpractica_store::Store;
use kgpractica_store::assessments::SessionRow;
use kgpractica_store::progress::{AttemptInput, NewAssessment};

use crate::error::{AppError, AppResult, ErrorCode};
use crate::services::activities::{
    self, ActivityView, context, find_activity, learner_view, random_seed, shuffle,
};
use crate::services::lessons;
use crate::services::progression::{self, Milestones};

/// A few seconds of slack for an answer sent just as time runs out.
const GRACE_SECONDS: i64 = 5;
pub const ACCOMMODATION_KEY: &str = "accommodation";
/// Allowed accommodation settings (ADR-0008): a percentage, or no time limit.
pub const ACCOMMODATIONS: &[&str] = &["100", "125", "150", "200", "none"];

fn invalid(message: impl Into<String>) -> AppError {
    AppError::new(ErrorCode::InvalidArgument, message)
}

/// The learner's time accommodation: `Some(percent)`, or `None` for no time limit.
pub fn accommodation(store: &Store) -> AppResult<Option<u32>> {
    let value = store
        .setting(ACCOMMODATION_KEY)?
        .unwrap_or_else(|| "100".to_owned());
    Ok(value.parse().ok().filter(|_| value != "none"))
}

pub fn set_accommodation(store: &Store, value: &str) -> AppResult<()> {
    if !ACCOMMODATIONS.contains(&value) {
        return Err(invalid("that time accommodation is not one of the choices"));
    }
    store.set_setting(ACCOMMODATION_KEY, value)?;
    Ok(())
}

fn parse_time(text: &str) -> AppResult<OffsetDateTime> {
    OffsetDateTime::parse(text, &Rfc3339)
        .map_err(|_| AppError::new(ErrorCode::Internal, "a stored time is not valid"))
}

fn format_time(t: OffsetDateTime) -> String {
    t.format(&Rfc3339)
        .unwrap_or_else(|_| "1970-01-01T00:00:00Z".to_owned())
}

fn deadline(session: &SessionRow) -> AppResult<Option<OffsetDateTime>> {
    session
        .time_limit_seconds
        .map(|s| Ok(parse_time(&session.started_at)? + time::Duration::seconds(i64::from(s))))
        .transpose()
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[ts(export)]
pub struct QuestionView {
    pub activity: ActivityView,
    pub points: u32,
    pub required: bool,
    /// The saved answer, so a resumed session shows it.
    #[ts(type = "unknown")]
    pub response: Option<Value>,
    /// A saved review answer still waiting for its rubric self-review.
    #[ts(type = "number | null")]
    pub awaiting_review: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[ts(export)]
pub struct SessionView {
    #[ts(type = "number")]
    pub session_id: i64,
    pub started_at: String,
    pub deadline: Option<String>,
    pub multiplier_percent: Option<u32>,
    pub questions: Vec<QuestionView>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct SessionSummary {
    #[ts(type = "number")]
    pub session_id: i64,
    pub started_at: String,
    pub status: String,
    pub percent: Option<u32>,
    pub voided: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[ts(export)]
pub struct AssessmentView {
    pub module_id: String,
    pub assessment_id: String,
    pub title: String,
    pub description: String,
    pub question_count: u32,
    pub passing_percent: u32,
    pub time_limit_minutes: Option<u32>,
    /// After the accommodation; `None` = untimed.
    pub effective_limit_seconds: Option<u32>,
    /// The accommodation in use: a percentage, or `None` for no time limit.
    pub multiplier_percent: Option<u32>,
    pub attempt_limit: Option<u32>,
    pub attempts_used: u32,
    pub best_percent: Option<u32>,
    pub can_start: bool,
    pub blocked_reason: Option<String>,
    pub session: Option<SessionView>,
    pub history: Vec<SessionSummary>,
    /// Set when opening this found a session past its deadline and finished it.
    pub expired_result: Option<AssessmentResult>,
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[ts(export)]
pub struct QuestionResultView {
    pub activity_id: String,
    pub title: String,
    pub points: u32,
    /// Hundredths of a point.
    pub earned: u32,
    pub answered: bool,
    /// Self-reviewed answers are listed separately (they are the learner's own judgement).
    pub self_reviewed: bool,
    pub feedback: Vec<ItemFeedback>,
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[ts(export)]
pub struct AssessmentResult {
    #[ts(type = "number")]
    pub session_id: i64,
    pub expired: bool,
    /// Hundredths of a point.
    pub earned: u32,
    pub total: u32,
    pub percent: u32,
    pub passed: bool,
    pub questions: Vec<QuestionResultView>,
    pub milestones: Milestones,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct SavedAnswer {
    #[ts(type = "number")]
    pub attempt_id: i64,
    pub needs_review: bool,
}

fn assessment(module: &Module) -> AppResult<&Assessment> {
    if module.assessment.questions.is_empty() {
        return Err(AppError::new(
            ErrorCode::NotFound,
            "this module has no assessment",
        ));
    }
    Ok(&module.assessment)
}

fn question_activity<'a>(module: &'a Module, activity_id: &str) -> AppResult<&'a Activity> {
    if !module
        .assessment
        .questions
        .iter()
        .any(|q| q.activity_id == activity_id)
    {
        return Err(invalid("that activity is not part of this assessment"));
    }
    find_activity(module, activity_id)
}

fn effective_limit(a: &Assessment, multiplier: Option<u32>) -> Option<u32> {
    let minutes = a.time_limit_minutes?;
    let percent = multiplier?;
    Some(minutes.saturating_mul(60).saturating_mul(percent) / 100)
}

fn percent(score: u32, max: u32) -> u32 {
    if max == 0 {
        0
    } else {
        (u64::from(score) * 100 / u64::from(max)) as u32
    }
}

fn session_view(store: &Store, module: &Module, s: &SessionRow) -> AppResult<SessionView> {
    let a = &module.assessment;
    let answers = store.session_answers(s.id)?;
    let mut order: Vec<usize> = (0..a.questions.len()).collect();
    if a.shuffle_questions {
        // The stored seed keeps the order the same across reloads.
        shuffle(&mut order, (s.shuffle_seed as u64) | 1);
    }
    let questions = order
        .into_iter()
        .filter_map(|i| a.questions.get(i))
        .enumerate()
        .map(|(i, q)| {
            let activity = find_activity(module, &q.activity_id)?;
            let mut data =
                learner_view(activity, (s.shuffle_seed as u64).wrapping_add(i as u64) | 1);
            if let Some(obj) = data.as_object_mut() {
                obj.remove("hints");
            }
            let saved = answers.iter().find(|x| x.activity_id == q.activity_id);
            Ok(QuestionView {
                activity: ActivityView {
                    id: activity.id.clone(),
                    kind: activity.kind.clone(),
                    version: activity.version,
                    data,
                    progress: kgpractica_store::progress::ActivityProgress {
                        activity_id: activity.id.clone(),
                        attempts: 0,
                        passed: false,
                        mastered: false,
                        best_score: None,
                        awaiting_review: None,
                    },
                    draft: None,
                    earlier_version: false,
                },
                points: q.points,
                required: q.required,
                response: saved.map(|x| x.response.clone()),
                awaiting_review: saved
                    .filter(|x| x.needs_review && x.score.is_none())
                    .map(|x| x.attempt_id),
            })
        })
        .collect::<AppResult<_>>()?;
    Ok(SessionView {
        session_id: s.id,
        started_at: s.started_at.clone(),
        deadline: deadline(s)?.map(format_time),
        multiplier_percent: s.multiplier_percent,
        questions,
    })
}

/// Scores the session from its saved answers, finishes it, and applies milestones.
fn finish_session(
    store: &mut Store,
    model: &CourseModel,
    module: &Module,
    s: &SessionRow,
    expired: bool,
    now: &str,
) -> AppResult<AssessmentResult> {
    let a = &module.assessment;
    let answers = store.session_answers(s.id)?;
    let mut results = Vec::new();
    let mut questions = Vec::new();
    for q in &a.questions {
        let saved = answers.iter().find(|x| x.activity_id == q.activity_id);
        let score = saved.and_then(|x| x.score);
        results.push(QuestionResult {
            points: q.points,
            score,
        });
        let activity = find_activity(module, &q.activity_id)?;
        let feedback = match saved {
            Some(x) if !x.needs_review => serde_json::from_value(x.response.clone())
                .ok()
                .and_then(|r| scoring::score(&activity.data, &r).ok())
                .map(|s| s.feedback)
                .unwrap_or_default(),
            _ => Vec::new(),
        };
        questions.push(QuestionResultView {
            activity_id: q.activity_id.clone(),
            title: activity
                .data
                .get("title")
                .and_then(Value::as_str)
                .map_or_else(|| activity.id.clone(), str::to_owned),
            points: q.points,
            earned: mastery::assessment_score(&[QuestionResult {
                points: q.points,
                score,
            }])
            .score,
            answered: saved.is_some(),
            self_reviewed: saved.is_some_and(|x| x.needs_review),
            feedback,
        });
    }
    let total = mastery::assessment_score(&results);
    store.finish_assessment(s.id, expired, total, now)?;
    let milestones = progression::after_progress(store, model, &module.descriptor.id, now)?;
    let pct = percent(total.score, total.max);
    Ok(AssessmentResult {
        session_id: s.id,
        expired,
        earned: total.score,
        total: total.max,
        percent: pct,
        passed: total.at_least_percent(u32::from(a.passing_score)),
        questions,
        milestones,
    })
}

/// Finishes the open session as expired if its deadline has passed.
fn expire_if_due(
    store: &mut Store,
    model: &CourseModel,
    module: &Module,
    now: &str,
) -> AppResult<Option<AssessmentResult>> {
    let Some(s) = store.in_progress_session(&model.manifest.content_id, &module.descriptor.id)?
    else {
        return Ok(None);
    };
    match deadline(&s)? {
        Some(end) if parse_time(now)? > end => {
            finish_session(store, model, module, &s, true, &format_time(end)).map(Some)
        }
        _ => Ok(None),
    }
}

pub fn view(
    store: &mut Store,
    model: &CourseModel,
    module_id: &str,
    now: &str,
) -> AppResult<AssessmentView> {
    let module = lessons::module(model, module_id)?;
    let a = assessment(module)?;
    let content_id = &model.manifest.content_id;
    let expired_result = expire_if_due(store, model, module, now)?;
    let multiplier = accommodation(store)?;
    let sessions = store.sessions(content_id, module_id)?;
    let attempts_used = sessions
        .iter()
        .filter(|s| s.status != "in_progress" && !s.voided)
        .count() as u32;
    let open = sessions.iter().find(|s| s.status == "in_progress");
    let progress = progression::modules_at(store, model, now)?
        .into_iter()
        .find(|m| m.module_id == module_id);
    let unlocked = progress.as_ref().is_none_or(|m| m.unlocked);
    let scheduled = progress.is_some_and(|m| m.opens_at.is_some());
    // The checkpoint opens when every level is done (ADR-0025), or when the module was placed out
    // or finished; the course path decides, so the page, the sidebar and here agree.
    let levels_waiting = unlocked
        && super::levels::course_path_at(store, model, now)?
            .modules
            .iter()
            .find(|m| m.module_id == module_id)
            .and_then(|m| m.checkpoint.as_ref())
            .is_some_and(|c| c.state == super::levels::CheckpointState::Locked);
    let blocked_reason = if scheduled {
        Some("This module is not open yet. The course page shows when it opens.".to_owned())
    } else if !unlocked {
        Some("Complete the earlier modules this one builds on first.".to_owned())
    } else if open.is_some() {
        None
    } else if levels_waiting {
        Some(
            "Finish every level in this module first. The checkpoint opens after the last one."
                .to_owned(),
        )
    } else if a.attempt_limit.is_some_and(|limit| attempts_used >= limit) {
        Some("You have used all the attempts for this checkpoint.".to_owned())
    } else {
        None
    };
    let best = store.best_assessment(content_id, module_id)?;
    Ok(AssessmentView {
        module_id: module_id.to_owned(),
        assessment_id: a.id.clone(),
        title: a.title.clone(),
        description: a.description.clone(),
        question_count: a.questions.len() as u32,
        passing_percent: u32::from(a.passing_score),
        time_limit_minutes: a.time_limit_minutes,
        effective_limit_seconds: effective_limit(a, multiplier),
        multiplier_percent: multiplier,
        attempt_limit: a.attempt_limit,
        attempts_used,
        best_percent: best.map(|s| percent(s.score, s.max)),
        can_start: open.is_none() && blocked_reason.is_none(),
        blocked_reason,
        session: open.map(|s| session_view(store, module, s)).transpose()?,
        history: sessions
            .iter()
            .filter(|s| s.status != "in_progress")
            .map(|s| SessionSummary {
                session_id: s.id,
                started_at: s.started_at.clone(),
                status: s.status.clone(),
                percent: s.score.map(|x| percent(x.score, x.max)),
                voided: s.voided,
            })
            .collect(),
        expired_result,
    })
}

pub fn start(
    store: &mut Store,
    model: &CourseModel,
    module_id: &str,
    now: &str,
) -> AppResult<SessionView> {
    let current = view(store, model, module_id, now)?;
    if !current.can_start {
        return Err(invalid(current.blocked_reason.unwrap_or_else(|| {
            "an attempt at this assessment is already in progress".to_owned()
        })));
    }
    let module = lessons::module(model, module_id)?;
    let a = assessment(module)?;
    let multiplier = accommodation(store)?;
    let id = store.start_assessment(&NewAssessment {
        content_id: &model.manifest.content_id,
        module_id,
        assessment_id: &a.id,
        started_at: now,
        time_limit_seconds: effective_limit(a, multiplier),
        // `None` records "no time limit"; untimed assessments record the setting anyway.
        multiplier_percent: multiplier,
        shuffle_seed: (random_seed() >> 1) as i64,
    })?;
    let s = store
        .session(&model.manifest.content_id, id)?
        .ok_or_else(|| AppError::new(ErrorCode::Internal, "the new session was not saved"))?;
    session_view(store, module, &s)
}

fn open_session(
    store: &Store,
    model: &CourseModel,
    module_id: &str,
    session_id: i64,
) -> AppResult<SessionRow> {
    store
        .session(&model.manifest.content_id, session_id)?
        .filter(|s| s.status == "in_progress")
        .filter(|s| {
            model
                .modules
                .iter()
                .find(|m| m.descriptor.id == module_id)
                .is_some_and(|m| m.assessment.id == s.assessment_id)
        })
        .ok_or_else(|| invalid("this assessment attempt is not in progress"))
}

fn check_time(s: &SessionRow, now: &str) -> AppResult<()> {
    if let Some(end) = deadline(s)?
        && parse_time(now)? > end + time::Duration::seconds(GRACE_SECONDS)
    {
        return Err(invalid("the time for this assessment is over"));
    }
    Ok(())
}

pub fn save_answer(
    store: &mut Store,
    model: &CourseModel,
    module_id: &str,
    session_id: i64,
    activity_id: &str,
    response: Value,
    now: &str,
) -> AppResult<SavedAnswer> {
    let module = lessons::module(model, module_id)?;
    let s = open_session(store, model, module_id, session_id)?;
    check_time(&s, now)?;
    let activity = question_activity(module, activity_id)?;
    let response = activities::parse_response(activity, response)?;
    let input = AttemptInput {
        response,
        hints_used: 0,
        started_at: s.started_at.clone(),
        submitted_at: now.to_owned(),
        local_date: crate::clock::local_date(),
        assessment_session_id: Some(s.id),
        runtime_meta: None,
    };
    let outcome = store.submit_attempt(
        &context(model, module, activity),
        &input,
        &Params::default(),
    )?;
    // No score or feedback during the assessment: only that it was saved.
    Ok(SavedAnswer {
        attempt_id: outcome.attempt_id,
        needs_review: outcome.status == kgpractica_domain::scoring::AttemptStatus::NeedsReview,
    })
}

/// One saved answer in an assessment attempt.
#[derive(Debug, Clone, Copy)]
pub struct AnswerRef<'a> {
    pub module_id: &'a str,
    pub session_id: i64,
    pub activity_id: &'a str,
    pub attempt_id: i64,
}

/// The rubric self-review of a saved review answer, while the attempt is open (ADR-0005).
pub fn self_review(
    store: &mut Store,
    model: &CourseModel,
    answer: AnswerRef<'_>,
    met: &[String],
    now: &str,
) -> AppResult<()> {
    let AnswerRef {
        module_id,
        session_id,
        activity_id,
        attempt_id,
    } = answer;
    let module = lessons::module(model, module_id)?;
    let s = open_session(store, model, module_id, session_id)?;
    check_time(&s, now)?;
    let activity = question_activity(module, activity_id)?;
    let saved = store.session_answers(s.id)?;
    if !saved
        .iter()
        .any(|a| a.attempt_id == attempt_id && a.activity_id == activity.id)
    {
        return Err(invalid(
            "that answer is not part of this assessment attempt",
        ));
    }
    store.record_self_review(
        &context(model, module, activity),
        attempt_id,
        met,
        now,
        &Params::default(),
    )?;
    Ok(())
}

pub fn finish(
    store: &mut Store,
    model: &CourseModel,
    module_id: &str,
    session_id: i64,
    now: &str,
) -> AppResult<AssessmentResult> {
    let module = lessons::module(model, module_id)?;
    let s = open_session(store, model, module_id, session_id)?;
    let expired = match deadline(&s)? {
        // The grace period is for answers sent as time runs out; finishing is exact.
        Some(end) => parse_time(now)? > end,
        None => false,
    };
    finish_session(store, model, module, &s, expired, now)
}

#[cfg(test)]
mod tests;
