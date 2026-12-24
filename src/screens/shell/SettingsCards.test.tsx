import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";
import { applyDisplay, isDarkTheme, prefersReducedMotion } from "../../app/display";
import type { DisplaySettings } from "../../ipc/bindings/DisplaySettings";
import { DisplaySetting } from "./DisplaySetting";
import { mockCommands } from "../../test/ipc";
import { chooseOption } from "../../test/select";
import { DataCard, DiagnosticsCard, type SupportServices } from "./SupportCards";
import { YourDetails } from "./YourDetails";

function wrap(children: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{children}</QueryClientProvider>);
}

const DEFAULTS: DisplaySettings = {
  theme: "light",
  text_scale: 100,
  motion: "system",
  contrast: "system",
};

function support(over: Partial<SupportServices> = {}): SupportServices {
  return {
    storage: vi.fn(() =>
      Promise.resolve({
        data_folder: "C:\\Users\\me\\AppData\\kgpractica",
        database_bytes: 2_500_000,
      }),
    ),
    openFolder: vi.fn(() => Promise.resolve()),
    backup: vi.fn(() =>
      Promise.resolve({ file_name: "kgpractica-backup-20261214-0900.db", folder: "Downloads" }),
    ),
    diagnostics: vi.fn(() => Promise.resolve('{\n  "app": { "version": "0.1.0" }\n}')),
    saveDiagnostics: vi.fn(() =>
      Promise.resolve({ file_name: "kgpractica-diagnostics.json", folder: "Downloads" }),
    ),
    copy: vi.fn(() => Promise.resolve()),
    ...over,
  };
}

afterEach(() => applyDisplay(DEFAULTS));

describe("display settings", () => {
  it("applies text size, motion and contrast to the document", () => {
    applyDisplay({ theme: "dark", text_scale: 150, motion: "reduce", contrast: "more" });
    const root = document.documentElement;
    expect(root.style.getPropertyValue("--text-scale")).toBe("1.5");
    expect(root.dataset.motion).toBe("reduce");
    expect(root.dataset.contrast).toBe("more");
    expect(root.dataset.theme).toBe("dark");
    expect(isDarkTheme()).toBe(true);
    expect(prefersReducedMotion()).toBe(true);
    applyDisplay(DEFAULTS);
    expect(root.style.getPropertyValue("--text-scale")).toBe("");
    expect(root.dataset.motion).toBeUndefined();
    expect(root.dataset.theme).toBe("light");
    expect(isDarkTheme()).toBe(false);
  });

  it("switches the theme at once", async () => {
    const save = vi.fn((s: DisplaySettings) => Promise.resolve(s));
    wrap(<DisplaySetting load={() => Promise.resolve(DEFAULTS)} save={save} />);
    expect(await screen.findByRole("radio", { name: "Light", checked: true })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("radio", { name: "Dark" }));
    expect(save).toHaveBeenLastCalledWith({ ...DEFAULTS, theme: "dark" });
    expect(await screen.findByText("Saved.")).toBeInTheDocument();
    expect(document.documentElement.dataset.theme).toBe("dark");
  });

  it("saves a choice and applies it at once", async () => {
    const save = vi.fn((s: DisplaySettings) => Promise.resolve(s));
    const { container } = wrap(
      <DisplaySetting load={() => Promise.resolve(DEFAULTS)} save={save} />,
    );
    expect(
      await screen.findByRole("radio", { name: "Standard", checked: true }),
    ).toBeInTheDocument();
    const large = screen.getByRole("radio", { name: "200%" });
    expect((await axe(container)).violations).toEqual([]);
    await userEvent.click(large);
    expect(save).toHaveBeenLastCalledWith({ ...DEFAULTS, text_scale: 200 });
    expect(await screen.findByText("Saved.")).toBeInTheDocument();
    expect(document.documentElement.style.getPropertyValue("--text-scale")).toBe("2");
    await userEvent.click(screen.getByRole("checkbox", { name: /Reduce motion/ }));
    expect(save).toHaveBeenLastCalledWith({ ...DEFAULTS, text_scale: 200, motion: "reduce" });
    await userEvent.click(screen.getByRole("checkbox", { name: "High contrast" }));
    expect(document.documentElement.dataset.contrast).toBe("more");
  });

  it("says when saving fails", async () => {
    wrap(
      <DisplaySetting
        load={() => Promise.resolve(DEFAULTS)}
        save={() => Promise.reject(new Error("db"))}
      />,
    );
    await screen.findByRole("radio", { name: "Standard", checked: true });
    await userEvent.click(screen.getByRole("radio", { name: "125%" }));
    expect(await screen.findByText(/could not be saved/)).toBeInTheDocument();
  });
});

describe("your data", () => {
  it("shows where data lives and saves a backup", async () => {
    const s = support();
    const { container } = wrap(<DataCard services={s} />);
    expect(await screen.findByText(/AppData/)).toBeInTheDocument();
    expect(screen.getByText(/2\.4 MB/)).toBeInTheDocument();
    expect((await axe(container)).violations).toEqual([]);
    await userEvent.click(screen.getByRole("button", { name: "Save a backup" }));
    expect(
      await screen.findByText(/Backup saved as kgpractica-backup-20261214-0900\.db in Downloads/),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Open the data folder" }));
    expect(s.openFolder).toHaveBeenCalled();
  });

  it("explains a failed backup", async () => {
    wrap(
      <DataCard
        services={support({
          backup: () => Promise.reject({ code: "not_found", message: "no Downloads" }),
        })}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Save a backup" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
  });
});

describe("diagnostics", () => {
  it("shows the whole report before anything is saved or copied", async () => {
    const s = support();
    const { container } = wrap(<DiagnosticsCard services={s} />);
    expect(s.diagnostics).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Show the diagnostics report" }));
    const report = await screen.findByRole("textbox", { name: "Diagnostics report" });
    expect(report).toHaveValue('{\n  "app": { "version": "0.1.0" }\n}');
    expect(s.saveDiagnostics).not.toHaveBeenCalled();
    expect((await axe(container)).violations).toEqual([]);
    await userEvent.click(screen.getByRole("button", { name: "Copy the report" }));
    expect(s.copy).toHaveBeenCalledWith('{\n  "app": { "version": "0.1.0" }\n}');
    await userEvent.click(screen.getByRole("button", { name: "Save to Downloads" }));
    expect(
      await screen.findByText(/Report saved as kgpractica-diagnostics\.json/),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });
});

describe("your details (ADR-0021)", () => {
  it("shows the details and saves a correction as a new version", async () => {
    let profile = { name: "Asha R", register_number: "711726UCS123", recorded_at: "t1" };
    const calls: unknown[] = [];
    mockCommands({
      get_student_profile: () => ({ profile, register_example: "711726UCS123" }),
      set_student_profile: (args) => {
        calls.push(args);
        profile = { name: String(args.name), register_number: "711726UCS123", recorded_at: "t2" };
        return profile;
      },
    });
    const { container } = wrap(<YourDetails />);
    const card = (await screen.findByRole("heading", { name: "Your details" })).closest(
      "section",
    ) as HTMLElement;
    expect(await within(card).findByText("Asha R")).toBeInTheDocument();
    expect(card).toHaveTextContent("Your trainer sees every change");
    expect((await axe(container)).violations).toEqual([]);

    await userEvent.click(within(card).getByRole("button", { name: "Correct my details" }));
    const name = within(card).getByLabelText("Your name");
    expect(name).toHaveValue("Asha R");
    await userEvent.clear(name);
    await userEvent.type(name, "Asha Ramesh");
    await userEvent.click(within(card).getByRole("button", { name: "Continue" }));
    await userEvent.click(within(card).getByRole("button", { name: "Save my details" }));
    expect(await within(card).findByText("Saved. Your trainer will see the change.")).toBeVisible();
    expect(await within(card).findByText("Asha Ramesh")).toBeInTheDocument();
    expect(calls).toEqual([{ name: "Asha Ramesh", registerNumber: "711726UCS123" }]);
  });
  it("turns on Teach with an employee ID and department, and back with a register number", async () => {
    type P = {
      name: string;
      register_number: string;
      recorded_at: string;
      role: "student" | "teacher";
      department: string | null;
    };
    let profile: P = {
      name: "Lakshmi K",
      register_number: "711726UCS123",
      recorded_at: "t1",
      role: "student",
      department: null,
    };
    const teacherCalls: unknown[] = [];
    const studentCalls: unknown[] = [];
    mockCommands({
      get_student_profile: () => ({
        profile,
        register_example: "711726UCS123",
        employee_id_example: "900001",
        departments: ["Computer Science and Engineering", "Information Technology"],
      }),
      set_teacher_profile: (args) => {
        teacherCalls.push(args);
        profile = {
          name: String(args.name),
          register_number: String(args.employeeId),
          recorded_at: "t2",
          role: "teacher",
          department: String(args.department),
        };
        return profile;
      },
      set_student_profile: (args) => {
        studentCalls.push(args);
        profile = {
          name: String(args.name),
          register_number: String(args.registerNumber),
          recorded_at: "t3",
          role: "student",
          department: null,
        };
        return profile;
      },
    });
    const { container } = wrap(<YourDetails />);
    const card = (await screen.findByRole("heading", { name: "Your details" })).closest(
      "section",
    ) as HTMLElement;
    // The role switch is inside Correct my details, never one click from the page (F21).
    expect(await within(card).findByText("You use KGPractica as a student.")).toBeVisible();
    expect(within(card).queryByRole("checkbox", { name: "I am a teacher" })).toBeNull();
    await userEvent.click(within(card).getByRole("button", { name: "Correct my details" }));
    const toggle = within(card).getByRole("checkbox", { name: "I am a teacher" });
    expect(toggle).not.toBeChecked();

    await userEvent.click(toggle);
    expect(card).toHaveTextContent("Give your employee ID and department to use Teach.");
    // A register number is never carried over as an employee ID.
    expect(within(card).getByLabelText("Employee ID")).toHaveValue("");
    expect((await axe(container)).violations).toEqual([]);
    await userEvent.type(within(card).getByLabelText("Employee ID"), "90000");
    await userEvent.click(within(card).getByRole("button", { name: "Continue" }));
    expect(within(card).getByText("Your employee ID has 6 digits, like 900001.")).toHaveRole(
      "alert",
    );
    expect(within(card).getByText("Choose your department.")).toHaveRole("alert");
    expect(within(card).getByLabelText("Employee ID")).toHaveFocus();
    await userEvent.type(within(card).getByLabelText("Employee ID"), "1");
    await userEvent.click(within(card).getByRole("button", { name: "Continue" }));
    expect(within(card).getAllByRole("alert")).toHaveLength(1);
    await chooseOption("Department", "Other (type it)");
    await userEvent.type(within(card).getByLabelText("Your department"), "Physics");
    await userEvent.click(within(card).getByRole("button", { name: "Continue" }));
    const check = within(card).getByRole("group", { name: "Check your details" });
    expect(check).toHaveTextContent("900001");
    expect(check).toHaveTextContent("Physics");
    await userEvent.click(within(check).getByRole("button", { name: "Save my details" }));
    expect(await within(card).findByText("Saved. Your trainer will see the change.")).toBeVisible();
    expect(teacherCalls).toEqual([
      { name: "Lakshmi K", employeeId: "900001", department: "Physics" },
    ]);
    expect(card).toHaveTextContent("You use KGPractica as a teacher.");
    expect(card).toHaveTextContent("Employee ID900001");

    // Back to student: the register number is asked again, not the employee ID reused.
    await userEvent.click(within(card).getByRole("button", { name: "Correct my details" }));
    expect(within(card).getByRole("checkbox", { name: "I am a teacher" })).toBeChecked();
    await userEvent.click(within(card).getByRole("checkbox", { name: "I am a teacher" }));
    expect(card).toHaveTextContent("Give your register number to learn as a student.");
    expect(within(card).getByLabelText("Register number")).toHaveValue("");
    await userEvent.type(within(card).getByLabelText("Register number"), "711726UCS123");
    await userEvent.click(within(card).getByRole("button", { name: "Continue" }));
    await userEvent.click(within(card).getByRole("button", { name: "Save my details" }));
    expect(await within(card).findByText("Register number")).toBeInTheDocument();
    expect(studentCalls).toEqual([{ name: "Lakshmi K", registerNumber: "711726UCS123" }]);
  });
});
