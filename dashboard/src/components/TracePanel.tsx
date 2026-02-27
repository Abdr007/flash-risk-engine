"use client";

import { useState, useCallback } from "react";
import { PositionData } from "@/lib/types";

export default function TracePanel() {
  const [address, setAddress] = useState("");
  const [data, setData] = useState<PositionData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);

  const handleFetch = useCallback(async () => {
    if (!address.trim()) return;
    setLoading(true);
    setError(null);

    try {
      const res = await fetch(`/api/trace?position=${address.trim()}`);
      if (!res.ok) {
        const err = await res.json();
        setError(err.message || err.error || "Not found");
        setData(null);
      } else {
        const d = await res.json();
        setData(d);
      }
    } catch (e: any) {
      setError(e.message);
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [address]);

  return (
    <section className="bg-surface-1 border border-border rounded-card overflow-hidden">
      <button
        onClick={() => setOpen(!open)}
        className="w-full px-4 py-3 flex items-center justify-between text-left transition-colors duration-hover ease-in-out hover:bg-surface-2 active:scale-[0.998] active:duration-press"
        aria-expanded={open}
      >
        <h2 className="text-text-secondary text-xs uppercase tracking-wider">
          Position Trace
        </h2>
        <span
          className="text-text-muted text-xs transition-transform duration-200 ease-in-out"
          style={{ transform: open ? "rotate(180deg)" : "rotate(0deg)" }}
        >
          &#x25BC;
        </span>
      </button>

      <div className="trace-content" data-open={open}>
        <div>
          <div className="px-4 pb-4 border-t border-border-subtle">
            <div className="flex gap-2 mt-3">
              <input
                type="text"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && handleFetch()}
                placeholder="Position address..."
                className="flex-1 bg-surface-2 border border-border rounded px-3 py-1.5 text-xs text-text-primary placeholder:text-text-muted outline-none focus-visible:border-accent-blue/50 transition-colors duration-hover ease-in-out font-mono"
              />
              <button
                onClick={handleFetch}
                disabled={loading || !address.trim()}
                className="px-4 py-1.5 bg-surface-3 border border-border rounded text-xs text-text-secondary transition-all duration-hover ease-in-out hover:bg-surface-2 hover:text-text-primary active:scale-95 active:duration-press disabled:opacity-40 disabled:pointer-events-none"
              >
                {loading ? "..." : "Trace"}
              </button>
            </div>

            {error && (
              <div className="mt-3 text-xs text-accent-amber">{error}</div>
            )}

            {loading && !data && (
              <div className="mt-4 space-y-2">
                {Array.from({ length: 8 }).map((_, i) => (
                  <div key={i} className="skeleton h-4 w-full" />
                ))}
              </div>
            )}

            {data && (
              <div className="mt-4 space-y-4">
                <TraceSection title="Computed Values">
                  <Row label="Side" value={data.side} />
                  <Row label="Symbol" value={data.symbol} />
                  <Row label="Data Integrity" value={data.dataIntegrity} />
                  <Row label="Size (USD)" value={`$${data.sizeUsd.toFixed(2)}`} />
                  <Row label="Collateral (USD)" value={`$${data.collateralUsd.toFixed(2)}`} />
                  <Row label="Margin (USD)" value={`$${data.marginUsd.toFixed(2)}`} />
                  <Row label="Leverage" value={`${data.leverageHuman.toFixed(2)}x`} />
                  <Row label="Leverage (BPS)" value={data.leverageBps.toLocaleString()} />
                  <Row label="Max Leverage" value={`${data.maxLeverageHuman}x`} />
                  <Row label="Max Leverage (BPS)" value={data.maxLeverageBps.toLocaleString()} />
                  <Row label="Liquidatable" value={data.isLiquidatable ? "YES" : "NO"} highlight={data.isLiquidatable} />
                  <Row label="Liquidation Price" value={data.liquidationPrice} mono />
                  <Row label="Distance to Liq" value={`${data.distanceToLiqPct.toFixed(4)}%`} />
                  <Row label="Entry Price" value={data.entryPrice} mono />
                  <Row label="Current Price" value={data.currentPrice} mono />
                  <Row label="Exit Price" value={data.exitPrice} mono />
                  <Row label="Profit (USD)" value={`$${data.profitUsd.toFixed(2)}`} />
                  <Row label="Loss (USD)" value={`$${data.lossUsd.toFixed(2)}`} />
                  <Row label="Interest (USD)" value={`$${data.interestUsd.toFixed(2)}`} />
                </TraceSection>

                {data.raw && (
                  <TraceSection title="Raw Position Fields">
                    {Object.entries(data.raw).map(([k, v]) => (
                      <Row key={k} label={k} value={String(v)} mono />
                    ))}
                  </TraceSection>
                )}

                {data.targetOracle && (
                  <TraceSection title="Target Oracle">
                    {Object.entries(data.targetOracle).map(([k, v]) => (
                      <Row key={k} label={k} value={String(v)} mono />
                    ))}
                  </TraceSection>
                )}

                {data.collateralOracle && (
                  <TraceSection title="Collateral Oracle">
                    {Object.entries(data.collateralOracle).map(([k, v]) => (
                      <Row key={k} label={k} value={String(v)} mono />
                    ))}
                  </TraceSection>
                )}

                {data.custodyParams && (
                  <TraceSection title="Custody Parameters">
                    {Object.entries(data.custodyParams).map(([k, v]) => (
                      <Row key={k} label={k} value={String(v)} mono />
                    ))}
                  </TraceSection>
                )}

                {data.borrowState && (
                  <TraceSection title="Borrow State">
                    {Object.entries(data.borrowState).map(([k, v]) => (
                      <Row key={k} label={k} value={String(v)} mono />
                    ))}
                  </TraceSection>
                )}

                <div className="pt-2 text-text-muted text-[10px]">
                  Position: {data.address}
                </div>
                <div className="text-text-muted text-[10px]">
                  Owner: {data.owner}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

function TraceSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="text-text-secondary text-[10px] uppercase tracking-wider mb-1.5 border-b border-border-subtle pb-1">
        {title}
      </div>
      <div className="space-y-0.5">{children}</div>
    </div>
  );
}

function Row({
  label,
  value,
  mono,
  highlight,
}: {
  label: string;
  value: string;
  mono?: boolean;
  highlight?: boolean;
}) {
  return (
    <div className="flex justify-between text-xs py-0.5">
      <span className="text-text-muted">{label}</span>
      <span
        className={`${mono ? "font-mono text-[11px]" : ""} ${
          highlight ? "text-accent-red" : "text-text-primary"
        } tabular-nums`}
      >
        {value}
      </span>
    </div>
  );
}
