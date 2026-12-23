/**
 * A printed label (ADR-0047): one flat ink ground, a white frame with a red keyline inside it,
 * and the initials in wide type. Grounds stay in the navy family so a shelf of covers reads as one
 * press run; white initials keep at least 9:1 on every ground. The frames are CSS (studio.css),
 * so the label fits any box the screen gives it without being cropped.
 */
const GROUNDS: readonly string[] = ["#2e276c", "#251f5c", "#38307f", "#1f1a4f"];

function hash(text: string): number {
  let h = 2166136261;
  for (const ch of text) h = Math.imul(h ^ (ch.codePointAt(0) ?? 0), 16777619);
  return h >>> 0;
}

const SMALL_WORDS = new Set(["a", "an", "and", "the", "of", "for", "to", "in", "on", "with"]);

/** Up to two capital letters from the title ("SQL for Beginners" → "SB"). */
export function initials(title: string): string {
  const words = title
    .split(/\s+/)
    .filter((w) => /^[\p{L}\p{N}]/u.test(w) && !SMALL_WORDS.has(w.toLowerCase()));
  return words
    .slice(0, 2)
    .map((w) => w.charAt(0).toUpperCase())
    .join("");
}

/**
 * A course cover drawn from the course id: same course, same cover, no image download.
 * Decorative: the course title is always shown as text next to it.
 */
export function CourseCover({
  id,
  title,
  className,
}: {
  id: string;
  title: string;
  className?: string;
}) {
  const ground = GROUNDS[hash(id) % GROUNDS.length] ?? "#2e276c";
  return (
    <span
      className={["course-cover", className].filter(Boolean).join(" ")}
      style={{ backgroundColor: ground }}
      aria-hidden="true"
    >
      <span className="course-cover-initials">{initials(title) || "K"}</span>
    </span>
  );
}
