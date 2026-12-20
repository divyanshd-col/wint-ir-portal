import type { Metadata } from 'next';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/auth';
import { Geist_Mono, Inter, Newsreader } from 'next/font/google';
import './globals.css';
import './topbar.css';
import './dark-theme.css';
import Providers from '@/components/Providers';
import TopBar from '@/components/shell/TopBar';

const inter = Inter({ subsets: ['latin'], variable: '--font-inter' });
// Card numbers/titles (serif) and card labels (mono)
const serif = Newsreader({ subsets: ['latin'], variable: '--font-newsreader' });
const mono = Geist_Mono({ subsets: ['latin'], variable: '--font-geist-mono' });

export const metadata: Metadata = {
  title: 'Wint Wealth – IR Portal',
  description: 'Investor Relations knowledge base and Q&A portal',
  applicationName: 'Wint IR Portal',
  openGraph: {
    title: 'Wint Wealth – IR Portal',
    description: 'Investor Relations knowledge base and Q&A portal',
    siteName: 'Wint IR Portal',
    type: 'website',
  },
  twitter: {
    card: 'summary',
    title: 'Wint Wealth – IR Portal',
    description: 'Investor Relations knowledge base and Q&A portal',
  },
  robots: { index: false, follow: false }, // internal tool — keep out of search
};

export const viewport = {
  colorScheme: 'light dark' as const,
  themeColor: '#1f7a4d',
};

export default async function RootLayout({ children, modal }: { children: React.ReactNode; modal?: React.ReactNode }) {
  // The sidebar depends on the session. Read it here so the sidebar is in the first HTML of a refresh.
  const session = await getServerSession(authOptions);
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* Set the theme before first paint (saved choice, else the OS setting) so there is no light flash in dark mode. */}
        <script dangerouslySetInnerHTML={{ __html: "try{var t=localStorage.getItem('wint_theme')||(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light');document.documentElement.dataset.theme=t}catch(e){}" }} />
      </head>
      <body className={`${inter.variable} ${serif.variable} ${mono.variable} font-sans antialiased`} suppressHydrationWarning>
        <Providers session={session}>
          <TopBar />
          {children}
          {modal}
        </Providers>
      </body>
    </html>
  );
}
