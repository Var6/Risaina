import type { Metadata, Viewport } from 'next';
import { Fraunces, Inter } from 'next/font/google';
import { siteUrl } from '@/lib/site';
import './globals.css';

const fraunces = Fraunces({
  subsets: ['latin'],
  style: ['normal', 'italic'],
  axes: ['opsz'],
  variable: '--font-serif',
  display: 'swap',
});

const inter = Inter({
  subsets: ['latin'],
  variable: '--font-sans',
  display: 'swap',
});

const DESCRIPTION =
  'A private app for two people who love each other and live apart. Chat, touch pings, widgets, a shared calendar, Wake together and an SOS that rings even on silent.';

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl()),
  title: { default: 'Risaina: always a little closer', template: '%s · Risaina' },
  description: DESCRIPTION,
  applicationName: 'Risaina',
  openGraph: {
    type: 'website',
    siteName: 'Risaina',
    title: 'Risaina: always a little closer',
    description: 'A private space for two: chat, touch pings, widgets, a shared calendar and an SOS alarm.',
    images: [{ url: '/assets/og-image.jpg', width: 1024, height: 500, alt: 'Risaina' }],
  },
  twitter: { card: 'summary_large_image' },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#1B111B' },
    { media: '(prefers-color-scheme: dark)', color: '#1B111B' },
  ],
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${fraunces.variable} ${inter.variable}`}>
      <body>{children}</body>
    </html>
  );
}
