#!/usr/bin/env node
// Packaging smoke test (Phase 10): launches the built KGPractica binary and uses
// W3C WebDriver to check that it starts, that the bundled UI loads under the production
// CSP, and that IPC works (the Git check passes and the next setup step appears).
//
// Usage: node scripts/smoke.mjs <path-to-kgpractica-binary>
// Needs msedgedriver on Windows, or tauri-driver and WebKitWebDriver on Linux.
// macOS is not supported (ADR-0028).
//
// No npm dependencies: plain fetch against the WebDriver HTTP API.

import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";

let driverUrl = "http://127.0.0.1:4444";
const TIMEOUT_MS = 60_000;

const app = process.argv[2] && resolve(process.argv[2]);
if (!app || !existsSync(app)) {
  console.error("usage: node scripts/smoke.mjs <path-to-kgpractica-binary>");
  process.exit(2);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Ask the OS for a free loopback port rather than assuming 9222 is unused.
function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}

function start(command, args, options = {}) {
  const child = spawn(command, args, { stdio: "inherit", ...options });
  let exit;
  child.on("exit", (code, signal) => (exit = { code, signal }));
  child.on("error", (error) => (exit = { error: error.message }));
  return { child, exited: () => exit };
}

function stop(processInfo) {
  if (!processInfo || processInfo.exited() || !processInfo.child.pid) return;
  if (process.platform === "win32")
    spawnSync("taskkill", ["/PID", String(processInfo.child.pid), "/T", "/F"], { stdio: "ignore" });
  else processInfo.child.kill();
}

async function wd(method, path, body) {
  const res = await fetch(`${driverUrl}${path}`, {
    method,
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok)
    throw new Error(`${method} ${path}: ${res.status} ${JSON.stringify(json.value ?? json)}`);
  return json.value;
}

async function until(what, f) {
  const end = Date.now() + TIMEOUT_MS;
  let last;
  while (Date.now() < end) {
    try {
      const v = await f();
      if (v) return v;
    } catch (e) {
      last = e;
    }
    await sleep(500);
  }
  throw new Error(`timed out waiting for ${what}${last ? `: ${last.message}` : ""}`);
}

// The fixed key for element references: https://www.w3.org/TR/webdriver2/#elements
const ELEMENT = "element-6066-11e4-a52e-4f735466cecf";

async function textOf(session, xpath) {
  const el = await wd("POST", `/session/${session}/element`, { using: "xpath", value: xpath });
  return wd("GET", `/session/${session}/element/${el[ELEMENT]}/text`);
}

// Diagnostics. "DevToolsActivePort file doesn't exist" only says that no WebView2 answered the
// driver; these tell a crash at startup apart from a driver or WebView2 problem.
const IDENTIFIER = "org.kgpractica.desktop";
const appDataDirs =
  process.platform === "win32"
    ? [
        join(process.env.LOCALAPPDATA ?? "", IDENTIFIER),
        join(process.env.APPDATA ?? "", IDENTIFIER),
      ]
    : [join(process.env.XDG_DATA_HOME ?? join(process.env.HOME ?? "", ".local/share"), IDENTIFIER)];

function listTree(dir, depth = 2, indent = "  ") {
  if (!existsSync(dir)) return console.log(`${indent}${dir}: (missing)`);
  console.log(`${indent}${dir}:`);
  for (const e of readdirSync(dir, { withFileTypes: true }).slice(0, 40)) {
    console.log(`${indent}  ${e.name}${e.isDirectory() ? "/" : ""}`);
    if (e.isDirectory() && depth > 1) listTree(join(dir, e.name), depth - 1, `${indent}    `);
  }
}

function dumpDiagnostics(webviewDir) {
  console.log("--- diagnostics ---");
  for (const dir of appDataDirs) {
    listTree(dir);
    const log = join(dir, "logs", "kgpractica.log");
    if (existsSync(log)) {
      console.log(`  ${log} (last 40 lines):`);
      for (const line of readFileSync(log, "utf8").trimEnd().split("\n").slice(-40))
        console.log(`    ${line}`);
    }
  }
  if (process.platform === "win32") {
    console.log("  browser processes:");
    spawnSync(
      "powershell",
      [
        "-NoProfile",
        "-Command",
        "Get-CimInstance Win32_Process -Filter \"Name='msedgewebview2.exe'\" | Where-Object { $_.CommandLine -notmatch '--type=' } | ForEach-Object { $_.CommandLine }; Get-NetTCPConnection -State Listen -LocalAddress 127.0.0.1 -ErrorAction SilentlyContinue | Select-Object LocalPort,OwningProcess | Format-Table",
      ],
      { stdio: "inherit" },
    );
  }
  if (webviewDir) listTree(webviewDir, 1);
  console.log("--- end diagnostics ---");
}

// Start the app on its own first: if it exits within a few seconds, it crashed at startup and
// the WebDriver error that would follow is only a symptom.
async function preflight() {
  if (process.platform === "win32") {
    const v = spawnSync("msedgedriver", ["--version"], { encoding: "utf8" });
    if (v.error || v.status !== 0)
      throw new Error(`msedgedriver is unavailable: ${v.error?.message ?? v.stderr}`);
    console.log(`msedgedriver: ${(v.stdout || v.stderr || String(v.error)).trim()}`);
  }
  const launched = start(app, []);
  try {
    await sleep(10_000);
    const exit = launched.exited();
    if (exit) {
      throw new Error(`the app exited on its own within 10 s: ${JSON.stringify(exit)}`);
    }
  } finally {
    stop(launched);
  }
  await sleep(2_000);
  console.log("ok: the app starts and stays running without a driver");
}

// GitHub's Windows runners ignored the environment variable below: WebView2 started without the
// debugging port. The equivalent policy is read from the registry. Only on a disposable CI
// machine, and removed again afterwards.
// https://learn.microsoft.com/microsoft-edge/webview2/reference/win32/webview2-idl#createcorewebview2environmentwithoptions
const POLICY = "HKLM\\Software\\Policies\\Microsoft\\Edge\\WebView2\\AdditionalBrowserArguments";
const usePolicy = process.platform === "win32" && process.env.GITHUB_ACTIONS === "true";
function setPolicy(value) {
  const args = value
    ? ["add", POLICY, "/v", basename(app), "/t", "REG_SZ", "/d", value, "/f"]
    : ["delete", POLICY, "/v", basename(app), "/f"];
  const done = spawnSync("reg", args, { encoding: "utf8" });
  if (value && done.status !== 0) throw new Error(`could not set the test policy: ${done.stderr}`);
}

let driver;
let launched;
let session;
let failed = false;
let webviewDir;
try {
  await preflight();
  let alwaysMatch;
  if (process.platform === "win32") {
    // Start WebView2 ourselves, with a fresh profile and an explicit debugging port. Attaching
    // EdgeDriver to that port avoids its automatic launch's DevToolsActivePort file discovery.
    // https://learn.microsoft.com/microsoft-edge/webview2/how-to/webdriver#step-4b-attaching-microsoft-edge-webdriver-to-a-running-webview2-app
    webviewDir = mkdtempSync(join(tmpdir(), "kgpractica-smoke-webview2-"));
    const debugPort = await freePort();
    const address = `127.0.0.1:${debugPort}`;
    if (usePolicy) setPolicy(`--remote-debugging-port=${debugPort}`);
    launched = start(app, [], {
      env: {
        ...process.env,
        WEBVIEW2_USER_DATA_FOLDER: webviewDir,
        WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${debugPort}`,
      },
    });
    await until("WebView2 debugging endpoint", async () => {
      const exit = launched.exited();
      if (exit) throw new Error(`app exited: ${JSON.stringify(exit)}`);
      const response = await fetch(`http://${address}/json/list`, {
        signal: AbortSignal.timeout(2_000),
      });
      return response.ok && (await response.json()).some((target) => target.type === "page");
    });
    console.log(`ok: WebView2 is listening at ${address}`);
    const driverPort = await freePort();
    driverUrl = `http://127.0.0.1:${driverPort}`;
    driver = start("msedgedriver", [`--port=${driverPort}`]);
    alwaysMatch = { browserName: "webview2", "ms:edgeOptions": { debuggerAddress: address } };
  } else {
    driver = start("tauri-driver", []);
    alwaysMatch = { "tauri:options": { application: app } };
  }
  await until("WebDriver", async () => {
    const exit = driver.exited();
    if (exit) throw new Error(`driver exited: ${JSON.stringify(exit)}`);
    return (await fetch(`${driverUrl}/status`, { signal: AbortSignal.timeout(2_000) })).ok;
  });
  const created = await wd("POST", "/session", {
    capabilities: { alwaysMatch },
  });
  session = created.sessionId;

  const heading = await until("the Welcome heading", () => textOf(session, "//h1"));
  if (!/KGPractica/.test(heading)) throw new Error(`unexpected heading: ${heading}`);
  console.log(`ok: window opened ("${heading}")`);

  // These setup steps appear only after the Git check over IPC reports Git ready. On a fresh
  // install that is About you (ADR-0021), then GitHub (ADR-0019), then Course address.
  await until("the step after the Git check", () =>
    textOf(
      session,
      "//h2[normalize-space(.)='About you' or contains(., 'Connect your GitHub account')] | //label[contains(., 'Course address')]",
    ),
  );
  console.log("ok: IPC works (Git check passed, next setup step shown)");

  const title = await wd("GET", `/session/${session}/title`);
  if (title !== "KGPractica") throw new Error(`unexpected window title: ${title}`);
  console.log("ok: smoke test passed");
} catch (e) {
  failed = true;
  console.error(`smoke test failed: ${e.message}`);
  if (!session) dumpDiagnostics(webviewDir);
} finally {
  if (session) await wd("DELETE", `/session/${session}`).catch(() => undefined);
  stop(driver);
  stop(launched);
  if (usePolicy) setPolicy(null);
}
process.exit(failed ? 1 : 0);
