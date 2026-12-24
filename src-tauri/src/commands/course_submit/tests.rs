//! A real bare Git repository plays the course on GitHub; a small stateful fake plays the REST
//! API, reading the course from that same repository.

use super::*;
use crate::services::github::{ApiResponse, Body};
use base64::{Engine, engine::general_purpose::STANDARD};
use std::collections::BTreeMap;
use std::path::PathBuf;
use std::process::Command;

const REPO: &str = "SOI-AD/sample-course";

#[allow(deprecated)]
fn key() -> String {
    age::x25519::Identity::generate().to_public().to_string()
}

fn git_cmd(dir: &Path, args: &[&str]) -> String {
    let out = Command::new("git")
        .current_dir(dir)
        .args([
            "-c",
            "init.defaultBranch=main",
            "-c",
            "core.autocrlf=false",
            "-c",
            "user.name=t",
            "-c",
            "user.email=t@example.invalid",
        ])
        .args(args)
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "{args:?}: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    String::from_utf8_lossy(&out.stdout).trim().to_owned()
}

#[derive(Default)]
struct Catalogue {
    /// Branch → (head, files). `main` is the approved list, in the original and in the copy.
    branches: BTreeMap<String, (String, BTreeMap<String, String>)>,
    pulls: Vec<Value>,
    commits: usize,
    tree: BTreeMap<String, String>,
}

struct World {
    dir: tempfile::TempDir,
    git: Git,
    org_key: String,
    me: Account,
    may_create: bool,
    may_push: bool,
    /// Stop with an error at the first call whose address contains this.
    fail_at: Mutex<Option<&'static str>>,
    list: Mutex<Catalogue>,
    created: Mutex<usize>,
}

fn sha(n: usize) -> String {
    format!("{n:040x}")
}

impl World {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let git = Git::new(&dir.path().join("iso"), vec![]).unwrap();
        let mut list = Catalogue::default();
        list.branches
            .insert("main".into(), (sha(1), BTreeMap::new()));
        list.commits = 1;
        let w = Self {
            dir,
            git,
            org_key: key(),
            me: Account {
                login: "ada".into(),
                id: 42,
            },
            may_create: true,
            may_push: true,
            fail_at: Mutex::new(None),
            list: Mutex::new(list),
            created: Mutex::new(0),
        };
        w.write_course();
        w
    }

    fn bare(&self) -> PathBuf {
        self.dir.path().join("remote.git")
    }

    fn root(&self) -> PathBuf {
        self.dir.path().join("teacher/course")
    }

    /// The full test course. Its thin parts are fixed below so that it passes the quality check.
    fn write_course(&self) {
        let fixture =
            Path::new(env!("CARGO_MANIFEST_DIR")).join("../test-fixtures/courses/valid-full");
        for rel in authoring::course_files(&fixture).unwrap() {
            let to = self.root().join(&rel);
            fs::create_dir_all(to.parent().unwrap()).unwrap();
            fs::copy(fixture.join(&rel), to).unwrap();
        }
        fs::write(self.root().join(".env"), "SECRET=1").unwrap();
        fs::create_dir_all(self.dir.path().join("teacher/authoring")).unwrap();
        make_good(&self.root());
        let outcome = load_course(&self.root(), &app_version());
        let model = outcome
            .model
            .unwrap_or_else(|| panic!("{:?}", outcome.diagnostics));
        let report = quality::check(&model);
        assert_eq!(report.must_fix(), 0, "{:?}", report.findings);
    }

    fn create_remote(&self) {
        *self.created.lock().unwrap() += 1;
        let seed = self.dir.path().join("seed");
        fs::create_dir_all(&seed).unwrap();
        git_cmd(&seed, &["init", "-q"]);
        fs::write(seed.join("README.md"), "# sample-course\n").unwrap();
        git_cmd(&seed, &["add", "-A"]);
        git_cmd(&seed, &["commit", "-q", "-m", "Initial commit"]);
        git_cmd(
            self.dir.path(),
            &["clone", "-q", "--bare", "seed", "remote.git"],
        );
    }

    fn send(&self) -> AppResult<Submitted> {
        let work = self
            .dir
            .path()
            .join(format!("work-{}", uuid::Uuid::new_v4()));
        let remote = Remote::parse(&format!("local:{}", self.bare().display())).unwrap();
        submit(
            &rest(self, "token"),
            &self.git,
            &|_| Ok(remote.clone()),
            None,
            &self.me,
            Some(key()),
            &self.root(),
            &work,
            "AI use: 1,200 tokens in 2 requests.",
            &mut |_| {},
        )
    }

    fn tags(&self) -> Vec<String> {
        git_cmd(&self.bare(), &["tag", "-l"])
            .lines()
            .map(str::to_owned)
            .collect()
    }

    fn at(&self, rev: &str, path: &str) -> Option<String> {
        let out = Command::new("git")
            .current_dir(self.bare())
            .args(["show", &format!("{rev}:{path}")])
            .output()
            .unwrap();
        out.status
            .success()
            .then(|| String::from_utf8(out.stdout).unwrap())
    }

    /// An owner merges the open request.
    fn approve(&self, request: u32) {
        let mut l = self.list.lock().unwrap();
        let pull = l.pulls.iter_mut().find(|p| p["number"] == request).unwrap();
        pull["state"] = json!("closed");
        pull["merged"] = json!(true);
        pull["merged_at"] = json!("2026-12-22T00:00:00Z");
        let branch = pull["head"]["ref"].as_str().unwrap().to_owned();
        let merged = l.branches[&branch].clone();
        l.branches.insert("main".into(), merged);
    }

    fn listed(&self, branch: &str) -> Value {
        let l = self.list.lock().unwrap();
        serde_json::from_str(&l.branches[branch].1["courses/sample-course.json"]).unwrap()
    }
}

/// Corrects what the quality check would refuse in the fixture: checkpoint questions that repeat
/// levels, and a lesson without sections.
fn make_good(root: &Path) {
    let edit = |path: PathBuf, change: &dyn Fn(&mut Value)| {
        let mut v: Value = serde_json::from_str(&fs::read_to_string(&path).unwrap()).unwrap();
        change(&mut v);
        fs::write(&path, serde_json::to_string_pretty(&v).unwrap()).unwrap();
    };
    for module in ["m1-basics", "m2-data"] {
        let dir = root.join("modules").join(module);
        let lesson = dir.join("lesson.md");
        let text = fs::read_to_string(&lesson).unwrap();
        fs::write(&lesson, format!("{text}\n\n## Try it\n\nRead it again.\n")).unwrap();
        edit(dir.join("activities.json"), &|v| {
            let list = v.as_array_mut().unwrap();
            let levels: Vec<Value> = list.iter().map(|a| json!({"activity": a["id"]})).collect();
            let asked = fs::read_to_string(dir.join("assessment.json")).unwrap();
            for mut copy in list.clone() {
                if !asked.contains(&format!("\"{}\"", copy["id"].as_str().unwrap())) {
                    continue;
                }
                copy["id"] = json!(format!("new-{}", copy["id"].as_str().unwrap()));
                list.push(copy);
            }
            edit(dir.join("module.json"), &|m| {
                if m["levels"].is_null() {
                    m["levels"] = json!(levels);
                }
            });
        });
        edit(dir.join("assessment.json"), &|v| {
            for q in v["questions"].as_array_mut().unwrap() {
                q["activity_id"] = json!(format!("new-{}", q["activity_id"].as_str().unwrap()));
            }
        });
    }
}

fn ok(status: u16, body: Value) -> AppResult<ApiResponse> {
    Ok(ApiResponse { status, body })
}

fn file(text: Option<String>) -> AppResult<ApiResponse> {
    match text {
        Some(t) => ok(
            200,
            json!({"type": "file", "encoding": "base64", "content": STANDARD.encode(t)}),
        ),
        None => ok(404, Value::Null),
    }
}

impl GitHubHttp for World {
    fn request(
        &self,
        method: Method,
        url: &str,
        _token: Option<&str>,
        body: Option<Body>,
    ) -> AppResult<ApiResponse> {
        let path = url.strip_prefix("https://api.github.com").unwrap();
        let mut fail = self.fail_at.lock().unwrap();
        if fail.is_some_and(|f| path.contains(f)) {
            *fail = None;
            return Err(AppError::new(
                ErrorCode::Network,
                "GitHub could not be reached",
            ));
        }
        drop(fail);
        let body = match body {
            Some(Body::Json(v)) => v,
            _ => Value::Null,
        };
        let exists = self.bare().exists();
        let mut l = self.list.lock().unwrap();
        let course = format!("/repos/{REPO}");
        let list = "/repos/SOI-AD/course-catalogue";
        let copy = "/repos/ada/course-catalogue";

        if path.starts_with("/repos/SOI-AD/KGPractica/contents/config.json") {
            // An empty key: SOI-AD has not published one.
            return file((!self.org_key.is_empty()).then(|| {
                json!({"format": "kgpractica-analytics-v1", "recipient": self.org_key}).to_string()
            }));
        }
        if path == "/orgs/SOI-AD/repos" {
            if !self.may_create {
                return ok(403, Value::Null);
            }
            assert_eq!(body["private"], false);
            self.create_remote();
            return ok(201, json!({"id": 900}));
        }
        if let Some(rest) = path.strip_prefix(&course) {
            if !exists {
                return ok(404, Value::Null);
            }
            if rest.is_empty() {
                return ok(
                    200,
                    json!({"id": 900, "private": false, "fork": false, "default_branch": "main",
                        "permissions": {"push": self.may_push}}),
                );
            }
            if rest.starts_with("/contents/manifest.json") {
                return file(self.at("main", "manifest.json"));
            }
            if rest.starts_with("/tags") {
                let tags: Vec<Value> = self.tags().iter().map(|t| json!({"name": t})).collect();
                return ok(200, json!(tags));
            }
            if let Some(commit) = rest.strip_prefix("/git/commits/") {
                let tree = git_cmd(&self.bare(), &["rev-parse", &format!("{commit}^{{tree}}")]);
                return ok(200, json!({"tree": {"sha": tree}}));
            }
        }
        if path == copy || path.ends_with("/forks") {
            return ok(
                200,
                json!({"fork": true, "name": "course-catalogue", "owner": {"login": "ada"},
                    "default_branch": "main", "parent": {"full_name": "SOI-AD/course-catalogue"}}),
            );
        }
        if path.ends_with("/merge-upstream") {
            return ok(200, Value::Null);
        }
        if let Some(rest) = path.strip_prefix(list).or_else(|| path.strip_prefix(copy)) {
            if let Some(branch) = rest.strip_prefix("/git/ref/heads/") {
                return match l.branches.get(branch) {
                    Some((head, _)) => ok(200, json!({"object": {"sha": head}})),
                    None => ok(404, Value::Null),
                };
            }
            if rest == "/git/refs" {
                let name = body["ref"]
                    .as_str()
                    .unwrap()
                    .strip_prefix("refs/heads/")
                    .unwrap()
                    .to_owned();
                if l.branches.contains_key(&name) {
                    return ok(422, Value::Null);
                }
                let main = l.branches["main"].clone();
                l.branches.insert(name, main);
                return ok(201, Value::Null);
            }
            if let Some(rest) = rest.strip_prefix("/contents/") {
                let (file_path, at) = rest.split_once("?ref=").unwrap();
                let found = l
                    .branches
                    .iter()
                    .find(|(name, (head, _))| *name == at || head == at)
                    .and_then(|(_, (_, files))| files.get(file_path).cloned());
                return file(found);
            }
            if rest.starts_with("/git/commits/") {
                return ok(200, json!({"tree": {"sha": sha(7)}}));
            }
            if rest == "/git/trees" {
                l.tree = body["tree"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|f| {
                        (
                            f["path"].as_str().unwrap().to_owned(),
                            f["content"].as_str().unwrap().to_owned(),
                        )
                    })
                    .collect();
                return ok(201, json!({"sha": sha(8)}));
            }
            if rest == "/git/commits" {
                l.commits += 1;
                let n = l.commits;
                return ok(201, json!({"sha": sha(n)}));
            }
            if let Some(branch) = rest.strip_prefix("/git/refs/heads/") {
                assert_eq!(body["force"], false);
                assert!(
                    url.contains("/repos/ada/"),
                    "the approved list is never written"
                );
                let files = l.tree.clone();
                let b = l.branches.get_mut(branch).unwrap();
                b.0 = body["sha"].as_str().unwrap().to_owned();
                b.1.extend(files);
                return ok(200, Value::Null);
            }
            if rest.starts_with("/pulls?") {
                let head = rest.split("head=ada:").nth(1);
                let found: Vec<Value> = l
                    .pulls
                    .iter()
                    .filter(|p| head.is_none_or(|h| p["head"]["ref"] == h))
                    .filter(|p| rest.contains("state=all") || p["state"] == "open")
                    .cloned()
                    .collect();
                return ok(200, json!(found));
            }
            if rest == "/pulls" {
                let number = l.pulls.len() + 1;
                let branch = body["head"].as_str().unwrap().strip_prefix("ada:").unwrap();
                let pull = json!({"number": number, "state": "open", "merged": false,
                    "merged_at": null, "user": {"id": 42}, "head": {"ref": branch, "sha": sha(5)},
                    "body": body["body"].clone()});
                l.pulls.push(pull.clone());
                return ok(201, pull);
            }
            if let Some(n) = rest.strip_prefix("/pulls/") {
                if n.ends_with("/reviews?per_page=100") {
                    return ok(200, json!([]));
                }
                let n: usize = n.parse().unwrap();
                if method == Method::Patch {
                    l.pulls[n - 1]["state"] = body["state"].clone();
                }
                return ok(200, l.pulls[n - 1].clone());
            }
            if rest.ends_with("/check-runs") {
                return ok(200, json!({"check_runs": []}));
            }
        }
        panic!("unexpected request: {method:?} {url}");
    }
}

fn manifest(w: &World, rev: &str) -> Value {
    serde_json::from_str(&w.at(rev, "manifest.json").unwrap()).unwrap()
}

#[test]
fn a_new_course_is_published_and_waits_for_approval() {
    let w = World::new();
    let sent = w.send().unwrap();
    assert_eq!(sent.repository, REPO);
    assert_eq!(sent.version, "1.0.0");
    assert_eq!(w.tags(), ["v1.0.0"]);
    // The branch and the version are the same commit, by the teacher's private address.
    let head = git_cmd(&w.bare(), &["rev-parse", "main"]);
    assert_eq!(head, git_cmd(&w.bare(), &["rev-parse", "v1.0.0"]));
    assert_eq!(
        git_cmd(&w.bare(), &["log", "-1", "--format=%ae", "main"]),
        "42+ada@users.noreply.github.com"
    );
    // Private files stay on the teacher's computer.
    let files = git_cmd(&w.bare(), &["ls-tree", "-r", "--name-only", "main"]);
    assert!(!files.contains(".env") && !files.contains("authoring"));
    // Both the organization and the teacher can read student work.
    let m = manifest(&w, "main");
    assert_eq!(m["protect_submissions"], true);
    assert_eq!(m["trainer_recipients"][0], w.org_key);
    assert_eq!(m["trainer_recipients"].as_array().unwrap().len(), 2);
    // The approved list is unchanged until an owner merges; the request names this commit.
    assert!(w.list.lock().unwrap().branches["main"].1.is_empty());
    let entry = w.listed("sample-course-v1.0.0");
    assert_eq!(entry["versions"][0]["commit"], head);
    assert_eq!(
        entry["versions"][0]["tree"],
        git_cmd(&w.bare(), &["rev-parse", "main^{tree}"])
    );
    assert_eq!(entry["creator"], json!({"login": "ada", "id": 42}));
    // Owners see what the AI used.
    let body = w.list.lock().unwrap().pulls[0]["body"].clone();
    assert!(
        body.as_str().unwrap().contains("AI use: 1,200 tokens"),
        "{body}"
    );
    let state = approval(&rest(&w, "t"), sent.request).unwrap();
    assert_eq!(state, ApprovalState::Waiting);
    w.approve(sent.request);
    let state = approval(&rest(&w, "t"), sent.request).unwrap();
    assert_eq!(state, ApprovalState::Approved);
}

#[test]
fn without_the_organization_key_nothing_is_created() {
    let mut w = World::new();
    w.org_key.clear();
    let e = w.send().unwrap_err();
    assert!(e.message.contains("Ask an SOI-AD owner"), "{}", e.message);
    assert!(!w.bare().exists());
    // GitHub not answering is a different problem, and worth trying again.
    let w = World::new();
    *w.fail_at.lock().unwrap() = Some("config.json");
    let e = w.send().unwrap_err();
    assert!(!e.message.contains("has not published"), "{}", e.message);
    assert!(!w.bare().exists());
    w.send().unwrap();
}

#[test]
fn sending_again_without_changes_sends_nothing_twice() {
    let w = World::new();
    let first = w.send().unwrap();
    assert_eq!(w.send().unwrap(), first);
    w.approve(first.request);
    assert_eq!(w.send().unwrap(), first);
    assert_eq!(w.tags(), ["v1.0.0"]);
    assert_eq!(w.list.lock().unwrap().pulls.len(), 1);
}

#[test]
fn an_interruption_at_any_step_continues_later() {
    let steps = [
        "/orgs/SOI-AD/repos",
        "/git/commits/",
        "/merge-upstream",
        "/git/refs",
        "/git/trees",
        "/git/refs/heads/",
        "state=open",
    ];
    let check = |step: &'static str| {
        let w = World::new();
        *w.fail_at.lock().unwrap() = Some(step);
        w.send().unwrap_err();
        let sent = w.send().unwrap_or_else(|e| panic!("{step}: {e:?}"));
        assert_eq!(sent.version, "1.0.0", "{step}");
        assert_eq!(w.tags(), ["v1.0.0"], "{step}");
        assert_eq!(*w.created.lock().unwrap(), 1, "{step}");
        assert_eq!(w.list.lock().unwrap().pulls.len(), 1, "{step}");
        let entry = w.listed("sample-course-v1.0.0");
        assert_eq!(entry["versions"].as_array().unwrap().len(), 1, "{step}");
    };
    std::thread::scope(|s| {
        for step in steps {
            s.spawn(move || check(step));
        }
    });
}

#[test]
fn a_correction_becomes_a_new_version_and_replaces_the_request() {
    let w = World::new();
    let first = w.send().unwrap();
    let before = git_cmd(&w.bare(), &["rev-parse", "v1.0.0"]);
    let keys = manifest(&w, "main")["trainer_recipients"].clone();
    fs::write(w.root().join("CHANGELOG.md"), "Corrected.\n").unwrap();

    let second = w.send().unwrap();
    assert_eq!(second.version, "1.0.1");
    assert_ne!(second.request, first.request);
    assert_eq!(git_cmd(&w.bare(), &["rev-parse", "v1.0.0"]), before);
    assert_eq!(manifest(&w, "main")["content_version"], "1.0.1");
    // Who can read student work is kept, not reset.
    assert_eq!(manifest(&w, "main")["trainer_recipients"], keys);
    // The first request is closed, and only the new version is proposed.
    assert_eq!(w.list.lock().unwrap().pulls[0]["state"], "closed");
    let entry = w.listed("sample-course-v1.0.1");
    assert_eq!(entry["versions"].as_array().unwrap().len(), 1);

    // After approval, a teacher's own higher number is used, and approved versions stay listed.
    w.approve(second.request);
    let path = w.root().join("manifest.json");
    let text = fs::read_to_string(&path).unwrap();
    fs::write(&path, text.replace("\"1.0.0\"", "\"2.0.0\"")).unwrap();
    let third = w.send().unwrap();
    assert_eq!(third.version, "2.0.0");
    let entry = w.listed("sample-course-v2.0.0");
    let versions: Vec<&str> = entry["versions"]
        .as_array()
        .unwrap()
        .iter()
        .map(|v| v["version"].as_str().unwrap())
        .collect();
    assert_eq!(versions, ["1.0.1", "2.0.0"]);
}

#[test]
fn another_teachers_course_is_never_touched() {
    let mut w = World::new();
    w.send().unwrap();
    let head = git_cmd(&w.bare(), &["rev-parse", "main"]);
    w.may_push = false;
    fs::write(w.root().join("CHANGELOG.md"), "Mine now.\n").unwrap();
    let e = w.send().unwrap_err();
    assert!(e.message.contains("belongs to another teacher"));
    let check = |w: &World| DraftCheck {
        diagnostics: load_course(&w.root(), &app_version()).diagnostics,
        quality: load_course(&w.root(), &app_version())
            .model
            .as_ref()
            .map(quality::check),
    };
    assert!(plan(&rest(&w, "t"), &w.me, &w.root(), check(&w)).is_err());

    // An owner may push anywhere, so the plan says whose course it is.
    w.may_push = true;
    w.approve(1);
    w.me = Account {
        login: "owner".into(),
        id: 7,
    };
    let SubmitPlan::Ready {
        updates,
        published_by,
        ..
    } = plan(&rest(&w, "t"), &w.me, &w.root(), check(&w)).unwrap()
    else {
        panic!("the course is good");
    };
    assert_eq!(updates.as_deref(), Some("1.0.0"));
    assert_eq!(published_by.as_deref(), Some("ada"));
    assert_eq!(git_cmd(&w.bare(), &["rev-parse", "main"]), head);
}

#[test]
fn someone_outside_the_organization_is_told_what_to_do() {
    let mut w = World::new();
    w.may_create = false;
    assert!(
        w.send()
            .unwrap_err()
            .message
            .contains("Ask an SOI-AD owner")
    );
}

#[test]
fn problems_block_the_plan() {
    let w = World::new();
    fs::write(w.root().join("course.json"), "{").unwrap();
    let check = DraftCheck {
        diagnostics: load_course(&w.root(), &app_version()).diagnostics,
        quality: None,
    };
    assert!(matches!(
        plan(&rest(&w, "t"), &w.me, &w.root(), check).unwrap(),
        SubmitPlan::Blocked { .. }
    ));
    assert!(w.send().is_err());
    assert!(!w.bare().exists());
}

#[test]
fn repository_names() {
    assert_eq!(
        repo_name("flask-from-zero").unwrap(),
        "flask-from-zero-course"
    );
    assert_eq!(repo_name("oop-course").unwrap(), "oop-course");
    for bad in ["", "-x", "../x", "a/b", "A", "a.b"] {
        assert!(repo_name(bad).is_err(), "{bad}");
    }
}
