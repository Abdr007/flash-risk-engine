/**
 * Liquidation Proof — Full Raw Numeric Breakdown
 *
 * Selects one liquidatable position and traces every intermediate
 * value from raw on-chain data through to the leverage comparison.
 */

import { Connection, PublicKey } from "@solana/web3.js";
import BN from "bn.js";
import { FlashDecoder } from "./decoder";
import { MAINNET_POOLS } from "./pool-config";
import { BPS_POWER, RATE_POWER } from "./constants";
import {
  getOraclePriceRange,
  computeExitPrice,
  getCumulativeLockFee,
  computeLockFeeUsd,
} from "./oracle";
import {
  resolveSide,
  computePnl,
  computeMargin,
  computeLeverage,
  isLiquidatable,
  assessPositionRisk,
} from "./risk-engine";
import {
  PositionAccount,
  MarketAccount,
  CustodyAccount,
  CustomOracleAccount,
} from "./types";

const RPC = "https://api.mainnet-beta.solana.com";
const ZERO = new BN(0);

// Helpers
function bnToUsd(bn: BN): string {
  const raw = bn.toString();
  if (raw.length <= 6) return `$0.${raw.padStart(6, "0")}`;
  const whole = raw.slice(0, raw.length - 6);
  const frac = raw.slice(raw.length - 6);
  return `$${Number(whole).toLocaleString()}.${frac}`;
}

function bnToOraclePrice(bn: BN): string {
  const raw = bn.toString();
  if (raw.length <= 9) return `$0.${raw.padStart(9, "0")}`;
  const whole = raw.slice(0, raw.length - 9);
  const frac = raw.slice(raw.length - 9);
  return `$${Number(whole).toLocaleString()}.${frac}`;
}

function leverageBpsToX(bps: BN): string {
  if (bps.gte(new BN(Number.MAX_SAFE_INTEGER))) return "∞ (margin=0)";
  const whole = bps.div(BPS_POWER);
  const frac = bps.mod(BPS_POWER);
  return `${whole.toString()}.${frac.toString().padStart(4, "0")}x`;
}

function tokenAmountToUsd(amount: BN, tokenDecimals: number, oraclePrice: BN, oracleExponent: number): BN {
  if (amount.isZero()) return ZERO;
  if (oraclePrice.isZero()) {
    throw new Error(`tokenAmountToUsd: oracle price is zero. Cannot convert without verified price.`);
  }
  const exponentAdjustment = Math.abs(oracleExponent) - 6; // USD_DECIMALS = 6
  const scaleFactor = new BN(10).pow(new BN(tokenDecimals + exponentAdjustment));
  return amount.mul(oraclePrice).div(scaleFactor);
}

async function main() {
  const connection = new Connection(RPC, "confirmed");
  const decoder = new FlashDecoder(connection);

  // ─── Fetch all on-chain state ───────────────────────────────────────
  console.log("Fetching on-chain state...\n");

  const pools = await decoder.fetchAllPools();
  const allCustodyAddrs: PublicKey[] = [];
  const allMarketAddrs: PublicKey[] = [];
  for (const pool of pools.values()) {
    allCustodyAddrs.push(...pool.custodies);
    allMarketAddrs.push(...pool.markets);
  }

  const custodies = await decoder.fetchCustodies(allCustodyAddrs);
  const markets = await decoder.fetchMarkets(allMarketAddrs);

  const oracleAddrs: PublicKey[] = [];
  for (const c of custodies.values()) {
    oracleAddrs.push(c.oracle.intOracleAccount);
  }
  const oracles = await decoder.fetchCustomOracles(oracleAddrs);

  const positions = await decoder.fetchAllPositions();
  console.log(`Positions fetched: ${positions.length}\n`);

  // ─── Find highest-leverage position (and any liquidatable ones) ─────
  type Candidate = {
    address: PublicKey;
    position: PositionAccount;
    market: MarketAccount;
    targetCustody: CustodyAccount;
    collateralCustody: CustodyAccount;
    targetOracle: CustomOracleAccount;
    collateralOracle: CustomOracleAccount;
    side: "long" | "short";
    leverage: BN;
    maxLev: number;
    liquidatable: boolean;
  };

  let highest: Candidate | null = null;
  let highestLev = ZERO;
  let liqCount = 0;

  for (const { address, account: pos } of positions) {
    if (pos.sizeUsd.isZero()) continue;

    const market = markets.get(pos.market.toBase58());
    if (!market) continue;
    const side = resolveSide(market.side);
    if (side === "none") continue;

    const targetCustody = custodies.get(market.targetCustody.toBase58());
    const collateralCustody = custodies.get(market.collateralCustody.toBase58());
    if (!targetCustody || !collateralCustody) continue;

    const targetOracle = oracles.get(targetCustody.oracle.intOracleAccount.toBase58());
    const collateralOracle = oracles.get(collateralCustody.oracle.intOracleAccount.toBase58());
    if (!targetOracle || !collateralOracle) continue;

    const risk = assessPositionRisk(
      address, pos, market, targetCustody, collateralCustody, targetOracle, collateralOracle
    );

    if (risk.isLiquidatable) liqCount++;

    if (risk.currentLeverage.gt(highestLev)) {
      highestLev = risk.currentLeverage;
      highest = {
        address,
        position: pos,
        market,
        targetCustody,
        collateralCustody,
        targetOracle,
        collateralOracle,
        side: side as "long" | "short",
        leverage: risk.currentLeverage,
        maxLev: risk.maxLeverage,
        liquidatable: risk.isLiquidatable,
      };
    }
  }

  console.log(`Liquidatable positions: ${liqCount}`);
  console.log(`Highest leverage position found: ${highest ? leverageBpsToX(highest.leverage) : "none"}\n`);

  if (!highest) {
    console.log("No positions found. Exiting.");
    return;
  }

  const selected = highest;

  const pos = selected.position;
  const market = selected.market;
  const targetCustody = selected.targetCustody;
  const collateralCustody = selected.collateralCustody;
  const oracle = selected.targetOracle;
  const collateralOracle = selected.collateralOracle;
  const side = selected.side;
  const curtime = Math.floor(Date.now() / 1000);

  console.log("========================================================================");
  console.log("  LIQUIDATION PROOF — FULL RAW NUMERIC BREAKDOWN");
  console.log("========================================================================");
  console.log(`  Position:    ${selected.address.toBase58()}`);
  console.log(`  Owner:       ${pos.owner.toBase58()}`);
  console.log(`  Market:      ${pos.market.toBase58()}`);
  console.log(`  Side:        ${side.toUpperCase()}`);
  console.log(`  Target Cust: ${market.targetCustody.toBase58()}`);
  console.log(`  Collat Cust: ${market.collateralCustody.toBase58()}`);
  console.log(`  Oracle:      ${targetCustody.oracle.intOracleAccount.toBase58()}`);
  console.log();

  // ═══════════════════════════════════════════════════════════════════════
  // SECTION 1: RAW ON-CHAIN VALUES
  // ═══════════════════════════════════════════════════════════════════════
  console.log("── RAW ON-CHAIN VALUES ─────────────────────────────────────────────");
  console.log();

  console.log("  Position Account:");
  console.log(`    size_usd (raw)                   = ${pos.sizeUsd.toString()}`);
  console.log(`    size_usd (human)                 = ${bnToUsd(pos.sizeUsd)}`);
  console.log(`    collateral_usd (raw)             = ${pos.collateralUsd.toString()}`);
  console.log(`    collateral_usd (human)           = ${bnToUsd(pos.collateralUsd)}`);
  console.log(`    locked_amount (raw)              = ${pos.lockedAmount.toString()}`);
  console.log(`    locked_usd (raw, ON-CHAIN)       = ${pos.lockedUsd.toString()}`);
  console.log(`    locked_usd (human)               = ${bnToUsd(pos.lockedUsd)}`);
  console.log(`    locked_decimals                  = ${pos.lockedDecimals}`);
  console.log(`    entry_price.price (raw)          = ${pos.entryPrice.price.toString()}`);
  console.log(`    entry_price.price (human)        = ${bnToOraclePrice(pos.entryPrice.price)}`);
  console.log(`    entry_price.exponent             = ${pos.entryPrice.exponent}`);
  console.log(`    cumulative_lock_fee_snapshot     = ${pos.cumulativeLockFeeSnapshot.toString()}`);
  console.log(`    open_time                        = ${pos.openTime.toString()} (${new Date(pos.openTime.toNumber() * 1000).toISOString()})`);
  console.log(`    update_time                      = ${pos.updateTime.toString()} (${new Date(pos.updateTime.toNumber() * 1000).toISOString()})`);
  console.log(`    unsettled_value_usd              = ${pos.unsettledValueUsd.toString()}`);
  console.log(`    unsettled_fees_usd               = ${pos.unsettledFeesUsd.toString()}`);
  console.log(`    degen_size_usd                   = ${pos.degenSizeUsd.toString()}`);
  console.log();

  console.log("  Oracle Account (CustomOracle):");
  console.log(`    price (raw)                      = ${oracle.price.toString()}`);
  console.log(`    price (human)                    = ${bnToOraclePrice(oracle.price)}`);
  console.log(`    expo                             = ${oracle.expo}`);
  console.log(`    conf (raw)                       = ${oracle.conf.toString()}`);
  console.log(`    ema (raw)                        = ${oracle.ema.toString()}`);
  console.log(`    ema (human)                      = ${bnToOraclePrice(oracle.ema)}`);
  console.log(`    publish_time                     = ${oracle.publishTime.toString()} (${new Date(oracle.publishTime.toNumber() * 1000).toISOString()})`);
  console.log();

  console.log("  Target Custody:");
  console.log(`    decimals                         = ${targetCustody.decimals}`);
  console.log(`    pricing.max_leverage (raw)       = ${targetCustody.pricing.maxLeverage}`);
  console.log(`    pricing.max_leverage (human)     = ${targetCustody.pricing.maxLeverage / 10000}x`);
  console.log(`    pricing.max_init_leverage        = ${targetCustody.pricing.maxInitLeverage}`);
  console.log(`    pricing.max_init_leverage (human)= ${targetCustody.pricing.maxInitLeverage / 10000}x`);
  console.log(`    pricing.trade_spread_min         = ${targetCustody.pricing.tradeSpreadMin.toString()}`);
  console.log(`    pricing.trade_spread_max         = ${targetCustody.pricing.tradeSpreadMax.toString()}`);
  console.log(`    fees.close_position (raw)        = ${targetCustody.fees.closePosition.toString()}`);
  console.log(`    fees.close_position (rate)       = ${(targetCustody.fees.closePosition.toNumber() / 1e9 * 100).toFixed(4)}%`);
  console.log();

  console.log("  Collateral Custody (Borrow Rate State):");
  console.log(`    current_rate (raw)               = ${collateralCustody.borrowRateState.currentRate.toString()}`);
  console.log(`    current_rate (per-hour)          = ${(collateralCustody.borrowRateState.currentRate.toNumber() / 1e9 * 100).toFixed(6)}%/h`);
  console.log(`    cumulative_lock_fee (global)     = ${collateralCustody.borrowRateState.cumulativeLockFee.toString()}`);
  console.log(`    last_update                      = ${collateralCustody.borrowRateState.lastUpdate.toString()} (${new Date(collateralCustody.borrowRateState.lastUpdate.toNumber() * 1000).toISOString()})`);
  console.log();

  // ═══════════════════════════════════════════════════════════════════════
  // SECTION 2: STEP-BY-STEP COMPUTATION
  // ═══════════════════════════════════════════════════════════════════════
  console.log("── STEP-BY-STEP LEVERAGE COMPUTATION ──────────────────────────────");
  console.log();

  // Step 1: Oracle price range
  const priceRange = getOraclePriceRange(oracle, targetCustody.oracle);
  console.log("  STEP 1 — Oracle Price Range:");
  console.log(`    min_price                        = ${priceRange.minPrice.toString()}`);
  console.log(`    max_price                        = ${priceRange.maxPrice.toString()}`);
  console.log(`    is_stale                         = ${priceRange.isStale}`);
  console.log();

  // Step 2: Exit price
  const exitPrice = computeExitPrice(
    side, priceRange.minPrice, priceRange.maxPrice,
    pos.sizeUsd, targetCustody
  );
  console.log("  STEP 2 — Pessimistic Exit Price:");
  console.log(`    side                             = ${side}`);
  console.log(`    exit_price (raw)                 = ${exitPrice.toString()}`);
  console.log(`    exit_price (human)               = ${bnToOraclePrice(exitPrice)}`);
  console.log();

  // Step 2b: Entry price & current price
  const entryPrice = pos.entryPrice.price;
  if (priceRange.minPrice.isZero() && priceRange.maxPrice.isZero()) {
    throw new Error(`Target oracle returned zero price. Cannot compute without live oracle data.`);
  }
  const currentPrice = priceRange.minPrice.add(priceRange.maxPrice).divn(2);
  console.log("  STEP 2b — Entry & Current Price:");
  console.log(`    entry_price (raw)                = ${entryPrice.toString()}`);
  console.log(`    entry_price (human)              = ${bnToOraclePrice(entryPrice)}`);
  console.log(`    current_price (midpoint, raw)    = ${currentPrice.toString()}`);
  console.log(`    current_price (human)            = ${bnToOraclePrice(currentPrice)}`);
  console.log();

  // Step 2c: Locked value in USD (using COLLATERAL oracle, not target)
  // Source: flash-compute/src/lib.rs → custody_prices[collateral_custody_id]
  //           .get_asset_amount_usd(position.locked_amount, position.locked_decimals)
  const collateralPriceRange = getOraclePriceRange(collateralOracle, collateralCustody.oracle);
  if (collateralPriceRange.minPrice.isZero() && collateralPriceRange.maxPrice.isZero()) {
    throw new Error(`Collateral oracle returned zero price. Cannot compute without live oracle data.`);
  }
  const collateralPrice = collateralPriceRange.minPrice.add(collateralPriceRange.maxPrice).divn(2);
  const lockedValueUsd = tokenAmountToUsd(
    pos.lockedAmount, pos.lockedDecimals, collateralPrice, collateralOracle.expo
  );
  console.log("  STEP 2c — Locked Value USD (lockedAmount × COLLATERAL oracle):");
  console.log(`    locked_amount                    = ${pos.lockedAmount.toString()}`);
  console.log(`    locked_decimals                  = ${pos.lockedDecimals}`);
  console.log(`    COLLATERAL oracle price (raw)    = ${collateralPrice.toString()}`);
  console.log(`    COLLATERAL oracle price (human)  = ${bnToOraclePrice(collateralPrice)}`);
  console.log(`    scale_factor = 10^(${pos.lockedDecimals} + 3) = 10^${pos.lockedDecimals + 3}  = ${new BN(10).pow(new BN(pos.lockedDecimals + 3)).toString()}`);
  console.log(`    lockedValueUsd = ${pos.lockedAmount.toString()} × ${collateralPrice.toString()} / ${new BN(10).pow(new BN(pos.lockedDecimals + 3)).toString()}`);
  console.log(`                   = ${lockedValueUsd.toString()}`);
  console.log(`                   = ${bnToUsd(lockedValueUsd)}`);
  console.log(`    (on-chain lockedUsd              = ${pos.lockedUsd.toString()} = ${bnToUsd(pos.lockedUsd)})`);
  console.log();

  // Step 3: Lock fee (interest) — uses position.lockedUsd per Rust SDK
  // Source: flash-sdk-rust/states.rs → Custody::get_lock_fee_usd
  //   Returns 0 when position.locked_usd == 0
  const cumulativeNow = getCumulativeLockFee(collateralCustody, curtime);
  const posSnapshot = pos.cumulativeLockFeeSnapshot;
  const delta = cumulativeNow.gt(posSnapshot) ? cumulativeNow.sub(posSnapshot) : ZERO;
  const interestUsd = computeLockFeeUsd(cumulativeNow, posSnapshot, pos.lockedUsd);

  console.log("  STEP 3 — Lock Fee (Borrow Interest):");
  console.log(`    global_cumulative (at curtime)   = ${cumulativeNow.toString()}`);
  console.log(`    position_snapshot                = ${posSnapshot.toString()}`);
  console.log(`    delta = global - snapshot         = ${delta.toString()}`);
  console.log(`    locked_usd (used for fee)        = ${pos.lockedUsd.toString()} (per Rust SDK: uses position.locked_usd)`);
  console.log(`    interest_usd = delta × locked_usd / RATE_POWER`);
  console.log(`                 = ${delta.toString()} × ${pos.lockedUsd.toString()} / ${RATE_POWER.toString()}`);
  if (!delta.isZero() && !pos.lockedUsd.isZero()) {
    console.log(`                 = ${delta.mul(pos.lockedUsd).toString()} / ${RATE_POWER.toString()}`);
  }
  console.log(`                 = ${interestUsd.toString()}`);
  console.log(`                 = ${bnToUsd(interestUsd)}`);
  if (pos.lockedUsd.isZero()) {
    console.log(`    NOTE: locked_usd == 0 → interest == 0 (matches Rust SDK behavior)`);
  }
  console.log();

  // Step 4: Close fee
  const closeFeeUsd = pos.sizeUsd.mul(targetCustody.fees.closePosition).div(RATE_POWER);
  console.log("  STEP 4 — Close Fee:");
  console.log(`    close_fee_usd = size_usd × close_position_fee / RATE_POWER`);
  console.log(`                  = ${pos.sizeUsd.toString()} × ${targetCustody.fees.closePosition.toString()} / ${RATE_POWER.toString()}`);
  console.log(`                  = ${pos.sizeUsd.mul(targetCustody.fees.closePosition).toString()} / ${RATE_POWER.toString()}`);
  console.log(`                  = ${closeFeeUsd.toString()}`);
  console.log(`                  = ${bnToUsd(closeFeeUsd)}`);
  console.log();

  // Step 5: PnL
  const { profitUsd: rawProfit, lossUsd: rawLoss } = computePnl(
    side, pos.sizeUsd, entryPrice, exitPrice
  );
  console.log("  STEP 5 — PnL from Price Movement:");
  console.log(`    side                             = ${side}`);
  console.log(`    entry_price                      = ${entryPrice.toString()}`);
  console.log(`    exit_price                       = ${exitPrice.toString()}`);
  if (side === "long") {
    const priceDiffProfit = exitPrice.gt(entryPrice) ? exitPrice.sub(entryPrice) : ZERO;
    const priceDiffLoss = entryPrice.gt(exitPrice) ? entryPrice.sub(exitPrice) : ZERO;
    console.log(`    price_diff_profit = max(0, exit - entry) = ${priceDiffProfit.toString()}`);
    console.log(`    price_diff_loss   = max(0, entry - exit) = ${priceDiffLoss.toString()}`);
  } else {
    const priceDiffProfit = entryPrice.gt(exitPrice) ? entryPrice.sub(exitPrice) : ZERO;
    const priceDiffLoss = exitPrice.gt(entryPrice) ? exitPrice.sub(entryPrice) : ZERO;
    console.log(`    price_diff_profit = max(0, entry - exit) = ${priceDiffProfit.toString()}`);
    console.log(`    price_diff_loss   = max(0, exit - entry) = ${priceDiffLoss.toString()}`);
  }
  console.log(`    raw_profit = size_usd × price_diff_profit / entry_price`);
  console.log(`               = ${rawProfit.toString()}  (${bnToUsd(rawProfit)})`);
  console.log(`    raw_loss   = size_usd × price_diff_loss / entry_price`);
  console.log(`               = ${rawLoss.toString()}  (${bnToUsd(rawLoss)})`);
  console.log();

  // Step 5b: Profit cap + total loss/profit
  const totalLossUsd = rawLoss.add(interestUsd).add(closeFeeUsd);
  const cappedProfit = BN.min(rawProfit, lockedValueUsd);
  console.log("  STEP 5b — Aggregated PnL:");
  console.log(`    total_loss = raw_loss + interest + close_fee`);
  console.log(`               = ${rawLoss.toString()} + ${interestUsd.toString()} + ${closeFeeUsd.toString()}`);
  console.log(`               = ${totalLossUsd.toString()}  (${bnToUsd(totalLossUsd)})`);
  console.log(`    profit_cap = min(raw_profit, lockedValueUsd)`);
  console.log(`               = min(${rawProfit.toString()}, ${lockedValueUsd.toString()})`);
  console.log(`               = ${cappedProfit.toString()}  (${bnToUsd(cappedProfit)})`);

  let finalProfit: BN;
  let finalLoss: BN;
  if (cappedProfit.gt(totalLossUsd)) {
    finalProfit = cappedProfit.sub(totalLossUsd);
    finalLoss = ZERO;
    console.log(`    cappedProfit > totalLoss → net profit = ${finalProfit.toString()}  (${bnToUsd(finalProfit)})`);
  } else {
    finalProfit = ZERO;
    finalLoss = totalLossUsd.sub(cappedProfit);
    console.log(`    cappedProfit ≤ totalLoss → net loss = ${finalLoss.toString()}  (${bnToUsd(finalLoss)})`);
  }
  console.log();

  // Step 6: Margin
  const marginUsd = computeMargin(pos.collateralUsd, finalProfit, finalLoss);
  console.log("  STEP 6 — Current Margin:");
  console.log(`    margin = collateral + profit - loss`);
  console.log(`           = ${pos.collateralUsd.toString()} + ${finalProfit.toString()} - ${finalLoss.toString()}`);
  const rawMargin = pos.collateralUsd.add(finalProfit).sub(finalLoss);
  console.log(`           = ${rawMargin.toString()}  (unclamped)`);
  console.log(`           = ${marginUsd.toString()}  (clamped ≥ 0)`);
  console.log(`           = ${bnToUsd(marginUsd)}`);
  console.log();

  // Step 7: Leverage
  const leverage = computeLeverage(pos.sizeUsd, marginUsd);
  console.log("  STEP 7 — Current Leverage:");
  console.log(`    leverage = size_usd × BPS_POWER / margin_usd`);
  console.log(`             = ${pos.sizeUsd.toString()} × ${BPS_POWER.toString()} / ${marginUsd.toString()}`);
  if (!marginUsd.isZero()) {
    console.log(`             = ${pos.sizeUsd.mul(BPS_POWER).toString()} / ${marginUsd.toString()}`);
  }
  console.log(`             = ${leverage.toString()}  (raw BPS)`);
  console.log(`             = ${leverageBpsToX(leverage)}`);
  console.log();

  // Step 8: Liquidation check
  const maxLeverage = targetCustody.pricing.maxLeverage;
  const maxLevBN = new BN(maxLeverage);
  const isLiq = leverage.gt(maxLevBN);
  console.log("  STEP 8 — Liquidation Check:");
  console.log(`    max_leverage (raw BPS)           = ${maxLeverage}`);
  console.log(`    max_leverage (human)             = ${maxLeverage / 10000}x`);
  console.log(`    current_leverage (raw BPS)       = ${leverage.toString()}`);
  console.log(`    current_leverage (human)         = ${leverageBpsToX(leverage)}`);
  console.log();

  // ═══════════════════════════════════════════════════════════════════════
  // SECTION 3: VERDICT
  // ═══════════════════════════════════════════════════════════════════════
  console.log("========================================================================");
  console.log("  VERDICT");
  console.log("========================================================================");
  console.log();
  console.log(`    current_leverage  >  max_leverage`);
  console.log(`    ${leverage.toString()}  >  ${maxLeverage}`);
  console.log(`    ${leverageBpsToX(leverage)}  >  ${maxLeverage / 10000}x`);
  console.log();

  if (isLiq) {
    console.log("    ✓  COMPARISON: TRUE");
    console.log("    ✓  VERDICT:    VALID LIQUIDATION");
    console.log();
    console.log("    Both values are in BPS (10^4 precision).");
    console.log("    No scaling mismatch. Units are dimensionally consistent.");
  } else {
    console.log("    ✗  COMPARISON: FALSE");
    console.log("    ✓  VERDICT:    NOT LIQUIDATABLE — position is healthy");
    console.log();
    console.log(`    Current leverage (${leverageBpsToX(leverage)}) is within`);
    console.log(`    the max allowed leverage (${maxLeverage / 10000}x).`);
    console.log("    Both values are in BPS (10^4 precision). Units are consistent.");
  }
  console.log();
}

main().catch((e) => {
  console.error("Fatal:", e);
  process.exit(1);
});
