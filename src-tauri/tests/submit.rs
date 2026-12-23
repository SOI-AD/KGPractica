//! Submissions end to end against local bare "forks" (ADR-0009 cases): first submission, a
//! web-UI edit, "Sync fork", a force-push, a second installation, an interrupted push, and
//! offline, plus ADR-0014 consequences, sealed records (ADR-0012), and flags surviving a
//! restored database. No case deletes data or rewrites history.
#![allow(deprecated)]

use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Mutex;

use serde_json::{Value, json};

use kgpractica_domain::hashchain::{self, ChainEvent};
use kgpractica_domain::score::Score;
use kgpractica_git::{Git, Identity, Remote};
use kgpractica_lib::services::integrity::Sealer;
use kgpractica_lib::services::snapshot::WorkExtensions;
use kgpractica_lib::services::submission::{self, IntegrityNotice, SubmitEnv, SubmitOutcome};
use kgpractica_store::Store;
use kgpractica_store::courses::{ActivityRow, InstalledCourse};
use kgpractica_store::forks::ForkRecord;
use kgpractica_store::integrity::IntegrityFlag;
use kgpractica_store::progress::NewAssessment;
use kgpractica_store::submissions::{SubmissionRecord, SyncState};

const T: &str = "2026-12-14T10:00:00Z";

fn git_cmd(dir: &Path, args: &[&str]) -> String {
    let out = Command::new("git")
        .args([
            "-c",
            "user.name=Test",
            "-c",
            "user.email=test@example.invalid",
            "-c",
            "commit.gpgsign=false",
        ])
        .args(["-c", "init.defaultBranch=main", "-c", "core.autocrlf=false"])
        .args(args)
        .current_dir(dir)
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "git {args:?}: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    String::from_utf8_lossy(&out.stdout).trim().to_owned()
}

struct World {
    _tmp: tempfile::TempDir,
    root: PathBuf,
    bare: PathBuf,
    git: Git,
}

impl World {
    fn new() -> Self {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().to_path_buf();
        let src = root.join("upstream");
        fs::create_dir_all(&src).unwrap();
        git_cmd(&src, &["init", "-q"]);
        fs::write(src.join("manifest.json"), "{}").unwrap();
        git_cmd(&src, &["add", "."]);
        git_cmd(&src, &["commit", "-q", "-m", "course"]);
        let bare = root.join("fork.git");
        git_cmd(
            &root,
            &[
                "clone",
                "-q",
                "--bare",
                &src.to_string_lossy(),
                &bare.to_string_lossy(),
            ],
        );
        let git = Git::new(&root.join("isolation"), vec![]).unwrap();
        Self {
            _tmp: tmp,
            root,
            bare,
            git,
        }
    }

    /// A learner's computer: its own store and fork clone.
    fn computer(&self, name: &str) -> Computer {
        let db = self.root.join(format!("{name}.db"));
        let mut store = Store::open(&db, T).unwrap();
        store
            .record_installation(
                &InstalledCourse {
                    content_id: "py".into(),
                    title: "Python".into(),
                    source_url: "https://github.com/kgkite/py".into(),
                    ref_name: "main".into(),
                    commit_sha: "a".repeat(40),
                    content_version: "1.0.0".into(),
                    installed_at: T.into(),
                    updated_at: T.into(),
                    content_dir: "content-a".into(),
                },
                &[ActivityRow {
                    activity_id: "sum",
                    version: 1,
                    module_id: "basics",
                    activity_type: "code-editor",
                }],
            )
            .unwrap();
        store
            .append_log_event(
                "py",
                "attempt",
                T,
                json!({"response": {"kind": "test_run", "results": []}}),
            )
            .unwrap();
        store
            .save_draft("py", "basics", "sum", "print(1 + 1)\n", T)
            .unwrap();
        let clone = self.root.join(name);
        let remote = Remote::parse(&format!("local:{}", self.bare.display())).unwrap();
        self.git
            .clone_branch(
                &remote,
                &kgpractica_git::RefName::parse("main").unwrap(),
                &clone,
            )
            .unwrap();
        Computer {
            store: Mutex::new(store),
            clone,
            db,
        }
    }

    /// A change made on github.com or another clone, pushed to the fork.
    fn outside_commit(&self, file: &str, text: &str) -> String {
        let other = self
            .root
            .join(format!("web-{}", uuid::Uuid::new_v4().simple()));
        git_cmd(
            &self.root,
            &[
                "clone",
                "-q",
                &self.bare.to_string_lossy(),
                &other.to_string_lossy(),
            ],
        );
        let path = other.join(file);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, text).unwrap();
        git_cmd(&other, &["add", "-A"]);
        git_cmd(&other, &["commit", "-q", "-m", "edit on GitHub"]);
        git_cmd(&other, &["push", "-q", "origin", "HEAD:main"]);
        git_cmd(&other, &["rev-parse", "HEAD"])
    }

    fn remote_file(&self, path: &str) -> String {
        git_cmd(&self.bare, &["show", &format!("main:{path}")])
    }

    fn history(&self) -> Vec<String> {
        git_cmd(&self.bare, &["rev-list", "main"])
            .lines()
            .map(str::to_owned)
            .collect()
    }
}

struct Computer {
    store: Mutex<Store>,
    clone: PathBuf,
    db: PathBuf,
}

/// The trainer's key pair; the course manifest would list the public half.
fn trainer() -> &'static (age::x25519::Identity, Sealer) {
    static TRAINER: std::sync::OnceLock<(age::x25519::Identity, Sealer)> =
        std::sync::OnceLock::new();
    TRAINER.get_or_init(|| {
        let identity = age::x25519::Identity::generate();
        let sealer = Sealer::new(&[identity.to_public().to_string()]);
        (identity, sealer)
    })
}

fn extensions() -> WorkExtensions {
    [(("basics".to_owned(), "sum".to_owned()), "py")]
        .into_iter()
        .collect()
}

fn env<'a>(world: &'a World, computer: &'a Computer) -> SubmitEnv<'a> {
    SubmitEnv {
        store: &computer.store,
        git: &world.git,
        fork_dir: computer.clone.clone(),
        fork: ForkRecord {
            owner: "ada".into(),
            repo: "py".into(),
            html_url: "https://github.com/ada/py".into(),
            default_branch: "main".into(),
            linked_at: T.into(),
        },
        content_id: "py",
        auth: None,
        identity: Identity::github("ada", 42),
        extensions: extensions(),
        model: None,
        app_version: "0.1.0",
        sealer: &trainer().1,
    }
}

fn submit(world: &World, computer: &Computer) -> (SubmissionRecord, Option<IntegrityNotice>) {
    let (record, notice, _) = submit_full(world, computer);
    (record, notice)
}

fn submit_full(
    world: &World,
    computer: &Computer,
) -> (
    SubmissionRecord,
    Option<IntegrityNotice>,
    Vec<IntegrityFlag>,
) {
    match submission::submit(&env(world, computer), &mut |_| ()).unwrap() {
        SubmitOutcome::Submitted {
            record,
            notice,
            commit_url,
            new_flags,
        } => {
            assert_eq!(
                commit_url,
                format!("https://github.com/ada/py/commit/{}", record.commit_sha)
            );
            (*record, notice, new_flags)
        }
        other => panic!("{other:?}"),
    }
}

fn now() -> String {
    kgpractica_lib::clock::now_rfc3339()
}

/// A finished assessment at `at`.
fn assessment(computer: &Computer, module: &str, at: &str) -> i64 {
    let mut store = computer.store.lock().unwrap();
    let id = store
        .start_assessment(&NewAssessment {
            content_id: "py",
            module_id: module,
            assessment_id: "quiz",
            started_at: at,
            time_limit_seconds: None,
            multiplier_percent: None,
            shuffle_seed: 7,
        })
        .unwrap();
    store
        .finish_assessment(id, false, Score::new(8, 10), at)
        .unwrap();
    id
}

fn decrypt_remote(world: &World, path: &str) -> Value {
    let bytes = Command::new("git")
        .args(["show", &format!("main:{path}")])
        .current_dir(&world.bare)
        .output()
        .unwrap()
        .stdout;
    serde_json::from_slice(&age::decrypt(&trainer().0, &bytes).unwrap()).unwrap()
}

fn last_event(computer: &Computer) -> ChainEvent {
    computer
        .store
        .lock()
        .unwrap()
        .attempt_log("py")
        .unwrap()
        .pop()
        .unwrap()
}

fn schema_validator(name: &str) -> jsonschema::Validator {
    let text = fs::read_to_string(
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../schemas")
            .join(name),
    )
    .unwrap();
    jsonschema::options()
        .offline()
        .build(&serde_json::from_str::<Value>(&text).unwrap())
        .unwrap()
}

#[test]
fn first_submission_writes_only_submissions_and_records_it() {
    let world = World::new();
    let pc = world.computer("pc");
    let (record, notice) = submit(&world, &pc);
    assert_eq!(notice, None);
    assert_eq!(
        pc.store.lock().unwrap().latest_submission("py").unwrap(),
        Some(record.clone())
    );
    assert_eq!(
        git_cmd(&world.bare, &["rev-parse", "main"]),
        record.commit_sha
    );

    let changed = git_cmd(&world.bare, &["show", "--name-only", "--format=", "main"]);
    let mut files: Vec<&str> = changed.lines().collect();
    files.sort();
    assert_eq!(
        files,
        [
            "submissions/attempts.jsonl",
            "submissions/snapshot.json",
            "submissions/work/basics/sum.py"
        ]
    );
    let message = git_cmd(
        &world.bare,
        &["log", "-1", "--format=%an <%ae>%n%B", "main"],
    );
    assert!(message.starts_with("ada <42+ada@users.noreply.github.com>"));
    assert!(message.contains(&format!("KGPractica-Snapshot: {}", record.snapshot_id)));
    assert!(message.contains(&format!("KGPractica-Log-Head: {}", record.log_head_hash)));

    let snapshot: Value =
        serde_json::from_str(&world.remote_file("submissions/snapshot.json")).unwrap();
    let errors: Vec<String> = schema_validator("snapshot.schema.json")
        .iter_errors(&snapshot)
        .map(|e| e.to_string())
        .collect();
    assert!(errors.is_empty(), "{errors:?}");
    assert_eq!(
        snapshot["summary"]["modules"][0]["activities"][0]["activity_id"],
        "sum"
    );
    assert_eq!(
        world.remote_file("submissions/work/basics/sum.py"),
        "print(1 + 1)"
    );

    let events: Vec<ChainEvent> = world
        .remote_file("submissions/attempts.jsonl")
        .lines()
        .map(|l| serde_json::from_str(l).unwrap())
        .collect();
    assert_eq!(hashchain::verify(&events), Ok(()));
    let event_schema = schema_validator("attempt-event.schema.json");
    for e in &events {
        assert!(event_schema.is_valid(&serde_json::to_value(e).unwrap()));
    }
    assert_eq!(events.last().unwrap().hash, record.log_head_hash);
    let text = world.remote_file("submissions/snapshot.json")
        + &world.remote_file("submissions/attempts.jsonl");
    assert!(
        !text.contains(&*world.root.to_string_lossy()),
        "no local paths in the snapshot"
    );
}

#[test]
fn student_details_are_submitted_with_every_correction() {
    let world = World::new();
    let pc = world.computer("pc");
    {
        let store = pc.store.lock().unwrap();
        store
            .record_student_profile("Asha R", "711726UCS123", T)
            .unwrap();
        store
            .record_student_profile("Asha Ramesh", "711726UCS123", "2026-12-15T09:00:00Z")
            .unwrap();
    }
    submit(&world, &pc);
    let student: Value =
        serde_json::from_str(&world.remote_file("submissions/student.json")).unwrap();
    let errors: Vec<String> = schema_validator("student.schema.json")
        .iter_errors(&student)
        .map(|e| e.to_string())
        .collect();
    assert!(errors.is_empty(), "{errors:?}");
    assert_eq!(student["name"], "Asha Ramesh");
    assert_eq!(student["register_number"], "711726UCS123");
    assert_eq!(student["history"].as_array().unwrap().len(), 2);
    assert_eq!(student["history"][0]["name"], "Asha R");
    assert_eq!(student["role"], "student");

    // A student who becomes a teacher (ADR-0048): the employee ID and department go with the
    // next submission, and the student rows stay in the history.
    pc.store
        .lock()
        .unwrap()
        .record_profile(
            kgpractica_store::profile::Role::Teacher,
            "Asha Ramesh",
            "900001",
            Some("Information Technology"),
            "2026-12-16T09:00:00Z",
        )
        .unwrap();
    submit(&world, &pc);
    let student: Value =
        serde_json::from_str(&world.remote_file("submissions/student.json")).unwrap();
    let errors: Vec<String> = schema_validator("student.schema.json")
        .iter_errors(&student)
        .map(|e| e.to_string())
        .collect();
    assert!(errors.is_empty(), "{errors:?}");
    assert_eq!(student["role"], "teacher");
    assert_eq!(student["register_number"], "900001");
    assert_eq!(student["department"], "Information Technology");
    assert_eq!(student["history"].as_array().unwrap().len(), 3);
    assert_eq!(student["history"][1]["role"], "student");
}

#[test]
fn the_outcome_and_skills_are_submitted_for_the_trainer() {
    let world = World::new();
    let pc = world.computer("pc");
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../test-fixtures/courses/valid-full");
    let model =
        kgpractica_content::loader::load_course(&root, &kgpractica_content::loader::app_version())
            .model
            .unwrap();
    // The learner's project folder is sent as files the trainer can run (ADR-0022).
    kgpractica_lib::services::projects::save_file(
        &pc.store.lock().unwrap(),
        &model,
        "main.py",
        "print(open('marks.txt').read())",
    )
    .unwrap();
    // The placement result goes too (ADR-0026).
    kgpractica_lib::services::levels::submit_placement(
        &pc.store.lock().unwrap(),
        &model,
        vec![kgpractica_lib::services::levels::PlacementAnswer {
            module_id: "m1-basics".into(),
            activity_id: "mc-1".into(),
            response: serde_json::json!({"kind": "choice", "selected": "a"}),
        }],
    )
    .unwrap();
    let mut with_model = env(&world, &pc);
    with_model.model = Some(&model);
    assert!(matches!(
        submission::submit(&with_model, &mut |_| ()).unwrap(),
        SubmitOutcome::Submitted { .. }
    ));
    let outcome: Value =
        serde_json::from_str(&world.remote_file("submissions/outcome.json")).unwrap();
    let errors: Vec<String> = schema_validator("outcome.schema.json")
        .iter_errors(&outcome)
        .map(|e| e.to_string())
        .collect();
    assert!(errors.is_empty(), "{errors:?}");
    assert_eq!(outcome["skills"].as_array().unwrap().len(), 3);
    assert_eq!(outcome["skills"][0]["state"], "not_started");
    assert_eq!(outcome["course_complete"], false);
    assert_eq!(outcome["project"]["title"], "Grade Book");
    assert_eq!(outcome["project"]["steps_total"], 2);
    assert_eq!(
        world.remote_file("submissions/project/grade-book/marks.txt"),
        "90\n80",
        "git output is trimmed"
    );
    let placement: Value =
        serde_json::from_str(&world.remote_file("submissions/placement.json")).unwrap();
    assert_eq!(placement["start_module"], "m1-basics", "ms-1 was skipped");
    assert_eq!(placement["answers"][0]["correct"], true);
    assert_eq!(placement["answers"][1]["correct"], false);
    let readme = world.remote_file("submissions/project/grade-book/README.md");
    assert!(readme.starts_with("# Grade Book"), "{readme}");
    assert!(
        readme.contains("`main.py` is the one that runs"),
        "{readme}"
    );
    assert_eq!(
        world.remote_file("submissions/project/grade-book/main.py"),
        "print(open('marks.txt').read())"
    );
}

#[test]
fn web_edit_is_restored_on_top_and_kept_as_evidence() {
    let world = World::new();
    let pc = world.computer("pc");
    let (first, _) = submit(&world, &pc);
    let foreign = world.outside_commit("submissions/snapshot.json", "{\"xp\": 99999}");
    let (second, notice) = submit(&world, &pc);
    assert_eq!(
        notice,
        Some(IntegrityNotice::Restored {
            foreign_commits: vec![foreign.clone()]
        })
    );
    let history = world.history();
    assert!(
        history.contains(&foreign) && history.contains(&first.commit_sha),
        "nothing removed"
    );
    assert_eq!(history[0], second.commit_sha);
    let event = last_event(&pc);
    assert_eq!(event.event_type, "external_modification_detected");
    assert_eq!(event.payload["foreign_commits"], json!([foreign]));
    assert_eq!(event.payload["expected_tree"], json!(first.tree_sha));
    let snapshot: Value =
        serde_json::from_str(&world.remote_file("submissions/snapshot.json")).unwrap();
    assert_eq!(snapshot["restore_of"], json!(first.commit_sha));
    assert!(
        git_cmd(&world.bare, &["log", "-1", "--format=%B", "main"])
            .contains(&format!("KGPractica-Restore: {}", first.commit_sha))
    );
    // Learning progress is unchanged: only the observation was appended.
    assert_eq!(pc.store.lock().unwrap().attempt_log("py").unwrap().len(), 2);
    let (_, notice) = submit(&world, &pc);
    assert_eq!(notice, None, "restored: the next submission is clean");
}

#[test]
fn sync_fork_and_edits_outside_submissions_are_clean() {
    let world = World::new();
    let pc = world.computer("pc");
    let (first, _) = submit(&world, &pc);
    let readme = world.outside_commit("README.md", "course update");
    let (second, notice) = submit(&world, &pc);
    assert_eq!(notice, None);
    assert_ne!(first.commit_sha, second.commit_sha);
    assert!(world.history().contains(&readme));
    assert_eq!(world.remote_file("README.md"), "course update");
}

#[test]
fn force_pushed_history_is_reported_and_never_forced_back() {
    let world = World::new();
    let pc = world.computer("pc");
    let (first, _) = submit(&world, &pc);
    let rewriter = world.root.join("rewriter");
    git_cmd(
        &world.root,
        &[
            "clone",
            "-q",
            &world.bare.to_string_lossy(),
            &rewriter.to_string_lossy(),
        ],
    );
    git_cmd(&rewriter, &["reset", "-q", "--hard", "HEAD~1"]);
    git_cmd(&rewriter, &["push", "-q", "--force", "origin", "HEAD:main"]);
    let rewritten_head = git_cmd(&world.bare, &["rev-parse", "main"]);
    let (second, notice) = submit(&world, &pc);
    assert_eq!(notice, Some(IntegrityNotice::HistoryRewritten));
    // Built on top of the rewritten head: a normal push, not a force-push back.
    assert_eq!(
        git_cmd(&world.bare, &["rev-parse", "main~1"]),
        rewritten_head
    );
    assert_eq!(last_event(&pc).event_type, "history_rewritten");
    assert_eq!(
        last_event(&pc).payload["expected_commit"],
        json!(first.commit_sha)
    );
    assert!(world.history().contains(&second.commit_sha));
}

#[test]
fn a_second_installation_is_reported_not_treated_as_tampering() {
    let world = World::new();
    let laptop = world.computer("laptop");
    submit(&world, &laptop);
    let desktop = world.computer("desktop");
    let (_, notice) = submit(&world, &desktop);
    assert_eq!(notice, Some(IntegrityNotice::InstallationChanged));
    assert_eq!(last_event(&desktop).event_type, "installation_changed");
    // Back on the first computer: another installation's snapshot, not an external edit.
    let (_, notice) = submit(&world, &laptop);
    assert_eq!(notice, Some(IntegrityNotice::InstallationChanged));
}

#[test]
fn an_interrupted_push_is_recovered_not_flagged() {
    let world = World::new();
    let pc = world.computer("pc");
    let (first, _) = submit(&world, &pc);
    // Simulate a crash after the push reached GitHub but before it was recorded: the push is
    // made, the sync row says committed_local, and submission_records has no row.
    let (pushed_record, op) = {
        let store = pc.store.lock().unwrap();
        let op = store.queue_sync("py", "submit", T).unwrap();
        (first.clone(), op)
    };
    let snapshot_path = pc.clone.join("submissions/snapshot.json");
    fs::write(
        &snapshot_path,
        fs::read_to_string(&snapshot_path)
            .unwrap()
            .replace(&first.snapshot_id, "11111111-1111-4111-8111-111111111111"),
    )
    .unwrap();
    world.git.add_submissions(&pc.clone).unwrap();
    let sha = world
        .git
        .commit(&pc.clone, "Submit", &Identity::github("ada", 42))
        .unwrap();
    world
        .git
        .push(
            &pc.clone,
            &kgpractica_git::RefName::parse("main").unwrap(),
            None,
        )
        .unwrap();
    let tree = world
        .git
        .resolve(&pc.clone, &sha, Some("submissions"))
        .unwrap()
        .unwrap();
    let crashed = SubmissionRecord {
        snapshot_id: "11111111-1111-4111-8111-111111111111".into(),
        commit_sha: sha.clone(),
        tree_sha: tree,
        ..pushed_record
    };
    pc.store
        .lock()
        .unwrap()
        .update_sync(
            op,
            SyncState::CommittedLocal,
            None,
            Some(&serde_json::to_value(&crashed).unwrap()),
            T,
        )
        .unwrap();

    let (_, notice) = submit(&world, &pc);
    assert_eq!(notice, None, "our own push is not an external modification");
    let store = pc.store.lock().unwrap();
    assert!(
        store
            .attempt_log("py")
            .unwrap()
            .iter()
            .all(|e| e.event_type == "attempt")
    );
    assert!(store.unconfirmed_syncs("py", "submit").unwrap().is_empty());
}

#[test]
fn offline_submission_is_pending_and_retryable() {
    let world = World::new();
    let pc = world.computer("pc");
    git_cmd(
        &pc.clone,
        &[
            "remote",
            "set-url",
            "origin",
            "https://127.0.0.1:9/ada/py.git",
        ],
    );
    let outcome = submission::submit(&env(&world, &pc), &mut |_| ()).unwrap();
    assert!(
        matches!(outcome, SubmitOutcome::Pending { .. }),
        "{outcome:?}"
    );
    let store = pc.store.lock().unwrap();
    let op = store.latest_sync("py", "submit").unwrap().unwrap();
    assert_eq!((op.state, op.tries), (SyncState::Failed, 1));
    assert_eq!(store.latest_submission("py").unwrap(), None);
    assert_eq!(
        store.attempt_log("py").unwrap().len(),
        1,
        "progress untouched"
    );
}

#[test]
fn confirmed_tampering_voids_the_window_flags_publicly_and_seals_for_the_trainer() {
    let world = World::new();
    let pc = world.computer("pc");
    let before = assessment(&pc, "basics", T);
    let (first, _, flags) = submit_full(&world, &pc);
    assert!(flags.is_empty());
    let inside = assessment(&pc, "loops", &now());
    let xp_before = pc.store.lock().unwrap().xp_total("py").unwrap();

    world.outside_commit("submissions/snapshot.json", "{}");
    let (_, notice, flags) = submit_full(&world, &pc);
    assert!(matches!(notice, Some(IntegrityNotice::Restored { .. })));
    assert_eq!(flags.len(), 1);
    let flag = &flags[0];
    assert_eq!(flag.kind, "external_modification_detected");
    assert_eq!(flag.window_start, first.confirmed_at);
    assert_eq!(flag.voided_assessments, 1);
    {
        let store = pc.store.lock().unwrap();
        assert!(
            !store.session_voided(before).unwrap(),
            "before the clean point: kept"
        );
        assert!(
            store.session_voided(inside).unwrap(),
            "inside the window: void, retake"
        );
        assert_eq!(store.best_assessment("py", "loops").unwrap(), None);
        assert_eq!(
            store.best_assessment("py", "basics").unwrap(),
            Some(Score::new(8, 10))
        );
        assert!(store.xp_total("py").unwrap() <= xp_before);
    }

    let snapshot: Value =
        serde_json::from_str(&world.remote_file("submissions/snapshot.json")).unwrap();
    assert_eq!(
        snapshot["integrity_flags"][0]["flag_uid"],
        json!(flag.flag_uid)
    );
    assert_eq!(
        snapshot["integrity_flags"][0]["voided_assessments"],
        json!(1)
    );
    let errors: Vec<String> = schema_validator("snapshot.schema.json")
        .iter_errors(&snapshot)
        .map(|e| e.to_string())
        .collect();
    assert!(errors.is_empty(), "{errors:?}");

    // Sealed: the observation and the consequences, readable only with the trainer's key.
    let count = snapshot["sealed_count"].as_u64().unwrap();
    assert_eq!(count, 2);
    let events: Vec<String> = (1..=count)
        .map(|seq| {
            decrypt_remote(&world, &format!("submissions/integrity/{seq:06}.age"))["event"]["type"]
                .as_str()
                .unwrap()
                .to_owned()
        })
        .collect();
    assert_eq!(
        events,
        ["external_modification_detected", "consequences_applied"]
    );
    let raw = world.remote_file("submissions/integrity/000001.age");
    assert!(
        !raw.contains("foreign_commits"),
        "ciphertext only in the fork"
    );

    // Permanent: the next clean submission still carries the flag.
    let (_, notice, flags) = submit_full(&world, &pc);
    assert_eq!((notice, flags.len()), (None, 0));
    let snapshot: Value =
        serde_json::from_str(&world.remote_file("submissions/snapshot.json")).unwrap();
    assert_eq!(snapshot["integrity_flags"].as_array().unwrap().len(), 1);
}

#[test]
fn honest_changes_never_raise_a_flag() {
    let world = World::new();
    let laptop = world.computer("laptop");
    submit(&world, &laptop);
    world.outside_commit("README.md", "sync fork");
    let (_, _, flags) = submit_full(&world, &laptop);
    assert!(flags.is_empty());
    let desktop = world.computer("desktop");
    let (_, notice, flags) = submit_full(&world, &desktop);
    assert_eq!(notice, Some(IntegrityNotice::InstallationChanged));
    assert!(flags.is_empty());
    let (_, _, flags) = submit_full(&world, &laptop);
    assert!(flags.is_empty());
    for pc in [&laptop, &desktop] {
        assert!(
            pc.store
                .lock()
                .unwrap()
                .integrity_flags("py")
                .unwrap()
                .is_empty()
        );
    }
}

#[test]
fn flags_survive_restoring_an_old_database_backup() {
    let world = World::new();
    let pc = world.computer("pc");
    submit(&world, &pc);
    // The student keeps a copy of the database from before the tampering…
    let backup = world.root.join("backup.db");
    rusqlite::Connection::open(&pc.db)
        .unwrap()
        .execute("VACUUM INTO ?1", [backup.to_string_lossy()])
        .unwrap();
    world.outside_commit("submissions/snapshot.json", "{}");
    let (_, _, flags) = submit_full(&world, &pc);
    assert_eq!(flags.len(), 1);

    // …and restores it.
    let restored = Computer {
        store: Mutex::new(Store::open(&backup, T).unwrap()),
        clone: pc.clone.clone(),
        db: backup,
    };
    assert!(
        restored
            .store
            .lock()
            .unwrap()
            .integrity_flags("py")
            .unwrap()
            .is_empty()
    );
    let (_, _, flags) = submit_full(&world, &restored);
    let kinds: Vec<&str> = flags.iter().map(|f| f.kind.as_str()).collect();
    assert_eq!(
        kinds,
        ["external_modification_detected", "local_db_modified"]
    );
    assert!(flags[0].imported_from_fork);
    assert_eq!(
        restored
            .store
            .lock()
            .unwrap()
            .integrity_flags("py")
            .unwrap()
            .len(),
        2
    );
}
