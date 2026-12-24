import { readFileSync } from "node:fs";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentType } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";
import { LessonContext } from "../../markdown/context";
import { VIZ_REGISTRY } from "../registry";
import type { InteractiveProps } from "../registry";
import { fit, ticks } from "./chart";
import { parseFormula } from "./formula";
import { bestLine, nearest } from "./pointModels";

function fixture(name: string): Record<string, unknown> {
  return JSON.parse(
    readFileSync(
      `test-fixtures/courses/valid-full/modules/m1-basics/visualizations/${name}.json`,
      "utf8",
    ),
  ) as Record<string, unknown>;
}

function show(type: string, data: unknown) {
  const Panel = VIZ_REGISTRY[type] as ComponentType<InteractiveProps>;
  return render(
    <LessonContext.Provider
      value={{ contentId: "c", moduleId: "m1", lessonFiles: {}, onOpenModule: () => {} }}
    >
      <Panel data={data} />
    </LessonContext.Provider>,
  );
}

beforeAll(() => {
  // jsdom has no pointer capture or hit testing.
  Element.prototype.setPointerCapture = () => {};
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const PANELS: [type: string, file: string][] = [
  ["explore", "try-explore"],
  ["explore", "try-map"],
  ["lab", "try-lab"],
  ["compare", "try-compare"],
  ["sort", "try-sort"],
  ["points", "try-points"],
  ["points", "try-nearest"],
  ["walkthrough", "try-walk"],
  ["check", "try-check"],
];

describe("every panel", () => {
  it.each(PANELS)("%s (%s) is accessible", async (type, file) => {
    const { container } = show(type, fixture(file));
    expect((await axe(container)).violations).toEqual([]);
  });

  it.each([...new Set(PANELS.map(([type]) => type))])("%s explains data it cannot read", (type) => {
    show(type, { description: "x" });
    expect(screen.getByText(/not in the expected format/)).toBeInTheDocument();
  });
});

describe("formula", () => {
  const shared = JSON.parse(readFileSync("test-fixtures/formula-vectors.json", "utf8")) as {
    names: Record<string, number>;
    values: [string, number][];
    undefined: string[];
    invalid: string[];
  };
  const values = new Map(Object.entries(shared.names));
  const known = new Set(values.keys());

  it.each(shared.values)("%s = %d", (text, expected) => {
    expect(parseFormula(text, known)?.(values)).toBeCloseTo(expected, 9);
  });
  it.each(shared.undefined)("%s has no value", (text) => {
    expect(parseFormula(text, known)?.(values)).toBeNull();
  });
  it.each(shared.invalid)("refuses %j", (text) => {
    expect(parseFormula(text, known)).toBeNull();
  });
  it("refuses long and deep formulas", () => {
    expect(parseFormula("1+".repeat(150) + "1", known)).toBeNull();
    expect(parseFormula("(".repeat(60) + "1" + ")".repeat(60), known)).toBeNull();
    expect(parseFormula("-".repeat(150) + "1", known)).toBeNull();
  });
});

describe("explore", () => {
  it("shows a part when it is chosen", async () => {
    show("explore", fixture("try-map"));
    expect(screen.getByText("Choose a part to read about it.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Finish" }));
    expect(screen.getByText("The work ends here.")).toBeInTheDocument();
  });

  it("plays a flow once and stops at the end", () => {
    vi.useFakeTimers();
    show("explore", fixture("try-explore"));
    act(() => vi.advanceTimersByTime(10000));
    // Nothing plays by itself.
    expect(screen.getByText("Choose a part to read about it.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    expect(screen.getByText(/type an address/)).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(1600));
    expect(screen.getByText(/finds the function/)).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(1600));
    expect(screen.getByText(/draws the HTML/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Play" })).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(10000));
    expect(screen.getByText(/draws the HTML/)).toBeInTheDocument();
  });
});

describe("lab", () => {
  it("follows the sliders, changes its message, and resets", async () => {
    show("lab", fixture("try-lab"));
    expect(screen.getByText("You pay", { selector: "dt" }).nextSibling).toHaveTextContent("90 Rs");
    expect(screen.queryByRole("button", { name: "Reset" })).toBeNull();
    const slider = screen.getByRole("slider", { name: "Discount" });
    expect(slider).toHaveAttribute("aria-valuetext", "10 %");
    fireEvent.change(slider, { target: { value: "60" } });
    expect(screen.getByText("You pay", { selector: "dt" }).nextSibling).toHaveTextContent("40 Rs");
    expect(screen.getByText("Half the price or more is gone.")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: /now at 60 %/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Reset" }));
    expect(screen.getByText("You pay", { selector: "dt" }).nextSibling).toHaveTextContent("90 Rs");
  });

  it("says when a result is not possible", () => {
    const data = fixture("try-lab");
    data.outputs = [{ id: "each", label: "Each", formula: "price / (discount - 10)" }];
    delete data.chart;
    show("lab", data);
    expect(screen.getByText("Not possible")).toBeInTheDocument();
  });

  it("does not accept a formula that uses a later result", () => {
    const data = fixture("try-lab");
    data.outputs = [{ id: "a", label: "A", formula: "b" }];
    show("lab", data);
    expect(screen.getByText(/not in the expected format/)).toBeInTheDocument();
  });
});

describe("compare", () => {
  it("switches between versions", async () => {
    show("compare", fixture("try-compare"));
    expect(screen.getByText("range(3) stops before 3.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("radio", { name: "Fixed" }));
    expect(screen.getByText("range(1, 4) counts 1, 2, 3.")).toBeInTheDocument();
    expect(screen.getByText(/look here/).closest("li")).toHaveTextContent("range(1, 4)");
  });
});

describe("sort", () => {
  it("works with buttons, explains a wrong group, and finishes", async () => {
    show("sort", fixture("try-sort"));
    await userEvent.click(screen.getByRole("button", { name: '"42"' }));
    await userEvent.click(screen.getByRole("button", { name: /Put here.*in Number/ }));
    expect(screen.getByText(/Not quite.*does not belong in Number/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Put here.*in Text/ }));
    expect(screen.getByText(/The quotes make it text/)).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Text" })).getByText('"42"')).toBeVisible();
    for (const text of ["42", "3.5"]) {
      await userEvent.click(screen.getByRole("button", { name: text }));
      await userEvent.click(screen.getByRole("button", { name: /Put here.*in Number/ }));
    }
    expect(screen.getByText(/Everything is in place/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Reset" }));
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
  });

  it("works by dragging", () => {
    show("sort", fixture("try-sort"));
    const target = screen.getByRole("region", { name: "Number" });
    document.elementsFromPoint = () => [target];
    const item = screen.getByRole("button", { name: "42" });
    const mouse = { pointerId: 1, isPrimary: true, button: 0 };
    fireEvent.pointerDown(item, { ...mouse, clientX: 0, clientY: 0 });
    fireEvent.pointerMove(item, { ...mouse, clientX: 40, clientY: 90 });
    fireEvent.pointerUp(item, { ...mouse, clientX: 40, clientY: 90 });
    expect(within(target).getByText("42")).toBeInTheDocument();
  });

  it("ignores a second finger and calls a drag off when it is interrupted", () => {
    show("sort", fixture("try-sort"));
    const target = screen.getByRole("region", { name: "Number" });
    document.elementsFromPoint = () => [target];
    const item = screen.getByRole("button", { name: "42" });
    const finger = { pointerId: 1, isPrimary: true, button: 0 };
    const second = { pointerId: 2, isPrimary: false, button: 0 };
    fireEvent.pointerDown(item, { ...finger, clientX: 0, clientY: 0 });
    fireEvent.pointerDown(item, { ...second, clientX: 5, clientY: 5 });
    fireEvent.pointerMove(item, { ...finger, clientX: 40, clientY: 90 });
    // The second finger lifting doesn't drop the item the first finger holds.
    fireEvent.pointerUp(item, { ...second, clientX: 40, clientY: 90 });
    expect(within(target).queryByText("42")).toBeNull();
    // The system takes the pointer away mid-drag: the drag ends without dropping.
    fireEvent.lostPointerCapture(item, finger);
    fireEvent.pointerUp(item, { ...finger, clientX: 40, clientY: 90 });
    expect(within(target).queryByText("42")).toBeNull();
    expect(item).not.toHaveClass("is-dragging");
    // The next drag works.
    fireEvent.pointerDown(item, { ...finger, pointerId: 3, clientX: 0, clientY: 0 });
    fireEvent.pointerMove(item, { ...finger, pointerId: 3, clientX: 40, clientY: 90 });
    fireEvent.pointerUp(item, { ...finger, pointerId: 3, clientX: 40, clientY: 90 });
    expect(within(target).getByText("42")).toBeInTheDocument();
  });
});

describe("points", () => {
  it("moves a point with the arrow keys and refits the line", async () => {
    show("points", fixture("try-points"));
    expect(screen.getByText(/Marks = 10 × Hours \+ 10.*error: 0\./)).toBeInTheDocument();
    const point = screen.getByRole("button", { name: "Point 2: Hours 5, Marks 60" });
    point.focus();
    await userEvent.keyboard("{ArrowUp}");
    expect(point).toHaveAccessibleName("Point 2: Hours 5, Marks 65");
    expect(screen.queryByText(/error: 0\./)).toBeNull();
    await userEvent.keyboard("{ArrowUp>20/}");
    expect(point).toHaveAccessibleName("Point 2: Hours 5, Marks 100");
    await userEvent.click(screen.getByRole("button", { name: "Reset" }));
    expect(screen.getByText(/error: 0\./)).toBeInTheDocument();
  });

  it("drags with one pointer only, and stops when the window loses focus", () => {
    show("points", fixture("try-points"));
    const point = screen.getByRole("button", { name: "Point 2: Hours 5, Marks 60" });
    const chart = screen.getByRole("group", { name: "Marks against Hours" });
    const finger = { pointerId: 1, isPrimary: true, button: 0 };
    fireEvent.pointerDown(point, { ...finger, clientX: 0, clientY: 0 });
    // A second finger on the chart doesn't take over the drag.
    fireEvent.pointerDown(point, { pointerId: 2, isPrimary: false, button: 0 });
    fireEvent.pointerMove(chart, { pointerId: 2, clientX: 0.1, clientY: 0.1 });
    expect(point).toHaveAccessibleName("Point 2: Hours 5, Marks 60");
    fireEvent.pointerMove(chart, { ...finger, clientX: 0.1, clientY: 0.1 });
    const moved = point.getAttribute("aria-label");
    expect(moved).not.toBe("Point 2: Hours 5, Marks 60");
    // Switching windows ends the drag: later moves don't carry the point.
    fireEvent.blur(window);
    fireEvent.pointerMove(chart, { ...finger, clientX: 0.9, clientY: 0.9 });
    expect(point).toHaveAttribute("aria-label", moved);
  });

  it("finds the nearest group as the new item moves", async () => {
    show("points", fixture("try-nearest"));
    expect(screen.getByText(/New fruit looks like Lemon. Votes: 2 of the 3/)).toBeInTheDocument();
    screen.getByRole("button", { name: /^New fruit/ }).focus();
    await userEvent.keyboard("{ArrowRight>10/}{ArrowUp>10/}");
    expect(screen.getByText(/New fruit looks like Mango/)).toBeInTheDocument();
  });

  it("has no line through points above each other, and reports a tie", () => {
    const at = (x: number, y: number, group: string) => ({ id: group, label: "", x, y, group });
    expect(bestLine([at(1, 1, "a"), at(1, 5, "b")])).toBeNull();
    const range = { min: 0, max: 10 };
    const points = [at(1, 0, "a"), at(3, 0, "b")];
    expect(nearest(at(2, 0, "p"), points, 3, range, range).group).toBeNull();
  });
});

describe("walkthrough", () => {
  it("steps through lines, values and output", async () => {
    const { container } = show("walkthrough", fixture("try-walk"));
    expect(screen.getByText("total starts at 0.")).toBeInTheDocument();
    expect(screen.getByText("Nothing printed yet.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Next step" }));
    expect(container.querySelectorAll(".is-marked")).toHaveLength(2);
    expect(screen.getByText("total", { selector: "dt" }).nextSibling).toHaveTextContent(
      "1 (changed)",
    );
    await userEvent.click(screen.getByRole("button", { name: "Last step" }));
    expect(screen.queryByText("n", { selector: "dt" })).toBeNull();
    expect(screen.getByText("total", { selector: "dt" }).nextSibling).toHaveTextContent("3");
    expect(screen.getByText("3", { selector: "pre" })).toBeInTheDocument();
  });
});

describe("quick check", () => {
  it("gives feedback for each answer and can be tried again", async () => {
    show("check", fixture("try-check"));
    await userEvent.click(screen.getByRole("button", { name: "10" }));
    expect(screen.getByText("Not quite.")).toBeInTheDocument();
    expect(screen.getByText(/Multiplication comes first/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "8" }));
    expect(screen.getByText("Correct.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Reset" }));
    expect(screen.queryByText("Correct.")).toBeNull();
  });
});

describe("chart axes", () => {
  it("uses round ticks and round ends", () => {
    expect(ticks({ min: 0, max: 100 })).toEqual([0, 20, 40, 60, 80, 100]);
    expect(ticks({ min: -0.3, max: 0.3 })).toEqual([-0.2, 0, 0.2]);
    expect(fit("y", [3, 97])).toEqual({ label: "y", min: 0, max: 100 });
    expect(fit("y", [])).toEqual({ label: "y", min: 0, max: 1 });
  });
});
