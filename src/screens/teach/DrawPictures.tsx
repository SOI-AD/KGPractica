import { useQuery } from "@tanstack/react-query";
import { listPicturesToDraw, savePictureDrawing } from "../../ipc/commands";
import { useAiProgress } from "./WriteWithAi";

const EVERY = 3000;

/** Draws what is new. A picture that cannot be drawn is left out; the AI goes on without it. */
async function drawAll(id: string): Promise<number> {
  const waiting = await listPicturesToDraw(id);
  if (!waiting.length) return 0;
  const { sheet } = await import("../../viz/picture/snapshot");
  for (const picture of waiting) {
    try {
      const png = sheet(JSON.parse(picture.content));
      if (png) await savePictureDrawing(id, picture, png);
    } catch {
      // Nothing for the teacher to do: only the AI looks at these.
    }
  }
  return waiting.length;
}

/** While an AI writes a course, shows it its own pictures (ADR-0056). Draws nothing here. */
export function DrawPictures({ id }: { id: string }) {
  useQuery({
    queryKey: ["draw-pictures", id],
    queryFn: () => drawAll(id),
    networkMode: "always",
    retry: false,
    refetchInterval: EVERY,
    // The teacher is in the other program's window meanwhile.
    refetchIntervalInBackground: true,
  });
  return null;
}

const nothing = () => {};

/** The same for Gemini, which writes in the background while the teacher uses any Teach page. */
export function DrawForGemini() {
  const ai = useAiProgress(nothing);
  return ai?.state === "running" ? <DrawPictures id={ai.draft} /> : null;
}
