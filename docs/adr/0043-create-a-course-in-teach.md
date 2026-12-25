# 0043 · Creating a course in Teach: save as, check, preview

Accepted. Teachers want the whole course as files on their own computer, any AI tool to write it, and KGPractica to show it before it goes anywhere.

- **Teach → Create a course** saves the course template (ADR-0042) into a folder the teacher picks. The template is built into the app, so this works offline and without a GitHub sign-in. An existing folder is never written over.
- The folder belongs to the teacher. KGPractica keeps only a list of folders (`authored_courses`). "Remove from list" hides the row and deletes nothing.
- **The webview never sends a path.** Folders come from system dialogs opened in Rust, and every other command takes an id from the list. This adds the official Tauri dialog plugin; the webview has no permission to use it.
- How far a course is (not started, outline, modules, ready to check) is read from its files, and the page gives the next sentence to say to the AI.
- **Check my course** runs the same validation as a student's app, then the quality check (ADR-0041). The result can be copied for the AI. It also runs the model solutions (ADR-0051).
- **Preview as a student** opens a second KGPractica process in a private window with its own data folder and database, on a validated copy of the course. Real progress cannot change because the preview never opens the real database. Everything is unlocked. It has no GitHub sign-in and cannot save one, so nothing can be sent. The copy is removed when another preview opens, when the app closes, or at the next start.
- The preview uses the app's verified code runners. Course packages go to a separate `preview-packages` folder.
- Sending the finished course to GitHub, with an owner's approval, is ADR-0044.

## Screens

- **Create a course** lists the courses on this computer, one row each: name, folder, the stage it is at, and whether the AI is writing it. A new or opened course goes straight to its own page.
- **A course's page** has five stages: Lesson plan, Outline, Modules, Check and preview, Submit. Each shows whether it is done, next, not yet reached, or being written, in words and not by colour alone. The page opens at the stage the course has reached; any stage can be opened. One that is not reached yet says what it waits for. A put-together course can be submitted from Check and preview as well as from Submit.
- The AI's progress shows in the stage of its job (outline, modules, or the check's corrections), and the page follows a job there while it runs and after it ends. While the AI writes, the check, the preview and Submit are hidden.
- Each written module has its own Change button. Check and preview also has the text box for a change, so a teacher can write down what they noticed in the preview and send it to the AI for that module. Open folder and Remove from list are under More. The Gemini connection and the course's token use sit beside the stages.
