// Typed wrappers for every Tauri command. UI code calls these, never `invoke` directly.
// The list must match REGISTERED_COMMANDS in src-tauri/src/commands/mod.rs (checked by a test).

import type { FocusOwner } from "./bindings/FocusOwner";
import type { AiProgress } from "./bindings/AiProgress";
import type { AiWriter } from "./bindings/AiWriter";
import type { AiWriterChoice } from "./bindings/AiWriterChoice";
import type { AiSetup } from "./bindings/AiSetup";
import type { AiWork } from "./bindings/AiWork";
import type { PictureToDraw } from "./bindings/PictureToDraw";
import type { OutlineView } from "./bindings/OutlineView";
import type { UsageView } from "./bindings/UsageView";
import type { ApprovalState } from "./bindings/ApprovalState";
import type { SubmitPlan } from "./bindings/SubmitPlan";
import type { Submitted } from "./bindings/Submitted";
import type { DraftCheck } from "./bindings/DraftCheck";
import type { DraftPreview } from "./bindings/DraftPreview";
import type { CourseTime } from "./bindings/CourseTime";
import type { DraftSchedule } from "./bindings/DraftSchedule";
import type { DraftSummary } from "./bindings/DraftSummary";
import type { Schedule } from "./bindings/Schedule";
import type { TeachingView } from "./bindings/TeachingView";
import type { TeachingRecipient } from "./bindings/TeachingRecipient";
import type { Gradebook } from "./bindings/Gradebook";
import type { KeyPublication } from "./bindings/KeyPublication";
import type { TrainerLookup } from "./bindings/TrainerLookup";
import type { CourseSharing } from "./bindings/CourseSharing";
import type { SharingChange } from "./bindings/SharingChange";
import type { StudentDetail } from "./bindings/StudentDetail";
import type { CourseReport } from "./bindings/CourseReport";
import type { LearningView } from "./bindings/LearningView";
import { Channel, invoke } from "@tauri-apps/api/core";
import type { AppError } from "./bindings/AppError";
import type { AppInfo } from "./bindings/AppInfo";
import type { CourseOutcome } from "./bindings/CourseOutcome";
import type { CoursePath } from "./bindings/CoursePath";
import type { LessonReading } from "./bindings/LessonReading";
import type { LevelCard } from "./bindings/LevelCard";
import type { PlacementAnswer } from "./bindings/PlacementAnswer";
import type { PlacementQuestionView } from "./bindings/PlacementQuestionView";
import type { PlacementResult } from "./bindings/PlacementResult";
import type { PackagesProgress } from "./bindings/PackagesProgress";
import type { PackagesStatus } from "./bindings/PackagesStatus";
import type { ProjectView } from "./bindings/ProjectView";
import type { StudentProfile } from "./bindings/StudentProfile";
import type { StudentProfileView } from "./bindings/StudentProfileView";
import type { CourseList } from "./bindings/CourseList";
import type { CourseOutline } from "./bindings/CourseOutline";
import type { CoursePreview } from "./bindings/CoursePreview";
import type { CourseVerification } from "./bindings/CourseVerification";
import type { ErrorCode } from "./bindings/ErrorCode";
import type { GitCheck } from "./bindings/GitCheck";
import type { InstallResult } from "./bindings/InstallResult";
import type { InstallStage } from "./bindings/InstallStage";
import type { Lesson } from "./bindings/Lesson";
import type { ModuleActivities } from "./bindings/ModuleActivities";
import type { AttemptResult } from "./bindings/AttemptResult";
import type { Response } from "./bindings/Response";
import type { TddHarness } from "./bindings/TddHarness";
import type { AvailablePack } from "./bindings/AvailablePack";
import type { InstalledPack } from "./bindings/InstalledPack";
import type { PackProgress } from "./bindings/PackProgress";
import type { RuntimePacks } from "./bindings/RuntimePacks";
import type { AssessmentResult } from "./bindings/AssessmentResult";
import type { AssessmentView } from "./bindings/AssessmentView";
import type { CourseProgress } from "./bindings/CourseProgress";
import type { SavedAnswer } from "./bindings/SavedAnswer";
import type { SessionView } from "./bindings/SessionView";
import type { DeviceStart } from "./bindings/DeviceStart";
import type { ForkRecord } from "./bindings/ForkRecord";
import type { GitHubStatus } from "./bindings/GitHubStatus";
import type { LinkProgress } from "./bindings/LinkProgress";
import type { SignInPoll } from "./bindings/SignInPoll";
import type { SubmissionPreview } from "./bindings/SubmissionPreview";
import type { SubmissionStatus } from "./bindings/SubmissionStatus";
import type { SubmitOutcome } from "./bindings/SubmitOutcome";
import type { SubmitProgress } from "./bindings/SubmitProgress";
import type { IntegrityFlag } from "./bindings/IntegrityFlag";
import type { InstalledCourse } from "./bindings/InstalledCourse";
import type { AvailableUpdate } from "./bindings/AvailableUpdate";
import type { DisplaySettings } from "./bindings/DisplaySettings";
import type { DownloadProgress } from "./bindings/DownloadProgress";
import type { PrepareResult } from "./bindings/PrepareResult";
import type { SavedFile } from "./bindings/SavedFile";
import type { StorageInfo } from "./bindings/StorageInfo";
import type { UpdateCheck } from "./bindings/UpdateCheck";
import type { UpdaterStatus } from "./bindings/UpdaterStatus";
import type { UpdateStage } from "./bindings/UpdateStage";
import type { Decision } from "./bindings/Decision";
import type { SolutionAnswer } from "./bindings/SolutionAnswer";
import type { SolutionTask } from "./bindings/SolutionTask";
import type { AiProgram } from "./bindings/AiProgram";
import type { ReviewList } from "./bindings/ReviewList";

export const COMMAND_NAMES = [
  "get_app_info",
  "check_git",
  "preview_course_source",
  "check_course_source",
  "get_course_verification",
  "install_course",
  "list_courses",
  "select_course",
  "get_course_outline",
  "get_lesson",
  "get_lesson_reading",
  "save_lesson_reading",
  "get_visualization_data",
  "get_text_asset",
  "open_external_url",
  "open_video_embed",
  "get_module_activities",
  "get_practice_activity",
  "drop_practice",
  "submit_attempt",
  "record_self_review",
  "save_draft",
  "get_dataset",
  "get_tdd_harness",
  "get_runtime_packs",
  "check_runtime_pack",
  "install_runtime_pack",
  "get_course_progress",
  "get_course_outcome",
  "get_project",
  "get_course_path",
  "learning_view",
  "teaching_reports",
  "sync_teaching",
  "teaching_recipient",
  "course_gradebook",
  "student_detail",
  "save_gradebook",
  "teaching_key_status",
  "publish_teaching_key",
  "find_trainer",
  "course_sharing",
  "share_course",
  "unshare_course",
  "get_level_card",
  "get_placement",
  "submit_placement",
  "save_project_file",
  "get_course_packages",
  "install_course_packages",
  "get_assessment",
  "record_focus",
  "set_checkpoint_lock",
  "checkpoint_focus_owner",
  "archive_course",
  "start_assessment",
  "save_assessment_answer",
  "review_assessment_answer",
  "finish_assessment",
  "get_accommodation",
  "set_accommodation",
  "github_status",
  "github_sign_in_start",
  "github_sign_in_poll",
  "github_disconnect",
  "get_student_profile",
  "set_student_profile",
  "set_teacher_profile",
  "get_fork",
  "link_fork",
  "submission_status",
  "submission_preview",
  "submit_work",
  "check_integrity",
  "check_course_time",
  "check_content_update",
  "prepare_content_update",
  "apply_content_update",
  "cancel_content_update",
  "rollback_content_update",
  "get_display_settings",
  "set_display_settings",
  "get_storage_info",
  "open_data_folder",
  "backup_progress",
  "get_diagnostics",
  "save_diagnostics",
  "get_app_update_status",
  "set_app_update_auto_check",
  "check_app_update",
  "install_app_update",
  "list_drafts",
  "create_draft",
  "open_draft",
  "hide_draft",
  "show_draft_folder",
  "check_draft",
  "get_draft_schedule",
  "set_draft_schedule",
  "draft_solutions",
  "judge_solutions",
  "preview_draft",
  "plan_submission",
  "submit_draft",
  "draft_approval",
  "list_reviews",
  "review_course",
  "preview_submitted",
  "get_ai_setup",
  "connect_ai",
  "disconnect_ai",
  "list_ai_models",
  "set_ai_model",
  "get_brief",
  "save_brief",
  "list_pictures_to_draw",
  "save_picture_drawing",
  "get_outline",
  "get_ai_usage",
  "start_ai",
  "list_ai_programs",
  "open_ai_program",
  "get_draft_lesson",
  "get_ai_writer",
  "set_ai_writer",
  "get_ai_progress",
  "stop_ai",
] as const;
export type CommandName = (typeof COMMAND_NAMES)[number];

// A Record over the generated union: adding a Rust ErrorCode without listing it here fails
// type-checking.
const ERROR_CODES: Record<ErrorCode, true> = {
  invalid_argument: true,
  internal: true,
  git_missing: true,
  git_too_old: true,
  repository_not_found: true,
  ref_not_found: true,
  network: true,
  timeout: true,
  already_installed: true,
  not_found: true,
  storage_unavailable: true,
  content_invalid: true,
  unsupported: true,
  verification_failed: true,
  not_connected: true,
};

function isErrorCode(value: string): value is ErrorCode {
  return Object.hasOwn(ERROR_CODES, value);
}

/** Narrows an unknown rejection value from IPC into an AppError (trust boundary). */
export function toAppError(value: unknown): AppError {
  if (typeof value === "object" && value !== null && "code" in value && "message" in value) {
    const { code, message } = value as { code: unknown; message: unknown };
    if (typeof code === "string" && isErrorCode(code) && typeof message === "string") {
      return { code, message };
    }
  }
  return { code: "internal", message: "An unexpected error occurred." };
}

async function call<T>(command: CommandName, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(command, args);
  } catch (error: unknown) {
    throw toAppError(error);
  }
}

export function getAppInfo(): Promise<AppInfo> {
  return call<AppInfo>("get_app_info");
}

export function checkGit(): Promise<GitCheck> {
  return call<GitCheck>("check_git");
}

export function previewCourseSource(url: string): Promise<CoursePreview> {
  return call<CoursePreview>("preview_course_source", { url });
}

/** Whether the version about to be downloaded is verified by SOI-AD (ADR-0038). */
export function checkCourseSource(url: string, refName: string): Promise<CourseVerification> {
  return call<CourseVerification>("check_course_source", { url, refName });
}

/** The verification label of an installed course; offline, the last known answer. */
export function getCourseVerification(contentId: string): Promise<CourseVerification> {
  return call<CourseVerification>("get_course_verification", { contentId });
}

export function installCourse(
  url: string,
  refName: string,
  onProgress: (stage: InstallStage) => void,
): Promise<InstallResult> {
  const channel = new Channel<InstallStage>();
  channel.onmessage = onProgress;
  return call<InstallResult>("install_course", { url, refName, onProgress: channel });
}

export function listCourses(): Promise<CourseList> {
  return call<CourseList>("list_courses");
}

export function selectCourse(contentId: string): Promise<CourseList> {
  return call<CourseList>("select_course", { contentId });
}

export function getCourseOutline(contentId: string): Promise<CourseOutline> {
  return call<CourseOutline>("get_course_outline", { contentId });
}

export function getLesson(contentId: string, moduleId: string): Promise<Lesson> {
  return call<Lesson>("get_lesson", { contentId, moduleId });
}

/** Authored visualization data; validated by Rust, still `unknown` until a renderer narrows it. */
export function getVisualizationData(
  contentId: string,
  moduleId: string,
  vizId: string,
): Promise<unknown> {
  return call<unknown>("get_visualization_data", { contentId, moduleId, vizId });
}

export function getTextAsset(contentId: string, path: string): Promise<string> {
  return call<string>("get_text_asset", { contentId, path });
}

export async function openExternalUrl(url: string): Promise<void> {
  await call<unknown>("open_external_url", { url });
}

export async function openVideoEmbed(
  provider: string,
  videoId: string,
  title: string,
): Promise<void> {
  await call<unknown>("open_video_embed", { provider, videoId, title });
}

/** Activities of a module, without answer keys, with the learner's progress on each. */
export function getModuleActivities(
  contentId: string,
  moduleId: string,
): Promise<ModuleActivities> {
  return call<ModuleActivities>("get_module_activities", { contentId, moduleId });
}

/** One extra exercise for a skill the learner missed (ADR-0058). */
export function getPracticeActivity(contentId: string, moduleId: string, activityId: string) {
  return call<ModuleActivities>("get_practice_activity", { contentId, moduleId, activityId });
}

export interface AttemptSubmission {
  contentId: string;
  moduleId: string;
  activityId: string;
  response: Response;
  hintsUsed: number;
  /** RFC 3339 time the learner started this attempt. */
  startedAt: string;
  /** Runtime engine and version for coding activities; informational only. */
  runtimeMeta?: Record<string, string>;
}

/** Rust scores, records and awards XP; the renderer only sends the raw response. */
export function submitAttempt(submission: AttemptSubmission): Promise<AttemptResult> {
  return call<AttemptResult>("submit_attempt", { ...submission });
}

export function recordSelfReview(
  contentId: string,
  moduleId: string,
  activityId: string,
  attemptId: number,
  met: string[],
): Promise<AttemptResult> {
  return call<AttemptResult>("record_self_review", {
    contentId,
    moduleId,
    activityId,
    attemptId,
    met,
  });
}

/** Autosaves unsubmitted code for a coding activity. */
export async function saveDraft(
  contentId: string,
  moduleId: string,
  activityId: string,
  code: string,
): Promise<void> {
  await call<unknown>("save_draft", { contentId, moduleId, activityId, code });
}

/** A module's SQL dataset script, run only inside the SQL runtime worker. */
export function getDataset(contentId: string, moduleId: string, name: string): Promise<string> {
  return call<string>("get_dataset", { contentId, moduleId, name });
}

/** What a TDD check runs against; kept out of the activity view (not secret, see ADR-0018). */
export function getTddHarness(
  contentId: string,
  moduleId: string,
  activityId: string,
): Promise<TddHarness> {
  return call<TddHarness>("get_tdd_harness", { contentId, moduleId, activityId });
}

/** Installed runtime packs, offline. */
export function getRuntimePacks(): Promise<RuntimePacks> {
  return call<RuntimePacks>("get_runtime_packs");
}

/** Reads the signed pack index from GitHub (network) to show the download size first. */
export function checkRuntimePack(name: string, version: string): Promise<AvailablePack> {
  return call<AvailablePack>("check_runtime_pack", { name, version });
}

/** Downloads, verifies and installs a runtime pack after the learner agreed. */
export function installRuntimePack(
  name: string,
  version: string,
  onProgress: (progress: PackProgress) => void,
): Promise<InstalledPack> {
  const channel = new Channel<PackProgress>();
  channel.onmessage = onProgress;
  return call<InstalledPack>("install_runtime_pack", { name, version, onProgress: channel });
}

/** Progress, unlocking, the next step and achievements, computed in Rust (ADR-0007). */
export function getCourseProgress(contentId: string): Promise<CourseProgress> {
  return call<CourseProgress>("get_course_progress", { contentId });
}

/** The assessment intro, an open attempt, and history. Finishes an attempt past its deadline. */
export function getAssessment(contentId: string, moduleId: string): Promise<AssessmentView> {
  return call<AssessmentView>("get_assessment", { contentId, moduleId });
}

export function startAssessment(contentId: string, moduleId: string): Promise<SessionView> {
  return call<SessionView>("start_assessment", { contentId, moduleId });
}

/** Saves an answer; reveals nothing about correctness until the attempt is finished. */
export function saveAssessmentAnswer(
  contentId: string,
  moduleId: string,
  sessionId: number,
  activityId: string,
  response: Response,
): Promise<SavedAnswer> {
  return call<SavedAnswer>("save_assessment_answer", {
    contentId,
    moduleId,
    sessionId,
    activityId,
    response,
  });
}

export async function reviewAssessmentAnswer(
  contentId: string,
  moduleId: string,
  sessionId: number,
  activityId: string,
  attemptId: number,
  met: string[],
): Promise<void> {
  await call<unknown>("review_assessment_answer", {
    contentId,
    moduleId,
    sessionId,
    activityId,
    attemptId,
    met,
  });
}

export function finishAssessment(
  contentId: string,
  moduleId: string,
  sessionId: number,
): Promise<AssessmentResult> {
  return call<AssessmentResult>("finish_assessment", { contentId, moduleId, sessionId });
}

export type Accommodation = "100" | "125" | "150" | "200" | "none";

export function getAccommodation(): Promise<Accommodation> {
  return call<Accommodation>("get_accommodation");
}

export async function setAccommodation(value: Accommodation): Promise<void> {
  await call<unknown>("set_accommodation", { value });
}

/** Offline: whether GitHub sign-in is set up and who is signed in. Never returns the token. */
export function githubStatus(): Promise<GitHubStatus> {
  return call<GitHubStatus>("github_status");
}

/** Starts GitHub's device sign-in: the learner enters the code on github.com. */
export function githubSignInStart(organizations = false): Promise<DeviceStart> {
  return call<DeviceStart>("github_sign_in_start", { organizations });
}

export function githubSignInPoll(): Promise<SignInPoll> {
  return call<SignInPoll>("github_sign_in_poll");
}

export async function githubDisconnect(): Promise<void> {
  await call<unknown>("github_disconnect");
}

/** The course outcome and the learner's skills, worked out by the app (ADR-0020). */
export function getProject(contentId: string): Promise<ProjectView | null> {
  return call<ProjectView | null>("get_project", { contentId });
}

export async function saveProjectFile(
  contentId: string,
  path: string,
  content: string,
): Promise<void> {
  await call<unknown>("save_project_file", { contentId, path, content });
}

/** The level-by-level path through the course (ADR-0025). */
export function getCoursePath(contentId: string): Promise<CoursePath> {
  return call<CoursePath>("get_course_path", { contentId });
}

export function getLevelCard(
  contentId: string,
  moduleId: string,
  activityId: string,
): Promise<LevelCard> {
  return call<LevelCard>("get_level_card", { contentId, moduleId, activityId });
}

/** Reading marks of every lesson in the course (ADR-0039). */
export function getLessonReading(contentId: string): Promise<LessonReading[]> {
  return call<LessonReading[]>("get_lesson_reading", { contentId });
}

export function saveLessonReading(contentId: string, reading: LessonReading): Promise<null> {
  return call<null>("save_lesson_reading", { contentId, reading });
}

/** The placement test's questions, without answers (ADR-0026). */
export function getPlacement(contentId: string): Promise<PlacementQuestionView[]> {
  return call<PlacementQuestionView[]>("get_placement", { contentId });
}

export function submitPlacement(
  contentId: string,
  answers: PlacementAnswer[],
): Promise<PlacementResult> {
  return call<PlacementResult>("submit_placement", { contentId, answers });
}

export function getCoursePackages(contentId: string): Promise<PackagesStatus> {
  return call<PackagesStatus>("get_course_packages", { contentId });
}

export function installCoursePackages(
  contentId: string,
  onProgress: (progress: PackagesProgress) => void,
): Promise<PackagesStatus> {
  const channel = new Channel<PackagesProgress>();
  channel.onmessage = onProgress;
  return call<PackagesStatus>("install_course_packages", { contentId, onProgress: channel });
}

export function getCourseOutcome(contentId: string): Promise<CourseOutcome> {
  return call<CourseOutcome>("get_course_outcome", { contentId });
}

/** Who uses this computer, from setup (ADR-0021, ADR-0048), if recorded. */
export function getStudentProfile(): Promise<StudentProfileView> {
  return call<StudentProfileView>("get_student_profile");
}

/** Checks and records the learner's details; a correction keeps the earlier version. */
export function setStudentProfile(name: string, registerNumber: string): Promise<StudentProfile> {
  return call<StudentProfile>("set_student_profile", { name, registerNumber });
}

/** Checks and records a teacher's details (ADR-0048); a change of role keeps the earlier rows. */
export function setTeacherProfile(
  name: string,
  employeeId: string,
  department: string,
): Promise<StudentProfile> {
  return call<StudentProfile>("set_teacher_profile", { name, employeeId, department });
}

export function getFork(contentId: string): Promise<ForkRecord | null> {
  return call<ForkRecord | null>("get_fork", { contentId });
}

/** Finds or creates the learner's public fork of the course and clones it. */
export function linkFork(
  contentId: string,
  onProgress: (p: LinkProgress) => void,
): Promise<ForkRecord> {
  const channel = new Channel<LinkProgress>();
  channel.onmessage = onProgress;
  return call<ForkRecord>("link_fork", { contentId, onProgress: channel });
}

/** Offline: the last confirmed submission and any submission still waiting for GitHub. */
export function submissionStatus(contentId: string): Promise<SubmissionStatus> {
  return call<SubmissionStatus>("submission_status", { contentId });
}

/** Offline: the exact files a submission would send, and where. */
export function submissionPreview(contentId: string): Promise<SubmissionPreview> {
  return call<SubmissionPreview>("submission_preview", { contentId });
}

/** Checks the fork, then commits and pushes `submissions/`. Always an explicit learner action. */
export function submitWork(
  contentId: string,
  onProgress: (p: SubmitProgress) => void,
): Promise<SubmitOutcome> {
  const channel = new Channel<SubmitProgress>();
  channel.onmessage = onProgress;
  return call<SubmitOutcome>("submit_work", { contentId, onProgress: channel });
}

/** ADR-0014 startup check of the attempt log and course files. Returns flags raised now. */
export function checkIntegrity(contentId: string): Promise<IntegrityFlag[]> {
  return call<IntegrityFlag[]>("check_integrity", { contentId });
}

/** Asks GitHub for the time when the course has a schedule (ADR-0061). */
export function checkCourseTime(contentId: string): Promise<CourseTime> {
  return call<CourseTime>("check_course_time", { contentId });
}

/** Looks for newer course content (network). */
export function checkContentUpdate(contentId: string): Promise<UpdateCheck> {
  return call<UpdateCheck>("check_content_update", { contentId });
}

/** Downloads and validates a version and describes its changes; nothing is applied yet. */
export function prepareContentUpdate(
  contentId: string,
  refName: string,
  onProgress: (s: UpdateStage) => void,
): Promise<PrepareResult> {
  const channel = new Channel<UpdateStage>();
  channel.onmessage = onProgress;
  return call<PrepareResult>("prepare_content_update", { contentId, refName, onProgress: channel });
}

export function applyContentUpdate(contentId: string): Promise<InstalledCourse> {
  return call<InstalledCourse>("apply_content_update", { contentId });
}

export async function cancelContentUpdate(contentId: string): Promise<void> {
  await call<unknown>("cancel_content_update", { contentId });
}

export function rollbackContentUpdate(contentId: string): Promise<InstalledCourse> {
  return call<InstalledCourse>("rollback_content_update", { contentId });
}

export function getDisplaySettings(): Promise<DisplaySettings> {
  return call<DisplaySettings>("get_display_settings");
}

export function setDisplaySettings(settings: DisplaySettings): Promise<DisplaySettings> {
  return call<DisplaySettings>("set_display_settings", { settings });
}

export function getStorageInfo(): Promise<StorageInfo> {
  return call<StorageInfo>("get_storage_info");
}

export async function openDataFolder(): Promise<void> {
  await call<unknown>("open_data_folder");
}

/** Saves a copy of all progress to the Downloads folder. */
export function backupProgress(): Promise<SavedFile> {
  return call<SavedFile>("backup_progress");
}

/** The redacted diagnostics report, exactly as it would be shared. */
export function getDiagnostics(): Promise<string> {
  return call<string>("get_diagnostics");
}

export function saveDiagnostics(): Promise<SavedFile> {
  return call<SavedFile>("save_diagnostics");
}

export function getAppUpdateStatus(): Promise<UpdaterStatus> {
  return call<UpdaterStatus>("get_app_update_status");
}

export function setAppUpdateAutoCheck(on: boolean): Promise<UpdaterStatus> {
  return call<UpdaterStatus>("set_app_update_auto_check", { on });
}

/** Asks the release server for a newer signed version (network). */
export function checkAppUpdate(): Promise<AvailableUpdate | null> {
  return call<AvailableUpdate | null>("check_app_update");
}

/** Downloads, verifies and installs the update, then the app restarts. */
export async function installAppUpdate(onProgress: (p: DownloadProgress) => void): Promise<void> {
  const channel = new Channel<DownloadProgress>();
  channel.onmessage = onProgress;
  await call<unknown>("install_app_update", { onProgress: channel });
}

export function archiveCourse(contentId: string) {
  return call<CourseList>("archive_course", { contentId });
}
export function recordFocus(contentId: string, moduleId: string, sessionId: number, event: string) {
  return call<boolean>("record_focus", { contentId, moduleId, sessionId, event });
}
/** Full screen, on top and not minimisable while a checkpoint is open (ADR-0030). */
export function setCheckpointLock(locked: boolean) {
  return call<boolean>("set_checkpoint_lock", { locked });
}
/** Which kind of program took the focus from a checkpoint (ADR-0049). */
export function checkpointFocusOwner() {
  return call<FocusOwner>("checkpoint_focus_owner");
}

export function learningView(contentId: string, action: "read" | "enable" | "disable" | "reset") {
  return call<LearningView>("learning_view", { contentId, action });
}

export function teachingReports(scope: string, all: boolean) {
  return call<CourseReport[]>("teaching_reports", { scope, all });
}

export function syncTeaching(organization: string | null) {
  return call<TeachingView>("sync_teaching", { organization });
}

/** Offline: the signed-in trainer's public recipient, without a GitHub sync. */
export function teachingRecipient() {
  return call<TeachingRecipient>("teaching_recipient");
}

/** One row per student of a course, read from their forks (ADR-0033). */
export function courseGradebook(repository: string) {
  return call<Gradebook>("course_gradebook", { repository });
}

/** Everything one student has sent for a course (ADR-0033). */
export function studentDetail(repository: string, fork: string) {
  return call<StudentDetail>("student_detail", { repository, fork });
}

/** Whether this device's public teaching key is published for course owners (ADR-0034). */
export function teachingKeyStatus() {
  return call<KeyPublication>("teaching_key_status");
}

/** Publishes this device's public teaching key to the trainer's kgpractica-keys on GitHub. */
export function publishTeachingKey() {
  return call<KeyPublication>("publish_teaching_key");
}

/** A co-trainer by GitHub username, with the public keys they published. */
export function findTrainer(login: string) {
  return call<TrainerLookup>("find_trainer", { login });
}

/** Who can read a course's student work. */
export function courseSharing(repository: string) {
  return call<CourseSharing>("course_sharing", { repository });
}

/** Shares a course's student work with a co-trainer; publishes a new course version. */
export function shareCourse(repository: string, login: string) {
  return call<SharingChange>("share_course", { repository, login });
}

/** Stops sharing new student work with a co-trainer; publishes a new course version. */
export function unshareCourse(repository: string, login: string) {
  return call<SharingChange>("unshare_course", { repository, login });
}

/** Saves an exported gradebook CSV to Downloads. */
export function saveGradebook(course: string, csv: string) {
  return call<SavedFile>("save_gradebook", { course, csv });
}

/** Courses the teacher is writing on this computer (ADR-0043). */
export function listDrafts() {
  return call<DraftSummary[]>("list_drafts");
}

/** "Save as": asks for a folder and saves the course template there; `null` when cancelled. */
export function createDraft(title: string) {
  return call<DraftSummary | null>("create_draft", { title });
}

/** Asks for a folder that already holds a course; `null` when cancelled. */
export function openDraft() {
  return call<DraftSummary | null>("open_draft");
}

/** Takes a course off the list. Its files stay where they are. */
export function hideDraft(id: string) {
  return call<null>("hide_draft", { id });
}

/** `earlier`: the versions before each change, when there are any. */
export function showDraftFolder(id: string, earlier = false) {
  return call<null>("show_draft_folder", { id, earlier });
}

export function checkDraft(id: string) {
  return call<DraftCheck>("check_draft", { id });
}

/** When the course's modules open (ADR-0060). */
export function getDraftSchedule(id: string) {
  return call<DraftSchedule>("get_draft_schedule", { id });
}

/** `null` removes the schedule. */
export function setDraftSchedule(id: string, schedule: Schedule | null) {
  return call<DraftSchedule>("set_draft_schedule", { id, schedule });
}

/** The tasks whose solutions can be tried (ADR-0051). */
export function draftSolutions(id: string) {
  return call<SolutionTask[]>("draft_solutions", { id });
}

/** Takes out extra exercises that could not be corrected; `authoring/history/` keeps them. */
export function dropPractice(id: string, tasks: { module: string; task: string }[]) {
  return call<null>("drop_practice", { id, tasks: tasks.map((t) => [t.module, t.task]) });
}

/** Whether each answer would get a student full marks. */
export function judgeSolutions(id: string, answers: SolutionAnswer[]) {
  return call<boolean[]>("judge_solutions", { id, answers });
}

/** Opens the course as a student sees it, in a second window with its own temporary data. */
export function previewDraft(id: string) {
  return call<DraftPreview>("preview_draft", { id });
}

/** What Submit would do with a course (ADR-0044). Changes nothing. */
export function planSubmission(id: string) {
  return call<SubmitPlan>("plan_submission", { id });
}

/** Publishes the course's files in SOI-AD and asks an owner to approve them. */
export function submitDraft(id: string) {
  return call<Submitted>("submit_draft", { id });
}

/** Where the last approval request stands; `null` when the course was never sent. */
export function draftApproval(id: string) {
  return call<ApprovalState | null>("draft_approval", { id });
}

/** Whether this account owns SOI-AD, and the courses waiting for approval (ADR-0046). */
export function listReviews() {
  return call<ReviewList>("list_reviews");
}

/** Approves a waiting course, or asks its author for changes. Owners only, never the author. */
export function reviewCourse(request: number, decision: Decision) {
  return call<null>("review_course", { request, decision });
}

/** Opens the exact version an approval request names as a student sees it. */
export function previewSubmitted(request: number) {
  return call<DraftPreview>("preview_submitted", { request });
}

/** Whether an AI key is saved (ADR-0045). The key itself never comes back. */
export function getAiSetup() {
  return call<AiSetup>("get_ai_setup");
}

/** Tries the key with Google, then saves it in the computer's password store. */
export function connectAi(key: string) {
  return call<AiSetup>("connect_ai", { key });
}

export function disconnectAi() {
  return call<AiSetup>("disconnect_ai");
}

export function listAiModels() {
  return call<string[]>("list_ai_models");
}

export function setAiModel(model: string) {
  return call<null>("set_ai_model", { model });
}

export function getBrief(id: string) {
  return call<string>("get_brief", { id });
}

export function saveBrief(id: string, text: string) {
  return call<null>("save_brief", { id, text });
}

/** Living pictures that changed since they were last drawn for the course's AI (ADR-0056). */
export function listPicturesToDraw(id: string) {
  return call<PictureToDraw[]>("list_pictures_to_draw", { id });
}

/** `png` is base64. A drawing of older data is ignored. */
export function savePictureDrawing(id: string, picture: PictureToDraw, png: string) {
  const { module, name, mark } = picture;
  return call<null>("save_picture_drawing", { id, module, name, mark, png });
}

export function getOutline(id: string) {
  return call<OutlineView | null>("get_outline", { id });
}

/** The tokens the AI has used for a course, from its own record. */
export function getAiUsage(id: string) {
  return call<UsageView>("get_ai_usage", { id });
}

/** Starts writing in the background; `getAiProgress` tells how far it is. */
export function startAi(id: string, work: AiWork) {
  return call<null>("start_ai", { id, work });
}

export function getAiProgress() {
  return call<AiProgress | null>("get_ai_progress");
}

/** `afterPart`: let the part being written be saved first. */
export function stopAi(afterPart: boolean) {
  return call<null>("stop_ai", { afterPart });
}

/** The AI programs on this computer that can open a course's folder (ADR-0052). */
export function listAiPrograms() {
  return call<AiProgram[]>("list_ai_programs");
}

/** Opens the teacher's own AI program in the course's folder, with `text` as its first message. False when the teacher has to paste it. */
export function openAiProgram(id: string, program: AiProgram, text: string) {
  return call<boolean>("open_ai_program", { id, program, text });
}

/** The lesson of one written module, as Markdown. */
export function getDraftLesson(id: string, module: string) {
  return call<string>("get_draft_lesson", { id, module });
}

/** Who writes this course (ADR-0053). Without a course, only the usual choice. */
export function getAiWriter(id: string | null) {
  return call<AiWriterChoice>("get_ai_writer", { id });
}

/** `id: null` sets the usual choice; `writer: null` asks for each course again. */
export function setAiWriter(id: string | null, writer: AiWriter | null) {
  return call<AiWriterChoice>("set_ai_writer", { id, writer });
}
