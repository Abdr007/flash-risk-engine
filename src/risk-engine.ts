/**
 * Flash Trade — Core Risk Engine
 *
 * Deterministic, in-memory risk computation for every position.
 * All math uses BN (arbitrary-precision integers) to match on-chain precision.
 *
 * Sources:
 *   PnL:         flash-perpetuals/programs/perpetuals/src/state/pool.rs → get_pnl_usd
 *   Leverage:    flash-perpetuals/programs/perpetuals/src/state/pool.rs → get_leverage
 *   Liquidation: flash-perpetuals/programs/perpetuals/src/state/pool.rs → check_leverage
 *   Lock fee:    flash-perpetuals/programs/perpetuals/src/state/custody.rs → get_interest_amount_usd
 *
 * PRODUCTION DIVERGENCE POSSIBLE:
 *   The production contract is closed-source. The formulas below are derived
 *   from the reference implementation (flash-perpetuals) and the SDK state
 *   structures (flash-sdk-rust). Production may include additional logic for:
 *   - price_impact_usd handling
 *   - degen_size_usd-based leverage thresholds
 *   - unsettled_value_usd / unsettled_fees_usd settlement
 */

import BN from "bn.js";
import { PublicKey } from "@solana/web3.js";
import {
  PositionAccount,
  MarketAccount,
  CustodyAccount,
  CustomOracleAccount,
  EnrichedPosition,
  PositionRisk,
  DataIntegrity,
  Side,
} from "./types";
import { BPS_POWER, RATE_POWER, USD_DECIMALS, ORACLE_EXPONENT_SCALE } from "./constants";
import {
  getOraclePriceRange,
  computeExitPrice,
  getCumulativeLockFee,
  computeLockFeeUsd,
} from "./oracle";
import {
  assertNonNegativeMargin,
  assertNonZeroDivisor,
  assertLeverageInBps,
} from "./guards";

const ZERO = new BN(0);

// =============================================================================
// Token Amount → USD Conversion
// =============================================================================

/**
 * Convert a token amount to USD value using oracle price.
 *
 * Rust source: flash-sdk-rust/programs/flash-read/src/states.rs
 *              → impl OraclePrice → fn get_asset_amount_usd(token_amount, token_decimals)
 *
 * Formula:
 *   usd = amount × price / 10^(tokenDecimals + |oracleExponent| - usdDecimals)
 *
 * Precision:
 *   Input:  amount in native token units (10^tokenDecimals), price in ORACLE_PRICE_SCALE (10^9)
 *   Output: USD in USD_DECIMALS (10^6)
 *
 * The exponent adjustment is computed dynamically:
 *   adjustment = |oracleExponent| - USD_DECIMALS
 *   For standard Flash Trade oracles (exponent = -9): adjustment = 9 - 6 = 3
 *
 * Assumptions:
 *   - amount and price are non-negative.
 *   - oracleExponent is negative (standard for financial oracles).
 *
 * PRODUCTION DIVERGENCE: None expected — this is a pure unit conversion.
 */
export function tokenAmountToUsd(
  amount: BN,
  tokenDecimals: number,
  oraclePrice: BN,
  oracleExponent: number
): BN {
  if (amount.isZero()) return ZERO;
  if (oraclePrice.isZero()) {
    throw new Error(
      `tokenAmountToUsd: oracle price is zero. Cannot convert token amount to USD without a verified price.`
    );
  }
  const exponentAdjustment = Math.abs(oracleExponent) - USD_DECIMALS;
  if (exponentAdjustment < 0) {
    // Oracle exponent magnitude is less than USD_DECIMALS — multiply instead of divide
    const scaleFactor = new BN(10).pow(new BN(tokenDecimals - exponentAdjustment));
    return amount.mul(oraclePrice).div(scaleFactor);
  }
  const scaleFactor = new BN(10).pow(new BN(tokenDecimals + exponentAdjustment));
  return amount.mul(oraclePrice).div(scaleFactor);
}

// =============================================================================
// Side Resolution
// =============================================================================

export function resolveSide(side: Side): "long" | "short" | "none" {
  if ("long" in side) return "long";
  if ("short" in side) return "short";
  return "none";
}

// =============================================================================
// Core PnL Calculation
// =============================================================================

/**
 * Compute unrealized PnL for a position.
 *
 * Rust source: flash-perpetuals/programs/perpetuals/src/state/pool.rs
 *              → fn get_pnl_usd (lines ~575-707)
 *
 * Formula:
 *   exit_price = pessimistic_exit(oracle_price, side, spread)
 *
 *   For Long:
 *     price_diff_profit = max(0, exit_price - entry_price)
 *     price_diff_loss   = max(0, entry_price - exit_price)
 *
 *   For Short:
 *     price_diff_profit = max(0, entry_price - exit_price)
 *     price_diff_loss   = max(0, exit_price - entry_price)
 *
 *   profit_usd = size_usd × price_diff_profit / entry_price
 *   loss_usd   = size_usd × price_diff_loss   / entry_price
 *
 * Precision:
 *   Input:  size_usd in USD_DECIMALS (10^6), prices in ORACLE_PRICE_SCALE (10^9)
 *   Output: profit_usd and loss_usd in USD_DECIMALS (10^6)
 *
 * Assumptions:
 *   - entry_price > 0 (zero entry returns zero PnL).
 *   - Close fee and interest are added to loss by the caller (assessPositionRisk).
 *
 * PRODUCTION DIVERGENCE: Production may include price_impact_usd adjustments
 * to entry price that are not captured here.
 */
export function computePnl(
  side: "long" | "short",
  sizeUsd: BN,
  entryPrice: BN,
  exitPrice: BN
): { profitUsd: BN; lossUsd: BN } {
  if (entryPrice.isZero()) {
    throw new Error(
      `computePnl: entry price is zero. Position has corrupted on-chain data — cannot compute PnL.`
    );
  }

  let priceDiffProfit: BN;
  let priceDiffLoss: BN;

  if (side === "long") {
    priceDiffProfit = exitPrice.gt(entryPrice)
      ? exitPrice.sub(entryPrice)
      : ZERO;
    priceDiffLoss = entryPrice.gt(exitPrice)
      ? entryPrice.sub(exitPrice)
      : ZERO;
  } else {
    priceDiffProfit = entryPrice.gt(exitPrice)
      ? entryPrice.sub(exitPrice)
      : ZERO;
    priceDiffLoss = exitPrice.gt(entryPrice)
      ? exitPrice.sub(entryPrice)
      : ZERO;
  }

  const profitUsd = sizeUsd.mul(priceDiffProfit).div(entryPrice);
  const lossUsd = sizeUsd.mul(priceDiffLoss).div(entryPrice);

  return { profitUsd, lossUsd };
}

/**
 * Compute close fee in USD.
 *
 * Rust source: flash-perpetuals/programs/perpetuals/src/state/pool.rs
 *              → fn get_pnl_usd (close fee branch)
 *
 * Formula:
 *   close_fee_usd = size_usd × close_position_fee / RATE_POWER
 *
 * Precision:
 *   Input:  size_usd in USD_DECIMALS (10^6), close_position_fee in RATE_DECIMALS (10^9)
 *   Output: close_fee_usd in USD_DECIMALS (10^6)
 *
 * Assumptions:
 *   - close_position_fee is a flat rate applied to size (not dynamic by position).
 *
 * PRODUCTION DIVERGENCE: Production may compute exit fee via
 * token_ema_price × exit_fee_amount rather than size_usd × rate.
 */
function computeCloseFeeUsd(sizeUsd: BN, custody: CustodyAccount): BN {
  return sizeUsd.mul(custody.fees.closePosition).div(RATE_POWER);
}

// =============================================================================
// Margin and Leverage
// =============================================================================

/**
 * Compute current margin in USD.
 *
 * Rust source: flash-perpetuals/programs/perpetuals/src/state/pool.rs
 *              → fn get_leverage (lines ~438-456)
 *
 * Formula:
 *   current_margin_usd = collateral_usd + profit_usd - loss_usd
 *   Clamped to max(0, result) — negative margin is impossible (position is underwater).
 *
 * Precision:
 *   Input:  all values in USD_DECIMALS (10^6)
 *   Output: margin in USD_DECIMALS (10^6)
 *
 * Assumptions:
 *   - collateral_usd is the position's stored collateral (not dynamically repriced).
 *   - profit/loss already includes interest and close fee.
 *
 * PRODUCTION DIVERGENCE: None expected — pure arithmetic.
 */
export function computeMargin(
  collateralUsd: BN,
  profitUsd: BN,
  lossUsd: BN
): BN {
  const margin = collateralUsd.add(profitUsd).sub(lossUsd);
  const clamped = margin.isNeg() ? ZERO : margin;
  assertNonNegativeMargin(clamped);
  return clamped;
}

/**
 * Compute current leverage in BPS (10^4 precision).
 *
 * Rust source: flash-perpetuals/programs/perpetuals/src/state/pool.rs
 *              → fn get_leverage (lines ~438-468)
 *
 * Formula:
 *   current_leverage = size_usd × BPS_POWER / current_margin_usd
 *
 * Precision:
 *   Input:  size_usd and margin_usd in USD_DECIMALS (10^6)
 *   Output: leverage in BPS_DECIMALS (10^4). E.g., 10x = 100,000 BPS.
 *
 * If margin is 0, returns MAX_SAFE_INTEGER (effectively infinite leverage).
 *
 * Assumptions:
 *   - margin_usd >= 0 (pre-clamped by computeMargin).
 *
 * PRODUCTION DIVERGENCE: None expected — pure arithmetic.
 */
export function computeLeverage(sizeUsd: BN, marginUsd: BN): BN {
  if (marginUsd.isZero()) {
    return new BN(Number.MAX_SAFE_INTEGER);
  }
  assertNonZeroDivisor(marginUsd, "computeLeverage");
  const leverage = sizeUsd.mul(BPS_POWER).div(marginUsd);
  assertLeverageInBps(leverage, "computeLeverage");
  return leverage;
}

/**
 * Check if a position is liquidatable.
 *
 * Rust source: flash-perpetuals/programs/perpetuals/src/state/pool.rs
 *              → fn check_leverage (lines ~468-496)
 *              flash-perpetuals/programs/perpetuals/src/instructions/liquidate.rs
 *              → liquidation triggers when check_leverage returns false
 *
 * Condition:
 *   LIQUIDATABLE when: current_leverage > max_leverage
 *
 * Precision:
 *   Input:  current_leverage in BPS_DECIMALS (10^4), max_leverage as raw u32 in BPS
 *   Output: boolean
 *
 * Assumptions:
 *   - max_leverage is from custody.pricing.maxLeverage (the standard threshold).
 *   - Degen positions may use maxDegenLeverage instead — not handled here.
 *
 * PRODUCTION DIVERGENCE: Production uses degen_size_usd to select between
 * maxLeverage and maxDegenLeverage thresholds. This engine always uses maxLeverage.
 */
export function isLiquidatable(currentLeverage: BN, maxLeverage: number): boolean {
  return currentLeverage.gtn(maxLeverage);
}

// =============================================================================
// Liquidation Price Calculation
// =============================================================================

/**
 * Compute the liquidation price for a position.
 *
 * Rust source: Derived from the liquidation condition in
 *              flash-perpetuals/programs/perpetuals/src/state/pool.rs
 *              → fn check_leverage + fn get_leverage
 *
 * Derivation from liquidation condition:
 *   current_leverage > max_leverage
 *   ⟹ size_usd × BPS_POWER / margin_usd > max_leverage
 *   ⟹ margin_usd < size_usd × BPS_POWER / max_leverage  (= min_margin)
 *
 * Formula:
 *   min_margin = size_usd × BPS_POWER / max_leverage
 *   buffer     = collateral_usd - interest_usd - close_fee_usd - min_margin
 *
 *   For Long:  liq_price = entry_price × (size_usd - buffer) / size_usd
 *   For Short: liq_price = entry_price × (size_usd + buffer) / size_usd
 *
 * Precision:
 *   Input:  prices in ORACLE_PRICE_SCALE (10^9), USD values in USD_DECIMALS (10^6),
 *           max_leverage in BPS (raw u32)
 *   Output: liquidation price in ORACLE_PRICE_SCALE (10^9)
 *
 * Assumptions:
 *   - Interest and close fee are static estimates at current time.
 *   - Uses maxLeverage (not maxDegenLeverage).
 *
 * PRODUCTION DIVERGENCE: Production liquidation price (flash-compute) may
 * include unsettled_value_usd and dynamic fee recalculation at liquidation time.
 */
export function computeLiquidationPrice(
  side: "long" | "short",
  entryPrice: BN,
  sizeUsd: BN,
  collateralUsd: BN,
  interestUsd: BN,
  closeFeeUsd: BN,
  maxLeverage: number
): BN {
  if (sizeUsd.isZero() || maxLeverage === 0) {
    return ZERO;
  }

  // Minimum margin required to avoid liquidation
  // min_margin = size_usd * BPS_POWER / max_leverage
  const minMargin = sizeUsd.mul(BPS_POWER).divn(maxLeverage);

  // Available buffer = collateral - interest - close_fee - min_margin
  const totalFees = interestUsd.add(closeFeeUsd);
  const buffer = collateralUsd.sub(totalFees).sub(minMargin);

  // Price movement as fraction: buffer / size_usd
  // liq_price = entry * (size_usd ± buffer) / size_usd
  if (side === "long") {
    // Long liquidates when price drops
    // liq_price = entry * (size_usd - buffer) / size_usd
    const numerator = sizeUsd.sub(buffer);
    if (numerator.isNeg()) return ZERO; // Can't be liquidated (overcollateralized)
    return entryPrice.mul(numerator).div(sizeUsd);
  } else {
    // Short liquidates when price rises
    // liq_price = entry * (size_usd + buffer) / size_usd
    const numerator = sizeUsd.add(buffer);
    return entryPrice.mul(numerator).div(sizeUsd);
  }
}

/**
 * Compute percentage distance from current price to liquidation price.
 *
 * Formula:
 *   distance_pct = |current_price - liquidation_price| / current_price × 100
 *
 * Precision:
 *   Input:  prices in ORACLE_PRICE_SCALE (10^9)
 *   Output: percentage as floating-point (e.g., 2.5 = 2.5%)
 *
 * Returns Infinity if either price is zero (no meaningful distance).
 *
 * PRODUCTION DIVERGENCE: None — pure arithmetic on computed values.
 */
export function computeDistanceToLiqPct(
  currentPrice: BN,
  liquidationPrice: BN
): number {
  if (currentPrice.isZero() || liquidationPrice.isZero()) {
    return Infinity;
  }

  // distance = |current - liq| / current * 100
  const diff = currentPrice.gt(liquidationPrice)
    ? currentPrice.sub(liquidationPrice)
    : liquidationPrice.sub(currentPrice);

  // Convert to float for percentage (safe here — final output only)
  // Use string-based division for BN values exceeding Number.MAX_SAFE_INTEGER
  const MAX_SAFE = new BN(Number.MAX_SAFE_INTEGER);
  if (diff.gt(MAX_SAFE) || currentPrice.gt(MAX_SAFE)) {
    // Scale down both by same factor to fit in Number
    const scale = BN.max(diff, currentPrice).div(new BN(1e12));
    if (scale.isZero()) return 0;
    const scaledDiff = diff.div(scale).toNumber();
    const scaledPrice = currentPrice.div(scale).toNumber();
    if (scaledPrice === 0) return Infinity;
    return (scaledDiff / scaledPrice) * 100;
  }

  const distPct =
    (diff.toNumber() / currentPrice.toNumber()) * 100;

  return distPct;
}

// =============================================================================
// Full Position Risk Assessment
// =============================================================================

/**
 * Compute the complete risk profile for an enriched position.
 *
 * This is the main entry point for per-position risk evaluation.
 * Orchestrates the full computation chain:
 *   Oracle prices → Exit price → PnL → Fees → Margin → Leverage → Liquidation
 *
 * Rust source: Combines logic from multiple functions:
 *   - pool.rs → get_pnl_usd, get_leverage, check_leverage
 *   - custody.rs → get_interest_amount_usd
 *   - oracle.rs → fetch_from_oracle
 *
 * PRODUCTION DIVERGENCE: This function does not account for:
 *   - price_impact_usd adjustments to entry price
 *   - degen_size_usd-based leverage threshold selection
 *   - unsettled_value_usd / unsettled_fees_usd settlement
 */
export function assessPositionRisk(
  posAddress: PublicKey,
  position: PositionAccount,
  market: MarketAccount,
  targetCustody: CustodyAccount,
  collateralCustody: CustodyAccount,
  targetOracle: CustomOracleAccount,
  collateralOracle: CustomOracleAccount
): PositionRisk {
  const side = resolveSide(market.side);
  if (side === "none") {
    throw new Error(
      `assessPositionRisk: market ${position.market.toBase58()} has invalid side 'none'. ` +
      `Cannot compute risk for position ${posAddress.toBase58()}.`
    );
  }

  try {
  const curtime = Math.floor(Date.now() / 1000);

  // ─── Step 0: Oracle Staleness Check ───────────────────────────────
  // STRICT REAL-DATA MODE: stale oracle → exclude from liquidation
  const priceRange = getOraclePriceRange(targetOracle, targetCustody.oracle);
  const collateralPriceRange = getOraclePriceRange(collateralOracle, collateralCustody.oracle);

  let dataIntegrity: DataIntegrity = "valid";

  if (priceRange.isStale || collateralPriceRange.isStale) {
    dataIntegrity = "stale_oracle";
  }

  // ─── Step 1: Validate Oracle Prices ───────────────────────────────
  // STRICT: No fallback to entry price. Zero oracle = invalid data.
  if (priceRange.minPrice.isZero() && priceRange.maxPrice.isZero()) {
    throw new Error(
      `Target oracle returned zero price for custody ${targetCustody.mint.toBase58()}. ` +
      `Oracle may be stale or unavailable. Position ${posAddress.toBase58()}.`
    );
  }

  if (collateralPriceRange.minPrice.isZero() && collateralPriceRange.maxPrice.isZero()) {
    throw new Error(
      `Collateral oracle returned zero price for custody ${collateralCustody.mint.toBase58()}. ` +
      `Cannot compute locked value. Oracle may be stale or unavailable.`
    );
  }

  // ─── Step 2: Pessimistic Exit Price ───────────────────────────────
  const exitPrice = computeExitPrice(
    side,
    priceRange.minPrice,
    priceRange.maxPrice,
    position.sizeUsd,
    targetCustody
  );

  // ─── Step 2b: Entry Price & Current Oracle Price ──────────────────
  // STRICT: currentPrice is ALWAYS from live oracle. No entryPrice fallback.
  const entryPrice = position.entryPrice.price;
  const currentPrice = priceRange.minPrice.add(priceRange.maxPrice).divn(2);

  // ─── Step 2c: Locked Value in USD (for profit cap) ─────────────────
  const collateralPrice = collateralPriceRange.minPrice.add(collateralPriceRange.maxPrice).divn(2);
  const lockedValueUsd = tokenAmountToUsd(
    position.lockedAmount,
    position.lockedDecimals,
    collateralPrice,
    collateralOracle.expo
  );

  // ─── Step 3: Lock Fee (Borrow Interest) ───────────────────────────
  const cumulativeNow = getCumulativeLockFee(collateralCustody, curtime);
  const interestUsd = computeLockFeeUsd(
    cumulativeNow,
    position.cumulativeLockFeeSnapshot,
    position.lockedUsd
  );

  // ─── Step 4: Close Fee ────────────────────────────────────────────
  const closeFeeUsd = computeCloseFeeUsd(position.sizeUsd, targetCustody);

  // ─── Step 5: PnL from Price Movement ──────────────────────────────
  const { profitUsd: rawProfit, lossUsd: rawLoss } = computePnl(
    side,
    position.sizeUsd,
    entryPrice,
    exitPrice
  );

  // Total loss includes interest and close fee
  const totalLossUsd = rawLoss.add(interestUsd).add(closeFeeUsd);
  const totalProfitUsd = rawProfit;

  // Cap profit at locked amount value
  const cappedProfit = BN.min(totalProfitUsd, lockedValueUsd);

  // Net PnL
  let finalProfit: BN;
  let finalLoss: BN;
  if (cappedProfit.gt(totalLossUsd)) {
    finalProfit = cappedProfit.sub(totalLossUsd);
    finalLoss = ZERO;
  } else {
    finalProfit = ZERO;
    finalLoss = totalLossUsd.sub(cappedProfit);
  }

  // ─── Step 6: Margin and Leverage ──────────────────────────────────
  const currentMarginUsd = computeMargin(
    position.collateralUsd,
    finalProfit,
    finalLoss
  );

  const currentLeverage = computeLeverage(position.sizeUsd, currentMarginUsd);

  // ─── Step 7: Liquidation Check ────────────────────────────────────
  // STRICT: Do NOT compute liquidation on stale oracle data
  const maxLeverage = targetCustody.pricing.maxLeverage;
  const liquidatable = dataIntegrity === "valid"
    ? isLiquidatable(currentLeverage, maxLeverage)
    : false;

  // ─── Step 8: Liquidation Price & Distance ─────────────────────────
  const liquidationPrice = computeLiquidationPrice(
    side,
    entryPrice,
    position.sizeUsd,
    position.collateralUsd,
    interestUsd,
    closeFeeUsd,
    maxLeverage
  );

  const distanceToLiqPct = computeDistanceToLiqPct(currentPrice, liquidationPrice);

  return {
    address: posAddress,
    owner: position.owner,
    side,
    sizeUsd: position.sizeUsd,
    collateralUsd: position.collateralUsd,
    entryPrice,
    currentPrice,
    exitPrice,
    profitUsd: finalProfit,
    lossUsd: finalLoss,
    interestUsd,
    currentMarginUsd,
    currentLeverage,
    maxLeverage,
    isLiquidatable: liquidatable,
    distanceToLiqPct,
    liquidationPrice,
    marketAddress: position.market,
    dataIntegrity,
  };
  } catch (e: any) {
    throw new Error(
      `assessPositionRisk failed for position ${posAddress.toBase58()} ` +
      `(${side} ${position.sizeUsd.toString()} sizeUsd): ${e.message}`
    );
  }
}
