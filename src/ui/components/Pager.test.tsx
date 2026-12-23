import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { axe } from "vitest-axe";
import { Paged, usePages } from "./Pager";

const items = Array.from({ length: 23 }, (_, i) => `Item ${String(i + 1)}`);

function Filtered() {
  const [only, setOnly] = useState("");
  const shown = items.filter((i) => i.includes(only));
  const p = usePages(shown, 10, only);
  return (
    <>
      <button onClick={() => setOnly("2")}>Only twos</button>
      <p>{p.range}</p>
      <ul>
        {p.visible.map((i) => (
          <li key={i}>{i}</li>
        ))}
      </ul>
    </>
  );
}

describe("Pager", () => {
  it("shows a page at a time and moves with Previous and Next", async () => {
    const { container } = render(
      <Paged items={items} perPage={10} name="Items">
        {(page) => (
          <ul>
            {page.map((i) => (
              <li key={i}>{i}</li>
            ))}
          </ul>
        )}
      </Paged>,
    );
    const nav = screen.getByRole("navigation", { name: "Items pages" });
    expect(screen.getAllByRole("listitem")).toHaveLength(10);
    expect(nav).toHaveTextContent("Page 1 of 3");
    expect(screen.getByRole("button", { name: "Previous" })).toBeDisabled();
    expect((await axe(container)).violations).toEqual([]);
    await userEvent.click(screen.getByRole("button", { name: "Next" }));
    await userEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(nav).toHaveTextContent("Page 3 of 3");
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
    expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();
  });

  it("shows no pager when everything fits", () => {
    render(
      <Paged items={items.slice(0, 4)} perPage={10} name="Items">
        {(page) => <p>{page.length}</p>}
      </Paged>,
    );
    expect(screen.queryByRole("navigation")).toBeNull();
  });

  it("goes back to the first page when the list changes", async () => {
    render(<Filtered />);
    expect(screen.getByText("1–10 of 23")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Only twos" }));
    // Item 2, 12, 20-23: six, so one page and no range.
    expect(screen.getAllByRole("listitem")).toHaveLength(6);
    expect(screen.getByText("Item 2")).toBeInTheDocument();
  });
});
