//! Who uses this computer (migrations 0005 and 0011, ADR-0021, ADR-0048): a student's name and
//! register number, or a teacher's name, 6-digit employee ID (in the same column) and
//! department. Validation happens in the app service; the store keeps every version, newest
//! last, and never changes or deletes one.

use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::{Store, StoreResult};

/// Whose details these are (ADR-0048). A setting on this computer, never a permission: Teach
/// decides access from the GitHub account.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum Role {
    Student,
    Teacher,
}

impl Role {
    fn as_str(self) -> &'static str {
        match self {
            Role::Student => "student",
            Role::Teacher => "teacher",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct StudentProfile {
    pub name: String,
    /// A student's register number, or a teacher's employee ID.
    pub register_number: String,
    pub recorded_at: String,
    pub role: Role,
    /// A teacher's department; `None` for a student.
    pub department: Option<String>,
}

const COLUMNS: &str = "name, register_number, recorded_at, role, department";

fn row(r: &rusqlite::Row<'_>) -> rusqlite::Result<StudentProfile> {
    let role: String = r.get(3)?;
    Ok(StudentProfile {
        name: r.get(0)?,
        register_number: r.get(1)?,
        recorded_at: r.get(2)?,
        role: if role == "teacher" {
            Role::Teacher
        } else {
            Role::Student
        },
        department: r.get(4)?,
    })
}

impl Store {
    /// The current details: the newest row, if setup has recorded any.
    pub fn student_profile(&self) -> StoreResult<Option<StudentProfile>> {
        Ok(self
            .conn
            .query_row(
                &format!("SELECT {COLUMNS} FROM student_profile ORDER BY id DESC LIMIT 1"),
                [],
                row,
            )
            .optional()?)
    }

    /// Every version, oldest first, for the trainer (corrections are visible).
    pub fn student_profile_history(&self) -> StoreResult<Vec<StudentProfile>> {
        let mut stmt = self.conn.prepare(&format!(
            "SELECT {COLUMNS} FROM student_profile ORDER BY id"
        ))?;
        let rows = stmt.query_map([], row)?;
        Ok(rows.collect::<Result<_, _>>()?)
    }

    /// Records a student's details as given (already validated). Unchanged details add no row.
    pub fn record_student_profile(
        &self,
        name: &str,
        register_number: &str,
        at: &str,
    ) -> StoreResult<StudentProfile> {
        self.record_profile(Role::Student, name, register_number, None, at)
    }

    /// Records the details for either role (already validated). Unchanged details add no row;
    /// a change of role, like any correction, adds one, so the trainer sees it.
    pub fn record_profile(
        &self,
        role: Role,
        name: &str,
        id_number: &str,
        department: Option<&str>,
        at: &str,
    ) -> StoreResult<StudentProfile> {
        let department = match role {
            Role::Teacher => department,
            Role::Student => None,
        };
        if let Some(current) = self.student_profile()?
            && current.role == role
            && current.name == name
            && current.register_number == id_number
            && current.department.as_deref() == department
        {
            return Ok(current);
        }
        self.conn.execute(
            "INSERT INTO student_profile (name, register_number, recorded_at, role, department)
             VALUES (?1, ?2, ?3, ?4, ?5)",
            params![name, id_number, at, role.as_str(), department],
        )?;
        Ok(StudentProfile {
            name: name.to_owned(),
            register_number: id_number.to_owned(),
            recorded_at: at.to_owned(),
            role,
            department: department.map(str::to_owned),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOW: &str = "2026-12-14T10:00:00Z";

    #[test]
    fn keeps_every_version_and_never_changes_one() {
        let store = Store::open_in_memory(NOW).unwrap();
        assert_eq!(store.student_profile().unwrap(), None);
        store
            .record_student_profile("Asha R", "711726UCS123", NOW)
            .unwrap();
        // The same details again add nothing.
        store
            .record_student_profile("Asha R", "711726UCS123", "2026-12-14T11:00:00Z")
            .unwrap();
        assert_eq!(store.student_profile_history().unwrap().len(), 1);
        let fixed = store
            .record_student_profile("Asha Ramesh", "711726UCS123", "2026-12-15T09:00:00Z")
            .unwrap();
        assert_eq!(store.student_profile().unwrap(), Some(fixed));
        let history = store.student_profile_history().unwrap();
        assert_eq!(history.len(), 2);
        assert_eq!(history[0].name, "Asha R");
        assert!(
            store
                .conn
                .execute("UPDATE student_profile SET name = 'x'", [])
                .is_err()
        );
        assert!(
            store
                .conn
                .execute("DELETE FROM student_profile", [])
                .is_err()
        );
        assert!(
            store
                .record_student_profile("", "711726UCS123", NOW)
                .is_err(),
            "the table refuses an empty name"
        );
    }

    #[test]
    fn records_a_teacher_and_keeps_the_student_rows() {
        let store = Store::open_in_memory(NOW).unwrap();
        store
            .record_student_profile("Asha R", "711726UCS123", NOW)
            .unwrap();
        let teacher = store
            .record_profile(
                Role::Teacher,
                "Asha R",
                "902209",
                Some("CSE"),
                "2026-12-15T09:00:00Z",
            )
            .unwrap();
        assert_eq!(teacher.role, Role::Teacher);
        assert_eq!(store.student_profile().unwrap(), Some(teacher));
        // The same teacher details again add nothing; a student never keeps a department.
        store
            .record_profile(Role::Teacher, "Asha R", "902209", Some("CSE"), NOW)
            .unwrap();
        assert_eq!(store.student_profile_history().unwrap().len(), 2);
        let back = store
            .record_profile(Role::Student, "Asha R", "711726UCS123", Some("CSE"), NOW)
            .unwrap();
        assert_eq!(back.department, None);
        let history = store.student_profile_history().unwrap();
        assert_eq!(history.len(), 3);
        assert_eq!(history[0].role, Role::Student);
        assert_eq!(history[1].department.as_deref(), Some("CSE"));
        assert!(
            store
                .conn
                .execute(
                    "INSERT INTO student_profile (name, register_number, recorded_at, role)
                     VALUES ('x', '1', 'now', 'admin')",
                    [],
                )
                .is_err(),
            "the table refuses an unknown role"
        );
    }
}
