"use client";

interface SummaryCardProps {
  label: string;
  value: string;
  sub?: string;
}

export default function SummaryCard({ label, value, sub }: SummaryCardProps) {
  return (
    <div className="bg-surface-1 border border-border rounded-card p-4 transition-colors duration-hover hover:border-border/80">
      <div className="text-text-muted text-xs mb-1.5">{label}</div>
      <div className="text-text-primary text-lg font-medium tabular-nums">
        {value}
      </div>
      {sub && (
        <div className="text-text-muted text-xs mt-1 tabular-nums">{sub}</div>
      )}
    </div>
  );
}
