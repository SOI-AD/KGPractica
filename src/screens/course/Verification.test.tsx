import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { VerificationStatus } from "../../ipc/bindings/VerificationStatus";
import { mockCommands } from "../../test/ipc";
import { PreviewStep } from "../welcome/PreviewStep";
import { VerificationBadge, VerificationNotice } from "./Verification";

const COURSE = {
  content_id: "oop-python",
  title: "OOP",
  source_url: "https://github.com/SOI-AD/oop-python-course",
  ref_name: "v1.0.0",
  commit_sha: "8538ba7ceb1ab1062807c9df4d913dc849224f16",
  content_version: "1.0.0",
  installed_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
};
const PREVIEW = {
  url: COURSE.source_url,
  owner: "SOI-AD",
  repo: "oop-python-course",
  visibility: "public",
  default_branch: "main",
  branches: ["main"],
  tags: ["v1.0.0", "v0.9.0"],
};

function show(ui: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

const answer = (status: VerificationStatus) => () => ({ status, checked_at: null });

describe("an installed course", () => {
  it.each([
    ["verified", "Verified by SOI-AD"],
    ["not_verified", "Not verified"],
    ["withdrawn", "Withdrawn by SOI-AD"],
    ["unknown", "Verification not checked"],
  ] as const)("shows %s in words", async (status, text) => {
    mockCommands({ get_course_verification: answer(status) });
    show(<VerificationBadge course={COURSE} />);
    expect(await screen.findByText(text)).toBeInTheDocument();
  });

  it("explains a withdrawal without blocking learning", async () => {
    mockCommands({ get_course_verification: answer("withdrawn") });
    show(<VerificationNotice course={COURSE} />);
    expect(await screen.findByRole("note")).toHaveTextContent("Your progress is safe");
  });

  it("warns that nobody reviewed the course, without blocking learning", async () => {
    mockCommands({ get_course_verification: answer("not_verified") });
    show(<VerificationNotice course={COURSE} />);
    expect(await screen.findByRole("note")).toHaveTextContent("has not reviewed this version");
  });
});

describe("before downloading", () => {
  const step = (onInstall = vi.fn()) => (
    <PreviewStep preview={PREVIEW} error={null} onBack={vi.fn()} onInstall={onInstall} />
  );

  it("warns about an unverified course but lets the learner continue", async () => {
    mockCommands({ check_course_source: answer("not_verified") });
    const install = vi.fn();
    show(step(install));
    expect(await screen.findByText(/SOI-AD has not reviewed this version/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Download anyway" }));
    expect(install).toHaveBeenCalledWith("v1.0.0");
  });

  it("checks the version that is chosen", async () => {
    mockCommands({
      check_course_source: ({ refName }) =>
        answer(refName === "v1.0.0" ? "verified" : "withdrawn")(),
    });
    show(step());
    expect(await screen.findByText("Verified by SOI-AD")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Download and set up" })).toBeEnabled();
    await userEvent.click(screen.getByRole("radio", { name: /Version v0.9.0/ }));
    expect(await screen.findByText("Withdrawn by SOI-AD")).toBeInTheDocument();
  });

  it("never shows a failed check as verified", async () => {
    mockCommands({
      check_course_source: () => {
        throw { code: "internal", message: "x" };
      },
    });
    show(step());
    expect(await screen.findByText("Verification not checked")).toBeInTheDocument();
  });
});
