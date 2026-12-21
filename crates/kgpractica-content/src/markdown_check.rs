//! Lesson Markdown validation (ADR-0001, amended by ADR-0016 and ADR-0017).
//!
//! A line scanner that understands fenced code and container directives (`:::name{...}`).
//! It enforces the directive allowlist, checks every referenced asset, records the features a
//! lesson uses, and applies the DESIGN §11 long-section warning. The renderer applies the same
//! rules again; this check makes problems visible before a learner ever opens the lesson.

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::io::Read;
use std::path::Path;
use std::sync::OnceLock;

use regex::Regex;
use serde_json::Value;

use super::diagnostics::{ContentDiagnostics, codes};
use super::features::{FeatureId, FeatureUsage};
use super::limits;
use super::panels;
use super::path_safe;
use super::schema::{schemas, truncate};
use super::tree::ContentTree;

pub struct LessonContext<'a> {
    pub root: &'a Path,
    pub tree: &'a ContentTree,
    /// Content-relative path of the lesson file (used in diagnostics).
    pub file: &'a str,
    /// Content-relative module directory (for `visualizations/` and `datasets/`).
    pub module_dir: &'a str,
    pub declared_features: &'a [String],
    pub datasets: &'a BTreeSet<String>,
}

const CALLOUT_TYPES: &[&str] = &["info", "tip", "important", "warning"];
const IMAGE_EXTENSIONS: &[&str] = &["png", "jpg", "jpeg", "gif", "webp", "svg"];
const MERMAID_KEYWORDS: &[&str] = &[
    "graph",
    "flowchart",
    "subgraph",
    "end",
    "style",
    "classDef",
    "class",
    "linkStyle",
    "direction",
    "TD",
    "TB",
    "BT",
    "LR",
    "RL",
];

fn re(cell: &'static OnceLock<Regex>, pattern: &str) -> &'static Regex {
    cell.get_or_init(|| Regex::new(pattern).expect("valid regex"))
}

fn directive_open_re() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    re(&R, r"^:::([A-Za-z][A-Za-z0-9-]*)(?:\{(.*)\})?\s*$")
}

fn attr_re() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    re(&R, r#"^\s*([a-z][a-z-]*)="([^"]*)""#)
}

fn link_re() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    re(
        &R,
        r#"(!?)\[([^\]]*)\]\(\s*<?([^)\s>]*)>?(?:\s+"[^"]*")?\s*\)"#,
    )
}

fn autolink_re() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    re(&R, r"<([A-Za-z][A-Za-z0-9+.-]{1,31}):([^<>\s]*)>")
}

fn inline_code_re() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    re(&R, r"`+[^`]*`+")
}

/// Parses `key="value" key2="value"`. Rejects anything else, including remark's `#id`/`.class`
/// shorthands, unquoted values, and duplicate keys.
pub fn parse_attributes(text: &str) -> Result<BTreeMap<String, String>, String> {
    let mut rest = text.trim();
    let mut out = BTreeMap::new();
    while !rest.is_empty() {
        let Some(caps) = attr_re().captures(rest) else {
            return Err(format!(
                "cannot parse attributes near `{}`",
                truncate(rest, 40)
            ));
        };
        let key = caps[1].to_owned();
        if out.insert(key.clone(), caps[2].to_owned()).is_some() {
            return Err(format!("attribute `{key}` appears twice"));
        }
        rest = rest[caps[0].len()..].trim_start();
    }
    Ok(out)
}

struct OpenDirective {
    name: String,
    line: usize,
    has_body: bool,
}

struct OpenFence {
    marker: char,
    len: usize,
    line: usize,
    info: String,
    body: String,
}

pub fn check_lesson(
    text: &str,
    ctx: &LessonContext<'_>,
    usage: &mut FeatureUsage,
    diags: &mut ContentDiagnostics,
) {
    let mut fence: Option<OpenFence> = None;
    let mut directives: Vec<OpenDirective> = Vec::new();
    let mut expect_description: Option<(usize, &'static str)> = None;
    let mut section_words = 0usize;
    let mut section_warned = false;
    let mut section_start = 1usize;

    for (index, raw_line) in text.lines().enumerate() {
        let line_no = index + 1;
        let line = raw_line.trim_end();
        let stripped = line.trim_start();
        let indent = line.len() - stripped.len();

        // ---- Inside a fenced code block ----
        if let Some(open) = fence.as_mut() {
            if indent <= 3 && is_fence_close(stripped, open.marker, open.len) {
                let closed = fence.take().expect("fence is open");
                if let Some(kind) = finish_fence(&closed, ctx, usage, diags) {
                    expect_description = Some((line_no, kind));
                }
                section_words = 0;
                section_warned = false;
                section_start = line_no + 1;
            } else {
                open.body.push_str(raw_line);
                open.body.push('\n');
            }
            continue;
        }

        if stripped.is_empty() {
            continue;
        }

        // A diagram or visualization must be followed by a text description (ADR-0001, DESIGN §11).
        if let Some((fence_line, kind)) = expect_description.take() {
            let is_paragraph = !(stripped.starts_with('#')
                || stripped.starts_with("```")
                || stripped.starts_with("~~~")
                || stripped.starts_with(":::"));
            if !is_paragraph {
                diags.error_at(
                    codes::MISSING_DESCRIPTION,
                    ctx.file,
                    format!("line {fence_line}"),
                    format!("a {kind} block must be followed by a paragraph describing it in text"),
                );
            }
        }

        // ---- Fence open ----
        if indent <= 3
            && let Some((marker, len, info)) = fence_open(stripped)
        {
            fence = Some(OpenFence {
                marker,
                len,
                line: line_no,
                info,
                body: String::new(),
            });
            continue;
        }

        // ---- Directives ----
        if indent == 0 && stripped.starts_with("::") {
            if stripped.trim() == ":::" {
                match directives.pop() {
                    Some(open) => {
                        if open.name != "callout" && open.has_body {
                            diags.error_at(
                                codes::INVALID_DIRECTIVE,
                                ctx.file,
                                format!("line {}", open.line),
                                format!(
                                    "`{}` must not contain content; close it on the next line",
                                    open.name
                                ),
                            );
                        }
                    }
                    None => diags.error_at(
                        codes::INVALID_DIRECTIVE,
                        ctx.file,
                        format!("line {line_no}"),
                        "`:::` closes a directive that was never opened",
                    ),
                }
                section_words = 0;
                section_warned = false;
                section_start = line_no + 1;
                continue;
            }
            if let Some(caps) = directive_open_re().captures(stripped) {
                if let Some(parent) = directives.last_mut() {
                    parent.has_body = true;
                }
                let name = caps[1].to_owned();
                let attrs_text = caps.get(2).map_or("", |m| m.as_str());
                check_directive(&name, attrs_text, line_no, ctx, usage, diags);
                if name == "interactive" || name == "animation" {
                    expect_description = None;
                }
                directives.push(OpenDirective {
                    name,
                    line: line_no,
                    has_body: false,
                });
                section_words = 0;
                section_warned = false;
                section_start = line_no + 1;
                continue;
            }
            diags.error_at(
                codes::UNKNOWN_DIRECTIVE,
                ctx.file,
                format!("line {line_no}"),
                "only container directives (`:::name{...}` … `:::`) from the allowlist are supported",
            );
            continue;
        }

        if let Some(open) = directives.last_mut() {
            open.has_body = true;
        }

        // ---- Headings reset the section ----
        if stripped.starts_with('#') {
            section_words = 0;
            section_warned = false;
            section_start = line_no;
        } else {
            section_words += stripped.split_whitespace().count();
            if section_words > limits::LESSON_SECTION_WORD_WARNING && !section_warned {
                section_warned = true;
                diags.warning_at(
                    codes::LONG_SECTION,
                    ctx.file,
                    format!("line {section_start}"),
                    format!(
                        "section has more than {} words without a heading, check, or visual; consider splitting it (DESIGN §11)",
                        limits::LESSON_SECTION_WORD_WARNING
                    ),
                );
            }
        }

        check_inline(stripped, line_no, ctx, diags);
    }

    if let Some(open) = fence {
        diags.error_at(
            codes::UNCLOSED_BLOCK,
            ctx.file,
            format!("line {}", open.line),
            "code block is never closed",
        );
    }
    for open in directives {
        diags.error_at(
            codes::UNCLOSED_BLOCK,
            ctx.file,
            format!("line {}", open.line),
            format!("`:::{}` is never closed with `:::`", open.name),
        );
    }
    if let Some((fence_line, kind)) = expect_description {
        diags.error_at(
            codes::MISSING_DESCRIPTION,
            ctx.file,
            format!("line {fence_line}"),
            format!("a {kind} block must be followed by a paragraph describing it in text"),
        );
    }
}

fn fence_open(stripped: &str) -> Option<(char, usize, String)> {
    let marker = stripped.chars().next()?;
    if marker != '`' && marker != '~' {
        return None;
    }
    let len = stripped.chars().take_while(|c| *c == marker).count();
    if len < 3 {
        return None;
    }
    let info = stripped[len..].trim().to_owned();
    if marker == '`' && info.contains('`') {
        return None;
    }
    Some((marker, len, info))
}

fn is_fence_close(stripped: &str, marker: char, len: usize) -> bool {
    let count = stripped.chars().take_while(|c| *c == marker).count();
    count >= len && stripped[count..].trim().is_empty()
}

/// Checks a closed fenced block. Returns the kind of block when a text description must follow.
fn finish_fence(
    fence: &OpenFence,
    ctx: &LessonContext<'_>,
    usage: &mut FeatureUsage,
    diags: &mut ContentDiagnostics,
) -> Option<&'static str> {
    let mut words = fence.info.splitn(3, char::is_whitespace);
    let language = words.next().unwrap_or("");
    let second = words.next().unwrap_or("");
    let rest = words.next().unwrap_or("");
    let location = format!("line {}", fence.line);

    if language == "mermaid" {
        usage.record("viz:mermaid@1", ctx.file);
        check_mermaid(&fence.body, &location, ctx, diags);
        return Some("mermaid diagram");
    }
    if second != "trace" {
        return None;
    }
    match language {
        "python" => {
            if !rest.trim().is_empty() {
                diags.error_at(
                    codes::INVALID_DIRECTIVE,
                    ctx.file,
                    location,
                    "`python trace` blocks take no attributes",
                );
            }
            usage.record("viz:python-trace@1", ctx.file);
            usage.record("runtime:python@1", ctx.file);
            None
        }
        "sql" => {
            usage.record("viz:sql-steps@1", ctx.file);
            usage.record("runtime:sql@1", ctx.file);
            match parse_attributes(rest) {
                Ok(attrs) => {
                    let unknown: Vec<&String> = attrs.keys().filter(|k| *k != "dataset").collect();
                    if !unknown.is_empty() {
                        diags.error_at(
                            codes::INVALID_DIRECTIVE,
                            ctx.file,
                            location.clone(),
                            format!("unknown attribute(s) on `sql trace`: {unknown:?}"),
                        );
                    }
                    match attrs.get("dataset") {
                        Some(name) if ctx.datasets.contains(name) => {}
                        Some(name) => diags.error_at(
                            codes::UNKNOWN_REFERENCE,
                            ctx.file,
                            location,
                            format!(
                                "dataset `{name}` does not exist in {}/datasets/",
                                ctx.module_dir
                            ),
                        ),
                        None => diags.error_at(
                            codes::INVALID_DIRECTIVE,
                            ctx.file,
                            location,
                            "`sql trace` blocks need dataset=\"<name>\"",
                        ),
                    }
                }
                Err(e) => diags.error_at(codes::INVALID_DIRECTIVE, ctx.file, location, e),
            }
            None
        }
        other => {
            diags.error_at(
                codes::INVALID_DIRECTIVE,
                ctx.file,
                location,
                format!("`{other} trace` is not supported; only Python and SQL code can be visualized (ADR-0016)"),
            );
            None
        }
    }
}

fn check_mermaid(
    body: &str,
    location: &str,
    ctx: &LessonContext<'_>,
    diags: &mut ContentDiagnostics,
) {
    let chars = body.chars().count();
    if chars > limits::MERMAID_MAX_CHARS {
        diags.error_at(
            codes::MERMAID_LIMIT,
            ctx.file,
            location.to_owned(),
            format!(
                "diagram has {chars} characters; the limit is {}",
                limits::MERMAID_MAX_CHARS
            ),
        );
    }
    let lowered = body.to_ascii_lowercase();
    if lowered.contains("%%{") {
        diags.error_at(
            codes::INVALID_DIRECTIVE,
            ctx.file,
            location.to_owned(),
            "Mermaid `%%{...}%%` configuration directives are not allowed",
        );
    }
    if body.lines().any(|l| l.trim_start().starts_with("click ")) {
        diags.error_at(
            codes::INVALID_DIRECTIVE,
            ctx.file,
            location.to_owned(),
            "Mermaid `click` interactions are not allowed",
        );
    }
    let nodes = estimate_mermaid_nodes(body);
    if nodes > limits::MERMAID_MAX_NODES {
        diags.error_at(
            codes::MERMAID_LIMIT,
            ctx.file,
            location.to_owned(),
            format!(
                "diagram has about {nodes} nodes; the limit is {}",
                limits::MERMAID_MAX_NODES
            ),
        );
    }
}

/// Heuristic node count: distinct identifiers that start a statement or follow an arrow.
/// The renderer enforces the exact limit after parsing (plan Phase 4).
pub fn estimate_mermaid_nodes(body: &str) -> usize {
    static SPLIT: OnceLock<Regex> = OnceLock::new();
    static IDENT: OnceLock<Regex> = OnceLock::new();
    // Arrows, including labelled ones (`-- text -->`, `-->|text|`), and `&` node lists.
    let split = re(
        &SPLIT,
        r"(?:<?-{2,}[^->|]*-{2,}>|<?-{2,}>?|<?={2,}>?|-\.+->|-\.-)(?:\|[^|]*\|)?|&",
    );
    let ident = re(&IDENT, r"^\s*([A-Za-z_][A-Za-z0-9_]*)");
    let mut seen = BTreeSet::new();
    for line in body.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with("%%") {
            continue;
        }
        for piece in split.split(trimmed) {
            if let Some(caps) = ident.captures(piece) {
                let name = &caps[1];
                if !MERMAID_KEYWORDS.contains(&name) {
                    seen.insert(name.to_owned());
                }
            }
        }
    }
    seen.len()
}

fn check_directive(
    name: &str,
    attrs_text: &str,
    line_no: usize,
    ctx: &LessonContext<'_>,
    usage: &mut FeatureUsage,
    diags: &mut ContentDiagnostics,
) {
    let location = format!("line {line_no}");
    let attrs = match parse_attributes(attrs_text) {
        Ok(attrs) => attrs,
        Err(e) => {
            diags.error_at(
                codes::INVALID_DIRECTIVE,
                ctx.file,
                location,
                format!("`{name}`: {e}"),
            );
            return;
        }
    };
    let spec: (&[&str], &[&str]) = match name {
        "callout" => (&["type"], &["title"]),
        "image" => (&["src", "alt"], &[]),
        "video-link" => (&["url", "title", "transcript"], &[]),
        "interactive" => (&["type", "id"], &[]),
        "video" => (&["src", "captions", "title"], &["poster"]),
        "video-embed" => (&["provider", "id", "title", "transcript"], &[]),
        "animation" => (&["src", "alt"], &["loop"]),
        _ => {
            diags.error_at(
                codes::UNKNOWN_DIRECTIVE,
                ctx.file,
                location,
                format!("`:::{name}` is not an allowed directive (ADR-0001, ADR-0016, ADR-0017)"),
            );
            return;
        }
    };
    let (required, optional) = spec;
    let mut ok = true;
    for key in required {
        if attrs.get(*key).is_none_or(|v| v.trim().is_empty()) {
            ok = false;
            diags.error_at(
                codes::INVALID_DIRECTIVE,
                ctx.file,
                location.clone(),
                format!("`{name}` needs a non-empty `{key}` attribute"),
            );
        }
    }
    for key in attrs.keys() {
        if !required.contains(&key.as_str()) && !optional.contains(&key.as_str()) {
            ok = false;
            diags.error_at(
                codes::INVALID_DIRECTIVE,
                ctx.file,
                location.clone(),
                format!("`{name}` does not accept attribute `{key}`"),
            );
        }
    }
    if !ok {
        return;
    }
    let get = |key: &str| attrs.get(key).map(String::as_str).unwrap_or_default();
    match name {
        "callout" => {
            if !CALLOUT_TYPES.contains(&get("type")) {
                diags.error_at(
                    codes::INVALID_DIRECTIVE,
                    ctx.file,
                    location,
                    format!("callout type must be one of {CALLOUT_TYPES:?}"),
                );
            }
        }
        "image" => check_image(get("src"), &location, ctx, diags),
        "video-link" => {
            if !is_https_url(get("url")) {
                diags.error_at(
                    codes::DISALLOWED_URL,
                    ctx.file,
                    location.clone(),
                    "video-link `url` must be an https URL",
                );
            }
            check_text_asset(get("transcript"), &["md", "txt"], &location, ctx, diags);
        }
        "interactive" => check_interactive(get("type"), get("id"), &location, ctx, usage, diags),
        "video" => {
            usage.record("media:video@1", ctx.file);
            check_video(get("src"), &location, ctx, diags);
            check_captions(get("captions"), &location, ctx, diags);
            if let Some(poster) = attrs.get("poster") {
                check_image(poster, &location, ctx, diags);
            }
        }
        "video-embed" => {
            usage.record("media:video-embed@1", ctx.file);
            let id_ok = match get("provider") {
                "youtube" => {
                    static R: OnceLock<Regex> = OnceLock::new();
                    re(&R, r"^[A-Za-z0-9_-]{11}$").is_match(get("id"))
                }
                "vimeo" => {
                    static R: OnceLock<Regex> = OnceLock::new();
                    re(&R, r"^[0-9]{1,12}$").is_match(get("id"))
                }
                other => {
                    diags.error_at(
                        codes::INVALID_DIRECTIVE,
                        ctx.file,
                        location.clone(),
                        format!("video provider `{other}` is not allowed; use `youtube` or `vimeo` (ADR-0017)"),
                    );
                    true
                }
            };
            if !id_ok {
                diags.error_at(
                    codes::INVALID_DIRECTIVE,
                    ctx.file,
                    location.clone(),
                    "video `id` is not valid for this provider",
                );
            }
            check_text_asset(get("transcript"), &["md", "txt"], &location, ctx, diags);
        }
        "animation" => {
            usage.record("media:animation@1", ctx.file);
            if let Some(value) = attrs.get("loop")
                && value != "true"
                && value != "false"
            {
                diags.error_at(
                    codes::INVALID_DIRECTIVE,
                    ctx.file,
                    location.clone(),
                    "`loop` must be \"true\" or \"false\"",
                );
            }
            check_animation(get("src"), &location, ctx, diags);
        }
        _ => unreachable!("handled above"),
    }
}

fn check_interactive(
    viz: &str,
    id: &str,
    location: &str,
    ctx: &LessonContext<'_>,
    usage: &mut FeatureUsage,
    diags: &mut ContentDiagnostics,
) {
    // Use the major version the course declares; default to 1 so an undeclared use is reported.
    let major = ctx
        .declared_features
        .iter()
        .filter_map(|f| FeatureId::parse(f))
        .find(|f| f.namespace == "viz" && f.name == viz)
        .map_or(1, |f| f.major);
    let feature = FeatureId::new("viz", viz, major).to_string();
    usage.record(feature.clone(), ctx.file);

    let schema_name = format!("viz/{viz}.v{major}.schema.json");
    if !schemas().contains(&schema_name) {
        if super::features::is_supported(&feature) {
            diags.error_at(
                codes::INVALID_DIRECTIVE,
                ctx.file,
                location.to_owned(),
                format!("`{viz}` cannot be used with `:::interactive`; it has no data file format"),
            );
        }
        return; // An unsupported feature is reported by the feature check.
    }
    if !id_is_valid(id) {
        diags.error_at(
            codes::INVALID_DIRECTIVE,
            ctx.file,
            location.to_owned(),
            "interactive `id` must be a valid ID",
        );
        return;
    }
    let rel = format!("{}/visualizations/{id}.json", ctx.module_dir);
    let Some(value) = read_json_asset(&rel, limits::MAX_VIZ_DATA_BYTES, location, ctx, diags)
    else {
        return;
    };
    if !schemas().validate(&schema_name, &value, &rel, diags) {
        return;
    }
    match viz {
        "sql-steps" => {
            usage.record("runtime:sql@1", &rel);
            let dataset = value
                .get("dataset")
                .and_then(Value::as_str)
                .unwrap_or_default();
            if !ctx.datasets.contains(dataset) {
                diags.error(
                    codes::UNKNOWN_REFERENCE,
                    Some(&rel),
                    format!(
                        "dataset `{dataset}` does not exist in {}/datasets/",
                        ctx.module_dir
                    ),
                );
            }
        }
        "python-trace" => usage.record("runtime:python@1", &rel),
        "regex" => {
            if value.get("flavor").and_then(Value::as_str) == Some("python") {
                usage.record("runtime:python@1", &rel);
            }
        }
        "dsa" => check_dsa_data(&value, &rel, diags),
        "scene" => check_scene_data(&value, &rel, diags),
        _ if panels::check(viz, &value, &rel, diags) => {
            let in_file = LessonContext { file: &rel, ..*ctx };
            for (at, src) in panels::images(&value) {
                check_image(&src, &at, &in_file, diags);
            }
        }
        _ => {}
    }
}

/// Cross-reference checks for an animated concept scene (ADR-0029): unique IDs, and every
/// link, flow, focus and component change names something the scene declares.
fn check_scene_data(value: &Value, file: &str, diags: &mut ContentDiagnostics) {
    let mut unknown = |pointer: String, message: String| {
        diags.error_at(codes::UNKNOWN_REFERENCE, file, pointer, message);
    };
    let ids = |key: &str| -> Vec<&str> {
        value[key]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|v| v["id"].as_str())
            .collect()
    };
    let nodes = ids("nodes");
    let links = ids("links");
    let scenarios = ids("scenarios");
    for (key, list) in [
        ("nodes", &nodes),
        ("links", &links),
        ("scenarios", &scenarios),
    ] {
        let mut seen = BTreeSet::new();
        for (i, id) in list.iter().enumerate() {
            if !seen.insert(*id) {
                unknown(
                    format!("/{key}/{i}/id"),
                    format!("`{id}` is used more than once"),
                );
            }
        }
    }
    let node_set: BTreeSet<&str> = nodes.iter().copied().collect();
    let link_set: BTreeSet<&str> = links.iter().copied().collect();
    for (i, link) in value["links"].as_array().into_iter().flatten().enumerate() {
        for end in ["from", "to"] {
            let id = link[end].as_str().unwrap_or_default();
            if !node_set.contains(id) {
                unknown(
                    format!("/links/{i}/{end}"),
                    format!("component `{id}` is not declared in `nodes`"),
                );
            }
        }
        if link["from"] == link["to"] {
            unknown(
                format!("/links/{i}"),
                "a connection must join two different components".to_owned(),
            );
        }
    }
    for (s, scenario) in value["scenarios"]
        .as_array()
        .into_iter()
        .flatten()
        .enumerate()
    {
        for (i, step) in scenario["steps"]
            .as_array()
            .into_iter()
            .flatten()
            .enumerate()
        {
            let at = format!("/scenarios/{s}/steps/{i}");
            for (f, flow) in step["flows"].as_array().into_iter().flatten().enumerate() {
                let id = flow["link"].as_str().unwrap_or_default();
                if !link_set.contains(id) {
                    unknown(
                        format!("{at}/flows/{f}/link"),
                        format!("connection `{id}` is not declared in `links`"),
                    );
                }
            }
            for (f, id) in step["focus"].as_array().into_iter().flatten().enumerate() {
                let id = id.as_str().unwrap_or_default();
                if !node_set.contains(id) {
                    unknown(
                        format!("{at}/focus/{f}"),
                        format!("component `{id}` is not declared in `nodes`"),
                    );
                }
            }
            for id in step["nodes"]
                .as_object()
                .into_iter()
                .flatten()
                .map(|(k, _)| k)
            {
                if !node_set.contains(id.as_str()) {
                    unknown(
                        format!("{at}/nodes/{id}"),
                        format!("component `{id}` is not declared in `nodes`"),
                    );
                }
            }
        }
    }
}

/// Cross-reference checks the schema cannot express for authored data-structure steps.
fn check_dsa_data(value: &Value, file: &str, diags: &mut ContentDiagnostics) {
    let structures: BTreeMap<&str, &str> = value["structures"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|s| Some((s["id"].as_str()?, s["kind"].as_str()?)))
        .collect();
    for (i, step) in value["steps"].as_array().into_iter().flatten().enumerate() {
        for (sid, state) in step["state"].as_object().into_iter().flatten() {
            let kind = state["kind"].as_str().unwrap_or_default();
            match structures.get(sid.as_str()) {
                None => diags.error_at(
                    codes::UNKNOWN_REFERENCE,
                    file,
                    format!("/steps/{i}/state/{sid}"),
                    format!("structure `{sid}` is not declared in `structures`"),
                ),
                Some(declared) if *declared != kind => diags.error_at(
                    codes::INCONSISTENT_ACTIVITY,
                    file,
                    format!("/steps/{i}/state/{sid}"),
                    format!(
                        "structure `{sid}` is declared as `{declared}` but this state is `{kind}`"
                    ),
                ),
                Some(_) => {}
            }
        }
    }
}

fn check_inline(
    line: &str,
    line_no: usize,
    ctx: &LessonContext<'_>,
    diags: &mut ContentDiagnostics,
) {
    let without_code = inline_code_re().replace_all(line, "");
    let location = format!("line {line_no}");
    for caps in autolink_re().captures_iter(&without_code) {
        let scheme = caps[1].to_ascii_lowercase();
        if scheme != "https" && scheme != "mailto" {
            diags.error_at(
                codes::DISALLOWED_URL,
                ctx.file,
                location.clone(),
                format!("`{scheme}:` links are not allowed; use https"),
            );
        }
    }
    let without_autolinks = autolink_re().replace_all(&without_code, "");
    for caps in link_re().captures_iter(&without_autolinks) {
        let is_image = &caps[1] == "!";
        let alt = caps[2].trim();
        let target = &caps[3];
        if is_image {
            if alt.is_empty() {
                diags.error_at(
                    codes::INVALID_ASSET,
                    ctx.file,
                    location.clone(),
                    "images need alt text",
                );
            }
            if target.contains("://") {
                diags.error_at(
                    codes::DISALLOWED_URL,
                    ctx.file,
                    location.clone(),
                    "images must be local course files; external images are never fetched",
                );
            } else {
                check_image(target, &location, ctx, diags);
            }
            continue;
        }
        check_link_target(target, &location, ctx, diags);
    }
    let trimmed = without_autolinks.trim_start();
    if trimmed.starts_with('<')
        && trimmed[1..].starts_with(|c: char| c.is_ascii_alphabetic() || c == '!' || c == '/')
    {
        diags.warning_at(
            codes::RAW_HTML,
            ctx.file,
            location,
            "raw HTML is not rendered; it will appear as plain text",
        );
    }
}

fn check_link_target(
    target: &str,
    location: &str,
    ctx: &LessonContext<'_>,
    diags: &mut ContentDiagnostics,
) {
    if target.is_empty() || target.starts_with('#') {
        return;
    }
    let lowered = target.to_ascii_lowercase();
    if lowered.starts_with("https://") {
        if !is_https_url(target) {
            diags.error_at(
                codes::DISALLOWED_URL,
                ctx.file,
                location.to_owned(),
                "malformed https link",
            );
        }
        return;
    }
    if lowered.starts_with("mailto:") {
        return;
    }
    if lowered.contains(':') {
        diags.error_at(
            codes::DISALLOWED_URL,
            ctx.file,
            location.to_owned(),
            format!(
                "link `{}` uses a scheme that is not allowed; use https",
                truncate(target, 60)
            ),
        );
        return;
    }
    let path = target.split('#').next().unwrap_or_default();
    if let Err(e) = path_safe::check_relative(path) {
        diags.error_at(
            codes::INVALID_PATH,
            ctx.file,
            location.to_owned(),
            format!("link `{path}`: {e}"),
        );
    } else if ctx.tree.size_of(path).is_none() {
        diags.error_at(
            codes::FILE_MISSING,
            ctx.file,
            location.to_owned(),
            format!("link target `{path}` does not exist (paths are relative to the course root)"),
        );
    }
}

fn is_https_url(url: &str) -> bool {
    static R: OnceLock<Regex> = OnceLock::new();
    re(
        &R,
        r"^https://[A-Za-z0-9.-]+\.[A-Za-z]{2,}(?::[0-9]{1,5})?(?:[/?#][^\s<>]*)?$",
    )
    .is_match(url)
}

fn id_is_valid(id: &str) -> bool {
    static R: OnceLock<Regex> = OnceLock::new();
    re(&R, r"^[a-z0-9][a-z0-9-]{0,63}$").is_match(id)
}

// ---------------------------------------------------------------------------------------------
// Asset checks. Paths are relative to the course root (AGENTS.md content and renderer rules).
// ---------------------------------------------------------------------------------------------

fn extension(rel: &str) -> String {
    rel.rsplit_once('.')
        .map(|(_, e)| e.to_ascii_lowercase())
        .unwrap_or_default()
}

/// Validates the path, existence, extension, and size. Returns the resolved size if all pass.
fn check_asset_basics(
    rel: &str,
    allowed_ext: &[&str],
    max_bytes: u64,
    location: &str,
    ctx: &LessonContext<'_>,
    diags: &mut ContentDiagnostics,
) -> Option<std::path::PathBuf> {
    if let Err(e) = path_safe::check_relative(rel) {
        diags.error_at(
            codes::INVALID_PATH,
            ctx.file,
            location.to_owned(),
            format!("`{rel}`: {e}"),
        );
        return None;
    }
    if !allowed_ext.contains(&extension(rel).as_str()) {
        diags.error_at(
            codes::INVALID_ASSET,
            ctx.file,
            location.to_owned(),
            format!("`{rel}` must be one of: {}", allowed_ext.join(", ")),
        );
        return None;
    }
    let Some(size) = ctx.tree.size_of(rel) else {
        diags.error_at(
            codes::FILE_MISSING,
            ctx.file,
            location.to_owned(),
            format!("`{rel}` does not exist (paths are relative to the course root)"),
        );
        return None;
    };
    if size > max_bytes {
        diags.error_at(
            codes::FILE_TOO_LARGE,
            ctx.file,
            location.to_owned(),
            format!(
                "`{rel}` is {} KiB; the limit is {} KiB",
                size / 1024,
                max_bytes / 1024
            ),
        );
        return None;
    }
    match path_safe::resolve(ctx.root, rel) {
        Ok(path) => Some(path),
        Err(e) => {
            diags.error_at(
                codes::INVALID_PATH,
                ctx.file,
                location.to_owned(),
                format!("`{rel}`: {e}"),
            );
            None
        }
    }
}

fn read_prefix(path: &Path, len: usize) -> Option<Vec<u8>> {
    let mut buf = Vec::with_capacity(len);
    fs::File::open(path)
        .ok()?
        .take(len as u64)
        .read_to_end(&mut buf)
        .ok()?;
    Some(buf)
}

fn check_image(rel: &str, location: &str, ctx: &LessonContext<'_>, diags: &mut ContentDiagnostics) {
    let Some(path) = check_asset_basics(
        rel,
        IMAGE_EXTENSIONS,
        limits::MAX_IMAGE_BYTES,
        location,
        ctx,
        diags,
    ) else {
        return;
    };
    let Ok(bytes) = fs::read(&path) else {
        diags.error_at(
            codes::FILE_UNREADABLE,
            ctx.file,
            location.to_owned(),
            format!("`{rel}` could not be read"),
        );
        return;
    };
    if extension(rel) == "svg" {
        // SVG is rasterized before display (plan Phase 4); here only check it is SVG text.
        let head = String::from_utf8_lossy(&bytes[..bytes.len().min(1024)]).to_ascii_lowercase();
        if !head.contains("<svg") && !head.contains("<?xml") {
            diags.error_at(
                codes::INVALID_ASSET,
                ctx.file,
                location.to_owned(),
                format!("`{rel}` is not an SVG file"),
            );
        }
        return;
    }
    let expected = match extension(rel).as_str() {
        "png" => imagesize::ImageType::Png,
        "jpg" | "jpeg" => imagesize::ImageType::Jpeg,
        "gif" => imagesize::ImageType::Gif,
        _ => imagesize::ImageType::Webp,
    };
    match imagesize::image_type(&bytes) {
        Ok(actual) if actual == expected => {}
        _ => {
            diags.error_at(
                codes::INVALID_ASSET,
                ctx.file,
                location.to_owned(),
                format!("`{rel}` content does not match its file extension"),
            );
            return;
        }
    }
    match imagesize::blob_size(&bytes) {
        Ok(size)
            if size.width <= limits::MAX_IMAGE_DIMENSION
                && size.height <= limits::MAX_IMAGE_DIMENSION => {}
        Ok(size) => diags.error_at(
            codes::INVALID_ASSET,
            ctx.file,
            location.to_owned(),
            format!(
                "`{rel}` is {}×{} pixels; the limit is {max}×{max}",
                size.width,
                size.height,
                max = limits::MAX_IMAGE_DIMENSION
            ),
        ),
        Err(_) => diags.error_at(
            codes::INVALID_ASSET,
            ctx.file,
            location.to_owned(),
            format!("`{rel}` image dimensions could not be read"),
        ),
    }
}

fn check_text_asset(
    rel: &str,
    exts: &[&str],
    location: &str,
    ctx: &LessonContext<'_>,
    diags: &mut ContentDiagnostics,
) {
    let Some(path) = check_asset_basics(
        rel,
        exts,
        limits::MAX_TEXT_ASSET_BYTES,
        location,
        ctx,
        diags,
    ) else {
        return;
    };
    match fs::read(&path) {
        Ok(bytes) if std::str::from_utf8(&bytes).is_ok() => {}
        _ => diags.error_at(
            codes::INVALID_UTF8,
            ctx.file,
            location.to_owned(),
            format!("`{rel}` must be UTF-8 text"),
        ),
    }
}

fn check_captions(
    rel: &str,
    location: &str,
    ctx: &LessonContext<'_>,
    diags: &mut ContentDiagnostics,
) {
    let Some(path) = check_asset_basics(
        rel,
        &["vtt"],
        limits::MAX_TEXT_ASSET_BYTES,
        location,
        ctx,
        diags,
    ) else {
        return;
    };
    let head = read_prefix(&path, 16).unwrap_or_default();
    let head = head
        .strip_prefix(b"\xEF\xBB\xBF".as_slice())
        .unwrap_or(&head);
    if !head.starts_with(b"WEBVTT") {
        diags.error_at(
            codes::INVALID_ASSET,
            ctx.file,
            location.to_owned(),
            format!("`{rel}` is not a WebVTT captions file (must start with WEBVTT)"),
        );
    }
}

fn check_video(rel: &str, location: &str, ctx: &LessonContext<'_>, diags: &mut ContentDiagnostics) {
    let Some(path) = check_asset_basics(
        rel,
        &["mp4", "webm"],
        limits::MAX_VIDEO_BYTES,
        location,
        ctx,
        diags,
    ) else {
        return;
    };
    let head = read_prefix(&path, 12).unwrap_or_default();
    let ok = match extension(rel).as_str() {
        "mp4" => head.len() >= 8 && &head[4..8] == b"ftyp",
        _ => head.starts_with(&[0x1A, 0x45, 0xDF, 0xA3]),
    };
    if !ok {
        diags.error_at(
            codes::INVALID_ASSET,
            ctx.file,
            location.to_owned(),
            format!("`{rel}` content does not match its file extension"),
        );
    }
}

fn check_animation(
    rel: &str,
    location: &str,
    ctx: &LessonContext<'_>,
    diags: &mut ContentDiagnostics,
) {
    let Some(path) = check_asset_basics(
        rel,
        &["lottie", "json"],
        limits::MAX_ANIMATION_BYTES,
        location,
        ctx,
        diags,
    ) else {
        return;
    };
    let ok = if extension(rel) == "lottie" {
        read_prefix(&path, 4).is_some_and(|h| h == b"PK\x03\x04")
    } else {
        fs::read(&path)
            .ok()
            .and_then(|b| serde_json::from_slice::<Value>(&b).ok())
            .is_some_and(|v| v.get("layers").is_some_and(Value::is_array) && v.get("v").is_some())
    };
    if !ok {
        diags.error_at(
            codes::INVALID_ASSET,
            ctx.file,
            location.to_owned(),
            format!("`{rel}` is not a Lottie animation"),
        );
    }
}

fn read_json_asset(
    rel: &str,
    max_bytes: u64,
    location: &str,
    ctx: &LessonContext<'_>,
    diags: &mut ContentDiagnostics,
) -> Option<Value> {
    let path = check_asset_basics(rel, &["json"], max_bytes, location, ctx, diags)?;
    let Ok(bytes) = fs::read(&path) else {
        diags.error_at(
            codes::FILE_UNREADABLE,
            ctx.file,
            location.to_owned(),
            format!("`{rel}` could not be read"),
        );
        return None;
    };
    match serde_json::from_slice::<Value>(&bytes) {
        Ok(value) => Some(value),
        Err(e) => {
            diags.error_at(
                codes::INVALID_JSON,
                rel,
                format!("line {}, column {}", e.line(), e.column()),
                "invalid JSON",
            );
            None
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn attributes_parse_strictly() {
        let attrs = parse_attributes(r#"type="tip" title="Remember this""#).unwrap();
        assert_eq!(attrs["type"], "tip");
        assert_eq!(attrs["title"], "Remember this");
        assert!(parse_attributes(r#"#id type="tip""#).is_err());
        assert!(parse_attributes("type=tip").is_err());
        assert!(parse_attributes(r#"a="1" a="2""#).is_err());
        assert!(parse_attributes("").unwrap().is_empty());
    }

    #[test]
    fn mermaid_node_estimate() {
        let body = "graph TD\n  A[Start] --> B{Is it?}\n  B -->|Yes| C[OK]\n  B -- No --> D\n  C & D --> E\n";
        assert_eq!(estimate_mermaid_nodes(body), 5);
    }

    #[test]
    fn https_urls() {
        assert!(is_https_url("https://example.org/path?q=1#x"));
        assert!(!is_https_url("http://example.org"));
        assert!(!is_https_url("https://"));
        assert!(!is_https_url("https://exa mple.org"));
    }
}
