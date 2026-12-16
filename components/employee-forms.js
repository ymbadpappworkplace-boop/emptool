'use client';
// Forms on the employee screens. Limits and messages come from lib/validation.js.
import { useState } from 'react';
import { FormCard, SelectField, TextArea, TextInput, useForm } from '@/components/form';
import { SCHEMAS } from '@/lib/validation';
import { localInput, ymd } from '@/lib/client';

const REMINDER_FORM = { ...SCHEMAS.reminder, at: { label: 'When', required: true } };

export function ReportForm({ act, tasks }) {
  const form = useForm(SCHEMAS.report, { title: '', text: '', taskId: '' });
  const save = () => form.submit((v) => act('report/create', v, 'Report sent'));
  return (
    <FormCard onSubmit={save} busy={form.busy} submitLabel="Send report" busyLabel="Sending…">
      <SelectField label="Related task" required={false} value={form.values.taskId} onChange={(v) => form.set('taskId', v)}>
        <option value="">General update</option>
        {tasks.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
      </SelectField>
      <TextInput {...form.field('title')} placeholder="Login screen finished" />
      <TextArea {...form.field('text')} minRows={4} maxRows={12} placeholder="Finished the login screen, fixed two bugs…" />
    </FormCard>
  );
}

export function LeaveForm({ act, now }) {
  const form = useForm(SCHEMAS.leave, { from: '', to: '', reason: '' });
  const save = () => form.submit((v) => {
    if (v.to < v.from) {
      form.setErrors({ to: 'End date must be on or after the start date' });
      return false;
    }
    return act('leave/create', v, 'Leave request sent');
  });
  const today = ymd(now);
  return (
    <FormCard onSubmit={save} busy={form.busy} submitLabel="Submit request" busyLabel="Sending…">
      <div className="grid g2 fields">
        <TextInput {...form.field('from')} type="date" min={today} />
        <TextInput {...form.field('to')} type="date" min={form.values.from || today} />
      </div>
      <TextArea {...form.field('reason')} placeholder="Family event, medical appointment…" />
    </FormCard>
  );
}

export function ReminderForm({ act, now }) {
  const form = useForm(REMINDER_FORM, { text: '', at: '' });
  const save = () => form.submit((v) => act('reminder/create', { text: v.text, at: new Date(v.at).getTime() }, 'Reminder set'));
  const presets = [
    ['In 15 min', () => now + 15 * 6e4],
    ['In 1 hour', () => now + 60 * 6e4],
    ['Tomorrow 9am', () => new Date(now + 864e5).setHours(9, 0, 0, 0)],
  ];
  return (
    <FormCard title="New reminder" onSubmit={save} busy={form.busy} submitLabel="Set reminder">
      <TextInput {...form.field('text')} label="What should I remind you about?" placeholder="Send the design files to Nimal" />
      <TextInput {...form.field('at')} type="datetime-local" min={localInput(now)} />
      <div className="row wrap" style={{ marginBottom: 14 }}>
        {presets.map(([label, at]) => (
          <button key={label} type="button" className="btn ghost sm" onClick={() => form.set('at', localInput(at()))}>{label}</button>
        ))}
      </div>
    </FormCard>
  );
}

// "Pause at 4:45": schedules an automatic pause on a task (e.g. before the office closes).
// Module-level on purpose: the page re-renders every tick and would reset a nested component.
export function HoldControl({ task, act, now }) {
  const [v, setV] = useState('');
  const at = () => { const [h, m] = v.split(':').map(Number), d = new Date(now); d.setHours(h, m, 0, 0); return d.getTime(); };
  if (task.pauseAt) return (
    <span className="row" style={{ gap: 6 }}>
      <span className="tag" style={{ '--c': '#FFB547' }}>Pauses at {new Date(task.pauseAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
      <button type="button" className="btn ghost sm" onClick={() => act('task/hold', { id: task.id }, 'Scheduled pause cancelled')}>Cancel</button>
    </span>
  );
  return (
    <span className="row" style={{ gap: 6 }}>
      <input type="time" value={v} onChange={(e) => setV(e.target.value)} aria-label="Pause this task at" style={{ width: 118, padding: '6px 10px', margin: 0 }} />
      <button type="button" className="btn ghost sm" disabled={!v} onClick={() => act('task/hold', { id: task.id, at: at() }, 'Pause scheduled').then((ok) => ok && setV(''))}>Pause at</button>
    </span>
  );
}
