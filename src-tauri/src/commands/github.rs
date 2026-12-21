//! GitHub commands (ARCHITECTURE §9). The token never leaves Rust.

use serde::Serialize;
use tauri::State;
use tauri::ipc::Channel;
use ts_rs::TS;

use kgpractica_store::forks::ForkRecord;

use crate::error::{AppError, AppResult, ErrorCode};
use crate::services::fork::{self, LinkProgress, LinkRequest};
use crate::services::github::{
    self, Account, DeviceStart, GitHubConfig, HttpGitHub, Poll, not_configured, not_connected,
};
use crate::services::profile;
use crate::state::AppState;

const LOGIN_KEY: &str = "github_login";
const ID_KEY: &str = "github_id";
/// Set once a trainer allowed organization access, so later sign-ins keep it.
const ORGS_KEY: &str = "github_organizations";

#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
pub struct GitHubStatus {
    /// Whether this build can sign in to GitHub.
    pub configured: bool,
    /// False when the sign-in only lasts for this session (no credential store).
    pub persistent: bool,
    pub account: Option<Account>,
}

#[derive(Debug, Clone, Serialize, TS)]
#[serde(tag = "status", rename_all = "snake_case")]
#[ts(export)]
pub enum SignInPoll {
    Pending { interval: u32 },
    Connected { account: Account },
    Expired,
    Denied,
}

async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> AppResult<T> + Send + 'static,
) -> AppResult<T> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|_| AppError::new(ErrorCode::Internal, "the operation was interrupted"))?
}

/// The signed-in account, when a token is stored. Offline.
pub fn current_account(state: &AppState) -> AppResult<Option<Account>> {
    if state.github.tokens.read_saved()?.is_none() {
        return Ok(None);
    }
    let store = state.store()?;
    let login = store.setting(LOGIN_KEY)?.filter(|l| !l.is_empty());
    let id = store.setting(ID_KEY)?.and_then(|i| i.parse().ok());
    Ok(login.zip(id).map(|(login, id)| Account { login, id }))
}

/// Offline: whether GitHub is set up and who is signed in.
#[tauri::command]
pub fn github_status(state: State<'_, AppState>) -> AppResult<GitHubStatus> {
    let account = current_account(state.inner())?;
    Ok(GitHubStatus {
        configured: account.is_some() || GitHubConfig::from_build().is_some(),
        persistent: state.github.tokens.persistent(),
        account,
    })
}

/// Starts the device flow; the learner approves the code on github.com.
#[tauri::command]
pub async fn github_sign_in_start(
    state: State<'_, AppState>,
    organizations: Option<bool>,
) -> AppResult<DeviceStart> {
    let state = state.inner().clone();
    blocking(move || {
        let config = GitHubConfig::from_build().ok_or_else(not_configured)?;
        let organizations = organizations.unwrap_or(false)
            || state.store()?.setting(ORGS_KEY)?.as_deref() == Some("1");
        let (start, pending) =
            github::start_with_membership(&HttpGitHub::new()?, &config, organizations)?;
        if let Ok(mut slot) = state.github.pending.lock() {
            *slot = Some(pending);
        }
        Ok(start)
    })
    .await
}

/// Checks once whether the learner approved the sign-in.
#[tauri::command]
pub async fn github_sign_in_poll(state: State<'_, AppState>) -> AppResult<SignInPoll> {
    let state = state.inner().clone();
    blocking(move || {
        let config = GitHubConfig::from_build().ok_or_else(not_configured)?;
        let pending = state
            .github
            .pending
            .lock()
            .ok()
            .and_then(|p| p.clone())
            .ok_or_else(|| {
                AppError::new(ErrorCode::InvalidArgument, "no sign-in is in progress")
            })?;
        let http = HttpGitHub::new()?;
        let clear = || {
            if let Ok(mut slot) = state.github.pending.lock() {
                *slot = None;
            }
        };
        Ok(match github::poll_sign_in(&http, &config, &pending)? {
            Poll::Pending => SignInPoll::Pending {
                interval: pending.interval,
            },
            Poll::SlowDown(interval) => {
                if let Ok(mut slot) = state.github.pending.lock()
                    && let Some(p) = slot.as_mut()
                {
                    p.interval = interval;
                }
                SignInPoll::Pending { interval }
            }
            Poll::Expired => {
                clear();
                SignInPoll::Expired
            }
            Poll::Denied => {
                clear();
                SignInPoll::Denied
            }
            Poll::Token(sign_in) => {
                clear();
                let account = github::current_user(&http, &sign_in.access)?;
                state.github.save(&sign_in)?;
                let store = state.store()?;
                store.set_setting(LOGIN_KEY, &account.login)?;
                store.set_setting(ID_KEY, &account.id.to_string())?;
                if pending.organizations {
                    store.set_setting(ORGS_KEY, "1")?;
                }
                SignInPoll::Connected { account }
            }
        })
    })
    .await
}

/// Forgets the token on this computer. Revoking the app's access is done on github.com.
#[tauri::command]
pub fn github_disconnect(state: State<'_, AppState>) -> AppResult<()> {
    state.github.tokens.delete()?;
    let store = state.store()?;
    store.set_setting(LOGIN_KEY, "")?;
    store.set_setting(ID_KEY, "")?;
    store.set_setting(ORGS_KEY, "")?;
    Ok(())
}

/// The course's linked fork, offline.
#[tauri::command]
pub fn get_fork(state: State<'_, AppState>, content_id: String) -> AppResult<Option<ForkRecord>> {
    Ok(state.store()?.fork(&content_id)?)
}

/// `<register number>_<project code>` (ADR-0021). Needs the details from setup.
fn fork_name(state: &AppState, content_id: &str) -> AppResult<String> {
    let profile = state.store()?.student_profile()?.ok_or_else(|| {
        AppError::new(
            ErrorCode::InvalidArgument,
            "Enter your name and register number first.",
        )
    })?;
    // The code comes from the installed content; a course without one uses its id.
    let code = state
        .models
        .get(state.store_mutex()?, &state.paths, content_id)
        .ok()
        .and_then(|m| m.manifest.project_code.clone())
        .unwrap_or_else(|| content_id.to_owned());
    Ok(profile::fork_repo_name(&profile.register_number, &code))
}

/// Finds or creates the learner's fork and clones it (network).
#[tauri::command]
pub async fn link_fork(
    state: State<'_, AppState>,
    content_id: String,
    on_progress: Channel<LinkProgress>,
) -> AppResult<ForkRecord> {
    let state = state.inner().clone();
    blocking(move || {
        let token = state.github.token()?.ok_or_else(not_connected)?;
        let account = current_account(&state)?.ok_or_else(not_connected)?;
        let repo_name = fork_name(&state, &content_id)?;
        let result = fork::link_fork(
            &HttpGitHub::new()?,
            &*state.store()?,
            &state.git,
            (&state.paths.courses_dir, &state.paths.staging_dir),
            LinkRequest {
                content_id: &content_id,
                token: &token,
                account: &account,
                repo_name: &repo_name,
                clone_from: None,
            },
            &mut |p| {
                let _ = on_progress.send(p);
            },
        );
        // A revoked token is forgotten so the learner is asked to connect again.
        if let Err(e) = &result
            && e.code == ErrorCode::NotConnected
        {
            let _ = state.github.tokens.delete();
        }
        result
    })
    .await
}
