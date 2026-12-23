import type { ReactNode } from "react";
import { CheckIcon, CircleIcon, CloseIcon, InfoIcon, WarningIcon } from "../icons";

export type Tone = "success" | "warning" | "danger" | "info" | "neutral";

const ICONS: Record<Tone, () => ReactNode> = {
  success: CheckIcon,
  warning: WarningIcon,
  danger: CloseIcon,
  info: InfoIcon,
  neutral: CircleIcon,
};

/** Status with a drawn icon and text, never color alone (DESIGN §2). */
export function StatusBadge({ tone, children }: { tone: Tone; children: string }) {
  const Glyph = ICONS[tone];
  return (
    <span className={`badge tone-${tone}`}>
      <Glyph />
      {children}
    </span>
  );
}
