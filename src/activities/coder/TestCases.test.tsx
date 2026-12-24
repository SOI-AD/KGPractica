import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "vitest-axe";
import { describe, expect, it } from "vitest";
import type { TestCase, TestOutcome } from "../../runtime/harness";
import { compareText, differenceText, firstDifferentLine, TestCases } from "./TestCases";

const base = { tolerance: 0, timeoutMs: 5000, stdin: "" };
const TESTS: TestCase[] = [
  {
    ...base,
    id: "t1",
    name: "Squares of the marks",
    visible: true,
    stdin: "3\n12\n",
    expected: { stdout: "9\n144" },
    compare: "trimmed",
  },
  {
    ...base,
    id: "t2",
    name: "Negative numbers",
    visible: true,
    expected: { exit_code: 0 },
    compare: "exact",
    check: "assert square(-4) == 16",
  },
  {
    ...base,
    id: "t3",
    name: "Big numbers",
    visible: false,
    expected: { exit_code: 0 },
    compare: "exact",
    check: "assert square(10**6) == 10**12",
  },
];
const result = (stdout: string, extra = {}) => ({
  stdout,
  stderr: "",
  exit_code: 0,
  check_passed: null,
  timed_out: false,
  output_limited: false,
  ...extra,
});

describe("Test cases of a coding exercise", () => {
  it("says how output is compared in plain words", () => {
    expect(compareText("exact", 0)).toBe("Exactly this, space for space.");
    expect(compareText("trimmed", 0)).toMatch(/start or end don't matter/);
    expect(compareText("unordered_lines", 0)).toBe("These lines, in any order.");
    expect(compareText("float", 0.01)).toMatch(/within 0.01/);
  });

  it("finds the first different line, only where a line reading is honest", () => {
    expect(firstDifferentLine("exact", "9\n144\n", "9\n24\n")).toBe(1);
    expect(firstDifferentLine("trimmed", "9\n144", "\n9\n144\n\n")).toBeNull();
    expect(firstDifferentLine("exact", "9\n144", "9")).toBe(1);
    expect(firstDifferentLine("tokens", "9 144", "9 24")).toBeNull();
  });

  it("says what differs on that line", () => {
    expect(differenceText(2, "144", "24")).toBe("Line 3: it should print 144, but you printed 24.");
    expect(differenceText(1, "144", undefined)).toBe("Line 2 is missing: it should print 144.");
    expect(differenceText(1, undefined, "x")).toBe("Line 2 is extra: it shouldn't be printed.");
    expect(differenceText(0, "9", "9  ")).toMatch(/different spaces at the end/);
  });

  it("before a run, lists each test as steps, with hidden checks kept hidden", async () => {
    const { container } = render(
      <TestCases tests={TESTS} hiddenCount={0} outcomes={null} verdict={() => undefined} />,
    );
    expect(screen.getByText(/3 tests. Press Run tests/)).toBeInTheDocument();
    expect(screen.getAllByText("Not run yet")).toHaveLength(3);
    await userEvent.click(screen.getByText("Negative numbers"));
    expect(screen.getByText("assert square(-4) == 16")).toBeInTheDocument();
    expect(screen.getAllByText("It should finish without an error.")[0]).toBeInTheDocument();
    await userEvent.click(screen.getByText("Big numbers"));
    expect(screen.queryByText(/10\*\*12/)).toBeNull();
    expect(
      screen.getByText("Then it runs some checks on your code that stay hidden."),
    ).toBeVisible();
    expect((await axe(container)).violations).toEqual([]);
  });

  it("after a run, opens the first failure and points at the different line", () => {
    const outcomes: TestOutcome[] = [
      { test: TESTS[0] as TestCase, passed: false, result: result("9\n24\n") },
      { test: TESTS[1] as TestCase, passed: true, result: result("") },
    ];
    render(
      <TestCases
        tests={TESTS.slice(0, 2)}
        hiddenCount={1}
        outcomes={outcomes}
        verdict={(id) => outcomes.find((o) => o.test.id === id)?.passed}
      />,
    );
    expect(screen.getByText("1 of 2 passed.")).toBeInTheDocument();
    const printed = screen.getByRole("list", { name: "You printed" });
    expect(within(printed).getAllByRole("listitem")[1]).toHaveTextContent("24 (different)");
    expect(screen.getByText("Line 2: it should print 144, but you printed 24.")).toBeVisible();
    expect(
      screen.getByText("1 more test runs when you submit. A hidden test is shown if it fails."),
    ).toBeInTheDocument();
  });
});
