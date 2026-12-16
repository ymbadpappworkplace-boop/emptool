// Password strength rules shared by the browser forms, the API and the CLI scripts.
// No Node imports here: lib/validation.js loads this in the browser too.
// Follows NIST SP 800-63B: no composition rules, but known-bad passwords are refused.

const COMMON = new Set([
  'password', 'password1', 'password12', 'password123', 'passw0rd', 'p@ssw0rd', 'p@ssword', 'p@ssword1',
  '12345678', '123456789', '1234567890', '0123456789', '87654321', '11111111', '00000000', '12341234', '11223344',
  'qwertyui', 'qwertyuiop', 'qwerty123', 'qwerty12', '1q2w3e4r', '1q2w3e4r5t', 'q1w2e3r4', 'zaq12wsx', 'asdfghjk',
  'asdfghjkl', 'zxcvbnm1', 'iloveyou', 'iloveyou1', 'sunshine', 'princess', 'football', 'baseball', 'welcome1',
  'welcome123', 'letmein1', 'letmein123', 'admin123', 'admin1234', 'administrator', 'changeme', 'changeme1',
  'trustno1', 'superman', 'whatever', 'starwars', 'computer', 'michelle', 'jennifer', 'dragon12', 'monkey12',
  'abc12345', 'abcd1234', 'abcdefgh', 'aa123456', 'secret123', 'master12', 'login123', 'test1234', 'default1',
  'employee', 'employee1', 'futuregen', 'futuregen1', 'futuregen123',
]);

// Returns a problem description, or null when the password is acceptable.
// `context` holds values the password must not be built from (email, name).
export function passwordProblem(password, context = {}) {
  const p = String(password || '');
  const lower = p.toLowerCase();
  if (/^(.)\1+$/.test(p)) return 'Password cannot be one repeated character';
  if (COMMON.has(lower)) return 'That password is too common. Choose something harder to guess';
  const local = String(context.email || '').toLowerCase().split('@')[0];
  if (local.length >= 4 && lower.includes(local)) return 'Password cannot contain your email name';
  const name = String(context.name || '').toLowerCase().replace(/\s+/g, '');
  if (name.length >= 4 && lower.replace(/\s+/g, '').includes(name)) return 'Password cannot contain your name';
  return null;
}
