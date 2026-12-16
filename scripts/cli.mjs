// Small helpers shared by the CLI scripts in this folder.
import { stdin, stdout } from 'node:process';
import { hashPassword, isPasswordHash } from '../lib/password.mjs';
import { passwordProblem } from '../lib/password-policy.mjs';

const args = process.argv.slice(2);

// Reads `--name value` from the command line, or null.
export function arg(name) {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] ?? null : null;
}

export function exitWith(message) {
  console.error('\n' + message);
  process.exit(1);
}

// Same limits the app enforces (see lib/validation.js).
export const EMAIL_MAX = 40;
export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 64; // keep in step with LIMITS.passwordMax in lib/validation.js
// The admin account can change everything, so its password must be longer than an employee's.
export const ADMIN_PASSWORD_MIN = 12;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function checkEmail(email) {
  if (!EMAIL_RE.test(email)) exitWith('That email address does not look valid.');
  if (email.length > EMAIL_MAX) exitWith(`Email must be at most ${EMAIL_MAX} characters.`);
  return email.toLowerCase();
}

// Prompts for input without echoing it to the terminal.
export function askHidden(prompt) {
  return new Promise((resolve) => {
    stdout.write(prompt);
    stdin.resume();
    stdin.setRawMode?.(true);
    stdin.setEncoding('utf8');
    let value = '';
    const cleanup = () => {
      stdin.setRawMode?.(false);
      stdin.pause();
      stdin.off('data', onData);
    };
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n' || ch === '\u0004') {
          cleanup(); stdout.write('\n'); resolve(value);
          return;
        }
        if (ch === '\u0003') {
          cleanup(); stdout.write('\n'); process.exit(1);
        }
        if (ch === '\u007f' || ch === '\b') value = value.slice(0, -1);
        else if (ch >= ' ') value += ch;
      }
    };
    stdin.on('data', onData);
  });
}

// Returns a password hash to store, from (in order) a ready-made hash,
// a plaintext password in the environment, or an interactive prompt.
// Defaults are the admin account's (ADMIN_PASSWORD_MIN); the DGM script passes its own.
export async function resolvePasswordHash({ password = '', passwordHash = '', prompt, email = '', name = 'admin', min = ADMIN_PASSWORD_MIN, hashVar = 'ADMIN_PASSWORD_HASH' }) {
  if (passwordHash) {
    if (!isPasswordHash(passwordHash)) exitWith(`${hashVar} must be a scrypt hash or a 64-character SHA-256 hex string.`);
    return passwordHash;
  }
  if (!password) {
    password = await askHidden(prompt);
    const confirm = await askHidden('Confirm password: ');
    if (password !== confirm) exitWith('Passwords do not match.');
  }
  if (password.length < min) exitWith(`Use at least ${min} characters for the ${name} password.`);
  if (password.length > PASSWORD_MAX) exitWith(`Use at most ${PASSWORD_MAX} characters.`);
  const problem = passwordProblem(password, { email, name });
  if (problem) exitWith(problem + '.');
  return hashPassword(password);
}
