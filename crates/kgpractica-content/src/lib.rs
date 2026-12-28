//! KGPractica course content: bundled schemas, loading, and validation (ARCHITECTURE §5,
//! CONTENT_SPECIFICATION). Used by the desktop app and by the `kgpractica-validate` CLI that
//! course repositories run in CI. Has no UI or Tauri dependency.
//!
//! Everything read from a course repository is untrusted. Nothing reaches the learner until
//! the whole course passes validation; any error rejects the course (no partial loading).

pub mod blueprint;
pub mod diagnostics;
pub mod features;
pub mod formula;
pub mod limits;
pub mod loader;
pub mod markdown_check;
pub mod model;
pub mod panels;
pub mod path_safe;
pub mod picture;
pub mod quality;
pub mod requirements;
pub mod schedule;
pub mod schema;
mod semantic;
mod tree;
