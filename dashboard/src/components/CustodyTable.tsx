"use client";

import { memo, useState, useMemo, useCallback } from "react";
import { CustodyUtilization } from "@/lib/types";

interface Props {
  data: CustodyUtilization[];
}

type SortKey = "symbol" | "utilization" | "currentRatePerHour" | "maxLeverage" | "distanceToOptimal";
type SortDir = "asc" | "desc";

function CustodyTableInner({ data }: Props) {
  const [sortKey, setSortKey] = useState<SortKey>("utilization");
  const [sortDir, setSortDir] = useState<SortDir>("desc");

  const sorted = useMemo(() => {
    return [...data].sort((a, b) => {
      const av = a[sortKey] as number | string;
      const bv = b[sortKey] as number | string;
      if (typeof av === "string") {
        return sortDir === "asc"
          ? (av as string).localeCompare(bv as string)
          : (bv as string).localeCompare(av as string);
      }
      return sortDir === "asc" ? (av as number) - (bv as number) : (bv as number) - (av as number);
    });
  }, [data, sortKey, sortDir]);

  const handleSort = useCallback((key: SortKey) => {
    setSortKey((prev) => {
      if (prev === key) {
        setSortDir((d) => (d === "asc" ? "desc" : "asc"));
        return prev;
      }
      setSortDir("desc");
      return key;
    });
  }, []);

  return (
    <section className="bg-surface-1 border border-border rounded-card overflow-hidden">
      <div className="px-4 pt-4 pb-2">
        <h2 className="text-text-secondary text-xs uppercase tracking-wider">
          Custody Utilization
        </h2>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-xs" style={{ tableLayout: "fixed" }}>
          <thead className="sticky top-0 bg-surface-1 border-b border-border z-10">
            <tr>
              <SortHeader label="Asset" k="symbol" activeKey={sortKey} dir={sortDir} onSort={handleSort} width="12%" />
              <SortHeader label="Utilization" k="utilization" activeKey={sortKey} dir={sortDir} onSort={handleSort} width="14%" />
              <th className="text-left px-3 py-2 text-text-muted text-xs font-normal" style={{ width: "12%" }}>
                Optimal
              </th>
              <SortHeader label="Rate/h" k="currentRatePerHour" activeKey={sortKey} dir={sortDir} onSort={handleSort} width="14%" />
              <SortHeader label="Max Leverage" k="maxLeverage" activeKey={sortKey} dir={sortDir} onSort={handleSort} width="14%" />
              <th className="text-left px-3 py-2 text-text-muted text-xs font-normal" style={{ width: "20%" }}>
                Locked / Owned
              </th>
              <SortHeader label="Distance" k="distanceToOptimal" activeKey={sortKey} dir={sortDir} onSort={handleSort} width="14%" />
            </tr>
          </thead>
          <tbody>
            {sorted.map((row) => {
              const overOptimal = row.utilization > row.optimalUtilization;
              return (
                <tr
                  key={row.symbol}
                  className={`border-b border-border-subtle transition-colors duration-hover ease-in-out hover:bg-surface-2 ${
                    overOptimal ? "bg-surface-2/50" : ""
                  }`}
                >
                  <td className="px-3 py-2.5 text-text-primary font-medium">
                    {row.symbol}
                  </td>
                  <td className="px-3 py-2.5 tabular-nums text-text-primary">
                    {row.utilization.toFixed(2)}%
                  </td>
                  <td className="px-3 py-2.5 tabular-nums text-text-secondary">
                    {row.optimalUtilization.toFixed(1)}%
                  </td>
                  <td className="px-3 py-2.5 tabular-nums text-text-primary">
                    {row.currentRatePerHour.toFixed(6)}%
                  </td>
                  <td className="px-3 py-2.5 tabular-nums text-text-secondary">
                    {row.maxLeverage}x
                  </td>
                  <td className="px-3 py-2.5 tabular-nums text-text-muted font-mono text-[11px]">
                    {BigInt(row.locked).toLocaleString()} / {BigInt(row.owned).toLocaleString()}
                  </td>
                  <td
                    className={`px-3 py-2.5 tabular-nums ${
                      overOptimal ? "text-accent-amber" : "text-text-secondary"
                    }`}
                  >
                    {row.distanceToOptimal > 0 ? "+" : ""}
                    {row.distanceToOptimal.toFixed(1)}pp
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function SortHeader({
  label,
  k,
  activeKey,
  dir,
  onSort,
  width,
}: {
  label: string;
  k: SortKey;
  activeKey: SortKey;
  dir: SortDir;
  onSort: (k: SortKey) => void;
  width: string;
}) {
  const active = activeKey === k;
  return (
    <th
      className="text-left px-3 py-2 text-text-muted text-xs font-normal cursor-pointer select-none transition-colors duration-hover ease-in-out hover:text-text-secondary"
      style={{ width }}
      onClick={() => onSort(k)}
      role="columnheader"
      aria-sort={active ? (dir === "asc" ? "ascending" : "descending") : "none"}
    >
      {label}
      {active && (
        <span className="ml-1 text-text-secondary">
          {dir === "asc" ? "\u2191" : "\u2193"}
        </span>
      )}
    </th>
  );
}

export default memo(CustodyTableInner);
