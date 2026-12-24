import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";
import { ErrorBoundary } from "./ErrorBoundary";

let broken = true;
function Fragile() {
  if (broken) throw new Error("bad level data");
  return <p>The page</p>;
}

afterEach(() => {
  broken = true;
  vi.restoreAllMocks();
});

describe("ErrorBoundary", () => {
  it("shows a broken page in plain words with a way out, instead of a blank window", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const home = vi.fn();
    const { container } = render(
      <ErrorBoundary scope="page" resetKey="/level" onHome={home}>
        <Fragile />
      </ErrorBoundary>,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("This page stopped working");
    expect(screen.getByText(/Everything you saved or submitted is kept/)).toBeInTheDocument();
    expect(screen.getByText("bad level data")).not.toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Go to Home" }));
    expect(home).toHaveBeenCalledOnce();
    expect((await axe(container)).violations).toEqual([]);

    broken = false;
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(screen.getByText("The page")).toBeInTheDocument();
  });

  it("tries again on its own when the page changes", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { rerender } = render(
      <ErrorBoundary scope="page" resetKey="/level">
        <Fragile />
      </ErrorBoundary>,
    );
    expect(screen.getByRole("alert")).toBeInTheDocument();
    broken = false;
    rerender(
      <ErrorBoundary scope="page" resetKey="/home">
        <Fragile />
      </ErrorBoundary>,
    );
    expect(screen.getByText("The page")).toBeInTheDocument();
  });

  it("offers a reload when the whole app fails", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    render(
      <ErrorBoundary scope="app">
        <Fragile />
      </ErrorBoundary>,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("KGPractica stopped working");
    expect(screen.getByRole("button", { name: "Reload KGPractica" })).toBeInTheDocument();
  });
});
