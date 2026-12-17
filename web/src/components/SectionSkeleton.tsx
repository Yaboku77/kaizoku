export function SectionSkeleton({
  count = 10,
  mode = 'grid',
}: {
  count?: number;
  mode?: 'grid' | 'rail';
}) {
  return (
    <div
      className={
        mode === 'grid'
          ? 'home-episode-grid'
          : 'flex gap-4 overflow-hidden'
      }
    >
      {Array.from({ length: count }).map((_, idx) => (
        <div
          key={idx}
          className={
            mode === 'rail'
              ? 'w-[min(34vw,9rem)] sm:w-44 lg:w-48 shrink-0 flex flex-col gap-2'
              : 'w-full flex flex-col gap-2'
          }
        >
          <div className="skeleton aspect-[2/3] w-full rounded-[var(--tv-radius-control)]" />
          <div className="flex gap-1.5">
            <div className="skeleton h-4 w-12 rounded-full" />
            <div className="skeleton h-4 w-14 rounded-full" />
          </div>
          <div className="skeleton h-4 w-4/5 rounded-md" />
        </div>
      ))}
    </div>
  );
}
