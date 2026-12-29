//! Application state shared by commands: paths, the Git runner, and the progress store.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};

use kgpractica_git::Git;
use kgpractica_store::Store;

use crate::clock;
use crate::error::{AppError, AppResult, ErrorCode};

/// App-owned directories under the platform app-data folder (ADR-0011).
#[derive(Debug, Clone)]
pub struct AppPaths {
    pub data_dir: PathBuf,
    /// `<data>/courses/<content_id>/content-<commit>`
    pub courses_dir: PathBuf,
    /// Temporary clones before validation; emptied at startup.
    pub staging_dir: PathBuf,
    pub git_isolation_dir: PathBuf,
    pub database: PathBuf,
    /// `<data>/runtimes/<name>/<version>`: verified runtime packs (ADR-0015).
    pub runtimes_dir: PathBuf,
    /// `<data>/course-packages/<content_id>`: verified Python packages of a course (ADR-0023).
    pub packages_dir: PathBuf,
}

impl AppPaths {
    pub fn new(data_dir: &Path) -> Self {
        Self {
            data_dir: data_dir.to_path_buf(),
            courses_dir: data_dir.join("courses"),
            staging_dir: data_dir.join("staging"),
            git_isolation_dir: data_dir.join("git-env"),
            database: data_dir.join("progress.db"),
            runtimes_dir: data_dir.join("runtimes"),
            packages_dir: data_dir.join("course-packages"),
        }
    }

    /// A course preview's folders (ADR-0043). Everything is its own, except the verified code
    /// runners. Packages are kept between previews, apart from students' packages.
    pub fn preview(data_dir: &Path, id: &str) -> Self {
        Self {
            runtimes_dir: data_dir.join("runtimes"),
            packages_dir: data_dir.join("preview-packages"),
            ..Self::new(&data_dir.join("previews").join(id))
        }
    }
}

pub struct Services {
    pub paths: AppPaths,
    pub git: Git,
    pub models: crate::services::lessons::ModelCache,
    pub github: crate::services::github::GitHubState,
    pub updates: crate::services::content_update::PendingUpdates,
    /// Student files the gradebook has already downloaded (ADR-0033).
    pub gradebook_files: crate::commands::gradebook::BlobCache,
    /// The AI job that writes a course (ADR-0045).
    pub writer: Arc<crate::services::course_ai::Writer>,
    store: Result<Mutex<Store>, String>,
}

pub type AppState = Arc<Services>;

impl Services {
    /// Creates directories, clears stale staging clones, and opens the database. A database
    /// that cannot be opened is reported by every command that needs it, so the app can still
    /// show what went wrong.
    pub fn initialize(data_dir: &Path, home_dir: Option<&Path>) -> AppResult<Self> {
        // Copies left by a preview that did not close normally.
        let _ = crate::fsutil::remove_tree(&data_dir.join("previews"));
        Self::open(
            AppPaths::new(data_dir),
            home_dir,
            crate::services::github::default_tokens(),
        )
    }

    /// The services of a preview window: a prepared folder, and no GitHub sign-in at all.
    pub fn open_preview(data_dir: &Path, id: &str, home_dir: Option<&Path>) -> AppResult<Self> {
        let known = uuid::Uuid::parse_str(id).is_ok();
        let paths = AppPaths::preview(data_dir, id);
        if !known || !paths.database.is_file() {
            return Err(AppError::new(
                ErrorCode::NotFound,
                "that preview does not exist",
            ));
        }
        Self::open(paths, home_dir, Box::new(crate::services::github::NoTokens))
    }

    fn open(
        paths: AppPaths,
        home_dir: Option<&Path>,
        tokens: Box<dyn crate::services::github::TokenStore>,
    ) -> AppResult<Self> {
        let io = |e: std::io::Error| {
            AppError::new(
                ErrorCode::Internal,
                format!("could not prepare app data: {}", e.kind()),
            )
        };
        fs::create_dir_all(&paths.courses_dir).map_err(io)?;
        fs::create_dir_all(&paths.runtimes_dir).map_err(io)?;
        if paths.staging_dir.exists() {
            let _ = crate::fsutil::remove_tree(&paths.staging_dir);
        }
        fs::create_dir_all(&paths.staging_dir).map_err(io)?;
        let mut redactions = vec![(paths.data_dir.clone(), "<app-data>".to_owned())];
        if let Some(home) = home_dir {
            redactions.push((home.to_path_buf(), "~".to_owned()));
        }
        let git = Git::new(&paths.git_isolation_dir, redactions)?;
        let store = Store::open(&paths.database, &clock::now_rfc3339())
            .map(Mutex::new)
            .map_err(|e| e.to_string());
        Ok(Self {
            paths,
            git,
            models: Default::default(),
            updates: Default::default(),
            gradebook_files: Default::default(),
            writer: Default::default(),
            github: crate::services::github::GitHubState::new(tokens),
            store,
        })
    }

    pub fn store_mutex(&self) -> AppResult<&Mutex<Store>> {
        self.store
            .as_ref()
            .map_err(|message| AppError::new(ErrorCode::StorageUnavailable, message.clone()))
    }

    pub fn store(&self) -> AppResult<MutexGuard<'_, Store>> {
        match &self.store {
            Ok(store) => store.lock().map_err(|_| {
                AppError::new(ErrorCode::Internal, "the progress store is unavailable")
            }),
            Err(message) => Err(AppError::new(
                ErrorCode::StorageUnavailable,
                message.clone(),
            )),
        }
    }
}
