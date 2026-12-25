export default function DashboardLoading() {
  return (
    <div className="space-y-4 animate-pulse" aria-busy="true" aria-label="Loading workspace view">
      {/* Content-only skeleton (Sidebar & Top Header stay mounted) */}
      <div className="flex items-center justify-between gap-3">
        <div className="h-5 w-44 rounded-lg bg-zinc-900 border border-zinc-800/80" />
        <div className="h-5 w-24 rounded-lg bg-zinc-900/80 border border-zinc-800/70" />
      </div>

      {/* KPI Row Skeleton */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {[...Array(4)].map((_, i) => (
          <div
            key={i}
            className="h-24 rounded-2xl bg-zinc-900/75 border border-zinc-800/80 p-4 space-y-2"
          >
            <div className="h-3 w-20 rounded bg-zinc-800" />
            <div className="h-7 w-16 rounded-lg bg-zinc-800/90" />
          </div>
        ))}
      </div>

      {/* Content Cards Skeleton */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {[...Array(2)].map((_, i) => (
          <div
            key={i}
            className="h-64 rounded-2xl bg-zinc-900/60 border border-zinc-800/80"
          />
        ))}
      </div>
    </div>
  );
}
