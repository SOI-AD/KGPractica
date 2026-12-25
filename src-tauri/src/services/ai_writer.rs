//! Who writes a course (ADR-0053): asked once per course, with a usual choice in Settings.
//! Stored in SQLite settings, on this computer only.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use kgpractica_store::Store;

use crate::error::{AppError, AppResult, ErrorCode};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum AiWriter {
    Gemini,
    ClaudeCode,
    Codex,
    /// Any other AI tool: the teacher copies the instructions.
    Other,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct AiWriterChoice {
    /// Chosen for this course; `None` while the teacher has not been asked.
    pub course: Option<AiWriter>,
    /// The usual choice from Settings; `None` asks for each new course.
    pub usual: Option<AiWriter>,
}

const USUAL: &str = "ai_writer";

fn key(course: Option<&str>) -> String {
    course.map_or_else(|| USUAL.to_owned(), |id| format!("{USUAL}:{id}"))
}

/// Anything unreadable counts as not chosen.
fn read(store: &Store, course: Option<&str>) -> AppResult<Option<AiWriter>> {
    Ok(store
        .setting(&key(course))?
        .and_then(|v| serde_json::from_str(&v).ok()))
}

pub fn choice(store: &Store, course: Option<&str>) -> AppResult<AiWriterChoice> {
    Ok(AiWriterChoice {
        course: match course {
            Some(id) => read(store, Some(id))?,
            None => None,
        },
        usual: read(store, None)?,
    })
}

/// `course: None` sets the usual choice; `writer: None` asks again.
pub fn choose(store: &Store, course: Option<&str>, writer: Option<AiWriter>) -> AppResult<()> {
    let json = serde_json::to_string(&writer)
        .map_err(|_| AppError::new(ErrorCode::Internal, "the setting could not be saved"))?;
    Ok(store.set_setting(&key(course), &json)?)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_course_and_the_usual_choice_are_separate() {
        let store = Store::open_in_memory("2026-12-25T00:00:00Z").unwrap();
        let none = AiWriterChoice {
            course: None,
            usual: None,
        };
        assert_eq!(choice(&store, Some("d1")).unwrap(), none);
        choose(&store, Some("d1"), Some(AiWriter::Codex)).unwrap();
        choose(&store, None, Some(AiWriter::Gemini)).unwrap();
        let d1 = choice(&store, Some("d1")).unwrap();
        assert_eq!(d1.course, Some(AiWriter::Codex));
        assert_eq!(d1.usual, Some(AiWriter::Gemini));
        assert_eq!(choice(&store, Some("d2")).unwrap().course, None);
        // Asking again.
        choose(&store, None, None).unwrap();
        assert_eq!(choice(&store, None).unwrap(), none);
        store.set_setting("ai_writer:d1", "{not json").unwrap();
        assert_eq!(choice(&store, Some("d1")).unwrap().course, None);
    }
}
