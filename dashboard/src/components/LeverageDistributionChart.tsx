"use client";

import { memo } from "react";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  Cell,
} from "recharts";
import { LeverageBucket } from "@/lib/types";

interface Props {
  data: LeverageBucket[];
}

const barColor = "#d29922";

function CustomTooltip({ active, payload }: any) {
  if (!active || !payload?.[0]) return null;
  const d = payload[0].payload;
  return (
    <div className="bg-surface-2 border border-border rounded px-3 py-2 text-xs">
      <div className="text-text-primary font-medium">{d.label}</div>
      <div className="text-text-secondary mt-1">
        {d.positionCount} positions
      </div>
      <div className="text-text-secondary">
        ${d.oiUsd.toLocaleString(undefined, { maximumFractionDigits: 0 })} OI
      </div>
      <div className="text-text-secondary">{d.oiPct.toFixed(1)}% of total</div>
    </div>
  );
}

function LeverageDistributionChartInner({ data }: Props) {
  return (
    <section className="bg-surface-1 border border-border rounded-card p-4">
      <h2 className="text-text-secondary text-xs uppercase tracking-wider mb-4">
        Leverage Distribution
      </h2>
      <div className="h-56">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart
            data={data}
            margin={{ top: 4, right: 4, bottom: 0, left: 0 }}
          >
            <XAxis
              dataKey="label"
              tick={{ fill: "#6e7681", fontSize: 11 }}
              axisLine={{ stroke: "#2a2f38" }}
              tickLine={false}
            />
            <YAxis
              tick={{ fill: "#6e7681", fontSize: 11 }}
              axisLine={false}
              tickLine={false}
              width={36}
            />
            <Tooltip
              content={<CustomTooltip />}
              cursor={{ fill: "#21262d" }}
            />
            <Bar dataKey="positionCount" radius={[2, 2, 0, 0]} isAnimationActive={false}>
              {data.map((_, i) => (
                <Cell key={i} fill={barColor} fillOpacity={0.8} />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
      <div className="text-text-muted text-[10px] mt-2 text-right tabular-nums">
        Total: {data.reduce((s, b) => s + b.positionCount, 0)} positions
      </div>
    </section>
  );
}

export default memo(LeverageDistributionChartInner);
