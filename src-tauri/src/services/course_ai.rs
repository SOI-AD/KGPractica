//! Writing a course with AI inside Teach (ADR-0037, ADR-0045). One job at a time works through the
//! template's small steps. Each answer passes the app's own check before it is saved, so work can
//! stop anywhere (a used-up limit, no connection, the teacher) and continue from the files.

mod assemble;
pub mod gemini;
pub mod pictures;
mod steps;
#[cfg(test)]
mod tests;
pub mod usage;

use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use kgpractica_content::blueprint::Blueprint;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::error::{AppError, AppResult, ErrorCode};
use crate::services::authoring::{TEMPLATE, template};
use steps::{Course, Files, Step};
use usage::{Outcome, Usage};

/// The first answer and two corrections. More rarely helps and uses up a free plan.
const ATTEMPTS: usize = 3;
const MAX_WAITS: usize = 8;
const MAX_BRIEF: usize = 200 * 1024;
const MAX_REQUEST: usize = 8 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AiError {
    BadKey,
    /// The key may not use the service, for example in this country or project.
    Refused,
    /// The model does not exist or is not part of the key's plan.
    NoModel,
    NoCredit,
    DayLimit,
    /// Try again after this many seconds.
    Busy(u64),
    TooLong,
    Blocked,
    Network,
    Stopped,
    Other,
}

impl AiError {
    pub fn message(self) -> &'static str {
        match self {
            Self::BadKey => "Google did not accept this key. Copy it again or make a new one.",
            Self::Refused => {
                "Google does not let this key use Gemini. Check the key’s project in Google AI Studio."
            }
            Self::NoModel => "This key cannot use the chosen model. Choose another model.",
            Self::NoCredit => "This key has no credit left. Add credit, or choose another key.",
            Self::DayLimit => {
                "Today’s limit for this model is used up. It starts again at midnight Pacific time."
            }
            Self::Busy(_) => "Gemini is too busy at the moment. Try again in a few minutes.",
            Self::TooLong => {
                "The answer was too long for this model. Try again, or choose another model."
            }
            Self::Blocked => {
                "Gemini refused to write this part. Change the lesson plan or the request and try again."
            }
            Self::Network => "The connection to Gemini was lost. Check your internet and continue.",
            Self::Stopped => "Stopped.",
            Self::Other => "Gemini gave an answer that KGPractica could not use. Try again.",
        }
    }
}

impl From<AiError> for AppError {
    fn from(e: AiError) -> Self {
        let code = match e {
            AiError::Network | AiError::Busy(_) => ErrorCode::Network,
            AiError::BadKey | AiError::Refused | AiError::NoCredit => ErrorCode::NotConnected,
            _ => ErrorCode::InvalidArgument,
        };
        AppError::new(code, e.message())
    }
}

/// What has come back from the AI so far, for the progress shown to the teacher.
#[derive(Debug, Clone, Copy, Default)]
pub struct Heard<'a> {
    /// Characters of the answer so far.
    pub letters: usize,
    /// A summary of the model's thinking, when the service sends one with this piece.
    pub thought: Option<&'a str>,
    /// Files the answer has begun so far, and the latest one's path.
    pub files: usize,
    pub file: Option<&'a str>,
    /// The tokens of the request so far, when the service says.
    pub usage: Option<Usage>,
}

/// An AI service that answers one request with text.
pub trait Ai {
    /// `progress` runs for each piece that arrives; `false` stops the request.
    /// `light` asks a thinking model to think less, for steps that mostly write prose.
    /// `images` are PNG files in base64, shown after the prompt.
    fn ask(
        &self,
        system: &str,
        prompt: &str,
        light: bool,
        images: &[String],
        progress: &mut dyn FnMut(Heard<'_>) -> bool,
    ) -> Result<String, AiError>;

    /// The model's name, for the record of tokens.
    fn model(&self) -> &str {
        ""
    }
}

/// What the teacher asked for.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "kind", rename_all = "snake_case")]
#[ts(export)]
pub enum AiWork {
    Outline,
    ChangeOutline {
        request: String,
    },
    NextModule,
    Rest,
    ChangeModule {
        module: String,
        request: String,
    },
    /// The same request for every module that is written, one after another.
    ChangeAll {
        request: String,
        /// The last module that is done, so that trying again goes on after it.
        #[serde(default)]
        after: Option<String>,
    },
    /// Extra exercises for weak skills (ADR-0058): writes what is missing, and corrects the ones
    /// in `solutions`, whose answer did not work.
    Practice {
        #[serde(default)]
        solutions: Vec<FailedSolution>,
        /// How often KGPractica has already asked for corrections by itself.
        #[serde(default)]
        round: u32,
    },
    /// `solutions` are the tasks whose model solution failed; the rest is found again here.
    Fix {
        #[serde(default)]
        solutions: Vec<FailedSolution>,
    },
}

/// Found by running a solution (ADR-0051).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct FailedSolution {
    pub module: String,
    #[serde(default)]
    pub task: String,
    pub message: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum AiStepKind {
    Outline,
    Tasks,
    Lesson,
    /// Looking at the drawings of its own pictures.
    Look,
    Cards,
    Assemble,
    Fix,
    Change,
    Practice,
}

/// What the teacher can do about a failed job.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum AiFailure {
    /// Wait for the day's limit to start again, or choose another model.
    DayLimit,
    /// Choose another model.
    Model,
    /// Fix the key.
    Key,
    /// The AI made mistakes it could not correct: try again, or choose another model.
    Mistakes,
    /// Try again.
    Other,
}

/// What the main window shows on the taskbar.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Signal {
    /// `done` of `total` parts are finished.
    Part { done: u32, total: u32 },
    /// Waiting for the limit per minute.
    Paused,
    /// The job ended; `notice` when the teacher should look.
    Ended { notice: bool },
}

/// One part of a job.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct AiPart {
    pub step: AiStepKind,
    /// The title of its module.
    pub module: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum AiJobState {
    Running,
    Done,
    Stopped,
    Failed,
}

#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
pub struct AiProgress {
    pub draft: String,
    pub state: AiJobState,
    pub step: AiStepKind,
    /// The title of the module being written.
    pub module: Option<String>,
    /// Letters received for this step so far.
    pub received: u32,
    /// Pieces of any kind received for this step so far. It grows while the AI still thinks, so
    /// the teacher can see that it is working.
    pub heard: u32,
    /// The heading of the AI's latest thinking, as plain text: untrusted, never markup.
    pub thought: Option<String>,
    /// Files the answer has begun in this step, and the name of the latest one.
    pub files: u32,
    pub file: Option<String>,
    /// Every part of this job in order, and the one being written (0-based).
    pub parts: Vec<AiPart>,
    pub part: u32,
    /// Milliseconds since 1970 when the job and this part began, and when anything last arrived.
    #[ts(type = "number")]
    pub job_started: u64,
    #[ts(type = "number")]
    pub part_started: u64,
    #[ts(type = "number")]
    pub last_heard: u64,
    /// Problems the check found in the AI's last try; the next try corrects them.
    pub problems: u32,
    /// The teacher asked to stop once this part is saved.
    pub stop_after_part: bool,
    /// Tokens and requests of this job so far.
    pub usage: Usage,
    pub requests: u32,
    /// The attempt at this step: from 2 on, the AI is correcting its mistakes.
    pub attempt: u32,
    /// Seconds until the next request, while the per-minute limit is used up.
    pub waiting: Option<u32>,
    /// Steps saved by this job.
    pub saved: u32,
    /// Why it failed, in words for the teacher.
    pub message: Option<String>,
    /// What the AI wants the teacher to check.
    pub notes: Vec<String>,
    /// What was asked, so that it can be tried again.
    pub work: AiWork,
    /// Set when the job failed.
    pub failure: Option<AiFailure>,
    /// The first mistakes the AI could not correct, for those who want to read them.
    pub details: Vec<String>,
}

/// The one running or last job. Lives as long as the app; the files hold all lasting state.
#[derive(Default)]
pub struct Writer {
    progress: Mutex<Option<AiProgress>>,
    stop: AtomicBool,
    /// Stop before the next part begins.
    stop_after: AtomicBool,
    /// Shows the job on the taskbar; set once when the app starts.
    signal: OnceLock<Box<dyn Fn(Signal) + Send + Sync>>,
}

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX))
}

impl Writer {
    pub fn progress(&self) -> Option<AiProgress> {
        self.progress.lock().ok().and_then(|p| p.clone())
    }

    pub fn stop(&self) {
        self.stop.store(true, Ordering::SeqCst);
    }

    /// Lets the part being written finish and be saved, then stops.
    pub fn stop_after_part(&self) {
        self.stop_after.store(true, Ordering::SeqCst);
        self.update(|p| p.stop_after_part = true);
    }

    /// Where the job's progress goes outside the window.
    pub fn on_signal(&self, show: Box<dyn Fn(Signal) + Send + Sync>) {
        let _ = self.signal.set(show);
    }

    fn signal(&self, signal: Signal) {
        if let Some(show) = self.signal.get() {
            show(signal);
        }
    }

    /// Signals the part being written.
    fn signal_part(&self) {
        if let Some(p) = self.progress() {
            let total = u32::try_from(p.parts.len()).unwrap_or(u32::MAX);
            self.signal(Signal::Part {
                done: p.part,
                total,
            });
        }
    }

    pub fn is_running(&self) -> bool {
        self.progress()
            .is_some_and(|p| p.state == AiJobState::Running)
    }

    fn begin(&self, draft: &str, work: &AiWork) -> AppResult<()> {
        let mut progress = self
            .progress
            .lock()
            .map_err(|_| AppError::new(ErrorCode::Internal, "the AI job is unavailable"))?;
        if progress
            .as_ref()
            .is_some_and(|p| p.state == AiJobState::Running)
        {
            return Err(AppError::new(
                ErrorCode::InvalidArgument,
                "The AI is already writing. Wait until it is done, or stop it.",
            ));
        }
        self.stop.store(false, Ordering::SeqCst);
        self.stop_after.store(false, Ordering::SeqCst);
        *progress = Some(AiProgress {
            draft: draft.to_owned(),
            state: AiJobState::Running,
            step: AiStepKind::Outline,
            module: None,
            received: 0,
            heard: 0,
            thought: None,
            files: 0,
            file: None,
            parts: Vec::new(),
            part: 0,
            job_started: now_ms(),
            part_started: now_ms(),
            last_heard: now_ms(),
            problems: 0,
            stop_after_part: false,
            usage: Usage::default(),
            requests: 0,
            attempt: 1,
            waiting: None,
            saved: 0,
            message: None,
            notes: Vec::new(),
            work: work.clone(),
            failure: None,
            details: Vec::new(),
        });
        Ok(())
    }

    fn update(&self, change: impl FnOnce(&mut AiProgress)) {
        if let Ok(mut progress) = self.progress.lock()
            && let Some(p) = progress.as_mut()
        {
            change(p);
        }
    }

    fn stopped(&self) -> bool {
        self.stop.load(Ordering::SeqCst)
    }
}

/// Why a job ended early.
enum End {
    Ai(AiError),
    App(AppError),
    /// The AI's answer still had these mistakes after every correction.
    Mistakes(Vec<String>),
}

impl From<AiError> for End {
    fn from(e: AiError) -> Self {
        Self::Ai(e)
    }
}

impl From<AppError> for End {
    fn from(e: AppError) -> Self {
        Self::App(e)
    }
}

/// Starts a job in the background. `connect` reaches the AI service, so a missing network is
/// reported like any other problem of the job.
pub fn start(
    writer: &Arc<Writer>,
    draft: &str,
    folder: &Path,
    staging: &Path,
    work: AiWork,
    connect: impl FnOnce() -> Result<Box<dyn Ai>, AiError> + Send + 'static,
) -> AppResult<()> {
    let request = match &work {
        AiWork::ChangeOutline { request }
        | AiWork::ChangeModule { request, .. }
        | AiWork::ChangeAll { request, .. } => Some(request),
        _ => None,
    };
    if request.is_some_and(|r| r.trim().is_empty() || r.len() > MAX_REQUEST) {
        return Err(AppError::new(
            ErrorCode::InvalidArgument,
            "Say what to change, in at most 8,000 letters.",
        ));
    }
    writer.begin(draft, &work)?;
    let (writer, folder, staging) = (Arc::clone(writer), folder.to_owned(), staging.to_owned());
    std::thread::spawn(move || {
        // Even a bug must not leave the job "running" for ever.
        let ended = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            let ai = connect()?;
            let course = Course {
                folder: &folder,
                staging: &staging,
            };
            run(&writer, &*ai, &course, &work, Duration::from_secs(1))
        }))
        .unwrap_or(Err(End::Ai(AiError::Other)));
        finish(&writer, ended);
    });
    Ok(())
}

fn finish(writer: &Writer, ended: Result<(), End>) {
    let failed = |failure, message: String| (AiJobState::Failed, Some(failure), Some(message));
    let mut details = Vec::new();
    let (state, failure, message) = match ended {
        Ok(()) => (AiJobState::Done, None, None),
        Err(End::Ai(AiError::Stopped)) => (AiJobState::Stopped, None, None),
        Err(End::Ai(e)) => {
            let failure = match e {
                AiError::DayLimit => AiFailure::DayLimit,
                AiError::NoModel | AiError::TooLong | AiError::NoCredit => AiFailure::Model,
                AiError::BadKey | AiError::Refused => AiFailure::Key,
                _ => AiFailure::Other,
            };
            failed(failure, e.message().to_owned())
        }
        Err(End::App(e)) => failed(AiFailure::Other, e.message),
        Err(End::Mistakes(shown)) => {
            details = shown;
            failed(
                AiFailure::Mistakes,
                "The AI made mistakes in this part that it could not correct, so this part was not saved.".to_owned(),
            )
        }
    };
    crate::logging::info("course_ai", &format!("a writing job ended: {state:?}"));
    writer.update(|p| {
        p.state = state;
        p.failure = failure;
        p.message = message;
        p.details = details;
        p.waiting = None;
    });
    writer.signal(Signal::Ended {
        notice: state != AiJobState::Stopped,
    });
}

fn run(
    writer: &Writer,
    ai: &dyn Ai,
    course: &Course,
    work: &AiWork,
    second: Duration,
) -> Result<(), End> {
    let job = Job {
        writer,
        ai,
        course,
        second,
    };
    let outline = course.outline();
    if matches!(work, AiWork::Outline) {
        if outline.is_ok_and(|o| o.is_some()) {
            return Err(refuse("There is already an outline. Ask for a change instead.").into());
        }
        return job.all(&[Step::Outline], None);
    }
    let plan = outline?.ok_or_else(|| refuse("Write the outline first."))?;
    let remaining = course.remaining(&plan);
    match work {
        AiWork::Outline => Ok(()),
        AiWork::ChangeOutline { request } => {
            // Modules are written from the outline, so it is fixed once the first one is started.
            if remaining.len() < plan.modules.len() * 3 {
                return Err(refuse(
                    "The outline can only be changed before the first module is written. Ask for a change of a module instead.",
                )
                .into());
            }
            job.all(
                &[Step::ChangeOutline(request.trim().to_owned())],
                Some(&plan),
            )
        }
        AiWork::NextModule | AiWork::Rest => {
            let next = remaining.first().and_then(Step::module);
            let last = plan.modules.len().checked_sub(1);
            let wanted: Vec<Step> = remaining
                .into_iter()
                .filter(|step| {
                    matches!(work, AiWork::Rest)
                        || step.module() == next
                        // The last module completes the course.
                        || (step.module().is_none() && next == last)
                })
                .collect();
            job.all(&wanted, Some(&plan))
        }
        AiWork::ChangeModule { module, request } => {
            let i = plan
                .modules
                .iter()
                .position(|m| m.id == *module)
                .ok_or_else(|| refuse("That module is not in the outline."))?;
            if remaining.iter().any(|s| s.module() == Some(i)) {
                return Err(refuse("That module is not finished yet.").into());
            }
            job.all(&[Step::Change(i, request.trim().to_owned())], Some(&plan))
        }
        AiWork::ChangeAll { request, after } => {
            let from = after
                .as_ref()
                .and_then(|id| plan.modules.iter().position(|m| m.id == *id))
                .map_or(0, |i| i + 1);
            let steps: Vec<Step> = (from..plan.modules.len())
                .filter(|i| !remaining.iter().any(|s| s.module() == Some(*i)))
                .map(|i| Step::ChangeEach(i, request.trim().to_owned()))
                .collect();
            if steps.is_empty() && from == 0 {
                return Err(refuse("No module is finished yet.").into());
            }
            job.all(&steps, Some(&plan))
        }
        AiWork::Practice { solutions, .. } => {
            if !remaining.is_empty() {
                return Err(refuse("Finish writing the course first.").into());
            }
            let mut steps: Vec<Step> = course.practice_to_fix(&plan, solutions);
            if solutions.is_empty() {
                steps = (0..plan.modules.len())
                    .filter(|i| !course.practice_missing(&plan.modules[*i]).is_empty())
                    .map(|i| Step::Practice(i, Vec::new()))
                    .collect();
            }
            job.all(&steps, Some(&plan))
        }
        AiWork::Fix { solutions } => {
            if !remaining.is_empty() {
                return Err(refuse("Finish writing the course first.").into());
            }
            // Often this alone repairs what an edit left behind.
            course.save(&course.refresh_features()?, &stamp())?;
            job.all(&course.to_fix(&plan, solutions), Some(&plan))
        }
    }
}

fn refuse(message: &str) -> AppError {
    AppError::new(ErrorCode::InvalidArgument, message)
}

/// Names the folder that keeps replaced files.
fn stamp() -> String {
    crate::clock::now_rfc3339()
        .chars()
        .take(19)
        .map(|c| if c == ':' || c == 'T' { '-' } else { c })
        .collect()
}

/// Gives a course made by an earlier version today's instructions, before a program reads them.
/// Only in a folder made from the template, and never the teacher's own files.
/// What was there before is kept under `authoring/history/`.
pub fn update_instructions(folder: &Path) -> AppResult<()> {
    const MARKS: [&str; 3] = [
        "AGENTS.md",
        "steps/1-outline.md",
        "references/blueprint.schema.json",
    ];
    if !MARKS.iter().all(|rel| folder.join(rel).is_file()) {
        return Ok(());
    }
    let files: Files = TEMPLATE
        .iter()
        .filter(|(rel, _)| {
            *rel == "AGENTS.md"
                || ["guide/", "steps/", "references/", "scripts/"]
                    .iter()
                    .any(|dir| rel.starts_with(dir))
        })
        .filter_map(|(rel, bytes)| {
            let text = std::str::from_utf8(bytes).ok()?;
            Some(((*rel).to_owned(), text.to_owned()))
        })
        .collect();
    let course = Course {
        folder,
        staging: folder,
    };
    course.save(&files, &stamp())
}

/// Which request, for the record of tokens.
struct Req {
    step: AiStepKind,
    module: Option<String>,
    attempt: u32,
    /// Asked with less thinking.
    light: bool,
    images: Vec<String>,
}

/// How long to wait for the course page to draw the pictures.
const DRAWING_SECONDS: u32 = 25;
/// Pictures shown to the AI in one request.
const MAX_LOOKED_AT: usize = 8;

fn system() -> String {
    format!(
        "{}\n\n# How this works here\n\nYou cannot open or write files. The files that you need are in the message. Give your whole answer as the one JSON object described above.\n",
        template("AGENTS.md")
    )
}

struct Job<'a> {
    writer: &'a Writer,
    ai: &'a dyn Ai,
    course: &'a Course<'a>,
    /// One second; tests make it shorter.
    second: Duration,
}

fn kind(step: &Step) -> AiStepKind {
    match step {
        Step::Outline | Step::ChangeOutline(_) => AiStepKind::Outline,
        Step::Tasks(_) => AiStepKind::Tasks,
        Step::Lesson(_) => AiStepKind::Lesson,
        Step::Cards(_) => AiStepKind::Cards,
        Step::Assemble => AiStepKind::Assemble,
        Step::Fix(..) => AiStepKind::Fix,
        Step::Change(..) | Step::ChangeEach(..) => AiStepKind::Change,
        Step::Practice(..) => AiStepKind::Practice,
    }
}

fn title(step: &Step, plan: Option<&Blueprint>) -> Option<String> {
    step.module()
        .and_then(|i| plan?.modules.get(i))
        .map(|m| m.title.clone())
}

/// The last part of a path the AI is writing, if it looks like a plain file name.
fn file_name(path: &str) -> Option<String> {
    let name = path.rsplit('/').next()?.trim();
    let plain = !name.is_empty()
        && name.len() <= 80
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'));
    plain.then(|| name.to_owned())
}

/// The first line of a thought summary, without Markdown, short enough for one line.
fn headline(thought: &str) -> Option<String> {
    let line = thought.lines().map(str::trim).find(|l| !l.is_empty())?;
    let plain: String = line
        .chars()
        .filter(|c| !matches!(c, '*' | '#' | '_' | '`') && !c.is_control())
        .collect();
    let plain = plain.split_whitespace().collect::<Vec<_>>().join(" ");
    let short: String = plain.chars().take(80).collect();
    (!short.is_empty()).then_some(short)
}

impl Job<'_> {
    /// Writes the steps in order, and shows the teacher the whole list.
    fn all(&self, steps: &[Step], plan: Option<&Blueprint>) -> Result<(), End> {
        self.writer.update(|p| {
            p.parts = steps
                .iter()
                .map(|s| AiPart {
                    step: kind(s),
                    module: title(s, plan),
                })
                .collect();
        });
        for (i, step) in steps.iter().enumerate() {
            if i > 0 && self.writer.stop_after.load(Ordering::SeqCst) {
                return Err(AiError::Stopped.into());
            }
            self.writer.update(|p| {
                p.part = u32::try_from(i).unwrap_or(u32::MAX);
                p.part_started = now_ms();
            });
            self.writer.signal_part();
            if let (Step::ChangeEach(i, _), Some(old)) = (step, plan) {
                // The module before may have changed the outline.
                let now = self.course.outline()?;
                self.step(step, now.as_ref().or(plan))?;
                self.writer.update(|p| {
                    if let AiWork::ChangeAll { after, .. } = &mut p.work {
                        *after = old.modules.get(*i).map(|m| m.id.clone());
                    }
                });
            } else {
                self.step(step, plan)?;
            }
        }
        Ok(())
    }

    /// Writes one step. Nothing is saved until the whole answer is right.
    fn step(&self, step: &Step, plan: Option<&Blueprint>) -> Result<(), End> {
        if self.writer.stopped() {
            return Err(AiError::Stopped.into());
        }
        self.writer.update(|p| {
            p.step = kind(step);
            p.module = title(step, plan);
            p.received = 0;
            p.heard = 0;
            p.thought = None;
            p.files = 0;
            p.file = None;
            p.problems = 0;
        });
        let mut notes = String::new();
        let files = match (step, plan) {
            (Step::Assemble, Some(plan)) => self.course.assemble(plan)?,
            _ => self.write(step, plan, &mut notes)?,
        };
        let stamp = stamp();
        self.course.save(&files, &stamp)?;
        if matches!(step, Step::Fix(..) | Step::Practice(..)) || step.is_change() {
            self.course.save(&self.course.refresh_features()?, &stamp)?;
        }
        self.writer.update(|p| {
            // A change to all modules may leave one as it is.
            p.saved += u32::from(!files.is_empty());
            if !notes.trim().is_empty() {
                p.notes.push(notes);
            }
        });
        if (matches!(step, Step::Lesson(_) | Step::Fix(..)) || step.is_change())
            && let Some(plan) = plan
        {
            self.look(step, plan, &files, &stamp)?;
        }
        Ok(())
    }

    /// Shows the AI the pictures it just wrote, once, and saves its corrections. The part is
    /// already saved, so nothing here can fail it: without drawings or an answer, it stays as is.
    fn look(
        &self,
        step: &Step,
        plan: &Blueprint,
        files: &Files,
        stamp: &str,
    ) -> Result<(), AiError> {
        let folder = self.course.folder;
        let Some(m) = step.module().and_then(|i| plan.modules.get(i)) else {
            return Ok(());
        };
        let dir = format!("course/modules/{}/visualizations/", m.id);
        let mut waiting = pictures::named(files, &dir);
        waiting.truncate(MAX_LOOKED_AT);
        if waiting.is_empty() {
            return Ok(());
        }
        self.writer.update(|p| {
            p.step = AiStepKind::Look;
            p.received = 0;
            p.files = 0;
            p.file = None;
            p.thought = None;
            p.problems = 0;
            p.attempt = 1;
        });
        // The course page draws them within seconds, if it is open.
        let mut shown = Files::new();
        let mut images = Vec::new();
        for _ in 0..DRAWING_SECONDS {
            if self.writer.stopped() {
                return Err(AiError::Stopped);
            }
            let drawn: Vec<_> = waiting
                .iter()
                .filter_map(|(name, rel)| {
                    let text = files.get(rel)?;
                    let image = pictures::drawing(folder, &m.id, name, text)?;
                    Some((rel.clone(), text.clone(), image))
                })
                .collect();
            if drawn.len() == waiting.len() {
                for (rel, text, image) in drawn {
                    shown.insert(rel, text);
                    images.push(image);
                }
                break;
            }
            std::thread::sleep(self.second);
        }
        if images.is_empty() {
            crate::logging::info("course_ai", "the pictures were not drawn in time");
            return Ok(());
        }
        let req = Req {
            step: AiStepKind::Look,
            module: Some(m.title.clone()),
            attempt: 1,
            // Its corrections are small, and they are checked.
            light: true,
            images,
        };
        let (text, used) = match self.ask(&system(), &steps::look_prompt(&shown), &req) {
            Ok(answer) => answer,
            Err(AiError::Stopped) => return Err(AiError::Stopped),
            // The next part meets the same problem, if it lasts, and reports it.
            Err(_) => return Ok(()),
        };
        let mut better = Files::new();
        steps::read_answer(step, Some(plan), &text, &mut better);
        better.retain(|rel, _| shown.contains_key(rel));
        let mut all = files.clone();
        all.extend(better.clone());
        let good = !better.is_empty()
            && self
                .course
                .problems(step, Some(plan), &all)
                .is_ok_and(|p| p.is_empty())
            && self.course.save(&better, &format!("{stamp}-look")).is_ok();
        let outcome = if good || better.is_empty() {
            Outcome::Saved
        } else {
            Outcome::Mistakes
        };
        self.record(&req, outcome, used, &[]);
        if good {
            self.writer.update(|p| p.saved += 1);
        }
        Ok(())
    }

    fn write(
        &self,
        step: &Step,
        plan: Option<&Blueprint>,
        notes: &mut String,
    ) -> Result<Files, End> {
        let prompt = self.course.prompt(step, plan)?;
        let mut files = Files::new();
        let mut problems = Vec::new();
        for attempt in 1..=ATTEMPTS {
            let count = u32::try_from(problems.len()).unwrap_or(u32::MAX);
            let req = Req {
                step: kind(step),
                module: title(step, plan),
                attempt: u32::try_from(attempt).unwrap_or(1),
                // The lesson and its cards are mostly prose: the first try thinks less. A try
                // after mistakes thinks fully, so the saving never costs quality.
                light: attempt == 1 && matches!(step, Step::Lesson(_) | Step::Cards(_)),
                images: Vec::new(),
            };
            self.writer.update(|p| {
                p.attempt = req.attempt;
                p.problems = count;
            });
            let (text, used) = if attempt == 1 {
                self.ask(&system(), &prompt, &req)?
            } else {
                self.ask(&system(), &steps::retry(&prompt, &files, &problems), &req)?
            };
            let mut refused;
            (*notes, refused) = steps::read_answer(step, plan, &text, &mut files);
            problems = match self.course.problems(step, plan, &files) {
                Ok(problems) => problems,
                Err(e) => {
                    self.record(&req, Outcome::Lost, used, &[]);
                    return Err(e.into());
                }
            };
            // "Nothing to change" is an answer; one that cannot be read or used is not.
            if problems.is_empty() && files.is_empty() {
                problems.append(&mut refused);
            }
            let outcome = if problems.is_empty() {
                Outcome::Saved
            } else {
                Outcome::Mistakes
            };
            // A file in a forbidden place is dropped. That alone is no reason to ask again.
            if problems.is_empty() {
                self.record(&req, outcome, used, &[]);
                return Ok(files);
            }
            problems.extend(refused);
            self.record(&req, outcome, used, &problems);
        }
        let shown = problems
            .iter()
            .take(5)
            .map(|p| p.chars().take(300).collect())
            .collect();
        Err(End::Mistakes(shown))
    }

    /// One request. Waits when the per-minute limit is used up.
    /// Adds a request's tokens to the job and to the course's record.
    /// `problems` are the check's mistakes in the answer: the first few are kept, so that the
    /// instructions behind the most frequent ones can be improved.
    fn record(&self, req: &Req, outcome: Outcome, used: Option<Usage>, problems: &[String]) {
        let Some(used) = used else {
            return;
        };
        self.writer.update(|p| {
            p.usage.add(used);
            p.requests = p.requests.saturating_add(1);
        });
        let entry = usage::Entry {
            at: crate::clock::now_rfc3339(),
            model: self.ai.model().to_owned(),
            step: req.step,
            module: req.module.clone(),
            attempt: req.attempt,
            light: req.light,
            outcome,
            problems: problems
                .iter()
                .take(usage::KEPT_PROBLEMS)
                .map(|p| p.chars().take(300).collect())
                .collect(),
            usage: used,
        };
        // The record helps to save tokens; it must not stop the writing.
        if usage::append(self.course.folder, entry).is_err() {
            crate::logging::info("course_ai", "the token record could not be saved");
        }
    }

    fn ask(
        &self,
        system: &str,
        prompt: &str,
        req: &Req,
    ) -> Result<(String, Option<Usage>), AiError> {
        let mut waits = 0;
        loop {
            if self.writer.stopped() {
                return Err(AiError::Stopped);
            }
            let mut used = None;
            let answer = self
                .ai
                .ask(system, prompt, req.light, &req.images, &mut |heard| {
                    if heard.usage.is_some() {
                        used = heard.usage;
                    }
                    let line = heard.thought.and_then(headline);
                    let name = heard.file.and_then(file_name);
                    self.writer.update(|p| {
                        p.received = u32::try_from(heard.letters).unwrap_or(u32::MAX);
                        p.heard = p.heard.saturating_add(1);
                        p.last_heard = now_ms();
                        p.files = u32::try_from(heard.files).unwrap_or(u32::MAX);
                        if line.is_some() {
                            p.thought = line;
                        }
                        if name.is_some() {
                            p.file = name;
                        }
                    });
                    !self.writer.stopped()
                });
            match answer {
                Ok(text) => return Ok((text, used)),
                // A wait of many minutes is not a per-minute limit; the teacher should know.
                Err(AiError::Busy(seconds)) if waits < MAX_WAITS && seconds <= 300 => {
                    self.record(req, Outcome::Lost, used, &[]);
                    waits += 1;
                    self.wait(seconds)?;
                }
                Err(e) => {
                    self.record(req, Outcome::Lost, used, &[]);
                    return Err(e);
                }
            }
        }
    }

    fn wait(&self, seconds: u64) -> Result<(), AiError> {
        self.writer.signal(Signal::Paused);
        for left in (1..=seconds).rev() {
            self.writer
                .update(|p| p.waiting = Some(u32::try_from(left).unwrap_or(u32::MAX)));
            std::thread::sleep(self.second);
            if self.writer.stopped() {
                return Err(AiError::Stopped);
            }
        }
        self.writer.update(|p| p.waiting = None);
        self.writer.signal_part();
        Ok(())
    }
}

// ---- What the teacher reads and writes ---------------------------------------------------

/// The outline in a form to read and approve.
#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
pub struct OutlineView {
    pub outcome: String,
    pub project: Option<String>,
    pub modules: Vec<OutlineModule>,
    /// Topics of the lesson plan that are left out, with the reason.
    pub left_out: Vec<String>,
    /// What the AI decided because the brief did not say it.
    pub assumptions: Vec<String>,
    /// Extra Python packages. KGPractica cannot prepare their safety list itself.
    pub packages: Vec<String>,
    /// Modules that can have extra exercises (ADR-0058), and those that have them all.
    pub practice_planned: u32,
    pub practice_written: u32,
}

/// Takes extra exercises that could not be corrected out of the course: (module, exercise).
pub fn drop_practice(folder: &Path, tasks: &[(String, String)]) -> AppResult<()> {
    let course = Course {
        folder,
        staging: folder,
    };
    course.drop_practice(tasks, &stamp())
}

#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
pub struct OutlineModule {
    pub id: String,
    pub title: String,
    pub minutes: u32,
    pub situation: String,
    pub sections: Vec<String>,
    pub levels: Vec<String>,
    pub written: bool,
}

pub fn outline_view(folder: &Path) -> AppResult<Option<OutlineView>> {
    let course = Course {
        folder,
        staging: folder,
    };
    let Some(plan) = course.outline()? else {
        return Ok(None);
    };
    let remaining = course.remaining(&plan);
    let modules = plan
        .modules
        .iter()
        .enumerate()
        .map(|(i, m)| OutlineModule {
            id: m.id.clone(),
            title: m.title.clone(),
            minutes: m.minutes,
            situation: m.situation.clone(),
            sections: m.sections.iter().map(|s| s.title.clone()).collect(),
            levels: m.levels.iter().map(|t| t.idea.clone()).collect(),
            written: !remaining.iter().any(|s| s.module() == Some(i)),
        })
        .collect();
    let can: Vec<_> = plan
        .modules
        .iter()
        .filter(|m| !steps::practice_skills(m).is_empty())
        .collect();
    let have = can
        .iter()
        .filter(|m| course.practice_missing(m).is_empty())
        .count();
    Ok(Some(OutlineView {
        practice_planned: u32::try_from(can.len()).unwrap_or(u32::MAX),
        practice_written: u32::try_from(have).unwrap_or(u32::MAX),
        outcome: plan.course.outcome,
        project: plan.project.map(|p| format!("{}: {}", p.title, p.summary)),
        modules,
        left_out: plan
            .syllabus
            .iter()
            .filter_map(|t| Some(format!("{}: {}", t.topic, t.left_out_because.as_ref()?)))
            .collect(),
        assumptions: plan.assumptions,
        packages: plan.course.packages,
    }))
}

/// The lesson of one written module, to read before the whole course can be previewed.
pub fn lesson(folder: &Path, module: &str) -> AppResult<String> {
    let course = Course {
        folder,
        staging: folder,
    };
    // Only a module of the outline, so the webview cannot name another file.
    let known = course
        .outline()?
        .is_some_and(|plan| plan.modules.iter().any(|m| m.id == module));
    let rel = format!("course/modules/{module}/lesson.md");
    if !known || !folder.join(&rel).is_file() {
        return Err(AppError::new(
            ErrorCode::NotFound,
            "This module has no lesson yet.",
        ));
    }
    course.read(&rel)
}

/// The tokens a course has used so far.
pub fn usage_view(folder: &Path) -> usage::UsageView {
    let today: String = crate::clock::now_rfc3339().chars().take(10).collect();
    usage::view(folder, &today)
}

/// The lesson plan, or the empty form when the folder has none.
pub fn read_brief(folder: &Path) -> AppResult<String> {
    if folder.join(steps::BRIEF).is_file() {
        let course = Course {
            folder,
            staging: folder,
        };
        course.read(steps::BRIEF)
    } else {
        Ok(template(steps::BRIEF).to_owned())
    }
}

/// Saves the lesson plan while the teacher types, so it keeps no copy of every version.
pub fn save_brief(folder: &Path, text: &str) -> AppResult<()> {
    if text.trim().is_empty() || text.len() > MAX_BRIEF {
        return Err(refuse(
            "The lesson plan is empty or too long. Paste only the part of the lesson plan that this course needs.",
        ));
    }
    let course = Course {
        folder,
        staging: folder,
    };
    course.replace(steps::BRIEF, &text.replace("\r\n", "\n"))
}
