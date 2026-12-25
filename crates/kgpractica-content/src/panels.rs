//! Checks for the "Try it" panels (ADR-0040) that their schemas cannot express: unique ids,
//! references, formulas, and numbers inside their ranges.

use std::collections::{BTreeMap, BTreeSet};

use serde_json::Value;

use crate::diagnostics::{ContentDiagnostics, codes};
use crate::formula;

pub(crate) fn list<'a>(value: &'a Value, key: &str) -> impl Iterator<Item = (usize, &'a Value)> {
    value[key].as_array().into_iter().flatten().enumerate()
}

pub(crate) fn text<'a>(value: &'a Value, key: &str) -> &'a str {
    value[key].as_str().unwrap_or_default()
}

pub(crate) struct Checker<'a> {
    pub file: &'a str,
    pub diags: &'a mut ContentDiagnostics,
}

impl Checker<'_> {
    pub fn unknown(&mut self, at: String, message: impl Into<String>) {
        self.diags
            .error_at(codes::UNKNOWN_REFERENCE, self.file, at, message.into());
    }

    pub fn wrong(&mut self, at: String, message: impl Into<String>) {
        self.diags
            .error_at(codes::INCONSISTENT_ACTIVITY, self.file, at, message.into());
    }

    /// The ids of a list; a repeated one is an error.
    fn ids<'v>(&mut self, value: &'v Value, key: &str) -> BTreeSet<&'v str> {
        let mut seen = BTreeSet::new();
        for (i, entry) in list(value, key) {
            let id = text(entry, "id");
            if !seen.insert(id) {
                self.unknown(
                    format!("/{key}/{i}/id"),
                    format!("`{id}` is used more than once"),
                );
            }
        }
        seen
    }

    fn lines(&mut self, value: &Value, key: &str, code: &str, at: &str) {
        let count = code.lines().count() as u64;
        for (i, line) in list(value, key) {
            if line.as_u64().is_none_or(|n| n > count) {
                self.wrong(
                    format!("{at}/{key}/{i}"),
                    format!("the code has only {count} lines"),
                );
            }
        }
    }

    pub fn within(&mut self, value: &Value, key: &str, axis: &Value, at: &str) {
        let n = |v: &Value| v.as_f64().unwrap_or_default();
        if n(&value[key]) < n(&axis["min"]) || n(&value[key]) > n(&axis["max"]) {
            self.wrong(
                format!("{at}/{key}"),
                format!("`{key}` is outside its range"),
            );
        }
    }

    pub fn range(&mut self, value: &Value, at: String) {
        if value["min"].as_f64() >= value["max"].as_f64() {
            self.wrong(at, "`min` must be less than `max`");
        }
    }

    fn known_group(&mut self, item: &Value, groups: &BTreeSet<&str>, at: String) {
        let group = text(item, "group");
        if !groups.contains(group) {
            self.unknown(at, format!("group `{group}` is not declared in `groups`"));
        }
    }

    /// The formula's value at the starting values, if it is valid.
    fn formula(&mut self, source: &str, values: &BTreeMap<String, f64>, at: String) -> Option<f64> {
        let expr = match formula::parse(source, &|n| values.contains_key(n)) {
            Ok(expr) => expr,
            Err(message) => {
                self.wrong(at, message);
                return None;
            }
        };
        let result = formula::evaluate(&expr, values);
        if result.is_none() {
            self.wrong(at, "this formula has no value at the starting values");
        }
        result
    }
}

/// Runs the checks of one panel type. Returns `false` when `viz` is not a panel.
pub fn check(viz: &str, value: &Value, file: &str, diags: &mut ContentDiagnostics) -> bool {
    let mut c = Checker { file, diags };
    match viz {
        "explore" => explore(value, &mut c),
        "lab" => lab(value, &mut c),
        "picture" => crate::picture::check(value, &mut c),
        "compare" => compare(value, &mut c),
        "sort" => {
            let groups = c.ids(value, "groups");
            c.ids(value, "items");
            for (i, item) in list(value, "items") {
                c.known_group(item, &groups, format!("/items/{i}/group"));
            }
        }
        "points" => points(value, &mut c),
        "walkthrough" => {
            for (i, step) in list(value, "steps") {
                c.lines(step, "lines", text(value, "code"), &format!("/steps/{i}"));
            }
        }
        "check" => {
            c.ids(value, "options");
            let correct = list(value, "options")
                .filter(|(_, o)| o["correct"] == true)
                .count();
            if correct != 1 {
                c.wrong("/options".into(), "exactly one option must be correct");
            }
        }
        _ => return false,
    }
    true
}

/// Pictures a panel shows, each with the place that names it.
pub fn images(value: &Value) -> Vec<(String, String)> {
    let own = value.get("image").map(|v| ("/image/src".to_owned(), v));
    let versions = list(value, "versions")
        .filter_map(|(i, v)| Some((format!("/versions/{i}/image/src"), v.get("image")?)));
    own.into_iter()
        .chain(versions)
        .map(|(at, image)| (at, text(image, "src").to_owned()))
        .collect()
}

fn explore(value: &Value, c: &mut Checker<'_>) {
    c.ids(value, "parts");
    if value.get("image").is_none() {
        return;
    }
    if value["layout"] == "flow" {
        c.wrong("/layout".into(), "a picture cannot also be a flow");
    }
    for (i, part) in list(value, "parts") {
        if part.get("x").is_none() || part.get("y").is_none() {
            c.wrong(
                format!("/parts/{i}"),
                "a part of a picture needs both `x` and `y`",
            );
        }
    }
}

fn compare(value: &Value, c: &mut Checker<'_>) {
    c.ids(value, "versions");
    for (i, version) in list(value, "versions") {
        let at = format!("/versions/{i}");
        c.lines(version, "highlight", text(version, "code"), &at);
        if ["code", "output", "image"]
            .iter()
            .all(|k| version.get(k).is_none())
        {
            c.wrong(at, "a version needs code, output or a picture");
        }
    }
}

fn points(value: &Value, c: &mut Checker<'_>) {
    let groups = c.ids(value, "groups");
    c.ids(value, "points");
    for axis in ["x", "y"] {
        c.range(&value[axis], format!("/{axis}"));
    }
    let nearest = value["model"] == "nearest";
    if nearest && (groups.is_empty() || value.get("probe").is_none()) {
        c.wrong("/model".into(), "`nearest` needs `groups` and a `probe`");
    }
    for (i, point) in list(value, "points") {
        let at = format!("/points/{i}");
        for axis in ["x", "y"] {
            c.within(point, axis, &value[axis], &at);
        }
        if nearest || point.get("group").is_some() {
            c.known_group(point, &groups, format!("{at}/group"));
        }
    }
    if let Some(probe) = value.get("probe") {
        for axis in ["x", "y"] {
            c.within(probe, axis, &value[axis], "/probe");
        }
    }
}

fn lab(value: &Value, c: &mut Checker<'_>) {
    const REPEATED: &str = "this name is used more than once";
    let mut values: BTreeMap<String, f64> = BTreeMap::new();
    for (i, input) in list(value, "inputs") {
        let at = format!("/inputs/{i}");
        c.range(input, at.clone());
        c.within(input, "value", input, &at);
        let start = input["value"].as_f64().unwrap_or_default();
        if values.insert(text(input, "id").to_owned(), start).is_some() {
            c.unknown(format!("{at}/id"), REPEATED);
        }
    }
    if let Some(chart) = value.get("chart")
        && !values.contains_key(text(chart, "over"))
    {
        c.unknown("/chart/over".into(), "the chart needs one of the inputs");
    }
    for (i, output) in list(value, "outputs") {
        let at = format!("/outputs/{i}");
        let result = c.formula(text(output, "formula"), &values, format!("{at}/formula"));
        // A failed result stays known, so one mistake is not reported by everything that uses it.
        let id = text(output, "id").to_owned();
        if values.insert(id, result.unwrap_or(1.0)).is_some() {
            c.unknown(format!("{at}/id"), REPEATED);
        }
    }
    for (i, message) in list(value, "messages") {
        c.formula(
            text(message, "when"),
            &values,
            format!("/messages/{i}/when"),
        );
    }
    for (i, line) in list(&value["chart"], "lines") {
        c.formula(
            text(line, "formula"),
            &values,
            format!("/chart/lines/{i}/formula"),
        );
    }
}
