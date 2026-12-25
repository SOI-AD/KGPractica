//! The course template (ADR-0042) tells an AI which formats to write. These tests put every
//! example in its guides through the validator, so the instructions cannot drift from the app.

use std::collections::BTreeSet;
use std::fs;
use std::path::{Path, PathBuf};

use kgpractica_content::features::SUPPORTED_FEATURES;
use kgpractica_content::loader::load_course;
use kgpractica_content::quality;
use serde_json::{Value, json};

fn repo() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

fn template() -> PathBuf {
    repo().join("skills/create-kgpractica-course")
}

fn read(rel: &str) -> String {
    fs::read_to_string(template().join(rel))
        .unwrap_or_else(|e| panic!("{rel}: {e}"))
        .replace("\r\n", "\n")
}

/// Fenced blocks whose info string is `lang` followed by `tag`, as (rest of the info, body).
fn blocks(text: &str, lang: &str, tag: &str) -> Vec<(String, String)> {
    let mut out = Vec::new();
    let mut lines = text.lines();
    while let Some(line) = lines.next() {
        let info = line.trim_start_matches('`');
        let fence = &line[..line.len() - info.len()];
        if fence.len() < 3 {
            continue;
        }
        let body: Vec<&str> = lines.by_ref().take_while(|l| *l != fence).collect();
        if let Some(rest) = info
            .strip_prefix(lang)
            .and_then(|r| r.trim_start().strip_prefix(tag))
        {
            out.push((rest.to_owned(), body.join("\n") + "\n"));
        }
    }
    out
}

fn parse(name: &str, body: &str) -> Value {
    serde_json::from_str(body).unwrap_or_else(|e| panic!("{name}: {e}\n{body}"))
}

fn example(name: &str) -> Value {
    let text = read("guide/files.md") + &read("steps/2a-tasks.md");
    let files = blocks(&text, "json", "file=");
    let (_, body) = files.iter().find(|(n, _)| n == name).expect(name);
    parse(name, body)
}

fn write(path: &Path, text: &str) {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, text).unwrap();
}

#[test]
fn every_documented_format_is_accepted_by_the_app() {
    let tasks: Vec<Value> = blocks(&read("guide/tasks.md"), "json", "task")
        .iter()
        .map(|(_, body)| parse("task", body))
        .collect();
    let mut visuals = blocks(&read("guide/visuals.md"), "json", "viz=");
    visuals.extend(blocks(&read("guide/picture.md"), "json", "viz="));
    // The AI copies the example picture, so it must also work for a student.
    let (_, picture) = visuals.iter().find(|(k, _)| k == "picture").unwrap();
    assert_eq!(
        kgpractica_content::picture::review(&parse("picture", picture)),
        Vec::<String>::new()
    );

    // Every task type and every visual the app has is documented.
    let kinds = |ns: &str| -> BTreeSet<String> {
        SUPPORTED_FEATURES
            .iter()
            .filter_map(|f| f.strip_prefix(ns)?.strip_suffix("@1").map(str::to_owned))
            .collect()
    };
    let documented: BTreeSet<String> = tasks
        .iter()
        .map(|t| t["type"].as_str().unwrap().to_owned())
        .collect();
    assert_eq!(documented, kinds("activity:"));
    let in_lesson = ["mermaid", "python-trace", "sql-steps"].map(str::to_owned);
    let shown: BTreeSet<String> = visuals
        .iter()
        .map(|(kind, _)| kind.clone())
        .chain(in_lesson)
        .collect();
    assert_eq!(shown, kinds("viz:"));

    // Every example task is one a course should have.
    for t in &tasks {
        let hints = t["hints"].as_array().map_or(0, Vec::len);
        assert!((2..=3).contains(&hints), "{}: {hints} hints", t["id"]);
        assert!(t["explanation"].is_string(), "{}", t["id"]);
        assert!(t["title"].is_string(), "{}", t["id"]);
    }

    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let module = root.join("modules/m1-readings");
    let mut lesson = blocks(&read("guide/lesson.md"), "md", "lesson").remove(0).1;
    lesson += "\n## Query\n\n```sql trace dataset=\"meter\"\nSELECT name FROM devices;\n```\n";
    for (kind, body) in &visuals {
        write(&module.join(format!("visualizations/x-{kind}.json")), body);
        lesson += &format!(
            "\n## Visual {kind}\n\n:::interactive{{type=\"{kind}\" id=\"x-{kind}\"}}\n:::\n"
        );
        if kind == "sort" {
            write(&module.join("visualizations/text-or-number.json"), body);
        }
    }
    write(&module.join("lesson.md"), &lesson);
    write(
        &module.join("learn/01-text-or-number.md"),
        "## Text\n\nOne idea.\n",
    );
    let datasets = blocks(&read("guide/tasks.md"), "sql", "dataset=");
    for (name, body) in &datasets {
        write(&module.join(format!("datasets/{name}.sql")), body);
    }
    write(
        &module.join("activities.json"),
        &serde_json::to_string(&tasks).unwrap(),
    );
    let assessment = example("assessment");
    let checkpoint = assessment["questions"][0]["activity_id"].clone();
    write(&module.join("assessment.json"), &assessment.to_string());

    // The module example lists two levels; add the other example tasks after them.
    let mut descriptor = example("module");
    let levels = descriptor["levels"].as_array_mut().unwrap();
    let known: Vec<Value> = levels.iter().map(|l| l["activity"].clone()).collect();
    for t in &tasks {
        if !known.contains(&t["id"]) && t["id"] != checkpoint {
            levels.push(json!({ "activity": t["id"] }));
        }
    }
    write(&module.join("module.json"), &descriptor.to_string());
    write(&root.join("course.json"), &example("course").to_string());
    let mut manifest = example("manifest");
    let app = semver::Version::parse(manifest["minimum_app_version"].as_str().unwrap()).unwrap();
    manifest["required_features"] = SUPPORTED_FEATURES
        .iter()
        .filter(|f| {
            !f.starts_with("media:") && !matches!(**f, "runtime:c@1" | "runtime:python-packages@1")
        })
        .copied()
        .collect();
    write(&root.join("manifest.json"), &manifest.to_string());

    let outcome = load_course(root, &app);
    let problems: Vec<String> = outcome
        .diagnostics
        .diagnostics
        .iter()
        .map(ToString::to_string)
        .collect();
    assert!(problems.is_empty(), "{}", problems.join("\n"));
    assert_eq!(
        outcome.model.unwrap().modules[0].levels.len(),
        tasks.len() - 1
    );
}

#[test]
fn the_blueprint_example_matches_its_schema() {
    let schema = parse("schema", &read("references/blueprint.schema.json"));
    let validator = jsonschema::validator_for(&schema).unwrap();
    let mut plan = parse(
        "blueprint",
        &blocks(&read("steps/1-outline.md"), "json", "blueprint")[0].1,
    );
    let errors: Vec<String> = validator
        .iter_errors(&plan)
        .map(|e| format!("{} at {}", e, e.instance_path()))
        .collect();
    assert!(errors.is_empty(), "{}", errors.join("\n"));

    // A topic is either taught or left out for a stated reason, never silently dropped.
    plan["syllabus"] = json!([{ "topic": "Files" }]);
    assert!(!validator.is_valid(&plan));

    let tasks = schema["$defs"]["task"]["enum"].as_array().unwrap();
    for kind in tasks {
        let feature = format!("activity:{}@1", kind.as_str().unwrap());
        assert!(SUPPORTED_FEATURES.contains(&feature.as_str()), "{feature}");
    }
    assert_eq!(
        tasks.len(),
        SUPPORTED_FEATURES
            .iter()
            .filter(|f| f.starts_with("activity:"))
            .count()
    );
}

/// The template's schema copies are the app's schemas.
#[test]
fn schema_copies_are_current() {
    fn walk(dir: &Path, base: &Path, out: &mut Vec<PathBuf>) {
        for entry in fs::read_dir(dir).unwrap() {
            let path = entry.unwrap().path();
            if path.is_dir() {
                walk(&path, base, out);
            } else {
                out.push(path.strip_prefix(base).unwrap().to_owned());
            }
        }
    }
    let schemas = repo().join("schemas");
    let mut names = Vec::new();
    walk(&schemas, &schemas, &mut names);
    assert!(names.len() > 20);
    for name in names {
        let copy = template().join("references").join(&name);
        let text = |p: &Path| {
            fs::read_to_string(p)
                .unwrap_or_default()
                .replace("\r\n", "\n")
        };
        assert_eq!(
            text(&schemas.join(&name)),
            text(&copy),
            "copy schemas/{0} to skills/create-kgpractica-course/references/{0}",
            name.display()
        );
    }
}

/// Every path the instructions mention exists, and the empty course cannot be published as it is.
#[test]
fn the_template_is_complete_and_starts_empty() {
    let agents = read("AGENTS.md");
    let mut found = 0;
    for word in agents.split('`') {
        if word.ends_with(".md") && (word.starts_with("steps/") || word.starts_with("guide/")) {
            assert!(template().join(word).is_file(), "{word}");
            found += 1;
        }
    }
    assert!(found >= 13);
    assert!(!template().join("course/modules").exists());
    assert!(read("course/README.md").contains("REPLACE_ME"));
    assert_eq!(
        read("course/.github/workflows/course-check.yml"),
        fs::read_to_string(repo().join("docs/course-authoring/validate-course.yml"))
            .unwrap()
            .replace("\r\n", "\n")
    );
    // Every ready-made object and backdrop is in the guide.
    let schema = parse("picture", &read("references/viz/picture.v1.schema.json"));
    let objects = read("guide/objects.md");
    let listed: BTreeSet<&str> = objects
        .split_whitespace()
        .map(|w| w.trim_end_matches('.'))
        .collect();
    for list in [
        &schema["$defs"]["shape"]["properties"]["name"]["enum"],
        &schema["properties"]["scene"]["enum"],
    ] {
        for name in list.as_array().unwrap() {
            let name = name.as_str().unwrap();
            assert!(listed.contains(name), "{name}");
        }
    }
    // The guides promise the same numbers that the check uses.
    let teaching = read("guide/teaching.md");
    let (low, high) = (quality::LEVELS.start(), quality::LEVELS.end());
    assert!(teaching.contains(&format!("{low} to {high} levels")));
    let (low, high) = (quality::QUESTIONS.start(), quality::QUESTIONS.end());
    assert!(teaching.contains(&format!("{low} to {high} tasks")));
    let lesson = read("guide/lesson.md");
    assert!(lesson.contains(&format!("to {} words", quality::LONG_SECTION)));
    assert!(lesson.contains(&format!("More than {}", quality::TOO_LONG_SECTION)));
    let outline = read("steps/1-outline.md");
    for kind in quality::HANDS_ON {
        assert!(outline.contains(&format!("`{kind}`")), "{kind}");
    }
}

/// Rows of the first Markdown table after `heading`, as cells.
fn table(text: &str, heading: &str) -> Vec<Vec<String>> {
    let after = text.split_once(heading).expect(heading).1;
    after
        .lines()
        .skip_while(|l| !l.starts_with('|'))
        .take_while(|l| l.starts_with('|'))
        .skip(2)
        .map(|l| {
            l.trim_matches('|')
                .split('|')
                .map(|c| c.trim().trim_matches('`').to_owned())
                .collect()
        })
        .collect()
}

/// A model that copies a ready-made plan must end up with a module that passes the check.
#[test]
fn the_ready_made_plans_follow_the_quality_rules() {
    let teaching = read("guide/teaching.md");
    let hands_on = |kinds: &[&String]| {
        kinds
            .iter()
            .filter(|k| quality::HANDS_ON.contains(&k.as_str()))
            .count()
    };
    let known = |kind: &str| SUPPORTED_FEATURES.contains(&format!("activity:{kind}@1").as_str());

    for plan in ["### Plan A", "### Plan B"] {
        let rows = table(&teaching, plan);
        let kinds: Vec<&String> = rows.iter().map(|r| &r[1]).collect();
        assert!(kinds.iter().all(|k| known(k)), "{plan}: {kinds:?}");
        assert!(quality::LEVELS.contains(&rows.len()), "{plan}");
        assert!(hands_on(&kinds) * 3 >= rows.len() * 2, "{plan}");
        let ratings: Vec<u32> = rows.iter().map(|r| r[2].parse().unwrap()).collect();
        assert!(ratings.is_sorted(), "{plan} gets harder");
    }

    let rows = table(&teaching, "## Checkpoint plans");
    assert!(quality::QUESTIONS.contains(&rows.len()));
    for column in [1, 3] {
        let kinds: Vec<&String> = rows.iter().map(|r| &r[column]).collect();
        assert!(kinds.iter().all(|k| known(k)), "{kinds:?}");
        assert!(hands_on(&kinds) >= 2, "{kinds:?}");
        assert!(!kinds.iter().any(|k| *k == "project-step"));
    }
}

/// The answer example in AGENTS.md is itself a valid answer.
#[test]
fn the_answer_example_is_valid_json() {
    let answer = parse("answer", &blocks(&read("AGENTS.md"), "json", "answer")[0].1);
    assert!(answer["files"][0]["path"].is_string());
    assert!(answer["files"][0]["content"].is_string());
    assert!(answer["notes"].is_string());
}
