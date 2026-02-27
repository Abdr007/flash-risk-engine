"use client";

import { memo } from "react";
import { SnapshotSummary } from "@/lib/types";
import SummaryCard from "./SummaryCard";

function formatUsd(n: number): string {
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(2)}K`;
  return `$${n.toFixed(2)}`;
}

interface Props {
  summary: SnapshotSummary;
}

function GlobalSummaryInner({ summary }: Props) {
  return (
    <section>
      <h2 className="text-text-secondary text-xs uppercase tracking-wider mb-3">
        Global Summary
      </h2>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <SummaryCard
          label="Total Open Interest"
          value={formatUsd(summary.totalOiUsd)}
        />
        <SummaryCard
          label="Active Positions"
          value={summary.totalPositions.toLocaleString()}
        />
        <SummaryCard
          label="Liquidatable Now"
          value={summary.liquidatablePositions.toString()}
          sub={formatUsd(summary.liquidatableExposureUsd)}
        />
        <SummaryCard
          label="Within 1%"
          value={summary.liqWithin1Pct.count.toString()}
          sub={formatUsd(summary.liqWithin1Pct.exposureUsd)}
        />
        <SummaryCard
          label="Within 5%"
          value={summary.liqWithin5Pct.count.toString()}
          sub={formatUsd(summary.liqWithin5Pct.exposureUsd)}
        />
        <SummaryCard
          label="Highest Leverage"
          value={
            summary.highestLeverage
              ? `${summary.highestLeverage.value.toFixed(2)}x`
              : "—"
          }
          sub={
            summary.highestLeverage
              ? `${summary.highestLeverage.side} ${formatUsd(summary.highestLeverage.sizeUsd)}`
              : undefined
          }
        />
        <SummaryCard
          label="Highest Utilization"
          value={
            summary.highestUtilization
              ? `${summary.highestUtilization.utilization.toFixed(1)}%`
              : "—"
          }
          sub={summary.highestUtilization?.custody}
        />
        <SummaryCard
          label="Highest Borrow Rate"
          value={
            summary.highestBorrowRate
              ? `${summary.highestBorrowRate.ratePerHour.toFixed(4)}%/h`
              : "—"
          }
          sub={summary.highestBorrowRate?.custody}
        />
      </div>
    </section>
  );
}

export default memo(GlobalSummaryInner);
