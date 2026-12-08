import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import {
  db, must, uid, hash, makeToken, userFromToken,
  pub, mapTask, mapBreak, mapReport, mapLeave, mapTeam,
  mapAnnouncement, mapMeeting, mapReminder, mapNotif,
} from '@/lib/db';

export const dynamic = 'force-dynamic';
const IDLE_MS = 10 * 60 * 1000;
const err = (m, s = 400) => NextResponse.json({ error: m }, { status: s });
const AVATAR_RE = /^data:image\/(?:png|jpe?g|webp|gif);base64,[a-z0-9+/=]+$/i;
function avatarError(v) {
  if (v === undefined || v === null || v === '') return null;
  const s = String(v);
  if (s.length > 400_000) return 'That image is too large — try a smaller photo';
  if (AVATAR_RE.test(s)) return null;
  if (/^https?:\/\/\S+$/i.test(s) && s.length <= 2048) return null;
  return 'Unsupported image format';
}

async function admins() {
  const rows = await must(db().from('users').select('id').eq('role', 'admin'));
  return rows.map((u) => u.id);
}

async function notify(ids, kind, title, body) {
  const rows = [...new Set(ids)].map((id) => ({
    id: uid(), user_id: id, kind, title, body, created_at: Date.now(), read: false,
  }));
  if (rows.length) await must(db().from('notifs').insert(rows));
}

async function closeSessions(userId, at) {
  const tasks = await must(db().from('tasks').select('id,sessions').eq('assignee', userId).eq('status', 'in_progress'));
  for (const t of tasks) {
    const sessions = (t.sessions || []).map((s) => (!s.e ? { ...s, e: Math.max(s.s, at) } : s));
    await must(db().from('tasks').update({ sessions }).eq('id', t.id));
  }
}

async function closeBreaks(userId, at) {
  await must(db().from('breaks').update({ e: at }).eq('user_id', userId).is('e', null));
}

// Auto-pause a running task as idle (time counted only up to `since`)
async function applyIdle(u, since, now) {
  const t = await must(db().from('tasks').select('*').eq('assignee', u.id).eq('status', 'in_progress').limit(1).maybeSingle());
  if (!t) return false;
  await closeSessions(u.id, since);
  await must(db().from('tasks').update({ status: 'paused' }).eq('id', t.id));
  await must(db().from('breaks').insert({ id: uid(), user_id: u.id, type: 'idle', task_id: t.id, s: since, e: null }));
  await notify(await admins(), 'idle', `${u.name} went idle`, `No activity for ${Math.round((now - since) / 60000)} min while working on “${t.title}”. Timer paused.`);
  await notify([u.id], 'idle', 'Timer paused — you were idle', 'No activity for 10+ minutes without a break. Resume when you’re back.');
  return true;
}

async function sweep(now) {
  const sb = db();
  // tab closed / laptop asleep
  const users = await must(sb.from('users').select('*').eq('role', 'employee').gt('last_seen', 0));
  for (const u of users) if (now - Number(u.last_seen) > IDLE_MS) await applyIdle(u, Number(u.last_seen), now);

  const dueReminders = await must(sb.from('reminders').select('*').eq('fired', false).lte('remind_at', now));
  for (const r of dueReminders) {
    await must(sb.from('reminders').update({ fired: true }).eq('id', r.id));
    await notify([r.user_id], 'reminder', 'Reminder', r.text);
  }

  const soonMeetings = await must(sb.from('meetings').select('*').eq('soon', false).lt('meet_at', now + 10 * 60000).gt('meet_at', now - 60000));
  for (const m of soonMeetings) {
    await must(sb.from('meetings').update({ soon: true }).eq('id', m.id));
    await notify(m.attendees, 'meeting', 'Meeting starting soon', `${m.title} at ${new Date(Number(m.meet_at)).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`);
  }
}

async function handle(req, { params }) {
  try {
    const route = params.r.join('/');
    const sb = db();
    const now = Date.now();
    const body = req.method === 'POST' ? await req.json().catch(() => ({})) : {};

    if (route === 'login') {
      const email = String(body.email || '').trim().toLowerCase();
      const u = await must(sb.from('users').select('*').eq('email', email).maybeSingle());
      if (!u || u.password !== hash(String(body.password || ''))) return err('Wrong email or password', 401);
      await must(sb.from('users').update({ last_seen: now }).eq('id', u.id));
      const res = NextResponse.json({ user: pub({ ...u, last_seen: now }) });
      res.cookies.set('sid', makeToken(u.id), { httpOnly: true, sameSite: 'lax', path: '/', maxAge: 604800 });
      return res;
    }

    const me = await userFromToken(cookies().get('sid')?.value);
    if (route === 'logout') {
      if (me) await must(sb.from('users').update({ last_seen: 0 }).eq('id', me.id));
      const res = NextResponse.json({ ok: true }); res.cookies.delete('sid'); return res;
    }
    if (!me) return err('Not signed in', 401);
    const admin = me.role === 'admin';

    if (route === 'state') {
      await must(sb.from('users').update({ last_seen: now }).eq('id', me.id));
      me.last_seen = now;
      await sweep(now);
      const notifs = (await must(sb.from('notifs').select('*').eq('user_id', me.id).order('created_at', { ascending: false }).limit(40))).map(mapNotif);
      if (admin) {
        const [users, tasks, breaks, reports, leaves, teams, announcements, meetings] = await Promise.all([
          must(sb.from('users').select('*').neq('role', 'admin')),
          must(sb.from('tasks').select('*')),
          must(sb.from('breaks').select('*')),
          must(sb.from('reports').select('*')),
          must(sb.from('leaves').select('*')),
          must(sb.from('teams').select('*')),
          must(sb.from('announcements').select('*')),
          must(sb.from('meetings').select('*')),
        ]);
        return NextResponse.json({
          me: pub(me), now, notifs, users: users.map(pub), tasks: tasks.map(mapTask), breaks: breaks.map(mapBreak),
          reports: reports.map(mapReport), leaves: leaves.map(mapLeave), teams: teams.map(mapTeam),
          announcements: announcements.map(mapAnnouncement), meetings: meetings.map(mapMeeting), reminders: [],
        });
      }
      const teams = await must(sb.from('teams').select('*').contains('members', [me.id]));
      const ids = [...new Set(teams.flatMap((t) => t.members || []))];
      const teamIds = new Set(teams.map((t) => t.id));
      const [users, tasks, breaks, reports, leaves, announcements, meetings, reminders] = await Promise.all([
        ids.length ? must(sb.from('users').select('*').in('id', ids)) : [],
        must(sb.from('tasks').select('*').eq('assignee', me.id)),
        must(sb.from('breaks').select('*').eq('user_id', me.id)),
        must(sb.from('reports').select('*').eq('user_id', me.id)),
        must(sb.from('leaves').select('*').eq('user_id', me.id)),
        must(sb.from('announcements').select('*')),
        must(sb.from('meetings').select('*').contains('attendees', [me.id])),
        must(sb.from('reminders').select('*').eq('user_id', me.id)),
      ]);
      return NextResponse.json({
        me: pub(me), now, notifs, teams: teams.map(mapTeam), users: users.map(pub),
        tasks: tasks.map(mapTask), breaks: breaks.map(mapBreak), reports: reports.map(mapReport), leaves: leaves.map(mapLeave),
        announcements: announcements.filter((a) => !a.team_id || teamIds.has(a.team_id)).map(mapAnnouncement),
        meetings: meetings.map(mapMeeting), reminders: reminders.map(mapReminder),
      });
    }

    if (route === 'notif/read') {
      let q = sb.from('notifs').update({ read: true }).eq('user_id', me.id);
      if (body.id) q = q.eq('id', body.id);
      await must(q);
      return NextResponse.json({ ok: true });
    }

    const mine = () => must(sb.from('tasks').select('*').eq('id', body.id).eq('assignee', me.id).maybeSingle());

    if (route === 'task/start') {
      const t = await mine(); if (!t) return err('Task not found', 404);
      if (t.status === 'done') return err('Task already finished');
      await closeSessions(me.id, now); await closeBreaks(me.id, now);
      await must(sb.from('tasks').update({ status: 'paused' }).eq('assignee', me.id).eq('status', 'in_progress'));
      const fresh = await must(sb.from('tasks').select('sessions,started_at').eq('id', t.id).maybeSingle());
      await must(sb.from('tasks').update({
        status: 'in_progress', started_at: fresh.started_at || now,
        sessions: [...(fresh.sessions || []), { s: now, e: null }],
      }).eq('id', t.id));
    } else if (route === 'task/break') {
      const t = await must(sb.from('tasks').select('*').eq('assignee', me.id).eq('status', 'in_progress').limit(1).maybeSingle());
      if (!t) return err('Start a task first');
      await closeSessions(me.id, now);
      await must(sb.from('tasks').update({ status: 'paused' }).eq('id', t.id));
      await must(sb.from('breaks').insert({ id: uid(), user_id: me.id, type: body.type === 'lunch' ? 'lunch' : 'break', task_id: t.id, s: now, e: null }));
    } else if (route === 'task/idle') {
      await applyIdle(me, Math.min(now, Math.max(Number(body.since) || now, now - 6 * 36e5)), now);
    } else if (route === 'task/resume') {
      const b = await must(sb.from('breaks').select('*').eq('user_id', me.id).is('e', null).order('s', { ascending: true }).limit(1).maybeSingle());
      if (!b) return err('You are not on a break');
      await must(sb.from('breaks').update({ e: now }).eq('id', b.id));
      if (b.task_id) {
        const t = await must(sb.from('tasks').select('*').eq('id', b.task_id).maybeSingle());
        if (t && t.status !== 'done') {
          await must(sb.from('tasks').update({
            status: 'in_progress',
            sessions: [...(t.sessions || []), { s: now, e: null }],
          }).eq('id', t.id));
        }
      }
    } else if (route === 'idle/convert') { // "I was actually on a break"
      const b = await must(sb.from('breaks').select('*').eq('user_id', me.id).eq('type', 'idle').order('s', { ascending: false }).limit(1).maybeSingle());
      if (b) await must(sb.from('breaks').update({ type: body.type === 'lunch' ? 'lunch' : 'break' }).eq('id', b.id));
    } else if (route === 'task/done') {
      const t = await mine(); if (!t) return err('Task not found', 404);
      await must(sb.from('tasks').update({
        sessions: (t.sessions || []).map((s) => (s.e ? s : { ...s, e: now })),
        status: 'done', done_at: now,
      }).eq('id', t.id));
      await closeBreaks(me.id, now);
      await notify(await admins(), 'task', `${me.name} finished a task`, t.title);
    } else if (route === 'report/create') {
      if (!String(body.text || '').trim()) return err('Write something first');
      await must(sb.from('reports').insert({ id: uid(), user_id: me.id, task_id: body.taskId || null, body: String(body.text).trim(), created_at: now }));
      await notify(await admins(), 'report', `${me.name} sent a daily report`, String(body.text).slice(0, 90));
    } else if (route === 'leave/create') {
      if (!body.reason || !body.from || !body.to) return err('Fill in reason and both dates');
      if (body.to < body.from) return err('End date is before start date');
      await must(sb.from('leaves').insert({ id: uid(), user_id: me.id, reason: String(body.reason).trim(), from_date: body.from, to_date: body.to, status: 'pending', created_at: now, decided_at: null }));
      await notify(await admins(), 'leave', `${me.name} requested leave`, `${body.from} → ${body.to}: ${body.reason}`);
    } else if (route === 'reminder/create') {
      if (!body.text || !body.at || body.at < now) return err('Add text and a time in the future');
      await must(sb.from('reminders').insert({ id: uid(), user_id: me.id, text: String(body.text).trim(), remind_at: Number(body.at), fired: false }));
    } else if (route === 'reminder/delete') {
      await must(sb.from('reminders').delete().eq('id', body.id).eq('user_id', me.id));
    } else if (route === 'profile/update') {
      const patch = {};
      if (body.name !== undefined) {
        if (!admin) return err('Only an admin can change your name', 403);
        const name = String(body.name || '').trim();
        if (!name) return err('Name is required');
        if (name.length > 80) return err('Name is too long');
        patch.name = name;
      }
      if (body.avatar !== undefined) {
        const avErr = avatarError(body.avatar);
        if (avErr) return err(avErr);
        patch.avatar = body.avatar ? String(body.avatar) : null;
      }
      if (!Object.keys(patch).length) return err('Nothing to update');
      await must(sb.from('users').update(patch).eq('id', me.id));
    } else if (!admin) return err('Forbidden', 403);
    else if (route === 'employee/create') {
      const email = String(body.email || '').trim().toLowerCase();
      if (!body.name || !email || !body.password) return err('Name, email and password are required');
      const existing = await must(sb.from('users').select('id').eq('email', email).maybeSingle());
      if (existing) return err('That email already exists');
      await must(sb.from('users').insert({ id: uid(), name: String(body.name).trim(), email, password: hash(String(body.password)), role: 'employee', last_seen: 0, created_at: now }));
    } else if (route === 'employee/update') {
      const u = await must(sb.from('users').select('*').eq('id', body.id).maybeSingle());
      if (!u) return err('Employee not found', 404);
      if (u.role === 'admin') return err('Admins edit their own profile');
      const name = String(body.name ?? u.name).trim();
      const email = String(body.email ?? u.email).trim().toLowerCase();
      if (!name) return err('Name is required');
      if (name.length > 80) return err('Name is too long');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return err('Enter a valid email');
      if (email !== u.email) {
        const dup = await must(sb.from('users').select('id').eq('email', email).maybeSingle());
        if (dup) return err('That email already exists');
      }
      const patch = { name, email };
      if (body.password) {
        if (String(body.password).length < 6) return err('Password must be at least 6 characters');
        patch.password = hash(String(body.password));
      }
      if (body.avatar !== undefined) {
        const avErr = avatarError(body.avatar);
        if (avErr) return err(avErr);
        patch.avatar = body.avatar ? String(body.avatar) : null;
      }
      await must(sb.from('users').update(patch).eq('id', u.id));
    } else if (route === 'employee/delete') {
      const teams = await must(sb.from('teams').select('id,members').contains('members', [body.id]));
      for (const t of teams) {
        await must(sb.from('teams').update({ members: (t.members || []).filter((m) => m !== body.id) }).eq('id', t.id));
      }
      await must(sb.from('tasks').delete().eq('assignee', body.id));
      await must(sb.from('breaks').delete().eq('user_id', body.id));
      await must(sb.from('users').delete().eq('id', body.id));
    } else if (route === 'team/create') {
      if (!body.name) return err('Team name is required');
      await must(sb.from('teams').insert({ id: uid(), name: String(body.name).trim(), color: body.color || '#8B7BFF', members: body.members || [], created_at: now }));
    } else if (route === 'team/members') {
      const t = await must(sb.from('teams').select('*').eq('id', body.id).maybeSingle());
      if (!t) return err('Team not found', 404);
      const next = body.members || [];
      const added = next.filter((m) => !(t.members || []).includes(m));
      await must(sb.from('teams').update({ members: next }).eq('id', t.id));
      await notify(added, 'team', `You joined ${t.name}`, 'Check your Team tab to see your teammates.');
    } else if (route === 'team/delete') {
      await must(sb.from('teams').delete().eq('id', body.id));
    } else if (route === 'task/create') {
      if (!body.title || (!body.assignee && !body.teamId)) return err('Title and an employee or team are required');
      const team = body.teamId ? await must(sb.from('teams').select('*').eq('id', body.teamId).maybeSingle()) : null;
      if (body.teamId && !team) return err('Team not found', 404);
      const targets = team ? team.members || [] : [body.assignee].filter(Boolean);
      if (!targets.length) return err('That team has no members yet');
      const gid = uid();
      const rows = targets.map((a) => ({
        id: uid(), group_id: gid, team_id: team?.id || null, title: String(body.title).trim(), description: body.description || '',
        assignee: a, priority: body.priority || 'medium', due: body.due || null, status: 'todo',
        created_at: now, started_at: null, done_at: null, sessions: [],
      }));
      await must(sb.from('tasks').insert(rows));
      await notify(targets, 'task', 'New task assigned', `${body.title}${team ? ' · team ' + team.name : ''}`);
    } else if (route === 'task/delete') {
      await must(sb.from('tasks').delete().eq('id', body.id));
    } else if (route === 'leave/decide') {
      const l = await must(sb.from('leaves').select('*').eq('id', body.id).maybeSingle());
      if (!l) return err('Not found', 404);
      const status = body.status === 'approved' ? 'approved' : 'rejected';
      await must(sb.from('leaves').update({ status, decided_at: now }).eq('id', l.id));
      await notify([l.user_id], 'leave', `Leave ${status}`, `${l.from_date} → ${l.to_date}`);
    } else if (route === 'announce/create') {
      if (!body.title) return err('Title is required');
      const team = body.teamId ? await must(sb.from('teams').select('*').eq('id', body.teamId).maybeSingle()) : null;
      await must(sb.from('announcements').insert({ id: uid(), title: String(body.title).trim(), body: body.body || '', team_id: team?.id || null, created_at: now }));
      const targets = team ? team.members || [] : (await must(sb.from('users').select('id').eq('role', 'employee'))).map((u) => u.id);
      await notify(targets, 'announce', body.title, String(body.body || '').slice(0, 100));
    } else if (route === 'announce/delete') {
      await must(sb.from('announcements').delete().eq('id', body.id));
    } else if (route === 'meeting/create') {
      const team = body.teamId ? await must(sb.from('teams').select('*').eq('id', body.teamId).maybeSingle()) : null;
      const attendees = [...new Set([...(body.attendees || []), ...(team ? team.members || [] : [])])];
      if (!body.title || !body.at || !attendees.length) return err('Title, time and at least one attendee or team are required');
      await must(sb.from('meetings').insert({
        id: uid(), title: String(body.title).trim(), meet_at: Number(body.at), duration: Number(body.duration) || 30,
        link: body.link || '', team_id: team?.id || null, attendees, created_at: now, soon: false,
      }));
      await notify(attendees, 'meeting', 'Meeting scheduled', `${body.title} · ${new Date(Number(body.at)).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}`);
    } else if (route === 'meeting/delete') {
      await must(sb.from('meetings').delete().eq('id', body.id));
    } else return err('Unknown action', 404);

    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error(e);
    const msg = e.message || '';
    if (/Could not find the 'avatar' column|column users\.avatar does not exist|avatar.*schema cache/i.test(msg)) {
      return err('The users.avatar column is missing. Run this in the Supabase SQL Editor: alter table public.users add column if not exists avatar text; notify pgrst, \'reload schema\'; Then try again.', 500);
    }
    return err(msg || 'Server error', 500);
  }
}
export { handle as GET, handle as POST };
