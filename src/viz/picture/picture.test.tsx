import { readFileSync } from "node:fs";
import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";
import { box, COLOURS, grabbed, paint, parsePicture, workOut } from "./model";
import type { PictureData } from "./model";
import { OBJECTS, SCENES } from "./objects";
import { frames, sheet } from "./snapshot";
import { Picture } from "./Picture";

const fixture = (name: string) =>
  JSON.parse(
    readFileSync(
      `test-fixtures/courses/valid-full/modules/m1-basics/visualizations/${name}.json`,
      "utf8",
    ),
  ) as Record<string, unknown>;

/** A cart that the student pulls along the ground. */
const CART = {
  description: "Pull the cart.",
  alt: "A cart on the ground.",
  guess: {
    question: "What happens?",
    options: [{ text: "It stays" }, { text: "It moves", correct: true }],
    after: "Pull it now.",
  },
  inputs: [
    { id: "cart", label: "Cart", min: 100, max: 500, step: 10, value: 200 },
    { id: "n", label: "Wheels", min: 1, max: 4, step: 1, value: 2, whole: true },
  ],
  shapes: [
    { kind: "rect", x: "cart - 30", y: 100, w: 60, h: 40, fill: "red", drag: { x: "cart" } },
    {
      kind: "circle",
      repeat: [{ id: "k", count: 4 }],
      when: "k < n",
      x: "cart + k * 10",
      y: 150,
      r: 5,
      shade: 0,
      fill_to: "white",
      mix: "k / 2",
    },
    { kind: "text", x: "cart", y: 90, text: "at {cart}" },
    { kind: "line", x1: 0, y1: 200, x2: "100 / (n - 3)", y2: 200 },
  ],
  outputs: [{ id: "far", label: "Distance", formula: "cart / 100", unit: "m" }],
  messages: [{ when: "cart > 300", text: "Far away.", tone: "warning" }],
};

const parse = (data: unknown) => {
  const picture = parsePicture(data);
  if (!picture) throw new Error("not a picture");
  return picture;
};
const marksAt = (picture: PictureData, values: Record<string, number>) =>
  paint(
    picture,
    workOut(
      picture,
      new Map(picture.inputs.map((i) => [i.id, values[i.id] ?? i.value])),
      values.pulse,
    ),
  );

let motion: string | undefined;
beforeEach(() => {
  motion = document.documentElement.dataset.motion;
  // jsdom draws nothing; what would be drawn is tested through `paint`.
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  Element.prototype.setPointerCapture = () => {};
  document.documentElement.dataset.motion = "reduce";
});
afterEach(() => {
  if (motion === undefined) delete document.documentElement.dataset.motion;
  else document.documentElement.dataset.motion = motion;
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("what is drawn", () => {
  it("follows the values, copy by copy, and leaves out what has none", () => {
    const picture = parse(CART);
    const marks = marksAt(picture, { cart: 300, n: 3 });
    // The line divides by zero here, so it is not drawn.
    expect(marks.map((m) => m.kind)).toEqual(["rect", "circle", "circle", "circle", "text"]);
    expect(marks[0]).toMatchObject({ at: [270, 100, 60, 40], fill: "#da2a28" });
    expect(marks.slice(1, 4).map((m) => m.fill)).toEqual([
      "rgb(0 0 0)",
      "rgb(128 128 128)",
      "rgb(255 255 255)",
    ]);
    expect(marks[4]?.text).toBe("at 300");
    expect(marksAt(picture, { n: 1 }).at(-1)).toMatchObject({ kind: "line", stroke: "#14112e" });
  });

  it("finds the front thing that can be pulled", () => {
    const marks = marksAt(parse(CART), {});
    expect(grabbed(marks, 200, 120)).toEqual({ x: "cart", y: undefined });
    expect(grabbed(marks, 235, 120)).not.toBeNull();
    expect(grabbed(marks, 400, 120)).toBeNull();
  });

  it("shows the same crates in the loop as its answer says", () => {
    const picture = parse(fixture("try-picture-play"));
    const down = (limit: number) =>
      marksAt(picture, { t: 6.5, limit }).filter(
        (m) => m.fill === "#d9a766" && Math.abs((m.at[1] ?? 0) + (m.at[3] ?? 0) - 208) < 20,
      ).length;
    expect(down(20)).toBe(3);
    expect(down(5)).toBe(6);
  });

  it("refuses data it cannot read", () => {
    for (const wrong of [
      { ...CART, shapes: [{ kind: "script", x: 1 }] },
      { ...CART, shapes: [{ kind: "rect", x: "alert(1)" }] },
      { ...CART, guess: null },
      null,
    ])
      expect(parsePicture(wrong)).toBeNull();
    render(<Picture data={{ description: "x" }} />);
    expect(screen.getByText(/not in the expected format/)).toBeInTheDocument();
  });
});

describe("ready-made objects", () => {
  const schema = JSON.parse(readFileSync("schemas/viz/picture.v1.schema.json", "utf8")) as {
    properties: { scene: { enum: string[] } };
    $defs: { shape: { properties: { name: { enum: string[] } } } };
  };

  it("are the ones the schema lists, in known colours", () => {
    expect(Object.keys(OBJECTS)).toEqual(schema.$defs.shape.properties.name.enum);
    expect(Object.keys(SCENES)).toEqual(schema.properties.scene.enum);
    for (const [name, art] of Object.entries(OBJECTS)) {
      expect(COLOURS, name).toHaveProperty(art.main);
      expect(
        art.layers.some((l) => l.ink === "main"),
        name,
      ).toBe(true);
      for (const l of art.layers) {
        expect(l.d, name).not.toMatch(/NaN|undefined/);
        if (l.ink && l.ink !== "main") expect(COLOURS, name).toHaveProperty(l.ink);
      }
    }
  });

  it("stand on their place, can be recoloured, turned and pulled", () => {
    const car = { kind: "object", name: "car", x: "cart", y: 260, h: 50, drag: { x: "cart" } };
    const picture = parse({
      ...CART,
      scene: "street",
      shapes: [car, { ...car, fill: "blue", flip: 1 }],
    });
    expect(picture.scene).toEqual({ name: "street", ground: 250 });
    const [plain, blue] = marksAt(picture, {});
    expect(plain).toMatchObject({ at: [200, 260, 50], fill: null, flip: false });
    expect(blue).toMatchObject({ fill: "#2f6fde", flip: true });
    expect(plain && box(plain)).toEqual([147.5, 210, 252.5, 260]);
    expect(grabbed(marksAt(picture, {}), 240, 230)).not.toBeNull();
    expect(parsePicture({ ...CART, shapes: [{ ...car, name: "toString" }] })).toBeNull();
    expect(parse({ ...CART, scene: "constructor" }).scene).toBeNull();
  });
});

describe("the sheet for the course's AI", () => {
  it("shows the start, the ends of each slider, and a change", () => {
    expect(frames(parse(CART)).map((f) => f.title)).toEqual([
      "Start: cart = 200, n = 2",
      "cart = 100, the rest as at the start",
      "cart = 500, the rest as at the start",
      "n = 1, the rest as at the start",
      "n = 4, the rest as at the start",
      "Start, in the middle of a change (pulse = 0.5)",
    ]);
    expect(frames(parse(fixture("try-picture-play"))).length).toBeLessThanOrEqual(8);
    // Without a canvas, or with data it cannot read, there is nothing to show.
    expect(sheet(CART)).toBeNull();
    expect(sheet({})).toBeNull();
  });
});

describe("a living picture", () => {
  it("asks for a guess before anything can be changed", async () => {
    const user = userEvent.setup();
    const { container } = render(<Picture data={CART} />);
    expect(screen.getByRole("img", { name: "A cart on the ground." })).toBeInTheDocument();
    expect(screen.queryByRole("slider")).toBeNull();
    expect((await axe(container)).violations).toEqual([]);
    await user.click(screen.getByRole("button", { name: "It stays" }));
    expect(screen.getByText("Pull it now.")).toBeInTheDocument();
    expect(screen.getByRole("slider", { name: "Cart" })).toBeInTheDocument();
    // The student finds out first; the answer is there on request.
    expect(screen.queryByText(/The answer is/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Was my guess right?" }));
    expect(screen.getByText(/Not quite/)).toHaveTextContent("The answer is: It moves");
    expect((await axe(container)).violations).toEqual([]);
  });

  it("follows sliders and pulling, stays in range, and resets", async () => {
    const user = userEvent.setup();
    render(<Picture data={CART} />);
    await user.click(screen.getByRole("button", { name: "It moves" }));
    const slider = screen.getByRole("slider", { name: "Cart" });
    fireEvent.change(slider, { target: { value: "310" } });
    expect(screen.getByText("Far away.")).toBeInTheDocument();
    expect(screen.getByText("3.1 m")).toBeInTheDocument();
    const canvas = screen.getByRole("img");
    const at = (x: number, pointerId = 1) => ({ clientX: x, clientY: 120, pointerId });
    fireEvent.pointerDown(canvas, { ...at(310), button: 0, isPrimary: true });
    fireEvent.pointerMove(canvas, at(404));
    expect(slider).toHaveValue("400");
    // A second finger does not take over.
    fireEvent.pointerMove(canvas, at(150, 2));
    expect(slider).toHaveValue("400");
    fireEvent.pointerMove(canvas, at(9000));
    expect(slider).toHaveValue("500");
    fireEvent.pointerUp(canvas, at(9000));
    fireEvent.pointerMove(canvas, at(200));
    expect(slider).toHaveValue("500");
    await user.click(screen.getByRole("button", { name: "Reset" }));
    expect(slider).toHaveValue("200");
  });

  it("plays once when asked, and in steps with reduced motion", async () => {
    const data = fixture("try-picture-play");
    const { unmount } = render(<Picture data={data} />);
    fireEvent.click(screen.getByRole("button", { name: "3" }));
    fireEvent.click(screen.getByRole("button", { name: "Next step" }));
    expect(
      Number(screen.getByRole<HTMLInputElement>("slider", { name: "Time" }).value),
    ).toBeCloseTo(0.8);
    unmount();

    document.documentElement.dataset.motion = "full";
    vi.useFakeTimers({
      toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance", "setTimeout"],
    });
    render(<Picture data={data} />);
    fireEvent.click(screen.getByRole("button", { name: "3" }));
    const time = screen.getByRole<HTMLInputElement>("slider", { name: "Time" });
    act(() => vi.advanceTimersByTime(2000));
    expect(time.value).toBe("0"); // Nothing plays by itself.
    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    act(() => vi.advanceTimersByTime(2000));
    expect(Number(time.value)).toBeGreaterThan(1);
    expect(screen.getByRole("button", { name: "Stop" })).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(8000));
    expect(time.value).toBe("6.5");
    expect(screen.getByText("Done. The loop ran once for every crate.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Play" })).toBeInTheDocument();
  });
});
