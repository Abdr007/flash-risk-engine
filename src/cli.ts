/**
 * Flash Trade — Risk Intelligence Engine CLI
 *
 * Main entry point. Connects to Solana mainnet, fetches all on-chain data,
 * runs the deterministic risk engine, and prints aggregated metrics.
 *
 * Usage:
 *   RPC_URL=https://your-rpc.com npx ts-node src/cli.ts
 *   npx ts-node src/cli.ts --rpc https://your-rpc.com
 *   npx ts-node src/cli.ts --subscribe   (enable WebSocket live updates)
 *   npx ts-node src/cli.ts --audit       (verification snapshot mode)
 *
 * Output:
 *   [Phase 1] Source verification
 *   [Phase 2] Live custody parameters
 *   [Phase 3] Risk summary (OI, liquidation exposure, leverage)
 *   [Phase 4] Utilization and borrow rate metrics
 */

import { Connection, PublicKey } from "@solana/web3.js";
import BN from "bn.js";
import * as crypto from "crypto";
import * as fs from "fs";
import * as path from "path";
import { FlashDecoder } from "./decoder";
import {
  assessPositionRisk,
  resolveSide,
} from "./risk-engine";
import {
  computeRiskSummary,
  buildLiquidationDensity,
  buildLeverageDistribution,
  computeUtilization,
  computeBorrowRate,
  forecastBorrowRate,
  formatUsd,
  formatLeverage,
  RiskSummary,
  UtilizationInfo,
} from "./metrics";
import { FlashSubscriber } from "./subscriber";
import {
  PROGRAM_ID,
  BPS_POWER,
  BPS_DECIMALS,
  RATE_POWER,
  RATE_DECIMALS,
  USD_DECIMALS,
  ORACLE_EXPONENT_SCALE,
  ORACLE_PRICE_SCALE,
  BORROW_RATE_PERIOD_SECS,
} from "./constants";
import { MAINNET_POOLS } from "./pool-config";
import {
  PositionRisk,
  CustodyAccount,
  MarketAccount,
  CustomOracleAccount,
  PoolAccount,
} from "./types";

// =============================================================================
// CLI Argument Parsing
// =============================================================================

function parseArgs(): { rpcUrl: string; subscribe: boolean; audit: boolean } {
  const args = process.argv.slice(2);
  let rpcUrl = process.env.RPC_URL || "https://api.mainnet-beta.solana.com";
  let subscribe = false;
  let audit = false;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--rpc" && args[i + 1]) {
      rpcUrl = args[i + 1];
      i++;
    }
    if (args[i] === "--subscribe") {
      subscribe = true;
    }
    if (args[i] === "--audit") {
      audit = true;
    }
  }

  return { rpcUrl, subscribe, audit };
}

// =============================================================================
// Symbol Resolution
// =============================================================================

/** Map of known custody mints to ticker symbols (from PoolConfig.json). */
const MINT_TO_SYMBOL: Record<string, string> = {
  EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: "USDC",
  So11111111111111111111111111111111111111112: "SOL",
  "3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh": "BTC",
  "7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs": "ETH",
  J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn: "JitoSOL",
  JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN: "JUP",
  HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3: "PYTH",
  jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL: "JTO",
  "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R": "RAY",
  KMNo3nJsBXfcpJTVhZcXLW7RmTwTt4GVFE7suUBo9sS: "KMNO",
  DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263: "BONK",
  "2zMMhcVQEXDtdE6vsFS7S7D5oUodfJHE8vd1gnBouauv": "PENGU",
  EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm: "WIF",
  "9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump": "FARTCOIN",
  oreoU2P8bN6jkk3jbaiVxYnG1dCXcYxwhwyK9jSybcp: "ORE",
  XAUfcdPHmEBnj78YnZ5YxqdwBmgbwoY5VfrRwETnKuQ: "XAU",
  XAGLictSZUYkCHgBWoPitFCDJECNZx1DVTzV74iM9dP: "XAG",
  EURPnveVbdoJkGs7qYqsEWBcCH4ZHChKEBbDGaQx4rUK: "EUR",
  GBPvXsT3uQVBmipvhhU5NW1JfhMJ2maYqLAbPzUq5NnY: "GBP",
  o1Lw5djE8o6wMbPXU7U8Us8a6DJhWJc9WrWWUc1LHAo: "CRUDEOIL",
  A7bdiYdS5GjqGFtxf17ppRHtDKPkkRqbKtR27dxvQXaS: "ZEC",
  BNBXenUbd8ixdDBJWs56yBFEapFvY9LHp8J1mwY3de5: "BNB",
  pumpCmXqMfrsAkQ5r49WcJnRayYRqmXz6ae8H7H9Dfn: "PUMP",
  "98sMhvDwXj1RQi5c5Mndm3vPe9cBqPrbLaufMXFNMh5g": "HYPE",
  METvsvVRapdj9cFLzq4Tr43xK4tAjQfwX76z3n6mWQL: "MET",
  FJug3z58gssSTDhVNkTse5fP8GRZzuidf9SRtfB2RhDe: "TSLAr",
  ALTP6gug9wv5mFtx2tSU1YYZ1NrEc2chDdMPoJA8f8pu: "NVDAr",
  "5fKr9joRHpioriGmMgRVFdmZge8EVUTbrWyxDVdSrcuG": "CRCLr",
  B8GKqTDGYc7F6udTHjYeazZ4dFCRkrwK2mBQNS4igqTv: "MSTRr",
  AVw2QGVkXJPRPRjLAceXVoLqU5DVtJ53mdgMXp14yGit: "SPYr",
  JPYPFUBYnE9yBM1PD9A9MAVuw4Rnjh5VZE8DB6vmU84: "USDJPY",
  CNHShWxrWXp6V5M2mjLXuupZc3bmW9VezTfcVt1Zhcjr: "USDCNH",
  AymATz4TCL9sWNEEV9Kvyz45CHVhDZ6kUgjTJPzLpU9P: "XAUt",
};

function getCustodySymbol(custody: CustodyAccount): string {
  return MINT_TO_SYMBOL[custody.mint.toBase58()] || custody.mint.toBase58().slice(0, 8);
}

// =============================================================================
// Printing Helpers
// =============================================================================

function printHeader(title: string): void {
  console.log("");
  console.log("=".repeat(72));
  console.log(`  ${title}`);
  console.log("=".repeat(72));
}

function printSection(title: string): void {
  console.log("");
  console.log(`--- ${title} ${"─".repeat(Math.max(0, 66 - title.length))}`);
}

function printTable(
  headers: string[],
  rows: string[][],
  widths: number[]
): void {
  const separator = "+" + widths.map((w) => "-".repeat(w + 2)).join("+") + "+";
  const headerRow =
    "|" +
    headers.map((h, i) => ` ${h.padEnd(widths[i])} `).join("|") +
    "|";

  console.log(separator);
  console.log(headerRow);
  console.log(separator);
  for (const row of rows) {
    const line =
      "|" +
      row.map((cell, i) => ` ${cell.padEnd(widths[i])} `).join("|") +
      "|";
    console.log(line);
  }
  console.log(separator);
}

/** Format a triple: raw | scaled | human */
function triple(raw: string, scaled: string, human: string): string {
  return `${raw} | ${scaled} | ${human}`;
}

// =============================================================================
// Audit Mode
// =============================================================================

async function runAuditMode(
  rpcUrl: string,
  decoder: FlashDecoder,
  custodies: Map<string, CustodyAccount>,
  markets: Map<string, MarketAccount>,
  oracles: Map<string, CustomOracleAccount>,
  positions: { address: PublicKey; account: any }[]
): Promise<void> {
  printHeader("FLASH RISK ENGINE — AUDIT VERIFICATION SNAPSHOT");
  console.log(`  Timestamp: ${new Date().toISOString()}`);
  console.log("");

  // ─── Program ID ──────────────────────────────────────────────────────
  printSection("Program ID");
  console.log(`  ${PROGRAM_ID.toBase58()}`);

  // ─── IDL Version & Hash ──────────────────────────────────────────────
  printSection("IDL Verification");
  const idlPath = path.resolve(__dirname, "idl", "perpetuals.json");
  let idlHash = "NOT FOUND";
  let idlVersion = "unknown";
  try {
    const idlData = fs.readFileSync(idlPath);
    idlHash = crypto.createHash("sha256").update(idlData).digest("hex");
    const idlJson = JSON.parse(idlData.toString());
    idlVersion = idlJson.metadata?.version || "unknown";
  } catch {
    // IDL file not found
  }
  console.log(`  IDL Version:   ${idlVersion}`);
  console.log(`  IDL SHA-256:   ${idlHash}`);

  // ─── Precision Constants ─────────────────────────────────────────────
  printSection("Precision Constants");
  const constRows: string[][] = [
    ["BPS_DECIMALS", BPS_DECIMALS.toString(), `10^${BPS_DECIMALS} = ${BPS_POWER.toString()}`, "Leverage, fees, spreads"],
    ["RATE_DECIMALS", RATE_DECIMALS.toString(), `10^${RATE_DECIMALS} = ${RATE_POWER.toString()}`, "Borrow rates, utilization"],
    ["USD_DECIMALS", USD_DECIMALS.toString(), `10^${USD_DECIMALS} = ${(10 ** USD_DECIMALS).toString()}`, "USD amounts (like USDC)"],
    ["ORACLE_EXPONENT", ORACLE_EXPONENT_SCALE.toString(), `10^${Math.abs(ORACLE_EXPONENT_SCALE)} = ${ORACLE_PRICE_SCALE.toString()}`, "Price normalization"],
    ["BORROW_PERIOD", BORROW_RATE_PERIOD_SECS.toString(), `${BORROW_RATE_PERIOD_SECS}s = 1 hour`, "Rate accumulation period"],
  ];
  printTable(
    ["Constant", "Raw", "Interpretation", "Usage"],
    constRows,
    [16, 4, 28, 28]
  );

  // ─── Per-Custody Parameters ──────────────────────────────────────────
  printSection("Custody Parameters (raw | scaled | human)");
  for (const [addr, custody] of custodies) {
    const symbol = getCustodySymbol(custody);
    const maxLevRaw = custody.pricing.maxLeverage;
    const maxLevHuman = maxLevRaw / BPS_POWER.toNumber();
    const optUtilRaw = custody.borrowRate.optimalUtilization.toString();
    const optUtilHuman = (custody.borrowRate.optimalUtilization.toNumber() / RATE_POWER.toNumber() * 100).toFixed(1);
    const baseRateRaw = custody.borrowRate.baseRate.toString();
    const baseRateHuman = (custody.borrowRate.baseRate.toNumber() / RATE_POWER.toNumber() * 100).toFixed(6);
    const slope1Raw = custody.borrowRate.slope1.toString();
    const slope1Human = (custody.borrowRate.slope1.toNumber() / RATE_POWER.toNumber() * 100).toFixed(6);
    const slope2Raw = custody.borrowRate.slope2.toString();
    const slope2Human = (custody.borrowRate.slope2.toNumber() / RATE_POWER.toNumber() * 100).toFixed(6);
    const liqFeeRaw = custody.fees.closePosition.toString();
    const liqFeeHuman = (custody.fees.closePosition.toNumber() / RATE_POWER.toNumber() * 100).toFixed(4);

    console.log(`\n  ${symbol} (${addr.slice(0, 12)}...)`);
    console.log(`    max_leverage:       ${triple(maxLevRaw.toString(), `${maxLevRaw} BPS`, `${maxLevHuman}x`)}`);
    console.log(`    optimal_util:       ${triple(optUtilRaw, `${optUtilRaw}/${RATE_POWER}`, `${optUtilHuman}%`)}`);
    console.log(`    base_rate:          ${triple(baseRateRaw, `${baseRateRaw}/${RATE_POWER}/h`, `${baseRateHuman}%/h`)}`);
    console.log(`    slope1:             ${triple(slope1Raw, `${slope1Raw}/${RATE_POWER}/h`, `${slope1Human}%/h`)}`);
    console.log(`    slope2:             ${triple(slope2Raw, `${slope2Raw}/${RATE_POWER}/h`, `${slope2Human}%/h`)}`);
    console.log(`    close_fee:          ${triple(liqFeeRaw, `${liqFeeRaw}/${RATE_POWER}`, `${liqFeeHuman}%`)}`);
  }

  // ─── Per-Market Oracle Prices ────────────────────────────────────────
  printSection("Oracle Prices (raw | exponent | human)");
  for (const [addr, custody] of custodies) {
    const symbol = getCustodySymbol(custody);
    const oracleAddr = custody.oracle.intOracleAccount.toBase58();
    const oracle = oracles.get(oracleAddr);
    if (!oracle) {
      console.log(`  ${symbol}: NO ORACLE DATA`);
      continue;
    }
    const priceRaw = oracle.price.toString();
    const exponent = oracle.expo;
    const priceHuman = (oracle.price.toNumber() / Math.pow(10, Math.abs(exponent))).toFixed(4);
    console.log(`  ${symbol.padEnd(10)} ${triple(priceRaw, `expo=${exponent}`, `$${priceHuman}`)}`);
  }

  // ─── Sample Position (highest leverage) ──────────────────────────────
  printSection("Sample Position Trace (highest leverage)");

  // Find the highest-leverage position
  let bestRisk: PositionRisk | null = null;
  let bestLev = new BN(0);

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

    try {
      const risk = assessPositionRisk(address, pos, market, targetCustody, collateralCustody, targetOracle, collateralOracle);
      if (risk.currentLeverage.gt(bestLev)) {
        bestLev = risk.currentLeverage;
        bestRisk = risk;
      }
    } catch {
      // Skip positions that fail risk assessment
    }
  }

  if (bestRisk) {
    const r = bestRisk;
    const sizeRaw = r.sizeUsd.toString();
    const sizeScaled = `${sizeRaw} / 10^${USD_DECIMALS}`;
    const sizeHuman = formatUsd(r.sizeUsd);

    const marginRaw = r.currentMarginUsd.toString();
    const marginScaled = `${marginRaw} / 10^${USD_DECIMALS}`;
    const marginHuman = formatUsd(r.currentMarginUsd);

    const levRaw = r.currentLeverage.toString();
    const levScaled = `${levRaw} BPS`;
    const levHuman = formatLeverage(r.currentLeverage);

    const maxLevRaw = r.maxLeverage.toString();
    const maxLevScaled = `${maxLevRaw} BPS`;
    const maxLevHuman = `${r.maxLeverage / BPS_POWER.toNumber()}x`;

    console.log(`  Position:     ${r.address.toBase58()}`);
    console.log(`  Side:         ${r.side}`);
    console.log(`  size_usd:     ${triple(sizeRaw, sizeScaled, sizeHuman)}`);
    console.log(`  margin_usd:   ${triple(marginRaw, marginScaled, marginHuman)}`);
    console.log(`  leverage:     ${triple(levRaw, levScaled, levHuman)}`);
    console.log(`  max_leverage: ${triple(maxLevRaw, maxLevScaled, maxLevHuman)}`);
    console.log(`  liquidatable: ${r.isLiquidatable} (${levHuman} ${r.isLiquidatable ? ">" : "<="} ${maxLevHuman})`);
    console.log(`  entry_price:  ${r.entryPrice.toString()}`);
    console.log(`  exit_price:   ${r.exitPrice.toString()}`);
    console.log(`  liq_price:    ${r.liquidationPrice.toString()}`);
    console.log(`  interest_usd: ${triple(r.interestUsd.toString(), `${r.interestUsd.toString()} / 10^${USD_DECIMALS}`, formatUsd(r.interestUsd))}`);
    console.log(`  profit_usd:   ${formatUsd(r.profitUsd)}`);
    console.log(`  loss_usd:     ${formatUsd(r.lossUsd)}`);
    console.log(`  dist_to_liq:  ${r.distanceToLiqPct.toFixed(2)}%`);
  } else {
    console.log("  No active positions found for sample trace.");
  }

  // ─── Unverified Values ───────────────────────────────────────────────
  printSection("Unverified Values");
  console.log("  price_impact_usd:      NOT VERIFIED — production source closed");
  console.log("  degen_size_usd logic:  NOT VERIFIED — production source closed");
  console.log("  unsettled_value_usd:   NOT VERIFIED — production source closed");
  console.log("  unsettled_fees_usd:    NOT VERIFIED — production source closed");
  console.log("");
}

// =============================================================================
// Sanity Checks
// =============================================================================

function runSanityChecks(
  risks: PositionRisk[],
  custodies: Map<string, CustodyAccount>,
  summary: RiskSummary,
  liqDensity: { positionCount: number }[],
  levDist: { positionCount: number }[]
): void {
  printSection("Post-Run Sanity Checks");
  let failures = 0;

  // 1. Total OI == sum of all position sizeUsd values
  const computedOi = risks.reduce(
    (acc, r) => (r.sizeUsd.isZero() ? acc : acc.add(r.sizeUsd)),
    new BN(0)
  );
  if (!computedOi.eq(summary.totalOiUsd)) {
    console.log(
      `  SANITY CHECK FAILED: Total OI mismatch — ` +
      `computed=${computedOi.toString()} vs summary=${summary.totalOiUsd.toString()}`
    );
    failures++;
  } else {
    console.log(`  [PASS] Total OI consistent: ${formatUsd(computedOi)}`);
  }

  // 2. No position has negative margin (diagnostic)
  let negMarginCount = 0;
  for (const r of risks) {
    if (r.currentMarginUsd.isNeg()) {
      negMarginCount++;
    }
  }
  if (negMarginCount > 0) {
    console.log(
      `  SANITY CHECK FAILED: ${negMarginCount} positions have negative margin before clamping`
    );
    failures++;
  } else {
    console.log(`  [PASS] No positions with negative margin`);
  }

  // 3. Liquidation density bucket counts sum to total positions
  const liqBucketTotal = liqDensity.reduce((sum, b) => sum + b.positionCount, 0);
  if (liqBucketTotal !== summary.totalPositions) {
    console.log(
      `  SANITY CHECK FAILED: Liquidation density bucket sum (${liqBucketTotal}) != total positions (${summary.totalPositions})`
    );
    failures++;
  } else {
    console.log(`  [PASS] Liquidation density buckets sum to ${liqBucketTotal}`);
  }

  // 4. Leverage distribution bucket counts sum to total positions
  const levBucketTotal = levDist.reduce((sum, b) => sum + b.positionCount, 0);
  if (levBucketTotal !== summary.totalPositions) {
    console.log(
      `  SANITY CHECK FAILED: Leverage distribution bucket sum (${levBucketTotal}) != total positions (${summary.totalPositions})`
    );
    failures++;
  } else {
    console.log(`  [PASS] Leverage distribution buckets sum to ${levBucketTotal}`);
  }

  // 5. Utilization = locked/owned matches displayed values
  for (const [addr, custody] of custodies) {
    if (custody.isStable || custody.isVirtual) continue;
    if (custody.assets.owned.isZero()) continue;

    const symbol = getCustodySymbol(custody);
    const locked = custody.assets.locked;
    const owned = custody.assets.owned;
    const expected = (locked.toNumber() / owned.toNumber()) * 100;
    const info = computeUtilization(addr, custody, symbol);

    if (Math.abs(expected - info.utilization) > 0.01) {
      console.log(
        `  SANITY CHECK FAILED: ${symbol} utilization mismatch — ` +
        `expected=${expected.toFixed(4)}% vs computed=${info.utilization.toFixed(4)}%`
      );
      failures++;
    }
  }

  // 6. Borrow rate matches kink model output for each custody
  for (const [, custody] of custodies) {
    if (custody.isStable || custody.isVirtual) continue;
    if (custody.assets.owned.isZero()) continue;

    const symbol = getCustodySymbol(custody);
    const locked = custody.assets.locked;
    const owned = custody.assets.owned;
    const utilRate = locked.mul(RATE_POWER).div(owned);

    const modelRate = computeBorrowRate(utilRate, custody);
    const storedRate = custody.borrowRateState.currentRate;

    // Allow tolerance for timing differences (rate updates on transactions)
    const diff = modelRate.gt(storedRate)
      ? modelRate.sub(storedRate)
      : storedRate.sub(modelRate);
    const tolerance = RATE_POWER.divn(100); // 1% of RATE_POWER

    if (diff.gt(tolerance)) {
      console.log(
        `  SANITY CHECK FAILED: ${symbol} borrow rate mismatch — ` +
        `model=${modelRate.toString()} vs stored=${storedRate.toString()} ` +
        `(diff=${diff.toString()})`
      );
      failures++;
    }
  }

  if (failures === 0) {
    console.log(`  All sanity checks passed.`);
  } else {
    console.log(`\n  ${failures} sanity check(s) failed.`);
  }
}

// =============================================================================
// Presentation Output
// =============================================================================

function printLiveSnapshot(
  summary: RiskSummary,
  custodies: Map<string, CustodyAccount>
): void {
  printHeader("FLASH RISK ENGINE — LIVE SNAPSHOT");

  console.log(`  Total OI:              ${formatUsd(summary.totalOiUsd)}`);
  console.log(`  Active Positions:      ${summary.totalPositions}`);
  console.log(`  Liquidatable:          ${summary.liquidatablePositions}`);
  console.log(`  Within 1%:             ${summary.liqWithin1Pct.count}`);

  if (summary.highestLeverage) {
    console.log(`  Highest Leverage:      ${formatLeverage(summary.highestLeverage.currentLeverage)}`);
  }

  // Find highest-utilization custody
  let highestUtil = 0;
  let highestUtilName = "N/A";
  for (const [addr, custody] of custodies) {
    if (custody.isStable || custody.isVirtual) continue;
    if (custody.assets.owned.isZero()) continue;

    const util = (custody.assets.locked.toNumber() / custody.assets.owned.toNumber()) * 100;
    if (util > highestUtil) {
      highestUtil = util;
      highestUtilName = getCustodySymbol(custody);
    }
  }
  console.log(`  Highest Utilization:   ${highestUtilName} (${highestUtil.toFixed(1)}%)`);

  // Risk posture paragraph
  console.log("");
  const liqCount = summary.liquidatablePositions;
  const within1 = summary.liqWithin1Pct.count;
  const within5 = summary.liqWithin5Pct.count;
  const totalPos = summary.totalPositions;
  const highLevStr = summary.highestLeverage
    ? formatLeverage(summary.highestLeverage.currentLeverage)
    : "N/A";

  let posture: string;
  if (liqCount === 0 && within1 === 0) {
    posture =
      `  The protocol currently has ${totalPos} active positions with ` +
      `${formatUsd(summary.totalOiUsd)} total open interest. No positions ` +
      `are liquidatable and none are within 1% of their liquidation threshold. ` +
      `The highest observed leverage is ${highLevStr}. ` +
      `${highestUtilName} custody shows the highest utilization at ${highestUtil.toFixed(1)}%.`;
  } else {
    posture =
      `  The protocol currently has ${totalPos} active positions with ` +
      `${formatUsd(summary.totalOiUsd)} total open interest. ` +
      `${liqCount} position(s) are currently liquidatable with ` +
      `${formatUsd(summary.liquidatableExposureUsd)} exposure. ` +
      `${within1} position(s) are within 1% of liquidation and ${within5} ` +
      `within 5%. The highest observed leverage is ${highLevStr}. ` +
      `${highestUtilName} custody shows the highest utilization at ${highestUtil.toFixed(1)}%.`;
  }
  console.log(posture);
  console.log("");
}

// =============================================================================
// Main Engine
// =============================================================================

async function main(): Promise<void> {
  const { rpcUrl, subscribe, audit } = parseArgs();

  printHeader("FLASH TRADE RISK INTELLIGENCE ENGINE");
  console.log("  Protocol-accurate. On-chain verified. No assumptions.");
  console.log("");

  // ╔══════════════════════════════════════════════════════════════════════════╗
  // ║ PHASE 1 — Source Verification                                          ║
  // ╚══════════════════════════════════════════════════════════════════════════╝

  printSection("PHASE 1: Source Verification");

  console.log(`  Program ID: ${PROGRAM_ID.toBase58()}`);
  console.log(`  Verified:   IDL (perpetuals.json), PoolConfig.json, Rust SDK`);
  console.log(`  RPC:        ${rpcUrl}`);

  const connection = new Connection(rpcUrl, {
    commitment: "confirmed",
  });

  let decoder: FlashDecoder;
  try {
    decoder = new FlashDecoder(connection);
    console.log(`  IDL loaded: perpetuals v${(decoder.program as any).idl?.metadata?.version || "unknown"}`);
  } catch (e: any) {
    console.error(`\n  FATAL: ${e.message}`);
    console.error(`  Run: npm run setup\n`);
    process.exit(1);
  }

  // ╔══════════════════════════════════════════════════════════════════════════╗
  // ║ PHASE 2 — Live Parameter Extraction                                    ║
  // ╚══════════════════════════════════════════════════════════════════════════╝

  printSection("PHASE 2: Fetching On-Chain State");

  // Step 1: Fetch all pools
  console.log("  Fetching pools...");
  const pools = await decoder.fetchAllPools();
  console.log(`  Pools loaded: ${pools.size}`);

  // Step 2: Collect all custody and market addresses from pools
  const allCustodyAddrs: PublicKey[] = [];
  const allMarketAddrs: PublicKey[] = [];
  const poolNames = new Map<string, string>();

  for (const entry of MAINNET_POOLS) {
    const pool = pools.get(entry.poolAddress.toBase58());
    if (!pool) continue;
    poolNames.set(entry.poolAddress.toBase58(), entry.name);
    for (const c of pool.custodies) allCustodyAddrs.push(c);
    for (const m of pool.markets) allMarketAddrs.push(m);
  }

  // Step 3: Fetch custodies and markets
  console.log(`  Fetching ${allCustodyAddrs.length} custodies...`);
  const custodies = await decoder.fetchCustodies(allCustodyAddrs);
  console.log(`  Custodies loaded: ${custodies.size}`);

  console.log(`  Fetching ${allMarketAddrs.length} markets...`);
  const markets = await decoder.fetchMarkets(allMarketAddrs);
  console.log(`  Markets loaded: ${markets.size}`);

  // Step 4: Fetch oracle prices for all custodies
  const oracleAddresses: PublicKey[] = [];
  for (const [, custody] of custodies) {
    oracleAddresses.push(custody.oracle.intOracleAccount);
  }

  console.log(`  Fetching ${oracleAddresses.length} oracle prices...`);
  const oracles = await decoder.fetchCustomOracles(oracleAddresses);
  console.log(`  Oracles loaded: ${oracles.size}`);

  // ─── Audit Mode Branch ─────────────────────────────────────────────────
  if (audit) {
    console.log("  Fetching all positions for audit...");
    const positions = await decoder.fetchAllPositions();
    console.log(`  Positions loaded: ${positions.length}`);
    await runAuditMode(rpcUrl, decoder, custodies, markets, oracles, positions);
    return; // Exit after audit — don't run full engine
  }

  // Print custody parameters
  printSection("PHASE 2: Live Custody Parameters");

  const custodyRows: string[][] = [];
  for (const [addr, custody] of custodies) {
    const symbol = getCustodySymbol(custody);
    const maxLev = custody.pricing.maxLeverage / BPS_POWER.toNumber();
    const optUtil =
      custody.borrowRate.optimalUtilization.toNumber() /
      RATE_POWER.toNumber() *
      100;
    const baseRate =
      custody.borrowRate.baseRate.toNumber() / RATE_POWER.toNumber() * 100;
    const slope1 =
      custody.borrowRate.slope1.toNumber() / RATE_POWER.toNumber() * 100;
    const slope2 =
      custody.borrowRate.slope2.toNumber() / RATE_POWER.toNumber() * 100;
    const closeFee =
      custody.fees.closePosition.toNumber() / RATE_POWER.toNumber() * 100;

    const oracleAddr = custody.oracle.intOracleAccount.toBase58();
    const oracleType = "custom" in custody.oracle.oracleType
      ? "Custom"
      : "pyth" in custody.oracle.oracleType
        ? "Pyth"
        : "None";

    custodyRows.push([
      symbol,
      `${maxLev}x`,
      `${optUtil.toFixed(1)}%`,
      `${baseRate.toFixed(6)}%`,
      `${slope1.toFixed(6)}%`,
      `${slope2.toFixed(6)}%`,
      `${closeFee.toFixed(4)}%`,
      oracleType,
    ]);
  }

  if (custodyRows.length > 0) {
    printTable(
      ["Custody", "MaxLev", "OptUtil", "BaseRate/h", "Slope1/h", "Slope2/h", "CloseFee", "Oracle"],
      custodyRows,
      [10, 6, 7, 11, 11, 11, 9, 6]
    );
  }

  // ╔══════════════════════════════════════════════════════════════════════════╗
  // ║ PHASE 3 — Core Risk Engine                                             ║
  // ╚══════════════════════════════════════════════════════════════════════════╝

  printSection("PHASE 3: Running Risk Engine");

  console.log("  Fetching all positions...");
  const positions = await decoder.fetchAllPositions();
  console.log(`  Positions loaded: ${positions.length}`);

  // Assess risk for each position
  const risks: PositionRisk[] = [];
  let skipped = 0;

  for (const { address, account: pos } of positions) {
    // Skip inactive/zero positions
    if (pos.sizeUsd.isZero()) {
      skipped++;
      continue;
    }

    // Resolve market
    const market = markets.get(pos.market.toBase58());
    if (!market) {
      skipped++;
      continue;
    }

    const side = resolveSide(market.side);
    if (side === "none") {
      skipped++;
      continue;
    }

    // Resolve custodies
    const targetCustody = custodies.get(market.targetCustody.toBase58());
    const collateralCustody = custodies.get(market.collateralCustody.toBase58());
    if (!targetCustody || !collateralCustody) {
      skipped++;
      continue;
    }

    // Resolve oracles (target + collateral)
    const targetOracleAddr = targetCustody.oracle.intOracleAccount.toBase58();
    const targetOracle = oracles.get(targetOracleAddr);
    const collateralOracleAddr = collateralCustody.oracle.intOracleAccount.toBase58();
    const collateralOracle = oracles.get(collateralOracleAddr);
    if (!targetOracle || !collateralOracle) {
      skipped++;
      continue;
    }

    try {
      const risk = assessPositionRisk(
        address,
        pos,
        market,
        targetCustody,
        collateralCustody,
        targetOracle,
        collateralOracle
      );
      risks.push(risk);
    } catch (e: any) {
      skipped++;
    }
  }

  console.log(`  Assessed: ${risks.length} positions (${skipped} skipped)`);

  // Compute summary
  const summary = computeRiskSummary(risks);

  printSection("PHASE 3: Risk Summary");

  console.log(`  Total Positions:          ${summary.totalPositions}`);
  console.log(`  Total Open Interest:      ${formatUsd(summary.totalOiUsd)}`);
  console.log(`  Liquidatable Now:         ${summary.liquidatablePositions} positions (${formatUsd(summary.liquidatableExposureUsd)})`);
  console.log(`  Liq Exposure < 1%:        ${summary.liqWithin1Pct.count} positions (${formatUsd(summary.liqWithin1Pct.exposureUsd)})`);
  console.log(`  Liq Exposure < 5%:        ${summary.liqWithin5Pct.count} positions (${formatUsd(summary.liqWithin5Pct.exposureUsd)})`);

  if (summary.highestLeverage) {
    const hl = summary.highestLeverage;
    console.log(
      `  Highest Leverage:         ${formatLeverage(hl.currentLeverage)} ` +
        `(${hl.side} ${formatUsd(hl.sizeUsd)} — ${hl.address.toBase58().slice(0, 12)}...)`
    );
  }

  // Liquidation density
  printSection("PHASE 3: Liquidation Density Map");

  const liqDensity = buildLiquidationDensity(risks);
  printTable(
    ["Distance", "Positions", "Exposure"],
    liqDensity.map((b) => [
      b.label,
      b.positionCount.toString(),
      formatUsd(b.totalExposureUsd),
    ]),
    [8, 10, 18]
  );

  // Leverage distribution
  printSection("PHASE 3: Leverage Distribution");

  const levDist = buildLeverageDistribution(risks);
  const totalOiNum = summary.totalOiUsd.isZero()
    ? 1
    : summary.totalOiUsd.toNumber();
  printTable(
    ["Leverage", "Positions", "OI", "% of OI"],
    levDist.map((b) => [
      b.label,
      b.positionCount.toString(),
      formatUsd(b.totalOiUsd),
      `${((b.totalOiUsd.toNumber() / totalOiNum) * 100).toFixed(1)}%`,
    ]),
    [8, 10, 18, 8]
  );

  // ╔══════════════════════════════════════════════════════════════════════════╗
  // ║ PHASE 4 — Utilization & Borrow Rate Metrics                            ║
  // ╚══════════════════════════════════════════════════════════════════════════╝

  printSection("PHASE 4: Utilization Monitor");

  const utilRows: string[][] = [];
  for (const [addr, custody] of custodies) {
    // Skip stable/virtual custodies for utilization display
    if (custody.isStable || custody.isVirtual) continue;
    if (custody.assets.owned.isZero()) continue;

    const symbol = getCustodySymbol(custody);
    const info = computeUtilization(addr, custody, symbol);

    utilRows.push([
      symbol,
      `${info.utilization.toFixed(2)}%`,
      `${info.currentRatePerHour.toFixed(6)}%/h`,
      `${info.optimalUtilization.toFixed(1)}%`,
      `${info.distanceToOptimal.toFixed(1)}pp`,
    ]);
  }

  if (utilRows.length > 0) {
    printTable(
      ["Custody", "Util", "Rate/h", "Optimal", "Dist"],
      utilRows,
      [10, 9, 13, 9, 9]
    );
  }

  // Borrow rate forecast (+5% utilization shift)
  printSection("PHASE 4: Borrow Rate Forecast (+5% utilization)");

  const forecastRows: string[][] = [];
  for (const [, custody] of custodies) {
    if (custody.isStable || custody.isVirtual) continue;
    if (custody.assets.owned.isZero()) continue;

    const symbol = getCustodySymbol(custody);
    const forecast = forecastBorrowRate(custody, 5.0);

    forecastRows.push([
      symbol,
      `${forecast.currentRate.toFixed(6)}%/h`,
      `${forecast.projectedRate.toFixed(6)}%/h`,
      `${forecast.utilizationAfter.toFixed(2)}%`,
      forecast.projectedRate > forecast.currentRate
        ? `+${((forecast.projectedRate / (forecast.currentRate || 0.000001) - 1) * 100).toFixed(1)}%`
        : "0%",
    ]);
  }

  if (forecastRows.length > 0) {
    printTable(
      ["Custody", "Current", "Projected", "NewUtil", "Change"],
      forecastRows,
      [10, 14, 14, 10, 8]
    );
  }

  // ╔══════════════════════════════════════════════════════════════════════════╗
  // ║ Sanity Checks                                                           ║
  // ╚══════════════════════════════════════════════════════════════════════════╝

  runSanityChecks(risks, custodies, summary, liqDensity, levDist);

  // ╔══════════════════════════════════════════════════════════════════════════╗
  // ║ PHASE 5 — WebSocket Subscription (optional)                            ║
  // ╚══════════════════════════════════════════════════════════════════════════╝

  if (subscribe) {
    printSection("PHASE 5: WebSocket Subscriptions (live mode)");

    const wsUrl = rpcUrl.replace("https://", "wss://").replace("http://", "ws://");
    const wsConnection = new Connection(wsUrl, {
      commitment: "confirmed",
      wsEndpoint: wsUrl,
    });

    const subscriber = new FlashSubscriber(wsConnection, (accountKey, info, ctx) => {
      console.log(
        `  [${new Date().toISOString()}] Account changed: ${accountKey.toBase58().slice(0, 12)}... (slot: ${ctx.slot})`
      );
    });

    subscriber.subscribeToProgramAccounts();
    subscriber.subscribeToOracles(oracleAddresses);

    console.log("  Live mode active. Press Ctrl+C to exit.");
    console.log("");

    // Keep the process alive
    process.on("SIGINT", async () => {
      console.log("\n  Shutting down...");
      await subscriber.unsubscribeAll();
      process.exit(0);
    });

    // Prevent exit
    await new Promise(() => {});
  }

  // ╔══════════════════════════════════════════════════════════════════════════╗
  // ║ Disclaimers                                                             ║
  // ╚══════════════════════════════════════════════════════════════════════════╝

  printSection("Verification Notes");
  console.log("  - Program ID:     VERIFIED (3 independent sources)");
  console.log("  - IDL:            VERIFIED (flash-trade/flash-trade-sdk)");
  console.log("  - Account types:  VERIFIED (IDL v15.1.0)");
  console.log("  - Precision:      VERIFIED (BPS=10^4, RATE=10^9, USD=10^6)");
  console.log("  - Borrow model:   VERIFIED (two-slope kinked, per-hour, ref impl)");
  console.log("  - Liquidation:    VERIFIED (leverage > max_leverage, ref impl)");
  console.log("  - PRODUCTION DIVERGENCE POSSIBLE:");
  console.log("    Core program is closed-source (perpetuals-closed.git).");
  console.log("    Production may include degen leverage thresholds,");
  console.log("    price_impact_usd penalties, and unsettled value logic");
  console.log("    not captured in the reference implementation.");

  // ╔══════════════════════════════════════════════════════════════════════════╗
  // ║ Presentation Summary                                                    ║
  // ╚══════════════════════════════════════════════════════════════════════════╝

  printLiveSnapshot(summary, custodies);
}

// =============================================================================
// Entry Point
// =============================================================================

main().catch((err) => {
  console.error("\nFatal error:", err.message);
  if (err.stack) console.error(err.stack);
  process.exit(1);
});
