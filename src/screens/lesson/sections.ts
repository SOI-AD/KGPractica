import type { Heading } from "mdast";
import { toString } from "mdast-util-to-string";
import remarkDirective from "remark-directive";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { visit } from "unist-util-visit";
import { slugger } from "../../markdown/directives";
import type { TocEntry } from "../../markdown/directives";

/** One screen of a lesson: a level-2 heading and everything up to the next one. */
export interface LessonSection {
  /** The heading's id in the whole lesson, so it stays the same in both views. */
  id: string;
  title: string;
  markdown: string;
  /** Headings inside this section, first one included. */
  headings: TocEntry[];
  /** Texts of the headings before this section, so repeated headings keep their ids. */
  before: string[];
}

/**
 * Splits a lesson at its level-2 headings. Text before the first one belongs to the first
 * section. A lesson without such headings is one section.
 */
export function lessonSections(markdown: string, title: string): LessonSection[] {
  const tree = unified().use(remarkParse).use(remarkGfm).use(remarkDirective).parse(markdown);
  const slug = slugger();
  const found: { entry: TocEntry; offset: number; start: boolean }[] = [];
  visit(tree, "heading", (heading: Heading, _index, parent) => {
    if (heading.depth !== 2 && heading.depth !== 3) return;
    const text = toString(heading);
    found.push({
      entry: { id: slug(text), text, depth: heading.depth },
      offset: heading.position?.start.offset ?? 0,
      start: heading.depth === 2 && parent === tree,
    });
  });
  // Links and footnotes can be defined anywhere in the lesson; each section needs its own copy.
  const definitions = tree.children.flatMap((n) =>
    (n.type === "definition" || n.type === "footnoteDefinition") && n.position
      ? [
          {
            start: n.position.start.offset ?? 0,
            source: markdown.slice(n.position.start.offset, n.position.end.offset),
          },
        ]
      : [],
  );
  const starts = found.filter((h) => h.start);
  const first = starts[0];
  if (!first) {
    return [{ id: "lesson", title, markdown, headings: found.map((h) => h.entry), before: [] }];
  }
  return starts.map((heading, i) => {
    const from = i === 0 ? 0 : heading.offset;
    const to = starts[i + 1]?.offset ?? markdown.length;
    const elsewhere = definitions.filter((d) => d.start < from || d.start >= to);
    return {
      id: heading.entry.id,
      title: heading.entry.text,
      markdown: [markdown.slice(from, to), ...elsewhere.map((d) => d.source)].join("\n\n"),
      headings: found.filter((h) => h.offset >= from && h.offset < to).map((h) => h.entry),
      before: found.filter((h) => h.offset < from).map((h) => h.entry.text),
    };
  });
}
