import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";
import { LessonContext } from "../../markdown/context";
import { LessonMarkdown } from "../../markdown/LessonMarkdown";
import { RuntimeClient } from "../../runtime/client";
import type { WorkerLike } from "../../runtime/client";
import type { FromWorker, ToWorker } from "../../runtime/protocol";
import { CASE_FILE } from "../../runtime/regex/cases";
import { evaluateMatchesJs } from "../../runtime/regex/matches";
import type { MatchCase } from "../../runtime/regex/matches";
import { mockCommands } from "../../test/ipc";
import { vizServices } from "../../test/viz";
import { VizServicesContext } from "../services";
import { RegexDiagram, RegexViz } from "./RegexViz";

/** The real JavaScript matcher behind the worker protocol. */
const jsRegex = new RuntimeClient(() => {
  const w: WorkerLike = {
    onmessage: null,
    onerror: null,
    terminate: () => undefined,
    postMessage: (m: ToWorker) =>
      queueMicrotask(() => {
        const emit = (data: FromWorker) => w.onmessage?.({ data } as MessageEvent<FromWorker>);
        if (m.type === "init") emit({ type: "ready", meta: { engine: "js", version: "1" } });
        if (m.type !== "run") return;
        const c = JSON.parse(m.request.files?.[CASE_FILE] ?? "{}") as MatchCase;
        emit({
          type: "output",
          id: m.id,
          stream: "stdout",
          text: `${JSON.stringify(evaluateMatchesJs(c))}\n`,
        });
        emit({ type: "run-result", id: m.id, result: { exit_code: 0, check_passed: null } });
      }),
  };
  return w;
}, "/");

const services = vizServices({ regex: () => jsRegex });

describe("RegexViz", () => {
  it("draws the pattern, reads it aloud and highlights every match", async () => {
    const { container } = render(
      <VizServicesContext.Provider value={services}>
        <RegexViz
          pattern="(?<year>\d{4})-(\d{2})?"
          flavor="javascript"
          flags={[]}
          samples={["on 2024-12 and 1999-", "nope"]}
        />
      </VizServicesContext.Provider>,
    );
    expect(
      screen.getByRole("region", { name: "Pattern diagram" }).querySelector("svg"),
    ).not.toBeNull();
    expect(
      screen.getByText(/group 1 \(year\): \[digit, 4 times\], then '-', then optionally group 2/),
    ).toBeInTheDocument();
    const matches = await screen.findByRole("region", { name: "Matches in the samples" });
    // The region is there at once; its matches come from the worker.
    await within(matches).findByText(/Match 1: “2024-12”/);
    const marks = matches.querySelectorAll("mark");
    expect(Array.from(marks, (m) => m.textContent)).toEqual([
      "[match 1: 2024-12]",
      "[match 2: 1999-]",
    ]);
    expect(within(matches).getByText(/Match 1: “2024-12”/)).toHaveTextContent(
      "group 1 (year): “2024”; group 2: “12”",
    );
    expect(within(matches).getByText(/Match 2: “1999-”/)).toHaveTextContent(
      "group 2: did not take part",
    );
    expect(within(matches).getByText("No match.")).toBeInTheDocument();
    expect((await axe(container)).violations).toEqual([]);
  });

  it("explains errors and patterns it can't draw", async () => {
    render(
      <VizServicesContext.Provider value={services}>
        <RegexViz pattern="(" flavor="javascript" flags={[]} samples={["x"]} />
      </VizServicesContext.Provider>,
    );
    expect(screen.getByText(/can't be drawn/)).toBeInTheDocument();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /Invalid regular expression|Unterminated group/i,
    );
  });

  it("escapes pattern text instead of rendering it", () => {
    const { container } = render(
      <RegexDiagram pattern={'<img src=x onerror="alert(1)">'} flavor="javascript" flags={[]} />,
    );
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("svg text")?.textContent).toContain("<img");
  });

  it("asks for a pattern when it is empty", () => {
    render(<RegexDiagram pattern="" flavor="python" flags={[]} />);
    expect(screen.getByText("Type a pattern to see its diagram.")).toBeInTheDocument();
  });
});

describe("interactive regex blocks", () => {
  it("loads the author's pattern and samples", async () => {
    mockCommands({
      get_visualization_data: () => ({
        flavor: "javascript",
        pattern: "a+",
        flags: ["ignore_case"],
        samples: ["AAb"],
        description: "Runs of a.",
      }),
    });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <LessonContext.Provider
          value={{ contentId: "py", moduleId: "m1", lessonFiles: {}, onOpenModule: vi.fn() }}
        >
          <VizServicesContext.Provider value={services}>
            <LessonMarkdown markdown={':::interactive{type="regex" id="runs"}\n:::'} />
          </VizServicesContext.Provider>
        </LessonContext.Provider>
      </QueryClientProvider>,
    );
    expect(await screen.findByText("Runs of a.")).toBeInTheDocument();
    expect(screen.getByText(/with ignore case/)).toBeInTheDocument();
    expect(await screen.findByText(/Match 1: “AA”/)).toBeInTheDocument();
  });
});

describe("regex activities", () => {
  it("draw the learner's pattern as they type", async () => {
    const { RegexWorkspace } = await import("../../activities/coder/RegexWorkspace");
    const { CoderServicesContext } = await import("../../activities/coder/services");
    const { NO_PACKS } = await import("../../test/packs");
    render(
      <CoderServicesContext.Provider
        value={{
          runtime: () => jsRegex,
          runtimeLabel: () => "",
          loadDataset: () => Promise.reject(new Error("none")),
          saveDraft: () => Promise.resolve(),
          loadTddHarness: () => Promise.reject(new Error("none")),
          packs: NO_PACKS,
        }}
      >
        <RegexWorkspace
          data={{
            id: "rx",
            flavor: "javascript",
            flags: [],
            starterPattern: "",
            mustMatch: ["ab"],
            mustNotMatch: [],
            groups: [],
          }}
          disabled={false}
          feedback={null}
          draft={null}
          onSubmit={vi.fn()}
        />
      </CoderServicesContext.Provider>,
    );
    expect(screen.getByText("Type a pattern to see its diagram.")).toBeInTheDocument();
    await userEvent.type(screen.getByRole("textbox", { name: /Pattern/ }), "ab|c");
    expect(screen.getByText("Reads as:").parentElement).toHaveTextContent("either 'ab', or 'c'");
  });
});
