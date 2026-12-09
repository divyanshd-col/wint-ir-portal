import ApplyBehalfScreen from '@/components/hrms/leave/ApplyBehalfScreen';

export default async function ApplyBehalfPage({ searchParams }: { searchParams: Promise<{ person?: string }> }) {
  const { person } = await searchParams;
  return <ApplyBehalfScreen person={person && /^\d{1,9}$/.test(person) ? Number(person) : null} />;
}
