//! Application updates (ARCHITECTURE §10, Phase 10): signed installers from GitHub Releases
//! through tauri-plugin-updater. The public key and the `latest.json` address are build
//! settings (`KGPRACTICA_UPDATER_PUBLIC_KEY`, `KGPRACTICA_UPDATER_ENDPOINT`); without them
//! updates are off. Checking is manual unless the learner turns on the automatic check, and
//! installing is always the learner's action. Course content and progress are separate and
//! are never changed by an app update.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use kgpractica_store::Store;

use crate::error::AppResult;
use crate::services::runtime_packs::download_url_allowed;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UpdaterConfig {
    pub endpoint: String,
    pub public_key: String,
}

impl UpdaterConfig {
    pub fn from_build() -> Option<Self> {
        Self::parse(
            option_env!("KGPRACTICA_UPDATER_ENDPOINT")?,
            option_env!("KGPRACTICA_UPDATER_PUBLIC_KEY")?,
        )
    }

    /// The endpoint must be an allowlisted `https` GitHub address; the key is the minisign
    /// public key printed by `tauri signer generate` (base64 text).
    pub fn parse(endpoint: &str, public_key: &str) -> Option<Self> {
        let key = public_key.trim();
        let key_ok = !key.is_empty()
            && key.len() <= 1024
            && key
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'+' | b'/' | b'='));
        (download_url_allowed(endpoint) && key_ok).then(|| Self {
            endpoint: endpoint.to_owned(),
            public_key: key.to_owned(),
        })
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct UpdaterStatus {
    /// Updates are set up in this build.
    pub configured: bool,
    /// Check once at every start, and ask to install a newer version (ADR-0050). On unless the
    /// learner turns it off in Settings.
    pub auto_check: bool,
    pub last_checked: Option<String>,
    /// The newest version found at the last check, if newer than this one.
    pub available: Option<String>,
}

const KEY: &str = "app_updates";

#[derive(Debug, Default, Serialize, Deserialize)]
struct Saved {
    /// The learner's choice about the startup check; `None` (never chosen) means on. A new key,
    /// so the `auto_check: false` that earlier versions saved by default doesn't keep it off.
    #[serde(default)]
    check_at_start: Option<bool>,
    last_checked: Option<String>,
    available: Option<String>,
}

fn saved(store: &Store) -> AppResult<Saved> {
    Ok(store
        .setting(KEY)?
        .and_then(|v| serde_json::from_str(&v).ok())
        .unwrap_or_default())
}

fn save(store: &Store, s: &Saved) -> AppResult<()> {
    store.set_setting(KEY, &serde_json::to_string(s).unwrap_or_default())?;
    Ok(())
}

pub fn status(store: &Store, configured: bool) -> AppResult<UpdaterStatus> {
    let s = saved(store)?;
    Ok(UpdaterStatus {
        configured,
        auto_check: s.check_at_start.unwrap_or(true),
        last_checked: s.last_checked,
        // A version installed since is no longer "available".
        available: s
            .available
            .filter(|v| is_newer(v, env!("CARGO_PKG_VERSION"))),
    })
}

pub fn set_auto_check(store: &Store, on: bool, configured: bool) -> AppResult<UpdaterStatus> {
    let mut s = saved(store)?;
    s.check_at_start = Some(on);
    save(store, &s)?;
    status(store, configured)
}

pub fn record_check(store: &Store, at: &str, available: Option<&str>) -> AppResult<()> {
    let mut s = saved(store)?;
    s.last_checked = Some(at.to_owned());
    s.available = available.map(str::to_owned);
    save(store, &s)
}

fn is_newer(candidate: &str, current: &str) -> bool {
    match (
        semver::Version::parse(candidate),
        semver::Version::parse(current),
    ) {
        (Ok(a), Ok(b)) => a > b,
        _ => false,
    }
}

/// What a check found, for the learner's decision.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct AvailableUpdate {
    pub version: String,
    pub current_version: String,
    /// Release notes as plain text (shown as text, never as HTML).
    pub notes: Option<String>,
    pub date: Option<String>,
}

/// Release notes are shown as plain text: cut to a readable length.
pub fn plain_notes(body: Option<&str>) -> Option<String> {
    let text: String = body?
        .chars()
        .filter(|c| !c.is_control() || *c == '\n')
        .take(4000)
        .collect();
    let text = text.trim().to_owned();
    (!text.is_empty()).then_some(text)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct DownloadProgress {
    #[ts(type = "number")]
    pub downloaded: u64,
    #[ts(type = "number | null")]
    pub total: Option<u64>,
}

#[cfg(test)]
mod tests {
    use super::*;

    const KEY_TEXT: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IEFCQ0QK";

    #[test]
    fn configuration_needs_a_github_https_endpoint_and_a_key() {
        let url =
            "https://github.com/kgpractica/kgpractica-app/releases/latest/download/latest.json";
        assert!(UpdaterConfig::parse(url, KEY_TEXT).is_some());
        assert!(UpdaterConfig::parse("http://github.com/x/latest.json", KEY_TEXT).is_none());
        assert!(UpdaterConfig::parse("https://example.com/latest.json", KEY_TEXT).is_none());
        assert!(UpdaterConfig::parse(url, "").is_none());
        assert!(UpdaterConfig::parse(url, "not a key!").is_none());
    }

    #[test]
    fn startup_check_is_on_until_turned_off_and_checks_are_remembered() {
        let store = Store::open_in_memory("2026-12-14T00:00:00Z").unwrap();
        let s = status(&store, true).unwrap();
        assert!(s.configured && s.auto_check && s.last_checked.is_none());
        assert!(!set_auto_check(&store, false, true).unwrap().auto_check);
        // A check doesn't undo the learner's choice.
        record_check(&store, "2026-12-14T08:00:00Z", None).unwrap();
        assert!(!status(&store, true).unwrap().auto_check);
        assert!(set_auto_check(&store, true, true).unwrap().auto_check);
        record_check(&store, "2026-12-14T09:00:00Z", Some("999.0.0")).unwrap();
        let s = status(&store, true).unwrap();
        assert_eq!(s.available.as_deref(), Some("999.0.0"));
        assert_eq!(s.last_checked.as_deref(), Some("2026-12-14T09:00:00Z"));
        // Once this version is current (or newer), it is no longer offered.
        record_check(&store, "2026-12-14T10:00:00Z", Some("0.0.1")).unwrap();
        assert!(status(&store, true).unwrap().available.is_none());
    }

    #[test]
    fn a_setting_saved_by_an_earlier_version_turns_the_startup_check_on() {
        // Earlier versions saved `auto_check: false` with every check, chosen or not.
        let store = Store::open_in_memory("2026-12-14T00:00:00Z").unwrap();
        store
            .set_setting(
                KEY,
                r#"{"auto_check":false,"last_checked":"2026-12-01T09:00:00Z","available":null}"#,
            )
            .unwrap();
        let s = status(&store, true).unwrap();
        assert!(s.auto_check);
        assert_eq!(s.last_checked.as_deref(), Some("2026-12-01T09:00:00Z"));
    }

    #[test]
    fn shipped_updater_config_parses_and_requires_signed_versions() {
        // A config the plugin can't read would stop the app at startup.
        let conf: serde_json::Value =
            serde_json::from_str(include_str!("../../tauri.conf.json")).unwrap();
        let updater = conf["plugins"]["updater"].clone();
        let parsed: tauri_plugin_updater::Config = serde_json::from_value(updater).unwrap();
        assert!(
            parsed.require_signed_version,
            "blocks signed-downgrade attacks"
        );
        assert!(!parsed.allow_downgrades && !parsed.dangerous_insecure_transport_protocol);
        assert!(
            parsed.pubkey.is_empty() && parsed.endpoints.is_empty(),
            "keys are build settings"
        );
        // Updater artifacts are signed only by the release workflow (`--config`), so local
        // builds work without the private key.
        assert!(conf["bundle"].get("createUpdaterArtifacts").is_none());
        let release = include_str!("../../../.github/workflows/release.yml");
        assert!(release.contains("createUpdaterArtifacts"));
        // The CLI verifies new signatures against the configured public key.
        assert!(release.contains(r#""pubkey":"${{ vars.KGPRACTICA_UPDATER_PUBLIC_KEY }}""#));
    }

    #[test]
    fn release_notes_are_plain_and_short() {
        assert_eq!(plain_notes(None), None);
        assert_eq!(plain_notes(Some("  \n ")), None);
        let notes = plain_notes(Some("Fixes\n\u{1b}[31m- one")).unwrap();
        assert!(!notes.contains('\u{1b}'));
        assert_eq!(plain_notes(Some(&"x".repeat(9000))).unwrap().len(), 4000);
    }
}
