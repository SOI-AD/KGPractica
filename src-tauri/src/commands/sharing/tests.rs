use super::*;
use crate::services::github::ApiResponse;
use std::collections::HashMap;
use std::sync::Mutex;

#[allow(deprecated)]
fn key() -> String {
    age::x25519::Identity::generate().to_public().to_string()
}

const MANIFEST: &str = r#"{
  "schema_version": "1.0",
  "content_id": "dispatch-lab",
  "content_version": "1.2.0",
  "minimum_app_version": "0.5.0",
  "required_features": ["activity:quiz@1"],
  "course_file": "course.json",
  "protect_submissions": true,
  "trainer_recipients": [
    "OWNER"
  ]
}
"#;
const COURSE: &str = "{\n  \"id\": \"dispatch-lab\",\n  \"title\": \"Dispatch lab\",\n  \"version\": \"1.2.0\",\n  \"modules\": []\n}\n";
const HEAD: &str = "1111111111111111111111111111111111111111";

/// A small, stateful GitHub: users, repositories, files at the branch head, tags and commits.
struct Fake {
    owner_key: String,
    co_keys: Vec<String>,
    push: bool,
    /// Path → text at the head of `college/dispatch`'s main branch.
    files: Mutex<HashMap<String, String>>,
    tags: Mutex<Vec<(String, String)>>,
    head: Mutex<String>,
    /// (path, content) of every commit's files, and created refs.
    commits: Mutex<Vec<Vec<(String, String)>>>,
    refs: Mutex<Vec<String>>,
    keys_repo: Mutex<Option<String>>,
    /// `teacher.json` in the signed-in trainer's keys repository (ADR-0048).
    teacher: Mutex<Option<String>>,
}

fn fake() -> Fake {
    let owner_key = key();
    let mut files = HashMap::new();
    files.insert(
        "manifest.json".into(),
        MANIFEST.replace("OWNER", &owner_key),
    );
    files.insert("course.json".into(), COURSE.into());
    Fake {
        owner_key,
        co_keys: vec![key()],
        push: true,
        files: Mutex::new(files),
        tags: Mutex::new(vec![("v1.2.0".into(), HEAD.into())]),
        head: Mutex::new(HEAD.into()),
        commits: Mutex::new(vec![]),
        refs: Mutex::new(vec![]),
        keys_repo: Mutex::new(None),
        teacher: Mutex::new(None),
    }
}

fn ok(status: u16, body: Value) -> AppResult<ApiResponse> {
    Ok(ApiResponse { status, body })
}
fn file(text: &str) -> Value {
    json!({"type":"file","encoding":"base64","content":STANDARD.encode(text)})
}

impl GitHubHttp for Fake {
    fn request(
        &self,
        method: Method,
        url: &str,
        _: Option<&str>,
        body: Option<Body>,
    ) -> AppResult<ApiResponse> {
        let path = url.strip_prefix("https://api.github.com").unwrap();
        let body = match body {
            Some(Body::Json(v)) => v,
            _ => Value::Null,
        };
        let head = self.head.lock().unwrap().clone();
        match (method, path) {
            (Method::Get, "/users/bala") => ok(
                200,
                json!({"login":"Bala","id":7,"type":"User","name":"Bala K"}),
            ),
            (Method::Get, "/users/someorg") => {
                ok(200, json!({"login":"someorg","id":8,"type":"Organization"}))
            }
            (Method::Get, p) if p.starts_with("/users/") => ok(404, Value::Null),
            (Method::Get, "/repos/Bala/kgpractica-keys") => ok(
                200,
                json!({"owner":{"id":7},"fork":false,"private":false,"default_branch":"main"}),
            ),
            (Method::Get, "/repos/Bala/kgpractica-keys/git/ref/heads/main") => {
                ok(200, json!({"object":{"sha":"2".repeat(40)}}))
            }
            (Method::Get, p)
                if p.starts_with("/repos/Bala/kgpractica-keys/contents/teaching.pub") =>
            {
                ok(
                    200,
                    file(&format!("{}\nnot a key\n", self.co_keys.join("\n"))),
                )
            }
            (Method::Get, "/repos/college/dispatch") => ok(
                200,
                json!({"private":false,"fork":false,"default_branch":"main","permissions":{"admin":false,"maintain":false,"push":self.push}}),
            ),
            (Method::Get, "/repos/college/dispatch/git/ref/heads/main") => {
                ok(200, json!({"object":{"sha":head}}))
            }
            (Method::Get, "/repos/college/dispatch/tags?per_page=100") => ok(
                200,
                json!(
                    self.tags
                        .lock()
                        .unwrap()
                        .iter()
                        .map(|(n, c)| json!({"name":n,"commit":{"sha":c}}))
                        .collect::<Vec<_>>()
                ),
            ),
            (Method::Get, p) if p.starts_with("/repos/college/dispatch/contents/") => {
                let name = p
                    .trim_start_matches("/repos/college/dispatch/contents/")
                    .split('?')
                    .next()
                    .unwrap();
                match self.files.lock().unwrap().get(name) {
                    Some(t) => ok(200, file(t)),
                    None => ok(404, Value::Null),
                }
            }
            (Method::Get, p) if p.contains("/git/commits/") => {
                ok(200, json!({"tree":{"sha":"3".repeat(40)}}))
            }
            (Method::Post, p) if p.ends_with("/git/trees") => {
                let files: Vec<(String, String)> = body["tree"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|e| {
                        (
                            e["path"].as_str().unwrap().to_owned(),
                            e["content"].as_str().unwrap().to_owned(),
                        )
                    })
                    .collect();
                self.commits.lock().unwrap().push(files);
                ok(201, json!({"sha":"4".repeat(40)}))
            }
            (Method::Post, p) if p.ends_with("/git/commits") => {
                assert_eq!(body["parents"][0].as_str().unwrap().len(), 40);
                ok(201, json!({"sha":"5".repeat(40)}))
            }
            (Method::Patch, "/repos/college/dispatch/git/refs/heads/main") => {
                assert_eq!(body["force"], false);
                let files = self.commits.lock().unwrap().last().unwrap().clone();
                let mut stored = self.files.lock().unwrap();
                for (p, t) in files {
                    stored.insert(p, t);
                }
                *self.head.lock().unwrap() = "5".repeat(40);
                ok(200, Value::Null)
            }
            (Method::Post, "/repos/college/dispatch/git/refs") => {
                let r = body["ref"].as_str().unwrap().to_owned();
                self.tags
                    .lock()
                    .unwrap()
                    .push((r.trim_start_matches("refs/tags/").into(), "5".repeat(40)));
                self.refs.lock().unwrap().push(r);
                ok(201, Value::Null)
            }
            // The signed-in trainer's own keys repository.
            (Method::Get, "/repos/asha/kgpractica-keys") => {
                match &*self.keys_repo.lock().unwrap() {
                    Some(_) => ok(
                        200,
                        json!({"owner":{"id":1},"fork":false,"private":false,"default_branch":"main"}),
                    ),
                    None => ok(404, Value::Null),
                }
            }
            (Method::Post, "/user/repos") => {
                assert_eq!(body["private"], false);
                *self.keys_repo.lock().unwrap() = Some(String::new());
                ok(
                    201,
                    json!({"owner":{"id":1},"fork":false,"private":false,"default_branch":"main"}),
                )
            }
            (Method::Get, "/repos/asha/kgpractica-keys/git/ref/heads/main") => {
                ok(200, json!({"object":{"sha":"6".repeat(40)}}))
            }
            (Method::Get, p)
                if p.starts_with("/repos/asha/kgpractica-keys/contents/teaching.pub") =>
            {
                match self.keys_repo.lock().unwrap().as_deref() {
                    Some(t) if !t.is_empty() => ok(200, file(t)),
                    _ => ok(404, Value::Null),
                }
            }
            (Method::Patch, "/repos/asha/kgpractica-keys/git/refs/heads/main") => {
                let files = self.commits.lock().unwrap().last().unwrap().clone();
                let keys = files
                    .iter()
                    .find(|(p, _)| p == "teaching.pub")
                    .unwrap()
                    .1
                    .clone();
                *self.keys_repo.lock().unwrap() = Some(keys);
                if let Some((_, t)) = files.iter().find(|(p, _)| p == "teacher.json") {
                    *self.teacher.lock().unwrap() = Some(t.clone());
                }
                ok(200, Value::Null)
            }
            (Method::Get, p)
                if p.starts_with("/repos/asha/kgpractica-keys/contents/teacher.json") =>
            {
                match self.teacher.lock().unwrap().as_deref() {
                    Some(t) => ok(200, file(t)),
                    None => ok(404, Value::Null),
                }
            }
            // Other people have published no teacher details.
            (Method::Get, p) if p.contains("/kgpractica-keys/contents/teacher.json") => {
                ok(404, Value::Null)
            }
            (Method::Get, p) if p.starts_with("/repos/SOI-AD/KGPractica/contents/config.json") => {
                ok(404, Value::Null)
            }
            (m, p) => panic!("unexpected {m:?} {p}"),
        }
    }
}

fn me() -> github::Account {
    github::Account {
        login: "asha".into(),
        id: 1,
    }
}

fn manifest(f: &Fake) -> Value {
    serde_json::from_str(&f.files.lock().unwrap()["manifest.json"]).unwrap()
}

#[test]
fn sharing_adds_the_co_trainers_key_bumps_the_version_and_tags_a_release() {
    let f = fake();
    let change = share_with(
        &f,
        "t",
        &me(),
        "college/dispatch",
        "bala",
        Some(&f.owner_key),
    )
    .unwrap();
    assert_eq!(change.version, "1.2.1");
    assert_eq!(change.tag.as_deref(), Some("v1.2.1"));
    let m = manifest(&f);
    assert_eq!(m["trainer_recipients"], json!([f.owner_key, f.co_keys[0]]));
    assert_eq!(m["content_version"], "1.2.1");
    // Everything else in the manifest is kept, in its original layout.
    let text = f.files.lock().unwrap()["manifest.json"].clone();
    assert!(text.starts_with("{\n  \"schema_version\": \"1.0\",\n  \"content_id\""));
    let course: Value = serde_json::from_str(&f.files.lock().unwrap()["course.json"]).unwrap();
    assert_eq!(course["version"], "1.2.1");
    // One commit with every file.
    assert_eq!(f.commits.lock().unwrap().len(), 1);
    let trainers = parse_trainers(
        f.files
            .lock()
            .unwrap()
            .get(TRAINERS_FILE)
            .map(String::as_str),
    );
    let logins: Vec<_> = trainers.iter().map(|t| t.login.as_str()).collect();
    assert_eq!(logins, ["asha", "Bala"]);

    let view = sharing_with(&f, "t", &me(), "college/dispatch", Some(&f.owner_key)).unwrap();
    let roles: Vec<_> = view
        .entries
        .iter()
        .map(|e| (e.role.as_str(), e.person.as_ref().map(|p| p.login.as_str())))
        .collect();
    assert_eq!(roles, [("you", Some("asha")), ("trainer", Some("Bala"))]);
    assert!(view.blocked.is_none());
}

#[test]
fn sharing_twice_is_refused_and_removing_publishes_again() {
    let f = fake();
    share_with(
        &f,
        "t",
        &me(),
        "college/dispatch",
        "bala",
        Some(&f.owner_key),
    )
    .unwrap();
    let again = share_with(
        &f,
        "t",
        &me(),
        "college/dispatch",
        "bala",
        Some(&f.owner_key),
    )
    .unwrap_err();
    assert!(again.message.contains("already has access"));
    let change = unshare_with(&f, "t", &me(), "college/dispatch", "Bala").unwrap();
    assert_eq!(change.version, "1.2.2");
    assert_eq!(manifest(&f)["trainer_recipients"], json!([f.owner_key]));
    assert!(unshare_with(&f, "t", &me(), "college/dispatch", "asha").is_err());
}

#[test]
fn unreleased_changes_or_no_write_access_block_sharing() {
    let f = fake();
    *f.head.lock().unwrap() = "9".repeat(40);
    let e = share_with(
        &f,
        "t",
        &me(),
        "college/dispatch",
        "bala",
        Some(&f.owner_key),
    )
    .unwrap_err();
    assert!(e.message.contains("not released yet"));
    let mut f = fake();
    f.push = false;
    let e = share_with(
        &f,
        "t",
        &me(),
        "college/dispatch",
        "bala",
        Some(&f.owner_key),
    )
    .unwrap_err();
    assert!(e.message.contains("Only people who can publish"));
    assert!(f.commits.lock().unwrap().is_empty());
}

#[test]
fn unknown_people_organizations_and_bad_names_are_refused() {
    let f = fake();
    assert!(
        find_trainer_with(&f, "t", "nobody")
            .unwrap_err()
            .message
            .contains("no GitHub account")
    );
    assert!(find_trainer_with(&f, "t", "someorg").is_err());
    assert!(find_trainer_with(&f, "t", "../etc").is_err());
    let found = find_trainer_with(&f, "t", "bala").unwrap();
    assert_eq!(found.person.name.as_deref(), Some("Bala K"));
    // The invalid line in teaching.pub is ignored.
    assert_eq!(found.recipients, f.co_keys);
}

#[test]
fn publishing_my_key_creates_the_keys_repository_once() {
    let f = fake();
    let mine = key();
    assert!(
        !key_status_with(&f, "t", &me(), Some(&mine))
            .unwrap()
            .published
    );
    publish_key_with(&f, "t", &me(), &mine, None).unwrap();
    assert!(
        key_status_with(&f, "t", &me(), Some(&mine))
            .unwrap()
            .published
    );
    publish_key_with(&f, "t", &me(), &mine, None).unwrap();
    assert_eq!(
        f.commits.lock().unwrap().len(),
        1,
        "an existing key is not committed again"
    );
    assert!(publish_key_with(&f, "t", &me(), "AGE-SECRET-KEY-1ABC", None).is_err());
}

#[test]
fn a_teacher_publishes_name_and_department_but_not_the_employee_id() {
    let f = fake();
    let mine = key();
    let teacher = crate::services::sender::Sender {
        name: "Lakshmi K".into(),
        department: "Information Technology".into(),
    };
    publish_key_with(&f, "t", &me(), &mine, Some(&teacher)).unwrap();
    publish_key_with(&f, "t", &me(), &mine, Some(&teacher)).unwrap();
    assert_eq!(
        f.commits.lock().unwrap().len(),
        1,
        "unchanged details are not committed again"
    );
    let moved = crate::services::sender::Sender {
        department: "Computer Science and Engineering".into(),
        ..teacher.clone()
    };
    publish_key_with(&f, "t", &me(), &mine, Some(&moved)).unwrap();
    assert_eq!(f.commits.lock().unwrap().len(), 2, "a change is published");
    assert_eq!(teacher_of("{\"name\":\"<b>\",\"department\":\"IT\"}"), None);
    assert_eq!(
        teacher_of("{\"name\":\"Lakshmi K\",\"department\":\"IT\"}"),
        Some(crate::services::sender::Sender {
            name: "Lakshmi K".into(),
            department: "IT".into(),
        })
    );
}

#[test]
fn manifest_edits_keep_the_layout_and_refuse_odd_files() {
    let a = key();
    let b = key();
    let without =
        "{\n    \"content_version\": \"1.0.0\",\n    \"course_file\": \"course.json\"\n}\n";
    let added = set_recipients(without, &[a.clone(), b.clone()]).unwrap();
    assert_eq!(
        added,
        format!(
            "{{\n    \"content_version\": \"1.0.0\",\n    \"course_file\": \"course.json\",\n    \"trainer_recipients\": [\n        \"{a}\",\n        \"{b}\"\n    ]\n}}\n"
        )
    );
    let replaced = set_recipients(&added, std::slice::from_ref(&b)).unwrap();
    assert!(replaced.contains(&format!("[\n        \"{b}\"\n    ]")) && !replaced.contains(&a));
    assert_eq!(
        set_string(&added, "content_version", "1.0.1")
            .unwrap()
            .matches("1.0.1")
            .count(),
        1
    );
    assert!(set_string("[1]", "content_version", "1").is_err());
    assert_eq!(
        next_version("1.2.0", &[semver::Version::new(1, 4, 0)]).unwrap(),
        "1.4.1"
    );
    assert!(next_version("1.2.0-beta", &[]).is_err());
}
