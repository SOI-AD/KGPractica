//! KGPractica local SQLite store: the source of truth for active progress (AGENTS.md
//! invariant 5). Opens and migrates the database, and hosts the progress service that applies
//! the pure rules from `kgpractica-domain` inside transactions.

pub mod assessments;
pub mod authored_courses;
pub mod courses;
pub mod drafts;
pub mod error;
pub mod evidence;
pub mod forks;
pub mod integrity;
pub mod lesson_reading;
pub mod migrate;
pub mod placements;
pub mod profile;
pub mod progress;
pub mod project_files;
pub mod real_time;
pub mod submissions;

use std::path::Path;

use rusqlite::{Connection, OptionalExtension, params};

pub use error::{StoreError, StoreResult};

pub struct Store {
    conn: Connection,
}

impl Store {
    /// Opens (creating if needed) and migrates the database at `path`.
    pub fn open(path: &Path, now: &str) -> StoreResult<Self> {
        Self::init(Connection::open(path)?, now)
    }

    pub fn open_in_memory(now: &str) -> StoreResult<Self> {
        Self::init(Connection::open_in_memory()?, now)
    }

    fn init(mut conn: Connection, now: &str) -> StoreResult<Self> {
        conn.pragma_update(None, "journal_mode", "WAL")?;
        conn.pragma_update(None, "foreign_keys", "ON")?;
        conn.pragma_update(None, "busy_timeout", 5000)?;
        migrate::migrate(&mut conn, migrate::MIGRATIONS, now)?;
        conn.execute(
            "INSERT INTO installation (id, installation_id, created_at) VALUES (1, ?1, ?2) ON CONFLICT (id) DO NOTHING",
            params![uuid::Uuid::new_v4().to_string(), now],
        )?;
        Ok(Self { conn })
    }

    /// Random identifier of this installation (ADR-0009: detects a second installation).
    pub fn installation_id(&self) -> StoreResult<String> {
        Ok(self.conn.query_row(
            "SELECT installation_id FROM installation WHERE id = 1",
            [],
            |r| r.get(0),
        )?)
    }

    pub fn setting(&self, key: &str) -> StoreResult<Option<String>> {
        Ok(self
            .conn
            .query_row("SELECT value FROM settings WHERE key = ?1", [key], |r| {
                r.get(0)
            })
            .optional()?)
    }

    pub fn set_setting(&self, key: &str, value: &str) -> StoreResult<()> {
        self.conn.execute(
            "INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
            params![key, value],
        )?;
        Ok(())
    }

    /// The newest migration applied to this database.
    pub fn schema_version(&self) -> StoreResult<u32> {
        Ok(self.conn.query_row(
            "SELECT COALESCE(MAX(version), 0) FROM schema_migrations",
            [],
            |r| r.get(0),
        )?)
    }

    /// Writes a consistent copy of the whole database to `dest`, which must not exist
    /// (`VACUUM INTO`). The copy holds progress only: credentials live in the platform store.
    pub fn backup_to(&self, dest: &std::path::Path) -> StoreResult<()> {
        if dest.exists() {
            return Err(StoreError::Invalid("the backup file already exists".into()));
        }
        let dest = dest
            .to_str()
            .ok_or_else(|| StoreError::Invalid("the backup folder name is not supported".into()))?;
        self.conn.execute("VACUUM INTO ?1", [dest])?;
        Ok(())
    }

    /// Direct connection access for tests in this crate.
    #[cfg(test)]
    pub(crate) fn conn(&self) -> &Connection {
        &self.conn
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOW: &str = "2026-12-13T10:00:00Z";

    #[test]
    fn installation_id_is_stable_across_reopen() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("progress.db");
        let first = Store::open(&path, NOW).unwrap().installation_id().unwrap();
        let again = Store::open(&path, NOW).unwrap().installation_id().unwrap();
        assert_eq!(first, again);
        assert_eq!(first.len(), 36);
    }

    #[test]
    fn settings_upsert() {
        let store = Store::open_in_memory(NOW).unwrap();
        assert_eq!(store.setting("x").unwrap(), None);
        store.set_setting("x", "1").unwrap();
        store.set_setting("x", "2").unwrap();
        assert_eq!(store.setting("x").unwrap().as_deref(), Some("2"));
    }

    #[test]
    fn records_cannot_be_deleted_or_rewritten() {
        let store = Store::open_in_memory(NOW).unwrap();
        let c = store.conn();
        c.execute(
            "INSERT INTO attempt_events VALUES ('c', 1, 'attempt', 't', NULL, NULL, '{}', 'p', 'h')",
            [],
        )
        .unwrap();
        let err = c
            .execute("DELETE FROM attempt_events", [])
            .unwrap_err()
            .to_string();
        assert!(err.contains("never deleted"), "{err}");
        let err = c
            .execute("UPDATE attempt_events SET hash = 'x'", [])
            .unwrap_err()
            .to_string();
        assert!(err.contains("append-only"), "{err}");
        store.set_setting("theme", "dark").unwrap();
        let err = c
            .execute("DELETE FROM settings", [])
            .unwrap_err()
            .to_string();
        assert!(err.contains("never deleted"), "{err}");
        let err = c
            .execute("UPDATE installation SET installation_id = 'x'", [])
            .unwrap_err()
            .to_string();
        assert!(err.contains("append-only"), "{err}");
    }

    #[test]
    fn every_table_blocks_delete() {
        let store = Store::open_in_memory(NOW).unwrap();
        let c = store.conn();
        let mut stmt = c
            .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name != 'schema_migrations'")
            .unwrap();
        let tables: Vec<String> = stmt
            .query_map([], |r| r.get(0))
            .unwrap()
            .map(Result::unwrap)
            .collect();
        assert_eq!(tables.len(), 27);
        for table in tables {
            let trigger: u32 = c
                .query_row(
                    "SELECT COUNT(*) FROM sqlite_master WHERE type = 'trigger' AND name = ?1",
                    [format!("no_delete_{table}")],
                    |r| r.get(0),
                )
                .unwrap();
            assert_eq!(trigger, 1, "table `{table}` has no delete guard");
        }
    }

    #[test]
    fn backup_is_a_complete_openable_copy() {
        let dir = tempfile::tempdir().unwrap();
        let s = Store::open(&dir.path().join("a.db"), "2026-12-13T10:00:00Z").unwrap();
        s.set_setting("k", "v").unwrap();
        let copy = dir.path().join("copy.db");
        s.backup_to(&copy).unwrap();
        assert!(s.backup_to(&copy).is_err(), "never overwrites");
        let reopened = Store::open(&copy, "2026-12-14T10:00:00Z").unwrap();
        assert_eq!(reopened.setting("k").unwrap().as_deref(), Some("v"));
        assert_eq!(
            reopened.installation_id().unwrap(),
            s.installation_id().unwrap()
        );
    }
}
