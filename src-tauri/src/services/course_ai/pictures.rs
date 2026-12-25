//! Shows the AI its own pictures (ADR-0056). The course page draws each living picture and saves
//! it under `authoring/pictures/`, where a program can open it. With Gemini, the job sends it.

use std::collections::hash_map::DefaultHasher;
use std::fs;
use std::hash::{Hash, Hasher};
use std::path::Path;

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use kgpractica_content::diagnostics::ContentDiagnostics;
use kgpractica_content::limits::MAX_VIZ_DATA_BYTES;
use kgpractica_content::schema::schemas;
use kgpractica_content::{panels, path_safe, picture};
use serde::Serialize;
use serde_json::Value;
use ts_rs::TS;

use super::refuse;
use super::steps::{Course, Files};
use crate::error::AppResult;

const DRAWINGS: &str = "authoring/pictures";
const MODULES: &str = "course/modules";
const MAX_PNG: usize = 3 * 1024 * 1024;
/// Drawn in one go, so the page stays quick.
const MAX_AT_ONCE: usize = 6;
const PNG: &[u8] = b"\x89PNG\r\n\x1a\n";

/// A picture that was not drawn since it last changed.
#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
pub struct PictureToDraw {
    pub module: String,
    pub name: String,
    /// Which version of the data this is; sent back with the drawing.
    pub mark: String,
    pub content: String,
}

fn mark(content: &str) -> String {
    let mut hasher = DefaultHasher::new();
    content.hash(&mut hasher);
    format!("{:016x}", hasher.finish())
}

fn first_line(mark: &str) -> String {
    format!("Version of the data: {mark}")
}

/// Living pictures are recognised by their fields: the lesson that names the type may come later.
fn is_picture(value: &Value) -> bool {
    value.get("guess").is_some() && value.get("shapes").is_some()
}

/// Why a picture cannot be shown at all.
fn errors(value: &Value) -> Vec<String> {
    let mut diags = ContentDiagnostics::default();
    if schemas().validate("viz/picture.v1.schema.json", value, "", &mut diags) {
        panels::check("picture", value, "", &mut diags);
    }
    diags
        .diagnostics
        .iter()
        .map(|d| {
            let at = d.location.as_deref().unwrap_or_default();
            format!("{at} {}", d.message).trim().to_owned()
        })
        .collect()
}

fn report(mark: &str, lines: &[String]) -> String {
    let mut out = first_line(mark) + "\n\n";
    if lines.is_empty() {
        out += "KGPractica found no mistakes in the data. Look at the picture too.\n";
    } else {
        out += "KGPractica found:\n\n";
        for line in lines {
            out += &format!("- {line}\n");
        }
    }
    out
}

fn names(dir: &Path) -> Vec<String> {
    let mut out: Vec<String> = fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| e.file_name().into_string().ok())
        .filter(|n| path_safe::check_relative(n).is_ok())
        .collect();
    out.sort();
    out
}

/// Pictures that wait to be drawn. Data that cannot be drawn gets its report here.
pub fn to_draw(folder: &Path) -> AppResult<Vec<PictureToDraw>> {
    let course = Course {
        folder,
        staging: folder,
    };
    let mut out = Vec::new();
    for module in names(&folder.join(MODULES)) {
        let dir = format!("{MODULES}/{module}/visualizations");
        for file in names(&folder.join(&dir)) {
            let Some(name) = file.strip_suffix(".json") else {
                continue;
            };
            let path = folder.join(&dir).join(&file);
            let small = fs::symlink_metadata(&path)
                .is_ok_and(|m| m.is_file() && m.len() <= MAX_VIZ_DATA_BYTES);
            // Half-written by another program: it is whole the next time.
            let Some((content, value)) = small
                .then(|| fs::read_to_string(&path).ok())
                .flatten()
                .and_then(|t| serde_json::from_str::<Value>(&t).ok().map(|v| (t, v)))
            else {
                continue;
            };
            let mark = mark(&content);
            if !is_picture(&value) || is_drawn(folder, &module, name, &mark) {
                continue;
            }
            let errors = errors(&value);
            if errors.is_empty() {
                out.push(PictureToDraw {
                    module: module.clone(),
                    name: name.to_owned(),
                    mark,
                    content,
                });
                if out.len() == MAX_AT_ONCE {
                    return Ok(out);
                }
            } else {
                course.replace(
                    &format!("{DRAWINGS}/{module}/{name}.txt"),
                    &report(&mark, &errors),
                )?;
            }
        }
    }
    Ok(out)
}

fn is_drawn(folder: &Path, module: &str, name: &str, mark: &str) -> bool {
    fs::read_to_string(folder.join(format!("{DRAWINGS}/{module}/{name}.txt")))
        .is_ok_and(|t| t.lines().next() == Some(&first_line(mark)))
}

/// Saves a drawing, unless the data has changed since.
pub fn save(folder: &Path, module: &str, name: &str, version: &str, png: &str) -> AppResult<()> {
    let data = format!("{MODULES}/{module}/visualizations/{name}.json");
    let plain = |s: &str| !s.is_empty() && !s.contains(['/', '\\']);
    if !plain(module) || !plain(name) || path_safe::check_relative(&data).is_err() {
        return Err(refuse("That is not a picture of this course."));
    }
    let bytes = (png.len() <= MAX_PNG * 4 / 3 + 4)
        .then(|| STANDARD.decode(png).ok())
        .flatten()
        .filter(|b| b.starts_with(PNG))
        .ok_or_else(|| refuse("The drawing could not be read."))?;
    let course = Course {
        folder,
        staging: folder,
    };
    let content = course.read(&data)?;
    if mark(&content) != version {
        return Ok(()); // The new version is drawn next.
    }
    let value: Value =
        serde_json::from_str(&content).map_err(|_| refuse("The picture’s data is broken."))?;
    course.replace_bytes(&format!("{DRAWINGS}/{module}/{name}.png"), &bytes)?;
    // Last: it says that the drawing is up to date.
    course.replace(
        &format!("{DRAWINGS}/{module}/{name}.txt"),
        &report(version, &picture::review(&value)),
    )
}

/// The living pictures among `files`, as names with their paths below `dir`.
pub fn named(files: &Files, dir: &str) -> Vec<(String, String)> {
    files
        .iter()
        .filter_map(|(rel, text)| {
            let name = rel.strip_prefix(dir)?.strip_suffix(".json")?;
            let value: Value = serde_json::from_str(text).ok()?;
            is_picture(&value).then(|| (name.to_owned(), rel.clone()))
        })
        .collect()
}

/// The up-to-date drawing of a picture, as base64.
pub fn drawing(folder: &Path, module: &str, name: &str, content: &str) -> Option<String> {
    if !is_drawn(folder, module, name, &mark(content)) {
        return None;
    }
    let png = fs::read(folder.join(format!("{DRAWINGS}/{module}/{name}.png"))).ok()?;
    (png.len() <= MAX_PNG && png.starts_with(PNG)).then(|| STANDARD.encode(png))
}
