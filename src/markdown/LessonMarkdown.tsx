import { useState } from "react";
import type { ComponentPropsWithoutRef, ReactNode } from "react";
import Markdown from "react-markdown";
import type { Components, ExtraProps } from "react-markdown";
import remarkDirective from "remark-directive";
import remarkGfm from "remark-gfm";
import { resolveCoursePath } from "../content/assetUrl";
import { Animation } from "./blocks/Animation";
import { Callout } from "./blocks/Callout";
import { CodeBlock } from "./blocks/CodeBlock";
import { LessonImage } from "./blocks/LessonImage";
import { Unsupported } from "./blocks/Unsupported";
import { ExternalLinkDialog, LocalVideo, VideoEmbed, VideoLink } from "./blocks/Video";
import { useLessonContext } from "./context";
import { Interactive } from "../viz/registry";
import { remarkKgDirectives } from "./directives";

type DivProps = ComponentPropsWithoutRef<"div"> & ExtraProps;

function attr(props: object, name: string): string {
  const value = (props as Record<string, unknown>)[name];
  return typeof value === "string" ? value : "";
}

/** Directive attributes arrive as JSON from our own remark plugin; still narrowed defensively. */
function parseAttrs(json: string): Record<string, string> {
  try {
    const parsed: unknown = JSON.parse(json);
    if (typeof parsed !== "object" || parsed === null) return {};
    return Object.fromEntries(
      Object.entries(parsed).filter(
        (entry): entry is [string, string] => typeof entry[1] === "string",
      ),
    );
  } catch {
    return {};
  }
}

function Directive(props: DivProps) {
  const kind = attr(props, "data-kg");
  const a = parseAttrs(attr(props, "data-attrs"));
  const get = (key: string) => a[key] ?? "";
  switch (kind) {
    case "callout":
      return (
        <Callout type={get("type")} {...(a.title ? { title: a.title } : {})}>
          {props.children}
        </Callout>
      );
    case "image":
      return <LessonImage src={get("src")} alt={get("alt")} />;
    case "video-link":
      return <VideoLink url={get("url")} title={get("title")} transcript={get("transcript")} />;
    case "video":
      return (
        <LocalVideo
          src={get("src")}
          captions={get("captions")}
          title={get("title")}
          {...(a.poster ? { poster: a.poster } : {})}
        />
      );
    case "video-embed":
      return (
        <VideoEmbed
          provider={get("provider")}
          id={get("id")}
          title={get("title")}
          transcript={get("transcript")}
        />
      );
    case "animation":
      return <Animation src={get("src")} alt={get("alt")} loop={get("loop") === "true"} />;
    case "interactive":
      return <Interactive type={get("type")} id={get("id")} />;
    case "code":
      return (
        <CodeBlock
          lang={attr(props, "data-lang")}
          meta={attr(props, "data-meta")}
          source={attr(props, "data-source")}
        />
      );
    case "unsupported":
      return <Unsupported what={`The “${attr(props, "data-name")}” block`} />;
    default: {
      // A plain div from GFM or our plugin; drop the hast `node` prop.
      const { node: _node, ...rest } = props;
      return <div {...rest} />;
    }
  }
}

function LessonLink({ href, children }: { href?: string | undefined; children?: ReactNode }) {
  const { lessonFiles, onOpenModule, onOpenHeading } = useLessonContext();
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const url = href ?? "";

  if (url.startsWith("#")) {
    return (
      <a
        href={url}
        onClick={(e) => {
          e.preventDefault();
          const id = decodeURIComponent(url.slice(1));
          if (onOpenHeading) onOpenHeading(id);
          else document.getElementById(id)?.scrollIntoView();
        }}
      >
        {children}
      </a>
    );
  }
  if (url.startsWith("https://")) {
    return (
      <>
        <a
          href={url}
          onClick={(e) => {
            e.preventDefault();
            setConfirming(true);
          }}
        >
          {children}
          <span aria-hidden="true"> ↗</span>
          <span className="visually-hidden"> (opens in your browser)</span>
        </a>
        {error && <span role="alert"> {error}</span>}
        {confirming && (
          <ExternalLinkDialog url={url} onDone={() => setConfirming(false)} onError={setError} />
        )}
      </>
    );
  }
  const path = /^[a-z][a-z0-9+.-]*:/i.test(url) ? null : resolveCoursePath(url);
  const target = path
    ? Object.entries(lessonFiles).find(([, file]) => file === path)?.[0]
    : undefined;
  if (target) {
    return (
      <a
        href={`#lesson-${target}`}
        onClick={(e) => {
          e.preventDefault();
          onOpenModule(target);
        }}
      >
        {children}
      </a>
    );
  }
  // Anything else (other files, mailto:, unknown schemes) is shown as text, never followed.
  return <span className="inert-link">{children}</span>;
}

const COMPONENTS: Components = {
  div: Directive,
  // Every fenced block becomes a CodeBlock, which draws its own <pre>; the outer one would
  // nest a <figure> inside a <pre> (invalid HTML).
  pre: ({ children }) => <>{children}</>,
  a: ({ href, children }) => <LessonLink href={href}>{children}</LessonLink>,
  img: ({ src, alt }) => <LessonImage src={typeof src === "string" ? src : ""} alt={alt ?? ""} />,
  table: ({ node: _node, ...rest }) => (
    // Scrollable regions must be keyboard-focusable (WCAG 2.1.1).
    // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
    <div className="table-wrap" tabIndex={0} role="region" aria-label="Table">
      <table {...rest} />
    </div>
  ),
};

/** Lesson Markdown: raw HTML skipped, directives allowlisted, links controlled (ADR-0001). */
export function LessonMarkdown({
  markdown,
  before,
}: {
  markdown: string;
  /** Headings of the same lesson that come before this part of it. */
  before?: readonly string[];
}) {
  return (
    <Markdown
      remarkPlugins={[remarkGfm, remarkDirective, [remarkKgDirectives, before ? { before } : {}]]}
      skipHtml
      components={COMPONENTS}
    >
      {markdown}
    </Markdown>
  );
}
