//! Content size and complexity limits (AGENTS.md: enforce file-size, image-dimension,
//! archive-expansion, and activity-count limits). Values from ADR-0013, ADR-0016, ADR-0017;
//! the rest are proposed defaults recorded here as the single source of truth.

const KIB: u64 = 1024;
const MIB: u64 = 1024 * KIB;

pub const MAX_TOTAL_CONTENT_BYTES: u64 = 200 * MIB;
pub const MAX_FILES: usize = 10_000;
pub const MAX_PATH_DEPTH: usize = 16;
pub const MAX_PATH_LEN: usize = 255;

pub const MAX_JSON_BYTES: u64 = MIB;
pub const MAX_MARKDOWN_BYTES: u64 = 512 * KIB;
pub const MAX_TEXT_ASSET_BYTES: u64 = 512 * KIB; // transcripts, captions
pub const MAX_DATASET_BYTES: u64 = MIB;
pub const MAX_VIZ_DATA_BYTES: u64 = MIB;
pub const MAX_IMAGE_BYTES: u64 = 5 * MIB;
pub const MAX_IMAGE_DIMENSION: usize = 4096;
pub const MAX_ANIMATION_BYTES: u64 = 5 * MIB;
pub const MAX_VIDEO_BYTES: u64 = 50 * MIB;

/// Extra exercises for one skill in one module (ADR-0058).
pub const MAX_PRACTICE_PER_SKILL: usize = 10;

pub const MERMAID_MAX_CHARS: usize = 10_000;
pub const MERMAID_MAX_NODES: usize = 200;

/// Words in one lesson section before an authoring warning (DESIGN §11 rule 8).
pub const LESSON_SECTION_WORD_WARNING: usize = 400;

/// Diagnostics reported per schema-checked file before the rest are summarized.
pub const MAX_SCHEMA_ERRORS_PER_FILE: usize = 20;
