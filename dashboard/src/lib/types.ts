export interface SnapshotMeta {
  slot: number;
  timestamp: string;
  durationMs: number;
  rpcUrl: string;
  programId: string;
  idlVersion: string;
  deterministic: boolean;
}

export interface SnapshotSummary {
  totalPositions: number;
  totalOiUsd: number;
  liquidatablePositions: number;
  liquidatableExposureUsd: number;
  liqWithin1Pct: { count: number; exposureUsd: number };
  liqWithin5Pct: { count: number; exposureUsd: number };
  highestLeverage: {
    value: number;
    address: string;
    side: string;
    sizeUsd: number;
  } | null;
  highestUtilization: { custody: string; utilization: number } | null;
  highestBorrowRate: { custody: string; ratePerHour: number } | null;
}

export interface LiquidationBucket {
  label: string;
  positionCount: number;
  exposureUsd: number;
}

export interface LeverageBucket {
  label: string;
  positionCount: number;
  oiUsd: number;
  oiPct: number;
}

export interface CustodyUtilization {
  symbol: string;
  utilization: number;
  optimalUtilization: number;
  currentRatePerHour: number;
  maxLeverage: number;
  locked: string;
  owned: string;
  distanceToOptimal: number;
  forecastRate: number;
  forecastUtil: number;
}

export interface RpcHealth {
  status: "OK" | "DEGRADED";
  callCount: number;
  errorRate: number;
  fetchConsistency: number;
  staleOracles: number;
}

export interface DataReport {
  poolsFetched: number;
  poolsFailed: number;
  custodiesFetched: number;
  custodiesFailed: number;
  marketsFetched: number;
  marketsFailed: number;
  oraclesFetched: number;
  oraclesFailed: number;
  positionsFetched: number;
  positionsAssessed: number;
  positionsSkipped: number;
  skipReasons: Record<string, number>;
  staleOracles: number;
  dataIntegrityCounts: Record<string, number>;
  decodeSuccessRate: number;
  memoryUsage: {
    heapUsed: number;
    heapTotal: number;
    rss: number;
  };
}

export interface PositionData {
  address: string;
  owner: string;
  side: string;
  symbol: string;
  dataIntegrity: string;
  sizeUsd: number;
  collateralUsd: number;
  entryPrice: string;
  currentPrice: string;
  exitPrice: string;
  profitUsd: number;
  lossUsd: number;
  interestUsd: number;
  marginUsd: number;
  leverageBps: number;
  leverageHuman: number;
  maxLeverageBps: number;
  maxLeverageHuman: number;
  isLiquidatable: boolean;
  distanceToLiqPct: number;
  liquidationPrice: string;
  marketAddress: string;
  raw: Record<string, any> | null;
  targetOracle: Record<string, any> | null;
  collateralOracle: Record<string, any> | null;
  custodyParams: Record<string, any> | null;
  borrowState: Record<string, any> | null;
}

export interface Snapshot {
  meta: SnapshotMeta;
  summary: SnapshotSummary;
  liquidationDensity: LiquidationBucket[];
  leverageDistribution: LeverageBucket[];
  custodyUtilization: CustodyUtilization[];
  rpcHealth: RpcHealth;
  dataReport: DataReport;
  positions: PositionData[];
}
