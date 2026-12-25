/** Every in-app route in one place, so screens never hand-build paths. */
export const routes = {
  teach: "/teach",
  /** Courses the teacher is writing on this computer (ADR-0043). */
  teachCreate: "/teach/create",
  /** Courses waiting for an SOI-AD owner's approval (ADR-0046). */
  teachApprovals: "/teach/approvals",
  /** One course being written on this computer, with its stages. */
  teachDraft: (id: string) => `/teach/create/course?id=${encodeURIComponent(id)}`,
  /** Teach's course list, for the account (`null`) or an organization. */
  teachHome: (org?: string | null) => (org ? `/teach?org=${encodeURIComponent(org)}` : "/teach"),
  /** A course's gradebook in Teach; `repository` is `owner/name`. `org` is where Back returns. */
  teachCourse: (repository: string, org?: string | null) =>
    `/teach/course?repo=${encodeURIComponent(repository)}${org ? `&org=${encodeURIComponent(org)}` : ""}`,
  /** One student of a course in Teach; `fork` is `owner/name`. `org` is where Back returns. */
  teachStudent: (repository: string, fork: string, org?: string | null) =>
    `/teach/student?repo=${encodeURIComponent(repository)}&student=${encodeURIComponent(fork)}${org ? `&org=${encodeURIComponent(org)}` : ""}`,
  home: "/home",
  course: "/course",
  lesson: (moduleId: string) => `/learn/${moduleId}`,
  /** A module's levels (ADR-0025): at one activity, or at the module's current level. */
  level: (moduleId: string, activityId?: string) =>
    activityId
      ? `/learn/${moduleId}/level?activity=${encodeURIComponent(activityId)}`
      : `/learn/${moduleId}/level`,
  /** An extra exercise for a missed skill (ADR-0058). */
  practice: (moduleId: string, activityId: string) =>
    `/learn/${moduleId}/practice?activity=${encodeURIComponent(activityId)}`,
  placement: "/placement",
  quiz: (moduleId: string) => `/learn/${moduleId}/quiz`,
  skills: "/skills",
  project: "/project",
  /** One course's project: its files and steps. */
  projectOf: (contentId: string) => `/project/${encodeURIComponent(contentId)}`,
  achievements: "/achievements",
  settings: "/settings",
  help: "/help",
} as const;
