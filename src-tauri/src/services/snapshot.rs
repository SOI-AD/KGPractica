//! The submission snapshot (ADR-0003 layout, ADR-0009 fields), built only from SQLite. It holds
//! responses, code, and the hash-chained attempt log; never tokens, local paths, or logs.

use std::collections::BTreeMap;
use std::fs;
use std::path::Path;

use serde_json::{Value, json};
use sha2::{Digest, Sha256};

use kgpractica_domain::params::Params;
use kgpractica_store::Store;

use crate::error::{AppError, AppResult, ErrorCode};

pub const SNAPSHOT_SCHEMA_VERSION: &str = "1.0";
/// The reserved folder (ADR-0003). Nothing outside it is ever written in the fork.
pub const FOLDER: &str = "submissions";

/// One file of the snapshot, relative to `submissions/`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SnapshotFile {
    pub path: String,
    pub bytes: Vec<u8>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Snapshot {
    pub snapshot_id: String,
    pub log_head_seq: u64,
    pub log_head_hash: String,
    /// `snapshot.json`, `attempts.jsonl`, `student.json` (once setup recorded the learner's
    /// details), `outcome.json` and `placement.json` (with the course model; the second once the
    /// placement test was taken), `work/…` files in path order, then
    /// `integrity/…`.
    pub files: Vec<SnapshotFile>,
}

/// Where the code of an activity is saved, by `(module_id, activity_id)`: a file extension.
pub type WorkExtensions = BTreeMap<(String, String), &'static str>;

pub struct SnapshotRequest<'a> {
    pub content_id: &'a str,
    pub generated_at: &'a str,
    pub app_version: &'a str,
    /// The last confirmed submission commit in the fork.
    pub previous_commit: Option<&'a str>,
    /// The `snapshot.json` currently in the fork, if any.
    pub previous_snapshot: Option<&'a str>,
    /// Set when this snapshot restores `submissions/` (ADR-0009 mismatch flow).
    pub restore_of: Option<&'a str>,
    pub extensions: &'a WorkExtensions,
    /// The installed course, for `outcome.json` (ADR-0020); `None` leaves it out.
    pub model: Option<&'a kgpractica_content::model::CourseModel>,
}

/// The file extension for an activity's saved work, from its type and language.
pub fn work_extension(activity_type: &str, language: Option<&str>) -> Option<&'static str> {
    match activity_type {
        "sql-query" => Some("sql"),
        "code-editor" | "debugging" | "tdd" | "predict-output" => {
            match language.unwrap_or("python") {
                "python" => Some("py"),
                "c" => Some("c"),
                "sql" => Some("sql"),
                "java" => Some("java"),
                _ => Some("txt"),
            }
        }
        _ => None,
    }
}

fn safe_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && id
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        && !id.starts_with('-')
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// Builds the snapshot from the store. Reads only; writes nothing.
pub fn build(store: &Store, request: &SnapshotRequest<'_>) -> AppResult<Snapshot> {
    let course = store
        .installed_course(request.content_id)?
        .ok_or_else(|| AppError::new(ErrorCode::NotFound, "this course is not installed"))?;
    let log = store.attempt_log(request.content_id)?;
    let (log_head_seq, log_head_hash) = log
        .last()
        .map(|e| (e.seq, e.hash.clone()))
        .unwrap_or((0, "0".repeat(64)));

    let mut attempts = Vec::new();
    for event in &log {
        serde_json::to_writer(&mut attempts, event).map_err(|_| {
            AppError::new(ErrorCode::Internal, "the attempt log could not be written")
        })?;
        attempts.push(b'\n');
    }

    let mut work = Vec::new();
    for (module_id, activity_id, code) in store.course_drafts(request.content_id)? {
        if !safe_id(&module_id) || !safe_id(&activity_id) {
            continue;
        }
        let Some(ext) = request
            .extensions
            .get(&(module_id.clone(), activity_id.clone()))
        else {
            continue;
        };
        work.push(SnapshotFile {
            path: format!("work/{module_id}/{activity_id}.{ext}"),
            bytes: code.into_bytes(),
        });
    }
    work.sort_by(|a, b| a.path.cmp(&b.path));

    // Sealed trainer records (ADR-0012): ciphertext only, listed publicly by count and head.
    let sealed = store.sealed_records(request.content_id)?;
    let sealed_files: Vec<SnapshotFile> = sealed
        .iter()
        .map(|r| SnapshotFile {
            path: format!("integrity/{:06}.age", r.seq),
            bytes: r.ciphertext.clone(),
        })
        .collect();
    let flags: Vec<Value> = store
        .integrity_flags(request.content_id)?
        .iter()
        .map(crate::services::integrity::public_flag)
        .collect();

    let snapshot_id = uuid::Uuid::new_v4().to_string();
    let protected = request.model.filter(|m| m.manifest.protect_submissions);
    let work_files: Vec<_> = work
        .iter()
        .map(|f| {
            if protected.is_some() {
                format!("{}.age", f.path)
            } else {
                f.path.clone()
            }
        })
        .collect();
    let mut doc = json!({
        "snapshot_schema_version": SNAPSHOT_SCHEMA_VERSION,
        "snapshot_id": snapshot_id,
        "installation_id": store.installation_id()?,
        "app_version": request.app_version,
        "content_id": request.content_id,
        "content_version": course.content_version,
        "course_commit": course.commit_sha,
        "generated_at": request.generated_at,
        "log_head_seq": log_head_seq,
        "log_head_hash": log_head_hash,
        "previous_snapshot_hash": request.previous_snapshot.map(|s| sha256_hex(s.as_bytes())),
        "previous_commit": request.previous_commit,
        "work_files": work_files,
        "integrity_flags": flags,
        "sealed_count": sealed.len(),
        "sealed_head_sha256": sealed.last().map(|r| r.sha256.clone()),
        "summary": store.snapshot_summary(request.content_id, &Params::default())?,
    });
    if let (Some(sha), Value::Object(map)) = (request.restore_of, &mut doc) {
        map.insert("restore_of".into(), json!(sha));
    }
    let mut snapshot_json = serde_json::to_vec_pretty(&doc)
        .map_err(|_| AppError::new(ErrorCode::Internal, "the snapshot could not be written"))?;
    snapshot_json.push(b'\n');

    let mut files = vec![
        SnapshotFile {
            path: "snapshot.json".into(),
            bytes: snapshot_json,
        },
        SnapshotFile {
            path: "attempts.jsonl".into(),
            bytes: attempts,
        },
    ];
    // Who this is (ADR-0021, ADR-0048): name, register number or employee ID, with every earlier version, so the
    // trainer sees corrections. Public, like the rest of the fork; nothing else personal.
    let history = store.student_profile_history()?;
    if let Some(current) = history.last() {
        let mut student = serde_json::to_vec_pretty(&json!({
            "name": current.name,
            "register_number": current.register_number,
            "recorded_at": current.recorded_at,
            // A teacher who learns a course (ADR-0048): the number is their employee ID.
            "role": current.role,
            "department": current.department,
            "history": history,
        }))
        .map_err(|_| {
            AppError::new(
                ErrorCode::Internal,
                "the student details could not be written",
            )
        })?;
        student.push(b'\n');
        files.push(SnapshotFile {
            path: "student.json".into(),
            bytes: student,
        });
    }
    // The outcome and skills, worked out by the app (ADR-0020), for the trainer to read.
    if let Some(model) = request.model {
        let outcome = crate::services::progression::course_outcome(store, model)?;
        let mut payload = json!(outcome);
        if model.manifest.protect_submissions {
            payload["analytics"] = json!({"source":course.source_url,"version":course.content_version,"installation":store.installation_id()?,"recipients":model.manifest.trainer_recipients});
        }
        let mut bytes = serde_json::to_vec_pretty(&payload).map_err(|_| {
            AppError::new(
                ErrorCode::Internal,
                "the course outcome could not be written",
            )
        })?;
        bytes.push(b'\n');
        files.push(SnapshotFile {
            path: "outcome.json".into(),
            bytes,
        });
        // The placement test result, once taken (ADR-0026).
        if let Some(record) = store.placement(&model.manifest.content_id)? {
            let answers: Value = serde_json::from_str(&record.answers).unwrap_or(Value::Null);
            let mut bytes = serde_json::to_vec_pretty(&json!({
                "taken_at": record.taken_at,
                "start_module": record.placed_module,
                "answers": answers,
            }))
            .map_err(|_| {
                AppError::new(
                    ErrorCode::Internal,
                    "the placement result could not be written",
                )
            })?;
            bytes.push(b'\n');
            files.push(SnapshotFile {
                path: "placement.json".into(),
                bytes,
            });
        }
        // The learner's project folder as it stands (ADR-0022), ready for the trainer to run.
        if let Some(project) = crate::services::projects::project(store, model)?
            && safe_id(&project.id)
        {
            // A short explanation for the trainer, unless the course gives its own README.
            if !project
                .files
                .iter()
                .any(|f| f.path.eq_ignore_ascii_case("README.md"))
            {
                let mut readme = format!(
                    "# {}\n\n{}\n\nThe file `{}` is the one that runs. Steps done: {} of {}.\n",
                    project.title,
                    project.summary,
                    project.entry,
                    project.steps_passed,
                    project.steps.len()
                );
                if let Some(result) = &project.result {
                    readme.push_str("\n## What it does when it's finished\n\n");
                    readme.push_str(result);
                    readme.push('\n');
                }
                files.push(SnapshotFile {
                    path: format!("project/{}/README.md", project.id),
                    bytes: readme.into_bytes(),
                });
            }
            for file in project.files {
                if crate::services::projects::safe_path(&file.path) {
                    files.push(SnapshotFile {
                        path: format!("project/{}/{}", project.id, file.path),
                        bytes: file.content.into_bytes(),
                    });
                }
            }
        }
    }
    files.extend(work);
    if let Some(model) = protected {
        super::integrity::protect_files(&model.manifest.trainer_recipients, &mut files[1..])?;
    }
    files.extend(sealed_files);
    Ok(Snapshot {
        snapshot_id,
        log_head_seq,
        log_head_hash,
        files,
    })
}

/// Replaces `submissions/` in the fork clone with the snapshot. Nothing else is touched.
pub fn write(snapshot: &Snapshot, repo: &Path) -> AppResult<()> {
    let io = |_| {
        AppError::new(
            ErrorCode::Internal,
            "the snapshot could not be saved in the fork copy",
        )
    };
    let folder = repo.join(FOLDER);
    if folder.exists() {
        crate::fsutil::remove_tree(&folder).map_err(io)?;
    }
    for file in &snapshot.files {
        let target = folder.join(&file.path);
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent).map_err(io)?;
        }
        fs::write(&target, &file.bytes).map_err(io)?;
    }
    Ok(())
}

/// Work-file extensions for every code activity of a course model.
pub fn extensions_for(model: &kgpractica_content::model::CourseModel) -> WorkExtensions {
    let mut map = WorkExtensions::new();
    for module in &model.modules {
        for activity in &module.activities {
            let language = activity.data.get("language").and_then(Value::as_str);
            if let Some(ext) = work_extension(&activity.kind, language) {
                map.insert((module.descriptor.id.clone(), activity.id.clone()), ext);
            }
        }
    }
    map
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn work_files_by_type_and_language() {
        assert_eq!(work_extension("code-editor", None), Some("py"));
        assert_eq!(work_extension("debugging", Some("c")), Some("c"));
        assert_eq!(work_extension("sql-query", None), Some("sql"));
        assert_eq!(work_extension("tdd", Some("python")), Some("py"));
        assert_eq!(work_extension("multiple-choice", None), None);
        assert_eq!(work_extension("short-answer", None), None);
    }

    #[test]
    fn only_plain_ids_become_file_names() {
        assert!(safe_id("module-1"));
        for bad in ["", "-x", "../x", "a/b", "A", "a.b", "a\\b", &"a".repeat(65)] {
            assert!(!safe_id(bad), "{bad}");
        }
    }

    #[test]
    fn sha256_is_lowercase_hex() {
        assert_eq!(
            sha256_hex(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }
}
