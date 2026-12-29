//! Submission bookkeeping (ADR-0009): confirmed submission commits, the retry queue, integrity
//! events in the attempt log, and the display summary written into `snapshot.json`.

use std::collections::BTreeMap;

use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use ts_rs::TS;

use kgpractica_domain::hashchain::ChainEvent;
use kgpractica_domain::params::Params;
use kgpractica_domain::score::Score;

use crate::progress::now_event;
use crate::{Store, StoreError, StoreResult};

/// A submission commit confirmed on the fork (ADR-0009 §3). Rows are never changed or deleted.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SubmissionRecord {
    pub snapshot_id: String,
    pub commit_sha: String,
    /// Git tree id of `submissions/` at that commit.
    pub tree_sha: String,
    pub remote_url: String,
    pub branch: String,
    #[ts(type = "number")]
    pub log_head_seq: i64,
    pub log_head_hash: String,
    pub submitted_at: String,
    pub confirmed_at: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum SyncState {
    Queued,
    /// Committed in the fork clone, not yet confirmed on GitHub.
    CommittedLocal,
    Pushed,
    Failed,
}

impl SyncState {
    fn as_str(self) -> &'static str {
        match self {
            Self::Queued => "queued",
            Self::CommittedLocal => "committed_local",
            Self::Pushed => "pushed",
            Self::Failed => "failed",
        }
    }

    fn parse(s: &str) -> StoreResult<Self> {
        Ok(match s {
            "queued" => Self::Queued,
            "committed_local" => Self::CommittedLocal,
            "pushed" => Self::Pushed,
            "failed" => Self::Failed,
            other => return Err(StoreError::Invalid(format!("unknown sync state {other}"))),
        })
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[ts(export)]
pub struct SyncOperation {
    #[ts(type = "number")]
    pub id: i64,
    pub kind: String,
    pub state: SyncState,
    pub tries: u32,
    pub last_error: Option<String>,
    #[ts(type = "unknown")]
    pub payload: Value,
    pub created_at: String,
    pub updated_at: String,
}

/// Display values for `snapshot.json`. Checks re-score from the responses (ADR-0009 §1).
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct SnapshotSummary {
    pub xp_total: i64,
    pub modules: Vec<ModuleSummary>,
    pub achievements: Vec<EarnedAchievement>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ModuleSummary {
    pub module_id: String,
    pub activities_passed: u32,
    pub activities_total: u32,
    pub best_assessment: Option<Score>,
    pub activities: Vec<ActivitySummary>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ActivitySummary {
    pub activity_id: String,
    pub attempts: u32,
    pub passed: bool,
    pub best_score: Option<Score>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct EarnedAchievement {
    pub id: String,
    pub earned_at: String,
}

const SYNC_COLUMNS: &str =
    "id, kind, state, tries, last_error, payload_json, created_at, updated_at";

fn row_to_sync(r: &rusqlite::Row<'_>) -> rusqlite::Result<(SyncOperation, String, String)> {
    Ok((
        SyncOperation {
            id: r.get(0)?,
            kind: r.get(1)?,
            state: SyncState::Queued,
            tries: r.get(3)?,
            last_error: r.get(4)?,
            payload: Value::Null,
            created_at: r.get(6)?,
            updated_at: r.get(7)?,
        },
        r.get(2)?,
        r.get(5)?,
    ))
}

fn finish_sync(row: (SyncOperation, String, String)) -> StoreResult<SyncOperation> {
    let (mut op, state, payload) = row;
    op.state = SyncState::parse(&state)?;
    op.payload = serde_json::from_str(&payload)?;
    Ok(op)
}

impl Store {
    /// The latest confirmed submission of a course.
    pub fn latest_submission(&self, content_id: &str) -> StoreResult<Option<SubmissionRecord>> {
        Ok(self
            .conn
            .query_row(
                "SELECT snapshot_id, commit_sha, tree_sha, remote_url, branch, log_head_seq,
                        log_head_hash, submitted_at, confirmed_at
                 FROM submission_records WHERE content_id = ?1 ORDER BY id DESC LIMIT 1",
                [content_id],
                |r| {
                    Ok(SubmissionRecord {
                        snapshot_id: r.get(0)?,
                        commit_sha: r.get(1)?,
                        tree_sha: r.get(2)?,
                        remote_url: r.get(3)?,
                        branch: r.get(4)?,
                        log_head_seq: r.get(5)?,
                        log_head_hash: r.get(6)?,
                        submitted_at: r.get(7)?,
                        confirmed_at: r.get(8)?,
                    })
                },
            )
            .optional()?)
    }

    /// Records a confirmed submission commit. A snapshot already recorded is left as it is.
    pub fn record_submission(
        &self,
        content_id: &str,
        record: &SubmissionRecord,
    ) -> StoreResult<()> {
        self.conn.execute(
            "INSERT INTO submission_records (content_id, snapshot_id, commit_sha, tree_sha, remote_url,
                 branch, log_head_seq, log_head_hash, submitted_at, confirmed_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
             ON CONFLICT (snapshot_id) DO NOTHING",
            params![
                content_id,
                record.snapshot_id,
                record.commit_sha,
                record.tree_sha,
                record.remote_url,
                record.branch,
                record.log_head_seq,
                record.log_head_hash,
                record.submitted_at,
                record.confirmed_at
            ],
        )?;
        Ok(())
    }

    /// Starts a queued network operation and returns its id.
    pub fn queue_sync(&self, content_id: &str, kind: &str, at: &str) -> StoreResult<i64> {
        self.conn.execute(
            "INSERT INTO sync_operations (content_id, kind, state, payload_json, created_at, updated_at)
             VALUES (?1, ?2, 'queued', '{}', ?3, ?3)",
            params![content_id, kind, at],
        )?;
        Ok(self.conn.last_insert_rowid())
    }

    /// Moves an operation to `state`. A failure counts as a try and keeps its reason.
    pub fn update_sync(
        &self,
        id: i64,
        state: SyncState,
        error: Option<&str>,
        payload: Option<&Value>,
        at: &str,
    ) -> StoreResult<()> {
        let payload = payload.map(serde_json::to_string).transpose()?;
        self.conn.execute(
            "UPDATE sync_operations
             SET state = ?2, last_error = ?3, payload_json = COALESCE(?4, payload_json),
                 tries = tries + (?2 = 'failed'), updated_at = ?5
             WHERE id = ?1",
            params![id, state.as_str(), error, payload, at],
        )?;
        Ok(())
    }

    /// The most recent operation of a kind, for the status shown to the learner.
    pub fn latest_sync(&self, content_id: &str, kind: &str) -> StoreResult<Option<SyncOperation>> {
        self.conn
            .query_row(
                &format!(
                    "SELECT {SYNC_COLUMNS} FROM sync_operations
                     WHERE content_id = ?1 AND kind = ?2 ORDER BY id DESC LIMIT 1"
                ),
                params![content_id, kind],
                row_to_sync,
            )
            .optional()?
            .map(finish_sync)
            .transpose()
    }

    /// Operations that made a local commit but never had their push confirmed, newest first.
    /// The push may have reached GitHub before the app was interrupted.
    pub fn unconfirmed_syncs(
        &self,
        content_id: &str,
        kind: &str,
    ) -> StoreResult<Vec<SyncOperation>> {
        let mut stmt = self.conn.prepare(&format!(
            "SELECT {SYNC_COLUMNS} FROM sync_operations
             WHERE content_id = ?1 AND kind = ?2 AND state != 'pushed'
               AND json_extract(payload_json, '$.commit_sha') IS NOT NULL
             ORDER BY id DESC LIMIT 20"
        ))?;
        let rows = stmt
            .query_map(params![content_id, kind], row_to_sync)?
            .collect::<Result<Vec<_>, _>>()?;
        rows.into_iter().map(finish_sync).collect()
    }

    /// Appends a non-attempt event (integrity observations) to the course's attempt log.
    pub fn append_log_event(
        &mut self,
        content_id: &str,
        event_type: &str,
        at: &str,
        payload: Value,
    ) -> StoreResult<ChainEvent> {
        let tx = self.conn.transaction()?;
        let event = now_event(&tx, content_id, event_type, at, None, payload)?;
        tx.commit()?;
        Ok(event)
    }

    /// All saved code drafts of a course: `(module_id, activity_id, code)`.
    pub fn course_drafts(&self, content_id: &str) -> StoreResult<Vec<(String, String, String)>> {
        let mut stmt = self.conn.prepare(
            "SELECT module_id, activity_id, code FROM drafts WHERE content_id = ?1 AND updated_at <> ''
             ORDER BY module_id, activity_id",
        )?;
        Ok(stmt
            .query_map([content_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
            .collect::<Result<_, _>>()?)
    }

    /// Display summary of a course's progress for `snapshot.json`.
    pub fn snapshot_summary(
        &self,
        content_id: &str,
        params: &Params,
    ) -> StoreResult<SnapshotSummary> {
        let mut stmt = self.conn.prepare(
            "SELECT module_id, activity_id FROM activities
             WHERE content_id = ?1 AND retired = 0 ORDER BY module_id, activity_id",
        )?;
        let mut by_module: BTreeMap<String, Vec<String>> = BTreeMap::new();
        for row in stmt.query_map([content_id], |r| Ok((r.get::<_, String>(0)?, r.get(1)?)))? {
            let (module, activity) = row?;
            by_module.entry(module).or_default().push(activity);
        }
        let mut modules = Vec::new();
        for (module_id, ids) in by_module {
            let refs: Vec<&str> = ids.iter().map(String::as_str).collect();
            let progress = self.activity_progress(content_id, &module_id, &refs, params)?;
            modules.push(ModuleSummary {
                activities_passed: progress.iter().filter(|p| p.passed).count() as u32,
                activities_total: progress.len() as u32,
                best_assessment: self.best_assessment(content_id, &module_id)?,
                activities: progress
                    .into_iter()
                    .map(|p| ActivitySummary {
                        activity_id: p.activity_id,
                        attempts: p.attempts,
                        passed: p.passed,
                        best_score: p.best_score,
                    })
                    .collect(),
                module_id,
            });
        }
        Ok(SnapshotSummary {
            xp_total: self.xp_total(content_id)?,
            modules,
            achievements: self
                .achievements(content_id)?
                .into_iter()
                .map(|(id, earned_at)| EarnedAchievement { id, earned_at })
                .collect(),
        })
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use kgpractica_domain::hashchain;

    use super::*;

    const T: &str = "2026-12-14T10:00:00Z";

    fn record(id: &str) -> SubmissionRecord {
        SubmissionRecord {
            snapshot_id: id.into(),
            commit_sha: "c".repeat(40),
            tree_sha: "t".repeat(40),
            remote_url: "https://github.com/ada/python-basics".into(),
            branch: "main".into(),
            log_head_seq: 3,
            log_head_hash: "h".repeat(64),
            submitted_at: T.into(),
            confirmed_at: T.into(),
        }
    }

    #[test]
    fn records_are_kept_and_never_deleted() {
        let store = Store::open_in_memory(T).unwrap();
        assert_eq!(store.latest_submission("c").unwrap(), None);
        store.record_submission("c", &record("s1")).unwrap();
        store.record_submission("c", &record("s1")).unwrap();
        store.record_submission("c", &record("s2")).unwrap();
        assert_eq!(
            store.latest_submission("c").unwrap().unwrap().snapshot_id,
            "s2"
        );
        assert!(
            store
                .conn
                .execute("DELETE FROM submission_records", [])
                .is_err()
        );
    }

    #[test]
    fn sync_queue_tracks_tries_and_unconfirmed_commits() {
        let store = Store::open_in_memory(T).unwrap();
        let id = store.queue_sync("c", "submit", T).unwrap();
        assert_eq!(
            store.latest_sync("c", "submit").unwrap().unwrap().state,
            SyncState::Queued
        );
        store
            .update_sync(id, SyncState::Failed, Some("offline"), None, T)
            .unwrap();
        let op = store.latest_sync("c", "submit").unwrap().unwrap();
        assert_eq!(
            (op.state, op.tries, op.last_error.as_deref()),
            (SyncState::Failed, 1, Some("offline"))
        );
        assert!(store.unconfirmed_syncs("c", "submit").unwrap().is_empty());
        let payload = json!({"commit_sha": "a".repeat(40)});
        store
            .update_sync(id, SyncState::CommittedLocal, None, Some(&payload), T)
            .unwrap();
        assert_eq!(store.unconfirmed_syncs("c", "submit").unwrap().len(), 1);
        store
            .update_sync(id, SyncState::Pushed, None, None, T)
            .unwrap();
        let op = store.latest_sync("c", "submit").unwrap().unwrap();
        assert_eq!((op.state, op.tries), (SyncState::Pushed, 1));
        assert_eq!(op.payload, payload);
        assert!(store.unconfirmed_syncs("c", "submit").unwrap().is_empty());
        assert!(
            store
                .conn
                .execute("DELETE FROM sync_operations", [])
                .is_err()
        );
    }

    #[test]
    fn integrity_events_extend_the_chain() {
        let mut store = Store::open_in_memory(T).unwrap();
        store
            .append_log_event("c", "installation_changed", T, json!({"other": "x"}))
            .unwrap();
        let e = store
            .append_log_event(
                "c",
                "external_modification_detected",
                T,
                json!({"foreign_commits": []}),
            )
            .unwrap();
        assert_eq!(e.seq, 2);
        let log = store.attempt_log("c").unwrap();
        assert_eq!(log.len(), 2);
        assert_eq!(hashchain::verify(&log), Ok(()));
    }
}
