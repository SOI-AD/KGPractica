import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { mockCommands } from "../../test/ipc";
import { DrawForGemini, DrawPictures } from "./DrawPictures";

vi.mock("../../viz/picture/snapshot", () => ({
  sheet: (data: { bad?: boolean }) => (data.bad ? null : "PNG"),
}));

const show = (what: React.ReactNode) =>
  render(<QueryClientProvider client={new QueryClient()}>{what}</QueryClientProvider>);

it("draws each waiting picture and goes on after one it cannot draw", async () => {
  const saved: unknown[] = [];
  mockCommands({
    list_pictures_to_draw: () => [
      { module: "m1", name: "broken", mark: "a", content: "{" },
      { module: "m1", name: "bad", mark: "b", content: '{"bad":true}' },
      { module: "m1", name: "car", mark: "c", content: "{}" },
    ],
    save_picture_drawing: (args) => {
      saved.push(args);
      return null;
    },
  });
  show(<DrawPictures id="d1" />);
  await waitFor(() =>
    expect(saved).toEqual([{ id: "d1", module: "m1", name: "car", mark: "c", png: "PNG" }]),
  );
});

it("draws for Gemini only while it writes", async () => {
  const asked = vi.fn(() => []);
  let state = "done";
  mockCommands({
    get_ai_progress: () => ({ draft: "d2", state, saved: 0 }),
    list_pictures_to_draw: asked,
  });
  const first = show(<DrawForGemini />);
  await new Promise((r) => setTimeout(r, 30));
  expect(asked).not.toHaveBeenCalled();
  first.unmount();
  state = "running";
  show(<DrawForGemini />);
  await waitFor(() => expect(asked).toHaveBeenCalled());
});
