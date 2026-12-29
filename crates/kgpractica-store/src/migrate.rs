//! Forward-only, versioned migrations (AGENTS.md: persistence). Each migration is embedded SQL
//! with a SHA-256 checksum recorded when applied. The app refuses a database whose version is
//! newer than it knows, or whose applied migrations were altered.

use rusqlite::{Connection, OptionalExtension, params};
use sha2::{Digest, Sha256};

use crate::error::StoreError;

pub struct Migration {
    pub version: u32,
    pub name: &'static str,
    pub sql: &'static str,
}

/// Released migrations. Append only; never edit or reorder an entry once released.
pub const MIGRATIONS: &[Migration] = &[
    Migration {
        version: 1,
        name: "init",
        sql: include_str!("migrations/0001_init.sql"),
    },
    Migration {
        version: 2,
        name: "drafts",
        sql: include_str!("migrations/0002_drafts.sql"),
    },
    Migration {
        version: 3,
        name: "forks",
        sql: include_str!("migrations/0003_forks.sql"),
    },
    Migration {
        version: 4,
        name: "content_updates",
        sql: include_str!("migrations/0004_content_updates.sql"),
    },
    Migration {
        version: 5,
        name: "student_profile",
        sql: include_str!("migrations/0005_student_profile.sql"),
    },
    Migration {
        version: 6,
        name: "project_files",
        sql: include_str!("migrations/0006_project_files.sql"),
    },
    Migration {
        version: 7,
        name: "placements",
        sql: include_str!("migrations/0007_placements.sql"),
    },
    Migration {
        version: 8,
        name: "lesson_reading",
        sql: include_str!("migrations/0008_lesson_reading.sql"),
    },
    Migration {
        version: 9,
        name: "authored_courses",
        sql: include_str!("migrations/0009_authored_courses.sql"),
    },
    Migration {
        version: 10,
        name: "course_submissions",
        sql: include_str!("migrations/0010_course_submissions.sql"),
    },
    Migration {
        version: 11,
        name: "teacher_profile",
        sql: include_str!("migrations/0011_teacher_profile.sql"),
    },
    Migration {
        version: 12,
        name: "real_time",
        sql: include_str!("migrations/0012_real_time.sql"),
    },
];

fn sha256_hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// A migration's checksum, over its text with line endings normalized to `\n`: a build from a
/// Windows checkout (CRLF) and one from CI (LF) embed the same migration with different bytes.
fn checksum(sql: &str) -> String {
    sha256_hex(sql.replace("\r\n", "\n").as_bytes())
}

/// Whether a stored checksum belongs to this migration. Databases created before checksums were
/// normalized stored the checksum of the raw bytes, which were either LF or CRLF; both are
/// accepted. Any other difference is a real change to an applied migration.
fn same_migration(stored: &str, sql: &str) -> bool {
    let lf = sql.replace("\r\n", "\n");
    stored == checksum(sql) || stored == sha256_hex(lf.replace('\n', "\r\n").as_bytes())
}

/// Brings the database up to date with `migrations`, each in its own transaction.
/// Returns the resulting schema version.
pub fn migrate(
    conn: &mut Connection,
    migrations: &[Migration],
    now: &str,
) -> Result<u32, StoreError> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS schema_migrations (
            version INTEGER PRIMARY KEY,
            name TEXT NOT NULL,
            checksum TEXT NOT NULL,
            applied_at TEXT NOT NULL
        ) STRICT;",
    )?;
    let known = migrations.last().map_or(0, |m| m.version);
    let current: u32 = conn.query_row(
        "SELECT COALESCE(MAX(version), 0) FROM schema_migrations",
        [],
        |r| r.get(0),
    )?;
    if current > known {
        return Err(StoreError::DatabaseTooNew {
            database: current,
            app: known,
        });
    }
    for migration in migrations {
        let applied: Option<String> = conn
            .query_row(
                "SELECT checksum FROM schema_migrations WHERE version = ?1",
                [migration.version],
                |r| r.get(0),
            )
            .optional()?;
        match applied {
            Some(sum) if same_migration(&sum, migration.sql) => continue,
            Some(_) => {
                return Err(StoreError::MigrationAltered {
                    version: migration.version,
                });
            }
            None => {}
        }
        let tx = conn.transaction()?;
        tx.execute_batch(migration.sql)
            .map_err(|e| StoreError::MigrationFailed {
                version: migration.version,
                message: e.to_string(),
            })?;
        tx.execute(
            "INSERT INTO schema_migrations (version, name, checksum, applied_at) VALUES (?1, ?2, ?3, ?4)",
            params![migration.version, migration.name, checksum(migration.sql), now],
        )?;
        tx.commit()?;
    }
    Ok(known.max(current))
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOW: &str = "2026-12-13T10:00:00Z";

    #[test]
    fn versions_are_sequential() {
        for (i, m) in MIGRATIONS.iter().enumerate() {
            assert_eq!(m.version as usize, i + 1, "{}", m.name);
        }
    }

    #[test]
    fn applies_from_empty_and_is_idempotent() {
        let mut conn = Connection::open_in_memory().unwrap();
        assert_eq!(
            migrate(&mut conn, MIGRATIONS, NOW).unwrap(),
            MIGRATIONS.len() as u32
        );
        assert_eq!(
            migrate(&mut conn, MIGRATIONS, NOW).unwrap(),
            MIGRATIONS.len() as u32
        );
        let n: u32 = conn
            .query_row("SELECT COUNT(*) FROM schema_migrations", [], |r| r.get(0))
            .unwrap();
        assert_eq!(n, MIGRATIONS.len() as u32);
    }

    #[test]
    fn upgrades_from_every_previous_version() {
        for applied in 0..MIGRATIONS.len() {
            let mut conn = Connection::open_in_memory().unwrap();
            migrate(&mut conn, &MIGRATIONS[..applied], NOW).unwrap();
            assert_eq!(
                migrate(&mut conn, MIGRATIONS, NOW).unwrap(),
                MIGRATIONS.len() as u32
            );
        }
    }

    #[test]
    fn later_migration_applies_on_top() {
        let extra = [
            Migration {
                version: 1,
                name: "init",
                sql: MIGRATIONS[0].sql,
            },
            Migration {
                version: 2,
                name: "extra",
                sql: "CREATE TABLE extra (x INTEGER) STRICT;",
            },
        ];
        let mut conn = Connection::open_in_memory().unwrap();
        migrate(&mut conn, &extra[..1], NOW).unwrap();
        assert_eq!(migrate(&mut conn, &extra, NOW).unwrap(), 2);
        conn.execute("INSERT INTO extra (x) VALUES (1)", [])
            .unwrap();
    }

    #[test]
    fn refuses_newer_database() {
        let extra = [
            Migration {
                version: 1,
                name: "init",
                sql: MIGRATIONS[0].sql,
            },
            Migration {
                version: 2,
                name: "future",
                sql: "CREATE TABLE future (x INTEGER) STRICT;",
            },
        ];
        let mut conn = Connection::open_in_memory().unwrap();
        migrate(&mut conn, &extra, NOW).unwrap();
        let err = migrate(&mut conn, &extra[..1], NOW).unwrap_err();
        assert!(matches!(
            err,
            StoreError::DatabaseTooNew {
                database: 2,
                app: 1
            }
        ));
    }

    #[test]
    fn refuses_altered_migration() {
        let mut conn = Connection::open_in_memory().unwrap();
        migrate(&mut conn, MIGRATIONS, NOW).unwrap();
        // Every released migration, with the first one edited after it was applied.
        let altered: Vec<Migration> = MIGRATIONS
            .iter()
            .map(|m| Migration {
                version: m.version,
                name: m.name,
                sql: if m.version == 1 {
                    "-- changed\n"
                } else {
                    m.sql
                },
            })
            .collect();
        assert!(matches!(
            migrate(&mut conn, &altered, NOW).unwrap_err(),
            StoreError::MigrationAltered { version: 1 }
        ));
    }

    /// The same migrations with every line ending as CRLF (a Windows checkout) or LF (CI).
    fn with_line_endings(crlf: bool) -> Vec<Migration> {
        MIGRATIONS
            .iter()
            .map(|m| {
                let lf = m.sql.replace("\r\n", "\n");
                let text = if crlf { lf.replace('\n', "\r\n") } else { lf };
                Migration {
                    version: m.version,
                    name: m.name,
                    sql: Box::leak(text.into_boxed_str()),
                }
            })
            .collect()
    }

    #[test]
    fn line_endings_do_not_count_as_a_change() {
        for (made_with, opened_with) in [(true, false), (false, true)] {
            let mut conn = Connection::open_in_memory().unwrap();
            migrate(&mut conn, &with_line_endings(made_with), NOW).unwrap();
            assert_eq!(
                migrate(&mut conn, &with_line_endings(opened_with), NOW).unwrap(),
                MIGRATIONS.len() as u32
            );
        }
        // A database made before checksums were normalized stored the raw CRLF checksum.
        let mut conn = Connection::open_in_memory().unwrap();
        migrate(&mut conn, &with_line_endings(false), NOW).unwrap();
        let first = &with_line_endings(true)[0];
        conn.execute(
            "UPDATE schema_migrations SET checksum = ?1 WHERE version = 1",
            [sha256_hex(first.sql.as_bytes())],
        )
        .unwrap();
        assert_eq!(
            migrate(&mut conn, &with_line_endings(false), NOW).unwrap(),
            MIGRATIONS.len() as u32
        );
    }

    #[test]
    fn failed_migration_rolls_back() {
        let bad = [
            Migration {
                version: 1,
                name: "init",
                sql: MIGRATIONS[0].sql,
            },
            Migration {
                version: 2,
                name: "bad",
                sql: "CREATE TABLE half (x INTEGER); SELECT nonsense FROM nowhere;",
            },
        ];
        let mut conn = Connection::open_in_memory().unwrap();
        assert!(matches!(
            migrate(&mut conn, &bad, NOW),
            Err(StoreError::MigrationFailed { version: 2, .. })
        ));
        let half: u32 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE name = 'half'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(half, 0);
        let version: u32 = conn
            .query_row("SELECT MAX(version) FROM schema_migrations", [], |r| {
                r.get(0)
            })
            .unwrap();
        assert_eq!(version, 1);
    }
}
