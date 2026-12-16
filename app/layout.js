import { connection } from 'next/server';
import { cookies } from 'next/headers';
import './globals.css';
export const metadata = { title: 'FutureGen Flow', description: 'Project management & time tracking', icons: { icon: '/logo.jpeg', apple: '/logo.jpeg' } };
// Theme comes from the `theme` cookie that ThemeToggle (lib/client.js) writes; dark is the default.
// Rendering it on the server means no flash of the wrong theme and no inline script for the CSP to block.
const themeOf = async () => ((await cookies()).get('theme')?.value === 'light' ? 'light' : 'dark');
export async function generateViewport() {
  return { width: 'device-width', initialScale: 1, viewportFit: 'cover', themeColor: (await themeOf()) === 'light' ? '#EEEEEE' : '#060A1C' };
}
// Pages render per request so each one carries the fresh CSP nonce from proxy.js (a page built
// ahead of time would have no nonce, and the strict policy would block its scripts).
export default async function RootLayout({ children }) { await connection(); return <html lang="en" data-theme={await themeOf()}><body>{children}</body></html>; }
