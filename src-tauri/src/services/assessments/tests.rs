use std::path::Path;

use serde_json::json;

use super::*;
use crate::services::progression::{self, NextStep};
use kgpractica_content::loader::{app_version, load_course};

const T0: &str = "2026-12-14T10:00:00Z";

fn at(seconds: i64) -> String {
    format_time(parse_time(T0).unwrap() + time::Duration::seconds(seconds))
}

fn fixture() -> CourseModel {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../test-fixtures/courses/valid-full");
    load_course(&root, &app_version())
        .model
        .expect("fixture is valid")
}

fn choose(x: &str) -> Value {
    json!({"kind": "choice", "selected": x})
}

fn tests_pass() -> Value {
    json!({"kind": "test_run", "results": [
        {"id": "t1", "stdout": "6\n", "stderr": "", "exit_code": 0, "timed_out": false, "check_passed": null},
        {"id": "t2", "stdout": "6\n", "stderr": "", "exit_code": 0, "timed_out": false, "check_passed": true}
    ]})
}

/// Passes the required practice activity of a module.
fn practise(store: &mut Store, model: &CourseModel, module: &str, activity: &str, response: Value) {
    activities::submit(
        store,
        model,
        activities::Submission {
            module_id: module.into(),
            activity_id: activity.into(),
            response,
            hints_used: 0,
            // Practice uses the real clock, so its start must be in the past.
            started_at: "2026-01-01T00:00:00Z".into(),
            runtime_meta: None,
        },
    )
    .unwrap();
}

/// Opens every module's checkpoint, as finishing all its levels would (here through a placement
/// that placed out every module), so a test can go straight to the checkpoint.
fn levels_done(store: &Store, model: &CourseModel) {
    placed_until(store, model, None);
}

/// Places out every module before `module` (all of them for `None`).
fn placed_until(store: &Store, model: &CourseModel, module: Option<&str>) {
    store
        .record_placement(
            &model.manifest.content_id,
            &kgpractica_store::placements::PlacementRecord {
                taken_at: T0.into(),
                placed_module: module.map(str::to_owned),
                answers: "[]".into(),
            },
        )
        .unwrap();
}

#[test]
fn the_checkpoint_waits_for_every_level() {
    let model = fixture();
    let mut store = Store::open_in_memory(T0).unwrap();
    let v = view(&mut store, &model, "m1-basics", T0).unwrap();
    assert!(!v.can_start);
    assert!(v.blocked_reason.unwrap().contains("Finish every level"));
    assert!(start(&mut store, &model, "m1-basics", T0).is_err());
    // One level passed is not enough.
    practise(&mut store, &model, "m1-basics", "mc-1", choose("a"));
    assert!(!view(&mut store, &model, "m1-basics", T0).unwrap().can_start);
    levels_done(&store, &model);
    let v = view(&mut store, &model, "m1-basics", T0).unwrap();
    assert!(v.can_start && v.blocked_reason.is_none());
}

#[test]
fn accommodation_setting() {
    let store = Store::open_in_memory(T0).unwrap();
    assert_eq!(accommodation(&store).unwrap(), Some(100));
    set_accommodation(&store, "150").unwrap();
    assert_eq!(accommodation(&store).unwrap(), Some(150));
    set_accommodation(&store, "none").unwrap();
    assert_eq!(accommodation(&store).unwrap(), None);
    assert_eq!(
        set_accommodation(&store, "300").unwrap_err().code,
        ErrorCode::InvalidArgument
    );
}

#[test]
fn intro_shows_the_effective_limit() {
    let model = fixture();
    let mut store = Store::open_in_memory(T0).unwrap();
    levels_done(&store, &model);
    let v = view(&mut store, &model, "m1-basics", T0).unwrap();
    assert_eq!(
        (v.question_count, v.passing_percent, v.time_limit_minutes),
        (2, 70, Some(20))
    );
    assert_eq!(
        (v.effective_limit_seconds, v.multiplier_percent),
        (Some(1200), Some(100))
    );
    assert!(v.can_start && v.session.is_none() && v.history.is_empty());
    set_accommodation(&store, "150").unwrap();
    assert_eq!(
        view(&mut store, &model, "m1-basics", T0)
            .unwrap()
            .effective_limit_seconds,
        Some(1800)
    );
    set_accommodation(&store, "none").unwrap();
    let untimed = view(&mut store, &model, "m1-basics", T0).unwrap();
    assert_eq!(
        (untimed.effective_limit_seconds, untimed.multiplier_percent),
        (None, None)
    );
    let err = view(&mut store, &model, "nope", T0).unwrap_err();
    assert_eq!(err.code, ErrorCode::NotFound);
}

#[test]
fn a_session_keeps_its_order_hides_hints_and_reveals_nothing_while_open() {
    let model = fixture();
    let mut store = Store::open_in_memory(T0).unwrap();
    levels_done(&store, &model);
    let s = start(&mut store, &model, "m1-basics", T0).unwrap();
    assert_eq!(s.deadline.as_deref(), Some(at(1200).as_str()));
    let order: Vec<String> = s.questions.iter().map(|q| q.activity.id.clone()).collect();
    let mut sorted = order.clone();
    sorted.sort();
    assert_eq!(sorted, ["code-py", "mc-1"]);
    for q in &s.questions {
        assert!(
            q.activity.data.get("hints").is_none(),
            "no hints in assessments"
        );
        assert!(q.activity.data.get("correct_option").is_none());
    }
    let again = view(&mut store, &model, "m1-basics", &at(60)).unwrap();
    let reloaded: Vec<String> = again
        .session
        .unwrap()
        .questions
        .iter()
        .map(|q| q.activity.id.clone())
        .collect();
    assert_eq!(reloaded, order, "same order after reopening");
    assert!(
        start(&mut store, &model, "m1-basics", &at(61)).is_err(),
        "one attempt at a time"
    );

    let saved = save_answer(
        &mut store,
        &model,
        "m1-basics",
        s.session_id,
        "mc-1",
        choose("b"),
        &at(120),
    )
    .unwrap();
    assert!(!saved.needs_review);
    let resumed = view(&mut store, &model, "m1-basics", &at(130))
        .unwrap()
        .session
        .unwrap();
    let mc = resumed
        .questions
        .iter()
        .find(|q| q.activity.id == "mc-1")
        .unwrap();
    assert_eq!(
        mc.response,
        Some(choose("b")),
        "the saved answer comes back"
    );

    let wrong = save_answer(
        &mut store,
        &model,
        "m1-basics",
        s.session_id,
        "ms-1",
        choose("a"),
        &at(140),
    );
    assert_eq!(
        wrong.unwrap_err().code,
        ErrorCode::InvalidArgument,
        "not in this assessment"
    );
    let late = save_answer(
        &mut store,
        &model,
        "m1-basics",
        s.session_id,
        "mc-1",
        choose("a"),
        &at(1206),
    );
    assert_eq!(
        late.unwrap_err().code,
        ErrorCode::InvalidArgument,
        "time is over"
    );
}

#[test]
fn scoring_unanswered_questions_and_retakes() {
    let model = fixture();
    let mut store = Store::open_in_memory(T0).unwrap();
    levels_done(&store, &model);
    let s = start(&mut store, &model, "m1-basics", T0).unwrap();
    save_answer(
        &mut store,
        &model,
        "m1-basics",
        s.session_id,
        "mc-1",
        choose("b"),
        &at(10),
    )
    .unwrap();
    // Changing an answer: the latest one counts.
    save_answer(
        &mut store,
        &model,
        "m1-basics",
        s.session_id,
        "mc-1",
        choose("a"),
        &at(20),
    )
    .unwrap();
    let r = finish(&mut store, &model, "m1-basics", s.session_id, &at(30)).unwrap();
    assert!(!r.expired);
    assert_eq!(
        (r.earned, r.total, r.percent, r.passed),
        (1000, 3000, 33, false)
    );
    let code = r
        .questions
        .iter()
        .find(|q| q.activity_id == "code-py")
        .unwrap();
    assert!(!code.answered && code.earned == 0, "unanswered scores 0");
    let mc = r
        .questions
        .iter()
        .find(|q| q.activity_id == "mc-1")
        .unwrap();
    assert_eq!(
        mc.feedback,
        vec![ItemFeedback {
            item: "a".into(),
            correct: true
        }]
    );
    assert!(
        finish(&mut store, &model, "m1-basics", s.session_id, &at(31)).is_err(),
        "only once"
    );

    let s2 = start(&mut store, &model, "m1-basics", &at(100)).unwrap();
    save_answer(
        &mut store,
        &model,
        "m1-basics",
        s2.session_id,
        "mc-1",
        choose("a"),
        &at(110),
    )
    .unwrap();
    save_answer(
        &mut store,
        &model,
        "m1-basics",
        s2.session_id,
        "code-py",
        tests_pass(),
        &at(120),
    )
    .unwrap();
    let r2 = finish(&mut store, &model, "m1-basics", s2.session_id, &at(130)).unwrap();
    assert_eq!((r2.percent, r2.passed), (100, true));
    let v = view(&mut store, &model, "m1-basics", &at(140)).unwrap();
    assert_eq!((v.attempts_used, v.best_percent), (2, Some(100)));
    assert_eq!(
        v.history.iter().map(|h| h.percent).collect::<Vec<_>>(),
        [Some(33), Some(100)]
    );
}

#[test]
fn closing_the_app_does_not_pause_the_clock() {
    let model = fixture();
    let mut store = Store::open_in_memory(T0).unwrap();
    levels_done(&store, &model);
    let s = start(&mut store, &model, "m1-basics", T0).unwrap();
    save_answer(
        &mut store,
        &model,
        "m1-basics",
        s.session_id,
        "mc-1",
        choose("a"),
        &at(60),
    )
    .unwrap();
    // The learner comes back after the deadline: the attempt is finished as expired.
    let v = view(&mut store, &model, "m1-basics", &at(3600)).unwrap();
    let result = v.expired_result.unwrap();
    assert!(result.expired);
    assert_eq!(result.percent, 33);
    assert!(v.session.is_none() && v.can_start);
    assert_eq!(v.history[0].status, "expired");
    assert!(
        view(&mut store, &model, "m1-basics", &at(3700))
            .unwrap()
            .expired_result
            .is_none()
    );
}

#[test]
fn prerequisites_and_attempt_limits() {
    let model = fixture();
    let mut store = Store::open_in_memory(T0).unwrap();
    let locked = view(&mut store, &model, "m2-data", T0).unwrap();
    assert!(!locked.can_start);
    assert!(locked.blocked_reason.unwrap().contains("earlier modules"));
    assert!(start(&mut store, &model, "m2-data", T0).is_err());

    levels_done(&store, &model);
    // Complete module 1, then use up module 2's three attempts.
    practise(&mut store, &model, "m1-basics", "mc-1", choose("a"));
    let s = start(&mut store, &model, "m1-basics", T0).unwrap();
    save_answer(
        &mut store,
        &model,
        "m1-basics",
        s.session_id,
        "mc-1",
        choose("a"),
        &at(1),
    )
    .unwrap();
    save_answer(
        &mut store,
        &model,
        "m1-basics",
        s.session_id,
        "code-py",
        tests_pass(),
        &at(2),
    )
    .unwrap();
    finish(&mut store, &model, "m1-basics", s.session_id, &at(3)).unwrap();
    for i in 0..3 {
        let s = start(&mut store, &model, "m2-data", &at(10 + i)).unwrap();
        assert!(s.deadline.is_none(), "m2's assessment is untimed");
        finish(&mut store, &model, "m2-data", s.session_id, &at(20 + i)).unwrap();
    }
    let used = view(&mut store, &model, "m2-data", &at(100)).unwrap();
    assert_eq!(
        (used.attempts_used, used.attempt_limit, used.can_start),
        (3, Some(3), false)
    );
    assert!(used.blocked_reason.unwrap().contains("all the attempts"));
}

#[test]
fn progression_from_first_lesson_to_the_next_module() {
    let model = fixture();
    let mut store = Store::open_in_memory(T0).unwrap();
    let p = progression::course_progress(&store, &model).unwrap();
    assert_eq!(
        p.next,
        NextStep::Level {
            module_id: "m1-basics".into(),
            title: p.modules[0].title.clone(),
            activity_id: "mc-1".into(),
            number: 1,
        }
    );
    assert!(p.modules[0].unlocked && !p.modules[1].unlocked);
    assert_eq!(p.modules[1].waiting_for, [p.modules[0].title.clone()]);
    assert!(p.achievements.iter().all(|a| a.earned_at.is_none()));
    // Reading or practice alone never makes a skill "Can do".
    let o = progression::course_outcome(&store, &model).unwrap();
    assert!(
        o.skills
            .iter()
            .all(|s| s.state == progression::SkillState::NotStarted)
    );

    practise(
        &mut store,
        &model,
        "m1-basics",
        "ms-1",
        json!({"kind": "multi_choice", "selected": ["b"]}),
    );
    let p = progression::course_progress(&store, &model).unwrap();
    // A wrong answer elsewhere changes nothing: level 1 is still the one to do (ADR-0025).
    assert!(
        matches!(&p.next, NextStep::Level { number: 1, activity_id, .. } if activity_id == "mc-1"),
        "{:?}",
        p.next
    );

    practise(&mut store, &model, "m1-basics", "mc-1", choose("a"));
    let p = progression::course_progress(&store, &model).unwrap();
    // Level 2, answered wrongly before, is next; the checkpoint waits for every level.
    assert!(
        matches!(&p.next, NextStep::Level { number: 2, activity_id, .. } if activity_id == "ms-1"),
        "{:?}",
        p.next
    );
    let o = progression::course_outcome(&store, &model).unwrap();
    assert!(
        o.skills
            .iter()
            .all(|s| s.state != progression::SkillState::CanDo),
        "practice is not enough for Can do"
    );
    assert!(
        p.achievements
            .iter()
            .any(|a| a.title == "First steps" && a.earned_at.is_some())
    );

    placed_until(&store, &model, Some("m2-data"));
    let s = start(&mut store, &model, "m1-basics", T0).unwrap();
    save_answer(
        &mut store,
        &model,
        "m1-basics",
        s.session_id,
        "mc-1",
        choose("a"),
        &at(1),
    )
    .unwrap();
    save_answer(
        &mut store,
        &model,
        "m1-basics",
        s.session_id,
        "code-py",
        tests_pass(),
        &at(2),
    )
    .unwrap();
    let r = finish(&mut store, &model, "m1-basics", s.session_id, &at(3)).unwrap();
    // 100 XP over 13 activities: 7 each, remainder 9 for completing the module.
    assert_eq!(r.milestones.module_completed_xp, Some(9));
    let titles: Vec<&str> = r
        .milestones
        .achievements
        .iter()
        .map(|a| a.title.as_str())
        .collect();
    assert!(titles.contains(&"Module complete"), "{titles:?}");
    assert!(
        titles.contains(&"Module mastered"),
        "assessment at 100%: {titles:?}"
    );

    let p = progression::course_progress(&store, &model).unwrap();
    assert!(p.modules[0].complete && p.modules[0].mastered && p.modules[1].unlocked);
    assert_eq!(p.completed_modules, 1);
    assert_eq!(p.modules[0].best_assessment_percent, Some(100));
    assert!(
        matches!(&p.next, NextStep::Level { module_id, number: 1, .. } if module_id == "m2-data")
    );

    // Skills (ADR-0020): m1 teaches variables and loops; m2 also teaches loops. A passed
    // checkpoint in m1 makes "variables" Can do; "loops" waits for m2's checkpoint too.
    let o = progression::course_outcome(&store, &model).unwrap();
    let state = |id: &str| o.skills.iter().find(|s| s.id == id).unwrap().state;
    assert_eq!(state("variables"), progression::SkillState::CanDo);
    assert_eq!(state("loops"), progression::SkillState::Practising);
    assert_eq!(state("queries"), progression::SkillState::NotStarted);
    assert_eq!(o.skills_can_do, 1);
    assert_eq!(o.checkpoints[0].best_percent, Some(100));
    assert!(o.checkpoints[0].passed);
    assert!(!o.course_complete);
    assert_eq!((o.modules_complete, o.modules_total), (1, 2));
    assert!(
        o.outcome
            .as_deref()
            .unwrap()
            .starts_with("Write, run and explain")
    );

    // Completion XP is awarded once, however often the learner goes on practising.
    practise(&mut store, &model, "m1-basics", "mc-1", choose("a"));
    let again = progression::after_progress(&mut store, &model, "m1-basics", &at(10)).unwrap();
    assert_eq!(again.module_completed_xp, None);
    assert!(again.achievements.is_empty());
}

#[test]
fn self_review_only_for_answers_in_the_open_attempt() {
    let model = fixture();
    let mut store = Store::open_in_memory(T0).unwrap();
    levels_done(&store, &model);
    let s = start(&mut store, &model, "m1-basics", T0).unwrap();
    let saved = save_answer(
        &mut store,
        &model,
        "m1-basics",
        s.session_id,
        "mc-1",
        choose("a"),
        &at(5),
    )
    .unwrap();
    let answer = |attempt_id| AnswerRef {
        module_id: "m1-basics",
        session_id: s.session_id,
        activity_id: "mc-1",
        attempt_id,
    };
    // Not a review question: the store refuses it, and nothing about it is revealed.
    assert!(self_review(&mut store, &model, answer(saved.attempt_id), &[], &at(6)).is_err());
    let err = self_review(&mut store, &model, answer(9999), &[], &at(7)).unwrap_err();
    assert!(err.message.contains("not part of this assessment"));
}

#[test]
fn finishing_after_the_deadline_counts_as_expired() {
    let model = fixture();
    let mut store = Store::open_in_memory(T0).unwrap();
    levels_done(&store, &model);
    let s = start(&mut store, &model, "m1-basics", T0).unwrap();
    // Within the grace period an answer is still accepted...
    save_answer(
        &mut store,
        &model,
        "m1-basics",
        s.session_id,
        "mc-1",
        choose("a"),
        &at(1203),
    )
    .unwrap();
    // ...but the attempt itself ended at the deadline.
    let r = finish(&mut store, &model, "m1-basics", s.session_id, &at(1201)).unwrap();
    assert!(r.expired);
}
