//! Integrity flags with their ADR-0014 consequences, and sealed trainer records (ADR-0012).
//! Consequences only ever add rows (voids, freezes); nothing is deleted or rewritten.

use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use ts_rs::TS;

use crate::{Store, StoreError, StoreResult};

/// Confirmed tampering kinds (ADR-0014 triggers). Nothing else may create a flag.
pub const FLAG_KINDS: &[&str] = &[
    "external_modification_detected",
    "history_rewritten",
    "local_db_modified",
    "local_content_modified",
    crate::real_time::SCHEDULE_BYPASSED,
];

pub struct NewFlag<'a> {
    /// Deterministic for a given observation, so one detection never flags twice.
    pub flag_uid: &'a str,
    pub kind: &'a str,
    pub detected_at: &'a str,
    /// Last verified-clean point (RFC 3339); the window ends at `detected_at`.
    pub window_start: &'a str,
    pub details: Value,
    pub imported_from_fork: bool,
}

/// A permanent integrity flag and what it voided and froze.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct IntegrityFlag {
    pub flag_uid: String,
    pub kind: String,
    pub detected_at: String,
    pub window_start: String,
    pub window_end: String,
    #[ts(type = "unknown")]
    pub details: Value,
    pub imported_from_fork: bool,
    pub voided_assessments: u32,
    #[ts(type = "number")]
    pub frozen_xp: i64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SealedRecord {
    pub seq: u64,
    pub ciphertext: Vec<u8>,
    pub sha256: String,
    pub prev_sha256: String,
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// `prev_sha256` of the first sealed record.
pub const SEALED_GENESIS: &str = "0000000000000000000000000000000000000000000000000000000000000000";

impl Store {
    /// Records a flag and applies its consequences in one transaction: every assessment session
    /// started or finished in the window is voided (with its attempts), and XP awarded in the
    /// window is frozen. Returns `None` if this flag was already recorded.
    pub fn apply_flag(
        &mut self,
        content_id: &str,
        flag: &NewFlag<'_>,
    ) -> StoreResult<Option<IntegrityFlag>> {
        if !FLAG_KINDS.contains(&flag.kind) {
            return Err(StoreError::Invalid(format!(
                "{} is not a tampering trigger",
                flag.kind
            )));
        }
        let tx = self.conn.transaction()?;
        let inserted = tx.execute(
            "INSERT INTO integrity_flags (flag_uid, content_id, kind, detected_at, window_start, window_end,
                 public_details_json, imported_from_fork)
             VALUES (?1, ?2, ?3, ?4, ?5, ?4, ?6, ?7) ON CONFLICT (flag_uid) DO NOTHING",
            params![
                flag.flag_uid,
                content_id,
                flag.kind,
                flag.detected_at,
                flag.window_start,
                serde_json::to_string(&flag.details)?,
                flag.imported_from_fork
            ],
        )?;
        if inserted == 0 {
            return Ok(None);
        }
        let flag_id = tx.last_insert_rowid();
        if flag.kind == crate::real_time::SCHEDULE_BYPASSED {
            // Brought back from the fork: it names modules, not a period, so nothing else is void.
            tx.commit()?;
            return Ok(self
                .integrity_flags(content_id)?
                .into_iter()
                .find(|f| f.flag_uid == flag.flag_uid));
        }
        let in_window =
            "(?2 <= started_at AND started_at <= ?3) OR (?2 <= finished_at AND finished_at <= ?3)";
        tx.execute(
            &format!(
                "INSERT OR IGNORE INTO assessment_voids (session_id, flag_id)
                 SELECT id, ?4 FROM assessment_sessions WHERE content_id = ?1 AND ({in_window})"
            ),
            params![content_id, flag.window_start, flag.detected_at, flag_id],
        )?;
        tx.execute(
            "INSERT OR IGNORE INTO attempt_voids (attempt_id, flag_id)
             SELECT a.id, ?2 FROM attempts a JOIN assessment_voids v ON v.session_id = a.assessment_session_id
             WHERE a.content_id = ?1 AND v.flag_id = ?2",
            params![content_id, flag_id],
        )?;
        tx.execute(
            "INSERT OR IGNORE INTO xp_freezes (xp_event_id, flag_id)
             SELECT id, ?4 FROM xp_events
             WHERE content_id = ?1 AND ?2 <= awarded_at AND awarded_at <= ?3",
            params![content_id, flag.window_start, flag.detected_at, flag_id],
        )?;
        tx.commit()?;
        Ok(self
            .integrity_flags(content_id)?
            .into_iter()
            .find(|f| f.flag_uid == flag.flag_uid))
    }

    /// Every flag of a course, oldest first.
    pub fn integrity_flags(&self, content_id: &str) -> StoreResult<Vec<IntegrityFlag>> {
        let mut stmt = self.conn.prepare(
            "SELECT f.flag_uid, f.kind, f.detected_at, f.window_start, f.window_end,
                    f.public_details_json, f.imported_from_fork,
                    (SELECT COUNT(*) FROM assessment_voids v WHERE v.flag_id = f.id),
                    (SELECT COALESCE(SUM(x.amount), 0) FROM xp_freezes z JOIN xp_events x ON x.id = z.xp_event_id
                     WHERE z.flag_id = f.id)
             FROM integrity_flags f WHERE f.content_id = ?1 ORDER BY f.id",
        )?;
        let rows = stmt
            .query_map([content_id], |r| {
                Ok((
                    IntegrityFlag {
                        flag_uid: r.get(0)?,
                        kind: r.get(1)?,
                        detected_at: r.get(2)?,
                        window_start: r.get(3)?,
                        window_end: r.get(4)?,
                        details: Value::Null,
                        imported_from_fork: r.get(6)?,
                        voided_assessments: r.get(7)?,
                        frozen_xp: r.get(8)?,
                    },
                    r.get::<_, String>(5)?,
                ))
            })?
            .collect::<Result<Vec<_>, _>>()?;
        rows.into_iter()
            .map(|(mut f, details)| {
                f.details = serde_json::from_str(&details)?;
                Ok(f)
            })
            .collect()
    }

    /// XP excluded from totals by ADR-0014 freezes.
    pub fn frozen_xp(&self, content_id: &str) -> StoreResult<i64> {
        Ok(self.conn.query_row(
            "SELECT COALESCE(SUM(amount), 0) FROM xp_events
             WHERE content_id = ?1 AND id IN (SELECT xp_event_id FROM xp_freezes)",
            [content_id],
            |r| r.get(0),
        )?)
    }

    /// Whether an assessment session was voided.
    pub fn session_voided(&self, session_id: i64) -> StoreResult<bool> {
        Ok(self
            .conn
            .query_row(
                "SELECT 1 FROM assessment_voids WHERE session_id = ?1",
                [session_id],
                |_| Ok(()),
            )
            .optional()?
            .is_some())
    }

    /// When this installation was created: the start of the window when nothing was verified yet.
    pub fn installed_at(&self) -> StoreResult<String> {
        Ok(self.conn.query_row(
            "SELECT created_at FROM installation WHERE id = 1",
            [],
            |r| r.get(0),
        )?)
    }

    /// The last verified-clean point: the latest confirmed submission, else the installation.
    pub fn clean_point(&self, content_id: &str) -> StoreResult<String> {
        match self.latest_submission(content_id)? {
            Some(record) => Ok(record.confirmed_at),
            None => self.installed_at(),
        }
    }

    /// The next sealed record's sequence number and `prev_sha256`.
    pub fn sealed_head(&self, content_id: &str) -> StoreResult<(u64, String)> {
        let last: Option<(i64, String)> = self
            .conn
            .query_row(
                "SELECT seq, ciphertext_sha256 FROM sealed_records WHERE content_id = ?1 ORDER BY seq DESC LIMIT 1",
                [content_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;
        Ok(match last {
            Some((seq, sha)) => (seq as u64 + 1, sha),
            None => (1, SEALED_GENESIS.to_owned()),
        })
    }

    /// Stores ciphertext only (ADR-0012: plaintext is never persisted). `seq` and `prev_sha256`
    /// must come from `sealed_head` and be inside the ciphertext.
    pub fn append_sealed(
        &self,
        content_id: &str,
        seq: u64,
        prev_sha256: &str,
        ciphertext: &[u8],
        at: &str,
    ) -> StoreResult<SealedRecord> {
        let (expected, prev) = self.sealed_head(content_id)?;
        if expected != seq || prev != prev_sha256 {
            return Err(StoreError::Invalid("sealed record out of order".into()));
        }
        let sha = sha256_hex(ciphertext);
        self.conn.execute(
            "INSERT INTO sealed_records (content_id, seq, ciphertext, ciphertext_sha256, prev_sha256, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![content_id, seq as i64, ciphertext, sha, prev_sha256, at],
        )?;
        Ok(SealedRecord {
            seq,
            ciphertext: ciphertext.to_vec(),
            sha256: sha,
            prev_sha256: prev_sha256.to_owned(),
        })
    }

    pub fn sealed_records(&self, content_id: &str) -> StoreResult<Vec<SealedRecord>> {
        let mut stmt = self.conn.prepare(
            "SELECT seq, ciphertext, ciphertext_sha256, prev_sha256 FROM sealed_records
             WHERE content_id = ?1 ORDER BY seq",
        )?;
        Ok(stmt
            .query_map([content_id], |r| {
                Ok(SealedRecord {
                    seq: r.get::<_, i64>(0)? as u64,
                    ciphertext: r.get(1)?,
                    sha256: r.get(2)?,
                    prev_sha256: r.get(3)?,
                })
            })?
            .collect::<Result<_, _>>()?)
    }
}

#[cfg(test)]
mod tests;
