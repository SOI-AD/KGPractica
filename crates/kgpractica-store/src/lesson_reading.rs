//! How far each lesson has been read (ADR-0039): one row per lesson, updated in place.

use rusqlite::params;

use crate::Store;
use crate::error::StoreResult;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LessonReadingRecord {
    pub module_id: String,
    /// JSON: the ids of the finished sections.
    pub sections: String,
    pub section_count: u32,
    pub last_section: Option<String>,
    pub completed: bool,
}

impl Store {
    pub fn lesson_reading(&self, content_id: &str) -> StoreResult<Vec<LessonReadingRecord>> {
        let mut stmt = self.conn.prepare(
            "SELECT module_id, sections, section_count, last_section, completed_at IS NOT NULL
             FROM lesson_reading WHERE content_id = ?1 ORDER BY module_id",
        )?;
        let rows = stmt.query_map(params![content_id], |r| {
            Ok(LessonReadingRecord {
                module_id: r.get(0)?,
                sections: r.get(1)?,
                section_count: r.get(2)?,
                last_section: r.get(3)?,
                completed: r.get(4)?,
            })
        })?;
        Ok(rows.collect::<Result<_, _>>()?)
    }

    /// Saves one lesson's state. The time a lesson was first marked complete is kept until undone.
    pub fn save_lesson_reading(
        &self,
        content_id: &str,
        record: &LessonReadingRecord,
        now: &str,
    ) -> StoreResult<()> {
        self.conn.execute(
            "INSERT INTO lesson_reading
               (content_id, module_id, sections, section_count, last_section, completed_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, CASE WHEN ?6 THEN ?7 END, ?7)
             ON CONFLICT (content_id, module_id) DO UPDATE SET
               sections = excluded.sections,
               section_count = excluded.section_count,
               last_section = excluded.last_section,
               completed_at = CASE WHEN ?6 THEN COALESCE(completed_at, ?7) END,
               updated_at = excluded.updated_at",
            params![
                content_id,
                record.module_id,
                record.sections,
                record.section_count,
                record.last_section,
                record.completed,
                now
            ],
        )?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::LessonReadingRecord;
    use crate::Store;

    #[test]
    fn a_lesson_is_marked_and_unmarked_without_deleting_rows() {
        let store = Store::open_in_memory("2026-12-21T10:00:00Z").unwrap();
        assert!(store.lesson_reading("c").unwrap().is_empty());
        let mut record = LessonReadingRecord {
            module_id: "m1".into(),
            sections: "[\"start\"]".into(),
            section_count: 3,
            last_section: Some("next".into()),
            completed: false,
        };
        let save = |r: &LessonReadingRecord, now| store.save_lesson_reading("c", r, now).unwrap();
        let completed_at = || -> Option<String> {
            store
                .conn
                .query_row("SELECT completed_at FROM lesson_reading", [], |r| r.get(0))
                .unwrap()
        };
        save(&record, "t1");
        assert_eq!(store.lesson_reading("c").unwrap(), [record.clone()]);
        assert!(store.lesson_reading("other").unwrap().is_empty());

        record.completed = true;
        save(&record, "t2");
        save(&record, "t3");
        assert_eq!(completed_at().as_deref(), Some("t2"));
        record.completed = false;
        save(&record, "t4");
        assert_eq!(completed_at(), None);
        assert_eq!(store.lesson_reading("c").unwrap(), [record]);
        assert!(
            store
                .conn
                .execute("DELETE FROM lesson_reading", [])
                .is_err()
        );
    }
}
