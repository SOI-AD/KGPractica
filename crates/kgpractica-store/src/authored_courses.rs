//! The list of courses a teacher is writing (ADR-0043). Only folders the teacher chose in a
//! system dialog get in here, so other commands can take an id instead of a path.

use rusqlite::{OptionalExtension, params};

use crate::Store;
use crate::error::StoreResult;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CourseDraft {
    pub id: String,
    pub folder: String,
    pub title: String,
    pub created_at: String,
    /// The last version sent for approval (ADR-0044).
    pub submission: Option<CourseSubmission>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CourseSubmission {
    pub repository: String,
    pub version: String,
    pub request: u32,
}

const COLUMNS: &str = "id, folder, title, created_at, sent_repository, sent_version, sent_request";

fn row(r: &rusqlite::Row<'_>) -> rusqlite::Result<CourseDraft> {
    Ok(CourseDraft {
        id: r.get(0)?,
        folder: r.get(1)?,
        title: r.get(2)?,
        created_at: r.get(3)?,
        submission: match (r.get(4)?, r.get(5)?, r.get(6)?) {
            (Some(repository), Some(version), Some(request)) => Some(CourseSubmission {
                repository,
                version,
                request,
            }),
            _ => None,
        },
    })
}

impl Store {
    /// Adds a folder, or shows it again if it was removed from the list before.
    pub fn add_authored_course(
        &self,
        folder: &str,
        title: &str,
        now: &str,
    ) -> StoreResult<CourseDraft> {
        self.conn.execute(
            "INSERT INTO authored_courses (id, folder, title, created_at) VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT (folder) DO UPDATE SET hidden_at = NULL",
            params![uuid::Uuid::new_v4().to_string(), folder, title, now],
        )?;
        Ok(self.conn.query_row(
            &format!("SELECT {COLUMNS} FROM authored_courses WHERE folder = ?1"),
            [folder],
            row,
        )?)
    }

    /// Newest first.
    pub fn authored_courses(&self) -> StoreResult<Vec<CourseDraft>> {
        let mut stmt = self.conn.prepare(&format!(
            "SELECT {COLUMNS} FROM authored_courses
             WHERE hidden_at IS NULL ORDER BY created_at DESC, id"
        ))?;
        Ok(stmt.query_map([], row)?.collect::<Result<_, _>>()?)
    }

    pub fn authored_course(&self, id: &str) -> StoreResult<Option<CourseDraft>> {
        Ok(self
            .conn
            .query_row(
                &format!(
                    "SELECT {COLUMNS} FROM authored_courses WHERE id = ?1 AND hidden_at IS NULL"
                ),
                [id],
                row,
            )
            .optional()?)
    }

    pub fn hide_authored_course(&self, id: &str, now: &str) -> StoreResult<()> {
        self.conn.execute(
            "UPDATE authored_courses SET hidden_at = ?2 WHERE id = ?1 AND hidden_at IS NULL",
            params![id, now],
        )?;
        Ok(())
    }

    pub fn set_course_submission(
        &self,
        id: &str,
        repository: &str,
        version: &str,
        request: u32,
    ) -> StoreResult<()> {
        self.conn.execute(
            "UPDATE authored_courses
             SET sent_repository = ?2, sent_version = ?3, sent_request = ?4 WHERE id = ?1",
            params![id, repository, version, request],
        )?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use crate::Store;

    #[test]
    fn a_removed_draft_comes_back_when_its_folder_is_opened_again() {
        let store = Store::open_in_memory("t0").unwrap();
        let a = store.add_authored_course("C:/a", "A", "t1").unwrap();
        let b = store.add_authored_course("C:/b", "B", "t2").unwrap();
        assert_eq!(store.authored_courses().unwrap(), [b, a.clone()]);

        store.hide_authored_course(&a.id, "t3").unwrap();
        assert_eq!(store.authored_courses().unwrap().len(), 1);
        assert_eq!(store.authored_course(&a.id).unwrap(), None);
        assert!(
            store
                .conn
                .execute("DELETE FROM authored_courses", [])
                .is_err()
        );

        assert_eq!(store.add_authored_course("C:/a", "New", "t4").unwrap(), a);
        assert_eq!(store.authored_courses().unwrap().len(), 2);

        store
            .set_course_submission(&a.id, "SOI-AD/a-course", "1.0.0", 7)
            .unwrap();
        let sent = store.authored_course(&a.id).unwrap().unwrap().submission;
        assert_eq!(sent.unwrap().request, 7);
    }
}
