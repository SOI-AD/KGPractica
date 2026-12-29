//! Time confirmed by GitHub, and clearing work done before a module opened (ADR-0061).

use rusqlite::{OptionalExtension, params};

use crate::integrity::{IntegrityFlag, NewFlag};
use crate::{Store, StoreResult};

/// Work done before its module opened: a flag of this kind clears named modules, not a period.
pub const SCHEDULE_BYPASSED: &str = "schedule_bypassed";

impl Store {
    /// The last time GitHub confirmed (RFC 3339, UTC).
    pub fn confirmed_time(&self) -> StoreResult<Option<String>> {
        Ok(self
            .conn
            .query_row(
                "SELECT server_at FROM time_checks ORDER BY id DESC LIMIT 1",
                [],
                |r| r.get(0),
            )
            .optional()?)
    }

    pub fn record_confirmed_time(&self, server_at: &str) -> StoreResult<()> {
        self.conn.execute(
            "INSERT INTO time_checks (server_at) VALUES (?1)",
            [server_at],
        )?;
        Ok(())
    }

    /// When the learner joined by GitHub's clock; the first record stays.
    pub fn course_join(&self, content_id: &str) -> StoreResult<Option<String>> {
        Ok(self
            .conn
            .query_row(
                "SELECT server_at FROM course_joins WHERE content_id = ?1",
                [content_id],
                |r| r.get(0),
            )
            .optional()?)
    }

    pub fn record_course_join(&self, content_id: &str, server_at: &str) -> StoreResult<()> {
        self.conn.execute(
            "INSERT INTO course_joins (content_id, server_at) VALUES (?1, ?2) ON CONFLICT DO NOTHING",
            params![content_id, server_at],
        )?;
        Ok(())
    }

    /// Modules of a course with work that still counts, or a draft.
    pub fn modules_with_work(&self, content_id: &str) -> StoreResult<Vec<String>> {
        let mut stmt = self.conn.prepare(
            "SELECT module_id FROM attempts
             WHERE content_id = ?1 AND id NOT IN (SELECT attempt_id FROM attempt_voids)
             UNION SELECT module_id FROM assessment_sessions
             WHERE content_id = ?1 AND id NOT IN (SELECT session_id FROM assessment_voids)
             UNION SELECT module_id FROM drafts WHERE content_id = ?1 AND updated_at <> ''",
        )?;
        Ok(stmt
            .query_map([content_id], |r| r.get(0))?
            .collect::<Result<_, _>>()?)
    }

    /// Records the flag and returns the modules to a clean start, in one transaction. Attempts,
    /// checkpoints and XP are voided and stay as evidence; drafts and the named project files,
    /// which are not records, are emptied.
    pub fn clear_modules(
        &mut self,
        content_id: &str,
        flag: &NewFlag<'_>,
        modules: &[String],
        project_files: &[String],
    ) -> StoreResult<Option<IntegrityFlag>> {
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
        for module in modules {
            for sql in [
                "INSERT OR IGNORE INTO attempt_voids (attempt_id, flag_id)
                 SELECT id, ?3 FROM attempts WHERE content_id = ?1 AND module_id = ?2",
                "INSERT OR IGNORE INTO assessment_voids (session_id, flag_id)
                 SELECT id, ?3 FROM assessment_sessions WHERE content_id = ?1 AND module_id = ?2",
                "INSERT OR IGNORE INTO xp_freezes (xp_event_id, flag_id)
                 SELECT id, ?3 FROM xp_events WHERE content_id = ?1 AND module_id = ?2",
            ] {
                tx.execute(sql, params![content_id, module, flag_id])?;
            }
            tx.execute(
                "UPDATE drafts SET code = '', updated_at = '' WHERE content_id = ?1 AND module_id = ?2",
                params![content_id, module],
            )?;
        }
        for path in project_files {
            tx.execute(
                "UPDATE project_files SET content = '', updated_at = '' WHERE content_id = ?1 AND path = ?2",
                params![content_id, path],
            )?;
        }
        tx.commit()?;
        Ok(self
            .integrity_flags(content_id)?
            .into_iter()
            .find(|f| f.flag_uid == flag.flag_uid))
    }
}
