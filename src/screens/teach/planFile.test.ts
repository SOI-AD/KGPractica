import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { isBlank, readPlan, writePlan } from "./planFile";

const TEMPLATE = readFileSync("skills/create-kgpractica-course/authoring/brief.md", "utf8").replace(
  /\r\n/g,
  "\n",
);

describe("the lesson plan file", () => {
  it("opens the template as an empty form and writes it back unchanged", () => {
    const plan = readPlan(TEMPLATE);
    expect(isBlank(plan)).toBe(true);
    expect(plan.language).toBe("English");
    expect(writePlan(plan).trim()).toBe(TEMPLATE.trim());
    // KGPractica fills in the title itself, so it does not count as a description.
    expect(isBlank({ ...plan, title: "Python for Banks" })).toBe(true);
    expect(isBlank({ ...plan, plan: "Week 1: loops" })).toBe(false);
    expect(isBlank({ ...plan, hours: "8" })).toBe(false);
  });

  it("gives back every field and the pasted plan", () => {
    const plan = {
      ...readPlan(TEMPLATE),
      students: "Second-year commerce",
      outcome: "read a statement",
      include: "Loops\nFunctions",
      style: "topic course",
      extra: "Exams are in May",
      plan: "Week 1\n\n- Subject: not a field here\n  indented\n",
    };
    expect(readPlan(writePlan(plan))).toEqual(plan);
  });

  it("loses nothing from a plan written by hand", () => {
    const plan = readPlan(
      [
        "My own first line",
        "- **Subject:** Accounting",
        "- Who are the students? (year, department, what they already know) first years",
        "- Total hours: 6",
        "  plus one exam",
        "- Room: B12",
        "",
        "A loose note",
      ].join("\r\n"),
    );
    expect(plan.subject).toBe("Accounting");
    expect(plan.students).toBe("first years");
    expect(plan.hours).toBe("6\nplus one exam");
    expect(plan.extra).toBe("My own first line\n- Room: B12\nA loose note");
    expect(plan.plan).toBe("");
    expect(readPlan(writePlan(plan))).toEqual(plan);
  });
});
