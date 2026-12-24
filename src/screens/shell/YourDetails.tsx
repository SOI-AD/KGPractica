import { useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";
import type { Role } from "../../ipc/bindings/Role";
import { getStudentProfile } from "../../ipc/commands";
import { Button } from "../../ui/components/Button";
import { AboutYouForm, STUDENT_PROFILE_KEY, TeacherForm } from "../welcome/AboutYouStep";

/**
 * Who uses this computer (ADR-0021, ADR-0048). A correction, or a change between student and
 * teacher, is saved as a new version; the earlier one is kept and sent with the next
 * submission, so the trainer sees every change. "I am a teacher" shows Teach; it grants nothing,
 * because Teach checks the GitHub account.
 */
export function YourDetails() {
  const id = useId();
  const profile = useQuery({ queryKey: STUDENT_PROFILE_KEY, queryFn: getStudentProfile });
  const [editing, setEditing] = useState<Role | null>(null);
  const [saved, setSaved] = useState(false);
  const p = profile.data?.profile;
  const role: Role = p?.role ?? "student";
  const switching = editing !== null && editing !== role;

  const done = () => {
    setEditing(null);
    setSaved(true);
    void profile.refetch();
  };

  return (
    <section className="card" aria-labelledby="details-title">
      <h2 id="details-title">Your details</h2>
      {profile.isPending ? (
        <p role="status">Loading…</p>
      ) : profile.isError ? (
        <p role="alert">Your details could not be read.</p>
      ) : (
        <>
          {/* The role changes only from inside Correct my details, and only once saved (F21). */}
          {editing !== null && (
            <>
              <div className="choice">
                <input
                  type="checkbox"
                  id={`${id}-teacher`}
                  checked={(editing ?? role) === "teacher"}
                  aria-describedby={`${id}-teacher-hint`}
                  onChange={(e) => {
                    setSaved(false);
                    const wanted: Role = e.target.checked ? "teacher" : "student";
                    setEditing(wanted === role ? null : wanted);
                  }}
                />
                <label htmlFor={`${id}-teacher`}>I am a teacher</label>
              </div>
              <p id={`${id}-teacher-hint`} className="muted">
                Teachers see Teach, where they make and share courses. They can learn courses too.
              </p>
            </>
          )}
          {editing === "teacher" ? (
            <>
              {switching && <p>Give your employee ID and department to use Teach.</p>}
              <TeacherForm
                initial={p ?? null}
                example={profile.data.employee_id_example}
                departments={profile.data.departments}
                saveLabel="Save my details"
                onCancel={() => setEditing(null)}
                onSaved={done}
              />
            </>
          ) : editing === "student" ? (
            <>
              {switching && <p>Give your register number to learn as a student.</p>}
              <AboutYouForm
                initial={p ?? null}
                example={profile.data.register_example}
                saveLabel="Save my details"
                onCancel={() => setEditing(null)}
                onSaved={done}
              />
            </>
          ) : (
            <>
              {p ? (
                <dl className="dl-grid">
                  <dt>Name</dt>
                  <dd>{p.name}</dd>
                  {p.role === "teacher" ? (
                    <>
                      <dt>Employee ID</dt>
                      <dd className="mono">{p.register_number}</dd>
                      <dt>Department</dt>
                      <dd>{p.department}</dd>
                    </>
                  ) : (
                    <>
                      <dt>Register number</dt>
                      <dd className="mono">{p.register_number}</dd>
                    </>
                  )}
                </dl>
              ) : (
                <p>Not given yet.</p>
              )}
              <p>
                You use KGPractica as a {role}.
                {role === "teacher" ? " Teach is in the top bar." : ""}
              </p>
              {saved && <p role="status">Saved. Your trainer will see the change.</p>}
              <p className="muted">
                Only correct a mistake here. Your trainer sees every change with your next
                submission.
              </p>
              <div className="btn-row">
                <Button
                  onClick={() => {
                    setSaved(false);
                    setEditing(role);
                  }}
                >
                  Correct my details
                </Button>
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}
