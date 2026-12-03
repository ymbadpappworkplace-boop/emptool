import fs from 'fs'; import path from 'path'; import crypto from 'crypto';
const file = path.join(process.cwd(), 'data', 'db.json');
export const hash = (p) => crypto.createHash('sha256').update(p).digest('hex');
export const uid = () => crypto.randomBytes(5).toString('hex');
export function load() {
  if (!fs.existsSync(file)) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const d = { users: [{ id: 'u_admin', name: 'Admin', email: 'admin@futuregen.com', password: hash('admin123'), role: 'admin', lastSeen: 0, createdAt: Date.now() }], tasks: [], breaks: [], reports: [], leaves: [], teams: [], reminders: [], announcements: [], meetings: [], notifs: [] };
    fs.writeFileSync(file, JSON.stringify(d, null, 2)); return d;
  }
  const d = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const k of ['teams', 'reminders', 'announcements', 'meetings', 'notifs']) d[k] ||= [];
  return d;
}
export const save = (d) => fs.writeFileSync(file, JSON.stringify(d, null, 2));
const SECRET = process.env.AUTH_SECRET || 'futuregen-dev-secret-change-me';
const sig = (v) => crypto.createHmac('sha256', SECRET).update(v).digest('hex');
export const makeToken = (id) => `${id}.${sig(id)}`;
export function userFromToken(d, t) {
  if (!t) return null; const [id, s] = t.split('.');
  if (!id || s !== sig(id)) return null;
  return d.users.find((u) => u.id === id) || null;
}
