import { isObj, optStr, str } from "../../activities/guards";
import type { Obj } from "../../activities/guards";

/** Panel data was validated by Rust at load; these readers narrow it at the IPC boundary. */
export type Tone = "neutral" | "success" | "warning" | "danger";

export function num(o: Obj, key: string): number | null {
  const v = o[key];
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/** Reads every entry of a list; `null` if the list is missing or one entry is not as expected. */
export function each<T>(o: Obj, key: string, read: (entry: Obj) => T | null): T[] | null {
  const v = o[key];
  if (!Array.isArray(v)) return null;
  const out: T[] = [];
  for (const entry of v) {
    const item = isObj(entry) ? read(entry) : null;
    if (item === null) return null;
    out.push(item);
  }
  return out;
}

export function numbers(o: Obj, key: string): number[] {
  const v = o[key];
  return Array.isArray(v) ? v.filter((n): n is number => typeof n === "number") : [];
}

export function tone(o: Obj): Tone {
  const v = o.tone;
  return v === "success" || v === "warning" || v === "danger" ? v : "neutral";
}

export interface Named {
  id: string;
  label: string;
}

export function named(o: Obj): Named | null {
  const id = str(o, "id");
  const label = str(o, "label");
  return id === null || label === null ? null : { id, label };
}

export interface Picture {
  src: string;
  alt: string;
}

export function picture(o: Obj): Picture | null {
  const image = o.image;
  if (!isObj(image)) return null;
  return { src: str(image, "src") ?? "", alt: optStr(image, "alt") ?? "" };
}
