export function Skeleton({ className = "", style }: { className?: string; style?: React.CSSProperties }) {
  return <div className={`skeleton ${className}`} style={style} />;
}

export function CardSkeleton() {
  return (
    <div className="bg-surface-1 border border-border rounded-card p-4">
      <Skeleton className="h-3 w-20 mb-3" />
      <Skeleton className="h-6 w-28" />
    </div>
  );
}

export function ChartSkeleton() {
  return (
    <div className="bg-surface-1 border border-border rounded-card p-4">
      <Skeleton className="h-4 w-40 mb-4" />
      <div className="flex items-end gap-2 h-48">
        {[40, 65, 85, 50, 30, 70].map((h, i) => (
          <Skeleton key={i} className="flex-1" style={{ height: `${h}%` }} />
        ))}
      </div>
    </div>
  );
}

export function TableSkeleton() {
  return (
    <div className="bg-surface-1 border border-border rounded-card p-4">
      <Skeleton className="h-4 w-48 mb-4" />
      {Array.from({ length: 6 }).map((_, i) => (
        <Skeleton key={i} className="h-8 w-full mb-2" />
      ))}
    </div>
  );
}
