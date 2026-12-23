# Contributing to KGPractica

Thank you for helping. This guide covers setting up the project, the checks a change must pass, and how the repository is organised.

Before you start, read [AGENTS.md](AGENTS.md). It holds the product invariants, security rules and the definition of done that every change follows, whether written by a person or an AI assistant.

## Ways to contribute

- **Report a bug** or suggest an improvement in [Issues](https://github.com/SOI-AD/KGPractica/issues). Say what you did, what you expected, what happened, and your app version and platform (Settings → Help and diagnostics).
- **Fix a bug or improve the docs** with a pull request.
- **Write a course.** Courses live in their own repositories; see [CONTENT_SPECIFICATION.md](CONTENT_SPECIFICATION.md) and the [course template](skills/create-kgpractica-course/README.md).
- **Propose a larger change.** Changes to the technology, the product rules or the content format start with an architecture decision record (ADR) in [docs/adr/](docs/adr/README.md). Open an issue first so it can be discussed.

## Development setup

### Prerequisites

- Node.js 22+ and npm
- Rust (stable) via [rustup](https://rustup.rs)
- Platform build tools for Tauri 2:
  - **Windows:** Visual Studio 2022 with "Desktop development with C++" (MSVC + Windows SDK), WebView2 (preinstalled on Windows 11)
  - **Linux:** `libwebkit2gtk-4.1-dev build-essential file libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev`
- Git 2.34 or newer (also required by learners at runtime, ADR-0006)

### Run the app

```sh
npm install
npm run tauri dev      # run the desktop app with hot reload
```

### Checks

Every pull request must pass these; CI runs them on Windows and Linux.

| Task | Command |
|---|---|
| Frontend tests | `npm test` |
| Lint / types / format | `npm run lint`, `npm run typecheck`, `npm run format:check` |
| Rust tests (also regenerates IPC types in `src/ipc/bindings/`) | `cargo test --workspace` |
| Rust lint | `cargo clippy --workspace --all-targets -- -D warnings` |
| Rust format | `cargo fmt --check` |
| Validate a course folder | `cargo run -p kgpractica-content --bin kgpractica-validate -- <folder>` |
| Production build | `npm run tauri build` |

Do not weaken or delete tests to make a build pass. If a test has to be skipped, say why in the pull request.

## Pull requests

- Keep each pull request to one change, with tests for it.
- Explain what changed and why, and link the issue or ADR.
- Consider accessibility and keyboard use, and the loading, empty, error and offline states.
- Screens use plain language: words such as "repository", "fork" or "commit" are not shown to learners (`src/test/plainLanguage.test.ts` checks this).
- Never commit secrets, tokens, keys or personal data.
- Never rewrite published history or force-push to `main`.

## Repository layout

| Path | Contents |
|---|---|
| `src/` | React + TypeScript UI |
| `src-tauri/` | Tauri desktop app (Rust): commands, capabilities, packaging |
| `crates/kgpractica-content/` | Content loading and validation, plus the `kgpractica-validate` CLI |
| `crates/kgpractica-domain/` | Pure learning rules: scoring, XP, mastery, achievements, hash chain |
| `crates/kgpractica-store/` | SQLite database, migrations, and the progress service |
| `crates/kgpractica-git/` | Git CLI runner: allowlisted operations, isolated config, timeouts, redaction |
| `schemas/` | Canonical JSON Schemas for course content (bundled into the app) |
| `test-fixtures/courses/` | Sample courses used by tests |
| `docs/adr/` | Architecture decision records |
| `docs/guides/` | Guides for trainers, organization owners and maintainers |
| `skills/create-kgpractica-course/` | The course template an AI writes a course from (ADR-0042) |
| `docs/course-authoring/` | Material for course authors (CI template) |

## Adding a native command

1. Implement it in `src-tauri/src/commands/` with typed arguments and an `AppResult<T>` return.
2. Register it in `generate_handler!` (`src-tauri/src/lib.rs`) and `REGISTERED_COMMANDS`.
3. Add it to `APP_COMMANDS` in `src-tauri/build.rs` and grant `allow-<command>` in
   `src-tauri/capabilities/default.json`. Commands without a permission cannot be invoked.
4. Add a typed wrapper to `src/ipc/commands.ts` and its name to `COMMAND_NAMES`.

Tests on both sides fail if these lists drift apart.

## Bundled runtimes

`npm run dev` and `npm run build` copy Pyodide, sql.js and the C compiler's JavaScript into `public/runtimes/`. Each file is checked against the SHA-256 pinned in `runtimes.lock.json`. After a deliberate runtime upgrade, review the change and re-pin with `npm run runtimes -- --update`.

## Release build settings

These are set as environment variables when building a release. None of them is a secret, and none belongs in the repository's default config.

| Variable | Purpose |
|---|---|
| `KGPRACTICA_RUNTIME_PACK_INDEX_URL` | The signed index of on-demand runtime packs, e.g. `https://github.com/<owner>/<repo>/releases/download/runtime-packs/runtime-packs.json`. |
| `KGPRACTICA_RUNTIME_PACK_PUBLIC_KEY` | Base64 Ed25519 public key that signs that index. |
| `KGPRACTICA_GITHUB_CLIENT_ID` | The public client id of KGPractica's GitHub OAuth App, with the device flow enabled. The device flow needs no client secret, and none is ever included in the app. Without it, setup stops at the GitHub step. How to register it: [docs/guides/github-oauth-app.md](docs/guides/github-oauth-app.md). |
| `KGPRACTICA_REGISTER_NUMBER_FORMAT` | Optional. Accepted register numbers: `9` a digit, `A` a letter, `\|` between alternatives (ADR-0021). Default `999999AAA999`, as in `711726UCS123`. |
| `KGPRACTICA_REGISTER_NUMBER_EXAMPLE` | Optional. The example shown at setup; it must fit the format. Default `711726UCS123`. |
| `KGPRACTICA_UPDATER_ENDPOINT` | The app update metadata, e.g. `https://github.com/<owner>/<repo>/releases/latest/download/latest.json`. Must be an `https` GitHub address. |
| `KGPRACTICA_UPDATER_PUBLIC_KEY` | The updater public key printed by `npm run tauri signer generate`. Without both updater settings, Settings says this build doesn't check for updates. |

Without both runtime pack settings, the app works but shows "C runtime downloads are not set up in this build".

To create the runtime pack key pair, run `node scripts/runtime-pack.mjs keygen` once. Then:
- store the private key only as the `KGPRACTICA_RUNTIME_PACK_SIGNING_KEY` secret of the protected `release` environment;
- store the public key as that environment's `KGPRACTICA_RUNTIME_PACK_PUBLIC_KEY` variable.

The manual **Runtime packs** workflow (`.github/workflows/runtime-packs.yml`) builds, signs and publishes the packs.

## Releases

App releases are built by `.github/workflows/release.yml` from a `v*` tag pushed by a maintainer. Key setup, the release steps, and the manual upgrade checks are in [docs/guides/releasing.md](docs/guides/releasing.md). `node scripts/smoke.mjs <binary>` launches a built app through `tauri-driver` and checks that the Welcome screen and the Git check work.
