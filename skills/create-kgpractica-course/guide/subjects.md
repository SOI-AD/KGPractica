# Patterns for each kind of subject

Use the part that fits. Code runs only inside the app's safe sandbox: there is no internet, no `pip`, no terminal and no access to the student's files.

## Python

- Runs with `runtime:python@1`. The standard library is available, except for networking, other processes and windows (`socket`, `subprocess`, `tkinter`, `turtle`).
- Mix functions tested with `check` and programs tested with `stdin` and `stdout`.
- Use a `python trace` block for every new control structure.
- Project: a program that prints a report, manages records or plays a text game.

## Web apps with Flask

- Declare `runtime:python-packages@1` and set `"web_app": "app"` in the project. The student sees pages in Preview without a server.
- Test with `app.test_client()` in `check`, and give a message that names the address: `assert r.status_code == 200, "GET /events gave " + str(r.status_code)`.
- Test meaning, not exact HTML. Look for the words and the number of items.
- Use `scene` for requests, responses, redirects, sessions and database writes. Show the case that works and the one that fails.
- Files such as `templates/page.html` and `static/style.css` go in a project step's `files`.
- HTML and CSS alone cannot be marked automatically. Teach them through Flask pages, or use `practical-task` with a rubric.

## SQL

- SQLite, with `runtime:sql@1`. One story dataset per module, with 2 to 4 tables.
- Include `NULL`, a tie, and a row without a partner, because those reveal mistakes.
- Use a `sql trace` block before each new clause.
- For changing data, use `debugging` and `code-editor` with `"language": "sql"`. The project can be a Python program that uses `sqlite3`.

## C

- Needs `runtime:c@1`, which the student downloads once. Say so in the README.
- Programs read `stdin` and print to `stdout`. `check` is not available.
- Use `walkthrough` for code, and `dsa` or `scene` for memory and pointers.
- Only the standard C library. No threads, sockets or operating-system calls.

## Algorithms and data structures

- `picture` with `play` for the everyday version of the method, such as searching a shelf. Then `dsa` for the data.
- One pattern per module, practised in 3 or more different problems.
- `dsa` steps for every operation, including the edge case.
- Include a `lab` that shows how the number of steps grows, and ask students to choose the right method.

## Data analysis and machine learning

- Keep to ideas that work with small data and the standard library. Do not assume NumPy, pandas or model downloads.
- `picture` for pixels, distances, areas and errors. `points` for lines, neighbours and averages. `lab` for thresholds, learning rate and error. `compare` for overfitting and good fit.
- Let students build the small version themselves, such as nearest neighbour in 15 lines.

## Tools: Git, Linux, networking, cloud

- The app has no terminal. Show commands with `scene` and `walkthrough`, practise with `ordering`, `fill-blanks` and `matching`, and do the real work as a `practical-task` whose result the student pastes in.
- Never ask students for a password, key or paid account.

## Java, JavaScript, C++ and other languages

- They cannot run in the app. Teach them with `walkthrough`, `ordering`, `fill-blanks`, `matching`, and `practical-task` with a text answer.
- Say under `assumptions` that this code is not marked automatically.

## Theory without code

Management, communication, electronics theory, mathematics, science:

- Hands-on means `practical-task`: analyse a case, make a plan, calculate, draft, measure or decide. Each has a clear product and a rubric. Two thirds of the levels still apply.
- `picture` for anything that can be seen, measured or built. `lab` for formulas, `sort` for categories, `explore` for processes, `scene` for systems and `compare` for good and poor examples.
- Python can do the calculations if the students know it.
- The project is one document or design that grows, such as a business plan or lab report. Project steps need code, so build it with one `practical-task` per module and use the `topics` style.
- Use `short-answer` for reasons, at most twice in a module.
