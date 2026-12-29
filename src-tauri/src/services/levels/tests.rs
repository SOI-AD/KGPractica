use std::path::Path;

use serde_json::json;

use super::*;
use crate::services::real_time;
use kgpractica_content::loader::{app_version, load_course};

const T0: &str = "2026-12-14T10:00:00Z";

fn fixture() -> CourseModel {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../test-fixtures/courses/valid-full");
    load_course(&root, &app_version())
        .model
        .expect("fixture is valid")
}

fn pass(store: &mut Store, model: &CourseModel, module: &str, activity: &str, response: Value) {
    activities::submit(
        store,
        model,
        activities::Submission {
            module_id: module.into(),
            activity_id: activity.into(),
            response,
            hints_used: 0,
            started_at: "2026-01-01T00:00:00Z".into(),
            runtime_meta: None,
        },
    )
    .unwrap();
}

fn states(m: &PathModule) -> Vec<LevelState> {
    m.levels.iter().map(|l| l.state).collect()
}

fn answer(module: &str, activity: &str, response: Value) -> PlacementAnswer {
    PlacementAnswer {
        module_id: module.into(),
        activity_id: activity.into(),
        response,
    }
}

#[test]
fn levels_open_one_at_a_time_and_stay_replayable() {
    let model = fixture();
    let mut store = Store::open_in_memory(T0).unwrap();
    let path = course_path(&store, &model).unwrap();
    let m1 = &path.modules[0];
    assert_eq!(m1.levels.len(), 13);
    assert_eq!(m1.levels[0].state, LevelState::Current);
    assert!(m1.levels[1..].iter().all(|l| l.state == LevelState::Locked));
    assert!(m1.levels[0].has_story && m1.levels[0].has_learn && !m1.levels[1].has_story);
    assert_eq!(
        m1.checkpoint.as_ref().unwrap().state,
        CheckpointState::Locked
    );
    // The next module is locked, level by level.
    assert!(
        path.modules[1]
            .levels
            .iter()
            .all(|l| l.state == LevelState::Locked)
    );
    assert_eq!(
        path.current,
        PathPosition::Level {
            module_id: "m1-basics".into(),
            module_title: m1.title.clone(),
            activity_id: "mc-1".into(),
            number: 1,
        }
    );

    pass(
        &mut store,
        &model,
        "m1-basics",
        "mc-1",
        json!({"kind": "choice", "selected": "a"}),
    );
    let m1 = &course_path(&store, &model).unwrap().modules[0];
    assert_eq!(
        states(m1)[..3],
        [LevelState::Done, LevelState::Current, LevelState::Locked]
    );

    // A wrong answer leaves the level current.
    pass(
        &mut store,
        &model,
        "m1-basics",
        "ms-1",
        json!({"kind": "multi_choice", "selected": ["a"]}),
    );
    let m1 = &course_path(&store, &model).unwrap().modules[0];
    assert_eq!(m1.levels[1].state, LevelState::Current);
}

#[test]
fn level_cards_carry_the_story_and_learn_text() {
    let model = fixture();
    let card = level_card(&model, "m1-basics", "mc-1").unwrap();
    assert_eq!((card.number, card.count), (1, 13));
    assert_eq!(card.story.unwrap().title, "Your first day");
    assert!(card.learn_markdown.unwrap().contains("variable"));
    assert_eq!(
        card.learn_file.as_deref(),
        Some("modules/m1-basics/learn/01-names.md")
    );
    let plain = level_card(&model, "m1-basics", "ms-1").unwrap();
    assert!(plain.story.is_none() && plain.learn_markdown.is_none());
    // A module without `levels`: the whole lesson is level 1's Learn card.
    let m2 = level_card(&model, "m2-data", "mc-1").unwrap();
    assert_eq!(m2.learn_file.as_deref(), Some("modules/m2-data/lesson.md"));
    assert_eq!(
        level_card(&model, "m1-basics", "nope").unwrap_err().code,
        ErrorCode::NotFound
    );
}

#[test]
fn placement_opens_earlier_modules_without_completing_them() {
    let model = fixture();
    let store = Store::open_in_memory(T0).unwrap();
    let before = course_path(&store, &model).unwrap().placement;
    assert!(before.available && before.offered && !before.taken);
    assert_eq!(before.question_count, 3);

    let questions = placement_questions(&model).unwrap();
    assert_eq!(questions.len(), 3);
    let text = serde_json::to_string(&questions).unwrap();
    assert!(!text.contains("correct_option"), "no answer keys: {text}");

    // m1 all right, m2 wrong: start at m2.
    let result = submit_placement(
        &store,
        &model,
        vec![
            answer(
                "m1-basics",
                "mc-1",
                json!({"kind": "choice", "selected": "a"}),
            ),
            answer(
                "m1-basics",
                "ms-1",
                json!({"kind": "multi_choice", "selected": ["a", "c"]}),
            ),
            answer(
                "m2-data",
                "mc-1",
                json!({"kind": "choice", "selected": "b"}),
            ),
        ],
    )
    .unwrap();
    assert_eq!((result.correct, result.total), (2, 3));
    assert_eq!(result.placed_out, ["M1 Basics"]);
    assert_eq!(
        result.start_title.as_deref(),
        Some(model.modules[1].descriptor.title.as_str())
    );

    let path = course_path(&store, &model).unwrap();
    let (m1, m2) = (&path.modules[0], &path.modules[1]);
    assert!(m1.placed_out && !m1.complete);
    assert!(m1.levels.iter().all(|l| l.state == LevelState::Open));
    assert_eq!(m1.checkpoint.as_ref().unwrap().state, CheckpointState::Open);
    // m2 waits for m1's checkpoint no longer.
    assert!(m2.unlocked && m2.waiting_for.is_empty());
    assert_eq!(m2.levels[0].state, LevelState::Current);
    // Placed out but not complete: its checkpoint is what comes next.
    assert_eq!(
        path.current,
        PathPosition::Checkpoint {
            module_id: "m1-basics".into(),
            module_title: m1.title.clone(),
        }
    );
    assert!(path.placement.taken && !path.placement.offered);
    assert_eq!(path.placement.placed_module_title, result.start_title);
    let progress = progression::course_progress(&store, &model).unwrap();
    assert_eq!(
        progress.completed_modules, 0,
        "placement never completes a module"
    );

    // Taken once.
    let again = submit_placement(&store, &model, vec![]).unwrap_err();
    assert_eq!(again.code, ErrorCode::InvalidArgument);
}

#[test]
fn a_missed_or_skipped_first_question_places_at_the_start() {
    let model = fixture();
    let store = Store::open_in_memory(T0).unwrap();
    let result = submit_placement(
        &store,
        &model,
        vec![answer("m1-basics", "mc-1", Value::Null)],
    )
    .unwrap();
    assert_eq!(result.correct, 0);
    assert!(result.placed_out.is_empty());
    let path = course_path(&store, &model).unwrap();
    assert!(!path.modules[0].placed_out && !path.modules[1].unlocked);
}

#[test]
fn placement_is_offered_only_before_the_course_starts() {
    let model = fixture();
    let mut store = Store::open_in_memory(T0).unwrap();
    pass(
        &mut store,
        &model,
        "m1-basics",
        "mc-1",
        json!({"kind": "choice", "selected": "a"}),
    );
    let p = course_path(&store, &model).unwrap().placement;
    assert!(p.available && !p.offered && !p.taken);
}

/// ADR-0060: the fixture's modules, one a day from 4 January 2027, 9:00 in India (03:30 UTC).
fn scheduled(require_previous: bool, start: Option<&str>) -> CourseModel {
    let mut model = fixture();
    model.course.schedule = Some(
        serde_json::from_value(json!({
            "unit": "day", "start_date": start, "time": "09:00", "utc_offset": "+05:30",
            "require_previous": require_previous,
        }))
        .unwrap(),
    );
    model
}

#[test]
fn a_schedule_opens_modules_at_their_time() {
    let model = scheduled(false, Some("2027-01-04"));
    let mut store = Store::open_in_memory(T0).unwrap();
    let at = |store: &Store, now: &str| course_path_at(store, &model, now).unwrap();

    let before = at(&store, "2027-01-04T03:29:59Z");
    assert!(before.modules.iter().all(|m| !m.unlocked));
    assert_eq!(
        before.current,
        PathPosition::Waiting {
            module_id: "m1-basics".into(),
            module_title: model.modules[0].descriptor.title.clone(),
            opens_at: "2027-01-04T03:30:00Z".into(),
        }
    );
    let first = at(&store, "2027-01-04T03:30:00Z");
    assert!(first.modules[0].unlocked && first.modules[0].opens_at.is_none());
    assert_eq!(
        first.modules[1].opens_at.as_deref(),
        Some("2027-01-05T03:30:00Z")
    );
    // Only the time counts: the second module opens although the first is not finished.
    let second = at(&store, "2027-01-05T03:30:00Z");
    assert!(second.modules[1].unlocked && second.modules[1].waiting_for.is_empty());

    // A checkpoint follows its module, and a started module stays open if the clock goes back.
    // The computer says it is February; GitHub has confirmed nothing.
    let view =
        crate::services::assessments::view(&mut store, &model, "m1-basics", "2027-02-01T00:00:00Z")
            .unwrap();
    assert!(!view.can_start && view.blocked_reason.unwrap().contains("not open yet"));
    pass(
        &mut store,
        &model,
        "m1-basics",
        "mc-1",
        json!({"kind": "choice", "selected": "a"}),
    );
    assert!(at(&store, "2027-01-01T00:00:00Z").modules[0].unlocked);
}

#[test]
fn a_schedule_can_also_need_the_module_before() {
    let model = scheduled(true, Some("2027-01-04"));
    let store = Store::open_in_memory(T0).unwrap();
    let path = course_path_at(&store, &model, "2027-02-01T00:00:00Z").unwrap();
    assert!(path.modules[0].unlocked && !path.modules[1].unlocked);
    assert_eq!(
        path.modules[1].waiting_for,
        [model.modules[0].descriptor.title.clone()]
    );
    assert_eq!(path.modules[1].opens_at, None);

    // The placement test skips modules, not days.
    let record = PlacementRecord {
        taken_at: T0.into(),
        placed_module: Some("m2-data".into()),
        answers: "[]".into(),
    };
    store
        .record_placement(&model.manifest.content_id, &record)
        .unwrap();
    let path = course_path_at(&store, &model, "2027-01-04T12:00:00Z").unwrap();
    assert!(path.modules[0].unlocked && !path.modules[1].unlocked);
    let path = course_path_at(&store, &model, "2027-01-05T12:00:00Z").unwrap();
    assert!(path.modules[1].unlocked);
}

#[test]
fn closed_modules_are_not_shown_and_previews_open_everything() {
    let model = scheduled(true, Some("2099-01-01"));
    let store = Store::open_in_memory(T0).unwrap();
    let error = progression::require_open(&store, &model, "m1-basics").unwrap_err();
    assert!(error.message.contains("not open yet"));
    assert!(progression::require_open(&store, &fixture(), "m2-data").is_ok());
    let project = crate::services::projects::project(&store, &model)
        .unwrap()
        .unwrap();
    assert!(project.files.is_empty());

    // Starting from joining, the first module is open at once.
    let joining = scheduled(true, None);
    assert!(progression::require_open(&store, &joining, "m1-basics").is_err());
    let mut store = store;
    check_time(&mut store, &joining, "2027-01-04T10:00:00Z");
    assert!(progression::require_open(&store, &joining, "m1-basics").is_ok());
}

fn check_time(store: &mut Store, model: &CourseModel, at: &str) -> real_time::CourseTime {
    let sealer = crate::services::integrity::Sealer::new(&[]);
    real_time::check(store, &sealer, model, clock::parse(at)).unwrap()
}

fn open_modules(store: &Store, model: &CourseModel) -> Vec<bool> {
    let path = course_path(store, model).unwrap();
    path.modules.iter().map(|m| m.unlocked).collect()
}

#[test]
fn only_githubs_clock_opens_a_module() {
    let model = scheduled(false, Some("2020-01-06"));
    let mut store = Store::open_in_memory(T0).unwrap();
    // The computer's clock is years past both openings, and nothing opens.
    assert_eq!(open_modules(&store, &model), [false, false]);
    let sealer = crate::services::integrity::Sealer::new(&[]);
    let offline = real_time::check(&mut store, &sealer, &model, None).unwrap();
    assert_eq!(offline.next_check_seconds, Some(60));
    assert_eq!(open_modules(&store, &model), [false, false]);

    // 03:30 UTC is 9:00 in India. Ten seconds early: ask again just after the opening.
    let early = check_time(&mut store, &model, "2020-01-06T03:29:50Z");
    assert_eq!(early.next_check_seconds, Some(11));
    let first = check_time(&mut store, &model, "2020-01-06T03:30:01Z");
    assert_eq!(
        (first.next_check_seconds, first.cleared),
        (Some(600), false)
    );
    assert_eq!(open_modules(&store, &model), [true, false]);
    let last = check_time(&mut store, &model, "2020-01-07T03:30:00Z");
    assert_eq!(last.next_check_seconds, None);
    assert_eq!(open_modules(&store, &model), [true, true]);
    // Another server a little behind changes nothing.
    assert!(!check_time(&mut store, &model, "2020-01-07T03:29:00Z").cleared);
    assert_eq!(open_modules(&store, &model), [true, true]);
    // A course without a schedule never asks.
    assert_eq!(
        check_time(&mut store, &fixture(), "2020-01-07T03:30:00Z").next_check_seconds,
        None
    );
}

#[test]
fn joining_counts_from_githubs_first_answer() {
    let model = scheduled(false, None);
    let mut store = Store::open_in_memory(T0).unwrap();
    check_time(&mut store, &model, "2027-01-04T10:00:00Z");
    assert_eq!(open_modules(&store, &model), [true, false]);
    check_time(&mut store, &model, "2027-01-05T03:30:00Z");
    assert_eq!(open_modules(&store, &model), [true, true]);
}

#[test]
fn work_done_with_a_forged_time_is_cleared() {
    let model = scheduled(false, Some("2027-01-04"));
    let mut store = Store::open_in_memory(T0).unwrap();
    let id = &model.manifest.content_id;
    let right = || json!({"kind": "choice", "selected": "a"});
    check_time(&mut store, &model, "2027-01-04T04:00:00Z");
    pass(&mut store, &model, "m1-basics", "mc-1", right());
    let honest = store.xp_total(id).unwrap();

    // Someone writes a later time into the database and works in the second module.
    store.record_confirmed_time("2027-01-05T04:00:00Z").unwrap();
    assert_eq!(open_modules(&store, &model), [true, true]);
    pass(&mut store, &model, "m2-data", "mc-1", right());
    store
        .save_draft(id, "m2-data", "gb-1", "early()", T0)
        .unwrap();
    assert!(store.xp_total(id).unwrap() > honest);
    let attempts = store.attempt_log(id).unwrap().len();

    let found = check_time(&mut store, &model, "2027-01-04T12:00:00Z");
    assert!(found.cleared && found.next_check_seconds.is_some());
    let modules = progression::modules(&store, &model).unwrap();
    assert!(
        modules[0].unlocked && modules[0].activities_passed == 1,
        "honest work stays"
    );
    assert!(!modules[1].unlocked && !modules[1].started && modules[1].activities_passed == 0);
    assert_eq!(store.draft(id, "m2-data", "gb-1").unwrap(), None);
    assert_eq!(store.xp_total(id).unwrap(), honest);
    let flags = store.integrity_flags(id).unwrap();
    assert_eq!(
        (flags.len(), flags[0].kind.as_str()),
        (1, "schedule_bypassed")
    );
    // The record of what happened is kept, and one act gives one flag.
    assert_eq!(store.attempt_log(id).unwrap().len(), attempts);
    assert!(!check_time(&mut store, &model, "2027-01-04T12:10:00Z").cleared);

    // On its day the module opens empty, and the work counts again.
    check_time(&mut store, &model, "2027-01-05T03:30:00Z");
    let m2 = &course_path(&store, &model).unwrap().modules[1];
    assert!(m2.unlocked && m2.levels[0].state == LevelState::Current);
    pass(&mut store, &model, "m2-data", "mc-1", right());
    assert_eq!(
        progression::modules(&store, &model).unwrap()[1].activities_passed,
        1
    );
}

#[test]
fn a_postponed_schedule_clears_nothing() {
    let mut store = Store::open_in_memory(T0).unwrap();
    let model = scheduled(false, Some("2027-01-04"));
    check_time(&mut store, &model, "2027-01-04T04:00:00Z");
    pass(
        &mut store,
        &model,
        "m1-basics",
        "mc-1",
        json!({"kind": "choice", "selected": "a"}),
    );
    let later = scheduled(false, Some("2027-02-01"));
    assert!(!check_time(&mut store, &later, "2027-01-04T05:00:00Z").cleared);
    assert_eq!(open_modules(&store, &later), [true, false]);
}

#[test]
fn githubs_date_header_is_read() {
    let at = crate::services::github::parse_http_date("Tue, 29 Dec 2026 03:30:00 GMT").unwrap();
    assert_eq!(clock::format(at), "2026-12-29T03:30:00Z");
    assert!(crate::services::github::parse_http_date("yesterday").is_none());
}

/// Needs the internet: `cargo test -p kgpractica --lib githubs_clock_answers -- --ignored`.
#[test]
#[ignore = "asks GitHub"]
fn githubs_clock_answers() {
    use crate::services::github::{GitHubHttp, HttpGitHub};
    let at = HttpGitHub::new().unwrap().server_time().unwrap();
    assert!(at.year() >= 2026, "{at}");
}
