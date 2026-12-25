//! Bundled JSON Schemas (Draft 2020-12). The app's copies decide runtime acceptance
//! (CONTENT_SPECIFICATION §2). Schemas are compiled once, fully offline: no `$ref` is ever
//! fetched from the network or filesystem.

use std::collections::HashMap;
use std::sync::OnceLock;

use jsonschema::{Resource, Validator};
use serde_json::Value;

use super::diagnostics::{ContentDiagnostics, codes};
use super::limits::MAX_SCHEMA_ERRORS_PER_FILE;

const BASE_URI: &str = "https://schemas.kgpractica.invalid/v1/";

macro_rules! bundled {
    ($($name:literal),* $(,)?) => {
        &[$(($name, include_str!(concat!("../../../schemas/", $name)))),*]
    };
}

/// Every schema shipped with the app, by name relative to `schemas/`.
pub const BUNDLED: &[(&str, &str)] = bundled![
    "common.schema.json",
    "manifest.schema.json",
    "course.schema.json",
    "module.schema.json",
    "assessment.schema.json",
    "activities.schema.json",
    "test-case.schema.json",
    // Produced by the app's tracer, not course content; bundled so it is compiled and checked.
    "execution-trace.schema.json",
    // Written by the app into the learner's fork (ADR-0003, ADR-0009).
    "snapshot.schema.json",
    "attempt-event.schema.json",
    "sealed-record.schema.json",
    // The learner's details in the fork (ADR-0021).
    "student.schema.json",
    // The outcome and skills in the fork (ADR-0020).
    "outcome.schema.json",
    "activities/multiple-choice.v1.schema.json",
    "activities/multi-select.v1.schema.json",
    "activities/fill-blanks.v1.schema.json",
    "activities/matching.v1.schema.json",
    "activities/ordering.v1.schema.json",
    "activities/short-answer.v1.schema.json",
    "activities/code-editor.v1.schema.json",
    "activities/predict-output.v1.schema.json",
    "activities/debugging.v1.schema.json",
    "activities/practical-task.v1.schema.json",
    "activities/project-step.v1.schema.json",
    "activities/sql-query.v1.schema.json",
    "activities/regex.v1.schema.json",
    "activities/tdd.v1.schema.json",
    "viz/python-trace.v1.schema.json",
    "viz/sql-steps.v1.schema.json",
    "viz/regex.v1.schema.json",
    "viz/dsa.v1.schema.json",
    "viz/scene.v1.schema.json",
    "viz/explore.v1.schema.json",
    "viz/lab.v1.schema.json",
    "viz/compare.v1.schema.json",
    "viz/sort.v1.schema.json",
    "viz/points.v1.schema.json",
    "viz/walkthrough.v1.schema.json",
    "viz/check.v1.schema.json",
    "viz/picture.v1.schema.json",
];

/// Schemas that are only referenced by others, never used to validate a whole document.
const FRAGMENTS: &[&str] = &["common.schema.json", "test-case.schema.json"];

pub struct SchemaSet {
    validators: HashMap<&'static str, Validator>,
}

/// The compiled schema set. Panics only if a bundled schema is broken, which the test
/// `all_bundled_schemas_compile` catches at build time.
pub fn schemas() -> &'static SchemaSet {
    static SET: OnceLock<SchemaSet> = OnceLock::new();
    SET.get_or_init(|| SchemaSet::compile().expect("bundled JSON Schemas must compile"))
}

impl SchemaSet {
    fn compile() -> Result<Self, String> {
        let mut parsed: Vec<(&'static str, Value)> = Vec::with_capacity(BUNDLED.len());
        for (name, text) in BUNDLED {
            let value: Value =
                serde_json::from_str(text).map_err(|e| format!("{name}: invalid JSON: {e}"))?;
            let id = value.get("$id").and_then(Value::as_str).unwrap_or_default();
            if id != format!("{BASE_URI}{name}") {
                return Err(format!(
                    "{name}: $id must be {BASE_URI}{name}, found {id:?}"
                ));
            }
            parsed.push((name, value));
        }
        let registry = jsonschema::Registry::new()
            .extend(parsed.iter().map(|(name, value)| {
                (
                    format!("{BASE_URI}{name}"),
                    Resource::from_contents(value.clone()),
                )
            }))
            .and_then(|builder| builder.prepare())
            .map_err(|e| format!("schema registry: {e}"))?;

        let mut validators = HashMap::new();
        for (name, value) in &parsed {
            if FRAGMENTS.contains(name) {
                continue;
            }
            let validator = jsonschema::options()
                .offline()
                .with_registry(&registry)
                .build(value)
                .map_err(|e| format!("{name}: {e}"))?;
            validators.insert(*name, validator);
        }
        Ok(Self { validators })
    }

    pub fn contains(&self, name: &str) -> bool {
        self.validators.contains_key(name)
    }

    /// Validates `instance` against schema `name`, adding one diagnostic per violation.
    /// Returns `true` when the instance is valid.
    pub fn validate(
        &self,
        name: &str,
        instance: &Value,
        file: &str,
        diags: &mut ContentDiagnostics,
    ) -> bool {
        self.validate_at(name, instance, file, "", diags)
    }

    /// Like [`Self::validate`], prefixing reported JSON pointers (for array items checked one by one).
    pub fn validate_at(
        &self,
        name: &str,
        instance: &Value,
        file: &str,
        pointer_prefix: &str,
        diags: &mut ContentDiagnostics,
    ) -> bool {
        let Some(validator) = self.validators.get(name) else {
            diags.error(
                codes::SCHEMA,
                Some(file),
                format!("no bundled schema named {name}"),
            );
            return false;
        };
        let mut count = 0usize;
        for error in validator.iter_errors(instance) {
            count += 1;
            if count <= MAX_SCHEMA_ERRORS_PER_FILE {
                let pointer = format!("{pointer_prefix}{}", error.instance_path());
                let location = if pointer.is_empty() {
                    "/".to_owned()
                } else {
                    pointer
                };
                diags.error_at(
                    codes::SCHEMA,
                    file,
                    location,
                    truncate(&error.to_string(), 300),
                );
            }
        }
        if count > MAX_SCHEMA_ERRORS_PER_FILE {
            diags.error(
                codes::SCHEMA,
                Some(file),
                format!(
                    "{} more schema violations not shown",
                    count - MAX_SCHEMA_ERRORS_PER_FILE
                ),
            );
        }
        count == 0
    }
}

/// Shortens untrusted text quoted in messages (instance values can be huge).
pub fn truncate(text: &str, max_chars: usize) -> String {
    if text.chars().count() <= max_chars {
        return text.to_owned();
    }
    let mut out: String = text.chars().take(max_chars).collect();
    out.push('…');
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn all_bundled_schemas_compile() {
        let set = SchemaSet::compile().unwrap();
        assert!(set.contains("manifest.schema.json"));
        assert!(set.contains("activities/tdd.v1.schema.json"));
        assert!(!set.contains("common.schema.json"));
    }

    #[test]
    fn every_schema_file_on_disk_is_bundled() {
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../schemas");
        let mut on_disk = Vec::new();
        for sub in ["", "activities", "viz"] {
            for entry in std::fs::read_dir(dir.join(sub)).unwrap() {
                let path = entry.unwrap().path();
                if path.extension().is_some_and(|e| e == "json") {
                    let name = path.file_name().unwrap().to_string_lossy().into_owned();
                    on_disk.push(if sub.is_empty() {
                        name
                    } else {
                        format!("{sub}/{name}")
                    });
                }
            }
        }
        for name in on_disk {
            assert!(
                BUNDLED.iter().any(|(n, _)| *n == name),
                "{name} is not in BUNDLED"
            );
        }
    }

    #[test]
    fn cross_file_refs_are_enforced() {
        let mut diags = ContentDiagnostics::default();
        let bad = json!({"schema_version": "1.0", "content_id": "Bad ID", "content_version": "1.0.0",
            "minimum_app_version": "0.1.0", "required_features": ["activity:quiz"], "course_file": "course.json"});
        assert!(!schemas().validate("manifest.schema.json", &bad, "manifest.json", &mut diags));
        let locations: Vec<_> = diags
            .diagnostics
            .iter()
            .filter_map(|d| d.location.clone())
            .collect();
        assert!(
            locations.contains(&"/content_id".to_owned()),
            "{locations:?}"
        );
        assert!(
            locations.contains(&"/required_features/0".to_owned()),
            "{locations:?}"
        );
    }

    #[test]
    fn float_compare_requires_tolerance() {
        let mut diags = ContentDiagnostics::default();
        let activity = json!({"id": "a1", "type": "code-editor", "version": 1, "prompt": "p",
            "language": "python", "starter_code": "",
            "tests": [{"id": "t1", "name": "t", "expected": {"stdout": "1.0"}, "compare": "float"}]});
        assert!(!schemas().validate(
            "activities/code-editor.v1.schema.json",
            &activity,
            "a.json",
            &mut diags
        ));
    }

    #[test]
    fn truncate_marks_cut_text() {
        assert_eq!(truncate("abc", 5), "abc");
        assert_eq!(truncate("abcdef", 3), "abc…");
    }
}
