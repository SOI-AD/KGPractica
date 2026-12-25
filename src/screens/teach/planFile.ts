/**
 * The lesson plan as a form. The file stays the template's `authoring/brief.md`, which every AI
 * tool reads, so a plan written by hand or by an earlier version opens here with nothing lost.
 */

interface FieldSpec {
  /** The start of the line in the file. */
  key: string;
  /** What the empty line says after it. */
  hint?: string;
  label: string;
  placeholder?: string;
  options?: { value: string; label: string }[];
  /** Under "More details". */
  more?: boolean;
  lines?: boolean;
}

export const FIELDS = {
  students: {
    key: "Who are the students?",
    hint: "(year, department, what they already know)",
    label: "Who are the students?",
    placeholder: "For example, second-year commerce",
  },
  outcome: {
    key: "At the end they can:",
    hint: "(one sentence)",
    label: "At the end, students can…",
    placeholder: "For example, read a bank statement",
  },
  hours: { key: "Total hours:", label: "Total hours", placeholder: "For example, 8" },
  modules: { key: "Number of modules:", label: "Number of modules", placeholder: "For example, 4" },
  tools: {
    key: "Programming language or tools:",
    hint: "Python, SQL, C, or none",
    label: "Programming language",
    placeholder: "Python, SQL, C, or none",
  },
  title: { key: "Course title:", label: "Course title", more: true },
  subject: { key: "Subject:", label: "Subject", more: true },
  style: {
    key: "Style:",
    hint: "project course (builds one thing) or topic course (separate topics)",
    label: "Kind of course",
    options: [
      { value: "project course", label: "One project, built step by step" },
      { value: "topic course", label: "Separate topics" },
    ],
    more: true,
  },
  project: { key: "Project idea:", label: "Project idea", more: true },
  include: { key: "Must include:", label: "Must include", more: true, lines: true },
  leaveOut: { key: "Leave out:", label: "Leave out", more: true, lines: true },
  language: { key: "Language of the course:", label: "Language of the course", more: true },
  examples: {
    key: "Examples students will recognise:",
    hint: "(college, city, industry)",
    label: "Examples students will recognise",
    placeholder: "A college, a city, an industry",
    more: true,
  },
  level: { key: "Level of difficulty:", label: "Level of difficulty", more: true },
  extra: { key: "Anything else:", label: "Anything else", more: true, lines: true },
} satisfies Record<string, FieldSpec>;

export type FieldId = keyof typeof FIELDS;
export type LessonPlanText = Record<FieldId, string> & { plan: string };

export const FIELD_LIST = Object.entries(FIELDS) as [FieldId, FieldSpec][];

/** The order of the lines in the template. */
const IN_FILE: FieldId[] = [
  "title",
  "subject",
  "students",
  "outcome",
  "hours",
  "modules",
  "style",
  "project",
  "tools",
  "include",
  "leaveOut",
  "language",
  "examples",
  "level",
  "extra",
];

const HEAD = "# Course brief";
const INTRO = "Fill in what you know. Leave a line empty and the AI will choose and tell you.";
const PLAN_HEAD = "## Lesson plan or syllabus";
const PASTE = "Paste it here. Remove student names, marks and confidential papers first.";

export function readPlan(file: string): LessonPlanText {
  const out: LessonPlanText = {
    ...(Object.fromEntries(FIELD_LIST.map(([id]) => [id, ""])) as Record<FieldId, string>),
    plan: "",
  };
  const add = (id: FieldId, text: string) => {
    if (text) out[id] = out[id] ? `${out[id]}\n${text}` : text;
  };
  const lines = file.replace(/\r\n/g, "\n").split("\n");
  const at = lines.findIndex((l) => l.trim() === PLAN_HEAD);
  let current: FieldId = "extra";
  for (const line of at < 0 ? lines : lines.slice(0, at)) {
    const text = line.trim();
    if (!text) {
      current = "extra";
      continue;
    }
    if (text === HEAD || text === INTRO) continue;
    const plain = text.replaceAll("**", "");
    const found = /^\s/.test(line)
      ? undefined
      : FIELD_LIST.find(([, f]) => plain.startsWith(`- ${f.key}`));
    if (found) {
      const [id, field] = found;
      current = id;
      let value = plain.slice(field.key.length + 2).trim();
      if (field.hint && value.startsWith(field.hint)) value = value.slice(field.hint.length).trim();
      add(id, value.replace(/^:\s*/, ""));
    } else {
      if (text.startsWith("- ") && !/^\s/.test(line)) current = "extra";
      add(current, text);
    }
  }
  if (at >= 0) {
    const plan = lines
      .slice(at + 1)
      .join("\n")
      .replace(/^\n+/, "");
    out.plan = plan.startsWith(PASTE) ? plan.slice(PASTE.length).trimStart() : plan;
  }
  return out;
}

export function writePlan(plan: LessonPlanText): string {
  const fields = IN_FILE.flatMap((id) => {
    const { key, hint }: FieldSpec = FIELDS[id];
    const value = plan[id].trim();
    if (value) return [`- ${key} ${value.split("\n").join("\n  ")}`];
    return id === "extra" ? [] : [`- ${key}${hint ? ` ${hint}` : ""}`];
  });
  return `${HEAD}\n\n${INTRO}\n\n${fields.join("\n")}\n\n${PLAN_HEAD}\n\n${plan.plan.trim() ? plan.plan : `${PASTE}\n`}`;
}

/** Nothing that tells the AI what to teach. The title comes from KGPractica itself. */
export function isBlank(plan: LessonPlanText): boolean {
  return (
    !plan.plan.trim() &&
    FIELD_LIST.every(([id]) => id === "title" || id === "language" || !plan[id].trim())
  );
}
