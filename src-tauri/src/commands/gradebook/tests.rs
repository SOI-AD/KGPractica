use super::*;
use crate::services::github::ApiResponse;
use std::sync::Mutex;

const COURSE_ID: &str = "dispatch-lab";

fn oid(n: usize) -> String {
    format!("{n:0>40}")
}

/// A scripted GitHub: one protected or open course with three forks.
struct Fake {
    permission: &'static str,
    protected: bool,
    recipient: String,
    blobs: HashMap<String, Vec<u8>>,
    graphql_calls: Mutex<Vec<String>>,
    /// Object IDs downloaded, in order.
    downloads: Mutex<Vec<String>>,
    cache: BlobCache,
    /// Leave the second checkpoint log record out of the fork, as if it was deleted.
    gap: bool,
}

#[allow(deprecated)]
fn fake(permission: &'static str, protected: bool) -> (Fake, Identity) {
    let key = Identity::generate();
    let public = key.to_public();
    let seal = |v: Value| age::encrypt(&public, v.to_string().as_bytes()).unwrap();
    let mut blobs = HashMap::new();
    blobs.insert(
        oid(1),
        seal(json!({"name":"Asha R","register_number":"711726UCS123","recorded_at":"2026-01-01T00:00:00Z","history":[]})),
    );
    blobs.insert(
        oid(2),
        seal(json!({"content_id":COURSE_ID,"modules_complete":1,"modules_total":2,"skills_can_do":1,"skills":[{"title":"Count","state":"can_do"},{"title":"Route","state":"learning"}],"course_complete":false,"checkpoints":[{"module_id":"stock","title":"Count the parcels","best_percent":90,"needed_percent":80,"passed":true},{"module_id":"capacity","title":"Route a delivery","best_percent":0,"needed_percent":70,"passed":false}],"project":{"title":"Van planner","steps_passed":1,"steps_total":3,"finished":false}})),
    );
    // attempts.jsonl is one JSON object per line: rebuild it as two lines.
    let lines = format!(
        "{}\n{}\n",
        json!({"seq":1,"type":"attempt","at":"2026-12-01T10:00:00Z","activity_id":"practice","payload":{"module_id":"stock","passed":false,"score":0,"max_score":1}}),
        json!({"seq":2,"type":"attempt","at":"2026-12-01T10:05:00Z","activity_id":"practice","payload":{"module_id":"stock","passed":true,"score":1,"max_score":1}})
    );
    blobs.insert(oid(3), age::encrypt(&public, lines.as_bytes()).unwrap());
    blobs.insert(
        oid(4),
        age::encrypt(&public, b"print(len(weights))\n").unwrap(),
    );
    // The checkpoint log: three sealed records, each naming the SHA-256 of the one before.
    let mut prev = "0".repeat(64);
    for (seq, action) in [(1u64, "entered"), (2, "away"), (3, "returned")] {
        let record = json!({"sealed_record_version":1,"seq":seq,"content_id":COURSE_ID,
            "sealed_at":format!("2026-12-01T10:0{seq}:00Z"),"prev_sealed_sha256":prev,
            "event":{"type":"checkpoint_focus","module_id":"stock","session_id":7,"action":action}});
        let bytes = seal(record);
        prev = crate::services::snapshot::sha256_hex(&bytes);
        blobs.insert(oid(10 + seq as usize), bytes);
    }
    (
        Fake {
            permission,
            protected,
            recipient: public.to_string(),
            blobs,
            graphql_calls: Mutex::new(vec![]),
            downloads: Mutex::new(vec![]),
            cache: BlobCache::default(),
            gap: false,
        },
        key,
    )
}

fn snapshot(passed: u32) -> String {
    json!({
        "content_id": COURSE_ID,
        "content_version": "1.0.0",
        "generated_at": "2026-12-01T10:06:00Z",
        "integrity_flags": [],
        "sealed_count": 0,
        "summary": {"xp_total": 150, "achievements": [{"id":"first-pass"}], "modules": [
            {"module_id":"stock","activities_passed":passed.min(1),"activities_total":1,
             "best_assessment":{"score":9,"max":10},
             "activities":[{"activity_id":"practice","attempts":2,"passed":passed>0,"best_score":{"score":1,"max":1}}]},
            {"module_id":"capacity","activities_passed":passed.saturating_sub(1),"activities_total":1,"best_assessment":null,
             "activities":[{"activity_id":"practice","attempts":0,"passed":false,"best_score":null}]}
        ]}
    })
    .to_string()
}

impl GitHubHttp for Fake {
    fn request(
        &self,
        _method: Method,
        url: &str,
        _token: Option<&str>,
        body: Option<Body>,
    ) -> AppResult<ApiResponse> {
        if let Some((_, id)) = url.split_once("/git/blobs/") {
            self.downloads.lock().unwrap().push(id.to_owned());
            return Ok(match self.blobs.get(id) {
                Some(b) => ApiResponse {
                    status: 200,
                    body: json!({"sha": id, "encoding": "base64", "content": STANDARD.encode(b)}),
                },
                None => ApiResponse {
                    status: 404,
                    body: json!({}),
                },
            });
        }
        let Some(Body::Json(req)) = body else {
            panic!("unexpected request {url}");
        };
        let query = req["query"].as_str().unwrap().to_owned();
        self.graphql_calls.lock().unwrap().push(query.clone());
        let manifest = json!({"content_id":COURSE_ID,"content_version":"1.0.0","course_file":"course.json",
            "protect_submissions":self.protected,"trainer_recipients":[self.recipient]});
        let data = if query.contains("viewerPermission") {
            json!({"repository":{"isPrivate":false,"isFork":false,"viewerPermission":self.permission,"name":"dispatch",
                "manifest":{"text":manifest.to_string()},
                "descriptor":{"text":json!({"title":"Dispatch Lab","skills":[{"id":"count","title":"Counting"}],"modules":[
                    {"id":"capacity","path":"modules/capacity","order":2},
                    {"id":"stock","path":"modules/stock","order":1},
                    {"id":"evil","path":"../../etc","order":3}]}).to_string()}}})
        } else if query.contains("m0:object") {
            assert!(
                !query.contains("etc/"),
                "unsafe module paths must never reach the query"
            );
            json!({"repository":{
                  "m0":{"text":json!({"title":"Count the parcels","skills":["count"],"levels":[{"activity":"practice","primary_skill":"count"}]}).to_string()},
                "a0":{"text":json!([{"id":"practice","prompt":"Count every parcel.\nMore"}]).to_string()},
                "m1":{"text":json!({"title":"Route a delivery"}).to_string()},
                "a1":null}})
        } else if query.contains("forks(first") {
            let open = |login: &str| {
                if self.protected {
                    json!(null)
                } else {
                    json!({"text": json!({"name": format!("{login} name"), "register_number": "R1"}).to_string()})
                }
            };
            json!({"repository":{"forks":{"pageInfo":{"hasNextPage":false,"endCursor":null},"nodes":[
                {"isPrivate":false,"nameWithOwner":"asha/dispatch","owner":{"login":"asha"},
                 "snapshot":{"text":snapshot(1)},"student":open("asha"),"outcome":null,
                 "studentAge":{"oid":oid(1)},"outcomeAge":{"oid":oid(2)}},
                {"isPrivate":false,"nameWithOwner":"bala/dispatch","owner":{"login":"bala"},
                 "snapshot":{"text":snapshot(2)},"student":open("bala"),"outcome":null,"studentAge":null,"outcomeAge":null},
                {"isPrivate":false,"nameWithOwner":"new/dispatch","owner":{"login":"new"},
                 "snapshot":null,"student":null,"outcome":null,"studentAge":null,"outcomeAge":null},
                {"isPrivate":true,"nameWithOwner":"hidden/dispatch","owner":{"login":"hidden"},
                 "snapshot":{"text":snapshot(2)},"student":null,"outcome":null,"studentAge":null,"outcomeAge":null}
            ]}}})
        } else if query.contains("parent{nameWithOwner}") {
            json!({"repository":{"isPrivate":false,"isFork":true,"nameWithOwner":"asha/dispatch","owner":{"login":"asha"},
                "parent":{"nameWithOwner":"College/dispatch"},"snapshot":{"text":snapshot(1)},
                "tree":{"entries":[
                    {"name":"snapshot.json","type":"blob","oid":oid(9)},
                    {"name":"student.json.age","type":"blob","oid":oid(1)},
                    {"name":"outcome.json.age","type":"blob","oid":oid(2)},
                    {"name":"attempts.jsonl.age","type":"blob","oid":oid(3)},
                    {"name":"integrity","type":"tree","oid":oid(10),"object":{"entries":
                        ([1usize, 2, 3].into_iter().filter(|n| !(self.gap && *n == 2)).map(|n|
                            json!({"name":format!("{n:06}.age"),"type":"blob","oid":oid(10 + n)})
                        ).collect::<Vec<_>>())}},
                    {"name":"work","type":"tree","oid":oid(8),"object":{"entries":[
                        {"name":"stock","type":"tree","oid":oid(7),"object":{"entries":[
                            {"name":"practice.py.age","type":"blob","oid":oid(4)}]}}]}}]}}})
        } else {
            panic!("unexpected query {query}");
        };
        Ok(ApiResponse {
            status: 200,
            body: json!({ "data": data }),
        })
    }
}

fn client(f: &Fake) -> Client<'_> {
    Client {
        http: f,
        token: "token",
        cache: &f.cache,
    }
}

#[test]
fn unchanged_files_are_downloaded_once() {
    let (mut f, key) = fake("WRITE", true);
    let load = |f: &Fake| gradebook(&client(f), 1, "trainer/dispatch", Some(key.clone())).unwrap();
    let first = load(&f);
    let downloaded = f.downloads.lock().unwrap().len();
    assert!(downloaded > 0);
    let second = load(&f);
    assert_eq!(f.downloads.lock().unwrap().len(), downloaded);
    assert_eq!(format!("{first:?}"), format!("{second:?}"));

    // A reader who loses access is refused, whatever was downloaded before.
    f.permission = "READ";
    assert!(gradebook(&client(&f), 1, "trainer/dispatch", None).is_err());
}

#[test]
fn the_file_cache_keeps_ciphertext_apart_by_fork_and_stays_within_its_limit() {
    let cache = BlobCache::default();
    cache.put("asha/dispatch", &oid(1), b"sealed");
    assert_eq!(cache.get("asha/dispatch", &oid(1)).unwrap(), b"sealed");
    assert!(cache.get("bala/dispatch", &oid(1)).is_none());
    // The same file twice is counted once.
    cache.put("asha/dispatch", &oid(1), b"sealed");
    assert_eq!(cache.inner.lock().unwrap().size, 6);
    // Going over the limit starts again instead of growing.
    cache.put("asha/dispatch", &oid(2), &vec![0; MAX_CACHE]);
    assert!(cache.get("asha/dispatch", &oid(1)).is_none());
    assert_eq!(cache.inner.lock().unwrap().size, MAX_CACHE);
}

#[test]
fn trainer_with_the_course_key_sees_every_student_by_name() {
    let (f, key) = fake("ADMIN", true);
    let book = gradebook(&client(&f), 1, "College/dispatch", Some(key)).unwrap();
    assert!(book.protected && book.readable && !book.incomplete);
    assert_eq!(book.title, "Dispatch Lab");
    // Course order, titles from module.json, the unsafe path dropped.
    let titles: Vec<_> = book.modules.iter().map(|m| m.title.as_str()).collect();
    assert_eq!(titles, ["Count the parcels", "Route a delivery"]);
    assert_eq!(book.modules[0].activities[0].label, "Count every parcel.");
    assert_eq!(
        book.modules[0].activities[0].skill_id.as_deref(),
        Some("count")
    );
    assert_eq!(
        book.modules[0].activities[0].skill_title.as_deref(),
        Some("Counting")
    );
    // The private fork is excluded; the empty fork is listed last.
    let forks: Vec<_> = book.students.iter().map(|s| s.fork.as_str()).collect();
    assert_eq!(forks, ["asha/dispatch", "bala/dispatch", "new/dispatch"]);
    let asha = &book.students[0];
    assert_eq!(asha.name.as_deref(), Some("Asha R"));
    assert_eq!(asha.register_number.as_deref(), Some("711726UCS123"));
    assert_eq!(asha.data, DataLevel::Full);
    assert_eq!((asha.modules_complete, asha.modules_total), (1, 2));
    assert_eq!(asha.current_module.as_deref(), Some("capacity"));
    assert_eq!(asha.modules[0].checkpoint_percent, Some(90));
    assert_eq!(
        (asha.checkpoints_passed, asha.checkpoints_total),
        (Some(1), Some(2))
    );
    assert_eq!(asha.checkpoints_below_pass, Some(1));
    assert_eq!(asha.xp, Some(150));
    assert_eq!(asha.project.as_ref().unwrap().steps_total, 3);
    assert_eq!(book.students[2].data, DataLevel::Missing);
}

#[test]
#[allow(deprecated)]
fn without_a_course_key_rows_show_public_progress_only() {
    let (f, _) = fake("ADMIN", true);
    let book = gradebook(
        &client(&f),
        1,
        "College/dispatch",
        Some(Identity::generate()),
    )
    .unwrap();
    assert!(!book.readable);
    let asha = &book.students[0];
    assert_eq!(asha.data, DataLevel::Locked);
    assert_eq!(asha.modules[0].checkpoint_percent, None);
    assert_eq!(asha.name, None);
    assert_eq!(asha.course_complete, None);
    assert_eq!(asha.checkpoints_below_pass, None);
    assert_eq!(
        (asha.checkpoints_passed, asha.checkpoints_total),
        (None, None)
    );
    assert_eq!(asha.activities_passed, 1);
}

#[test]
fn open_courses_read_the_public_student_file() {
    let (f, _) = fake("WRITE", false);
    let book = gradebook(&client(&f), 1, "College/dispatch", None).unwrap();
    assert_eq!(book.students[1].name.as_deref(), Some("bala name"));
    assert_eq!(book.students[1].data, DataLevel::Full);
}

#[test]
#[allow(deprecated)]
fn readers_without_write_access_or_a_course_key_are_refused() {
    for permission in ["READ", "TRIAGE", ""] {
        let (f, _) = fake(permission, true);
        let other = Some(Identity::generate());
        let err = gradebook(&client(&f), 1, "College/dispatch", other).unwrap_err();
        assert_eq!(err.code, ErrorCode::VerificationFailed);
        // Nothing beyond the course check was asked for.
        assert_eq!(f.graphql_calls.lock().unwrap().len(), 1);
    }
}

#[test]
fn invalid_names_are_rejected_before_any_request() {
    let (f, key) = fake("ADMIN", true);
    for bad in [
        "College",
        "College/../x",
        "/x",
        "a b/c",
        "College/dispatch/extra",
    ] {
        assert!(
            gradebook(&client(&f), 1, bad, Some(key.clone())).is_err(),
            "{bad}"
        );
    }
    assert!(f.graphql_calls.lock().unwrap().is_empty());
}

#[test]
fn student_detail_decrypts_attempts_and_work() {
    let (f, key) = fake("MAINTAIN", true);
    let d = student_detail_from(
        &client(&f),
        1,
        "College/dispatch",
        "asha/dispatch",
        Some(key),
    )
    .unwrap();
    assert_eq!(d.row.name.as_deref(), Some("Asha R"));
    assert_eq!(d.checkpoints[0].best_percent, Some(90));
    assert_eq!(d.skills.len(), 2);
    // Newest first.
    assert_eq!(d.attempts.len(), 2);
    assert_eq!(d.attempts[0].passed, Some(true));
    assert_eq!(d.files.len(), 1);
    assert_eq!(d.files[0].path, "work/stock/practice.py");
    assert_eq!(d.files[0].text.as_deref(), Some("print(len(weights))\n"));
    assert_eq!(d.achievements, ["first-pass"]);
}

#[test]
fn student_detail_requires_a_fork_of_the_course() {
    let (f, key) = fake("ADMIN", true);
    let err = student_detail_from(&client(&f), 1, "College/other", "asha/dispatch", Some(key))
        .unwrap_err();
    assert_eq!(err.code, ErrorCode::InvalidArgument);
}

#[test]
fn student_detail_shows_checkpoint_interruptions_in_order() {
    let (f, key) = fake("ADMIN", true);
    let d = student_detail_from(
        &client(&f),
        1,
        "College/dispatch",
        "asha/dispatch",
        Some(key),
    )
    .unwrap();
    assert!(d.recording && d.events_readable && d.events_intact && !d.events_truncated);
    let actions: Vec<_> = d
        .events
        .iter()
        .map(|e| e.action.as_deref().unwrap())
        .collect();
    assert_eq!(actions, ["entered", "away", "returned"]);
    assert_eq!(d.events[1].module_id.as_deref(), Some("stock"));
    assert_eq!(d.events[1].session_id, Some(7));
    // The log is not shown as code.
    assert!(d.files.iter().all(|f| !f.path.starts_with("integrity/")));
}

#[test]
fn a_missing_checkpoint_record_breaks_the_chain() {
    let (mut f, key) = fake("ADMIN", true);
    f.gap = true;
    let d = student_detail_from(
        &client(&f),
        1,
        "College/dispatch",
        "asha/dispatch",
        Some(key),
    )
    .unwrap();
    assert!(!d.events_intact);
    assert_eq!(d.events.len(), 2);
}

#[test]
#[allow(deprecated)]
fn without_the_key_the_log_is_counted_but_not_read() {
    let (f, _) = fake("ADMIN", true);
    let d = student_detail_from(
        &client(&f),
        1,
        "College/dispatch",
        "asha/dispatch",
        Some(Identity::generate()),
    )
    .unwrap();
    assert!(!d.events_readable);
    assert!(d.events.is_empty());
}

#[test]
fn a_co_trainer_with_a_course_key_reads_without_write_access() {
    let (f, key) = fake("READ", true);
    let book = gradebook(&client(&f), 1, "College/dispatch", Some(key)).unwrap();
    assert_eq!(book.students[0].data, DataLevel::Full);
    // An open course with no recipients still needs write access.
    let (f, _) = fake("READ", false);
    assert!(gradebook(&client(&f), 1, "College/dispatch", None).is_err());
}
