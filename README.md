<div align="center">

<img src="src-tauri/icons/128x128.png" alt="" width="96" height="96">

# KGPractica

**Learn to code at your own pace, offline, with your trainer following along.**

An offline-first desktop app for trainer-led, self-paced learning and assessment:
short lessons, hands-on practice, code that runs safely on your own computer,
checkpoints, and a guided project. No KGPractica server required.

[![License: MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)
[![CI](https://github.com/SOI-AD/KGPractica/actions/workflows/ci.yml/badge.svg)](https://github.com/SOI-AD/KGPractica/actions/workflows/ci.yml)
[![Latest release](https://img.shields.io/github/v/release/SOI-AD/KGPractica?label=release)](https://github.com/SOI-AD/KGPractica/releases/latest)
![Platforms](https://img.shields.io/badge/platforms-Windows%20%7C%20Linux-blue)

[Download](#download) · [Features](#features) · [How it works](#how-it-works) · [Documentation](#documentation) · [Contributing](CONTRIBUTING.md)

</div>

---

## Contents

- [Why KGPractica](#why-kgpractica)
- [Features](#features)
- [Download](#download)
- [How it works](#how-it-works)
- [Security and privacy](#security-and-privacy)
- [Documentation](#documentation)
- [Building from source](#building-from-source)
- [Contributing](#contributing)
- [Reporting a security issue](#reporting-a-security-issue)
- [License](#license)

## Why KGPractica

Many students learn at home, on their own laptops, without a steady internet connection.
Many start with no coding experience at all. KGPractica is built for them:

- **Works offline.** After a course is downloaded, lessons, practice and checkpoints need no network.
- **No server to run.** Courses arrive as Git repositories, and each student's work goes back to their own copy on GitHub. Trainers need no hosting, no database and no admin panel.
- **Students never touch Git.** The app signs them in to GitHub once during setup and handles everything after that.
- **Courses are data, not code.** Any trainer can write, check and publish a course. The app holds no syllabus of its own.

## Features

### For students

- Level-by-level courses: a short story, a Learn card, a task, instant feedback, then the next level.
- Lessons one section at a time, with **Mark as complete**.
- Code that runs inside the app in a sandbox: **Python**, **SQL**, and **C** (downloaded on demand). Python web projects such as Flask can be previewed.
- Step-by-step visualizations of Python and SQL, data structures, regular expressions and animated concept scenes, plus hands-on **Try it** panels.
- Checkpoints, an optional placement test, timed assessments with accommodations, XP, mastery and achievements.
- Work is sent to the trainer automatically after each passed level and checkpoint, and retried when the student is back online.
- Each course says whether it is **verified by SOI-AD**, and warns before updating to a version that is not.

### For trainers

- **Teach** workspace: a read-only gradebook for every student of your courses, with marks, attempts, code and progress.
- Share a course's view with co-trainers by GitHub username.
- **Create a course** from the KGPractica template, check it, and preview it as a student would see it.
- **Write a course with AI** from your own lesson plan, using your own AI key (Gemini today). You see what it is writing, can change any module, and see how many tokens it used.
- **Submit** a course to the SOI-AD catalogue, and follow whether it is waiting, needs changes or was approved.

### For organization owners

- **Approvals:** see the courses waiting, preview each one as a student, then approve it or ask for changes. Nobody can approve their own course.
- Optional organization-wide reports built in GitHub Actions.

## Download

Get the latest version from the [releases page](https://github.com/SOI-AD/KGPractica/releases/latest).

| Platform | File |
|---|---|
| Windows 10 and 11 (64-bit) | `KGPractica_<version>_x64-setup.exe` (or the `.msi`) |
| Linux (64-bit) | `.AppImage`, `.deb` (Debian, Ubuntu) or `.rpm` (Fedora, openSUSE) |

**You also need [Git](https://git-scm.com/downloads) 2.34 or newer** and a free GitHub account. The app checks for Git when it first starts.

Installed copies update themselves: they offer each new signed release in **Settings → App updates**, and your courses and progress are kept. macOS is not supported ([ADR-0028](docs/adr/0028-windows-and-linux-only.md)).

## How it works

```mermaid
flowchart LR
    T["Trainer<br/>writes a course"] -->|publishes| C[("Course repository<br/>on GitHub")]
    C -->|downloaded once| A["KGPractica<br/>on the student's computer"]
    A -->|"work in submissions/"| F[("Student's own copy<br/>on GitHub")]
    F -->|read-only| G["Trainer's gradebook<br/>in Teach"]
```

1. A trainer publishes a course as a GitHub repository, in the format described in [CONTENT_SPECIFICATION.md](CONTENT_SPECIFICATION.md).
2. The student installs KGPractica, signs in to GitHub, and picks the course. The app downloads it and makes the student their own copy of it on GitHub.
3. Everything the student does is saved on their computer first, in a local database. Progress never depends on the network.
4. At meaningful moments, such as a passed level or a finished checkpoint, the app sends a snapshot of the work to the student's copy.
5. The trainer's **Teach** workspace reads those copies and shows each student's progress. Nothing is ever controlled remotely.

## Security and privacy

- **Course content is untrusted.** Courses cannot run scripts, HTML or programs. Markdown is rendered without raw HTML, and only an allowlist of directives is supported.
- **Code runs in a sandbox.** Python, SQL and C run as WebAssembly in isolated workers, with no access to your files, network or other programs.
- **No secrets in the app or your work.** GitHub sign-in uses the device flow with no client secret, and tokens and AI keys are kept in your operating system's credential store.
- **Protected submissions.** Student answers can be encrypted so only the course's trainers can read them.
- **Honest about integrity.** Submissions are tamper-*evident*, not tamper-proof: students control their own computers, and the app never claims otherwise.
- **Signed updates.** The app installs only updates signed with the project's key.

The full model is in [ARCHITECTURE.md](ARCHITECTURE.md) and the [decision records](docs/adr/README.md).

## Documentation

| Topic | Where |
|---|---|
| Architecture | [ARCHITECTURE.md](ARCHITECTURE.md) |
| Course content format | [CONTENT_SPECIFICATION.md](CONTENT_SPECIFICATION.md) |
| Product and interaction design | [DESIGN.md](DESIGN.md), [PRODUCT.md](PRODUCT.md) |
| Architecture decision records | [docs/adr/](docs/adr/README.md) |
| Running a course as a trainer | [docs/guides/teaching-pilot.md](docs/guides/teaching-pilot.md), [gradebook](docs/guides/gradebook.md) |
| Publishing course updates | [docs/guides/publishing-course-updates.md](docs/guides/publishing-course-updates.md) |
| Submissions and integrity | [docs/guides/submissions-and-integrity.md](docs/guides/submissions-and-integrity.md) |
| Writing a course with an AI assistant | [skills/create-kgpractica-course/](skills/create-kgpractica-course/README.md) |
| Organization analytics setup | [docs/guides/organization-analytics.md](docs/guides/organization-analytics.md) |
| Making a release | [docs/guides/releasing.md](docs/guides/releasing.md) |

## Building from source

**Requirements:** Node.js 22+, Rust (stable, via [rustup](https://rustup.rs)), Git 2.34+, and the [Tauri 2 prerequisites](https://v2.tauri.app/start/prerequisites/) for your platform.

```sh
git clone https://github.com/SOI-AD/KGPractica.git
cd KGPractica
npm install
npm run tauri dev      # run the app with hot reload
```

Tests, lint, release settings and the repository layout are in [CONTRIBUTING.md](CONTRIBUTING.md).

**Built with** [Tauri 2](https://tauri.app), [React](https://react.dev) and TypeScript, Rust, SQLite, [Pyodide](https://pyodide.org) and [sql.js](https://sql.js.org).

## Contributing

Contributions are welcome: bug reports, fixes, documentation, and courses. Please read [CONTRIBUTING.md](CONTRIBUTING.md) and the engineering rules in [AGENTS.md](AGENTS.md) first. Changes to the technology or product rules start with a decision record in `docs/adr/`.

Found a bug or have an idea? [Open an issue](https://github.com/SOI-AD/KGPractica/issues).

## Reporting a security issue

Please **do not** describe a vulnerability in a public issue. Open an issue asking the maintainers for a private way to reach them, without any details, and they will reply.

## License

KGPractica is open source under the [MIT License](LICENSE).

Courses are separate works in their own repositories, each under the license its authors choose.

---

<div align="center">
Made by the AD-Innovation team, SoI.
</div>
