import type { PyodideAPI } from "pyodide";
import type { PreviewPage, RunRequest, RunResult } from "../protocol";
import { TRACE_LIMITS, TRACER } from "./tracer";

type Sink = (stream: "stdout" | "stderr", text: string) => void;
type EngineResult = Pick<RunResult, "exit_code" | "check_passed" | "check_message" | "page">;

/** Runs learner code in a fresh namespace; the harness frame is hidden from tracebacks. */
const HARNESS = String.raw`
import os, sys, traceback

def _kg_print_error(e):
    tb = e.__traceback__.tb_next if e.__traceback__ is not None else None
    traceback.print_exception(type(e), e, tb)

_KG_RUNS = "/home/pyodide/run-"
_KG_READY_NOTE = "Your app is ready. Open Preview to see its pages."

def _kg_patch_web():
    # Beginners end app.py with app.run(). A real server can't start in the sandbox, so
    # Flask's run() says where to look instead (ADR-0024).
    import importlib.util
    if "flask" not in sys.modules and importlib.util.find_spec("flask") is None:
        return
    import flask
    if getattr(flask.Flask.run, "_kg", False):
        return
    def run(self, *args, **kwargs):
        print(_KG_READY_NOTE)
    run._kg = True
    flask.Flask.run = run

_KG_PAGE_LIMIT = 2_000_000
_KG_ASSET_LIMIT = 500_000

def _kg_call(app, target):
    # One GET request straight to the WSGI app: no server, no network.
    import io
    from wsgiref.util import setup_testing_defaults
    path, _, query = target.partition("?")
    environ = {}
    setup_testing_defaults(environ)
    environ.update({
        "PATH_INFO": path or "/",
        "QUERY_STRING": query,
        "REQUEST_METHOD": "GET",
        "wsgi.input": io.BytesIO(b""),
        "wsgi.errors": sys.stderr,
    })
    state = {}
    def start_response(status, headers, exc_info=None):
        state["status"] = status
        state["headers"] = headers
        return lambda data: None
    chunks = app(environ, start_response)
    try:
        body = b"".join(chunks)
    finally:
        close = getattr(chunks, "close", None)
        if close is not None:
            close()
    headers = {k.lower(): v for k, v in state.get("headers", [])}
    return state.get("status", "500 INTERNAL SERVER ERROR"), headers.get("content-type", ""), body

def _kg_inline(app, html):
    # The preview frame loads nothing itself: the app's own CSS and images are put inline.
    import base64, mimetypes, re
    def local(url):
        return url.startswith("/") and not url.startswith("//")
    def attr(tag, name):
        m = re.search(r"\b" + name + r"""\s*=\s*["']([^"']*)["']""", tag, re.I)
        return m.group(1) if m else None
    def link(m):
        tag = m.group(0)
        href = attr(tag, "href")
        if (attr(tag, "rel") or "").lower() != "stylesheet" or not href or not local(href):
            return tag
        status, _, body = _kg_call(app, href)
        if not status.startswith("200") or len(body) > _KG_ASSET_LIMIT:
            return tag
        return "<style>" + body.decode("utf-8", "replace").replace("</", "<\\/") + "</style>"
    def img(m):
        tag = m.group(0)
        src = attr(tag, "src")
        if not src or not local(src):
            return tag
        status, ctype, body = _kg_call(app, src)
        if not status.startswith("200") or len(body) > _KG_ASSET_LIMIT:
            return tag
        kind = ctype.split(";")[0] or mimetypes.guess_type(src)[0] or "application/octet-stream"
        data = "data:" + kind + ";base64," + base64.b64encode(body).decode()
        return tag.replace(src, data, 1)
    html = re.sub(r"<link\b[^>]*>", link, html, flags=re.I)
    return re.sub(r"<img\b[^>]*>", img, html, flags=re.I)

def _kg_page(ns, path, app_name):
    import json
    app = ns.get(app_name)
    if app is None or not callable(app):
        raise NameError("No web app called '" + app_name + "' was found in your code.")
    status, ctype, body = _kg_call(app, path)
    page = {"status": status, "content_type": ctype, "body": "", "truncated": len(body) > _KG_PAGE_LIMIT}
    body = body[:_KG_PAGE_LIMIT]
    if ctype.startswith("text/html"):
        page["body"] = _kg_inline(app, body.decode("utf-8", "replace"))
    elif ctype.startswith("text/") or "json" in ctype:
        page["body"] = body.decode("utf-8", "replace")
    return json.dumps(page)

def _kg_run(source, check, files, workdir, filename, preview_path=None, preview_app=None):
    os.makedirs(workdir, exist_ok=True)
    os.chdir(workdir)
    for name, text in files.items():
        # Files stay inside the run folder; nested folders (templates/) are created.
        if name.startswith("/") or ".." in name.split("/"):
            continue
        folder = os.path.dirname(name)
        if folder:
            os.makedirs(folder, exist_ok=True)
        with open(name, "w", encoding="utf-8") as f:
            f.write(text)
    # Project files import each other (ADR-0022): this run's folder is first on the path, and
    # modules loaded from earlier runs are forgotten so every run sees the current code.
    sys.path[:] = [p for p in sys.path if not p.startswith(_KG_RUNS)]
    sys.path.insert(0, workdir)
    for mod_name, mod in list(sys.modules.items()):
        if (getattr(mod, "__file__", None) or "").startswith(_KG_RUNS):
            del sys.modules[mod_name]
    # Python keeps input that a program did not read, and the next program would get it. Each run
    # starts with an empty standard input, and with the real output if a program replaced it.
    sys.stdin = open(0, encoding="utf-8", closefd=False)
    sys.stdout = sys.__stdout__
    sys.stderr = sys.__stderr__
    ns = {"__name__": "__main__", "__file__": os.path.join(workdir, filename)}
    exit_code = 0
    page = None
    try:
        _kg_patch_web()
        exec(compile(source, filename, "exec"), ns)
    except SystemExit as e:
        if e.code is None:
            exit_code = 0
        elif isinstance(e.code, int):
            exit_code = e.code & 0xFF
        else:
            print(e.code, file=sys.stderr)
            exit_code = 1
    except BaseException as e:
        _kg_print_error(e)
        exit_code = 1
    finally:
        sys.stdout.flush()
        sys.stderr.flush()
    check_passed = None
    check_message = None
    if check is not None:
        try:
            exec(compile(check, "check.py", "exec"), ns)
            check_passed = True
        except BaseException as e:
            check_passed = False
            check_message = "".join(traceback.format_exception_only(type(e), e)).strip()
    if preview_path is not None and exit_code == 0:
        try:
            page = _kg_page(ns, preview_path, preview_app or "app")
        except BaseException as e:
            _kg_print_error(e)
            exit_code = 1
        finally:
            sys.stdout.flush()
            sys.stderr.flush()
    return [exit_code, check_passed, check_message, page]

# Course code gets no route to JavaScript or the network from Python.
for _name in ("js", "pyodide_js", "pyodide.http", "micropip"):
    sys.modules[_name] = None
del _name
`;

export interface PythonEngine {
  /** `readLine` makes standard input interactive: it returns a line, or `null` for end-of-file. */
  run(request: RunRequest, sink: Sink, readLine?: () => string | null): EngineResult;
  /** A step-by-step trace for viz:python-trace@1, as parsed JSON (validated by the caller). */
  trace(source: string, stdin: string): unknown;
  version: string;
}

/** Wraps a loaded Pyodide. One run at a time; each run gets a new namespace and directory. */
export function createPythonEngine(pyodide: PyodideAPI): PythonEngine {
  pyodide.runPython(HARNESS);
  pyodide.runPython(TRACER);
  const traceFn = pyodide.globals.get("_kg_trace") as (...args: unknown[]) => string;
  const run = pyodide.globals.get("_kg_run") as (...args: unknown[]) => {
    toJs(): unknown[];
    destroy(): void;
  };
  let counter = 0;

  function writer(stream: "stdout" | "stderr", sink: Sink) {
    const decoder = new TextDecoder();
    return {
      write(buffer: Uint8Array): number {
        sink(stream, decoder.decode(buffer, { stream: true }));
        return buffer.length;
      },
    };
  }

  return {
    version: pyodide.version,
    trace(source, stdin) {
      const { steps, objects, items, chars } = TRACE_LIMITS;
      return JSON.parse(traceFn(source, stdin, steps, objects, items, chars)) as unknown;
    },
    run(request, sink, readLine) {
      counter += 1;
      let stdinUsed = false;
      pyodide.setStdin({
        stdin: () => {
          if (readLine) return readLine();
          if (stdinUsed || request.stdin === "") return null;
          stdinUsed = true;
          return request.stdin;
        },
      });
      pyodide.setStdout(writer("stdout", sink));
      pyodide.setStderr(writer("stderr", sink));
      const files = pyodide.toPy(request.files ?? {});
      try {
        const proxy = run(
          request.source,
          // `undefined` becomes Python None; JS `null` would become `jsnull`.
          request.check,
          files,
          `/home/pyodide/run-${String(counter)}`,
          request.entry ?? "main.py",
          request.preview?.path,
          request.preview?.app,
        );
        const [exitCode, checkPassed, checkMessage, page] = proxy.toJs();
        proxy.destroy();
        const result: EngineResult = {
          exit_code: typeof exitCode === "number" ? exitCode : 1,
          check_passed: typeof checkPassed === "boolean" ? checkPassed : null,
        };
        if (typeof checkMessage === "string") result.check_message = checkMessage;
        if (typeof page === "string") result.page = JSON.parse(page) as PreviewPage;
        return result;
      } finally {
        files.destroy();
      }
    },
  };
}
