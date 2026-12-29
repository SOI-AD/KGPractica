use std::path::Path;

use serde_json::json;

use super::*;
use kgpractica_content::loader::{app_version, load_course};

const NOW: &str = "2026-12-13T10:00:00Z";

fn fixture() -> CourseModel {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../test-fixtures/courses/valid-full");
    load_course(&root, &app_version())
        .model
        .expect("fixture is valid")
}

fn activity(kind: &str, data: Value) -> Activity {
    Activity {
        id: data["id"].as_str().unwrap_or("x").to_owned(),
        kind: kind.to_owned(),
        version: 1,
        data,
    }
}

fn submission(module: &str, id: &str, response: Value, hints: u32) -> Submission {
    Submission {
        module_id: module.into(),
        activity_id: id.into(),
        response,
        hints_used: hints,
        started_at: NOW.into(),
        runtime_meta: None,
    }
}

#[test]
fn views_never_contain_answer_keys_or_explanations() {
    let model = fixture();
    for module in &model.modules {
        for a in &module.activities {
            for seed in [1, 7, 42, 99_999] {
                let view = learner_view(a, seed);
                let text = view.to_string();
                for key in [
                    "correct_option",
                    "correct_options",
                    "accepted",
                    "\"pairs\"",
                    "correct_order",
                    "expected_output",
                    "explanation",
                    "solution",
                    "hidden",
                ] {
                    assert!(
                        !text.contains(key),
                        "{} ({}) leaks {key}: {text}",
                        a.id,
                        a.kind
                    );
                }
                assert_eq!(view["id"], a.data["id"]);
                assert_eq!(view["type"], a.data["type"]);
            }
        }
    }
}

#[test]
fn ordering_is_never_shown_in_the_correct_order() {
    let a = activity(
        "ordering",
        json!({"id": "o", "type": "ordering", "version": 1, "prompt": "p",
               "items": [{"id": "a", "text": "A"}, {"id": "b", "text": "B"}],
               "correct_order": ["a", "b"]}),
    );
    for seed in 1..200 {
        let view = learner_view(&a, seed);
        let order: Vec<&str> = view["items"]
            .as_array()
            .unwrap()
            .iter()
            .map(|i| i["id"].as_str().unwrap())
            .collect();
        assert_eq!(order, ["b", "a"], "seed {seed}");
    }
}

#[test]
fn shuffle_keeps_every_item() {
    let mut items: Vec<u32> = (0..20).collect();
    shuffle(&mut items, 12345);
    let mut sorted = items.clone();
    sorted.sort_unstable();
    assert_eq!(sorted, (0..20).collect::<Vec<_>>());
    assert_ne!(items, sorted);
}

#[test]
fn explanation_policy() {
    let mc = json!({"options": [{"id": "a", "explanation": "Why A"}, {"id": "b", "explanation": "Why B"}],
                    "explanation": "Overall"});
    let chose_a = Response::Choice {
        selected: "a".into(),
    };
    assert_eq!(explanations(&mc, &chose_a, false), vec!["Why A"]);
    assert_eq!(explanations(&mc, &chose_a, true), vec!["Why A", "Overall"]);
    let fb = json!({"blanks": [{"id": "x", "explanation": "Blank X"}]});
    let answers = Response::Blanks {
        answers: [("x".to_owned(), "1".to_owned())].into(),
    };
    assert!(
        explanations(&fb, &answers, false).is_empty(),
        "blank explanations reveal answers"
    );
    assert_eq!(explanations(&fb, &answers, true), vec!["Blank X"]);
}

#[test]
fn responses_are_bounded_and_typed() {
    let sa = activity("short-answer", json!({"id": "s", "max_length": 10}));
    assert!(parse_response(&sa, json!({"kind": "free_text", "text": "short"})).is_ok());
    let long =
        parse_response(&sa, json!({"kind": "free_text", "text": "x".repeat(11)})).unwrap_err();
    assert_eq!(long.code, ErrorCode::InvalidArgument);
    assert!(parse_response(&sa, json!({"kind": "free_text", "text": "  "})).is_err());
    assert!(parse_response(&sa, json!({"kind": "nope"})).is_err());
    assert!(parse_response(&sa, json!("text")).is_err());
    let huge = json!({"kind": "free_text", "text": "x".repeat(MAX_RESPONSE_BYTES)});
    assert!(parse_response(&sa, huge).is_err());
    let unknown = activity("future-type", json!({"id": "t"}));
    let free = json!({"kind": "free_text", "text": "x"});
    assert_eq!(
        parse_response(&unknown, free).unwrap_err().code,
        ErrorCode::Unsupported
    );
    let rx = activity("regex", json!({"id": "r"}));
    let checks = |pattern: &str| json!({"kind": "regex_checks", "pattern": pattern, "must_match": [], "must_not_match": [], "groups": []});
    assert!(parse_response(&rx, checks(r"\d+")).is_ok());
    assert!(parse_response(&rx, checks(&"a".repeat(1001))).is_err());
    let code = activity("code-editor", json!({"id": "c"}));
    let run = |stdout: &str| {
        json!({"kind": "test_run", "results": [{"id": "t1", "stdout": stdout, "stderr": "",
               "exit_code": 0, "timed_out": false, "check_passed": null}]})
    };
    assert!(parse_response(&code, run("ok")).is_ok());
    let big = "x".repeat(MAX_STREAM_BYTES + 1);
    assert!(
        parse_response(&code, run(&big)).is_err(),
        "output over the runtime cap"
    );
    let sql = activity("sql-query", json!({"id": "q"}));
    let query = |rows: Value| json!({"kind": "query_result", "columns": ["a"], "rows": rows});
    assert!(parse_response(&sql, query(json!([[1], ["x"], [null]]))).is_ok());
    assert!(
        parse_response(&sql, query(json!([[1, 2]]))).is_err(),
        "ragged row"
    );
    assert!(
        parse_response(&sql, query(json!([[[1]]]))).is_err(),
        "nested value"
    );
}

#[test]
fn start_times_are_checked() {
    assert_eq!(
        check_started_at("2026-12-13T09:59:00.123Z", NOW).unwrap(),
        "2026-12-13T09:59:00Z"
    );
    assert_eq!(
        check_started_at("2026-12-13T15:29:00+05:30", NOW).unwrap(),
        "2026-12-13T09:59:00Z"
    );
    assert!(
        check_started_at("2026-12-13T10:00:30Z", NOW).is_ok(),
        "small skew allowed"
    );
    assert!(check_started_at("2026-12-13T10:05:00Z", NOW).is_err());
    assert!(check_started_at("yesterday", NOW).is_err());
}

#[test]
fn practice_flow_on_the_fixture_course() {
    let model = fixture();
    let mut store = Store::open_in_memory(NOW).unwrap();
    let listed = module_activities(&store, &model, "m1-basics").unwrap();
    assert_eq!(listed.activities.len(), 13);
    assert!(listed.activities.iter().all(|a| a.progress.attempts == 0));

    let wrong = submit(
        &mut store,
        &model,
        submission(
            "m1-basics",
            "mc-1",
            json!({"kind": "choice", "selected": "b"}),
            0,
        ),
    )
    .unwrap();
    assert!(!wrong.outcome.passed);
    assert!(wrong.explanations.is_empty());
    let right = submit(
        &mut store,
        &model,
        submission(
            "m1-basics",
            "mc-1",
            json!({"kind": "choice", "selected": "a"}),
            1,
        ),
    )
    .unwrap();
    assert!(right.outcome.passed);
    assert_eq!(right.explanations, vec!["Correct."]);
    assert!(!right.outcome.xp_awarded.is_empty());
    assert_eq!(right.progress.attempts, 2);

    let order = submit(
        &mut store,
        &model,
        submission(
            "m1-basics",
            "ord-1",
            json!({"kind": "order", "order": ["i1", "i2", "i3"]}),
            0,
        ),
    )
    .unwrap();
    assert!(order.outcome.passed);
    let predicted = submit(
        &mut store,
        &model,
        submission(
            "m1-basics",
            "po-1",
            json!({"kind": "predicted_output", "output": "nope"}),
            0,
        ),
    )
    .unwrap();
    assert!(!predicted.outcome.passed);

    let pending = submit(
        &mut store,
        &model,
        submission(
            "m1-basics",
            "sa-1",
            json!({"kind": "free_text", "text": "A name for a value."}),
            0,
        ),
    )
    .unwrap();
    assert_eq!(
        pending.progress.awaiting_review,
        Some(pending.outcome.attempt_id)
    );
    let reviewed = self_review(
        &mut store,
        &model,
        "m1-basics",
        "sa-1",
        pending.outcome.attempt_id,
        &["r1".into()],
    )
    .unwrap();
    assert!(reviewed.outcome.passed);
    assert_eq!(reviewed.progress.awaiting_review, None);

    // Wrong ids and too many hints are refused without recording anything.
    let before = store.attempt_log(&model.manifest.content_id).unwrap().len();
    assert_eq!(
        submit(
            &mut store,
            &model,
            submission(
                "m1-basics",
                "nope",
                json!({"kind": "choice", "selected": "a"}),
                0
            )
        )
        .unwrap_err()
        .code,
        ErrorCode::NotFound
    );
    assert_eq!(
        submit(
            &mut store,
            &model,
            submission(
                "m1-basics",
                "mc-1",
                json!({"kind": "choice", "selected": "a"}),
                2
            )
        )
        .unwrap_err()
        .code,
        ErrorCode::InvalidArgument
    );
    assert_eq!(
        submit(
            &mut store,
            &model,
            submission(
                "m1-basics",
                "mc-1",
                json!({"kind": "order", "order": []}),
                0
            )
        )
        .unwrap_err()
        .code,
        ErrorCode::InvalidArgument
    );
    assert_eq!(
        self_review(&mut store, &model, "m1-basics", "sa-1", -1, &[])
            .unwrap_err()
            .code,
        ErrorCode::InvalidArgument
    );
    assert_eq!(
        store.attempt_log(&model.manifest.content_id).unwrap().len(),
        before
    );

    let listed = module_activities(&store, &model, "m1-basics").unwrap();
    let mc = listed.activities.iter().find(|a| a.id == "mc-1").unwrap();
    assert!(mc.progress.passed);
}

#[test]
fn coding_views_keep_tests_and_hide_sql_answers() {
    let model = fixture();
    let m1 = lessons::module(&model, "m1-basics").unwrap();
    let code = m1.activities.iter().find(|a| a.id == "code-py").unwrap();
    let view = learner_view(code, 1);
    assert_eq!(
        view["tests"], code.data["tests"],
        "tests are not secret; the runner needs them"
    );
    let m2 = lessons::module(&model, "m2-data").unwrap();
    let sql = m2.activities.iter().find(|a| a.id == "sql-1").unwrap();
    let view = learner_view(sql, 1);
    assert!(view.get("expected").is_none());
    assert_eq!(view["dataset"], "shop");
}

#[test]
fn runtime_meta_is_small_and_flat() {
    assert_eq!(check_runtime_meta(None).unwrap(), None);
    assert!(check_runtime_meta(Some(json!({"engine": "pyodide", "version": "314.0.8"}))).is_ok());
    assert!(check_runtime_meta(Some(json!({"engine": {"nested": true}}))).is_err());
    assert!(check_runtime_meta(Some(json!("pyodide"))).is_err());
    assert!(check_runtime_meta(Some(json!({"v": "x".repeat(300)}))).is_err());
}

#[test]
fn drafts_and_code_submissions() {
    let model = fixture();
    let mut store = Store::open_in_memory(NOW).unwrap();
    save_draft(&store, &model, "m1-basics", "code-py", "print(6)").unwrap();
    let err = save_draft(&store, &model, "m1-basics", "mc-1", "x").unwrap_err();
    assert_eq!(err.code, ErrorCode::InvalidArgument);
    let long = "x".repeat(MAX_DRAFT_CHARS + 1);
    assert!(save_draft(&store, &model, "m1-basics", "code-py", &long).is_err());
    let listed = module_activities(&store, &model, "m1-basics").unwrap();
    let code = listed
        .activities
        .iter()
        .find(|a| a.id == "code-py")
        .unwrap();
    assert_eq!(code.draft.as_deref(), Some("print(6)"));
    let mc = listed.activities.iter().find(|a| a.id == "mc-1").unwrap();
    assert!(mc.draft.is_none());

    let results = json!({"kind": "test_run", "results": [
        {"id": "t1", "stdout": "6\n", "stderr": "", "exit_code": 0, "timed_out": false, "check_passed": null},
        {"id": "t2", "stdout": "6\n", "stderr": "", "exit_code": 0, "timed_out": false, "check_passed": true}
    ]});
    let mut sub = submission("m1-basics", "code-py", results, 0);
    sub.runtime_meta = Some(json!({"engine": "pyodide", "version": "314.0.8"}));
    let passed = submit(&mut store, &model, sub).unwrap();
    assert!(passed.outcome.passed);
    assert_eq!(passed.outcome.score.map(|s| (s.score, s.max)), Some((2, 2)));

    let query = json!({"kind": "query_result", "columns": ["name"], "rows": [["Book"]]});
    let sql = submit(&mut store, &model, submission("m2-data", "sql-1", query, 0)).unwrap();
    assert!(sql.outcome.passed);
    let wrong = json!({"kind": "query_result", "columns": ["name"], "rows": [["Pen"]]});
    let sql = submit(&mut store, &model, submission("m2-data", "sql-1", wrong, 0)).unwrap();
    assert!(!sql.outcome.passed);
}

#[test]
fn datasets_are_read_only_by_name() {
    let model = fixture();
    let sql = lessons::dataset(&model, "m2-data", "shop").unwrap();
    assert!(sql.contains("CREATE TABLE products"));
    let code = |m: &str, n: &str| lessons::dataset(&model, m, n).unwrap_err().code;
    assert_eq!(code("m2-data", "nope"), ErrorCode::NotFound);
    assert_eq!(code("m2-data", "../shop"), ErrorCode::InvalidArgument);
    assert_eq!(code("m1-basics", "shop"), ErrorCode::NotFound);
}

#[test]
fn tdd_harness_is_separate_from_the_view() {
    let model = fixture();
    let m1 = lessons::module(&model, "m1-basics").unwrap();
    let tdd = m1.activities.iter().find(|a| a.id == "tdd-1").unwrap();
    let view = learner_view(tdd, 1);
    assert!(view.get("reference_solution").is_none());
    assert!(view.get("hidden_tests").is_none());
    assert!(view["mutants"][0].get("code").is_none());
    assert_eq!(view["mutants"][0]["description"], "Subtracts instead");
    assert_eq!(view["starter_tests"], tdd.data["starter_tests"]);

    let harness = tdd_harness(&model, "m1-basics", "tdd-1").unwrap();
    assert!(harness.reference_solution.contains("return a + b"));
    assert_eq!(harness.mutants.len(), 1);
    assert_eq!(harness.mutants[0].id, "sub");
    let err = tdd_harness(&model, "m1-basics", "mc-1").unwrap_err();
    assert_eq!(err.code, ErrorCode::InvalidArgument);

    let mut store = Store::open_in_memory(NOW).unwrap();
    let phases = json!({"kind": "tdd_phases", "red": true, "green": true, "refactor": false});
    let r = submit(
        &mut store,
        &model,
        submission("m1-basics", "tdd-1", phases, 0),
    )
    .unwrap();
    assert_eq!(r.outcome.score.map(|s| (s.score, s.max)), Some((2, 3)));
    let rx = json!({"kind": "regex_checks", "pattern": "\\d{4}", "must_match": [true, true],
                    "must_not_match": [true], "groups": [true]});
    let r = submit(&mut store, &model, submission("m1-basics", "rx-1", rx, 0)).unwrap();
    assert!(r.outcome.passed);
}

#[test]
fn extra_practice_is_scored_without_xp_or_module_progress() {
    let mut model = fixture();
    let m = &mut model.modules[0];
    let mut extra = m
        .activities
        .iter()
        .find(|a| a.kind == "predict-output")
        .unwrap()
        .clone();
    extra.id = "m1-extra-a".into();
    extra.data["id"] = json!("m1-extra-a");
    let output = extra.data["expected_output"].clone();
    m.practice.push(kgpractica_content::model::Practice {
        skill: "loops".into(),
        activity: extra,
    });
    let id = m.descriptor.id.clone();
    let mut store = Store::open_in_memory(NOW).unwrap();
    let view = practice_activity(&store, &model, &id, "m1-extra-a").unwrap();
    assert_eq!(view.activities.len(), 1);
    assert!(
        !view.activities[0]
            .data
            .to_string()
            .contains("expected_output")
    );
    // A level is not an extra exercise, and the module's list does not show extra ones.
    assert!(practice_activity(&store, &model, &id, "mc-1").is_err());
    let all = module_activities(&store, &model, &id).unwrap().activities;
    assert!(!all.iter().any(|a| a.id == "m1-extra-a"));

    let answer = json!({"kind": "predicted_output", "output": output});
    let result = submit(&mut store, &model, submission(&id, "m1-extra-a", answer, 0)).unwrap();
    assert!(result.outcome.passed && result.progress.passed);
    assert_eq!(store.xp_total(&model.manifest.content_id).unwrap(), 0);
    let modules = progression::modules(&store, &model).unwrap();
    assert!(modules.iter().all(|m| m.activities_passed == 0));
}
