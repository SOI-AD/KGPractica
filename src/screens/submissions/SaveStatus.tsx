import { CheckIcon, OfflineIcon, RefreshIcon } from "../../ui/icons";
import { useSendState } from "./autoSubmit";

/**
 * A quiet word in the top bar about the learner's work (critique F11). Progress is written to
 * the progress database the moment it is made, so it is always "Saved"; sending to the trainer
 * (ADR-0027) shows only while it happens or while it waits for the internet.
 */
export function SaveStatus({ contentId }: { contentId: string }) {
  const state = useSendState(contentId);
  const [Glyph, text] =
    state.kind === "sending"
      ? [RefreshIcon, "Sending to your trainer…"]
      : state.kind === "waiting"
        ? [OfflineIcon, "Saved. Will send when online"]
        : [CheckIcon, "Saved"];
  return (
    <span className={`save-status is-${state.kind}`} role="status">
      <Glyph />
      {text}
    </span>
  );
}
