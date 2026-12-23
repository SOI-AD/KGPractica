import { useQueryClient } from "@tanstack/react-query";
import { useId, useRef, useState } from "react";
import { describeError } from "../../app/errors";
import type { AppError } from "../../ipc/bindings/AppError";
import type { Role } from "../../ipc/bindings/Role";
import type { StudentProfile } from "../../ipc/bindings/StudentProfile";
import { setStudentProfile, setTeacherProfile } from "../../ipc/commands";
import { Button } from "../../ui/components/Button";
import { Select } from "../../ui/components/Select";
import { VersionOption } from "./PreviewStep";

export const STUDENT_PROFILE_KEY = ["student-profile"];

function isAppError(e: unknown): e is AppError {
  return typeof e === "object" && e !== null && "code" in e && "message" in e;
}

/**
 * Name and register number (ADR-0021): asked once at first setup, shown back for confirmation,
 * then checked and saved by the app. The register number names the learner's GitHub copy of
 * each course, so the trainer can tell students apart even when names match.
 */
export function AboutYouForm({
  initial,
  example,
  saveLabel = "Yes, these are right",
  onSaved,
  onCancel,
  save = setStudentProfile,
}: {
  initial?: StudentProfile | null;
  example: string;
  saveLabel?: string;
  onSaved: (profile: StudentProfile) => void;
  onCancel?: () => void;
  save?: (name: string, registerNumber: string) => Promise<StudentProfile>;
}) {
  const id = useId();
  const queryClient = useQueryClient();
  const [name, setName] = useState(initial?.name ?? "");
  const [register, setRegister] = useState(
    initial?.role === "teacher" ? "" : (initial?.register_number ?? ""),
  );
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<{ name?: string; register?: string; form?: string }>({});
  const nameRef = useRef<HTMLInputElement>(null);
  const registerRef = useRef<HTMLInputElement>(null);

  function review(e: React.FormEvent) {
    e.preventDefault();
    const next: typeof errors = {};
    if (!name.trim()) next.name = "Enter your name.";
    if (!register.trim()) next.register = "Enter your register number.";
    setErrors(next);
    if (next.name) nameRef.current?.focus();
    else if (next.register) registerRef.current?.focus();
    else setConfirming(true);
  }

  async function confirm() {
    setSaving(true);
    try {
      const saved = await save(name, register);
      queryClient.setQueryData(STUDENT_PROFILE_KEY, (old: unknown) =>
        typeof old === "object" && old !== null ? { ...old, profile: saved } : old,
      );
      onSaved(saved);
    } catch (e: unknown) {
      const message = isAppError(e) ? describeError(e) : "Your details could not be saved.";
      // The app says which field is wrong; put the message next to it.
      setErrors(/register number/i.test(message) ? { register: message } : { name: message });
      setConfirming(false);
    } finally {
      setSaving(false);
    }
  }

  if (confirming) {
    return (
      <div className="about-confirm" role="group" aria-labelledby={`${id}-check`}>
        <h3 id={`${id}-check`}>Check your details</h3>
        <dl className="dl-grid">
          <dt>Name</dt>
          <dd>{name.trim().replace(/\s+/g, " ")}</dd>
          <dt>Register number</dt>
          <dd className="mono">{register.replace(/\s+/g, "").toUpperCase()}</dd>
        </dl>
        <p className="muted">
          Your trainer finds your work by your register number. Your name and register number are
          included with your submissions, which are public on GitHub.
        </p>
        <div className="btn-row">
          <Button variant="primary" onClick={() => void confirm()} disabled={saving}>
            {saving ? "Saving…" : saveLabel}
          </Button>
          <Button onClick={() => setConfirming(false)} disabled={saving}>
            Change
          </Button>
        </div>
      </div>
    );
  }

  return (
    <form noValidate onSubmit={review} className="about-form">
      <div className="field">
        <label htmlFor={`${id}-name`}>Your name</label>
        <input
          type="text"
          ref={nameRef}
          id={`${id}-name`}
          autoComplete="name"
          value={name}
          maxLength={100}
          onChange={(e) => setName(e.target.value)}
          aria-invalid={errors.name ? true : undefined}
          aria-describedby={errors.name ? `${id}-name-error` : undefined}
        />
        {errors.name && (
          <p id={`${id}-name-error`} className="field-error" role="alert">
            {errors.name}
          </p>
        )}
      </div>
      <div className="field">
        <label htmlFor={`${id}-reg`}>Register number</label>
        <input
          type="text"
          ref={registerRef}
          id={`${id}-reg`}
          className="mono"
          autoComplete="off"
          spellCheck={false}
          value={register}
          maxLength={40}
          onChange={(e) => setRegister(e.target.value)}
          aria-invalid={errors.register ? true : undefined}
          aria-describedby={`${id}-reg-hint${errors.register ? ` ${id}-reg-error` : ""}`}
        />
        <p id={`${id}-reg-hint`} className="muted">
          Your full register number, like <span className="mono">{example}</span>. Small letters are
          fine.
        </p>
        {errors.register && (
          <p id={`${id}-reg-error`} className="field-error" role="alert">
            {errors.register}
          </p>
        )}
      </div>
      <div className="btn-row">
        <Button variant="primary" type="submit">
          Continue
        </Button>
        {onCancel && <Button onClick={onCancel}>Cancel</Button>}
      </div>
    </form>
  );
}

const OTHER = "__other__";

/**
 * "Who is using this computer?" (ADR-0048). A setting on this computer, not a permission:
 * Teach still checks the GitHub account.
 */
export function RoleChoice({ value, onChange }: { value: Role; onChange: (role: Role) => void }) {
  const id = useId();
  const options: { role: Role; label: string; hint: string }[] = [
    {
      role: "student",
      label: "A student",
      hint: "Learn courses and send your work to your trainer.",
    },
    {
      role: "teacher",
      label: "A teacher",
      hint: "Make and share courses in Teach. You can learn courses too.",
    },
  ];
  return (
    <fieldset className="field role-choice">
      <legend>Who is using this computer?</legend>
      {options.map(({ role, label, hint }) => (
        <VersionOption
          key={role}
          name={`${id}-role`}
          value={role}
          checked={value === role}
          onSelect={() => onChange(role)}
          label={label}
          hint={hint}
        />
      ))}
    </fieldset>
  );
}

/**
 * A teacher's name, employee ID and department (ADR-0048), shown back for confirmation, then
 * checked and saved by the app. The name and department are shown in Teach, on courses sent for
 * approval and with the teaching key; the employee ID only names the teacher's own course copies.
 */
export function TeacherForm({
  initial,
  example,
  departments,
  saveLabel = "Yes, these are right",
  onSaved,
  onCancel,
  save = setTeacherProfile,
}: {
  initial?: StudentProfile | null;
  example: string;
  departments: string[];
  saveLabel?: string;
  onSaved: (profile: StudentProfile) => void;
  onCancel?: () => void;
  save?: (name: string, employeeId: string, department: string) => Promise<StudentProfile>;
}) {
  const id = useId();
  const queryClient = useQueryClient();
  const teacher = initial?.role === "teacher" ? initial : null;
  const knownDepartment = teacher?.department ?? "";
  const listed = departments.includes(knownDepartment);
  const [name, setName] = useState(initial?.name ?? "");
  const [employeeId, setEmployeeId] = useState(teacher?.register_number ?? "");
  const [choice, setChoice] = useState(
    knownDepartment === "" ? "" : listed ? knownDepartment : OTHER,
  );
  const [otherDepartment, setOtherDepartment] = useState(listed ? "" : knownDepartment);
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<{
    name?: string;
    employee?: string;
    department?: string;
  }>({});
  const nameRef = useRef<HTMLInputElement>(null);
  const employeeRef = useRef<HTMLInputElement>(null);
  const departmentRef = useRef<HTMLDivElement>(null);
  const otherRef = useRef<HTMLInputElement>(null);
  const department = choice === OTHER ? otherDepartment : choice;
  const cleanId = employeeId.replace(/\s+/g, "");

  function focusDepartment() {
    if (choice === OTHER) otherRef.current?.focus();
    else departmentRef.current?.querySelector("button")?.focus();
  }

  function review(e: React.FormEvent) {
    e.preventDefault();
    const next: typeof errors = {};
    if (!name.trim()) next.name = "Enter your name.";
    if (!cleanId) next.employee = "Enter your employee ID.";
    else if (!/^\d{6}$/.test(cleanId))
      next.employee = `Your employee ID has 6 digits, like ${example}.`;
    if (!department.trim())
      next.department = choice === OTHER ? "Type your department." : "Choose your department.";
    setErrors(next);
    if (next.name) nameRef.current?.focus();
    else if (next.employee) employeeRef.current?.focus();
    else if (next.department) focusDepartment();
    else setConfirming(true);
  }

  async function confirm() {
    setSaving(true);
    try {
      const saved = await save(name, cleanId, department);
      queryClient.setQueryData(STUDENT_PROFILE_KEY, (old: unknown) =>
        typeof old === "object" && old !== null ? { ...old, profile: saved } : old,
      );
      onSaved(saved);
    } catch (e: unknown) {
      const message = isAppError(e) ? describeError(e) : "Your details could not be saved.";
      setErrors(
        /employee ID/i.test(message)
          ? { employee: message }
          : /department/i.test(message)
            ? { department: message }
            : { name: message },
      );
      setConfirming(false);
    } finally {
      setSaving(false);
    }
  }

  if (confirming) {
    return (
      <div className="about-confirm" role="group" aria-labelledby={`${id}-check`}>
        <h3 id={`${id}-check`}>Check your details</h3>
        <dl className="dl-grid">
          <dt>Name</dt>
          <dd>{name.trim().replace(/\s+/g, " ")}</dd>
          <dt>Employee ID</dt>
          <dd className="mono">{cleanId}</dd>
          <dt>Department</dt>
          <dd>{department.trim().replace(/\s+/g, " ")}</dd>
        </dl>
        <p className="muted">
          Your name and department are shown in Teach, on courses you send for approval and to
          course owners who share student work with you. Your employee ID is not shown to them; it
          names your own GitHub copy of any course you learn, which is public.
        </p>
        <div className="btn-row">
          <Button variant="primary" onClick={() => void confirm()} disabled={saving}>
            {saving ? "Saving…" : saveLabel}
          </Button>
          <Button onClick={() => setConfirming(false)} disabled={saving}>
            Change
          </Button>
        </div>
      </div>
    );
  }

  const departmentOptions = [
    { value: "", label: "Choose your department" },
    ...departments.map((d) => ({ value: d, label: d })),
    { value: OTHER, label: "Other (type it)" },
  ];

  return (
    <form noValidate onSubmit={review} className="about-form">
      <div className="field">
        <label htmlFor={`${id}-name`}>Your name</label>
        <input
          type="text"
          ref={nameRef}
          id={`${id}-name`}
          autoComplete="name"
          value={name}
          maxLength={100}
          onChange={(e) => setName(e.target.value)}
          aria-invalid={errors.name ? true : undefined}
          aria-describedby={errors.name ? `${id}-name-error` : undefined}
        />
        {errors.name && (
          <p id={`${id}-name-error`} className="field-error" role="alert">
            {errors.name}
          </p>
        )}
      </div>
      <div className="field">
        <label htmlFor={`${id}-emp`}>Employee ID</label>
        <input
          type="text"
          ref={employeeRef}
          id={`${id}-emp`}
          className="mono"
          inputMode="numeric"
          autoComplete="off"
          spellCheck={false}
          value={employeeId}
          maxLength={12}
          onChange={(e) => setEmployeeId(e.target.value)}
          aria-invalid={errors.employee ? true : undefined}
          aria-describedby={`${id}-emp-hint${errors.employee ? ` ${id}-emp-error` : ""}`}
        />
        <p id={`${id}-emp-hint`} className="muted">
          Six digits, like <span className="mono">{example}</span>.
        </p>
        {errors.employee && (
          <p id={`${id}-emp-error`} className="field-error" role="alert">
            {errors.employee}
          </p>
        )}
      </div>
      <div className="field" ref={departmentRef}>
        <label htmlFor={`${id}-dept`}>Department</label>
        <Select
          id={`${id}-dept`}
          value={choice}
          options={departmentOptions}
          onChange={(v) => {
            setChoice(v);
            if (v === OTHER) requestAnimationFrame(() => otherRef.current?.focus());
          }}
        />
        {choice === OTHER && (
          <>
            <label htmlFor={`${id}-dept-other`} className="visually-hidden">
              Your department
            </label>
            <input
              type="text"
              ref={otherRef}
              id={`${id}-dept-other`}
              value={otherDepartment}
              maxLength={60}
              placeholder="Your department"
              onChange={(e) => setOtherDepartment(e.target.value)}
              aria-invalid={errors.department ? true : undefined}
              aria-describedby={errors.department ? `${id}-dept-error` : undefined}
            />
          </>
        )}
        {errors.department && (
          <p id={`${id}-dept-error`} className="field-error" role="alert">
            {errors.department}
          </p>
        )}
      </div>
      <div className="btn-row">
        <Button variant="primary" type="submit">
          Continue
        </Button>
        {onCancel && <Button onClick={onCancel}>Cancel</Button>}
      </div>
    </form>
  );
}
