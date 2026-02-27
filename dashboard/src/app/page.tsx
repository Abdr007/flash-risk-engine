"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import dynamic from "next/dynamic";
import Header from "@/components/Header";
import GlobalSummary from "@/components/GlobalSummary";
import TracePanel from "@/components/TracePanel";
import DataReport from "@/components/DataReport";
import { CardSkeleton, ChartSkeleton, TableSkeleton } from "@/components/Skeleton";
import type { Snapshot } from "@/lib/types";

const LiquidationDensityChart = dynamic(
  () => import("@/components/LiquidationDensityChart"),
  { ssr: false, loading: () => <ChartSkeleton /> }
);
const LeverageDistributionChart = dynamic(
  () => import("@/components/LeverageDistributionChart"),
  { ssr: false, loading: () => <ChartSkeleton /> }
);
const CustodyTable = dynamic(
  () => import("@/components/CustodyTable"),
  { ssr: false, loading: () => <TableSkeleton /> }
);

export default function DashboardPage() {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const scrollRef = useRef<number>(0);

  const fetchData = useCallback(async (isRefresh = false) => {
    if (isRefresh) {
      scrollRef.current = window.scrollY;
      setRefreshing(true);
    } else {
      setLoading(true);
    }

    try {
      const res = await fetch("/api/snapshot");
      if (!res.ok) {
        const err = await res.json();
        setError(err.message || "Failed to load snapshot");
        if (!isRefresh) setSnapshot(null);
      } else {
        const data = await res.json();
        setSnapshot(data);
        setError(null);
      }
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
      if (isRefresh) {
        requestAnimationFrame(() => {
          window.scrollTo(0, scrollRef.current);
        });
      }
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  if (loading && !snapshot) {
    return (
      <>
        <Header meta={null} rpcHealth={null} />
        <main className="max-w-[1440px] mx-auto px-4 pt-14 pb-8 space-y-6">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {Array.from({ length: 8 }).map((_, i) => (
              <CardSkeleton key={i} />
            ))}
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <ChartSkeleton />
            <ChartSkeleton />
          </div>
          <TableSkeleton />
        </main>
      </>
    );
  }

  if (error && !snapshot) {
    return (
      <>
        <Header meta={null} rpcHealth={null} />
        <main className="max-w-[1440px] mx-auto px-4 pt-14 pb-8">
          <div className="bg-surface-1 border border-border rounded-card p-6 mt-8">
            <div className="text-text-secondary text-sm mb-2">
              No snapshot data available
            </div>
            <div className="text-text-muted text-xs mb-4">{error}</div>
            <div className="text-text-muted text-xs">
              Generate a snapshot from the project root:
            </div>
            <pre className="mt-2 bg-surface-2 border border-border rounded px-3 py-2 text-xs text-text-primary font-mono">
              npm run snapshot
            </pre>
          </div>
        </main>
      </>
    );
  }

  if (!snapshot) return null;

  return (
    <>
      <Header meta={snapshot.meta} rpcHealth={snapshot.rpcHealth} />
      <main className="max-w-[1440px] mx-auto px-4 pt-14 pb-8 space-y-6">
        {/* Refresh bar */}
        <div className="flex items-center justify-between pt-2">
          <div className="text-text-muted text-[10px] tabular-nums">
            Snapshot: {snapshot.meta.durationMs.toLocaleString()}ms &middot; {snapshot.summary.totalPositions} positions
          </div>
          <button
            onClick={() => fetchData(true)}
            disabled={refreshing}
            className="px-3 py-1 bg-surface-2 border border-border rounded text-[10px] text-text-secondary transition-all duration-hover ease-in-out hover:bg-surface-3 hover:text-text-primary active:scale-95 active:duration-press disabled:opacity-40 disabled:pointer-events-none"
          >
            {refreshing ? "Refreshing..." : "Refresh"}
          </button>
        </div>

        {/* Section 1: Global Summary */}
        <GlobalSummary summary={snapshot.summary} />

        {/* Section 2 & 3: Charts — fixed height prevents CLS */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <LiquidationDensityChart data={snapshot.liquidationDensity} />
          <LeverageDistributionChart data={snapshot.leverageDistribution} />
        </div>

        {/* Section 4: Custody Table */}
        <CustodyTable data={snapshot.custodyUtilization} />

        {/* Section 5: Trace Panel */}
        <TracePanel />

        {/* Section 6: Data Report */}
        <DataReport
          meta={snapshot.meta}
          rpcHealth={snapshot.rpcHealth}
          dataReport={snapshot.dataReport}
        />

        {/* Footer */}
        <footer className="text-text-muted text-[10px] text-center py-4 border-t border-border-subtle">
          Flash Risk Engine &middot; Independent on-chain risk intelligence &middot; Not affiliated with Flash Trade
        </footer>
      </main>
    </>
  );
}
