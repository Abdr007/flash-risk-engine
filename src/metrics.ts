/**
 * Flash Trade — Aggregated Risk Metrics
 *
 * Computes protocol-wide risk metrics from individual position assessments.
 * All computations are in-memory from live on-chain data.
 *
 * Metrics:
 *   1) Liquidation Density Map — exposure bucketed by % distance to liquidation
 *   2) Leverage Distribution  — OI distribution by leverage buckets
 *   3) Utilization Monitor    — per-custody utilization and borrow rate
 *   4) Borrow Rate Forecast   — projected rate under utilization shifts
 */

import BN from "bn.js";
import { PositionRisk, CustodyAccount } from "./types";
import {
  BPS_POWER,
  RATE_POWER,
  USD_DECIMALS,
  BORROW_RATE_PERIOD_SECS,
} from "./constants";
import { assertBorrowRateBound } from "./guards";

const ZERO = new BN(0);

// =============================================================================
// Format Helpers
// =============================================================================

/** Convert a BN in USD_DECIMALS (10^6) to a human-readable dollar string. */
export function formatUsd(amount: BN): string {
  if (amount.isZero()) return "$0.00";
  const whole = amount.div(new BN(10 ** USD_DECIMALS));
  const frac = amount.mod(new BN(10 ** USD_DECIMALS));
  const fracStr = frac.toString().padStart(USD_DECIMALS, "0").slice(0, 2);
  return `$${whole.toNumber().toLocaleString()}.${fracStr}`;
}

/** Convert leverage in BPS (10^4) to human-readable "Xx". */
export function formatLeverage(leverageBps: BN): string {
  // MAX_SAFE_INTEGER is used as a sentinel for zero-margin (infinite leverage) positions
  if (leverageBps.eq(new BN(Number.MAX_SAFE_INTEGER))) {
    return "∞x";
  }
  const x = leverageBps.toNumber() / BPS_POWER.toNumber();
  return `${x.toFixed(2)}x`;
}

// =============================================================================
// 1) Liquidation Density Map
// =============================================================================

export interface LiquidationBucket {
  label: string;
  maxDistancePct: number;
  positionCount: number;
  totalExposureUsd: BN;
}

/**
 * Bucket positions by their percentage distance to liquidation.
 * Buckets: within 0.5%, 1%, 2%, 5%, 10%, >10%
 */
export function buildLiquidationDensity(
  risks: PositionRisk[]
): LiquidationBucket[] {
  const bucketDefs = [
    { label: "< 0.5%", maxDistancePct: 0.5 },
    { label: "0.5-1%", maxDistancePct: 1.0 },
    { label: "1-2%", maxDistancePct: 2.0 },
    { label: "2-5%", maxDistancePct: 5.0 },
    { label: "5-10%", maxDistancePct: 10.0 },
    { label: "> 10%", maxDistancePct: Number.MAX_VALUE },
  ];

  const buckets: LiquidationBucket[] = bucketDefs.map((d) => ({
    ...d,
    positionCount: 0,
    totalExposureUsd: ZERO,
  }));

  for (const risk of risks) {
    if (risk.sizeUsd.isZero()) continue;
    const dist = risk.distanceToLiqPct;

    // Treat Infinity and NaN as very large (but less than MAX_VALUE) for bucketing
    const normalizedDist = (!isFinite(dist) || isNaN(dist)) ? 1e15 : dist;

    let prevMax = 0;
    for (const bucket of buckets) {
      if (normalizedDist >= prevMax && normalizedDist < bucket.maxDistancePct) {
        bucket.positionCount++;
        bucket.totalExposureUsd = bucket.totalExposureUsd.add(risk.sizeUsd);
        break;
      }
      prevMax = bucket.maxDistancePct;
    }
  }

  return buckets;
}

/**
 * Get total exposure within a given percentage distance to liquidation.
 */
export function getExposureWithinPct(
  risks: PositionRisk[],
  maxPct: number
): { count: number; exposureUsd: BN } {
  let count = 0;
  let exposureUsd = ZERO;

  for (const risk of risks) {
    if (risk.sizeUsd.isZero()) continue;
    if (risk.distanceToLiqPct <= maxPct) {
      count++;
      exposureUsd = exposureUsd.add(risk.sizeUsd);
    }
  }

  return { count, exposureUsd };
}

// =============================================================================
// 2) Leverage Distribution
// =============================================================================

export interface LeverageBucket {
  label: string;
  minLeverage: number; // in X (not BPS)
  maxLeverage: number; // in X
  positionCount: number;
  totalOiUsd: BN;
}

/**
 * Build a histogram of OI by leverage buckets.
 */
export function buildLeverageDistribution(
  risks: PositionRisk[]
): LeverageBucket[] {
  const bucketDefs = [
    { label: "< 1x", minLeverage: 0, maxLeverage: 1 },
    { label: "1-2x", minLeverage: 1, maxLeverage: 2 },
    { label: "2-5x", minLeverage: 2, maxLeverage: 5 },
    { label: "5-8x", minLeverage: 5, maxLeverage: 8 },
    { label: "8-12x", minLeverage: 8, maxLeverage: 12 },
    { label: "12-20x", minLeverage: 12, maxLeverage: 20 },
    { label: "20-50x", minLeverage: 20, maxLeverage: 50 },
    { label: "50x+", minLeverage: 50, maxLeverage: Number.MAX_VALUE },
  ];

  const buckets: LeverageBucket[] = bucketDefs.map((d) => ({
    ...d,
    positionCount: 0,
    totalOiUsd: ZERO,
  }));

  for (const risk of risks) {
    if (risk.sizeUsd.isZero()) continue;
    // Safe: leverage BPS values fit in Number. Sentinel MAX_SAFE_INTEGER maps to very high x.
    const leverageX = risk.currentLeverage.toNumber() / BPS_POWER.toNumber();

    for (const bucket of buckets) {
      if (leverageX >= bucket.minLeverage && leverageX < bucket.maxLeverage) {
        bucket.positionCount++;
        bucket.totalOiUsd = bucket.totalOiUsd.add(risk.sizeUsd);
        break;
      }
    }
  }

  return buckets;
}

// =============================================================================
// 3) Utilization Monitor
// =============================================================================

export interface UtilizationInfo {
  custodyAddress: string;
  symbol: string;
  locked: BN;
  owned: BN;
  utilization: number; // 0-100%
  currentRatePerHour: number; // percentage
  optimalUtilization: number; // percentage
  distanceToOptimal: number; // percentage points
  maxUtilization: number; // percentage
}

/**
 * Compute utilization metrics for a custody.
 *
 * Rust source: flash-perpetuals/programs/perpetuals/src/state/custody.rs
 *              → fn update_borrow_rate (utilization calculation)
 *
 * Formula:
 *   utilization = assets.locked / assets.owned
 *
 * Precision:
 *   Input:  assets.locked and assets.owned in native custody token units
 *           (e.g., lamports for SOL, satoshis for BTC — 10^custody.decimals)
 *   Output: utilization as percentage (0-100), rates as percentage per hour
 *
 * Note: On-chain, utilization is computed as locked × RATE_POWER / owned
 * (in RATE_DECIMALS precision). Here we compute it as a float percentage
 * for display purposes only.
 *
 * PRODUCTION DIVERGENCE: None — pure arithmetic on on-chain asset values.
 */
export function computeUtilization(
  custodyAddress: string,
  custody: CustodyAccount,
  symbol: string
): UtilizationInfo {
  const locked = custody.assets.locked;
  const owned = custody.assets.owned;

  let utilization = 0;
  if (!owned.isZero()) {
    // Safe BN division: locked * 10000 / owned gives basis points, then / 100 for %
    utilization =
      locked.mul(new BN(10000)).div(owned).toNumber() / 100;
  }

  const optimalUtil =
    custody.borrowRate.optimalUtilization.mul(new BN(10000)).div(RATE_POWER).toNumber() / 100;

  const currentRate =
    custody.borrowRateState.currentRate.mul(new BN(1000000)).div(RATE_POWER).toNumber() / 1000000 *
    100;

  const maxUtil =
    custody.pricing.maxUtilization / BPS_POWER.toNumber() * 100;

  return {
    custodyAddress,
    symbol,
    locked,
    owned,
    utilization,
    currentRatePerHour: currentRate,
    optimalUtilization: optimalUtil,
    distanceToOptimal: optimalUtil - utilization,
    maxUtilization: maxUtil,
  };
}

// =============================================================================
// 4) Borrow Rate Forecast
// =============================================================================

/**
 * Compute the borrow rate for a hypothetical utilization level.
 *
 * Rust source: flash-perpetuals/programs/perpetuals/src/state/custody.rs
 *              → fn update_borrow_rate
 *
 * Two-slope kinked model:
 *   if utilization < optimal_utilization:
 *     rate = base_rate + (utilization / optimal_utilization) × slope1
 *   else:
 *     rate = base_rate + slope1
 *            + ((utilization - optimal) / (RATE_POWER - optimal)) × slope2
 *
 * Precision:
 *   Input:  utilizationRateDecimal in RATE_DECIMALS (10^9), where RATE_POWER = 100%
 *   Output: borrow rate in RATE_DECIMALS (10^9) per hour
 *
 * The maximum possible rate is: base_rate + slope1 + slope2
 * (when utilization = 100% = RATE_POWER).
 *
 * Assumptions:
 *   - optimal_utilization > 0 (division by zero guarded).
 *   - If optimal_utilization >= RATE_POWER, only the below-kink formula is used.
 *
 * PRODUCTION DIVERGENCE: None expected — matches reference implementation exactly.
 */
export function computeBorrowRate(
  utilizationRateDecimal: BN, // in RATE_POWER precision (0 to RATE_POWER)
  custody: CustodyAccount
): BN {
  const params = custody.borrowRate;
  const optimal = params.optimalUtilization;

  if (optimal.isZero()) {
    return params.baseRate;
  }

  let variableRate: BN;

  if (
    utilizationRateDecimal.lt(optimal) ||
    optimal.gte(RATE_POWER)
  ) {
    // Below kink: rate = utilization / optimal * slope1
    variableRate = utilizationRateDecimal
      .mul(params.slope1)
      .div(optimal);
  } else {
    // Above kink: rate = slope1 + (util - optimal) / (1 - optimal) * slope2
    const excessUtil = utilizationRateDecimal.sub(optimal);
    const remainingCapacity = RATE_POWER.sub(optimal);

    if (remainingCapacity.isZero()) {
      variableRate = params.slope1.add(params.slope2);
    } else {
      variableRate = params.slope1.add(
        excessUtil.mul(params.slope2).div(remainingCapacity)
      );
    }
  }

  const rate = params.baseRate.add(variableRate);
  assertBorrowRateBound(rate, custody, "computeBorrowRate");
  return rate;
}

/**
 * Simulate a utilization shift and return the projected borrow rate.
 *
 * @param shiftPct — percentage points to shift utilization (e.g., +5 means +5%)
 */
export function forecastBorrowRate(
  custody: CustodyAccount,
  shiftPct: number
): { currentRate: number; projectedRate: number; utilizationAfter: number } {
  const locked = custody.assets.locked;
  const owned = custody.assets.owned;

  if (owned.isZero()) {
    return { currentRate: 0, projectedRate: 0, utilizationAfter: 0 };
  }

  // Current utilization in RATE_POWER precision
  const currentUtil = locked.mul(RATE_POWER).div(owned);

  // Shift: shiftPct% of owned added to locked
  const shiftAmount = owned.muln(Math.round(shiftPct * 100)).divn(10000);
  const newLocked = locked.add(shiftAmount);
  const newUtil = BN.min(newLocked.mul(RATE_POWER).div(owned), RATE_POWER);

  const currentRate = computeBorrowRate(currentUtil, custody);
  const projectedRate = computeBorrowRate(newUtil, custody);

  return {
    currentRate:
      (currentRate.toNumber() / RATE_POWER.toNumber()) * 100,
    projectedRate:
      (projectedRate.toNumber() / RATE_POWER.toNumber()) * 100,
    utilizationAfter:
      (newUtil.toNumber() / RATE_POWER.toNumber()) * 100,
  };
}

// =============================================================================
// Summary Stats
// =============================================================================

export interface RiskSummary {
  totalPositions: number;
  totalOiUsd: BN;
  liqWithin1Pct: { count: number; exposureUsd: BN };
  liqWithin5Pct: { count: number; exposureUsd: BN };
  highestLeverage: PositionRisk | null;
  liquidatablePositions: number;
  liquidatableExposureUsd: BN;
}

export function computeRiskSummary(risks: PositionRisk[]): RiskSummary {
  let totalOiUsd = ZERO;
  let highestLeverage: PositionRisk | null = null;
  let highestLevBps = ZERO;
  let liquidatablePositions = 0;
  let liquidatableExposureUsd = ZERO;

  for (const risk of risks) {
    if (risk.sizeUsd.isZero()) continue;

    totalOiUsd = totalOiUsd.add(risk.sizeUsd);

    if (risk.currentLeverage.gt(highestLevBps)) {
      highestLevBps = risk.currentLeverage;
      highestLeverage = risk;
    }

    if (risk.isLiquidatable) {
      liquidatablePositions++;
      liquidatableExposureUsd = liquidatableExposureUsd.add(risk.sizeUsd);
    }
  }

  return {
    totalPositions: risks.filter((r) => !r.sizeUsd.isZero()).length,
    totalOiUsd,
    liqWithin1Pct: getExposureWithinPct(risks, 1.0),
    liqWithin5Pct: getExposureWithinPct(risks, 5.0),
    highestLeverage,
    liquidatablePositions,
    liquidatableExposureUsd,
  };
}
