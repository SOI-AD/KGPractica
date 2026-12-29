//! The real time for courses with a schedule (ADR-0061). A module opens when GitHub's clock has
//! passed its opening, so changing the computer's date does nothing. If the saved time was
//! forged, the next check returns every module that is not open yet to a clean start.

use serde::Serialize;
use serde_json::json;
use time::{Duration, OffsetDateTime};
use ts_rs::TS;

use kgpractica_content::model::CourseModel;
use kgpractica_store::Store;
use kgpractica_store::integrity::NewFlag;
use kgpractica_store::real_time::SCHEDULE_BYPASSED;

use crate::clock;
use crate::error::AppResult;
use crate::services::integrity::Sealer;
use crate::services::{authoring, progression, projects};

/// GitHub's servers may differ by a little, and its header has whole seconds.
const TOLERANCE: Duration = Duration::minutes(5);
/// While a module waits: often enough after sleep or a lost connection.
const LONGEST_WAIT: i64 = 600;
const RETRY: u32 = 60;

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[ts(export)]
pub struct CourseTime {
    /// Ask again after this many seconds; `None` when no module waits for its time.
    pub next_check_seconds: Option<u32>,
    /// Modules were returned to a clean start now.
    pub cleared: bool,
}

const NOTHING: CourseTime = CourseTime {
    next_check_seconds: None,
    cleared: false,
};

/// The time GitHub last confirmed. Before the first check nothing is open.
pub fn confirmed(store: &Store) -> AppResult<OffsetDateTime> {
    Ok(store
        .confirmed_time()?
        .and_then(|t| clock::parse(&t))
        .unwrap_or(OffsetDateTime::UNIX_EPOCH))
}

/// Whether this course needs the real time at all.
pub fn needed(store: &Store, model: &CourseModel) -> AppResult<bool> {
    Ok(model.course.schedule.is_some() && !authoring::is_preview(store)?)
}

/// `server`: GitHub's time, or `None` when it could not be reached.
pub fn check(
    store: &mut Store,
    sealer: &Sealer,
    model: &CourseModel,
    server: Option<OffsetDateTime>,
) -> AppResult<CourseTime> {
    if !needed(store, model)? {
        return Ok(NOTHING);
    }
    let Some(server) = server else {
        return Ok(CourseTime {
            next_check_seconds: Some(RETRY),
            cleared: false,
        });
    };
    let content_id = &model.manifest.content_id;
    let now = clock::format(server);
    let before = confirmed(store)?;
    let forged = before > server + TOLERANCE;
    if forged || before < server {
        store.record_confirmed_time(&now)?;
    }
    store.record_course_join(content_id, &now)?;
    let cleared = forged && clear_early_work(store, sealer, model, before, &now)?;

    // From here on the confirmed time is the real one.
    let real = confirmed(store)?;
    let next = progression::modules(store, model)?
        .iter()
        .filter_map(|m| m.opens_at.as_deref().and_then(clock::parse))
        .min()
        .map(|at| {
            // One second more: the header leaves out fractions.
            let wait = (at - real).whole_seconds() + 1;
            wait.clamp(1, LONGEST_WAIT) as u32
        });
    Ok(CourseTime {
        next_check_seconds: next,
        cleared,
    })
}

fn clear_early_work(
    store: &mut Store,
    sealer: &Sealer,
    model: &CourseModel,
    forged: OffsetDateTime,
    now: &str,
) -> AppResult<bool> {
    let content_id = &model.manifest.content_id;
    let worked = store.modules_with_work(content_id)?;
    let early: Vec<String> = progression::not_yet_due(store, model)?
        .into_iter()
        .filter(|id| worked.contains(id))
        .collect();
    if early.is_empty() {
        return Ok(false);
    }
    // Files that a step of these modules added. Changes to older files cannot be told apart.
    let adds = |s: &projects::StepRef<'_>| -> Vec<String> {
        s.activity.data["files"]
            .as_object()
            .map(|f| f.keys().cloned().collect())
            .unwrap_or_default()
    };
    let steps = projects::steps(model);
    let (theirs, others): (Vec<_>, Vec<_>) = steps
        .iter()
        .partition(|s| early.iter().any(|m| m == s.module_id));
    let kept: Vec<String> = others.iter().flat_map(|s| adds(s)).collect();
    let files: Vec<String> = theirs
        .iter()
        .flat_map(|s| adds(s))
        .filter(|f| !kept.contains(f))
        .collect();
    let flag = store.clear_modules(
        content_id,
        &NewFlag {
            flag_uid: &format!("schedule-{}", uuid::Uuid::new_v4().simple()),
            kind: SCHEDULE_BYPASSED,
            detected_at: now,
            window_start: now,
            details: json!({ "modules": early, "forged_time": clock::format(forged) }),
            imported_from_fork: false,
        },
        &early,
        &files,
    )?;
    if let Some(flag) = &flag {
        crate::logging::warn("integrity", "work done before its opening was cleared");
        sealer.seal(
            store,
            content_id,
            json!({"type": "consequences_applied", "flag": flag}),
            now,
        )?;
    }
    Ok(flag.is_some())
}
