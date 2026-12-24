//! Which program took the focus from a checkpoint (ADR-0049).
//!
//! When the checkpoint window loses focus, the page asks this. Windows' own surfaces (the Start
//! menu, Search, the taskbar, notifications, the task switcher, power and update warnings) are
//! told apart from other programs, so a short pop-up the learner didn't choose isn't counted as
//! leaving. Only the kind is returned; no program or window name leaves this module or is
//! stored. This only reads which window is in front: no keyboard hook, nothing is blocked.

use serde::Serialize;
use ts_rs::TS;

/// Who has the focus now.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum FocusOwner {
    /// KGPractica itself.
    App,
    /// A Windows surface: Start, Search, taskbar, notifications, task switcher, a system warning.
    System,
    /// Another program.
    Other,
    /// Not known on this system (Linux, or Windows didn't say): treated like another program.
    Unknown,
}

/// Windows programs that only draw the system's own surfaces.
const SYSTEM_PROGRAMS: &[&str] = &[
    "startmenuexperiencehost.exe",
    "searchhost.exe",
    "searchapp.exe",
    "shellexperiencehost.exe",
    "shellhost.exe",
    "musnotification.exe",
    "musnotificationux.exe",
    "consent.exe",
];

/// Window classes of Explorer that belong to the shell (taskbar, tray, switcher, flyouts), not
/// to a File Explorer window, which is another program.
const SHELL_CLASSES: &[&str] = &[
    "Shell_TrayWnd",
    "Shell_SecondaryTrayWnd",
    "NotifyIconOverflowWindow",
    "TopLevelWindowForOverflowXamlIsland",
    "XamlExplorerHostIslandWindow",
    "Windows.UI.Core.CoreWindow",
    "MultitaskingViewFrame",
    "ForegroundStaging",
];

/// Sorts the window in front into a kind. `program` is the executable's file name.
pub fn classify(is_this_app: bool, program: Option<&str>, class: Option<&str>) -> FocusOwner {
    if is_this_app {
        return FocusOwner::App;
    }
    let Some(program) = program else {
        return FocusOwner::Unknown;
    };
    let program = program.to_ascii_lowercase();
    if SYSTEM_PROGRAMS.contains(&program.as_str()) {
        return FocusOwner::System;
    }
    if program == "explorer.exe" && class.is_some_and(|c| SHELL_CLASSES.contains(&c)) {
        return FocusOwner::System;
    }
    FocusOwner::Other
}

/// The kind of window in front now.
#[cfg(windows)]
pub fn current() -> FocusOwner {
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::Threading::{
        OpenProcess, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
        QueryFullProcessImageNameW,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetClassNameW, GetForegroundWindow, GetWindowThreadProcessId,
    };

    // SAFETY: plain Win32 queries on the foreground window. Every buffer is a local array whose
    // length is passed alongside it, and the process handle is closed before returning.
    unsafe {
        let window = GetForegroundWindow();
        if window.is_null() {
            // Nothing in front: Windows is between windows, e.g. while Start opens.
            return FocusOwner::System;
        }
        let mut pid = 0u32;
        GetWindowThreadProcessId(window, &mut pid);
        if pid == 0 {
            return FocusOwner::Unknown;
        }
        if pid == std::process::id() {
            return FocusOwner::App;
        }
        let mut class = [0u16; 128];
        let class_len = GetClassNameW(window, class.as_mut_ptr(), class.len() as i32);
        let class = (class_len > 0).then(|| String::from_utf16_lossy(&class[..class_len as usize]));

        let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if process.is_null() {
            return classify(false, None, class.as_deref());
        }
        let mut path = [0u16; 1024];
        let mut len = path.len() as u32;
        let ok =
            QueryFullProcessImageNameW(process, PROCESS_NAME_WIN32, path.as_mut_ptr(), &mut len);
        CloseHandle(process);
        if ok == 0 {
            return classify(false, None, class.as_deref());
        }
        let path = String::from_utf16_lossy(&path[..len as usize]);
        let program = path.rsplit(['\\', '/']).next().unwrap_or_default();
        classify(false, Some(program), class.as_deref())
    }
}

/// Other systems don't say which window is in front.
#[cfg(not(windows))]
pub fn current() -> FocusOwner {
    FocusOwner::Unknown
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tells_windows_surfaces_from_other_programs() {
        assert_eq!(classify(true, Some("chrome.exe"), None), FocusOwner::App);
        for program in [
            "StartMenuExperienceHost.exe",
            "SearchHost.exe",
            "ShellExperienceHost.exe",
        ] {
            assert_eq!(
                classify(false, Some(program), None),
                FocusOwner::System,
                "{program}"
            );
        }
        assert_eq!(
            classify(false, Some("explorer.exe"), Some("Shell_TrayWnd")),
            FocusOwner::System
        );
        // A File Explorer window is another program, though Explorer also draws the taskbar.
        assert_eq!(
            classify(false, Some("explorer.exe"), Some("CabinetWClass")),
            FocusOwner::Other
        );
        assert_eq!(
            classify(false, Some("explorer.exe"), None),
            FocusOwner::Other
        );
        for program in ["chrome.exe", "notepad.exe", "Code.exe", "msedge.exe"] {
            assert_eq!(
                classify(false, Some(program), None),
                FocusOwner::Other,
                "{program}"
            );
        }
        assert_eq!(
            classify(false, None, Some("Shell_TrayWnd")),
            FocusOwner::Unknown
        );
    }
}
