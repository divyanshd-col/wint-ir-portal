import Skeleton from '@/components/shell/Skeleton';
// min-height is about the size of the loaded popup, so it does not jump when the content arrives.
export default function Loading() {
  return <div className="min-h-[660px] p-8 text-sm"><Skeleton /></div>;
}
