# 0043 · Creating a course in Teach: save as, check, preview

Accepted. Teachers want the whole course as files on their own computer, any AI tool to write it, and KGPractica to show it before it goes anywhere.

- **Teach → Create a course** saves the course template (ADR-0042) into a folder the teacher picks. The template is built into the app, so this works offline and without a GitHub sign-in. An existing folder is never written over.
- The folder belongs to the teacher. KGPractica keeps only a list of folders (`authored_courses`). "Remove from list" hides the row and deletes nothing.
- **The webview never sends a path.** Folders come from system dialogs opened in Rust, and every other command takes an id from the list. This adds the official Tauri dialog plugin; the webview has no permission to use it.
- How far a course is (not started, outline, modules, ready to check) is read from its files, and the page gives the next sentence to say to the AI.
- **Check my course** runs the same validation as a student's app, then the quality check (ADR-0041). The result can be copied for the AI. It does not run model solutions yet.
- **Preview as a student** opens a second KGPractica process in a private window with its own data folder and database, on a validated copy of the course. Real progress cannot change because the preview never opens the real database. Everything is unlocked. It has no GitHub sign-in and cannot save one, so nothing can be sent. The copy is removed when another preview opens, when the app closes, or at the next start.
- The preview uses the app's verified code runners. Course packages go to a separate `preview-packages` folder.
- Sending the finished course to GitHub, with an owner's approval (ADR-0038), is a later step.
