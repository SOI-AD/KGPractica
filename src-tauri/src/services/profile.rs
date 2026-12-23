//! The learner's name and register number (ADR-0021): checked here, stored append-only in
//! SQLite, written to `submissions/student.json`, and used to name the learner's fork
//! `<register number>_<project code>` so a trainer can tell forks apart at a glance.
//!
//! The register-number format is an institution setting, not course content: it is set when
//! KGPractica is built (`KGPRACTICA_REGISTER_NUMBER_FORMAT`), like the GitHub client id.

use serde::Serialize;
use ts_rs::TS;

use kgpractica_store::profile::StudentProfile;

use crate::error::{AppError, AppResult, ErrorCode};

/// Default format: 6 digits, 3 letters, 3 digits, as in `711726UCS123`.
pub const DEFAULT_FORMAT: &str = "999999AAA999";
pub const DEFAULT_EXAMPLE: &str = "711726UCS123";
const MAX_NAME: usize = 100;
/// GitHub's limit for a repository name.
const MAX_REPO: usize = 100;

/// Accepted register numbers: one or more shapes separated by `|`. In a shape, `9` is a digit,
/// `A` is a letter, and any other letter, digit, `-` or `/` must appear as written.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RegisterFormat {
    shapes: Vec<String>,
    pub example: String,
}

impl RegisterFormat {
    pub fn from_build() -> Self {
        let format = option_env!("KGPRACTICA_REGISTER_NUMBER_FORMAT").unwrap_or(DEFAULT_FORMAT);
        let example = option_env!("KGPRACTICA_REGISTER_NUMBER_EXAMPLE").unwrap_or(DEFAULT_EXAMPLE);
        Self::parse(format, example).unwrap_or_else(|| {
            Self::parse(DEFAULT_FORMAT, DEFAULT_EXAMPLE).expect("the default format is valid")
        })
    }

    /// `None` if a shape is empty, too long or has other characters, or the example doesn't fit.
    pub fn parse(format: &str, example: &str) -> Option<Self> {
        let shapes: Vec<String> = format
            .split('|')
            .map(|s| s.trim().to_ascii_uppercase())
            .collect();
        let ok = shapes.iter().all(|s| {
            (1..=32).contains(&s.len())
                && s.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'/')
        });
        let parsed = Self {
            shapes,
            example: example.trim().to_ascii_uppercase(),
        };
        (ok && parsed.matches(&parsed.example)).then_some(parsed)
    }

    fn matches(&self, value: &str) -> bool {
        self.shapes.iter().any(|shape| {
            shape.len() == value.len()
                && shape.bytes().zip(value.bytes()).all(|(s, v)| match s {
                    b'9' => v.is_ascii_digit(),
                    b'A' => v.is_ascii_alphabetic(),
                    _ => s == v,
                })
        })
    }

    /// The register number in one form (capitals, no spaces), or a learner-facing error.
    pub fn normalize(&self, input: &str) -> AppResult<String> {
        let value: String = input
            .chars()
            .filter(|c| !c.is_whitespace())
            .collect::<String>()
            .to_ascii_uppercase();
        if value.is_empty() {
            return Err(invalid("Enter your register number."));
        }
        if !self.matches(&value) {
            return Err(invalid(&format!(
                "Enter your full register number, like {}.",
                self.example
            )));
        }
        Ok(value)
    }
}

fn invalid(message: &str) -> AppError {
    AppError::new(ErrorCode::InvalidArgument, message)
}

/// The name with spaces tidied, or a learner-facing error. Letters in any script, spaces, and
/// `.`, `'`, `-` are allowed; ASCII digits and symbols are not.
pub fn normalize_name(input: &str) -> AppResult<String> {
    let name = input.split_whitespace().collect::<Vec<_>>().join(" ");
    if name.is_empty() {
        return Err(invalid("Enter your name."));
    }
    if name.chars().count() > MAX_NAME {
        return Err(invalid("Your name is too long. Use at most 100 letters."));
    }
    // Letters in any script, including the vowel signs and viramas of Indic scripts, which
    // Rust does not count as alphabetic: outside ASCII, anything but digits and controls.
    let allowed = |c: char| {
        c.is_alphabetic()
            || matches!(c, ' ' | '.' | '\'' | '-')
            || (!c.is_ascii() && !c.is_numeric() && !c.is_control() && !c.is_whitespace())
    };
    if !name.chars().any(char::is_alphabetic) || !name.chars().all(allowed) {
        return Err(invalid(
            "Use only letters, spaces, full stops, apostrophes and hyphens in your name.",
        ));
    }
    Ok(name)
}

/// A teacher's employee ID (ADR-0048): exactly six digits, as in `902209`. Spaces are dropped.
pub const EMPLOYEE_ID_EXAMPLE: &str = "902209";
const MAX_DEPARTMENT: usize = 60;

/// Departments offered in setup; a teacher may also type their own. An institution setting,
/// like the register-number format.
pub const DEPARTMENTS: &[&str] = &[
    "Computer Science and Engineering",
    "Information Technology",
    "Electronics and Communication Engineering",
    "Electrical and Electronics Engineering",
    "Artificial Intelligence and Data Science",
    "Computer Science and Business Systems",
    "Mechanical Engineering",
    "Science and Humanities",
];

/// The employee ID in one form, or a teacher-facing error.
pub fn normalize_employee_id(input: &str) -> AppResult<String> {
    let value: String = input.chars().filter(|c| !c.is_whitespace()).collect();
    if value.is_empty() {
        return Err(invalid("Enter your employee ID."));
    }
    if value.len() != 6 || !value.bytes().all(|b| b.is_ascii_digit()) {
        return Err(invalid(&format!(
            "Your employee ID has 6 digits, like {EMPLOYEE_ID_EXAMPLE}."
        )));
    }
    Ok(value)
}

/// The department with spaces tidied, or a teacher-facing error. Letters, digits, spaces and
/// `&`, `.`, `-`, `(`, `)` are allowed.
pub fn normalize_department(input: &str) -> AppResult<String> {
    let value = input.split_whitespace().collect::<Vec<_>>().join(" ");
    if value.is_empty() {
        return Err(invalid("Choose your department."));
    }
    if value.chars().count() > MAX_DEPARTMENT {
        return Err(invalid(
            "The department name is too long. Use at most 60 letters.",
        ));
    }
    let allowed = |c: char| c.is_alphanumeric() || matches!(c, ' ' | '&' | '.' | '-' | '(' | ')');
    if !value.chars().any(char::is_alphabetic) || !value.chars().all(allowed) {
        return Err(invalid(
            "Use only letters, numbers, spaces and & . - ( ) in the department name.",
        ));
    }
    Ok(value)
}

/// What setup shows: the saved details, if any, and the examples and choices it offers.
#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
pub struct StudentProfileView {
    pub profile: Option<StudentProfile>,
    pub register_example: String,
    pub employee_id_example: String,
    pub departments: Vec<String>,
}

/// The fork's repository name: `<register number in small letters>_<project code>`. The code
/// is the course's `project_code`, or its content id. Only `a-z`, `0-9`, `-`, `_` remain.
pub fn fork_repo_name(register_number: &str, project_code: &str) -> String {
    let clean = |s: &str| -> String {
        s.to_ascii_lowercase()
            .chars()
            .map(|c| match c {
                'a'..='z' | '0'..='9' | '-' => c,
                _ => '-',
            })
            .collect::<String>()
            .trim_matches('-')
            .to_owned()
    };
    let name = format!("{}_{}", clean(register_number), clean(project_code));
    name.chars().take(MAX_REPO).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn kg() -> RegisterFormat {
        RegisterFormat::parse(DEFAULT_FORMAT, DEFAULT_EXAMPLE).unwrap()
    }

    #[test]
    fn accepts_full_register_numbers_in_any_case() {
        let f = kg();
        assert_eq!(f.normalize("711726UCS123").unwrap(), "711726UCS123");
        assert_eq!(f.normalize("711726ucs123").unwrap(), "711726UCS123");
        assert_eq!(f.normalize(" 711726 UCS 123 ").unwrap(), "711726UCS123");
    }

    #[test]
    fn refuses_short_or_different_register_numbers() {
        let f = kg();
        for bad in [
            "26ucs34",
            "711726UCS12",
            "711726UCS1234",
            "7117261CS123",
            "711726-UCS123",
            "abc",
        ] {
            let err = f.normalize(bad).unwrap_err();
            assert_eq!(err.code, ErrorCode::InvalidArgument, "{bad}");
            assert!(err.message.contains("like 711726UCS123"), "{bad}");
        }
        assert_eq!(
            f.normalize("  ").unwrap_err().message,
            "Enter your register number."
        );
    }

    #[test]
    fn formats_are_configurable_and_checked() {
        let f = RegisterFormat::parse("99AAA999|9999-AA", "21CSE045").unwrap();
        assert_eq!(f.normalize("21cse045").unwrap(), "21CSE045");
        assert_eq!(f.normalize("2024-cs").unwrap(), "2024-CS");
        assert!(f.normalize("21CS045").is_err());
        assert!(RegisterFormat::parse("999 AAA", "123ABC").is_none());
        assert!(
            RegisterFormat::parse("999", "12A").is_none(),
            "example must fit"
        );
        assert!(RegisterFormat::parse("", "").is_none());
        assert!(!RegisterFormat::from_build().example.is_empty());
    }

    #[test]
    fn names_are_tidied_and_checked() {
        assert_eq!(normalize_name("  Asha   R ").unwrap(), "Asha R");
        assert_eq!(normalize_name("D'Souza-Lee K.").unwrap(), "D'Souza-Lee K.");
        assert_eq!(normalize_name("அருண் குமார்").unwrap(), "அருண் குமார்");
        assert!(normalize_name("").is_err());
        assert!(normalize_name("Asha2").is_err());
        assert!(normalize_name("<script>").is_err());
        assert!(normalize_name("...").is_err());
        assert!(normalize_name(&"a".repeat(101)).is_err());
    }

    #[test]
    fn employee_ids_have_six_digits() {
        assert_eq!(normalize_employee_id("902209").unwrap(), "902209");
        assert_eq!(normalize_employee_id(" 902 209 ").unwrap(), "902209");
        for bad in ["90220", "9022091", "90220A", "902-09", "abcdef"] {
            let err = normalize_employee_id(bad).unwrap_err();
            assert!(err.message.contains("6 digits, like 902209"), "{bad}");
        }
        assert_eq!(
            normalize_employee_id(" ").unwrap_err().message,
            "Enter your employee ID."
        );
    }

    #[test]
    fn departments_are_tidied_and_checked() {
        assert_eq!(
            normalize_department("  Information   Technology ").unwrap(),
            "Information Technology"
        );
        assert_eq!(
            normalize_department("AI & DS (2nd shift)").unwrap(),
            "AI & DS (2nd shift)"
        );
        assert!(normalize_department("").is_err());
        assert!(normalize_department("123").is_err());
        assert!(normalize_department("<b>CSE</b>").is_err());
        assert!(normalize_department(&"a".repeat(61)).is_err());
        for d in DEPARTMENTS {
            assert_eq!(normalize_department(d).unwrap(), *d);
        }
    }

    #[test]
    fn fork_names_use_the_register_number_and_project_code() {
        assert_eq!(
            fork_repo_name("711726UCS123", "pyf01"),
            "711726ucs123_pyf01"
        );
        assert_eq!(
            fork_repo_name("2024/CS", "Python Foundations"),
            "2024-cs_python-foundations"
        );
        assert!(fork_repo_name("711726UCS123", &"x".repeat(200)).len() <= 100);
    }
}
