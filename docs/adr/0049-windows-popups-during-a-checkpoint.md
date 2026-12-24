# 0049 · Windows pop-ups during a checkpoint

Accepted. Amends ADR-0030 (checkpoint lock).

Students were counted as leaving a checkpoint when Windows put something on top of it that they didn't choose: the Start menu after a stray Windows key, a notification, a low-battery or restart warning. Trainers saw interruptions that weren't.

These can't be blocked. Windows gives apps no way to turn off its notifications or warnings, and stopping the Windows key needs a keyboard hook, which ADR-0030 rules out. So they are told apart instead:

- **What is asked.** When the checkpoint window loses focus for more than 250 ms, the app asks Windows which window is in front (`checkpoint_focus_owner`, `services/focus_owner.rs`) and sorts it into KGPractica, **a Windows surface** or **another program**. Windows surfaces are the programs that only draw the shell (Start, Search, notifications, update and sign-in prompts) and Explorer's taskbar, tray, task-switcher and flyout windows. A File Explorer window is another program. Only the kind is returned: no program or window name is sent, logged or stored. Nothing is blocked and no keyboard is read.
- **The rule.** If a Windows surface took the focus, the questions are hidden but nothing is counted. Coming back within **5 seconds** shows "That wasn't counted." If another program takes the focus meanwhile (checked every 500 ms), or the pop-up holds it for 5 seconds, it counts as leaving from then, as before. Start and Search can open programs and show web answers, so they are free only for a moment.
- **Elsewhere.** Linux doesn't say which window is in front, so every lost focus counts, as before.
- **Not recorded.** An uncounted pop-up isn't sent to the trainer. Leaving is, as before (ADR-0012), and it never voids, freezes or fails an attempt (ADR-0014).
- **For lab computers.** Windows 11 can hold notifications back by itself: Settings › System › Notifications › Turn on do not disturb automatically › When using an app in full-screen mode.

This is still not lockdown (AGENTS invariant 7). A learner can open Start and come back within 5 seconds uncounted; the window is short so that little can be done in it.

The window opens maximized, and on Windows a maximized window that goes full screen keeps the taskbar over it until it is clicked. So the checkpoint first restores the window to normal, then makes it full screen, and maximizes it again when the checkpoint ends.
