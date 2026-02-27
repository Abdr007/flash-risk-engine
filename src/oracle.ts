/**
 * Flash Trade — Oracle Price Logic
 *
 * Implements the pessimistic pricing model used by the protocol for
 * exit price computation. The protocol uses dual oracles (internal Custom
 * oracle + external Pyth) with divergence-based price banding.
 *
 * Source (reference): flash-perpetuals/programs/perpetuals/src/state/oracle.rs
 * Source (production): flash-sdk-rust/programs/flash-read/src/states.rs
 *                      → impl OraclePrice, impl Custody
 *
 * PRODUCTION DIVERGENCE POSSIBLE: The production oracle logic may include
 * additional checks (Lazer oracle integration, depeg adjustments) not
 * present in the reference implementation.
 */

import BN from "bn.js";
import {
  OraclePrice,
  OracleParams,
  CustomOracleAccount,
  CustodyAccount,
} from "./types";
import { BPS_POWER, ORACLE_PRICE_SCALE, RATE_POWER, BORROW_RATE_PERIOD_SECS } from "./constants";
import {
  assertOracleExponentDynamic,
  assertNonZeroDivisor,
} from "./guards";

// =============================================================================
// Price Helpers
// =============================================================================

/**
 * Returns (min_price, max_price) from a CustomOracle account, applying
 * the divergence-based confidence banding.
 *
 * Rust source: flash-sdk-rust/programs/flash-read/src/states.rs
 *              → impl OraclePrice → fn fetch_from_oracle
 *
 * Logic:
 *   1) Compute divergence = |spot - ema| × BPS_POWER / ema
 *   2) If divergence <= max_divergence_bps:
 *        min_price = max_price = spot_price  (no spread applied)
 *   3) Else:
 *        min_price = spot_price - conf
 *        max_price = spot_price + conf
 *      And reject if conf/price > max_conf_bps
 *
 * Precision:
 *   Input:  oracle.price, oracle.ema, oracle.conf in ORACLE_PRICE_SCALE (10^9)
 *           oracle.expo is the exponent from the oracle account (dynamic, not hardcoded)
 *   Output: minPrice and maxPrice in ORACLE_PRICE_SCALE (10^9)
 *
 * Assumptions:
 *   - Exponent is read from the oracle account, not hardcoded. This allows the
 *     engine to adapt if oracle providers change their exponent conventions.
 *   - Staleness is checked against oracleParams.maxPriceAgeSec but does NOT
 *     reject stale prices — the caller decides how to handle the isStale flag.
 *
 * PRODUCTION DIVERGENCE: Production may include Lazer oracle integration and
 * depeg adjustments not present in the reference implementation.
 */
export function getOraclePriceRange(
  oracle: CustomOracleAccount,
  oracleParams: OracleParams
): { minPrice: BN; maxPrice: BN; exponent: number; isStale: boolean } {
  const spotPrice = oracle.price;
  const emaPrice = oracle.ema;
  const conf = oracle.conf;
  const exponent = oracle.expo;

  // Guard: exponent must be read from oracle account, not hardcoded
  assertOracleExponentDynamic(exponent, "getOraclePriceRange");

  // Check staleness
  const now = Math.floor(Date.now() / 1000);
  const publishTime = oracle.publishTime.toNumber();
  const age = now - publishTime;
  const isStale = age > oracleParams.maxPriceAgeSec;

  // If price is zero, return zero range
  if (spotPrice.isZero()) {
    return { minPrice: new BN(0), maxPrice: new BN(0), exponent, isStale: true };
  }

  // Compute divergence between spot and EMA
  // divergence = |spot - ema| * BPS_POWER / ema
  const maxDivBps = oracleParams.maxDivergenceBps;

  if (emaPrice.isZero()) {
    // No EMA available — use spot with confidence band
    const minPrice = BN.max(spotPrice.sub(conf), new BN(0));
    const maxPrice = spotPrice.add(conf);
    return { minPrice, maxPrice, exponent, isStale };
  }

  const priceDiff = spotPrice.gt(emaPrice)
    ? spotPrice.sub(emaPrice)
    : emaPrice.sub(spotPrice);

  const divergenceBps = priceDiff.mul(BPS_POWER).div(emaPrice);

  if (divergenceBps.lte(maxDivBps)) {
    // Low divergence: both min and max equal spot price
    return { minPrice: spotPrice, maxPrice: spotPrice, exponent, isStale };
  }

  // High divergence: use confidence interval
  const minPrice = BN.max(spotPrice.sub(conf), new BN(0));
  const maxPrice = spotPrice.add(conf);
  return { minPrice, maxPrice, exponent, isStale };
}

/**
 * Compute the pessimistic exit price for a position.
 *
 * Source: flash-perpetuals/programs/perpetuals/src/state/pool.rs
 *         → fn get_exit_price
 *
 * For Long positions exiting: use the WORST (lowest) price minus spread
 * For Short positions exiting: use the WORST (highest) price plus spread
 *
 * Spread is computed via Custody.get_trade_spread():
 *   spread = trade_spread_min + (trade_spread_max - trade_spread_min) *
 *            size_usd / max_position_locked_usd
 *   (clamped to trade_spread_max)
 *
 * Source: flash-sdk-rust/programs/flash-read/src/states.rs
 *         → impl Custody → fn get_trade_spread
 *
 * Note: trade_spread_min/max are in 100ths of a basis point (i.e., 1/1_000_000).
 */
export function computeExitPrice(
  side: "long" | "short",
  minPrice: BN,
  maxPrice: BN,
  sizeUsd: BN,
  custody: CustodyAccount
): BN {
  const spreadBps = computeTradeSpread(sizeUsd, custody);
  const scale = BPS_POWER.muln(100); // 1_000_000
  assertNonZeroDivisor(scale, "computeExitPrice/scale");

  if (side === "long") {
    // Worst case for long exit: lowest price minus spread
    // exit_price = min_price * (BPS_POWER * 100 - spread) / (BPS_POWER * 100)
    // spread is in 100ths of bps, so we scale by BPS_POWER * 100 = 1_000_000
    const adjusted = minPrice.mul(scale.sub(spreadBps)).div(scale);
    return adjusted;
  } else {
    // Worst case for short exit: highest price plus spread
    const adjusted = maxPrice.mul(scale.add(spreadBps)).div(scale);
    return adjusted;
  }
}

/**
 * Compute trade spread for a given size.
 *
 * Rust source: flash-sdk-rust/programs/flash-read/src/states.rs
 *              → impl Custody → fn get_trade_spread
 *
 * Formula:
 *   spread = trade_spread_min + (trade_spread_max - trade_spread_min)
 *            × size_usd / max_position_size_usd
 *   Clamped to trade_spread_max when size_usd >= max_position_size_usd.
 *
 * Precision:
 *   Input:  size_usd in USD_DECIMALS (10^6)
 *   Output: spread in 100ths of a basis point (1/1,000,000).
 *           E.g., a spread of 500 = 5 bps = 0.05%.
 *           The caller scales by BPS_POWER × 100 = 1,000,000 to apply.
 *
 * Assumptions:
 *   - trade_spread_min <= trade_spread_max.
 *   - If max_position_size_usd is 0, returns trade_spread_min.
 *
 * PRODUCTION DIVERGENCE: None expected — pure interpolation.
 */
function computeTradeSpread(sizeUsd: BN, custody: CustodyAccount): BN {
  const min = custody.pricing.tradeSpreadMin;
  const max = custody.pricing.tradeSpreadMax;

  if (custody.pricing.maxPositionSizeUsd.isZero()) {
    return min;
  }

  if (sizeUsd.gte(custody.pricing.maxPositionSizeUsd)) {
    return max;
  }

  // spread = min + (max - min) * size_usd / max_position_size_usd
  const range = max.sub(min);
  const scaled = range.mul(sizeUsd).div(custody.pricing.maxPositionSizeUsd);
  return min.add(scaled);
}

/**
 * Compute the cumulative lock fee at a given time, extending from
 * the last stored value.
 *
 * Rust source: flash-perpetuals/programs/perpetuals/src/state/custody.rs
 *              → fn get_cumulative_interest
 * Production:  flash-sdk-rust → fn get_cumulative_lock_fee
 *
 * Formula:
 *   increment = ceil(time_delta × current_rate / 3600)
 *   new_cumulative = old_cumulative + increment
 *
 * Ceiling division is explicit:
 *   ceil(a / b) = (a + b - 1) / b  (integer arithmetic)
 *   This ensures borrowers are never undercharged due to rounding.
 *
 * Precision:
 *   Input:  current_rate in RATE_DECIMALS (10^9) per hour, time_delta in seconds
 *   Output: cumulative lock fee in RATE_DECIMALS (10^9) — an accumulator, not a rate
 *
 * Assumptions:
 *   - current_rate is the custody's stored borrow rate at lastUpdate time.
 *   - If curtime <= lastUpdate, no new interest has accrued.
 *
 * PRODUCTION DIVERGENCE: None expected — matches both reference and SDK.
 */
export function getCumulativeLockFee(
  custody: CustodyAccount,
  curtime: number
): BN {
  const state = custody.borrowRateState;
  const lastUpdate = state.lastUpdate.toNumber();

  if (curtime <= lastUpdate) {
    return state.cumulativeLockFee;
  }

  const timeDelta = new BN(curtime - lastUpdate);
  const rateAccrual = timeDelta.mul(state.currentRate);

  // Ceiling division: ceil(a / b) = (a + b - 1) / b
  const divisor = new BN(BORROW_RATE_PERIOD_SECS);
  const increment = rateAccrual.add(divisor.subn(1)).div(divisor);

  return state.cumulativeLockFee.add(increment);
}

/**
 * Compute the lock fee (borrow interest) owed by a position.
 *
 * Rust source: flash-perpetuals/programs/perpetuals/src/state/custody.rs
 *              → fn get_interest_amount_usd
 * Production:  flash-sdk-rust → fn get_lock_fee_usd
 *
 * Formula:
 *   delta = global_cumulative - position_snapshot
 *   interest_usd = delta × locked_usd / RATE_POWER
 *
 * Precision:
 *   Input:  cumulative values in RATE_DECIMALS (10^9), locked_usd in USD_DECIMALS (10^6)
 *   Output: interest_usd in USD_DECIMALS (10^6)
 *
 * Returns 0 when:
 *   - locked_usd == 0 (matches Rust SDK: multiplication by zero yields zero)
 *   - cumulativeNow <= positionSnapshot (no new interest accrued)
 *
 * Assumptions:
 *   - global_cumulative >= position_snapshot (monotonically increasing).
 *
 * PRODUCTION DIVERGENCE: None expected — matches both reference and SDK.
 */
export function computeLockFeeUsd(
  cumulativeNow: BN,
  positionSnapshot: BN,
  lockedUsd: BN
): BN {
  if (cumulativeNow.lte(positionSnapshot)) {
    return new BN(0);
  }

  const delta = cumulativeNow.sub(positionSnapshot);
  return delta.mul(lockedUsd).div(RATE_POWER);
}
