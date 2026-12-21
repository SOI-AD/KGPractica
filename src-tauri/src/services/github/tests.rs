use std::collections::VecDeque;

use super::*;

/// One recorded request: method, URL, token, body.
type Asked = (Method, String, Option<String>, Option<Body>);

/// Answers requests from a script, and records what was asked.
#[derive(Default)]
struct Script {
    answers: Mutex<VecDeque<(u16, Value)>>,
    asked: Mutex<Vec<Asked>>,
}

impl Script {
    fn with(answers: Vec<(u16, Value)>) -> Self {
        Self {
            answers: Mutex::new(answers.into()),
            asked: Mutex::default(),
        }
    }
    fn asked(&self) -> Vec<Asked> {
        self.asked.lock().unwrap().clone()
    }
}

impl GitHubHttp for Script {
    fn request(
        &self,
        method: Method,
        url: &str,
        token: Option<&str>,
        body: Option<Body>,
    ) -> AppResult<ApiResponse> {
        assert!(host_allowed(url), "only GitHub hosts: {url}");
        self.asked
            .lock()
            .unwrap()
            .push((method, url.to_owned(), token.map(str::to_owned), body));
        let (status, body) = self
            .answers
            .lock()
            .unwrap()
            .pop_front()
            .expect("an answer is scripted");
        Ok(ApiResponse { status, body })
    }
}

fn config() -> GitHubConfig {
    GitHubConfig::parse("Iv1.0123456789abcdef").unwrap()
}

#[test]
fn client_ids_and_hosts() {
    assert!(GitHubConfig::parse("short").is_none());
    assert!(GitHubConfig::parse("has space in it").is_none());
    assert!(host_allowed("https://api.github.com/user"));
    assert!(host_allowed("https://github.com/login/device/code"));
    for url in [
        "http://api.github.com/user",
        "https://api.github.com.evil.example/",
        "https://gist.github.com/x",
    ] {
        assert!(!host_allowed(url), "{url}");
    }
    assert_eq!(
        form_encode(&[("scope", "public_repo".into()), ("x", "a b&c".into())]),
        "scope=public_repo&x=a%20b%26c"
    );
}

#[test]
fn device_flow_sign_in() {
    let http = Script::with(vec![(
        200,
        json!({"device_code": "dev-123", "user_code": "ABCD-1234", "verification_uri": "https://github.com/login/device",
               "expires_in": 900, "interval": 5}),
    )]);
    let (start, pending) = start_sign_in(&http, &config()).unwrap();
    assert_eq!(start.user_code, "ABCD-1234");
    assert_eq!(start.verification_uri, "https://github.com/login/device");
    assert_eq!(pending.device_code, "dev-123");
    let asked = http.asked();
    assert_eq!(asked[0].1, "https://github.com/login/device/code");
    assert_eq!(
        asked[0].3,
        Some(Body::Form(vec![
            ("client_id", "Iv1.0123456789abcdef".into()),
            ("scope", "public_repo".into())
        ]))
    );

    let http = Script::with(vec![
        (200, json!({"error": "authorization_pending"})),
        (200, json!({"error": "slow_down", "interval": 10})),
        (
            200,
            json!({"access_token": "gho_secret", "token_type": "bearer", "scope": "public_repo"}),
        ),
    ]);
    assert_eq!(
        poll_sign_in(&http, &config(), &pending).unwrap(),
        Poll::Pending
    );
    assert_eq!(
        poll_sign_in(&http, &config(), &pending).unwrap(),
        Poll::SlowDown(10)
    );
    assert_eq!(
        poll_sign_in(&http, &config(), &pending).unwrap(),
        Poll::Token(SavedSignIn {
            access: "gho_secret".into(),
            refresh: None,
            expires_at: None,
        })
    );

    let http = Script::with(vec![
        (200, json!({"error": "access_denied"})),
        (200, json!({"error": "expired_token"})),
    ]);
    assert_eq!(
        poll_sign_in(&http, &config(), &pending).unwrap(),
        Poll::Denied
    );
    assert_eq!(
        poll_sign_in(&http, &config(), &pending).unwrap(),
        Poll::Expired
    );
    let late = PendingSignIn {
        expires_at: Instant::now() - Duration::from_secs(1),
        ..pending
    };
    assert_eq!(
        poll_sign_in(&Script::default(), &config(), &late).unwrap(),
        Poll::Expired
    );
}

#[test]
fn the_verification_page_must_be_github() {
    let http = Script::with(vec![(
        200,
        json!({"device_code": "d", "user_code": "ABCD", "verification_uri": "https://evil.example/login"}),
    )]);
    assert!(start_sign_in(&http, &config()).is_err());
}

#[test]
fn reads_the_account_and_reports_revoked_tokens() {
    let http = Script::with(vec![(200, json!({"login": "ada", "id": 42}))]);
    assert_eq!(
        current_user(&http, "gho_x").unwrap(),
        Account {
            login: "ada".into(),
            id: 42
        }
    );
    assert_eq!(http.asked()[0].2.as_deref(), Some("gho_x"));
    let http = Script::with(vec![(401, json!({"message": "Bad credentials"}))]);
    assert_eq!(
        current_user(&http, "gho_x").unwrap_err().code,
        ErrorCode::NotConnected
    );
    let http = Script::with(vec![(200, json!({"login": "<script>", "id": 1}))]);
    assert!(current_user(&http, "gho_x").is_err());
}

fn repo(owner: &str, name: &str, fork_of: Option<&str>) -> Value {
    json!({"owner": {"login": owner}, "name": name, "default_branch": "main",
           "fork": fork_of.is_some(), "parent": fork_of.map(|p| json!({"full_name": p}))})
}

const UP: (&str, &str) = ("kgkite", "python-basics");
const WANTED: &str = "711726ucs123_pyf01";

#[test]
fn reuses_an_existing_fork_with_the_wanted_name() {
    let http = Script::with(vec![(
        200,
        repo("ada", WANTED, Some("kgkite/python-basics")),
    )]);
    let fork = ensure_fork(&http, "t", "ada", UP, WANTED, &mut |_| ()).unwrap();
    assert_eq!(fork.html_url, "https://github.com/ada/711726ucs123_pyf01");
    assert_eq!(
        http.asked()[0].1,
        "https://api.github.com/repos/ada/711726ucs123_pyf01"
    );
    assert_eq!(http.asked().len(), 1, "no new fork");
}

#[test]
fn refuses_a_same_named_repository_that_is_not_the_fork() {
    let http = Script::with(vec![(200, repo("ada", WANTED, None))]);
    let err = ensure_fork(&http, "t", "ada", UP, WANTED, &mut |_| ()).unwrap_err();
    assert!(err.message.contains("not a copy of this course"));
    let http = Script::with(vec![(
        200,
        repo("ada", WANTED, Some("someone/python-basics")),
    )]);
    assert!(ensure_fork(&http, "t", "ada", UP, WANTED, &mut |_| ()).is_err());
    let http = Script::with(vec![]);
    assert!(ensure_fork(&http, "t", "ada", UP, "../x", &mut |_| ()).is_err());
}

#[test]
fn creates_a_fork_with_the_wanted_name_and_waits_for_it() {
    let http = Script::with(vec![
        (404, json!({"message": "Not Found"})),
        (202, repo("ada", WANTED, Some("kgkite/python-basics"))),
        (404, json!({})),
        (200, repo("ada", WANTED, Some("kgkite/python-basics"))),
    ]);
    let mut waits = 0;
    let fork = ensure_fork(&http, "t", "ada", UP, WANTED, &mut |_| waits += 1).unwrap();
    assert_eq!(
        (
            fork.owner.as_str(),
            fork.repo.as_str(),
            fork.default_branch.as_str()
        ),
        ("ada", WANTED, "main")
    );
    assert_eq!(waits, 1);
    let asked = http.asked();
    assert_eq!(asked[1].0, Method::Post);
    assert_eq!(
        asked[1].1,
        "https://api.github.com/repos/kgkite/python-basics/forks"
    );
    assert_eq!(
        asked[1].3,
        Some(Body::Json(
            json!({"name": WANTED, "default_branch_only": true})
        ))
    );
    assert_eq!(asked.len(), 4, "no rename needed");
}

#[test]
fn renames_a_fork_made_earlier_under_the_course_name() {
    let old = repo("ada", "python-basics", Some("kgkite/python-basics"));
    let http = Script::with(vec![
        (404, json!({"message": "Not Found"})),
        // GitHub answers the fork request with the fork the account already has.
        (202, old.clone()),
        (200, old),
        (200, repo("ada", WANTED, Some("kgkite/python-basics"))),
    ]);
    let fork = ensure_fork(&http, "t", "ada", UP, WANTED, &mut |_| ()).unwrap();
    assert_eq!(fork.repo, WANTED);
    assert_eq!(fork.html_url, "https://github.com/ada/711726ucs123_pyf01");
    let asked = http.asked();
    assert_eq!(asked[3].0, Method::Patch);
    assert_eq!(asked[3].1, "https://api.github.com/repos/ada/python-basics");
    assert_eq!(asked[3].3, Some(Body::Json(json!({"name": WANTED}))));
}

#[test]
fn keeps_the_old_name_when_github_refuses_the_rename() {
    let old = repo("ada", "python-basics", Some("kgkite/python-basics"));
    let http = Script::with(vec![
        (404, json!({})),
        (202, old.clone()),
        (200, old),
        (
            422,
            json!({"message": "name already exists on this account"}),
        ),
    ]);
    let fork = ensure_fork(&http, "t", "ada", UP, WANTED, &mut |_| ()).unwrap();
    assert_eq!(
        fork.repo, "python-basics",
        "still usable; nothing is deleted"
    );
}

#[test]
fn memory_tokens_last_for_the_session() {
    let t = MemoryTokens::default();
    assert!(!t.persistent());
    assert_eq!(t.get(), None);
    t.set("gho_x").unwrap();
    assert_eq!(t.get().as_deref(), Some("gho_x"));
    t.delete().unwrap();
    assert_eq!(t.get(), None);
}

const NOW: u64 = 1_800_000_000;

fn expiring(expires_at: u64) -> MemoryTokens {
    let t = MemoryTokens::default();
    let saved = SavedSignIn {
        access: "gho_old".into(),
        refresh: Some("ghr_old".into()),
        expires_at: Some(expires_at),
    };
    t.set(&saved.encode().unwrap()).unwrap();
    t
}

/// Runs `fresh_token` against one scripted answer, or no network when `None`.
fn renew(t: &MemoryTokens, answer: Option<Value>) -> AppResult<Option<String>> {
    fresh_token(
        t,
        Some(&config()),
        &|| match &answer {
            Some(body) => Ok(Box::new(Script::with(vec![(200, body.clone())]))),
            None => Err(AppError::new(ErrorCode::Network, "offline")),
        },
        NOW,
    )
}

#[test]
fn an_expiring_sign_in_keeps_its_refresh_token() {
    let body = json!({"access_token": "gho_a", "refresh_token": "ghr_a", "expires_in": 28800});
    let saved = SavedSignIn::from_answer(&body, NOW).unwrap();
    assert_eq!(saved.expires_at, Some(NOW + 28800));
    assert_eq!(SavedSignIn::decode(&saved.encode().unwrap()), saved);
    let shown = format!("{saved:?}");
    assert!(
        !shown.contains("gho_a") && !shown.contains("ghr_a"),
        "{shown}"
    );
}

#[test]
fn an_expired_sign_in_is_renewed_and_both_tokens_are_replaced() {
    let t = expiring(NOW - 1);
    let answer =
        json!({"access_token": "gho_new", "refresh_token": "ghr_new", "expires_in": 28800});
    assert_eq!(renew(&t, Some(answer)).unwrap().as_deref(), Some("gho_new"));
    let saved = SavedSignIn::decode(&t.get().unwrap());
    assert_eq!(saved.refresh.as_deref(), Some("ghr_new"));
    // The next request uses the saved pair without asking GitHub again.
    assert_eq!(renew(&t, None).unwrap().as_deref(), Some("gho_new"));
}

#[test]
fn the_renewal_request_needs_no_secret() {
    let http = std::sync::Arc::new(Script::with(vec![(
        200,
        json!({"access_token": "gho_new", "refresh_token": "ghr_new", "expires_in": 28800}),
    )]));
    struct Shared(std::sync::Arc<Script>);
    impl GitHubHttp for Shared {
        fn request(
            &self,
            m: Method,
            u: &str,
            t: Option<&str>,
            b: Option<Body>,
        ) -> AppResult<ApiResponse> {
            self.0.request(m, u, t, b)
        }
    }
    let make = || Ok(Box::new(Shared(http.clone())) as Box<dyn GitHubHttp>);
    fresh_token(&expiring(NOW), Some(&config()), &make, NOW).unwrap();
    let asked = http.asked();
    assert_eq!(asked[0].1, "https://github.com/login/oauth/access_token");
    assert_eq!(
        asked[0].3,
        Some(Body::Form(vec![
            ("client_id", "Iv1.0123456789abcdef".into()),
            ("grant_type", "refresh_token".into()),
            ("refresh_token", "ghr_old".into()),
        ]))
    );
}

#[test]
fn being_offline_never_forgets_the_sign_in() {
    let t = expiring(NOW - 1);
    assert_eq!(renew(&t, None).unwrap_err().code, ErrorCode::Network);
    assert!(t.get().is_some());
    // Close to the end but still valid: keep working with the current token.
    let t = expiring(NOW + 60);
    assert_eq!(renew(&t, None).unwrap().as_deref(), Some("gho_old"));
}

#[test]
fn a_refused_renewal_asks_to_connect_again() {
    let t = expiring(NOW - 1);
    let refused = json!({"error": "bad_refresh_token"});
    assert_eq!(
        renew(&t, Some(refused)).unwrap_err().code,
        ErrorCode::NotConnected
    );
    assert_eq!(t.get(), None);
}

#[test]
fn sign_ins_saved_by_older_versions_still_work() {
    let t = MemoryTokens::default();
    t.set("gho_bare").unwrap();
    assert_eq!(renew(&t, None).unwrap().as_deref(), Some("gho_bare"));
}
