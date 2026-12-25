import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import type { ComponentType } from "react";
import { isObj, str } from "../activities/guards";
import { getVisualizationData } from "../ipc/commands";
import { Unsupported } from "../markdown/blocks/Unsupported";
import { useLessonContext } from "../markdown/context";
import { TraceLauncher } from "./python/TraceLauncher";
import { SqlTraceBlock } from "./sql/SqlTraceBlock";
import { DsaInteractive } from "./dsa/DsaInteractive";
import { Compare } from "./panels/Compare";
import { Explore } from "./panels/Explore";
import { Lab } from "./panels/Lab";
import { Points } from "./panels/Points";
import { QuickCheck } from "./panels/QuickCheck";
import { Sort } from "./panels/Sort";
import { Walkthrough } from "./panels/Walkthrough";
import { Picture } from "./picture/Picture";
import { RegexViz } from "./regex/RegexViz";
import { SceneInteractive } from "./scene/SceneInteractive";
import type { RegexFlag, RegexFlavor } from "../runtime/regex/cases";

/** An `interactive` block: the module's `visualizations/<id>.json`, validated by Rust at load. */
export interface InteractiveProps {
  data: unknown;
}

function PythonTraceInteractive({ data }: InteractiveProps) {
  const code = isObj(data) ? str(data, "code") : null;
  if (!isObj(data) || code === null)
    return (
      <Unsupported what="This visualization" detail="Its data is not in the expected format." />
    );
  return (
    <figure className="interactive">
      <figcaption>{str(data, "description")}</figcaption>
      <pre className="console" tabIndex={-1}>
        {code}
      </pre>
      <TraceLauncher code={code} stdin={str(data, "stdin") ?? ""} />
    </figure>
  );
}

function SqlStepsInteractive({ data }: InteractiveProps) {
  const query = isObj(data) ? str(data, "query") : null;
  const dataset = isObj(data) ? str(data, "dataset") : null;
  if (!isObj(data) || query === null || dataset === null) {
    return (
      <Unsupported what="This visualization" detail="Its data is not in the expected format." />
    );
  }
  return (
    <figure className="interactive">
      <figcaption>{str(data, "description")}</figcaption>
      <pre className="console" tabIndex={-1}>
        {query}
      </pre>
      <SqlTraceBlock source={query} dataset={dataset} />
    </figure>
  );
}

const REGEX_FLAGS: readonly string[] = ["ignore_case", "multiline", "dot_all", "verbose"];

function RegexInteractive({ data }: InteractiveProps) {
  // Stable arrays, so the match search runs once per data, not once per render.
  const parsed = useMemo(() => {
    if (!isObj(data)) return null;
    const pattern = str(data, "pattern");
    const flavor = data.flavor;
    if (
      pattern === null ||
      (flavor !== "python" && flavor !== "javascript") ||
      !Array.isArray(data.samples)
    )
      return null;
    return {
      pattern,
      flavor: (flavor === "python" ? "python" : "javascript") as RegexFlavor,
      samples: data.samples.filter((x): x is string => typeof x === "string"),
      flags: (Array.isArray(data.flags) ? data.flags : []).filter((f): f is RegexFlag =>
        REGEX_FLAGS.includes(String(f)),
      ),
      description: str(data, "description"),
    };
  }, [data]);
  if (!parsed)
    return (
      <Unsupported what="This visualization" detail="Its data is not in the expected format." />
    );
  return (
    <figure className="interactive">
      <figcaption>{parsed.description}</figcaption>
      <RegexViz
        pattern={parsed.pattern}
        flavor={parsed.flavor}
        flags={parsed.flags}
        samples={parsed.samples}
      />
    </figure>
  );
}

/**
 * Explicit visualization registry (ARCHITECTURE §7, ADR-0016). `viz:mermaid@1` is rendered by
 * the Markdown pipeline itself; the others arrive here through `interactive` blocks.
 */
export const VIZ_REGISTRY: Readonly<Record<string, ComponentType<InteractiveProps>>> = {
  "python-trace": PythonTraceInteractive,
  "sql-steps": SqlStepsInteractive,
  dsa: DsaInteractive,
  regex: RegexInteractive,
  scene: SceneInteractive,
  // "Try it" panels (ADR-0040)
  explore: Explore,
  lab: Lab,
  compare: Compare,
  sort: Sort,
  points: Points,
  walkthrough: Walkthrough,
  check: QuickCheck,
  // Living pictures (ADR-0055)
  picture: Picture,
};

/** Features this frontend can render, for the parity test with Rust's supported list. */
export const VIZ_FEATURES = [
  "viz:mermaid@1",
  ...Object.keys(VIZ_REGISTRY).map((t) => `viz:${t}@1`),
];

export function Interactive({ type, id }: { type: string; id: string }) {
  const { contentId, moduleId } = useLessonContext();
  const Component = VIZ_REGISTRY[type];
  const data = useQuery({
    queryKey: ["viz-data", contentId, moduleId, id],
    queryFn: () => getVisualizationData(contentId, moduleId, id),
    enabled: Component !== undefined,
  });
  if (!Component) {
    return (
      <Unsupported
        what={`The interactive visualization “${id}”`}
        detail={`It needs viz:${type}, which arrives in a later version of the app.`}
      />
    );
  }
  if (data.isPending) return <p role="status">Loading the visualization…</p>;
  if (data.isError)
    return (
      <Unsupported what={`The visualization “${id}”`} detail="Its data could not be loaded." />
    );
  return <Component data={data.data} />;
}
