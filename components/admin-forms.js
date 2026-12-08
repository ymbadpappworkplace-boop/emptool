'use client';
// Forms on the admin screens. Limits and messages come from lib/validation.js.
import { FormCard, MemberPicker, SelectField, TextArea, TextInput, useForm } from '@/components/form';
import { SCHEMAS } from '@/lib/validation';
import { localInput } from '@/lib/client';

export const TEAM_COLORS = ['#8B7BFF', '#FF6FB5', '#2EE59D', '#4CC9F0', '#FFB547', '#FF6B81'];

// Extra fields that only exist in the UI (the API derives them differently).
const TASK_FORM = { ...SCHEMAS.task, target: { label: 'Assign to', required: true } };
const MEETING_FORM = { ...SCHEMAS.meeting, at: { label: 'Date & time', required: true } };

export function EmployeeForm({ act }) {
  const form = useForm(SCHEMAS.employeeCreate, { name: '', email: '', password: '' });
  const save = () => form.submit((v) => act('employee/create', v, 'Employee created'));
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

export function TeamForm({ act, users }) {
  const form = useForm(SCHEMAS.team, { name: '', color: TEAM_COLORS[0], members: [] });
  const save = () => form.submit((v) => act('team/create', v, 'Team created'));
  return (
    <FormCard title="New team" onSubmit={save} busy={form.busy} submitLabel="Create team">
      <TextInput {...form.field('name')} placeholder="Design team" />
      <div className="field">
        <label>Color</label>
        <div className="swatches">
          {TEAM_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              className={'swatch' + (form.values.color === c ? ' on' : '')}
              style={{ background: c }}
              aria-label={`Team color ${c}`}
              aria-pressed={form.values.color === c}
              onClick={() => form.set('color', c)}
            />
          ))}
        </div>
      </div>
      <div className="field">
        <label>Members</label>
        <MemberPicker users={users} value={form.values.members} onChange={(m) => form.set('members', m)} />
      </div>
    </FormCard>
  );
}

export function TaskForm({ act, users, teams }) {
  const form = useForm(TASK_FORM, { title: '', description: '', target: '', priority: 'medium', due: '' });
  const save = () => form.submit((v) => {
    const [kind, id] = v.target.split(':');
    return act('task/create', {
      title: v.title, description: v.description, priority: v.priority, due: v.due,
      assignee: kind === 'u' ? id : '', teamId: kind === 't' ? id : '',
    }, 'Task assigned');
  });
  return (
    <FormCard title="New task" onSubmit={save} busy={form.busy} submitLabel="Assign task">
      <div className="grid g2 fields">
        <TextInput {...form.field('title')} placeholder="Design the onboarding screens" />
        <SelectField {...form.field('target')}>
          <option value="">Choose…</option>
          <optgroup label="Teams (each member gets the task)">
            {teams.map((t) => <option key={t.id} value={'t:' + t.id}>{t.name}</option>)}
          </optgroup>
          <optgroup label="People">
            {users.map((u) => <option key={u.id} value={'u:' + u.id}>{u.name}</option>)}
          </optgroup>
        </SelectField>
        <SelectField label="Priority" value={form.values.priority} onChange={(v) => form.set('priority', v)}>
          <option value="low">Low</option>
          <option value="medium">Medium</option>
          <option value="high">High</option>
        </SelectField>
        <TextInput {...form.field('due')} type="date" />
      </div>
      <TextArea {...form.field('description')} placeholder="What needs to be done, links, acceptance criteria…" />
    </FormCard>
  );
}

export function MeetingForm({ act, users, teams, now }) {
  const empty = { title: '', at: '', duration: 30, link: '', teamId: '', attendees: [] };
  const form = useForm(MEETING_FORM, empty);
  const save = () => form.submit((v) => act('meeting/create', { ...v, at: new Date(v.at).getTime() }, 'Meeting scheduled — invites sent'));
  return (
    <FormCard title="Schedule a meeting" onSubmit={save} busy={form.busy} submitLabel="Schedule & notify">
      <TextInput {...form.field('title')} placeholder="Weekly sync" />
      <div className="grid g2 fields">
        <TextInput {...form.field('at')} type="datetime-local" min={localInput(now)} />
        <TextInput label="Duration (min)" type="number" min="5" max="480" step="5" value={form.values.duration} onChange={(v) => form.set('duration', v)} />
      </div>
      <TextInput {...form.field('link')} type="url" placeholder="https://meet.google.com/…" />
      <SelectField label="Invite a team" value={form.values.teamId} onChange={(v) => form.set('teamId', v)}>
        <option value="">No team</option>
        {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
      </SelectField>
      <div className="field">
        <label>…and/or pick people</label>
        <MemberPicker users={users} value={form.values.attendees} onChange={(a) => form.set('attendees', a)} />
      </div>
    </FormCard>
  );
}

export function AnnouncementForm({ act, teams }) {
  const form = useForm(SCHEMAS.announcement, { title: '', body: '', teamId: '' });
  const save = () => form.submit((v) => act('announce/create', v, 'Announcement published'));
  return (
    <FormCard title="New announcement" onSubmit={save} busy={form.busy} submitLabel="Publish" busyLabel="Publishing…">
      <TextInput {...form.field('title')} placeholder="Office closed on Friday" />
      <TextArea {...form.field('body')} minRows={4} maxRows={12} placeholder="Share the details with your team…" />
      <SelectField label="Audience" value={form.values.teamId} onChange={(v) => form.set('teamId', v)}>
        <option value="">Everyone</option>
        {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
      </SelectField>
    </FormCard>
  );
}
