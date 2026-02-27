"use client";

import { memo } from "react";
import { SnapshotMeta, RpcHealth, DataReport as DataReportType } from "@/lib/types";

interface Props {
  meta: SnapshotMeta;
  rpcHealth: RpcHealth;
  dataReport: DataReportType;
}

function formatBytes(bytes: number): string {
  if (bytes >= 1_073_741_824) return `${(bytes / 1_073_741_824).toFixed(1)} GB`;
  if (bytes >= 1_048_576) return `${(bytes / 1_048_576).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

function DataReportInner({ meta, rpcHealth, dataReport }: Props) {
  return (
    <section className="bg-surface-1 border border-border rounded-card p-4">
      <h2 className="text-text-secondary text-xs uppercase tracking-wider mb-4">
        Data Report
      </h2>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-x-8 gap-y-3 text-xs">
        <Item label="Snapshot Slot" value={meta.slot.toLocaleString()} />
        <Item label="Duration" value={`${meta.durationMs.toLocaleString()}ms`} />
        <Item label="Program ID" value={meta.programId.slice(0, 12) + "..."} mono />
        <Item label="IDL Version" value={meta.idlVersion} />

        <Item label="RPC Calls" value={rpcHealth.callCount.toString()} />
        <Item label="Error Rate" value={`${rpcHealth.errorRate.toFixed(2)}%`} />
        <Item label="Stale Oracles" value={rpcHealth.staleOracles.toString()} />
        <Item label="Fetch Consistency" value={`${rpcHealth.fetchConsistency.toFixed(1)}%`} />

        <Item label="Pools" value={`${dataReport.poolsFetched}/${dataReport.poolsFetched + dataReport.poolsFailed}`} />
        <Item label="Custodies" value={`${dataReport.custodiesFetched}/${dataReport.custodiesFetched + dataReport.custodiesFailed}`} />
        <Item label="Markets" value={`${dataReport.marketsFetched}/${dataReport.marketsFetched + dataReport.marketsFailed}`} />
        <Item label="Oracles" value={`${dataReport.oraclesFetched}/${dataReport.oraclesFetched + dataReport.oraclesFailed}`} />

        <Item label="Positions Fetched" value={dataReport.positionsFetched.toLocaleString()} />
        <Item label="Positions Assessed" value={dataReport.positionsAssessed.toString()} />
        <Item label="Positions Skipped" value={dataReport.positionsSkipped.toLocaleString()} />
        <Item label="Decode Rate" value={`${dataReport.decodeSuccessRate.toFixed(1)}%`} />
      </div>

      <div className="mt-4 pt-3 border-t border-border-subtle">
        <div className="text-text-muted text-[10px] uppercase tracking-wider mb-2">
          Skip Reasons
        </div>
        <div className="grid grid-cols-3 md:grid-cols-6 gap-x-4 gap-y-1 text-xs">
          {Object.entries(dataReport.skipReasons).map(([k, v]) => (
            <div key={k} className="flex justify-between">
              <span className="text-text-muted">{k}</span>
              <span className="text-text-secondary tabular-nums">{v.toLocaleString()}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="mt-3 pt-3 border-t border-border-subtle">
        <div className="text-text-muted text-[10px] uppercase tracking-wider mb-2">
          Data Integrity
        </div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-x-4 gap-y-1 text-xs">
          {Object.entries(dataReport.dataIntegrityCounts).map(([k, v]) => (
            <div key={k} className="flex justify-between">
              <span className="text-text-muted">{k}</span>
              <span className="text-text-secondary tabular-nums">{v}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="mt-3 pt-3 border-t border-border-subtle">
        <div className="text-text-muted text-[10px] uppercase tracking-wider mb-2">
          Memory Usage
        </div>
        <div className="grid grid-cols-3 gap-x-4 text-xs">
          <Item label="Heap Used" value={formatBytes(dataReport.memoryUsage.heapUsed)} />
          <Item label="Heap Total" value={formatBytes(dataReport.memoryUsage.heapTotal)} />
          <Item label="RSS" value={formatBytes(dataReport.memoryUsage.rss)} />
        </div>
      </div>
    </section>
  );
}

function Item({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex justify-between">
      <span className="text-text-muted">{label}</span>
      <span className={`text-text-primary tabular-nums ${mono ? "font-mono text-[11px]" : ""}`}>
        {value}
      </span>
    </div>
  );
}

export default memo(DataReportInner);
