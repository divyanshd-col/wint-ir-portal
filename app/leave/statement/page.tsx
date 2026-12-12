import StatementScreen from '@/components/hrms/leave/StatementScreen';

export default async function StatementPage({ searchParams }: { searchParams: Promise<{ userId?: string }> }) {
  const { userId } = await searchParams;
  return <StatementScreen userId={userId && /^\d{1,9}$/.test(userId) ? Number(userId) : null} />;
}
