import { SnapshotMeta, RpcHealth } from "@/lib/types";

interface HeaderProps {
  meta: SnapshotMeta | null;
  rpcHealth: RpcHealth | null;
}

export default function Header({ meta, rpcHealth }: HeaderProps) {
  return (
    <header className="fixed top-0 left-0 right-0 z-50 bg-surface-0/95 backdrop-blur-sm border-b border-border">
      <div className="max-w-[1440px] mx-auto px-4 py-2 flex items-center justify-between">
        <div className="flex items-center gap-4">
          <h1 className="text-text-primary text-sm font-medium tracking-tight">
            Flash Risk Engine
          </h1>
          <span className="text-text-muted text-xs hidden sm:inline">
            Independent On-Chain Risk Intelligence
          </span>
        </div>

        <div className="flex items-center gap-4 text-xs">
          {meta && (
            <>
              <div className="text-text-muted tabular-nums hidden md:block">
                Slot{" "}
                <span className="text-text-secondary font-medium">
                  {meta.slot.toLocaleString()}
                </span>
              </div>
              <div className="text-text-muted tabular-nums hidden lg:block">
                {new Date(meta.timestamp).toISOString().replace("T", " ").slice(0, 19)} UTC
              </div>
              <span className="px-1.5 py-0.5 bg-surface-2 border border-border rounded text-text-secondary text-[10px] uppercase tracking-wider">
                Deterministic
              </span>
            </>
          )}
          {rpcHealth && (
            <>
              <div className="flex items-center gap-1.5">
                <div
                  className={`w-1.5 h-1.5 rounded-full ${
                    rpcHealth.status === "OK" ? "bg-accent-green" : "bg-accent-amber"
                  }`}
                />
                <span className="text-text-secondary">RPC {rpcHealth.status}</span>
              </div>
              <span className="text-text-muted tabular-nums hidden md:inline">
                Err {rpcHealth.errorRate.toFixed(1)}%
              </span>
              <span className="text-text-muted tabular-nums hidden md:inline">
                Fetch {rpcHealth.fetchConsistency.toFixed(1)}%
              </span>
            </>
          )}
        </div>
      </div>
    </header>
  );
}
