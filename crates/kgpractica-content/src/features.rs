//! Feature identifiers and the capability check (ADR-0002, amended by ADR-0015).

use std::collections::{BTreeMap, BTreeSet};
use std::sync::OnceLock;

use regex::Regex;

use super::diagnostics::{ContentDiagnostics, codes};

/// Every feature this app version implements: the authoritative capability list.
/// The frontend registries must match it (checked by a test in Phase 4/5).
pub const SUPPORTED_FEATURES: &[&str] = &[
    "activity:multiple-choice@1",
    "activity:multi-select@1",
    "activity:fill-blanks@1",
    "activity:matching@1",
    "activity:ordering@1",
    "activity:short-answer@1",
    "activity:code-editor@1",
    "activity:predict-output@1",
    "activity:debugging@1",
    "activity:practical-task@1",
    "activity:project-step@1",
    "activity:sql-query@1",
    "activity:regex@1",
    "activity:tdd@1",
    "viz:mermaid@1",
    "viz:python-trace@1",
    "viz:sql-steps@1",
    "viz:dsa@1",
    "viz:regex@1",
    "viz:scene@1",
    // Try it panels (ADR-0040)
    "viz:explore@1",
    "viz:lab@1",
    "viz:compare@1",
    "viz:sort@1",
    "viz:points@1",
    "viz:walkthrough@1",
    "viz:check@1",
    // Living pictures (ADR-0055)
    "viz:picture@1",
    "runtime:python@1",
    "runtime:sql@1",
    "runtime:c@1",
    "runtime:python-packages@1",
    "media:video@1",
    "media:video-embed@1",
    "media:animation@1",
];

#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct FeatureId {
    pub namespace: String,
    pub name: String,
    pub major: u32,
}

impl FeatureId {
    pub fn parse(text: &str) -> Option<Self> {
        static RE: OnceLock<Regex> = OnceLock::new();
        let re = RE.get_or_init(|| {
            Regex::new(r"^(activity|viz|runtime|media):([a-z][a-z0-9-]*)@([1-9][0-9]{0,5})$")
                .expect("valid regex")
        });
        let caps = re.captures(text)?;
        Some(Self {
            namespace: caps[1].to_owned(),
            name: caps[2].to_owned(),
            major: caps[3].parse().ok()?,
        })
    }

    pub fn new(namespace: &str, name: &str, major: u32) -> Self {
        Self {
            namespace: namespace.to_owned(),
            name: name.to_owned(),
            major,
        }
    }
}

impl std::fmt::Display for FeatureId {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}:{}@{}", self.namespace, self.name, self.major)
    }
}

pub fn is_supported(feature: &str) -> bool {
    SUPPORTED_FEATURES.contains(&feature)
}

/// Collects which features the content uses, and where, for one combined report.
#[derive(Debug, Default)]
pub struct FeatureUsage {
    used: BTreeMap<String, BTreeSet<String>>,
}

impl FeatureUsage {
    pub fn record(&mut self, feature: impl Into<String>, place: impl Into<String>) {
        self.used
            .entry(feature.into())
            .or_default()
            .insert(place.into());
    }

    pub fn used(&self) -> impl Iterator<Item = &String> {
        self.used.keys()
    }

    /// ADR-0002 §4: report every undeclared and every unsupported feature together;
    /// declared-but-unused features are warnings.
    pub fn check(&self, declared: &[String], diags: &mut ContentDiagnostics) {
        let declared_set: BTreeSet<&str> = declared.iter().map(String::as_str).collect();
        for (feature, places) in &self.used {
            if !declared_set.contains(feature.as_str()) {
                let mut where_used: Vec<&str> = places.iter().map(String::as_str).take(5).collect();
                if places.len() > 5 {
                    where_used.push("…");
                }
                diags.error(
                    codes::FEATURE_UNDECLARED,
                    Some("manifest.json"),
                    format!(
                        "`{feature}` is used but not listed in required_features (used in {})",
                        where_used.join(", ")
                    ),
                );
            }
        }
        for feature in declared {
            if !is_supported(feature) {
                diags.error(
                    codes::FEATURE_UNSUPPORTED,
                    Some("manifest.json"),
                    format!("`{feature}` is not supported by this version of KGPractica; an app update may be needed"),
                );
            } else if !self.used.contains_key(feature) {
                diags.warning(
                    codes::FEATURE_UNUSED,
                    Some("manifest.json"),
                    format!("`{feature}` is declared but never used"),
                );
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_and_formats() {
        let f = FeatureId::parse("viz:python-trace@1").unwrap();
        assert_eq!(
            (f.namespace.as_str(), f.name.as_str(), f.major),
            ("viz", "python-trace", 1)
        );
        assert_eq!(f.to_string(), "viz:python-trace@1");
        for bad in [
            "viz:x",
            "plugin:x@1",
            "activity:X@1",
            "activity:x@0",
            "activity:-x@1",
        ] {
            assert!(FeatureId::parse(bad).is_none(), "{bad}");
        }
    }

    #[test]
    fn supported_list_is_well_formed() {
        for f in SUPPORTED_FEATURES {
            assert!(FeatureId::parse(f).is_some(), "{f}");
        }
    }

    #[test]
    fn reports_all_problems_together() {
        let mut usage = FeatureUsage::default();
        usage.record("activity:multiple-choice@1", "modules/m1/activities.json");
        usage.record("runtime:python@1", "modules/m1/lesson.md");
        let declared = vec![
            "activity:multiple-choice@1".to_owned(),
            "activity:hologram@1".to_owned(),
            "media:video@1".to_owned(),
        ];
        let mut diags = ContentDiagnostics::default();
        usage.check(&declared, &mut diags);
        let mut codes = diags.codes();
        codes.sort_unstable();
        assert_eq!(
            codes,
            vec![
                "feature_undeclared",
                "feature_unsupported",
                "feature_unused"
            ]
        );
    }
}
