import { NextResponse } from 'next/server';

// Strict, nonce-based Content-Security-Policy for every page (Next.js "proxy", formerly middleware).
// Each response gets a fresh random nonce; Next.js reads it from the request's CSP header and puts
// it on its own scripts. With 'strict-dynamic', a script runs only if it carries the nonce or was
// loaded by one that did, so injected markup can never execute, even if a bug lets some through.
// Styles keep 'unsafe-inline' because React style={{...}} attributes need it (they cannot run code).
// API responses get their own locked-down policy in next.config.js.
export function proxy(request) {
  const nonce = Buffer.from(crypto.randomUUID()).toString('base64');
  const dev = process.env.NODE_ENV === 'development';
  const csp = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' data: blob:",
    `connect-src 'self'${dev ? ' ws: wss:' : ''}`,
    "worker-src 'none'",
    "manifest-src 'self'",
    "media-src 'none'",
    "frame-src 'none'",
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "object-src 'none'",
    ...(dev ? [] : ['upgrade-insecure-requests']),
  ].join('; ');

  const headers = new Headers(request.headers);
  headers.set('x-nonce', nonce);
  headers.set('Content-Security-Policy', csp);
  const res = NextResponse.next({ request: { headers } });
  res.headers.set('Content-Security-Policy', csp);
  return res;
}

export const config = {
  matcher: [
    {
      // Pages only: not the API, build assets or public files.
      source: '/((?!api|_next/static|_next/image|favicon.ico|logo.jpeg).*)',
      missing: [
        { type: 'header', key: 'next-router-prefetch' },
        { type: 'header', key: 'purpose', value: 'prefetch' },
      ],
    },
  ],
};
