// @vitest-environment node
import { createRequire } from "node:module";
import { dirname } from "node:path";
import { loadPyodide } from "pyodide";
import initSqlJs from "sql.js";
import { beforeAll, describe, expect, it } from "vitest";
import { createPythonEngine } from "./python/engine";
import { loadCoursePackages } from "./python/packages";
import type { PythonEngine } from "./python/engine";
import { createSqlEngine, formatRow } from "./sql/engine";
import type { SqlEngine } from "./sql/engine";

const require = createRequire(import.meta.url);

function collect() {
  const out = { stdout: "", stderr: "" };
  return { out, sink: (stream: "stdout" | "stderr", text: string) => (out[stream] += text) };
}

describe("Python engine (real Pyodide)", () => {
  let py: PythonEngine;
  beforeAll(async () => {
    const pyodide = await loadPyodide({
      indexURL: dirname(require.resolve("pyodide/package.json")),
    });
    py = createPythonEngine(pyodide);
  }, 120_000);

  it("runs a program with stdin until end-of-file", () => {
    const { out, sink } = collect();
    const r = py.run(
      {
        source:
          "a = int(input())\nb = int(input())\nprint(a + b)\ntry:\n    input()\nexcept EOFError:\n    print('eof')",
        stdin: "2\n3\n",
      },
      sink,
    );
    expect(out.stdout).toBe("5\neof\n");
    expect(r.exit_code).toBe(0);
  });

  it("never gives a program the input that an earlier one left unread", () => {
    const echo = (stdin: string) => {
      const { out, sink } = collect();
      py.run({ source: "print(input())", stdin }, sink);
      return out;
    };
    const { sink } = collect();
    py.run({ source: "print(input())", stdin: "0\n7\nBAA\n" }, sink);
    expect(echo("1\n")).toEqual({ stdout: "1\n", stderr: "" });
    // Nor after a program that never reads, stops with an error, or closes or replaces a stream.
    for (const source of [
      "print('no input')",
      "input()\nraise ValueError('stop')",
      "import sys\nsys.stdin.close()",
      "import io, sys\nsys.stdin = io.StringIO('x')\nsys.stdout = io.StringIO()\nsys.stderr = io.StringIO()",
    ]) {
      py.run({ source, stdin: "5\n6\n" }, sink);
      expect(echo("2\n"), source).toEqual({ stdout: "2\n", stderr: "" });
    }
    // An empty input stays empty.
    py.run({ source: "input()", stdin: "5\n6\n" }, sink);
    expect(echo("").stderr).toContain("EOFError");
  });

  it("reads interactive input line by line, with prompts shown first", () => {
    const { out, sink } = collect();
    const lines = ["Ada\n", null];
    const seen: string[] = [];
    const r = py.run(
      {
        source:
          "name = input('Name? ')\nprint('Hi', name)\ntry:\n    input()\nexcept EOFError:\n    print('done')",
        stdin: "ignored",
      },
      sink,
      () => {
        seen.push(out.stdout);
        return lines.shift() ?? null;
      },
    );
    expect(r.exit_code).toBe(0);
    expect(seen[0]).toBe("Name? ");
    expect(out.stdout).toBe("Name? Hi Ada\ndone\n");
  });

  it("reports uncaught errors without the harness frame", () => {
    const { out, sink } = collect();
    const r = py.run({ source: "x = 1\nprint(y)", stdin: "" }, sink);
    expect(r.exit_code).toBe(1);
    expect(out.stderr).toContain('File "main.py", line 2');
    expect(out.stderr).toContain("NameError: name 'y' is not defined");
    expect(out.stderr).not.toContain("_kg_run");
  });

  it("reports syntax errors with the line", () => {
    const { out, sink } = collect();
    const r = py.run({ source: "print(1 +)", stdin: "" }, sink);
    expect(r.exit_code).toBe(1);
    expect(out.stderr).toMatch(/line 1/);
    expect(out.stderr).toContain("SyntaxError");
  });

  it("maps sys.exit to exit codes", () => {
    const { sink } = collect();
    expect(py.run({ source: "import sys\nsys.exit(3)", stdin: "" }, sink).exit_code).toBe(3);
    expect(py.run({ source: "import sys\nsys.exit()", stdin: "" }, sink).exit_code).toBe(0);
    const msg = collect();
    expect(py.run({ source: "raise SystemExit('bye')", stdin: "" }, msg.sink).exit_code).toBe(1);
    expect(msg.out.stderr).toBe("bye\n");
  });

  it("runs check snippets in the program's namespace", () => {
    const { sink } = collect();
    const ok = py.run(
      { source: "def add(a, b):\n    return a + b", stdin: "", check: "assert add(2, 3) == 5" },
      sink,
    );
    expect(ok.check_passed).toBe(true);
    const bad = py.run(
      {
        source: "def add(a, b):\n    return a - b",
        stdin: "",
        check: "assert add(2, 3) == 5, 'add(2, 3) should be 5'",
      },
      sink,
    );
    expect(bad.check_passed).toBe(false);
    expect(bad.check_message).toBe("AssertionError: add(2, 3) should be 5");
    expect(py.run({ source: "x = 1", stdin: "" }, sink).check_passed).toBeNull();
  });

  it("gives every run a fresh namespace and its own input files", () => {
    const first = collect();
    py.run({ source: "leak = 42", stdin: "" }, first.sink);
    const second = collect();
    const r = py.run(
      {
        source: "print(open('data.txt').read())\nprint('leak' in globals())",
        stdin: "",
        files: { "data.txt": "hello" },
      },
      second.sink,
    );
    expect(r.exit_code).toBe(0);
    expect(second.out.stdout).toBe("hello\nFalse\n");
  });

  it("runs a project: folders, imports between files, and fresh imports each run (ADR-0022)", () => {
    const project = (helper: string) => ({
      source: "from report import total\nprint(total())\nprint(open('templates/page.html').read())",
      stdin: "",
      entry: "app.py",
      files: { "report.py": helper, "templates/page.html": "<h1>Hi</h1>" },
    });
    const first = collect();
    expect(py.run(project("def total():\n    return 1\n"), first.sink).exit_code).toBe(0);
    expect(first.out.stdout).toBe("1\n<h1>Hi</h1>\n");
    // The learner edits report.py: the next run must not reuse the old module.
    const second = collect();
    py.run(project("def total():\n    return 2\n"), second.sink);
    expect(second.out.stdout).toBe("2\n<h1>Hi</h1>\n");
    // Tracebacks name the entry file; files never land outside the run folder.
    const third = collect();
    const r = py.run(
      {
        source: "import os\nprint(os.path.exists('/home/pyodide/escape.txt'))\nboom",
        stdin: "",
        entry: "app.py",
        files: { "../escape.txt": "x" },
      },
      third.sink,
    );
    expect(r.exit_code).toBe(1);
    expect(third.out.stdout).toBe("False\n");
    expect(third.out.stderr).toContain('File "app.py", line 3');
  });

  it("loads a course package from local bytes, with no network (ADR-0023)", async () => {
    // Build a small wheel with Python's own zipfile, then load it the way the worker does.
    const pyodide = await loadPyodide({
      indexURL: dirname(require.resolve("pyodide/package.json")),
    });
    pyodide.runPython(`
import zipfile
files = {
  "hello_kg/__init__.py": "def greet(n):\\n    return 'Hello, ' + n\\n",
  "hello_kg-1.0.dist-info/METADATA": "Metadata-Version: 2.1\\nName: hello-kg\\nVersion: 1.0\\n",
  "hello_kg-1.0.dist-info/WHEEL": "Wheel-Version: 1.0\\nRoot-Is-Purelib: true\\nTag: py3-none-any\\n",
  "hello_kg-1.0.dist-info/RECORD": "",
}
with zipfile.ZipFile("/tmp/built.whl", "w") as z:
    for k, v in files.items():
        z.writestr(k, v)
`);
    const bytes = pyodide.FS.readFile("/tmp/built.whl");
    const asked: string[] = [];
    await loadCoursePackages(
      pyodide,
      ["kgpractica-asset://localhost/_packages/c/hello_kg-1.0-py3-none-any.whl"],
      (url) => {
        asked.push(url);
        return Promise.resolve(bytes);
      },
    );
    expect(asked).toHaveLength(1);
    const engine = createPythonEngine(pyodide);
    const { out, sink } = collect();
    engine.run({ source: "from hello_kg import greet\nprint(greet('Asha'))", stdin: "" }, sink);
    expect(out.stderr).toBe("");
    expect(out.stdout).toBe("Hello, Asha\n");
    await expect(
      loadCoursePackages(pyodide, ["x/../evil.py"], () => Promise.resolve(bytes)),
    ).rejects.toThrow("unexpected name");
  }, 120_000);

  it("turns Flask's app.run() into a note instead of a server (ADR-0024)", () => {
    // A stand-in flask module: the real one would try to open a socket here.
    const fake =
      "class Flask:\n    def __init__(self, name):\n        pass\n    def run(self, *a, **k):\n        raise OSError('no server in the sandbox')\n";
    const out = collect();
    const r = py.run(
      {
        source:
          "from flask import Flask\napp = Flask(__name__)\nif __name__ == '__main__':\n    app.run(debug=True)\n",
        stdin: "",
        entry: "app.py",
        files: { "flask.py": fake },
      },
      out.sink,
    );
    expect(out.out.stderr).toBe("");
    expect(r.exit_code).toBe(0);
    expect(out.out.stdout).toBe("Your app is ready. Open Preview to see its pages.\n");
  });

  it("previews a page from a WSGI app, inlining its CSS and images (ADR-0024)", () => {
    // A plain WSGI app stands in for Flask, which the tests can't download.
    const app = [
      "def app(environ, start_response):",
      "    path = environ['PATH_INFO']",
      "    if path == '/static/site.css':",
      "        start_response('200 OK', [('Content-Type', 'text/css')])",
      "        return [b'h1 { color: red }']",
      "    if path == '/static/dot.png':",
      "        start_response('200 OK', [('Content-Type', 'image/png')])",
      "        return [b'PNG']",
      "    if path == '/':",
      "        start_response('200 OK', [('Content-Type', 'text/html; charset=utf-8')])",
      '        return [b\'<link rel="stylesheet" href="/static/site.css"><h1>Hi \' + environ[\'QUERY_STRING\'].encode() + b\'</h1><img src="/static/dot.png"><img src="https://evil.example/x.png">\']',
      "    start_response('404 NOT FOUND', [('Content-Type', 'text/plain')])",
      "    return [b'nothing here']",
      "print('started')",
    ].join("\n");
    const page = collect();
    const r = py.run(
      { source: app, stdin: "", entry: "app.py", preview: { path: "/?asha", app: "app" } },
      page.sink,
    );
    expect(r.exit_code).toBe(0);
    expect(page.out.stdout).toBe("started\n");
    expect(r.page?.status).toBe("200 OK");
    expect(r.page?.body).toContain("<style>h1 { color: red }</style>");
    expect(r.page?.body).toContain("<h1>Hi asha</h1>");
    expect(r.page?.body).toContain('src="data:image/png;base64,UE5H"');
    // Nothing outside the app is fetched; the frame can't load it either.
    expect(r.page?.body).toContain('src="https://evil.example/x.png"');

    const missing = collect();
    const notFound = py.run(
      { source: app, stdin: "", preview: { path: "/nope", app: "app" } },
      missing.sink,
    );
    expect(notFound.page).toMatchObject({ status: "404 NOT FOUND", body: "nothing here" });

    const wrong = collect();
    const noApp = py.run(
      { source: "x = 1", stdin: "", preview: { path: "/", app: "app" } },
      wrong.sink,
    );
    expect(noApp.exit_code).toBe(1);
    expect(wrong.out.stderr).toContain("No web app called 'app' was found in your code.");
  });

  it("gives course code no route to JavaScript", () => {
    for (const name of ["js", "pyodide_js", "pyodide.http", "micropip"]) {
      const { out, sink } = collect();
      const r = py.run({ source: `import ${name}`, stdin: "" }, sink);
      expect(r.exit_code, name).toBe(1);
      expect(out.stderr).toMatch(/ImportError|ModuleNotFoundError/);
    }
  });
});

describe("SQL engine (real sql.js)", () => {
  let sql: SqlEngine;
  const DATASET =
    "CREATE TABLE products (id INTEGER PRIMARY KEY, name TEXT, price REAL, note BLOB);" +
    "INSERT INTO products VALUES (1, 'Pen', 1.5, NULL), (2, 'Book', 12.0, X'CAFE');";
  beforeAll(async () => {
    const SQL = await initSqlJs();
    sql = createSqlEngine(SQL, "1.17.0");
  });

  it("prints rows like the sqlite3 shell", () => {
    const { out, sink } = collect();
    const r = sql.run(
      {
        source:
          "SELECT COUNT(*) FROM products; SELECT name, price, note FROM products ORDER BY id;",
        stdin: "",
        dataset: DATASET,
      },
      sink,
    );
    expect(r.exit_code).toBe(0);
    expect(out.stdout).toBe("2\nPen|1.5|\nBook|12|X'CAFE'\n");
    expect(formatRow([null, 1, "a"])).toBe("|1|a");
  });

  it("reports errors on stderr with exit code 1", () => {
    const { out, sink } = collect();
    const r = sql.run({ source: "SELECT * FROM nope;", stdin: "", dataset: DATASET }, sink);
    expect(r.exit_code).toBe(1);
    expect(out.stderr).toBe("Error: no such table: nope\n");
  });

  it("starts every run from a fresh copy of the dataset", () => {
    sql.run({ source: "DELETE FROM products;", stdin: "", dataset: DATASET }, collect().sink);
    expect(
      sql.query({ source: "SELECT COUNT(*) AS n FROM products", dataset: DATASET }).rows,
    ).toEqual([[2]]);
  });

  it("returns the last result set for sql-query activities", () => {
    const r = sql.query({
      source: "SELECT 1; SELECT name FROM products WHERE price > 10;",
      dataset: DATASET,
    });
    expect(r).toEqual({ columns: ["name"], rows: [["Book"]], truncated: false });
    const empty = sql.query({
      source: "SELECT name FROM products WHERE price > 100",
      dataset: DATASET,
    });
    expect(empty.columns).toEqual(["name"]);
    expect(empty.rows).toEqual([]);
    expect(sql.query({ source: "SELEC name", dataset: DATASET }).error).toMatch(/syntax error/);
  });

  it("caps result rows", () => {
    const r = sql.query({
      source:
        "WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM n WHERE x < 20000) SELECT x FROM n",
    });
    expect(r.rows).toHaveLength(10_000);
    expect(r.truncated).toBe(true);
  });

  it("allows ATTACH only for in-memory databases", () => {
    expect(sql.query({ source: "ATTACH ':memory:' AS scratch; SELECT 1 AS one" }).rows).toEqual([
      [1],
    ]);
    expect(sql.query({ source: "ATTACH DATABASE 'file.db' AS f" }).error).toMatch(/in-memory/);
  });

  it("reports a broken dataset clearly", () => {
    const { out, sink } = collect();
    expect(
      sql.run({ source: "SELECT 1", stdin: "", dataset: "CREATE TABLE (" }, sink).exit_code,
    ).toBe(1);
    expect(out.stderr).toMatch(/dataset could not be loaded/);
  });
});
