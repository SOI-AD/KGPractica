# KGPractica

Offline-first desktop app for trainer-led, self-paced learning and assessment: lessons,
practice activities, code exercises, assessments, XP, and progress tracking.

Git and GitHub are only the delivery mechanism. Course content is fetched from a Git repository
and rendered as data, and learners submit their work to their own fork. Setup signs the learner
in to GitHub and creates that fork before the course opens (ADR-0019), so the trainer can follow
every learner without a server. Learners never need to use Git themselves.

- Engineering rules: [AGENTS.md](AGENTS.md)
- Architecture: [ARCHITECTURE.md](ARCHITECTURE.md)
- Course content format: [CONTENT_SPECIFICATION.md](CONTENT_SPECIFICATION.md)
- Product and interaction design: [DESIGN.md](DESIGN.md)
- Decisions: [docs/adr/](docs/adr/README.md)

For organization-wide protected reporting, see [one-time GitHub setup](docs/guides/organization-analytics.md) and the [trainer guide](docs/guides/teaching-pilot.md).

## Prerequisites

- Node.js 22+ and npm
- Rust (stable) via [rustup](https://rustup.rs)
- Platform build tools for Tauri 2:
  - **Windows:** Visual Studio 2022 with "Desktop development with C++" (MSVC + Windows SDK), WebView2 (preinstalled on Windows 11)
  - **Linux:** `libwebkit2gtk-4.1-dev build-essential file libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev`
- Git 2.34 or newer (also required by learners at runtime, ADR-0006)

## Development

```sh
npm install
npm run tauri dev      # run the desktop app with hot reload
```

| Task | Command |
|---|---|
| Frontend tests | `npm test` |
| Lint / types / format | `npm run lint`, `npm run typecheck`, `npm run format:check` |
| Rust tests (also regenerates IPC types in `src/ipc/bindings/`) | `cargo test --workspace` |
| Rust lint | `cargo clippy --workspace --all-targets -- -D warnings` |
| Validate a course folder | `cargo run -p kgpractica-content --bin kgpractica-validate -- <folder>` |
| Production build | `npm run tauri build` |

### Bundled runtimes

`npm run dev` and `npm run build` copy Pyodide, sql.js and the C compiler's JavaScript into `public/runtimes/`. Each file is checked against the SHA-256 pinned in `runtimes.lock.json`. After a deliberate runtime upgrade, review the change and re-pin with `npm run runtimes -- --update`.

### Release build settings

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

Without both, the app works but shows "C runtime downloads are not set up in this build".

To create the key pair, run `node scripts/runtime-pack.mjs keygen` once. Then:
- store the private key only as the `KGPRACTICA_RUNTIME_PACK_SIGNING_KEY` secret of the protected `release` environment;
- store the public key as that environment's `KGPRACTICA_RUNTIME_PACK_PUBLIC_KEY` variable.

The manual **Runtime packs** workflow (`.github/workflows/runtime-packs.yml`) builds, signs and publishes the packs.

App releases are built by `.github/workflows/release.yml` from a `v*` tag. Key setup, the release steps, and the manual upgrade checks are in [docs/guides/releasing.md](docs/guides/releasing.md). `node scripts/smoke.mjs <binary>` launches a built app through `tauri-driver` and checks that the Welcome screen and the Git check work.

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
| `skills/create-kgpractica-course/` | The course template an AI writes a course from (ADR-0042) |
| `docs/course-authoring/` | Material for course authors (CI template) |

## Adding a native command

1. Implement it in `src-tauri/src/commands/` with typed arguments and an `AppResult<T>` return.
2. Register it in `generate_handler!` (`src-tauri/src/lib.rs`) and `REGISTERED_COMMANDS`.
3. Add it to `APP_COMMANDS` in `src-tauri/build.rs` and grant `allow-<command>` in
   `src-tauri/capabilities/default.json`. Commands without a permission cannot be invoked.
4. Add a typed wrapper to `src/ipc/commands.ts` and its name to `COMMAND_NAMES`.

Tests on both sides fail if these lists drift apart.
