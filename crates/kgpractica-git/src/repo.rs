//! Operations on the learner's fork clone (ADR-0009, ADR-0011). Every revision and path is built
//! by the app, never taken from content; only `origin` and the fork's branch are used, and pushes
//! are never forced.

use std::ffi::OsString;
use std::path::Path;

use crate::RefName;
use crate::runner::{CLONE_TIMEOUT, Git, GitError, NETWORK_TIMEOUT, QUICK_TIMEOUT, Subcommand};

/// Local test remotes are allowed only in test builds (a release build refuses the feature).
const fn allow_local() -> bool {
    cfg!(feature = "test-remotes")
}

/// Credentials for one fetch or push. The token goes into an HTTP header set through the
/// environment for that process only: never into arguments, URLs, `.git/config`, or logs.
pub struct PushAuth {
    token: String,
}

impl PushAuth {
    pub fn new(token: &str) -> Self {
        Self {
            token: token.to_owned(),
        }
    }

    fn config(&self) -> (&'static str, OsString) {
        let basic = base64(format!("x-access-token:{}", self.token).as_bytes());
        (
            "http.https://github.com/.extraheader",
            format!("AUTHORIZATION: basic {basic}").into(),
        )
    }
}

impl std::fmt::Debug for PushAuth {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("PushAuth(<redacted>)")
    }
}

/// Commit author and committer: the GitHub login with its private noreply address (ADR-0011).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Identity {
    pub name: String,
    pub email: String,
}

impl Identity {
    pub fn github(login: &str, id: u64) -> Self {
        Self {
            name: login.to_owned(),
            email: format!("{id}+{login}@users.noreply.github.com"),
        }
    }
}

fn base64(bytes: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let n = (u32::from(chunk[0]) << 16)
            | (u32::from(*chunk.get(1).unwrap_or(&0)) << 8)
            | u32::from(*chunk.get(2).unwrap_or(&0));
        for i in 0..4 {
            if i <= chunk.len() {
                out.push(TABLE[((n >> (18 - 6 * i)) & 63) as usize] as char);
            } else {
                out.push('=');
            }
        }
    }
    out
}

fn is_sha(text: &str) -> bool {
    (text.len() == 40 || text.len() == 64) && text.bytes().all(|b| b.is_ascii_hexdigit())
}

/// A revision the app built: a commit id or the fork's remote-tracking branch.
fn check_rev(rev: &str) -> Result<(), GitError> {
    let tracking = rev
        .strip_prefix("refs/remotes/origin/")
        .is_some_and(|b| RefName::parse(b).is_ok());
    if is_sha(rev) || tracking || rev == "HEAD" {
        Ok(())
    } else {
        Err(GitError::Failed {
            operation: "rev-parse",
            message: "unexpected revision".into(),
        })
    }
}

/// The fork's remote-tracking ref for `branch`.
pub fn tracking(branch: &RefName) -> String {
    format!("refs/remotes/origin/{}", branch.as_str())
}

impl Git {
    /// Fetches the fork's branch, updating the remote-tracking ref even if history was rewritten.
    pub fn fetch(
        &self,
        repo: &Path,
        branch: &RefName,
        auth: Option<&PushAuth>,
    ) -> Result<(), GitError> {
        let extra = auth.map(|a| vec![a.config()]).unwrap_or_default();
        let mut cmd = self.command_with(Subcommand::Fetch, Some(repo), allow_local(), extra);
        cmd.args(["--no-tags", "--no-recurse-submodules", "--quiet", "origin"])
            .arg(format!(
                "+refs/heads/{0}:refs/remotes/origin/{0}",
                branch.as_str()
            ));
        self.run(Subcommand::Fetch, cmd, NETWORK_TIMEOUT)
            .map(|_| ())
    }

    /// The object id of `rev`, or of `rev:path` when `path` is given; `None` if it doesn't exist.
    pub fn resolve(
        &self,
        repo: &Path,
        rev: &str,
        path: Option<&str>,
    ) -> Result<Option<String>, GitError> {
        check_rev(rev)?;
        let spec = match path {
            Some("submissions") => format!("{rev}:submissions"),
            Some(_) => {
                return Err(GitError::Failed {
                    operation: "rev-parse",
                    message: "unexpected path".into(),
                });
            }
            None => format!("{rev}^{{commit}}"),
        };
        let mut cmd = self.command(Subcommand::RevParse, Some(repo), false);
        cmd.args(["--verify", "--quiet"]).arg(spec);
        let (code, out) = self.run_code(Subcommand::RevParse, cmd, QUICK_TIMEOUT)?;
        let sha = out.stdout.trim();
        Ok((code == 0 && is_sha(sha)).then(|| sha.to_owned()))
    }

    /// Whether `ancestor` is in the history of `descendant`.
    pub fn is_ancestor(
        &self,
        repo: &Path,
        ancestor: &str,
        descendant: &str,
    ) -> Result<bool, GitError> {
        check_rev(ancestor)?;
        check_rev(descendant)?;
        let mut cmd = self.command(Subcommand::MergeBase, Some(repo), false);
        cmd.args(["--is-ancestor", ancestor, descendant]);
        match self.run_code(Subcommand::MergeBase, cmd, QUICK_TIMEOUT)? {
            (0, _) => Ok(true),
            (1, _) => Ok(false),
            (_, out) => Err(GitError::Failed {
                operation: "merge-base",
                message: out.stderr.trim().chars().take(200).collect(),
            }),
        }
    }

    /// Commits after `from` up to `to` that touched `submissions/`, newest first.
    pub fn commits_touching_submissions(
        &self,
        repo: &Path,
        from: &str,
        to: &str,
    ) -> Result<Vec<String>, GitError> {
        check_rev(from)?;
        check_rev(to)?;
        let mut cmd = self.command(Subcommand::Log, Some(repo), false);
        cmd.args(["--format=%H", "--max-count=50"])
            .arg(format!("{from}..{to}"))
            .args(["--", "submissions"]);
        let out = self.run(Subcommand::Log, cmd, QUICK_TIMEOUT)?;
        Ok(out
            .stdout
            .lines()
            .filter(|l| is_sha(l.trim()))
            .map(|l| l.trim().to_owned())
            .collect())
    }

    /// `submissions/snapshot.json` at `rev`, if present (capped like all output).
    pub fn show_snapshot(&self, repo: &Path, rev: &str) -> Result<Option<String>, GitError> {
        check_rev(rev)?;
        let mut cmd = self.command(Subcommand::Show, Some(repo), false);
        cmd.arg(format!("{rev}:submissions/snapshot.json"));
        let (code, out) = self.run_code(Subcommand::Show, cmd, QUICK_TIMEOUT)?;
        Ok((code == 0).then_some(out.stdout))
    }

    /// Moves the work tree to `rev` (detached), so the next commit builds on the fork as it is.
    pub fn checkout_detached(&self, repo: &Path, rev: &str) -> Result<(), GitError> {
        check_rev(rev)?;
        let mut cmd = self.command(Subcommand::Checkout, Some(repo), false);
        cmd.args(["--detach", "--force", "--quiet", rev]);
        self.run(Subcommand::Checkout, cmd, QUICK_TIMEOUT)
            .map(|_| ())
    }

    /// Stages `submissions/` only (additions, changes and removals).
    pub fn add_submissions(&self, repo: &Path) -> Result<(), GitError> {
        let mut cmd = self.command(Subcommand::Add, Some(repo), false);
        cmd.args(["--all", "--", "submissions"]);
        self.run(Subcommand::Add, cmd, QUICK_TIMEOUT).map(|_| ())
    }

    /// Stages every file of a course being published (ADR-0044), whatever an ignore file says, so
    /// the published course is the one that was checked.
    pub fn add_all(&self, repo: &Path) -> Result<(), GitError> {
        let mut cmd = self.command(Subcommand::Add, Some(repo), false);
        cmd.args(["--all", "--force", "--", "."]);
        self.run(Subcommand::Add, cmd, QUICK_TIMEOUT).map(|_| ())
    }

    /// Commits what is staged, with the learner's noreply identity; returns the new commit id.
    pub fn commit(
        &self,
        repo: &Path,
        message: &str,
        identity: &Identity,
    ) -> Result<String, GitError> {
        let extra = vec![
            ("user.name", identity.name.clone().into()),
            ("user.email", identity.email.clone().into()),
        ];
        let mut cmd = self.command_with(Subcommand::Commit, Some(repo), false, extra);
        cmd.args(["--quiet", "--no-verify", "--message", message]);
        self.run(Subcommand::Commit, cmd, QUICK_TIMEOUT)?;
        self.resolve(repo, "HEAD", None)?.ok_or(GitError::Failed {
            operation: "commit",
            message: "the new commit could not be read".into(),
        })
    }

    /// Pushes `HEAD` to the fork's branch. Never forced: a moved remote is `Rejected`.
    pub fn push(
        &self,
        repo: &Path,
        branch: &RefName,
        auth: Option<&PushAuth>,
    ) -> Result<(), GitError> {
        let extra = auth.map(|a| vec![a.config()]).unwrap_or_default();
        let mut cmd = self.command_with(Subcommand::Push, Some(repo), allow_local(), extra);
        cmd.args(["--quiet", "--no-verify", "origin"])
            .arg(format!("HEAD:refs/heads/{}", branch.as_str()));
        self.run(Subcommand::Push, cmd, NETWORK_TIMEOUT).map(|_| ())
    }

    /// Pushes `HEAD` as `branch` and as the new tag `tag`, both or neither (ADR-0044). Never
    /// forced: an existing tag or a moved branch is `Rejected`.
    pub fn push_release(
        &self,
        repo: &Path,
        branch: &RefName,
        tag: &RefName,
        auth: Option<&PushAuth>,
    ) -> Result<(), GitError> {
        let extra = auth.map(|a| vec![a.config()]).unwrap_or_default();
        let mut cmd = self.command_with(Subcommand::Push, Some(repo), allow_local(), extra);
        cmd.args(["--quiet", "--no-verify", "--atomic", "origin"])
            .arg(format!("HEAD:refs/heads/{}", branch.as_str()))
            .arg(format!("HEAD:refs/tags/{}", tag.as_str()));
        self.run(Subcommand::Push, cmd, CLONE_TIMEOUT).map(|_| ())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base64_matches_the_standard() {
        assert_eq!(base64(b""), "");
        assert_eq!(base64(b"f"), "Zg==");
        assert_eq!(base64(b"fo"), "Zm8=");
        assert_eq!(base64(b"foo"), "Zm9v");
        assert_eq!(
            base64(b"x-access-token:gho_abc"),
            "eC1hY2Nlc3MtdG9rZW46Z2hvX2FiYw=="
        );
    }

    #[test]
    fn the_token_never_shows_in_debug_output() {
        let auth = PushAuth::new("gho_secret");
        assert_eq!(format!("{auth:?}"), "PushAuth(<redacted>)");
        assert!(
            auth.config()
                .1
                .to_string_lossy()
                .starts_with("AUTHORIZATION: basic ")
        );
    }

    #[test]
    fn only_app_built_revisions() {
        assert!(check_rev("HEAD").is_ok());
        assert!(check_rev(&"a".repeat(40)).is_ok());
        assert!(check_rev("refs/remotes/origin/main").is_ok());
        for bad in [
            "main",
            "--upload-pack=x",
            "refs/remotes/origin/../x",
            "HEAD~1",
            "",
        ] {
            assert!(check_rev(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn noreply_identity() {
        assert_eq!(
            Identity::github("ada", 42).email,
            "42+ada@users.noreply.github.com"
        );
    }
}
