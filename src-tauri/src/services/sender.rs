//! Who sent a course for approval (ADR-0048): a teacher's name and department, written into the
//! approval request on GitHub so SOI-AD owners know who sent it. Never the employee ID.
//!
//! The request carries a readable line and the same facts in a hidden comment, which the
//! Approvals page reads back. Anything read back is untrusted: it is checked again here.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use kgpractica_store::profile::{Role, StudentProfile};

use super::profile::{normalize_department, normalize_name};

const NOTE: &str = "<!-- kgpractica-sender ";
const MAX_BODY: usize = 64 * 1024;

/// The teacher who sent a course, as the request says.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Sender {
    pub name: String,
    pub department: String,
}

/// The sender of a course from this computer's details: only a teacher's, never a student's.
pub fn of(profile: Option<&StudentProfile>) -> Option<Sender> {
    let p = profile?;
    (p.role == Role::Teacher).then(|| Sender {
        name: p.name.clone(),
        department: p.department.clone().unwrap_or_default(),
    })
}

/// The text added to an approval request; empty when there is no teacher to name.
pub fn request_note(sender: Option<&Sender>) -> String {
    let Some(s) = sender else {
        return String::new();
    };
    let plain = |t: &str| t.replace(['*', '`', '[', ']', '<', '>', '@', '#', '\n', '\r'], " ");
    let line = if s.department.is_empty() {
        format!("Sent by {}.", plain(&s.name))
    } else {
        format!("Sent by {}, {}.", plain(&s.name), plain(&s.department))
    };
    format!(
        "{line}\n\n{NOTE}{} -->",
        serde_json::to_string(s).unwrap_or_default()
    )
}

/// The sender named in an approval request, if there is a readable and valid one.
pub fn read_note(body: &str) -> Option<Sender> {
    if body.len() > MAX_BODY {
        return None;
    }
    let start = body.find(NOTE)? + NOTE.len();
    let end = start + body[start..].find(" -->")?;
    let s: Sender = serde_json::from_str(&body[start..end]).ok()?;
    let name = normalize_name(&s.name).ok()?;
    let department = if s.department.is_empty() {
        String::new()
    } else {
        normalize_department(&s.department).ok()?
    };
    Some(Sender { name, department })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn profile(role: Role) -> StudentProfile {
        StudentProfile {
            name: "Lakshmi K".into(),
            register_number: "900001".into(),
            recorded_at: "2026-12-23T10:00:00Z".into(),
            role,
            department: (role == Role::Teacher).then(|| "Information Technology".into()),
        }
    }

    #[test]
    fn names_a_teacher_and_never_the_employee_id() {
        let sender = of(Some(&profile(Role::Teacher))).unwrap();
        let note = request_note(Some(&sender));
        assert!(note.starts_with("Sent by Lakshmi K, Information Technology."));
        assert!(!note.contains("900001"));
        assert_eq!(read_note(&format!("Course text\n\n{note}")), Some(sender));
        assert_eq!(of(Some(&profile(Role::Student))), None);
        assert_eq!(of(None), None);
        assert_eq!(request_note(None), "");
    }

    #[test]
    fn refuses_what_it_cannot_trust() {
        assert_eq!(read_note("no note here"), None);
        assert_eq!(
            read_note(&format!(
                "{NOTE}{{\"name\":\"<script>\",\"department\":\"IT\"}} -->"
            )),
            None
        );
        assert_eq!(read_note(&format!("{NOTE}not json -->")), None);
        let big = format!(
            "{}{NOTE}{{\"name\":\"A\",\"department\":\"\"}} -->",
            " ".repeat(MAX_BODY)
        );
        assert_eq!(read_note(&big), None);
    }
}
