import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, expect, it } from "vitest";
import { axe } from "vitest-axe";
import { HelpSheet } from "./HelpSheet";

function setup() {
  return render(
    <MemoryRouter>
      <header>
        <HelpSheet />
      </header>
      <main>
        <label>
          Your answer <input />
        </label>
      </main>
    </MemoryRouter>,
  );
}

afterEach(() => {
  delete document.documentElement.dataset.checkpoint;
});

it("opens the shortcuts from the bar, and closes with Escape back on the button", async () => {
  setup();
  const button = screen.getByRole("button", { name: "Help" });
  await userEvent.click(button);
  const dialog = screen.getByRole("dialog", { name: "Help and keyboard shortcuts" });
  expect(dialog).toHaveTextContent("Check your answer");
  expect(dialog).toHaveTextContent("Run the tests");
  expect(screen.getByRole("link", { name: "How KGPractica works" })).toHaveAttribute(
    "href",
    "/help",
  );
  // Rendered at the root, not inside the bar it opened from.
  expect(dialog.closest("header")).toBeNull();
  expect((await axe(document.body)).violations).toEqual([]);
  await userEvent.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(button).toHaveFocus();
});

it("opens with ?, but not while typing or during a checkpoint", async () => {
  setup();
  await userEvent.click(screen.getByRole("textbox", { name: "Your answer" }));
  await userEvent.keyboard("?");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByRole("textbox")).toHaveValue("?");

  (document.activeElement as HTMLElement).blur();
  document.documentElement.dataset.checkpoint = "locked";
  await userEvent.keyboard("?");
  expect(screen.queryByRole("dialog")).toBeNull();

  delete document.documentElement.dataset.checkpoint;
  await userEvent.keyboard("?");
  expect(screen.getByRole("dialog", { name: "Help and keyboard shortcuts" })).toBeInTheDocument();
});
