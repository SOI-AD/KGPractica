//! Optional practice estimates. Never used to award marks or unlock content.
use crate::{
    error::{AppError, AppResult, ErrorCode},
    services::levels::{LevelState, course_path},
    state::AppState,
};
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use tauri::State;
use ts_rs::TS;

#[derive(Serialize, TS)]
#[ts(export)]
pub struct PracticeInsight {
    module: String,
    title: String,
    activity: String,
    label: String,
    review: bool,
    attempts: u32,
    correct: u32,
    estimate: Option<u32>,
    state: ConceptState,
    latest_passed: u32,
    latest_missed: u32,
    recovered: u32,
}
#[derive(Serialize, TS)]
#[ts(export)]
pub struct LearningView {
    enabled: bool,
    insights: Vec<PracticeInsight>,
    plan: Vec<PracticeRecommendation>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, TS)]
#[ts(export)]
#[serde(rename_all = "snake_case")]
pub enum ConceptState {
    NeedsPractice,
    Improving,
    MoreEvidence,
    Demonstrated,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum PracticeReason {
    /// An extra exercise for a missed skill (ADR-0058).
    Personalized,
    Targeted,
    Retry,
    Reinforce,
    Next,
}

#[derive(Serialize, TS)]
#[ts(export)]
pub struct PracticeRecommendation {
    module: String,
    title: String,
    activity: String,
    label: String,
    reason: PracticeReason,
    attempts: u32,
}

#[derive(Default)]
struct RecentPractice {
    tries: u32,
    had_miss: bool,
    consecutive_passes: u32,
}

impl RecentPractice {
    fn observe(&mut self, passed: bool) {
        self.tries += 1;
        if passed {
            self.consecutive_passes += 1;
        } else {
            self.had_miss = true;
            self.consecutive_passes = 0;
        }
    }

    fn reason(&self) -> Option<PracticeReason> {
        if self.consecutive_passes == 0 {
            Some(PracticeReason::Retry)
        } else if self.had_miss && self.consecutive_passes == 1 {
            Some(PracticeReason::Reinforce)
        } else {
            None
        }
    }
}

struct Model {
    p: f64,
    rating: f64,
    n: u32,
    correct: u32,
}
impl Model {
    fn new() -> Self {
        Self {
            p: 0.25,
            rating: 1000.,
            n: 0,
            correct: 0,
        }
    }
    fn observe(&mut self, pass: bool, difficulty: f64) {
        // BKT with slip=.1, guess=.2, transition=.12. Pilot priors, not calibrated grades.
        let (known, unknown) = if pass { (0.9, 0.2) } else { (0.1, 0.8) };
        let posterior = self.p * known / (self.p * known + (1. - self.p) * unknown);
        self.p = posterior + (1. - posterior) * 0.12;
        let expected = 1. / (1. + 10f64.powf((difficulty - self.rating) / 400.));
        self.rating += 32. * (u32::from(pass) as f64 - expected);
        self.n += 1;
        self.correct += u32::from(pass);
    }
}
fn difficulty(index: usize) -> f64 {
    900. + index.min(12) as f64 * 35.
}

#[tauri::command]
pub async fn learning_view(
    state: State<'_, AppState>,
    content_id: String,
    action: String,
) -> AppResult<LearningView> {
    if content_id.is_empty()
        || content_id.len() > 128
        || !matches!(action.as_str(), "read" | "enable" | "disable" | "reset")
    {
        return Err(AppError::new(
            ErrorCode::InvalidArgument,
            "Choose a valid course and practice action",
        ));
    }
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let model = state
            .models
            .get(state.store_mutex()?, &state.paths, &content_id)?;
        let store = state.store()?;
        let key = format!("learning:{content_id}");
        let reset = format!("learning-since:{content_id}");
        match action.as_str() {
            "enable" | "disable" => store.set_setting(&key, &action)?,
            "reset" => store.set_setting(&reset, &store.evidence_cutoff()?.to_string())?,
            _ => (),
        }
        let enabled = store.setting(&key)?.as_deref() != Some("disable");
        let result = LearningView {
            enabled,
            insights: vec![],
            plan: vec![],
        };
        if !enabled {
            return Ok(result);
        }
        let after = store
            .setting(&reset)?
            .and_then(|s| s.parse().ok())
            .unwrap_or(0);
        let events = store.practice_evidence(&content_id, after)?;
        if events.is_empty() {
            return Ok(result);
        }
        let path = course_path(&store, &model)?;
        let mut passed = HashSet::new();
        for m in &model.modules {
            let ids: Vec<&str> = m.practice.iter().map(|p| p.activity.id.as_str()).collect();
            let done = store.activity_progress(
                &content_id,
                &m.descriptor.id,
                &ids,
                &kgpractica_domain::params::Params::default(),
            )?;
            passed.extend(
                done.into_iter()
                    .filter(|p| p.passed)
                    .map(|p| (m.descriptor.id.clone(), p.activity_id)),
            );
        }
        Ok(recommend(&model, &path, &events, &passed))
    })
    .await
    .map_err(|_| AppError::new(ErrorCode::Internal, "Practice history could not be read"))?
}

#[derive(Clone)]
struct Candidate {
    module: String,
    activity: String,
    label: String,
    version: u32,
    rating: f64,
    state: LevelState,
}

fn concept_state(passed: u32, missed: u32, recovered: u32) -> ConceptState {
    if missed >= 2 {
        ConceptState::NeedsPractice
    } else if passed >= 2 && missed == 0 {
        ConceptState::Demonstrated
    } else if recovered > 0 {
        ConceptState::Improving
    } else {
        ConceptState::MoreEvidence
    }
}

fn recommend(
    model: &kgpractica_content::model::CourseModel,
    path: &crate::services::levels::CoursePath,
    events: &[kgpractica_store::evidence::Observation],
    // Extra exercises that were passed, with or without hints: (module, exercise).
    practised: &HashSet<(String, String)>,
) -> LearningView {
    let mut result = LearningView {
        enabled: true,
        insights: vec![],
        plan: vec![],
    };
    // Author-tagged skills aggregate across modules; untagged work remains a module topic.
    // Never infer concept membership from a prompt or a module's broad list of skills.
    let mut groups: std::collections::BTreeMap<(bool, String), (String, Vec<Candidate>)> =
        std::collections::BTreeMap::new();
    for (m, source) in path
        .modules
        .iter()
        .zip(crate::services::levels::modules_in_order(model))
    {
        if !m.unlocked {
            continue;
        }
        let versions: HashMap<_, _> = source
            .activities
            .iter()
            .map(|a| (a.id.as_str(), a.version))
            .collect();
        for (i, level) in m.levels.iter().enumerate() {
            if level.state == LevelState::Locked {
                continue;
            }
            let Some(version) = versions.get(level.activity_id.as_str()) else {
                continue;
            };
            let skill = source.levels[i]
                .primary_skill
                .as_ref()
                .and_then(|id| model.course.skills.iter().find(|s| &s.id == id));
            let (key, title) = match skill {
                Some(s) => ((true, s.id.clone()), s.title.clone()),
                None => ((false, m.module_id.clone()), m.title.clone()),
            };
            groups
                .entry(key)
                .or_insert_with(|| (title, Vec::new()))
                .1
                .push(Candidate {
                    module: m.module_id.clone(),
                    activity: level.activity_id.clone(),
                    label: level
                        .title
                        .clone()
                        .unwrap_or_else(|| format!("Level {}", level.number)),
                    version: *version,
                    rating: source.levels[i]
                        .practice_rating
                        .map(f64::from)
                        .unwrap_or_else(|| difficulty(i)),
                    state: level.state,
                });
        }
    }
    // Each topic combines distinct current-version exercises, not raw attempt volume.
    let course = model;
    let mut priorities = Vec::new();
    for ((tagged, topic), (title, candidates)) in groups {
        let items: HashMap<_, _> = candidates
            .iter()
            .enumerate()
            .map(|(i, c)| ((c.module.as_str(), c.activity.as_str()), i))
            .collect();
        let mut model = Model::new();
        let mut seen = HashSet::new();
        let mut recent: HashMap<usize, RecentPractice> = HashMap::new();
        for e in events {
            let Some(&i) = items.get(&(e.module.as_str(), e.activity.as_str())) else {
                continue;
            };
            if candidates[i].version != e.version {
                continue;
            }
            recent.entry(i).or_default().observe(e.passed);
            if seen.insert(i) {
                model.observe(e.passed, candidates[i].rating);
            }
        }
        if model.n == 0 {
            continue;
        }
        let missed = recent
            .values()
            .filter(|h| h.consecutive_passes == 0)
            .count() as u32;
        let passed = model.n - missed;
        let recovered = recent
            .values()
            .filter(|h| h.had_miss && h.consecutive_passes > 0)
            .count() as u32;
        let state = concept_state(passed, missed, recovered);
        // ADR-0058: the next extra exercise of a module where the learner missed this skill. The
        // course's own exercises alone decide whether the skill is still weak.
        let extra = path
            .modules
            .iter()
            .filter(|_| tagged)
            .filter(|m| {
                recent
                    .iter()
                    .any(|(i, h)| h.consecutive_passes == 0 && candidates[*i].module == m.module_id)
            })
            .filter_map(|m| {
                course
                    .modules
                    .iter()
                    .find(|s| s.descriptor.id == m.module_id)
            })
            .flat_map(|m| m.practice.iter().map(move |p| (&m.descriptor.id, p)))
            .find(|(m, p)| {
                p.skill == topic && !practised.contains(&((*m).clone(), p.activity.id.clone()))
            });
        if let Some((m, p)) = extra {
            let tries = events
                .iter()
                .filter(|e| &e.module == m && e.activity == p.activity.id)
                .count();
            priorities.push((
                state,
                PracticeRecommendation {
                    module: m.clone(),
                    title: title.clone(),
                    activity: p.activity.id.clone(),
                    label: p.activity.data["title"]
                        .as_str()
                        .unwrap_or("New exercise")
                        .to_owned(),
                    reason: PracticeReason::Personalized,
                    attempts: u32::try_from(tries).unwrap_or(u32::MAX),
                },
            ));
        }
        let mut add = |candidate: &Candidate, reason: PracticeReason, attempts: u32| {
            priorities.push((
                state,
                PracticeRecommendation {
                    module: candidate.module.clone(),
                    title: title.clone(),
                    activity: candidate.activity.clone(),
                    label: candidate.label.clone(),
                    reason,
                    attempts,
                },
            ));
        };
        // A distinct available exercise for the same authored concept can target a weakness,
        // even when the learner has not passed any of that concept's existing attempts.
        let fresh = candidates
            .iter()
            .enumerate()
            .filter(|(i, c)| {
                matches!(c.state, LevelState::Current | LevelState::Open) && !seen.contains(i)
            })
            .min_by_key(|(_, c)| (c.rating - model.rating).abs() as u32);
        if let Some((_, c)) = fresh {
            if tagged && missed > 0 {
                add(c, PracticeReason::Targeted, 0);
            } else if missed == 0 && passed > 0 {
                add(c, PracticeReason::Next, 0);
            }
        }
        for (i, candidate) in candidates.iter().enumerate() {
            if let Some(history) = recent.get(&i)
                && let Some(reason) = history.reason()
            {
                add(candidate, reason, history.tries);
            }
        }
        let representative = candidates
            .iter()
            .enumerate()
            .filter(|(i, _)| seen.contains(i))
            .min_by_key(|(i, c)| {
                (
                    recent.get(i).and_then(RecentPractice::reason) != Some(PracticeReason::Retry),
                    (c.rating - model.rating).abs() as u32,
                )
            })
            .map(|(_, c)| c);
        if let Some(c) = representative {
            result.insights.push(PracticeInsight {
                module: c.module.clone(),
                title,
                activity: c.activity.clone(),
                label: c.label.clone(),
                review: missed > 0,
                attempts: model.n,
                correct: model.correct,
                estimate: (model.n >= 3).then_some((model.p * 100.).round() as u32),
                state,
                latest_passed: passed,
                latest_missed: missed,
                recovered,
            });
        }
    }
    result
        .insights
        .sort_by_key(|i| (i.state, std::cmp::Reverse(i.latest_missed), i.title.clone()));
    // Weak concepts outrank ordinary new practice. Targeted alternatives outrank replays.
    priorities.sort_by_key(|(state, p)| {
        let priority = if p.reason == PracticeReason::Next {
            3
        } else if *state == ConceptState::NeedsPractice {
            0
        } else if p.reason == PracticeReason::Reinforce {
            2
        } else {
            1
        };
        (priority, p.reason, std::cmp::Reverse(p.attempts))
    });
    result.plan = priorities.into_iter().take(4).map(|(_, p)| p).collect();
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn latest_independent_results_change_the_plan() {
        let mut h = RecentPractice::default();
        h.observe(true);
        assert_eq!(h.reason(), None);
        h.observe(false);
        assert_eq!(h.reason(), Some(PracticeReason::Retry));
        h.observe(true);
        assert_eq!(h.reason(), Some(PracticeReason::Reinforce));
        h.observe(true);
        assert_eq!(h.reason(), None);
        h.observe(false);
        assert_eq!(h.reason(), Some(PracticeReason::Retry));
    }
    #[test]
    fn plan_respects_course_path_and_activity_versions() {
        use kgpractica_content::loader::{app_version, load_course};
        use kgpractica_store::{Store, evidence::Observation};
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../test-fixtures/courses/valid-full");
        let model = load_course(&root, &app_version()).model.unwrap();
        let store = Store::open_in_memory("2026-12-14T10:00:00Z").unwrap();
        let path = course_path(&store, &model).unwrap();
        let module = &path.modules[0];
        let source = crate::services::levels::modules_in_order(&model)[0];
        let event = |index: usize, passed: bool, stale: bool| {
            let activity = module.levels[index].activity_id.clone();
            let version = source
                .activities
                .iter()
                .find(|a| a.id == activity)
                .unwrap()
                .version;
            Observation {
                module: module.module_id.clone(),
                activity,
                version: version + u32::from(stale),
                passed,
            }
        };
        assert!(
            recommend(
                &model,
                &path,
                &[event(0, false, true), event(1, false, false)],
                &HashSet::new()
            )
            .plan
            .is_empty()
        );
        let retry = recommend(&model, &path, &[event(0, false, false)], &HashSet::new());
        assert_eq!(retry.plan.len(), 1);
        assert_eq!(retry.plan[0].reason, PracticeReason::Retry);
        let reinforce = recommend(
            &model,
            &path,
            &[event(0, false, false), event(0, true, false)],
            &HashSet::new(),
        );
        assert_eq!(reinforce.plan.len(), 1);
        assert_eq!(reinforce.plan[0].reason, PracticeReason::Reinforce);
        assert!(
            recommend(
                &model,
                &path,
                &[
                    event(0, false, false),
                    event(0, true, false),
                    event(0, true, false)
                ],
                &HashSet::new()
            )
            .plan
            .is_empty()
        );
        let mut opened_path = path.clone();
        opened_path.modules[0].levels[0].state = LevelState::Done;
        opened_path.modules[0].levels[1].state = LevelState::Current;
        let same_skill = source.levels[0].primary_skill == source.levels[1].primary_skill;
        let plan = recommend(
            &model,
            &opened_path,
            &[event(0, true, false)],
            &HashSet::new(),
        );
        assert_eq!(plan.plan.len(), usize::from(same_skill));
        if same_skill {
            assert_eq!(plan.plan[0].reason, PracticeReason::Next);
        }
    }

    #[test]
    fn evidence_changes_estimates() {
        let mut m = Model::new();
        m.observe(false, 900.);
        assert!(m.p < 0.25 && m.rating < 1000.);
        for _ in 0..8 {
            m.observe(true, 1100.);
        }
        assert!(m.p > 0.9 && m.p <= 1. && m.rating > 1000.);
    }

    #[test]
    fn diagnosis_requires_distinct_exercises_and_combines_authored_skills() {
        use kgpractica_content::loader::{app_version, load_course};
        use kgpractica_store::{Store, evidence::Observation};
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../test-fixtures/courses/valid-full");
        let mut model = load_course(&root, &app_version()).model.unwrap();
        for module in &mut model.modules {
            for level in &mut module.levels {
                level.primary_skill = Some("variables".to_owned());
            }
        }
        let store = Store::open_in_memory("2026-12-14T10:00:00Z").unwrap();
        let mut path = course_path(&store, &model).unwrap();
        for m in &mut path.modules {
            m.unlocked = true;
            for l in &mut m.levels {
                l.state = LevelState::Open;
            }
        }
        let event = |module: usize, activity: usize, passed: bool| {
            let m = &path.modules[module];
            let id = &m.levels[activity].activity_id;
            let version = model
                .modules
                .iter()
                .find(|s| s.descriptor.id == m.module_id)
                .unwrap()
                .activities
                .iter()
                .find(|a| &a.id == id)
                .unwrap()
                .version;
            Observation {
                module: m.module_id.clone(),
                activity: id.clone(),
                version,
                passed,
            }
        };
        let single = recommend(
            &model,
            &path,
            &[event(0, 0, false), event(0, 0, false)],
            &HashSet::new(),
        );
        assert_eq!(single.insights[0].state, ConceptState::MoreEvidence);
        assert_eq!(single.insights[0].latest_missed, 1);
        // An extra exercise comes first, one at a time, until it is passed (ADR-0058).
        let mut extra = model.clone();
        for id in ["m1-extra-a", "m1-extra-b"] {
            let mut activity = extra.modules[0].activities[0].clone();
            activity.id = id.to_owned();
            activity.data["title"] = id.into();
            extra.modules[0]
                .practice
                .push(kgpractica_content::model::Practice {
                    skill: "variables".to_owned(),
                    activity,
                });
        }
        let module = extra.modules[0].descriptor.id.clone();
        let at = path
            .modules
            .iter()
            .position(|m| m.module_id == module)
            .unwrap();
        let next = |events: &[Observation], done: &[&str]| {
            let done = done
                .iter()
                .map(|id| (module.clone(), (*id).to_owned()))
                .collect();
            recommend(&extra, &path, events, &done)
                .plan
                .into_iter()
                .filter(|p| p.reason == PracticeReason::Personalized)
                .map(|p| p.activity)
                .collect::<Vec<_>>()
        };
        let miss = [event(at, 0, false)];
        assert_eq!(next(&miss, &[]), ["m1-extra-a"]);
        assert_eq!(next(&miss, &["m1-extra-a"]), ["m1-extra-b"]);
        assert!(next(&miss, &["m1-extra-a", "m1-extra-b"]).is_empty());
        // Nothing was missed, or only in a module without extra exercises.
        assert!(next(&[event(at, 0, true)], &[]).is_empty());
        assert!(next(&[event(1 - at, 0, false)], &[]).is_empty());
        let weak = recommend(
            &model,
            &path,
            &[event(0, 0, false), event(1, 0, false)],
            &HashSet::new(),
        );
        assert_eq!(weak.insights.len(), 1);
        assert_eq!(weak.insights[0].state, ConceptState::NeedsPractice);
        assert_eq!(weak.insights[0].latest_missed, 2);
        assert_eq!(weak.plan[0].reason, PracticeReason::Targeted);
        let improved = recommend(
            &model,
            &path,
            &[event(0, 0, false), event(1, 0, false), event(0, 0, true)],
            &HashSet::new(),
        );
        assert_eq!(improved.insights[0].state, ConceptState::Improving);
        assert_eq!(improved.insights[0].recovered, 1);
        let demonstrated = recommend(
            &model,
            &path,
            &[
                event(0, 0, false),
                event(1, 0, false),
                event(0, 0, true),
                event(1, 0, true),
            ],
            &HashSet::new(),
        );
        assert_eq!(demonstrated.insights[0].state, ConceptState::Demonstrated);
        assert_eq!(demonstrated.insights[0].latest_passed, 2);
    }
}
