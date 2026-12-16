'use client';
// Forms on the admin screens. Limits and messages come from lib/validation.js.
// Most take an optional item (team, project, meeting…): given one, the form edits it instead of creating.
import { FormCard, MemberPicker, SelectField, TextArea, TextInput, useForm } from '@/components/form';
import { SCHEMAS, LIMITS } from '@/lib/validation';
import { localInput } from '@/lib/client';

export const TEAM_COLORS = ['#8B7BFF', '#FF6FB5', '#2EE59D', '#4CC9F0', '#FFB547', '#FF6B81'];
export const PSTATUS = { active: 'Active', on_hold: 'On hold', done: 'Done' };
export const TSTATUS = { todo: 'To do', in_progress: 'In progress', paused: 'Paused', done: 'Done' };
export const LSTATUS = { pending: 'Pending', approved: 'Approved', rejected: 'Rejected' };

// Extra fields that only exist in the UI (the API derives them differently).
const MEETING_FORM = { ...SCHEMAS.meeting, at: { label: 'Date & time', required: true } };

// Runs `act`, then `onDone` when it worked. Edit forms keep their values; create forms reset.
const sent = async (p, onDone) => { const ok = await p; if (ok) onDone?.(); return ok; };

const Swatches = ({ value, onChange, what }) => (
  <div className="field"><label>Color</label><div className="swatches">
    {TEAM_COLORS.map((c) => <button key={c} type="button" className={'swatch' + (value === c ? ' on' : '')} style={{ background: c }} aria-label={`${what} color ${c}`} aria-pressed={value === c} onClick={() => onChange(c)} />)}
  </div></div>
);

export function EmployeeForm({ act }) {
  const form = useForm(SCHEMAS.employeeCreate, { name: '', email: '', password: '' });
  const save = () => form.submit((v) => act('employee/create', { name: v.name, email: v.email, password: v.password }, 'Employee created'));
  return (
    <FormCard title="New employee" onSubmit={save} busy={form.busy} submitLabel="Create employee" busyLabel="Creating…">
      <div className="grid g3 fields">
        <TextInput {...form.field('name')} placeholder="Kasun Perera" autoComplete="off" />
        <TextInput {...form.field('email')} type="email" placeholder="kasun@futuregen.com" autoComplete="off" />
        <TextInput {...form.field('password')} type="password" placeholder="At least 8 characters" autoComplete="new-password" />
      </div>
    </FormCard>
  );
}

export function TeamForm({ act, users, team, onDone }) {
  const form = useForm(SCHEMAS.team, team ? { name: team.name, color: team.color, members: team.members } : { name: '', color: TEAM_COLORS[0], members: [] });
  const save = () => form.submit((v) => sent(team ? act('team/update', { id: team.id, ...v }, 'Team updated') : act('team/create', v, 'Team created'), onDone), { resetOnSuccess: !team });
  return (
    <FormCard title={team ? 'Edit team' : 'New team'} onSubmit={save} busy={form.busy} submitLabel={team ? 'Save changes' : 'Create team'} onCancel={team && onDone}>
      <TextInput {...form.field('name')} placeholder="Design team" />
      <Swatches value={form.values.color} onChange={(c) => form.set('color', c)} what="Team" />
      <div className="field">
        <label>Members</label>
        <MemberPicker users={users} value={form.values.members} onChange={(m) => form.set('members', m)} search={!!team} />
      </div>
    </FormCard>
  );
}

// Everyone on a project: direct members plus members of its teams.
export const projectPeople = (p, teams) => [...new Set([...p.members, ...teams.filter((t) => p.teams.includes(t.id)).flatMap((t) => t.members)])];

export function ProjectForm({ act, users, teams, project, onDone }) {
  const form = useForm(SCHEMAS.project, project
    ? { name: project.name, description: project.description, due: project.due || '', color: project.color, status: project.status, teams: project.teams, members: project.members }
    : { name: '', description: '', due: '', color: TEAM_COLORS[0], status: 'active', teams: [], members: [] });
  const save = () => form.submit((v) => sent(project ? act('project/update', { id: project.id, ...v }, 'Project updated') : act('project/create', v, 'Project created'), onDone), { resetOnSuccess: !project });
  return (
    <FormCard title={project ? 'Edit project' : 'New project'} onSubmit={save} busy={form.busy} submitLabel={project ? 'Save changes' : 'Create project'} onCancel={project && onDone}>
      <div className="grid g2 fields">
        <TextInput {...form.field('name')} placeholder="Mobile app launch" />
        <TextInput {...form.field('due')} type="date" />
        {project && <SelectField label="Status" value={form.values.status} onChange={(v) => form.set('status', v)}>{Object.entries(PSTATUS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</SelectField>}
      </div>
      <TextArea {...form.field('description')} placeholder="Goal, scope, links…" />
      <Swatches value={form.values.color} onChange={(c) => form.set('color', c)} what="Project" />
      <div className="grid g2 fields">
        <div className="field"><label>Teams</label><MemberPicker users={teams} value={form.values.teams} onChange={(m) => form.set('teams', m)} empty="No teams yet." /></div>
        <div className="field"><label>Individual employees</label><MemberPicker users={users} value={form.values.members} onChange={(m) => form.set('members', m)} /></div>
      </div>
    </FormCard>
  );
}

// Supervisors follow a task (read-only) and hear when it's finished. Any employee can supervise.
// `off`: the database has no tasks.supervisors column yet, so the picker is replaced by a note.
const supField = (users, value, onChange, off) => (
  <div className="field"><label>Supervisors <small style={{ color: 'var(--mu)', fontWeight: 400 }}>· optional, up to {LIMITS.supervisors} · they follow progress, they don’t do the task</small></label>
    {off ? <p className="sub" style={{ margin: '0 0 12px' }}>Not available yet: the database needs updating.</p>
      : <MemberPicker users={users} value={value} onChange={onChange} search={users.length > 6} empty="No employees available." />}
    {value.length > LIMITS.supervisors && <p className="err" style={{ margin: '0 0 10px' }}>Pick at most {LIMITS.supervisors} supervisors.</p>}</div>
);

// `assignees`: people picked to start with (the DGM opens it from someone's profile).
export function TaskForm({ act, users, teams, projects = [], project = '', assignees = [], noSup }) {
  const form = useForm(SCHEMAS.task, { title: '', description: '', teamIds: [], assignees, supervisors: [], priority: 'medium', due: '', projectId: project });
  const p = projects.find((x) => x.id === form.values.projectId);
  // Inside a project, only its teams and people can be assigned.
  const tOpts = p ? teams.filter((t) => p.teams.includes(t.id)) : teams;
  const uOpts = p ? users.filter((u) => projectPeople(p, teams).includes(u.id)) : users;
  const pickProject = (id) => {
    form.set('projectId', id);
    const np = projects.find((x) => x.id === id);
    if (!np) return;
    const ppl = projectPeople(np, teams);
    form.set('teamIds', form.values.teamIds.filter((t) => np.teams.includes(t)));
    form.set('assignees', form.values.assignees.filter((u) => ppl.includes(u)));
  };
  const count = new Set([...form.values.assignees, ...teams.filter((t) => form.values.teamIds.includes(t.id)).flatMap((t) => t.members)]).size;
  const save = () => form.submit((v) => act('task/create', { title: v.title, description: v.description, priority: v.priority, due: v.due, projectId: v.projectId, teamIds: v.teamIds, assignees: v.assignees, supervisors: noSup ? [] : v.supervisors }, 'Task assigned'));
  return (
    <FormCard title="New task" onSubmit={save} busy={form.busy} submitLabel={count > 1 ? `Assign to ${count} people` : 'Assign task'}>
      <div className="grid g2 fields">
        <TextInput {...form.field('title')} placeholder="Design the onboarding screens" />
        <SelectField label="Project" value={form.values.projectId} onChange={pickProject} hint={p ? 'Only this project’s teams and people are listed.' : undefined}>
          <option value="">No project</option>
          {projects.filter((x) => x.status !== 'done' || x.id === form.values.projectId).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
        </SelectField>
        <SelectField label="Priority" value={form.values.priority} onChange={(v) => form.set('priority', v)}>
          <option value="low">Low</option>
          <option value="medium">Medium</option>
          <option value="high">High</option>
        </SelectField>
        <TextInput {...form.field('due')} type="date" />
      </div>
      <div className="grid g2 fields">
        <div className="field"><label>Teams (each member gets the task)</label><MemberPicker users={tOpts} value={form.values.teamIds} onChange={(m) => form.set('teamIds', m)} empty="No teams available." /></div>
        <div className="field"><label>People (pick as many as needed)</label><MemberPicker users={uOpts} value={form.values.assignees} onChange={(m) => form.set('assignees', m)} empty="No employees available." /></div>
      </div>
      {supField(users, form.values.supervisors, (m) => form.set('supervisors', m), noSup)}
      <TextArea {...form.field('description')} placeholder="What needs to be done, links, acceptance criteria…" />
    </FormCard>
  );
}

// Edits one published task. `group` is how many copies were assigned together (one per person).
export function TaskEditForm({ act, task, users, teams, projects = [], group = 1, onDone, noSup }) {
  const form = useForm(SCHEMAS.task, { title: task.title, description: task.description || '', priority: task.priority, due: task.due || '', projectId: task.projectId || '', assignee: task.assignee, status: task.status, supervisors: task.supervisors || [], allInGroup: false });
  const v = form.values, p = projects.find((x) => x.id === v.projectId), locked = task.sessions.length > 0;
  const uOpts = p ? users.filter((u) => projectPeople(p, teams).includes(u.id) || u.id === v.assignee) : users;
  const save = () => form.submit((x) => {
    const body = { id: task.id, title: x.title, description: x.description, priority: x.priority, due: x.due, projectId: x.projectId, allInGroup: x.allInGroup };
    if (x.assignee !== task.assignee) body.assignee = x.assignee;
    if (x.status !== task.status) body.status = x.status;
    const sup = x.supervisors.filter((id) => id !== x.assignee), old = task.supervisors || [];
    if (!noSup && (x.allInGroup || sup.length !== old.length || sup.some((id) => !old.includes(id)))) body.supervisors = sup;
    return sent(act('task/update', body, 'Task updated'), onDone);
  }, { resetOnSuccess: false });
  return (
    <FormCard title="Edit task" onSubmit={save} busy={form.busy} submitLabel="Save changes" onCancel={onDone}>
      <TextInput {...form.field('title')} />
      <div className="grid g2 fields">
        <SelectField label="Assigned to" value={v.assignee} onChange={(x) => form.set('assignee', x)} disabled={locked} hint={locked ? 'Time is already logged on this task, so it stays with this person.' : undefined}>
          {uOpts.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
        </SelectField>
        <SelectField label="Status" value={v.status} onChange={(x) => form.set('status', x)} hint={task.status === 'in_progress' && v.status !== 'in_progress' ? 'Saving stops the running timer.' : undefined}>
          {task.status === 'in_progress' && <option value="in_progress">In progress (running)</option>}
          <option value="todo" disabled={locked}>To do</option><option value="paused">Paused</option><option value="done">Done</option>
        </SelectField>
        <SelectField label="Project" value={v.projectId} onChange={(x) => form.set('projectId', x)}>
          <option value="">No project</option>
          {projects.filter((x) => x.status !== 'done' || x.id === v.projectId).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
        </SelectField>
        <SelectField label="Priority" value={v.priority} onChange={(x) => form.set('priority', x)}>
          <option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option>
        </SelectField>
        <TextInput {...form.field('due')} type="date" />
      </div>
      {supField(users.filter((u) => u.id !== v.assignee), v.supervisors, (m) => form.set('supervisors', m), noSup)}
      <TextArea {...form.field('description')} placeholder="What needs to be done, links, acceptance criteria…" />
      {group > 1 && <label className="row" style={{ gap: 8, margin: '0 0 14px', cursor: 'pointer' }}><input type="checkbox" style={{ width: 'auto', margin: 0 }} checked={v.allInGroup} onChange={(e) => form.set('allInGroup', e.target.checked)} />Also apply title, description, priority, due date and supervisors to the other {group - 1} {group === 2 ? 'person' : 'people'} who got this task</label>}
    </FormCard>
  );
}

export function LeaveEditForm({ act, leave, onDone }) {
  const form = useForm(SCHEMAS.leave, { from: leave.from, to: leave.to, reason: leave.reason, status: leave.status });
  const save = () => form.submit((v) => sent(act('leave/update', { id: leave.id, ...v }, 'Leave updated'), onDone), { resetOnSuccess: false });
  return (
    <FormCard title="Edit leave" onSubmit={save} busy={form.busy} submitLabel="Save changes" onCancel={onDone}>
      <div className="grid g3 fields">
        <TextInput {...form.field('from')} type="date" />
        <TextInput {...form.field('to')} type="date" min={form.values.from} />
        <SelectField label="Decision" value={form.values.status} onChange={(v) => form.set('status', v)}>{Object.entries(LSTATUS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</SelectField>
      </div>
      <TextArea {...form.field('reason')} />
    </FormCard>
  );
}

// `noDesc`: the database has no meetings.description column yet, so the field is switched off.
export function MeetingForm({ act, users, teams, now, meeting, onDone, noDesc }) {
  const m = meeting;
  const form = useForm(MEETING_FORM, m
    ? { title: m.title, description: m.description || '', at: localInput(m.at), duration: m.duration, link: m.link || '', teamId: m.teamId || '', attendees: m.attendees }
    : { title: '', description: '', at: '', duration: 30, link: '', teamId: '', attendees: [] });
  // Picking a team ticks its members, so the list shows exactly who will be invited.
  const pickTeam = (id) => { form.set('teamId', id); const t = teams.find((x) => x.id === id); if (t) form.set('attendees', [...new Set([...form.values.attendees, ...t.members])]); };
  const save = () => form.submit((v) => {
    const body = { title: v.title, description: noDesc ? '' : v.description, duration: Number(v.duration), link: v.link, teamId: v.teamId, attendees: v.attendees };
    if (!m || v.at !== localInput(m.at)) body.at = new Date(v.at).getTime();
    return sent(m ? act('meeting/update', { id: m.id, ...body }, 'Meeting updated — attendees notified') : act('meeting/create', body, 'Meeting scheduled — invites sent'), onDone);
  }, { resetOnSuccess: !m });
  return (
    <FormCard title={m ? 'Edit meeting' : 'Schedule a meeting'} onSubmit={save} busy={form.busy} submitLabel={m ? 'Save & notify' : 'Schedule & notify'} onCancel={m && onDone}>
      <TextInput {...form.field('title')} placeholder="Weekly sync" />
      <div className="grid g2 fields">
        <TextInput {...form.field('at')} type="datetime-local" min={localInput(now)} />
        <TextInput label="Duration (min)" type="number" min="5" max="480" step="5" value={form.values.duration} onChange={(v) => form.set('duration', v)} />
      </div>
      <TextArea {...form.field('description')} placeholder={noDesc ? 'Not available yet: the database needs updating' :'Agenda, what to prepare, notes…'} disabled={noDesc} />
      <TextInput {...form.field('link')} type="url" placeholder="https://meet.google.com/…" />
      <SelectField label="Invite a team" value={form.values.teamId} onChange={pickTeam}>
        <option value="">No team</option>
        {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
      </SelectField>
      <div className="field">
        <label>{m ? 'Attendees' : '…and/or pick people'}</label>
        <MemberPicker users={users} value={form.values.attendees} onChange={(a) => form.set('attendees', a)} search={!!m} />
      </div>
    </FormCard>
  );
}

export function AnnouncementForm({ act, teams, item, onDone }) {
  const form = useForm(SCHEMAS.announcement, item ? { title: item.title, body: item.body, teamId: item.teamId || '' } : { title: '', body: '', teamId: '' });
  const save = () => form.submit((v) => sent(item ? act('announce/update', { id: item.id, ...v }, 'Announcement updated') : act('announce/create', v, 'Announcement published'), onDone), { resetOnSuccess: !item });
  return (
    <FormCard title={item ? 'Edit announcement' : 'New announcement'} onSubmit={save} busy={form.busy} submitLabel={item ? 'Save changes' : 'Publish'} busyLabel={item ? 'Saving…' : 'Publishing…'} onCancel={item && onDone}>
      <TextInput {...form.field('title')} placeholder="Office closed on Friday" />
      <TextArea {...form.field('body')} minRows={4} maxRows={12} placeholder="Share the details with your team…" />
      <SelectField label="Audience" value={form.values.teamId} onChange={(v) => form.set('teamId', v)}>
        <option value="">Everyone</option>
        {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
      </SelectField>
    </FormCard>
  );
}
