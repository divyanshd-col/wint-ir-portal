import TeamScreen from '@/components/hrms/leave/TeamScreen';

export default async function TeamPage({ searchParams }: { searchParams: Promise<{ person?: string }> }) {
  const { person } = await searchParams;
  return <TeamScreen person={person && /^\d{1,9}$/.test(person) ? Number(person) : null} />;
}
