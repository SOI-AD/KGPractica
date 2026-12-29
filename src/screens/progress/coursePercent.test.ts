import { describe, expect, it } from "vitest";
import type { CourseProgress } from "../../ipc/bindings/CourseProgress";
import type { ModuleProgress } from "../../ipc/bindings/ModuleProgress";
import { coursePercent, duration, modulePercent } from "./coursePercent";
import { initials } from "../../ui/components/CourseCover";

function m(extra: Partial<ModuleProgress>): ModuleProgress {
  return {
    module_id: "m",
    title: "M",
    unlocked: true,
    waiting_for: [],
    opens_at: null,
    activities_total: 4,
    activities_passed: 0,
    activities_mastered: 0,
    required_total: 1,
    required_passed: 0,
    started: false,
    has_assessment: true,
    minimum_assessment_percent: 60,
    best_assessment_percent: null,
    complete: false,
    mastered: false,
    ...extra,
  };
}

function course(modules: ModuleProgress[]): CourseProgress {
  return {
    content_id: "c",
    xp: 0,
    modules,
    completed_modules: 0,
    achievements: [],
    next: { kind: "level", module_id: "m", title: "M", activity_id: "a", number: 1 },
    frozen_xp: 0,
    integrity_flags: [],
  };
}

describe("progress percentages", () => {
  it("counts activities and a passed checkpoint", () => {
    expect(modulePercent(m({ activities_passed: 2 }))).toBe(40);
    expect(modulePercent(m({ activities_passed: 4, best_assessment_percent: 59 }))).toBe(80);
    expect(modulePercent(m({ activities_passed: 4, best_assessment_percent: 60 }))).toBe(100);
    expect(modulePercent(m({ complete: true }))).toBe(100);
  });

  it("adds up across modules, with complete modules counted in full", () => {
    expect(coursePercent(course([m({ complete: true }), m({ activities_passed: 1 })]))).toBe(60);
    expect(coursePercent(course([]))).toBe(0);
    expect(coursePercent({ ...course([]), next: { kind: "done" } })).toBe(100);
  });

  it("writes durations and cover initials in plain words", () => {
    expect(duration(45)).toBe("About 45 min");
    expect(duration(120)).toBe("About 2 h");
    expect(duration(270)).toBe("About 4 h 30 min");
    expect(initials("Python Foundations")).toBe("PF");
    expect(initials("OOP: classes and more")).toBe("OC");
    expect(initials("SQL for Beginners")).toBe("SB");
    expect(initials("")).toBe("");
  });
});
