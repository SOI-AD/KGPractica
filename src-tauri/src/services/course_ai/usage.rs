//! What each AI request of a course cost, in Google's tokens (ADR-0045). Kept in the course's own
//! `authoring/usage.json`, which travels with the folder and is never published (ADR-0044).

use std::path::Path;

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::AiStepKind;
use crate::error::{AppError, AppResult, ErrorCode};

pub const USAGE: &str = "authoring/usage.json";
/// The oldest requests are dropped beyond this, so the file stays small.
const MAX_ENTRIES: usize = 5000;
const MAX_FILE_BYTES: u64 = 4 * 1024 * 1024;

/// Tokens of one request, or a sum of several.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Usage {
    /// Tokens sent: the instructions and the course's files.
    pub input: u32,
    /// The part of `input` that Google read from its cache, because an earlier request began with
    /// the same text. Cheaper on paid keys.
    pub cached: u32,
    /// Tokens of the answer.
    pub output: u32,
    /// Tokens the model used to think. Paid like the answer.
    pub thinking: u32,
}

impl Usage {
    pub fn total(&self) -> u32 {
        self.input
            .saturating_add(self.output)
            .saturating_add(self.thinking)
    }

    pub fn add(&mut self, other: Usage) {
        self.input = self.input.saturating_add(other.input);
        self.cached = self.cached.saturating_add(other.cached);
        self.output = self.output.saturating_add(other.output);
        self.thinking = self.thinking.saturating_add(other.thinking);
    }
}

/// What became of a request's answer.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum Outcome {
    /// It was checked and saved.
    Saved,
    /// It had mistakes, so the AI was asked to correct them.
    Mistakes,
    /// It ended without a usable answer: stopped, cut off, refused or lost.
    Lost,
}

/// How many of an answer's mistakes the record keeps.
pub const KEPT_PROBLEMS: usize = 5;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Entry {
    /// RFC 3339, UTC.
    pub at: String,
    pub model: String,
    pub step: AiStepKind,
    pub module: Option<String>,
    pub attempt: u32,
    /// Asked with less thinking. Older records do not say.
    #[serde(default)]
    pub light: bool,
    pub outcome: Outcome,
    /// The first mistakes the check found in the answer, shortened. Empty when it was saved.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub problems: Vec<String>,
    pub usage: Usage,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct Log {
    requests: Vec<Entry>,
}

/// The tokens of one kind of part.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct PartUsage {
    pub step: AiStepKind,
    pub requests: u32,
    pub usage: Usage,
}

/// Everything a course has used so far.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct UsageView {
    pub requests: u32,
    pub usage: Usage,
    /// Spent on answers that had mistakes or were lost: the part that could be saved.
    pub wasted: Usage,
    pub by_part: Vec<PartUsage>,
    /// Requests and tokens of today (UTC), for the course.
    pub today_requests: u32,
    pub today: Usage,
}

fn read(folder: &Path) -> Log {
    let path = folder.join(USAGE);
    let small =
        std::fs::symlink_metadata(&path).is_ok_and(|m| m.is_file() && m.len() <= MAX_FILE_BYTES);
    if !small {
        return Log::default();
    }
    std::fs::read_to_string(&path)
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

/// Adds one request. A broken or foreign file is started afresh rather than stopping the work.
pub fn append(folder: &Path, entry: Entry) -> AppResult<()> {
    let dir = folder.join("authoring");
    let fail = || {
        AppError::new(
            ErrorCode::StorageUnavailable,
            "The course's token record could not be saved.",
        )
    };
    // Never follow a link out of the course's folder.
    if std::fs::symlink_metadata(&dir).is_ok_and(|m| !m.is_dir())
        || std::fs::symlink_metadata(folder.join(USAGE)).is_ok_and(|m| !m.is_file())
    {
        return Err(fail());
    }
    std::fs::create_dir_all(&dir).map_err(|_| fail())?;
    let mut log = read(folder);
    log.requests.push(entry);
    let extra = log.requests.len().saturating_sub(MAX_ENTRIES);
    log.requests.drain(..extra);
    let text = serde_json::to_string_pretty(&log).map_err(|_| fail())?;
    let temp = dir.join("usage.json.part");
    std::fs::write(&temp, text + "\n").map_err(|_| fail())?;
    std::fs::rename(&temp, folder.join(USAGE)).map_err(|_| fail())
}

pub fn view(folder: &Path, today: &str) -> UsageView {
    let mut out = UsageView::default();
    for e in read(folder).requests {
        out.requests += 1;
        out.usage.add(e.usage);
        if e.outcome != Outcome::Saved {
            out.wasted.add(e.usage);
        }
        if e.at.starts_with(today) {
            out.today_requests += 1;
            out.today.add(e.usage);
        }
        match out.by_part.iter_mut().find(|p| p.step == e.step) {
            Some(part) => {
                part.requests += 1;
                part.usage.add(e.usage);
            }
            None => out.by_part.push(PartUsage {
                step: e.step,
                requests: 1,
                usage: e.usage,
            }),
        }
    }
    out
}

/// The start of the token summary in an approval request. The rest of the comment is JSON.
const NOTE: &str = "<!-- kgpractica-ai-usage ";
/// A request body longer than this is not searched for a summary.
const MAX_BODY: usize = 64 * 1024;

/// The tokens of one kind of part, in an approval request.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PartTotal {
    pub step: AiStepKind,
    pub requests: u32,
    /// Sent, thinking and written.
    pub tokens: u32,
}

/// What the AI used for a course, as its author's KGPractica wrote it into the approval request.
/// The author can edit that text, so this is reported, not proven.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AiSummary {
    pub requests: u32,
    pub usage: Usage,
    /// Sent, thinking and written on answers that had mistakes or were lost.
    pub wasted: u32,
    pub by_part: Vec<PartTotal>,
}

fn grouped(n: u32) -> String {
    let digits = n.to_string();
    let mut out = String::new();
    for (i, c) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i).is_multiple_of(3) {
            out.push(',');
        }
        out.push(c);
    }
    out
}

/// The lines for an approval request: one sentence for people, and the numbers for the owners'
/// page in an HTML comment. Only totals: no text of the course and no record of single requests.
pub fn request_note(view: &UsageView) -> String {
    if view.requests == 0 {
        return "AI use: not recorded. The course was written with another tool, or before KGPractica counted tokens.".to_owned();
    }
    let total = view.usage.total();
    let wasted = view.wasted.total();
    let share = if total == 0 {
        0
    } else {
        (u64::from(wasted) * 100 + u64::from(total) / 2) / u64::from(total)
    };
    let summary = AiSummary {
        requests: view.requests,
        usage: view.usage,
        wasted,
        by_part: view
            .by_part
            .iter()
            .map(|p| PartTotal {
                step: p.step,
                requests: p.requests,
                tokens: p.usage.total(),
            })
            .collect(),
    };
    format!(
        "AI use: {} tokens in {} {}, {share}% of them on answers with mistakes or lost answers.\n\n{NOTE}{} -->",
        grouped(total),
        view.requests,
        if view.requests == 1 {
            "request"
        } else {
            "requests"
        },
        serde_json::to_string(&summary).unwrap_or_default()
    )
}

/// The summary in an approval request's text, if there is a readable one.
pub fn read_note(body: &str) -> Option<AiSummary> {
    if body.len() > MAX_BODY {
        return None;
    }
    let start = body.find(NOTE)? + NOTE.len();
    let end = start + body[start..].find(" -->")?;
    let summary: AiSummary = serde_json::from_str(&body[start..end]).ok()?;
    (summary.by_part.len() <= 16).then_some(summary)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(step: AiStepKind, outcome: Outcome, at: &str) -> Entry {
        Entry {
            at: at.to_owned(),
            model: "gemini-3-flash".to_owned(),
            step,
            module: None,
            attempt: 1,
            light: false,
            outcome,
            problems: Vec::new(),
            usage: Usage {
                input: 100,
                cached: 40,
                output: 20,
                thinking: 30,
            },
        }
    }

    #[test]
    fn requests_add_up_by_part_and_day_and_waste() {
        let dir = tempfile::tempdir().unwrap();
        let day = "2026-12-22";
        append(
            dir.path(),
            entry(AiStepKind::Tasks, Outcome::Mistakes, "2026-12-21T10:00:00Z"),
        )
        .unwrap();
        append(
            dir.path(),
            entry(AiStepKind::Tasks, Outcome::Saved, "2026-12-22T10:00:00Z"),
        )
        .unwrap();
        append(
            dir.path(),
            entry(AiStepKind::Lesson, Outcome::Saved, "2026-12-22T11:00:00Z"),
        )
        .unwrap();
        let v = view(dir.path(), day);
        assert_eq!(v.requests, 3);
        assert_eq!(v.usage.total(), 450);
        assert_eq!(v.usage.cached, 120);
        assert_eq!(v.wasted.total(), 150);
        assert_eq!((v.today_requests, v.today.total()), (2, 300));
        assert_eq!(
            v.by_part
                .iter()
                .map(|p| (p.step, p.requests))
                .collect::<Vec<_>>(),
            [(AiStepKind::Tasks, 2), (AiStepKind::Lesson, 1)]
        );
    }

    #[test]
    fn a_broken_record_starts_afresh_and_a_missing_one_is_empty() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(view(dir.path(), "2026-12-22"), UsageView::default());
        std::fs::create_dir_all(dir.path().join("authoring")).unwrap();
        std::fs::write(dir.path().join(USAGE), "not json").unwrap();
        append(
            dir.path(),
            entry(AiStepKind::Cards, Outcome::Lost, "2026-12-22T10:00:00Z"),
        )
        .unwrap();
        assert_eq!(view(dir.path(), "2026-12-22").requests, 1);
    }

    #[test]
    fn an_approval_request_carries_only_totals_and_they_read_back() {
        let mut view = UsageView::default();
        assert!(request_note(&view).contains("not recorded"));
        assert_eq!(read_note(&request_note(&view)), None);
        let used = |input, output, thinking| Usage {
            input,
            cached: 0,
            output,
            thinking,
        };
        view.requests = 9;
        view.usage = used(302_456, 47_011, 47_816);
        view.wasted = used(90_000, 5_000, 4_283);
        view.by_part = vec![PartUsage {
            step: AiStepKind::Lesson,
            requests: 5,
            usage: used(160_000, 20_000, 30_000),
        }];
        let note = request_note(&view);
        assert!(
            note.starts_with("AI use: 397,283 tokens in 9 requests, 25% of them"),
            "{note}"
        );
        let body = format!("**Shop**, version 1.0.0\n\n{note}\n\nSent with KGPractica Teach.");
        let back = read_note(&body).unwrap();
        assert_eq!(
            (back.requests, back.usage, back.wasted),
            (9, view.usage, 99_283)
        );
        assert_eq!(
            back.by_part,
            [PartTotal {
                step: AiStepKind::Lesson,
                requests: 5,
                tokens: 210_000
            }]
        );
        // Text someone typed is not taken for a summary.
        assert_eq!(
            read_note("<!-- kgpractica-ai-usage {\"requests\": -1} -->"),
            None
        );
        assert_eq!(read_note(&format!("{}{body}", " ".repeat(MAX_BODY))), None);
        assert_eq!(grouped(5), "5");
        assert_eq!(grouped(1_000), "1,000");
    }
}
