//! Opening the teacher's own AI program in a course's folder (ADR-0052). KGPractica starts the
//! installed, unmodified program in a window of its own, with the instructions the teacher sees as
//! its first message (ADR-0054). It reads no output and never sees the sign-in.

use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::process::Command;

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::error::{AppError, AppResult, ErrorCode};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum AiProgram {
    ClaudeCode,
    Codex,
}

pub const ALL: [AiProgram; 2] = [AiProgram::ClaudeCode, AiProgram::Codex];

impl AiProgram {
    fn name(self) -> &'static str {
        match self {
            Self::ClaudeCode => "claude",
            Self::Codex => "codex",
        }
    }
}

/// Where the providers' installers and npm put their programs, and then the PATH. Relative PATH
/// entries are skipped, so a program inside a course's folder can never be started.
fn places(var: impl Fn(&str) -> Option<OsString>) -> Vec<PathBuf> {
    let under = |name: &str, rel: &str| var(name).map(|dir| PathBuf::from(dir).join(rel));
    let mut out: Vec<PathBuf> = if cfg!(windows) {
        vec![
            under("USERPROFILE", ".local/bin"),
            under("LOCALAPPDATA", "Programs/OpenAI/Codex/bin"),
            under("LOCALAPPDATA", "Microsoft/WinGet/Links"),
            under("APPDATA", "npm"),
        ]
    } else {
        vec![
            under("HOME", ".local/bin"),
            under("HOME", ".npm-global/bin"),
            Some("/usr/local/bin".into()),
            Some("/usr/bin".into()),
        ]
    }
    .into_iter()
    .flatten()
    .collect();
    if let Some(path) = var("PATH") {
        out.extend(std::env::split_paths(&path));
    }
    out.retain(|dir| dir.is_absolute());
    out
}

fn find_in(places: &[PathBuf], name: &str) -> Option<PathBuf> {
    let files: Vec<String> = if cfg!(windows) {
        // npm installs a `.cmd` file.
        vec![format!("{name}.exe"), format!("{name}.cmd")]
    } else {
        vec![name.to_owned()]
    };
    places
        .iter()
        .flat_map(|dir| files.iter().map(|f| dir.join(f)))
        .find(|path| path.is_file())
}

/// The programs on this computer.
pub fn installed() -> Vec<AiProgram> {
    let places = places(|name| std::env::var_os(name));
    ALL.into_iter()
        .filter(|p| find_in(&places, p.name()).is_some())
        .collect()
}

#[cfg(windows)]
fn window(program: &Path, _places: &[PathBuf]) -> Option<Command> {
    use std::os::windows::process::CommandExt;
    const CREATE_NEW_CONSOLE: u32 = 0x0000_0010;
    let mut cmd = Command::new(program);
    cmd.creation_flags(CREATE_NEW_CONSOLE);
    Some(cmd)
}

/// Linux has no console of its own, so the program runs in the first terminal that is installed.
#[cfg(not(windows))]
fn window(program: &Path, places: &[PathBuf]) -> Option<Command> {
    const TERMINALS: [(&str, &str); 5] = [
        ("x-terminal-emulator", "-e"),
        ("gnome-terminal", "--"),
        ("konsole", "-e"),
        ("xfce4-terminal", "-x"),
        ("xterm", "-e"),
    ];
    TERMINALS.iter().find_map(|(name, run)| {
        let mut cmd = Command::new(find_in(places, name)?);
        cmd.arg(run).arg(program);
        Some(cmd)
    })
}

/// Windows allows 32,767 characters for a whole command line, and quoting can double some.
const MAX_FIRST_MESSAGE: usize = 15_000;

/// Whether `text` can be the program's first message. Not when it could be read as an option, and
/// not through npm's `.cmd` launcher, where a shell would read the text too.
fn can_pass(program: &Path, text: &str) -> bool {
    let shell = program
        .extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("cmd"));
    !shell
        && !text.trim().is_empty()
        && !text.starts_with('-')
        && !text.contains('\0')
        && text.len() <= MAX_FIRST_MESSAGE
}

/// Opens the program in `folder`, in its own window. Returns whether it got `text` as its first
/// message; otherwise the teacher pastes it.
pub fn open(program: AiProgram, folder: &Path, text: &str) -> AppResult<bool> {
    let places = places(|name| std::env::var_os(name));
    let path = find_in(&places, program.name()).ok_or_else(|| {
        AppError::new(
            ErrorCode::NotFound,
            "That program was not found on this computer. Install it, then try again.",
        )
    })?;
    let mut cmd = window(&path, &places).ok_or_else(|| {
            AppError::new(
                ErrorCode::NotFound,
                "No terminal program was found to open it in. Open a terminal in the course’s folder yourself.",
            )
        })?;
    let passed = can_pass(&path, text);
    if passed {
        // One argument, never a shell line.
        cmd.arg(text);
    }
    let mut child = cmd
        .current_dir(folder)
        .spawn()
        .map_err(|_| AppError::new(ErrorCode::Internal, "The program could not be opened."))?;
    // Only so that a closed program leaves nothing behind; it is never stopped from here.
    std::thread::spawn(move || child.wait());
    Ok(passed)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_program_is_found_only_in_absolute_places() {
        let dir = tempfile::tempdir().unwrap();
        let name = "kgpractica-test-program";
        let file = if cfg!(windows) {
            format!("{name}.cmd")
        } else {
            name.to_owned()
        };
        std::fs::write(dir.path().join(&file), "").unwrap();
        let path = std::env::join_paths([Path::new("."), Path::new("bin"), dir.path()]).unwrap();
        let found = places(|var| (var == "PATH").then(|| path.clone()));
        assert!(found.iter().all(|p| p.is_absolute()), "{found:?}");
        assert_eq!(find_in(&found, name), Some(dir.path().join(file)));
        assert_eq!(find_in(&[dir.path().to_owned()], "codex"), None);
    }

    #[test]
    fn only_plain_text_becomes_the_first_message() {
        let exe = Path::new("codex.exe");
        assert!(can_pass(
            exe,
            "Read AGENTS.md. The teacher asks:\n\n\"Shorter\" & 5% less\n"
        ));
        assert!(can_pass(Path::new("codex"), "Read AGENTS.md"));
        // A shell would read it.
        assert!(!can_pass(Path::new("codex.cmd"), "Read AGENTS.md"));
        assert!(!can_pass(Path::new("codex.CMD"), "Read AGENTS.md"));
        for text in ["", " \n", "--yolo", "-c x=y", "a\0b"] {
            assert!(!can_pass(exe, text), "{text:?}");
        }
        assert!(!can_pass(exe, &"a".repeat(MAX_FIRST_MESSAGE + 1)));
    }

    #[test]
    fn a_folder_with_the_programs_name_is_not_a_program() {
        let dir = tempfile::tempdir().unwrap();
        for name in ["codex", "codex.exe"] {
            std::fs::create_dir(dir.path().join(name)).unwrap();
        }
        assert_eq!(find_in(&[dir.path().to_owned()], "codex"), None);
    }
}
