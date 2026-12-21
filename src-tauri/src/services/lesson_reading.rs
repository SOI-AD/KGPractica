//! Lesson reading marks (ADR-0039): which sections are finished, where the learner stopped, and
//! whether they marked the lesson as complete. Personal only: progression never reads them.

use std::collections::BTreeSet;

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use kgpractica_content::model::CourseModel;
use kgpractica_store::Store;
use kgpractica_store::lesson_reading::LessonReadingRecord;

use crate::error::{AppError, AppResult, ErrorCode};

const MAX_SECTIONS: usize = 500;
const MAX_SECTION_ID: usize = 1000;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct LessonReading {
    pub module_id: String,
    /// Ids of the finished sections (the heading ids the lesson screen uses).
    pub sections: Vec<String>,
    pub section_count: u32,
    /// The section to reopen the lesson at.
    pub last_section: Option<String>,
    pub completed: bool,
}

pub fn list(store: &Store, content_id: &str) -> AppResult<Vec<LessonReading>> {
    Ok(store
        .lesson_reading(content_id)?
        .into_iter()
        .map(|r| LessonReading {
            module_id: r.module_id,
            sections: serde_json::from_str(&r.sections).unwrap_or_default(),
            section_count: r.section_count,
            last_section: r.last_section,
            completed: r.completed,
        })
        .collect())
}

pub fn save(
    store: &Store,
    model: &CourseModel,
    content_id: &str,
    reading: LessonReading,
    now: &str,
) -> AppResult<()> {
    let invalid = |m: &str| AppError::new(ErrorCode::InvalidArgument, m);
    if !model
        .modules
        .iter()
        .any(|m| m.descriptor.id == reading.module_id)
    {
        return Err(AppError::new(
            ErrorCode::NotFound,
            "this lesson is not in the course",
        ));
    }
    if reading.sections.len() > MAX_SECTIONS || reading.section_count as usize > MAX_SECTIONS {
        return Err(invalid("too many lesson sections"));
    }
    if reading
        .sections
        .iter()
        .chain(&reading.last_section)
        .any(|s| s.is_empty() || s.len() > MAX_SECTION_ID)
    {
        return Err(invalid("a lesson section id is empty or too long"));
    }
    let sections: BTreeSet<&String> = reading.sections.iter().collect();
    let sections = serde_json::to_string(&sections)
        .map_err(|_| AppError::new(ErrorCode::Internal, "the lesson marks could not be saved"))?;
    store.save_lesson_reading(
        content_id,
        &LessonReadingRecord {
            module_id: reading.module_id,
            sections,
            section_count: reading.section_count,
            last_section: reading.last_section,
            completed: reading.completed,
        },
        now,
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use kgpractica_content::loader::{app_version, load_course};

    use super::*;
    use crate::services::progression;

    const NOW: &str = "2026-12-21T10:00:00Z";

    #[test]
    fn marks_are_checked_saved_and_never_change_progress() {
        let root =
            Path::new(env!("CARGO_MANIFEST_DIR")).join("../test-fixtures/courses/valid-full");
        let model = load_course(&root, &app_version()).model.unwrap();
        let id = model.manifest.content_id.clone();
        let store = Store::open_in_memory(NOW).unwrap();
        let before = progression::course_progress(&store, &model).unwrap();
        let reading = LessonReading {
            module_id: model.modules[0].descriptor.id.clone(),
            sections: vec!["b".into(), "a".into(), "b".into()],
            section_count: 2,
            last_section: Some("b".into()),
            completed: true,
        };
        save(&store, &model, &id, reading.clone(), NOW).unwrap();
        let saved = list(&store, &id).unwrap();
        assert_eq!(saved[0].sections, ["a", "b"]);
        assert!(saved[0].completed);
        assert_eq!(
            progression::course_progress(&store, &model).unwrap(),
            before
        );

        for bad in [
            LessonReading {
                module_id: "nope".into(),
                ..reading.clone()
            },
            LessonReading {
                sections: vec!["x".into(); MAX_SECTIONS + 1],
                ..reading.clone()
            },
            LessonReading {
                last_section: Some(String::new()),
                ..reading.clone()
            },
        ] {
            assert!(save(&store, &model, &id, bad, NOW).is_err());
        }
        assert_eq!(list(&store, &id).unwrap(), saved);
    }
}
