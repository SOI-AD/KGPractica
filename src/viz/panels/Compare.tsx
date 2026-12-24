import { useMemo, useState } from "react";
import { isObj, optStr, str } from "../../activities/guards";
import { LessonImage } from "../../markdown/blocks/LessonImage";
import { each, named, numbers, picture, tone } from "./data";
import { Choices, CodeLines, NotAPanel, Panel } from "./Panel";

function parse(data: unknown) {
  if (!isObj(data)) return null;
  const description = str(data, "description");
  const versions = each(data, "versions", (o) => {
    const base = named(o);
    const note = str(o, "note");
    if (!base || note === null) return null;
    return {
      ...base,
      note,
      tone: tone(o),
      language: optStr(o, "language") ?? "",
      code: optStr(o, "code"),
      highlight: numbers(o, "highlight"),
      output: optStr(o, "output"),
      image: picture(o),
    };
  });
  return description === null || !versions?.length ? null : { description, versions };
}

/** viz:compare@1: the same thing in two to four versions, one at a time. */
export function Compare({ data }: { data: unknown }) {
  const panel = useMemo(() => parse(data), [data]);
  const [id, setId] = useState<string | null>(null);
  const version = panel?.versions.find((v) => v.id === id) ?? panel?.versions[0];
  if (!panel || !version) return <NotAPanel />;
  return (
    <Panel description={panel.description}>
      <Choices
        legend="Version to show"
        options={panel.versions}
        value={version.id}
        onChange={setId}
      />
      {/* The first version is there on arrival; only a chosen one enters (F34). */}
      <div key={version.id} className={`panel-split${id === null ? "" : " panel-in"}`}>
        {version.code !== undefined && (
          <CodeLines
            code={version.code}
            language={version.language}
            marked={version.highlight}
            markLabel="look here"
          />
        )}
        {version.image && <LessonImage src={version.image.src} alt={version.image.alt} />}
        {version.output !== undefined && (
          <div>
            <p className="panel-label">Output</p>
            <pre className="console">{version.output}</pre>
          </div>
        )}
      </div>
      <p className={`panel-result tone-${version.tone}`} aria-live="polite">
        {version.note}
      </p>
    </Panel>
  );
}
