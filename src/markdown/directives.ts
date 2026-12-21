import type {} from "mdast-util-directive";
import type { Code, Heading, Root, RootContent, Text } from "mdast";
import { toString } from "mdast-util-to-string";
import type { Plugin } from "unified";
import { visit } from "unist-util-visit";

/** Container directives the renderer supports (ADR-0001, ADR-0016, ADR-0017). */
export const ALLOWED_DIRECTIVES = [
  "callout",
  "image",
  "video-link",
  "interactive",
  "video",
  "video-embed",
  "animation",
] as const;
export type DirectiveName = (typeof ALLOWED_DIRECTIVES)[number];

function isAllowed(name: string): name is DirectiveName {
  return (ALLOWED_DIRECTIVES as readonly string[]).includes(name);
}

/** Heading anchor ids: lowercase words joined by `-`, de-duplicated per document. */
export function slugger(): (text: string) => string {
  const seen = new Map<string, number>();
  return (text: string) => {
    const base =
      text
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s-]/gu, "")
        .trim()
        .replace(/\s+/g, "-") || "section";
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base}-${String(count)}`;
  };
}

/**
 * Rewrites the Markdown tree before rendering:
 * - allowlisted container directives become `div[data-kg=<name>]` with JSON attributes;
 * - other container directives become `div[data-kg=unsupported]` (visible, never skipped);
 * - text and leaf directives turn back into their literal text, so prose like `a:b` survives;
 * - fenced code becomes `div[data-kg=code]` carrying language, info-string meta, and source;
 * - level-2 and level-3 headings get stable ids for the table of contents.
 */
export const remarkKgDirectives: Plugin<[{ before?: readonly string[] }?], Root> =
  (options) => (tree) => {
    const slug = slugger();
    // A section of a longer lesson: headings before it count, so ids match the whole lesson.
    for (const text of options?.before ?? []) slug(text);
    visit(tree, (node, index, parent) => {
      if (node.type === "containerDirective") {
        const name = node.name;
        const attrs = JSON.stringify(node.attributes ?? {});
        node.data = {
          hName: "div",
          hProperties: isAllowed(name)
            ? { "data-kg": name, "data-attrs": attrs }
            : { "data-kg": "unsupported", "data-name": name },
        };
        if (!isAllowed(name)) node.children = [];
        return;
      }
      if (
        (node.type === "textDirective" || node.type === "leafDirective") &&
        parent &&
        index !== undefined
      ) {
        const prefix = node.type === "textDirective" ? ":" : "::";
        const literal: Text = { type: "text", value: `${prefix}${node.name}${toString(node)}` };
        const replacement: RootContent =
          node.type === "leafDirective" ? { type: "paragraph", children: [literal] } : literal;
        (parent.children as RootContent[]).splice(index, 1, replacement);
        return;
      }
      if (node.type === "code") {
        const code = node as Code;
        code.data = {
          hName: "div",
          hProperties: {
            "data-kg": "code",
            "data-lang": code.lang ?? "",
            "data-meta": code.meta ?? "",
            "data-source": code.value,
          },
          hChildren: [],
        };
        return;
      }
      if (node.type === "heading" && (node.depth === 2 || node.depth === 3)) {
        const heading = node as Heading;
        heading.data = { ...heading.data, hProperties: { id: slug(toString(heading)) } };
      }
    });
  };

export interface TocEntry {
  id: string;
  text: string;
  depth: 2 | 3;
}

/** Table of contents from the same tree the renderer uses, so ids always match. */
export function tableOfContents(tree: Root): TocEntry[] {
  const slug = slugger();
  const entries: TocEntry[] = [];
  visit(tree, "heading", (heading: Heading) => {
    if (heading.depth === 2 || heading.depth === 3) {
      const text = toString(heading);
      entries.push({ id: slug(text), text, depth: heading.depth });
    }
  });
  return entries;
}
