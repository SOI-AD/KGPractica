import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";
import { mockCommands } from "../test/ipc";
import { LessonContext } from "./context";
import { LessonMarkdown } from "./LessonMarkdown";
import { VizServicesContext } from "../viz/services";
import type { VizServices } from "../viz/services";
import type { RuntimeClient } from "../runtime/client";

vi.mock("mermaid", () => ({
  default: {
    initialize: vi.fn(),
    render: vi.fn((_id: string, source: string) => {
      if (source.includes("TOO_MANY")) {
        const nodes = Array.from(
          { length: 201 },
          (_, i) => `<g class="node" id="n${String(i)}"></g>`,
        ).join("");
        return Promise.resolve({ svg: `<svg xmlns="http://www.w3.org/2000/svg">${nodes}</svg>` });
      }
      return Promise.resolve({
        svg: '<svg xmlns="http://www.w3.org/2000/svg"><script>window.pwned=1</script><g class="node" onclick="x()"><text>A</text></g></svg>',
      });
    }),
  },
}));

const players: { setFrame: ReturnType<typeof vi.fn>; play: ReturnType<typeof vi.fn> }[] = [];
vi.mock("@lottiefiles/dotlottie-web", () => ({
  DotLottie: class {
    static setWasmUrl = vi.fn();
    totalFrames = 30;
    setFrame = vi.fn();
    play = vi.fn();
    pause = vi.fn();
    destroy = vi.fn();
    constructor() {
      players.push(this);
    }
    addEventListener(type: string, listener: () => void) {
      if (type === "load") setTimeout(listener, 0);
    }
  },
}));
vi.mock("@lottiefiles/dotlottie-web/dotlottie-player.wasm?url", () => ({
  default: "/assets/player.wasm",
}));

afterEach(() => {
  vi.unstubAllGlobals();
  players.length = 0;
});

function renderLesson(markdown: string, onOpenModule = vi.fn(), viz?: VizServices) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const tree = (
    <QueryClientProvider client={client}>
      <LessonContext.Provider
        value={{
          contentId: "py",
          moduleId: "m1",
          lessonFiles: { m1: "modules/m1/lesson.md", m2: "modules/m2/lesson.md" },
          onOpenModule,
        }}
      >
        <main>
          <LessonMarkdown markdown={markdown} />
        </main>
      </LessonContext.Provider>
    </QueryClientProvider>
  );
  return render(
    viz ? <VizServicesContext.Provider value={viz}>{tree}</VizServicesContext.Provider> : tree,
  );
}

describe("safety", () => {
  it("never renders raw HTML", () => {
    const { container } = renderLesson(
      'Hello <script>window.pwned=1</script> <img src=x onerror="alert(1)"> <iframe src="https://evil"></iframe>\n\n<div onclick="x()">block</div>',
    );
    expect(container.querySelector("script, iframe, [onerror], [onclick]")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByText(/Hello/)).toBeInTheDocument();
  });

  it("shows unknown directives visibly and keeps prose colons", () => {
    renderLesson(':::script{src="x.js"}\nalert(1)\n:::\n\nRatio 3:4 and note:here and ::leaf');
    expect(screen.getByRole("note", { name: "Unsupported content" })).toHaveTextContent(
      "“script” block",
    );
    expect(screen.queryByText("alert(1)")).toBeNull();
    expect(screen.getByText(/Ratio 3:4 and note:here/)).toBeInTheDocument();
  });

  it("does not follow unsafe or unknown links", () => {
    const { container } = renderLesson(
      "[a](javascript:alert(1)) [b](http://example.org) [c](data:text/html,x) [d](notes/other.md) [e](mailto:x@y.z)",
    );
    for (const a of container.querySelectorAll("a")) {
      expect(a.getAttribute("href") ?? "").not.toMatch(/^(javascript|http:|data|mailto)/);
    }
    expect(screen.getByText("d").tagName).toBe("SPAN");
  });

  it("asks before opening https links in the browser", async () => {
    const calls: Record<string, unknown>[] = [];
    mockCommands({ open_external_url: (args) => calls.push(args) });
    renderLesson("Read [the docs](https://docs.python.org/3/).");
    await userEvent.click(screen.getByRole("link", { name: /the docs/ }));
    const dialog = screen.getByRole("dialog", { name: "Open in your browser?" });
    expect(dialog).toHaveTextContent("https://docs.python.org/3/");
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(calls).toEqual([]);
    await userEvent.click(screen.getByRole("link", { name: /the docs/ }));
    await userEvent.click(screen.getByRole("button", { name: "Open link" }));
    await waitFor(() => expect(calls).toEqual([{ url: "https://docs.python.org/3/" }]));
  });

  it("opens links to other lessons in the app", async () => {
    const open = vi.fn();
    renderLesson("See [module 2](modules/m2/lesson.md).", open);
    await userEvent.click(screen.getByRole("link", { name: "module 2" }));
    expect(open).toHaveBeenCalledWith("m2");
  });
});

describe("content blocks", () => {
  it("renders callouts with a text label", () => {
    renderLesson(':::callout{type="tip" title="Remember"}\nUse **names**.\n:::');
    const callout = screen.getByRole("complementary", { name: "Tip: Remember" });
    expect(callout).toHaveTextContent("Use names.");
  });

  it("serves images through the asset protocol", () => {
    renderLesson(
      ':::image{src="assets/images/diagram.png" alt="A diagram"}\n:::\n\n![Inline](assets/a.png)',
    );
    const img = screen.getByRole("img", { name: "A diagram" });
    expect(img.getAttribute("src")).toMatch(
      /kgpractica-asset.*\/py\/assets\/images\/diagram\.png$/,
    );
    expect(screen.getByRole("img", { name: "Inline" })).toBeInTheDocument();
  });

  it("shows code without running it", () => {
    renderLesson("```python trace\nprint(1)\n```\n\n```c\nint main(void) { return 0; }\n```");
    const code = (text: string) =>
      screen.getByText((_, el) => el?.tagName === "CODE" && el.textContent === text);
    expect(code("print(1)").closest("pre")).not.toBeNull();
    // Highlighted, but the text is unchanged.
    expect(code("print(1)").querySelector("[class^='tok-']")).not.toBeNull();
    expect(code("int main(void) { return 0; }")).toBeInTheDocument();
    // Only the `python trace` block offers Visualize, and nothing runs before the click.
    expect(screen.getAllByRole("button", { name: "Visualize" })).toHaveLength(1);
    expect(screen.queryByRole("region", { name: "Python execution" })).toBeNull();
    // Trace blocks visualize instead of Try it; C has no Try it.
    expect(screen.queryByRole("button", { name: "Try it" })).toBeNull();
    expect(screen.getAllByRole("button", { name: "Copy" })).toHaveLength(2);
    expect(screen.getByText("Python")).toBeInTheDocument();
  });

  it("copies an example and opens Try it without running anything", async () => {
    const run = vi.fn(() =>
      Promise.resolve({
        stdout: "Asha\n",
        stderr: "",
        exit_code: 0,
        check_passed: null,
        timed_out: false,
        output_limited: false,
      }),
    );
    const start = vi.fn(() => Promise.resolve({ name: "python", version: "3.12" }));
    const python = { status: "ready", start, run } as unknown as RuntimeClient;
    const viz = { python: () => python } as unknown as VizServices;
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    renderLesson(
      "```python\nname = 'Asha'\nprint(name)\n```\n\n```output\nAsha\n```",
      vi.fn(),
      viz,
    );
    await userEvent.click(screen.getAllByRole("button", { name: "Copy" })[0] as HTMLElement);
    expect(writeText).toHaveBeenCalledWith("name = 'Asha'\nprint(name)");
    expect(await screen.findByText("Copied")).toBeInTheDocument();

    // Output blocks are shown, never runnable.
    expect(screen.getAllByRole("button", { name: "Try it" })).toHaveLength(1);
    await userEvent.click(screen.getByRole("button", { name: "Try it" }));
    const panel = screen.getByRole("region", { name: "Try it yourself" });
    expect(within(panel).getByRole("textbox", { name: "Example code" })).toHaveTextContent(
      "print(name)",
    );
    expect(within(panel).getByRole("button", { name: "Run" })).toBeInTheDocument();
    // Python loads as soon as the panel opens, but no code runs before Run.
    expect(start).toHaveBeenCalledTimes(1);
    expect(run).not.toHaveBeenCalled();
    await userEvent.click(within(panel).getByRole("button", { name: "Run" }));
    expect(run).toHaveBeenCalledWith({
      source: "name = 'Asha'\nprint(name)",
      stdin: "",
      interactive: false,
    });
    expect(await within(panel).findByLabelText("Program output")).toHaveTextContent("Asha");
    expect(within(panel).getByText("Finished.")).toBeInTheDocument();
    await userEvent.click(within(panel).getByRole("button", { name: "Close Try it" }));
    expect(screen.queryByRole("region", { name: "Try it yourself" })).toBeNull();
  });

  it("sanitizes Mermaid output", async () => {
    const { container } = renderLesson("```mermaid\ngraph TD\n  A --> B\n```\n\nA goes to B.");
    const figure = await screen.findByRole("img", { name: /Diagram/ });
    expect(figure.querySelector("svg")).not.toBeNull();
    expect(container.querySelector("script, [onclick]")).toBeNull();
  });

  it("enforces Mermaid limits", async () => {
    renderLesson("```mermaid\ngraph TD\nTOO_MANY\n```");
    expect(await screen.findByRole("note", { name: "Diagram unavailable" })).toHaveTextContent(
      "more nodes",
    );
  });

  it("plays local video with captions and no autoplay", () => {
    const { container } = renderLesson(
      ':::video{src="assets/video/demo.mp4" captions="assets/video/demo.vtt" title="Demo"}\n:::',
    );
    const video = container.querySelector("video");
    expect(video).not.toBeNull();
    expect(video?.hasAttribute("autoplay")).toBe(false);
    expect(video?.querySelector('track[kind="captions"]')?.getAttribute("src")).toMatch(
      /demo\.vtt$/,
    );
  });

  it("loads nothing from a video provider before consent", async () => {
    const calls: [string, Record<string, unknown>][] = [];
    mockCommands({
      open_video_embed: (args) => calls.push(["embed", args]),
      get_text_asset: (args) => {
        calls.push(["text", args]);
        return "# Transcript\n\nHello.";
      },
    });
    renderLesson(
      ':::video-embed{provider="youtube" id="dQw4w9WgXcQ" title="Intro" transcript="assets/t.md"}\n:::',
    );
    expect(calls).toEqual([]);
    await userEvent.click(screen.getByRole("button", { name: "Play online video" }));
    expect(screen.getByRole("dialog", { name: "Open YouTube?" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Open YouTube" }));
    await waitFor(() =>
      expect(calls).toEqual([
        ["embed", { provider: "youtube", videoId: "dQw4w9WgXcQ", title: "Intro" }],
      ]),
    );
  });

  it("shows the transcript instead of online video when offline", async () => {
    vi.stubGlobal("navigator", { ...navigator, onLine: false });
    mockCommands({ get_text_asset: () => "Spoken words." });
    renderLesson(
      ':::video-embed{provider="vimeo" id="123" title="Intro" transcript="assets/t.md"}\n:::',
    );
    expect(screen.getByText(/Online video unavailable offline/)).toHaveAttribute("role", "status");
    expect(screen.queryByRole("button", { name: "Play online video" })).toBeNull();
    expect(await screen.findByText("Spoken words.")).toBeInTheDocument();
  });

  it("animations never autoplay and offer a slider under reduced motion", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(new Response('{"v":"5.7"}'))),
    );
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
    );
    renderLesson(
      ':::animation{src="assets/animations/sort.json" alt="Bars sorting" loop="false"}\n:::',
    );
    expect(screen.getByRole("img", { name: "Bars sorting" }).tagName).toBe("CANVAS");
    const slider = await screen.findByRole("slider", { name: "Step through the animation" });
    await waitFor(() => expect(slider).not.toBeDisabled());
    fireEvent.change(slider, { target: { value: "1" } });
    expect(players[0]?.setFrame).toHaveBeenCalledWith(1);
    expect(players[0]?.play).not.toHaveBeenCalled();
  });

  it("marks visualization types this version doesn't have as unavailable", () => {
    renderLesson(':::interactive{type="future-chart" id="x"}\n:::');
    expect(screen.getByRole("note", { name: "Unsupported content" })).toHaveTextContent(
      "viz:future-chart",
    );
  });

  it("has no detectable accessibility violations", async () => {
    mockCommands({});
    const { container } = renderLesson(
      [
        "## Concept",
        ':::callout{type="info"}\nNote.\n:::',
        ':::image{src="assets/a.png" alt="Alt text"}\n:::',
        "```python\nx = 1\n```",
        "| a | b |\n|---|---|\n| 1 | 2 |",
        ':::video-link{url="https://example.org/v" title="Video" transcript="assets/t.md"}\n:::',
        "[Docs](https://example.org)",
      ].join("\n\n"),
    );
    expect((await axe(container)).violations).toEqual([]);
  });
});

describe("Code blocks", () => {
  it("are one figure with its own pre, never nested in another pre", () => {
    const { container } = render(<LessonMarkdown markdown={"```python\nx = 1\n```\n"} />);
    expect(container.querySelector("pre figure")).toBeNull();
    expect(container.querySelector("figure.code-block > pre")).not.toBeNull();
  });
});
