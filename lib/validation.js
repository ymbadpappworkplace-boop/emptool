// Shared form rules. Imported by the browser forms (for instant feedback) and by
// the API (for enforcement), so a limit only ever has to change in one place.
import { passwordProblem } from './password-policy.mjs';

export const LIMITS = {
  name: 40,
  email: 40,
  teamName: 40,
  projectName: 40,
  title: 150,
  detail: 750,
  reminder: 150,
  url: 2048,
  passwordMin: 8,
  passwordMax: 64,
  supervisors: 10, // most supervisors on one task
  note: 5000, // DGM note body
  notes: 200, // most notes per DGM
  fileName: 150,
  fileBytes: 2 * 1024 * 1024, // one stored file (DGM Files)
  files: 40, // most files per DGM
  fileStorage: 50 * 1024 * 1024, // all of one DGM's files together
};

// Roles that do tracked work: they can be assigned tasks, join teams, projects and meetings.
// `dgm` (Deputy General Manager): one account made with `npm run dgm:setup`. It can be given tasks like
// an employee, sees everyone's progress, runs tasks, leave, announcements and meetings, and has notes and files.
export const STAFF_ROLES = ['employee', 'dgm'];
export const ROLE_LABEL = { admin: 'Administrator', employee: 'Employee', dgm: 'DGM' };
// The page each role signs in to.
export const homeFor = (role) => (role === 'admin' ? '/admin' : role === 'dgm' ? '/dgm' : '/dashboard');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
// Letters from any language, plus spaces, apostrophes, dots and hyphens.
const PERSON_RE = /^[\p{L}\p{M}][\p{L}\p{M} .'’-]*$/u;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const CONTROL_SINGLE = /[\u0000-\u001F\u007F]/g;
const CONTROL_MULTI = /[\u0000-\u0008\u000B-\u001F\u007F]/g;

// ---- Field specs -----------------------------------------------------------
// kind: text (default) | person | email | password | url | date
// multiline: keeps line breaks; everything else is collapsed to one line.

export const FIELDS = {
  personName: { label: 'Full name', kind: 'person', required: true, max: LIMITS.name },
  email: { label: 'Email', kind: 'email', required: true, max: LIMITS.email },
  password: { label: 'Password', kind: 'password', required: true, min: LIMITS.passwordMin, max: LIMITS.passwordMax },
  title: { label: 'Title', required: true, max: LIMITS.title },
  detail: { label: 'Details', required: true, multiline: true, max: LIMITS.detail },
};

export const SCHEMAS = {
  employeeCreate: {
    name: FIELDS.personName,
    email: FIELDS.email,
    password: FIELDS.password,
  },
  employeeUpdate: {
    name: FIELDS.personName,
    email: FIELDS.email,
    password: { ...FIELDS.password, label: 'New password', required: false },
  },
  profile: {
    name: FIELDS.personName,
  },
  team: {
    name: { label: 'Team name', required: true, max: LIMITS.teamName },
  },
  project: {
    name: { label: 'Project name', required: true, max: LIMITS.projectName },
    description: { ...FIELDS.detail, label: 'Description', required: false },
    due: { label: 'Due date', kind: 'date' },
  },
  task: {
    title: { ...FIELDS.title, label: 'Task title' },
    description: { ...FIELDS.detail, label: 'Description', required: false },
    due: { label: 'Due date', kind: 'date' },
  },
  report: {
    title: { ...FIELDS.title, label: 'Report title' },
    text: { ...FIELDS.detail, label: 'Report details' },
  },
  announcement: {
    title: { ...FIELDS.title, label: 'Announcement title' },
    body: { ...FIELDS.detail, label: 'Message' },
  },
  meeting: {
    title: { ...FIELDS.title, label: 'Meeting title' },
    description: { ...FIELDS.detail, label: 'Description', required: false },
    link: { label: 'Meeting link', kind: 'url', max: LIMITS.url },
  },
  leave: {
    from: { label: 'Start date', kind: 'date', required: true },
    to: { label: 'End date', kind: 'date', required: true },
    reason: { ...FIELDS.detail, label: 'Reason' },
  },
  reminder: {
    text: { label: 'Reminder', required: true, max: LIMITS.reminder },
  },
  note: {
    title: { ...FIELDS.title, label: 'Title', required: false },
    body: { label: 'Note', required: true, multiline: true, max: LIMITS.note },
  },
  file: {
    name: { label: 'File name', required: true, max: LIMITS.fileName },
  },
};

// ---- Helpers ---------------------------------------------------------------

export function normalize(spec, raw) {
  if (raw === undefined || raw === null) return '';
  const s = String(raw);
  if (spec.kind === 'password') return s;
  if (spec.multiline) return s.replace(/\r\n?/g, '\n').replace(CONTROL_MULTI, '').trim();
  const one = s.replace(CONTROL_SINGLE, ' ').trim();
  return spec.kind === 'email' ? one.toLowerCase() : one;
}

export function isSafeUrl(value) {
  try {
    const u = new URL(String(value));
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

// Returns an error message, or null when the value is valid.
export function fieldError(spec, raw) {
  const v = normalize(spec, raw);
  const label = spec.label || 'This field';
  if (!v) return spec.required ? `${label} is required` : null;
  if (spec.min && v.length < spec.min) return `${label} must be at least ${spec.min} characters`;
  if (spec.max && v.length > spec.max) return `${label} must be ${spec.max} characters or fewer`;
  switch (spec.kind) {
    case 'email':
      return EMAIL_RE.test(v) ? null : 'Enter a valid email address';
    case 'person':
      return PERSON_RE.test(v) ? null : `${label} can only contain letters, spaces, dots, hyphens and apostrophes`;
    case 'url':
      return isSafeUrl(v) ? null : `${label} must start with https:// or http://`;
    case 'date':
      return DATE_RE.test(v) && !Number.isNaN(Date.parse(v)) ? null : `${label} is not a valid date`;
    case 'password':
      return passwordProblem(v);
    default:
      return null;
  }
}

// Validates every field in a schema. `data` holds the cleaned values.
export function validate(schema, values = {}) {
  const errors = {};
  const data = {};
  for (const [name, spec] of Object.entries(schema)) {
    const error = fieldError(spec, values[name]);
    if (error) errors[name] = error;
    data[name] = normalize(spec, values[name]);
  }
  // A password may not be built from the account's own email or name.
  for (const [name, spec] of Object.entries(schema)) {
    if (spec.kind !== 'password' || errors[name] || !data[name]) continue;
    const problem = passwordProblem(data[name], { email: data.email ?? values.email, name: data.name ?? values.name });
    if (problem) errors[name] = problem;
  }
  return { ok: Object.keys(errors).length === 0, errors, data };
}

export const firstError = (errors) => Object.values(errors)[0] || null;
