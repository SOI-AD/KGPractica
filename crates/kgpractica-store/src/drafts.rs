//! Code drafts (migration 0002): the learner's unsubmitted code per activity. Overwritten as the
//! learner types, never deleted.

use rusqlite::{OptionalExtension, params};

use crate::{Store, StoreResult};

impl Store {
    /// The saved draft for an activity, if any.
    pub fn draft(
        &self,
        content_id: &str,
        module_id: &str,
        activity_id: &str,
    ) -> StoreResult<Option<String>> {
        Ok(self
            .conn
            .query_row(
                "SELECT code FROM drafts WHERE content_id = ?1 AND module_id = ?2 AND activity_id = ?3
                   AND updated_at <> ''",
                params![content_id, module_id, activity_id],
                |r| r.get(0),
            )
            .optional()?)
    }

    /// Creates or replaces the draft for an activity.
    pub fn save_draft(
        &self,
        content_id: &str,
        module_id: &str,
        activity_id: &str,
        code: &str,
        at: &str,
    ) -> StoreResult<()> {
        self.conn.execute(
            "INSERT INTO drafts (content_id, module_id, activity_id, code, updated_at) VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT (content_id, module_id, activity_id)
             DO UPDATE SET code = excluded.code, updated_at = excluded.updated_at",
            params![content_id, module_id, activity_id, code, at],
        )?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use crate::Store;

    const NOW: &str = "2026-12-13T10:00:00Z";

    #[test]
    fn drafts_are_saved_replaced_and_never_deleted() {
        let store = Store::open_in_memory(NOW).unwrap();
        assert_eq!(store.draft("c", "m1", "a").unwrap(), None);
        store.save_draft("c", "m1", "a", "print(1)", NOW).unwrap();
        store.save_draft("c", "m1", "a", "print(2)", NOW).unwrap();
        store.save_draft("other", "m1", "a", "x", NOW).unwrap();
        assert_eq!(
            store.draft("c", "m1", "a").unwrap().as_deref(),
            Some("print(2)")
        );
        assert_eq!(store.draft("c", "m1", "b").unwrap(), None);
        // The same activity id in another module is a different activity.
        assert_eq!(store.draft("c", "m2", "a").unwrap(), None);
        let err = store
            .conn()
            .execute("DELETE FROM drafts", [])
            .unwrap_err()
            .to_string();
        assert!(err.contains("never deleted"), "{err}");
    }
}
