import { DM_Mono, Lora } from 'next/font/google';
import localFont from 'next/font/local';

// The prototype's design system uses these three (it loaded them from Google Fonts, which the portal's CSP blocks), so they are
// self-hosted here through next/font. Inter is the portal's own and is picked up from --font-inter.
const lora = Lora({ subsets: ['latin'], weight: ['400', '500', '600', '700'], variable: '--font-lora', display: 'swap' });
const spaceGrotesk = localFont({
  src: './fonts/space-grotesk-latin.woff2',
  weight: '400 700',
  variable: '--font-space-grotesk',
  display: 'swap',
});
const dmMono = DM_Mono({ subsets: ['latin'], weight: ['400', '500'], variable: '--font-dm-mono', display: 'swap' });

export const hrmsFontClass = `${lora.variable} ${spaceGrotesk.variable} ${dmMono.variable}`;
