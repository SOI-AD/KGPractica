//! The learner's guided-project files (ADR-0022).

use rusqlite::params;

use crate::Store;
use crate::error::StoreResult;

impl Store {
    /// Every saved file of a project, by path.
    pub fn project_files(
        &self,
        content_id: &str,
        project_id: &str,
    ) -> StoreResult<Vec<(String, String)>> {
        let mut stmt = self.conn.prepare(
            "SELECT path, content FROM project_files
             WHERE content_id = ?1 AND project_id = ?2 AND updated_at <> '' ORDER BY path",
        )?;
        let rows = stmt
            .query_map(params![content_id, project_id], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    /// Creates or replaces one project file.
    pub fn save_project_file(
        &self,
        content_id: &str,
        project_id: &str,
        path: &str,
        content: &str,
        at: &str,
    ) -> StoreResult<()> {
        self.conn.execute(
            "INSERT INTO project_files (content_id, project_id, path, content, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT (content_id, project_id, path)
             DO UPDATE SET content = excluded.content, updated_at = excluded.updated_at",
            params![content_id, project_id, path, content, at],
        )?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use crate::Store;

    const NOW: &str = "2026-12-14T10:00:00Z";

    #[test]
    fn project_files_are_saved_replaced_and_never_deleted() {
        let store = Store::open_in_memory(NOW).unwrap();
        assert!(store.project_files("c", "p").unwrap().is_empty());
        store
            .save_project_file("c", "p", "app.py", "v1", NOW)
            .unwrap();
        store
            .save_project_file("c", "p", "templates/index.html", "<h1>", NOW)
            .unwrap();
        store
            .save_project_file("c", "p", "app.py", "v2", NOW)
            .unwrap();
        store
            .save_project_file("c", "other", "app.py", "x", NOW)
            .unwrap();
        assert_eq!(
            store.project_files("c", "p").unwrap(),
            [
                ("app.py".to_owned(), "v2".to_owned()),
                ("templates/index.html".to_owned(), "<h1>".to_owned())
            ]
        );
        let err = store
            .conn()
            .execute("DELETE FROM project_files", [])
            .unwrap_err()
            .to_string();
        assert!(err.contains("never deleted"), "{err}");
    }
}
