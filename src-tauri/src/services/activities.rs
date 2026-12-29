//! Practice activities (ARCHITECTURE §6): the learner's view of each activity and attempt
//! submission through the progress service.
//!
//! The view leaves out answer keys (correct options, accepted blanks, pairs, the correct
//! order, expected output) and explanations, and shuffles orderable items. This only keeps
//! answers off the screen: the course files are on the learner's machine and a determined
//! learner can read them (AGENTS.md security rules). Explanations are returned after an
//! attempt: an option's explanation when it was chosen, everything else once passed.

use serde::Serialize;
use serde_json::{Map, Value};
use ts_rs::TS;

use kgpractica_content::model::{Activity, CourseModel, Module};
use kgpractica_domain::params::Params;
use kgpractica_domain::scoring::Response;
use kgpractica_store::Store;
use kgpractica_store::progress::{ActivityContext, ActivityProgress, AttemptInput, AttemptOutcome};

use crate::clock;
use crate::error::{AppError, AppResult, ErrorCode};
use crate::services::lessons::{self, check_id};
use crate::services::progression::{self, Milestones};

/// Activity types with a renderer in this version. Other types are listed so the UI can show
/// a visible compatibility notice, but attempts on them are refused.
pub const RENDERED_TYPES: &[&str] = &[
    "multiple-choice",
    "multi-select",
    "fill-blanks",
    "matching",
    "ordering",
    "short-answer",
    "practical-task",
    "predict-output",
    "code-editor",
    "debugging",
    "project-step",
    "sql-query",
    "regex",
    "tdd",
];

/// Activities edited in the coder workspace, whose drafts are saved.
/// Project steps save into the project folder instead (ADR-0022).
pub const CODE_TYPES: &[&str] = &["code-editor", "debugging", "sql-query", "regex", "tdd"];
/// Regex patterns follow the schema's `starter_pattern` limit.
const MAX_PATTERN_CHARS: usize = 1000;

/// Upper bound on a serialized response; schema limits keep real responses far smaller.
const MAX_RESPONSE_BYTES: usize = 256 * 1024;
/// Test-run and query responses carry program output, so they get a larger bound.
const MAX_RUN_RESPONSE_BYTES: usize = 16 * 1024 * 1024;
/// Per-field cap on reported stdout/stderr; the worker truncates longer output (ADR-0013).
const MAX_STREAM_BYTES: usize = 512 * 1024;
const MAX_QUERY_ROWS: usize = 10_000;
const MAX_QUERY_COLUMNS: usize = 200;
/// Code drafts follow the schema's `code` limit.
pub const MAX_DRAFT_CHARS: usize = 100_000;
const MAX_RUNTIME_META_BYTES: usize = 4096;
/// Default free-text limit when an activity sets no `max_length`.
const DEFAULT_TEXT_LIMIT: usize = 20_000;

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[ts(export)]
pub struct ActivityView {
    pub id: String,
    #[serde(rename = "type")]
    #[ts(rename = "type")]
    pub kind: String,
    pub version: u32,
    /// The activity without answer keys; renderers narrow it before use.
    #[ts(type = "unknown")]
    pub data: Value,
    pub progress: ActivityProgress,
    /// The learner's saved, unsubmitted code for coding activities.
    pub draft: Option<String>,
    /// Some attempts were on an earlier version of this activity (before a content update).
    /// They are kept and still count.
    pub earlier_version: bool,
}

#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
pub struct ModuleActivities {
    pub content_id: String,
    pub module_id: String,
    pub module_title: String,
    pub activities: Vec<ActivityView>,
}

#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
pub struct AttemptResult {
    pub outcome: AttemptOutcome,
    /// Markdown explanations the learner may now see.
    pub explanations: Vec<String>,
    pub progress: ActivityProgress,
    /// Module completed or achievements earned by this attempt.
    pub milestones: Milestones,
}

/// A small, dependency-free shuffle; randomness only varies presentation.
pub(crate) fn shuffle<T>(items: &mut [T], mut seed: u64) {
    for i in (1..items.len()).rev() {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        let j = (seed % (i as u64 + 1)) as usize;
        items.swap(i, j);
    }
}

pub(crate) fn random_seed() -> u64 {
    let bytes = uuid::Uuid::new_v4().into_bytes();
    u64::from_le_bytes(bytes[..8].try_into().unwrap_or_default()) | 1
}

fn ids_of(items: &[Value]) -> Vec<&str> {
    items
        .iter()
        .filter_map(|i| i.get("id").and_then(Value::as_str))
        .collect()
}

/// Shuffles `items`; when an answer order is given, never returns that order unchanged.
fn shuffle_items(items: &mut [Value], answer: Option<&[&str]>, seed: u64) {
    shuffle(items, seed);
    if let Some(answer) = answer
        && items.len() > 1
        && ids_of(items) == answer
    {
        items.rotate_left(1);
    }
}

fn strip_explanations(list: Option<&mut Value>) {
    if let Some(Value::Array(items)) = list {
        for item in items {
            if let Some(obj) = item.as_object_mut() {
                obj.remove("explanation");
            }
        }
    }
}

/// The learner's view of an activity (see the module docs).
pub fn learner_view(activity: &Activity, seed: u64) -> Value {
    let Some(source) = activity.data.as_object() else {
        return Value::Object(Map::new());
    };
    let mut data = source.clone();
    data.remove("explanation");
    match activity.kind.as_str() {
        "multiple-choice" => {
            data.remove("correct_option");
            strip_explanations(data.get_mut("options"));
        }
        "multi-select" => {
            data.remove("correct_options");
            strip_explanations(data.get_mut("options"));
        }
        "fill-blanks" => {
            if let Some(Value::Array(blanks)) = data.get_mut("blanks") {
                for blank in blanks {
                    if let Some(obj) = blank.as_object_mut() {
                        obj.retain(|k, _| k == "id");
                    }
                }
            }
        }
        "matching" => {
            data.remove("pairs");
            if let Some(Value::Array(right)) = data.get_mut("right") {
                shuffle_items(right, None, seed);
            }
        }
        "ordering" => {
            let answer: Vec<String> = source
                .get("correct_order")
                .and_then(Value::as_array)
                .map(|a| {
                    a.iter()
                        .filter_map(|v| v.as_str().map(str::to_owned))
                        .collect()
                })
                .unwrap_or_default();
            let answer: Vec<&str> = answer.iter().map(String::as_str).collect();
            data.remove("correct_order");
            if let Some(Value::Array(items)) = data.get_mut("items") {
                shuffle_items(items, Some(&answer), seed);
            }
        }
        "predict-output" => {
            data.remove("expected_output");
        }
        // Tests are not secret (CONTENT_SPECIFICATION §7): the runner needs stdin, files and
        // `check`, and a failing test shows its expected output.
        "code-editor" | "debugging" | "project-step" => {}
        "sql-query" => {
            data.remove("expected");
        }
        // The cases are the specification the learner works from.
        "regex" => {}
        // The runner fetches these with `tdd_harness` only when checking; mutant descriptions
        // stay, because they say what the learner's tests should catch.
        "tdd" => {
            data.remove("reference_solution");
            data.remove("hidden_tests");
            if let Some(Value::Array(mutants)) = data.get_mut("mutants") {
                for mutant in mutants {
                    if let Some(obj) = mutant.as_object_mut() {
                        obj.remove("code");
                    }
                }
            }
        }
        "short-answer" | "practical-task" => {}
        // Not rendered yet: only what a compatibility notice needs.
        _ => {
            data.retain(|k, _| matches!(k.as_str(), "id" | "type" | "version" | "title" | "prompt"))
        }
    }
    Value::Object(data)
}

fn markdown_list(v: &Value, list: &str, ids: &[&str]) -> Vec<String> {
    v.get(list)
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter(|item| {
            item.get("id")
                .and_then(Value::as_str)
                .is_some_and(|id| ids.contains(&id))
        })
        .filter_map(|item| {
            item.get("explanation")
                .and_then(Value::as_str)
                .map(str::to_owned)
        })
        .collect()
}

/// Explanations the learner may see after this attempt.
pub fn explanations(activity: &Value, response: &Response, passed: bool) -> Vec<String> {
    let mut out = match response {
        Response::Choice { selected } => markdown_list(activity, "options", &[selected.as_str()]),
        Response::MultiChoice { selected } => {
            let ids: Vec<&str> = selected.iter().map(String::as_str).collect();
            markdown_list(activity, "options", &ids)
        }
        Response::Blanks { answers } if passed => {
            let ids: Vec<&str> = answers.keys().map(String::as_str).collect();
            markdown_list(activity, "blanks", &ids)
        }
        _ => Vec::new(),
    };
    if passed && let Some(text) = activity.get("explanation").and_then(Value::as_str) {
        out.push(text.to_owned());
    }
    out
}

pub(crate) fn find_activity<'a>(module: &'a Module, activity_id: &str) -> AppResult<&'a Activity> {
    check_id(activity_id, "the activity id")?;
    module
        .activities
        .iter()
        .chain(module.practice.iter().map(|p| &p.activity))
        .find(|a| a.id == activity_id)
        .ok_or_else(|| AppError::new(ErrorCode::NotFound, "this activity is not in the module"))
}

pub(crate) fn context<'a>(
    model: &'a CourseModel,
    module: &'a Module,
    activity: &'a Activity,
) -> ActivityContext<'a> {
    ActivityContext {
        content_id: &model.manifest.content_id,
        module_id: &module.descriptor.id,
        activity: &activity.data,
        // Extra practice earns no XP (ADR-0058).
        module_xp: if module.practice.iter().any(|p| p.activity.id == activity.id) {
            0
        } else {
            module.descriptor.xp_reward
        },
        module_activity_count: module.activities.len(),
    }
}

fn progress_of(
    store: &Store,
    content_id: &str,
    module_id: &str,
    activity_id: &str,
) -> AppResult<ActivityProgress> {
    store
        .activity_progress(content_id, module_id, &[activity_id], &Params::default())?
        .pop()
        .ok_or_else(|| AppError::new(ErrorCode::Internal, "activity progress is missing"))
}

pub fn module_activities(
    store: &Store,
    model: &CourseModel,
    module_id: &str,
) -> AppResult<ModuleActivities> {
    let module = lessons::module(model, module_id)?;
    views(
        store,
        model,
        module,
        &module.activities.iter().collect::<Vec<_>>(),
    )
}

/// One extra exercise (ADR-0058), in the same form as a module's activities.
pub fn practice_activity(
    store: &Store,
    model: &CourseModel,
    module_id: &str,
    activity_id: &str,
) -> AppResult<ModuleActivities> {
    let module = lessons::module(model, module_id)?;
    let practice = module
        .practice
        .iter()
        .find(|p| p.activity.id == activity_id)
        .ok_or_else(|| {
            AppError::new(
                ErrorCode::NotFound,
                "this exercise is no longer in the course",
            )
        })?;
    views(store, model, module, &[&practice.activity])
}

fn views(
    store: &Store,
    model: &CourseModel,
    module: &Module,
    activities: &[&Activity],
) -> AppResult<ModuleActivities> {
    let module_id = module.descriptor.id.as_str();
    let ids: Vec<&str> = activities.iter().map(|a| a.id.as_str()).collect();
    let progress = store.activity_progress(
        &model.manifest.content_id,
        module_id,
        &ids,
        &Params::default(),
    )?;
    let activities = activities
        .iter()
        .zip(progress)
        .map(|(&activity, progress)| {
            let draft = if CODE_TYPES.contains(&activity.kind.as_str()) {
                store.draft(&model.manifest.content_id, module_id, &activity.id)?
            } else {
                None
            };
            let mut data = learner_view(activity, random_seed());
            // ADR-0022: a project step works on the project folder as it stands at that step.
            crate::services::projects::fill_step_view(store, model, activity, &mut data)?;
            Ok(ActivityView {
                id: activity.id.clone(),
                kind: activity.kind.clone(),
                version: activity.version,
                data,
                progress,
                draft,
                earlier_version: store.has_earlier_version_attempts(
                    &model.manifest.content_id,
                    module_id,
                    &activity.id,
                    activity.version,
                )?,
            })
        })
        .collect::<AppResult<Vec<_>>>()?;
    Ok(ModuleActivities {
        content_id: model.manifest.content_id.clone(),
        module_id: module.descriptor.id.clone(),
        module_title: module.descriptor.title.clone(),
        activities,
    })
}

fn invalid(message: impl Into<String>) -> AppError {
    AppError::new(ErrorCode::InvalidArgument, message)
}

/// Parses and bounds a renderer's response before it reaches scoring.
pub fn parse_response(activity: &Activity, response: Value) -> AppResult<Response> {
    if !RENDERED_TYPES.contains(&activity.kind.as_str()) {
        return Err(AppError::new(
            ErrorCode::Unsupported,
            format!(
                "this version of KGPractica cannot record `{}` activities yet",
                activity.kind
            ),
        ));
    }
    let size = serde_json::to_vec(&response).map_or(usize::MAX, |b| b.len());
    let is_run = matches!(
        response.get("kind").and_then(Value::as_str),
        Some("test_run" | "query_result")
    );
    let limit = if is_run {
        MAX_RUN_RESPONSE_BYTES
    } else {
        MAX_RESPONSE_BYTES
    };
    if size > limit {
        return Err(invalid("the response is too large"));
    }
    let response: Response = serde_json::from_value(response)
        .map_err(|_| invalid("the response is not in a recognized format"))?;
    let text_limit = activity
        .data
        .get("max_length")
        .and_then(Value::as_u64)
        .map_or(DEFAULT_TEXT_LIMIT, |n| n as usize);
    match &response {
        Response::FreeText { text } if text.chars().count() > text_limit => Err(invalid(format!(
            "the answer is longer than {text_limit} characters"
        ))),
        Response::FreeText { text } if text.trim().is_empty() => {
            Err(invalid("the answer is empty"))
        }
        Response::PredictedOutput { output } if output.chars().count() > 100_000 => {
            Err(invalid("the predicted output is too long"))
        }
        Response::TestRun { results }
            if results.iter().any(|r| {
                r.stdout.len() > MAX_STREAM_BYTES || r.stderr.len() > MAX_STREAM_BYTES
            }) =>
        {
            Err(invalid("a test's output is larger than the runtime allows"))
        }
        Response::RegexChecks { pattern, .. } if pattern.chars().count() > MAX_PATTERN_CHARS => {
            Err(invalid("the pattern is too long"))
        }
        Response::QueryResult { columns, rows }
            if columns.len() > MAX_QUERY_COLUMNS
                || rows.len() > MAX_QUERY_ROWS
                || rows.iter().any(|r| {
                    r.len() != columns.len() || r.iter().any(|v| v.is_array() || v.is_object())
                }) =>
        {
            Err(invalid("the query result is malformed or too large"))
        }
        _ => Ok(response),
    }
}

fn check_hints(activity: &Activity, hints_used: u32) -> AppResult<()> {
    let available = activity
        .data
        .get("hints")
        .and_then(Value::as_array)
        .map_or(0, Vec::len);
    if hints_used as usize > available {
        return Err(invalid("more hints were counted than the activity has"));
    }
    Ok(())
}

/// `started_at` must be an RFC 3339 time no later than now (one minute of clock skew).
pub fn check_started_at(started_at: &str, now: &str) -> AppResult<String> {
    use time::OffsetDateTime;
    use time::format_description::well_known::Rfc3339;
    let start = OffsetDateTime::parse(started_at, &Rfc3339)
        .map_err(|_| invalid("the start time is not valid"))?;
    let now =
        OffsetDateTime::parse(now, &Rfc3339).map_err(|_| invalid("the clock is not valid"))?;
    if start > now + time::Duration::minutes(1) {
        return Err(invalid("the start time is in the future"));
    }
    let start = start
        .to_offset(time::UtcOffset::UTC)
        .replace_nanosecond(0)
        .unwrap_or(start);
    start
        .format(&Rfc3339)
        .map_err(|_| invalid("the start time is not valid"))
}

pub struct Submission {
    pub module_id: String,
    pub activity_id: String,
    pub response: Value,
    pub hints_used: u32,
    pub started_at: String,
    /// Runtime engine and versions, as reported by the worker; informational only.
    pub runtime_meta: Option<Value>,
}

/// Runtime metadata must be a small object of short strings (engine names and versions).
pub fn check_runtime_meta(meta: Option<Value>) -> AppResult<Option<Value>> {
    let Some(meta) = meta else {
        return Ok(None);
    };
    let flat = meta.as_object().is_some_and(|o| {
        o.len() <= 16
            && o.iter()
                .all(|(k, v)| k.len() <= 64 && v.as_str().is_some_and(|s| s.len() <= 256))
    });
    let small = serde_json::to_vec(&meta).is_ok_and(|b| b.len() <= MAX_RUNTIME_META_BYTES);
    if flat && small {
        Ok(Some(meta))
    } else {
        Err(invalid(
            "the runtime details are not in the expected format",
        ))
    }
}

pub fn submit(
    store: &mut Store,
    model: &CourseModel,
    submission: Submission,
) -> AppResult<AttemptResult> {
    let module = lessons::module(model, &submission.module_id)?;
    let activity = find_activity(module, &submission.activity_id)?;
    let response = parse_response(activity, submission.response)?;
    check_hints(activity, submission.hints_used)?;
    let now = clock::now_rfc3339();
    let started_at = check_started_at(&submission.started_at, &now)?;
    let runtime_meta = check_runtime_meta(submission.runtime_meta)?;
    let input = AttemptInput {
        response: response.clone(),
        hints_used: submission.hints_used,
        started_at,
        submitted_at: now,
        local_date: clock::local_date(),
        assessment_session_id: None,
        runtime_meta,
    };
    let outcome = store.submit_attempt(
        &context(model, module, activity),
        &input,
        &Params::default(),
    )?;
    let explanations = explanations(&activity.data, &response, outcome.passed);
    let progress = progress_of(
        store,
        &model.manifest.content_id,
        &module.descriptor.id,
        &activity.id,
    )?;
    let milestones =
        progression::after_progress(store, model, &module.descriptor.id, &input.submitted_at)?;
    Ok(AttemptResult {
        outcome,
        explanations,
        progress,
        milestones,
    })
}

pub fn self_review(
    store: &mut Store,
    model: &CourseModel,
    module_id: &str,
    activity_id: &str,
    attempt_id: i64,
    met: &[String],
) -> AppResult<AttemptResult> {
    let module = lessons::module(model, module_id)?;
    let activity = find_activity(module, activity_id)?;
    if attempt_id <= 0 {
        return Err(invalid("the attempt id is not valid"));
    }
    if met.len() > 20 {
        return Err(invalid("too many rubric criteria"));
    }
    for id in met {
        check_id(id, "a rubric criterion id")?;
    }
    let outcome = store.record_self_review(
        &context(model, module, activity),
        attempt_id,
        met,
        &clock::now_rfc3339(),
        &Params::default(),
    )?;
    let mut explanations = Vec::new();
    if let Some(text) = activity.data.get("explanation").and_then(Value::as_str) {
        explanations.push(text.to_owned());
    }
    let progress = progress_of(
        store,
        &model.manifest.content_id,
        &module.descriptor.id,
        &activity.id,
    )?;
    let milestones = progression::after_progress(store, model, module_id, &clock::now_rfc3339())?;
    Ok(AttemptResult {
        outcome,
        explanations,
        progress,
        milestones,
    })
}

/// What the TDD checks run against (ADR-0018). Not shown to the learner, but delivered to their
/// machine like all course content, so it cannot be kept secret.
#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
pub struct TddHarness {
    pub reference_solution: String,
    pub mutants: Vec<TddMutant>,
    pub hidden_tests: String,
}

#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
pub struct TddMutant {
    pub id: String,
    pub code: String,
}

pub fn tdd_harness(
    model: &CourseModel,
    module_id: &str,
    activity_id: &str,
) -> AppResult<TddHarness> {
    let module = lessons::module(model, module_id)?;
    let activity = find_activity(module, activity_id)?;
    if activity.kind != "tdd" {
        return Err(invalid("only TDD activities have a test harness"));
    }
    let text = |key: &str| {
        activity
            .data
            .get(key)
            .and_then(Value::as_str)
            .map(str::to_owned)
            .ok_or_else(|| {
                AppError::new(
                    ErrorCode::ContentInvalid,
                    format!("the activity has no `{key}`"),
                )
            })
    };
    let mutants = activity
        .data
        .get("mutants")
        .and_then(Value::as_array)
        .map(|list| {
            list.iter()
                .filter_map(|m| {
                    Some(TddMutant {
                        id: m.get("id")?.as_str()?.to_owned(),
                        code: m.get("code")?.as_str()?.to_owned(),
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    Ok(TddHarness {
        reference_solution: text("reference_solution")?,
        mutants,
        hidden_tests: text("hidden_tests")?,
    })
}

/// Saves the learner's unsubmitted code for a coding activity.
pub fn save_draft(
    store: &Store,
    model: &CourseModel,
    module_id: &str,
    activity_id: &str,
    code: &str,
) -> AppResult<()> {
    let module = lessons::module(model, module_id)?;
    let activity = find_activity(module, activity_id)?;
    if !CODE_TYPES.contains(&activity.kind.as_str()) {
        return Err(invalid("only coding activities have drafts"));
    }
    if code.chars().count() > MAX_DRAFT_CHARS {
        return Err(invalid(format!(
            "the code is longer than {MAX_DRAFT_CHARS} characters"
        )));
    }
    store.save_draft(
        &model.manifest.content_id,
        &module.descriptor.id,
        &activity.id,
        code,
        &clock::now_rfc3339(),
    )?;
    Ok(())
}

#[cfg(test)]
mod tests;
