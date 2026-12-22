import { redirect } from 'next/navigation';

// Old launcher address: "/" picks the right landing page.
export default function HomePage() {
  redirect('/');
}
