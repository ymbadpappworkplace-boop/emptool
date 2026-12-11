import './globals.css';
export const metadata = { title: 'FutureGen Flow', description: 'Project management & time tracking', icons: { icon: '/logo.jpeg', apple: '/logo.jpeg' } };
export const viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover', themeColor: '#060A1C' };
export default function RootLayout({ children }) { return <html lang="en"><body>{children}</body></html>; }
