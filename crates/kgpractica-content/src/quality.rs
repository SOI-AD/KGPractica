//! The course quality check (ADR-0041): is a valid course also good to learn from? Validation
//! decides whether a course can open; this report is for its author and never blocks learners.

use std::collections::{BTreeSet, HashMap};
use std::fs;
use std::path::Path;
use std::sync::OnceLock;

use regex::Regex;
use serde::Serialize;
use ts_rs::TS;

use crate::blueprint::term;
use crate::diagnostics::ContentDiagnostics;
use crate::limits;
use crate::model::{Activity, CourseModel, Module};
use crate::picture;
use crate::tree;

/// Tasks in which the learner makes or repairs something, rather than choosing an answer.
pub const HANDS_ON: &[&str] = &[
    "code-editor",
    "debugging",
    "practical-task",
    "project-step",
    "sql-query",
    "regex",
    "tdd",
];
pub const LEVELS: std::ops::RangeInclusive<usize> = 8..=12;
pub const QUESTIONS: std::ops::RangeInclusive<usize> = 6..=10;
const SKILLS: std::ops::RangeInclusive<usize> = 6..=12;
const MIN_HANDS_ON_QUESTIONS: usize = 2;
const MIN_VISUALS: usize = 3;
const MIN_HINTS: usize = 2;
pub const LONG_SECTION: usize = 150;
pub const TOO_LONG_SECTION: usize = 250;
/// Names listed in one finding; the rest are counted.
const NAMED: usize = 6;

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum QualityLevel {
    MustFix,
    Advice,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct QualityFinding {
    pub level: QualityLevel,
    pub code: String,
    /// The module it is about; `None` for the whole course.
    pub module_id: Option<String>,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct ModuleQuality {
    pub module_id: String,
    pub title: String,
    pub levels: u32,
    pub hands_on_levels: u32,
    pub visuals: u32,
    pub sections: u32,
    pub longest_section_words: u32,
    pub checkpoint_questions: u32,
    pub reused_questions: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct QualityReport {
    pub findings: Vec<QualityFinding>,
    pub modules: Vec<ModuleQuality>,
}

impl QualityReport {
    pub fn must_fix(&self) -> usize {
        self.findings
            .iter()
            .filter(|f| f.level == QualityLevel::MustFix)
            .count()
    }
}

struct Findings {
    list: Vec<QualityFinding>,
    module: Option<String>,
}

impl Findings {
    fn add(&mut self, level: QualityLevel, code: &str, message: String) {
        self.list.push(QualityFinding {
            level,
            code: code.into(),
            module_id: self.module.clone(),
            message,
        });
    }
    fn must(&mut self, code: &str, message: impl Into<String>) {
        self.add(QualityLevel::MustFix, code, message.into());
    }
    fn advise(&mut self, code: &str, message: impl Into<String>) {
        self.add(QualityLevel::Advice, code, message.into());
    }
}

/// `3 tasks: a, b, c`, with the rest counted when there are many.
fn named(count_of: &str, names: &[&str]) -> String {
    let plural = if names.len() == 1 { "" } else { "s" };
    let shown = names[..names.len().min(NAMED)].join(", ");
    let rest = names.len().saturating_sub(NAMED);
    let more = if rest > 0 {
        format!(" and {rest} more")
    } else {
        String::new()
    };
    format!("{} {count_of}{plural} ({shown}{more})", names.len())
}

struct Section {
    title: String,
    words: usize,
    /// Something to do or watch: a visual, a trace, or Python code that can be run.
    active: bool,
}

/// The lesson as the learner sees it, one level-2 heading at a time (ADR-0039). Code, directives
/// and tables are not counted as reading.
fn sections(markdown: &str) -> Vec<Section> {
    let mut out: Vec<Section> = Vec::new();
    let mut intro = 0;
    let mut intro_active = false;
    let mut fence: Option<String> = None;
    for line in markdown.lines() {
        let text = line.trim();
        if let Some(open) = &fence {
            if text.starts_with(open.as_str()) && text.trim_start_matches(['`', '~']).is_empty() {
                fence = None;
            }
            continue;
        }
        let mut active = false;
        let mut words = 0;
        if text.starts_with("```") || text.starts_with("~~~") {
            let info = text.trim_start_matches(['`', '~']);
            fence = Some(text[..text.len() - info.len()].to_owned());
            active = is_active_code(info);
        } else if let Some(title) = line.strip_prefix("## ") {
            out.push(Section {
                title: title.trim().to_owned(),
                words: std::mem::take(&mut intro),
                active: std::mem::take(&mut intro_active),
            });
            continue;
        } else if text.starts_with(":::") {
            active = is_visual_directive(text);
        } else if !text.starts_with('|') {
            words = text.split_whitespace().count();
        }
        match out.last_mut() {
            Some(section) => {
                section.words += words;
                section.active |= active;
            }
            None => {
                intro += words;
                intro_active |= active;
            }
        }
    }
    out
}

fn is_visual_directive(line: &str) -> bool {
    [
        ":::interactive",
        ":::animation",
        ":::video{",
        ":::video-embed",
    ]
    .iter()
    .any(|d| line.starts_with(d))
}

fn is_active_code(info: &str) -> bool {
    let mut words = info.split_whitespace();
    let lang = words.next().unwrap_or_default();
    let rest: Vec<&str> = words.collect();
    rest.contains(&"trace") || (matches!(lang, "python" | "py") && !rest.contains(&"no-run"))
}

/// Visuals in a Markdown text: diagrams, traces, animations, videos and interactive blocks.
fn visuals(markdown: &str) -> usize {
    markdown
        .lines()
        .map(str::trim)
        .filter(|line| {
            is_visual_directive(line)
                || line.strip_prefix("```").is_some_and(|info| {
                    info.starts_with("mermaid") || info.split_whitespace().any(|w| w == "trace")
                })
        })
        .count()
}

/// Visuals that show the thing itself moving or changing. The others are cards, lists and code.
const ALIVE: &[&str] = &["picture", "lab", "points", "dsa", "regex"];

/// A module needs something to be curious about, not only labelled boxes (ADR-0055).
fn looks<'a>(texts: impl Iterator<Item = &'a str> + Clone, f: &mut Findings) {
    let total: usize = texts.clone().map(visuals).sum();
    let of = |line: &str, kind: &str| line.contains(&format!("type=\"{kind}\""));
    let lines = || {
        texts
            .clone()
            .flat_map(str::lines)
            .map(str::trim)
            .filter(|l| visuals(l) > 0)
    };
    if !lines().any(|l| of(l, "picture")) {
        f.advise(
            "no_living_picture",
            "It has no living picture. Start the lesson with one that draws the real thing.",
        );
    }
    let still = lines()
        .filter(|l| {
            (l.starts_with(":::interactive") && !ALIVE.iter().any(|k| of(l, k)))
                || l.starts_with("```mermaid")
        })
        .count();
    if total >= MIN_VISUALS && still * 3 > total * 2 {
        f.advise(
            "mostly_boxes",
            format!("{still} of its {total} visuals are cards, arrows or text. Draw more of them."),
        );
    }
}

/// Living pictures that open but do not work as a student would expect.
fn pictures(dir: &Path, f: &mut Findings) {
    let Ok(entries) = fs::read_dir(dir.join("visualizations")) else {
        return;
    };
    let mut paths: Vec<_> = entries.flatten().map(|e| e.path()).collect();
    paths.sort();
    for path in paths {
        let value = fs::read_to_string(&path)
            .ok()
            .and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok());
        let Some(value) = value.filter(|v| v.get("shapes").is_some()) else {
            continue;
        };
        let name = path.file_stem().unwrap_or_default().to_string_lossy();
        for problem in picture::review(&value) {
            f.must(
                "picture_does_not_work",
                format!("In the picture `{name}`, {problem}."),
            );
        }
    }
}

/// Checks a course that already passed validation.
pub fn check(model: &CourseModel) -> QualityReport {
    let mut findings = Findings {
        list: Vec::new(),
        module: None,
    };
    course(model, &mut findings);
    explained_twice(model, &mut findings);
    let modules = model
        .modules
        .iter()
        .map(|m| {
            findings.module = Some(m.descriptor.id.clone());
            pictures(&model.root.join(&m.dir), &mut findings);
            module(m, model.course.project.is_some(), &mut findings)
        })
        .collect();
    findings.module = None;
    files(&model.root, &mut findings);
    findings.list.sort_by_key(|f| f.level);
    QualityReport {
        findings: findings.list,
        modules,
    }
}

fn course(model: &CourseModel, f: &mut Findings) {
    let course = &model.course;
    if course.outcome.is_none() {
        f.advise(
            "no_outcome",
            "Say what the learner can do after the course (`outcome`).",
        );
    }
    if !SKILLS.contains(&course.skills.len()) {
        f.advise(
            "skill_count",
            format!(
                "The course lists {} skills; aim for {} to {}.",
                course.skills.len(),
                SKILLS.start(),
                SKILLS.end()
            ),
        );
    }
    if course.placement.is_none() {
        f.advise("no_placement", "There is no placement test.");
    }
    if course.project.is_none() {
        f.advise(
            "no_project",
            "There is no project that grows through the course.",
        );
    }
    if !model.manifest.protect_submissions || model.manifest.trainer_recipients.is_empty() {
        f.advise(
            "submissions_not_encrypted",
            "Student work is not encrypted. Turn on `protect_submissions` with a trainer's key.",
        );
    }
    let practised: BTreeSet<&str> = model
        .modules
        .iter()
        .flat_map(|m| &m.levels)
        .filter_map(|l| l.primary_skill.as_deref())
        .collect();
    // When no level names a skill, each module says so; do not repeat it for every skill.
    if !practised.is_empty() {
        let missing: Vec<&str> = course
            .skills
            .iter()
            .map(|s| s.id.as_str())
            .filter(|id| !practised.contains(id))
            .collect();
        if !missing.is_empty() {
            f.advise(
                "skill_not_practised",
                format!("No level practises {}.", named("skill", &missing)),
            );
        }
    }
}

/// The words that a lesson explains, in order: lessons write them in bold (ADR-0057).
pub fn explained(markdown: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let mut code = false;
    for line in markdown.lines() {
        if line.trim_start().starts_with("```") {
            code = !code;
        } else if !code {
            let parts: Vec<&str> = line.split("**").collect();
            // The last part has no closing `**`.
            for word in parts[..parts.len() - 1].iter().skip(1).step_by(2) {
                let word = word.trim().trim_end_matches(['.', ':', ',']);
                if (2..=40).contains(&word.chars().count())
                    && !out.iter().any(|w| term(w) == term(word))
                {
                    out.push(word.to_owned());
                }
            }
        }
    }
    out
}

fn explained_twice(model: &CourseModel, f: &mut Findings) {
    let mut first: HashMap<String, &str> = HashMap::new();
    for m in &model.modules {
        let mut again: Vec<String> = Vec::new();
        for word in explained(&m.lesson_markdown) {
            match first.get(&term(&word)) {
                Some(title) => again.push(format!("“{word}” (in “{title}”)")),
                None => {
                    first.insert(term(&word), &m.descriptor.title);
                }
            }
        }
        if !again.is_empty() {
            f.module = Some(m.descriptor.id.clone());
            let again: Vec<&str> = again.iter().map(String::as_str).collect();
            f.advise(
                "explained_twice",
                format!(
                    "The lesson explains {} that an earlier module already explained. Use them without explaining them again.",
                    named("word", &again)
                ),
            );
        }
    }
    f.module = None;
}

fn hands_on(activity: Option<&Activity>) -> bool {
    activity.is_some_and(|a| HANDS_ON.contains(&a.kind.as_str()))
}

fn count(n: usize) -> u32 {
    u32::try_from(n).unwrap_or(u32::MAX)
}

fn module(m: &Module, has_project: bool, f: &mut Findings) -> ModuleQuality {
    let find = |id: &str| m.activities.iter().find(|a| a.id == id);
    let levels = m.levels.len();
    let doing = m
        .levels
        .iter()
        .filter(|l| hands_on(find(&l.activity)))
        .count();
    if !LEVELS.contains(&levels) {
        f.advise(
            "level_count",
            format!(
                "It has {levels} levels; aim for {} to {}.",
                LEVELS.start(),
                LEVELS.end()
            ),
        );
    }
    if doing * 3 < levels * 2 {
        f.advise(
            "few_hands_on",
            format!("{doing} of {levels} levels are hands-on; aim for two thirds."),
        );
    }
    if m.levels.first().is_some_and(|l| l.story.is_none()) {
        f.advise(
            "no_story",
            "The first level does not open with a real situation (`story`).",
        );
    }
    let unrated: Vec<&str> = m
        .levels
        .iter()
        .filter(|l| l.primary_skill.is_none() || l.practice_rating.is_none())
        .map(|l| l.activity.as_str())
        .collect();
    if !unrated.is_empty() {
        f.advise(
            "no_adaptive_practice",
            format!(
                "{} without a skill or difficulty, so the app cannot suggest practice.",
                named("level", &unrated)
            ),
        );
    }
    if has_project && !m.activities.iter().any(|a| a.kind == "project-step") {
        f.advise("no_project_step", "It has no project step.");
    }
    let unprepared: Vec<&str> = m
        .levels
        .iter()
        .filter(|l| l.learn_file.is_none())
        .map(|l| l.activity.as_str())
        .filter(|id| {
            m.activities
                .iter()
                .any(|a| a.id == *id && a.kind == "project-step")
        })
        .collect();
    if !unprepared.is_empty() {
        f.advise(
            "no_card_before_project",
            format!(
                "{} without a learn card. Show what it needs on a small example first.",
                named("project step", &unprepared)
            ),
        );
    }
    tasks(m, f);

    let texts = || {
        std::iter::once(m.lesson_markdown.as_str())
            .chain(m.levels.iter().filter_map(|l| l.learn_markdown.as_deref()))
    };
    looks(texts(), f);
    let visuals = visuals(&m.lesson_markdown)
        + m.levels
            .iter()
            .filter_map(|l| l.learn_markdown.as_deref())
            .map(visuals)
            .sum::<usize>();
    if visuals < MIN_VISUALS {
        f.advise(
            "few_visuals",
            format!("It has {visuals} visuals; aim for at least {MIN_VISUALS}."),
        );
    }
    let sections = lesson(m, f);
    let (questions, reused) = checkpoint(m, f);
    ModuleQuality {
        module_id: m.descriptor.id.clone(),
        title: m.descriptor.title.clone(),
        levels: count(levels),
        hands_on_levels: count(doing),
        visuals: count(visuals),
        sections: count(sections.len()),
        longest_section_words: count(sections.iter().map(|s| s.words).max().unwrap_or_default()),
        checkpoint_questions: count(questions),
        reused_questions: count(reused),
    }
}

fn tasks(m: &Module, f: &mut Findings) {
    let ids = |test: &dyn Fn(&Activity) -> bool| -> Vec<&str> {
        m.activities
            .iter()
            .filter(|a| test(a))
            .map(|a| a.id.as_str())
            .collect()
    };
    let hints = |a: &Activity| a.data["hints"].as_array().map_or(0, Vec::len);
    let unexplained = ids(&|a| a.data["explanation"].as_str().is_none_or(str::is_empty));
    if !unexplained.is_empty() {
        f.advise(
            "no_explanation",
            format!(
                "{} without an explanation of the answer.",
                named("task", &unexplained)
            ),
        );
    }
    let none = ids(&|a| hints(a) == 0);
    if !none.is_empty() {
        f.advise(
            "no_hints",
            format!("{} without hints.", named("task", &none)),
        );
    }
    let few = ids(&|a| hints(a) > 0 && hints(a) < MIN_HINTS);
    if !few.is_empty() {
        f.advise(
            "few_hints",
            format!(
                "{} with only one hint; aim for 2 to 3.",
                named("task", &few)
            ),
        );
    }
}

fn lesson(m: &Module, f: &mut Findings) -> Vec<Section> {
    let sections = sections(&m.lesson_markdown);
    if sections.is_empty() {
        f.must(
            "no_sections",
            "The lesson has no `##` headings, so it cannot be read one section at a time.",
        );
    }
    let pick = |test: &dyn Fn(&Section) -> bool| -> Vec<&str> {
        sections
            .iter()
            .filter(|s| test(s))
            .map(|s| s.title.as_str())
            .collect()
    };
    let too_long = pick(&|s| s.words > TOO_LONG_SECTION);
    if !too_long.is_empty() {
        f.must(
            "section_too_long",
            format!(
                "{} over {TOO_LONG_SECTION} words. Split the text or turn part of it into a panel.",
                named("lesson section", &too_long)
            ),
        );
    }
    let long = pick(&|s| s.words > LONG_SECTION && s.words <= TOO_LONG_SECTION);
    if !long.is_empty() {
        f.advise(
            "section_long",
            format!(
                "{} over {LONG_SECTION} words.",
                named("lesson section", &long)
            ),
        );
    }
    let passive = pick(&|s| !s.active);
    if !passive.is_empty() {
        f.advise(
            "nothing_to_do",
            format!("{} with nothing to try.", named("lesson section", &passive)),
        );
    }
    sections
}

/// Returns how many questions there are, and how many the learner already met in a level.
fn checkpoint(m: &Module, f: &mut Findings) -> (usize, usize) {
    let practised: BTreeSet<&str> = m.levels.iter().map(|l| l.activity.as_str()).collect();
    let questions: Vec<&str> = m
        .assessment
        .questions
        .iter()
        .map(|q| q.activity_id.as_str())
        .collect();
    let reused: Vec<&str> = questions
        .iter()
        .copied()
        .filter(|q| practised.contains(q))
        .collect();
    if !reused.is_empty() {
        f.must(
            "reused_questions",
            format!(
                "The checkpoint repeats {} from the levels. Write new questions.",
                named("task", &reused)
            ),
        );
    }
    if !QUESTIONS.contains(&questions.len()) {
        f.advise(
            "question_count",
            format!(
                "The checkpoint has {} questions; aim for {} to {}.",
                questions.len(),
                QUESTIONS.start(),
                QUESTIONS.end()
            ),
        );
    }
    let doing = questions
        .iter()
        .filter(|id| hands_on(m.activities.iter().find(|a| a.id == **id)))
        .count();
    if doing < MIN_HANDS_ON_QUESTIONS {
        f.advise(
            "few_hands_on_questions",
            format!("{doing} checkpoint questions are hands-on; aim for {MIN_HANDS_ON_QUESTIONS}."),
        );
    }
    if m.assessment.time_limit_minutes.is_none() {
        f.advise("no_time_limit", "The checkpoint has no time limit.");
    }
    (questions.len(), reused.len())
}

/// Things that must never be published, looked for in every text file of the course.
fn files(root: &Path, f: &mut Findings) {
    static SECRET: OnceLock<Regex> = OnceLock::new();
    static LEFTOVER: OnceLock<Regex> = OnceLock::new();
    let secret = SECRET.get_or_init(|| {
        Regex::new(
            r"(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|sk-[A-Za-z0-9_-]{24,}|AIza[A-Za-z0-9_-]{30,}|AKIA[A-Z0-9]{16}|-----BEGIN [A-Z ]*PRIVATE KEY-----)",
        )
        .expect("valid regex")
    });
    let leftover = LEFTOVER
        .get_or_init(|| Regex::new(r"(?i:\blorem ipsum\b)|\bREPLACE_ME\b").expect("valid regex"));
    for name in ["README.md", "CHANGELOG.md"] {
        if !root.join(name).is_file() {
            f.advise("missing_file", format!("There is no {name}."));
        }
    }
    // Validation already reported what the scan complains about; only the file list is needed.
    let mut names: Vec<(String, u64)> = tree::scan(root, &mut ContentDiagnostics::default())
        .files
        .into_iter()
        .collect();
    names.sort();
    for (rel, size) in names {
        if size > limits::MAX_JSON_BYTES {
            continue;
        }
        let Ok(text) = fs::read_to_string(root.join(&rel)) else {
            continue; // Pictures and videos are not text.
        };
        if let Some(found) = secret.find(&text) {
            let line = text[..found.start()].lines().count().max(1);
            // The secret itself is never repeated.
            f.must(
                "secret",
                format!(
                    "{rel} (near line {line}) looks like it holds a password or key. Remove it."
                ),
            );
        }
        if leftover.is_match(&text) {
            f.must(
                "template_text",
                format!("{rel} still has sample text to replace."),
            );
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sections_count_reading_and_activity() {
        let text = "Two words\n\n## One\n\nThree more words\n\n```text\n## not a heading\n```\n\n## Two\n\n| a | b |\n\n:::interactive{type=\"lab\" id=\"x\"}\n:::\n\n## Three\n\n```python\nx = 1\n```\n\n## Four\n\n```python no-run\nx\n```\n";
        let got: Vec<(String, usize, bool)> = sections(text)
            .into_iter()
            .map(|s| (s.title, s.words, s.active))
            .collect();
        assert_eq!(
            got,
            [
                ("One".into(), 5, false),
                ("Two".into(), 0, true),
                ("Three".into(), 0, true),
                ("Four".into(), 0, false),
            ]
        );
        assert_eq!(visuals(text), 1);
        assert_eq!(visuals("```mermaid\n```\n```python trace\n```"), 2);
    }

    #[test]
    fn words_in_bold_are_what_a_lesson_explains() {
        let lesson = "# A\n\nA **pixel** is a dot. **Pixels** and **Frames:** too.\n\n```python\na = 2 **b** 3\n```\n\nOne ** two";
        assert_eq!(explained(lesson), ["pixel", "Frames"]);
    }

    #[test]
    fn long_lists_are_shortened() {
        assert_eq!(named("task", &["a"]), "1 task (a)");
        assert_eq!(
            named("task", &["a", "b", "c", "d", "e", "f", "g", "h"]),
            "8 tasks (a, b, c, d, e, f and 2 more)"
        );
    }
}
