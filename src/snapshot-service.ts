/**
 * Flash Risk Engine — Snapshot Service
 *
 * Runs the full engine pipeline and returns a JSON-serializable snapshot.
 * Used by the dashboard API routes via file-based caching.
 *
 * Usage:
 *   import { generateSnapshot } from "./snapshot-service";
 *   const snapshot = await generateSnapshot(rpcUrl);
 *   fs.writeFileSync("snapshot.json", JSON.stringify(snapshot));
 */

import { Connection, PublicKey } from "@solana/web3.js";
import BN from "bn.js";
import { FlashDecoder } from "./decoder";
import { assessPositionRisk, resolveSide } from "./risk-engine";
import {
  computeRiskSummary,
  buildLiquidationDensity,
  buildLeverageDistribution,
  computeUtilization,
  forecastBorrowRate,
} from "./metrics";
import { PROGRAM_ID, BPS_POWER, RATE_POWER } from "./constants";
import { MAINNET_POOLS } from "./pool-config";
import {
  PositionRisk,
  CustodyAccount,
  CustomOracleAccount,
  PositionAccount,
} from "./types";

// =============================================================================
// BN Conversion Helpers
// =============================================================================

function bnUsd(bn: BN): number {
  return bn.toNumber() / 1e6;
}

function bnLev(bn: BN): number {
  if (bn.eq(new BN(Number.MAX_SAFE_INTEGER))) return Infinity;
  return bn.toNumber() / 1e4;
}

function bnPriceHuman(raw: BN, expo: number): number {
  return Number(raw.toString()) * Math.pow(10, expo);
}

// =============================================================================
// Mint-to-Symbol Map (duplicated from cli.ts for module independence)
// =============================================================================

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
  "98sMhvDwXj1RQi5c5Mndm3vPe9cBqPrbLaufMXFNMh5g": "HYPE",
  METvsvVRapdj9cFLzq4Tr43xK4tAjQfwX76z3n6mWQL: "MET",
  A7bdiYdS5GjqGFtxf17ppRHtDKPkkRqbKtR27dxvQXaS: "ZEC",
  BNBXenUbd8ixdDBJWs56yBFEapFvY9LHp8J1mwY3de5: "BNB",
  pumpCmXqMfrsAkQ5r49WcJnRayYRqmXz6ae8H7H9Dfn: "PUMP",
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
// Snapshot Generation
// =============================================================================

export async function generateSnapshot(rpcUrl: string): Promise<Record<string, any>> {
  const startTime = Date.now();

  const connection = new Connection(rpcUrl, { commitment: "confirmed" });
  const decoder = new FlashDecoder(connection);
  const slot = await connection.getSlot();
  const idlVersion = (decoder.program as any).idl?.metadata?.version || "unknown";

  // ─── Fetch Pools ──────────────────────────────────────────────────────
  const pools = await decoder.fetchAllPools();

  const allCustodyAddrs: PublicKey[] = [];
  const allMarketAddrs: PublicKey[] = [];
  for (const entry of MAINNET_POOLS) {
    const pool = pools.get(entry.poolAddress.toBase58());
    if (!pool) continue;
    for (const c of pool.custodies) allCustodyAddrs.push(c);
    for (const m of pool.markets) allMarketAddrs.push(m);
  }

  // ─── Fetch Custodies, Markets, Oracles ────────────────────────────────
  const custodies = await decoder.fetchCustodies(allCustodyAddrs);
  const markets = await decoder.fetchMarkets(allMarketAddrs);

  const oracleAddresses: PublicKey[] = [];
  for (const [, custody] of custodies) {
    oracleAddresses.push(custody.oracle.intOracleAccount);
  }
  const oracles = await decoder.fetchCustomOracles(oracleAddresses);

  // ─── Fetch Positions & Run Risk Engine ────────────────────────────────
  const positions = await decoder.fetchAllPositions();

  const risks: PositionRisk[] = [];
  const skipReasons: Record<string, number> = {
    zero_size: 0,
    missing_market: 0,
    invalid_side: 0,
    missing_custody: 0,
    missing_oracle: 0,
    computation_error: 0,
  };
  const dataIntegrityCounts: Record<string, number> = {
    valid: 0,
    stale_oracle: 0,
  };
  let staleOracleCount = 0;
  let riskErrors = 0;

  // Store raw data for trace lookups
  const positionRawMap = new Map<string, {
    pos: PositionAccount;
    targetCustody: CustodyAccount;
    collateralCustody: CustodyAccount;
    targetOracle: CustomOracleAccount;
    collateralOracle: CustomOracleAccount;
    market: any;
  }>();

  for (const { address, account: pos } of positions) {
    if (pos.sizeUsd.isZero()) { skipReasons.zero_size++; continue; }

    const market = markets.get(pos.market.toBase58());
    if (!market) { skipReasons.missing_market++; continue; }

    const side = resolveSide(market.side);
    if (side === "none") { skipReasons.invalid_side++; continue; }

    const targetCustody = custodies.get(market.targetCustody.toBase58());
    const collateralCustody = custodies.get(market.collateralCustody.toBase58());
    if (!targetCustody || !collateralCustody) { skipReasons.missing_custody++; continue; }

    const targetOracle = oracles.get(targetCustody.oracle.intOracleAccount.toBase58());
    const collateralOracle = oracles.get(collateralCustody.oracle.intOracleAccount.toBase58());
    if (!targetOracle || !collateralOracle) { skipReasons.missing_oracle++; continue; }

    try {
      const risk = assessPositionRisk(address, pos, market, targetCustody, collateralCustody, targetOracle, collateralOracle);
      risks.push(risk);

      dataIntegrityCounts[risk.dataIntegrity] = (dataIntegrityCounts[risk.dataIntegrity] || 0) + 1;
      if (risk.dataIntegrity === "stale_oracle") staleOracleCount++;

      // Store raw data for trace
      positionRawMap.set(address.toBase58(), {
        pos, targetCustody, collateralCustody, targetOracle, collateralOracle, market,
      });
    } catch (e: any) {
      riskErrors++;
      skipReasons.computation_error++;
    }
  }

  // ─── Compute Aggregates ───────────────────────────────────────────────
  const summary = computeRiskSummary(risks);
  const liqDensity = buildLiquidationDensity(risks);
  const levDist = buildLeverageDistribution(risks);

  const totalOiNum = summary.totalOiUsd.isZero() ? 1 : summary.totalOiUsd.toNumber();

  // ─── Custody Utilization ──────────────────────────────────────────────
  const custodyUtil: any[] = [];
  let highestUtil = { custody: "", utilization: 0 };
  let highestRate = { custody: "", ratePerHour: 0 };

  for (const [addr, custody] of custodies) {
    if (custody.isStable || custody.isVirtual) continue;
    if (custody.assets.owned.isZero()) continue;

    const symbol = getCustodySymbol(custody);
    const info = computeUtilization(addr, custody, symbol);
    const forecast = forecastBorrowRate(custody, 5.0);
    const maxLev = custody.pricing.maxLeverage / BPS_POWER.toNumber();

    custodyUtil.push({
      symbol,
      utilization: info.utilization,
      optimalUtilization: info.optimalUtilization,
      currentRatePerHour: info.currentRatePerHour,
      maxLeverage: maxLev,
      locked: custody.assets.locked.toString(),
      owned: custody.assets.owned.toString(),
      distanceToOptimal: info.distanceToOptimal,
      forecastRate: forecast.projectedRate,
      forecastUtil: forecast.utilizationAfter,
    });

    if (info.utilization > highestUtil.utilization) {
      highestUtil = { custody: symbol, utilization: info.utilization };
    }
    if (info.currentRatePerHour > highestRate.ratePerHour) {
      highestRate = { custody: symbol, ratePerHour: info.currentRatePerHour };
    }
  }

  // ─── Serialize Positions ──────────────────────────────────────────────
  const curtime = Math.floor(Date.now() / 1000);
  const serializedPositions = risks.map((r) => {
    const raw = positionRawMap.get(r.address.toBase58());
    const pos = raw?.pos;
    const tOracle = raw?.targetOracle;
    const cOracle = raw?.collateralOracle;
    const tCustody = raw?.targetCustody;
    const cCustody = raw?.collateralCustody;

    return {
      address: r.address.toBase58(),
      owner: r.owner.toBase58(),
      side: r.side,
      symbol: tCustody ? getCustodySymbol(tCustody) : "???",
      dataIntegrity: r.dataIntegrity,
      sizeUsd: bnUsd(r.sizeUsd),
      collateralUsd: bnUsd(r.collateralUsd),
      entryPrice: r.entryPrice.toString(),
      currentPrice: r.currentPrice.toString(),
      exitPrice: r.exitPrice.toString(),
      profitUsd: bnUsd(r.profitUsd),
      lossUsd: bnUsd(r.lossUsd),
      interestUsd: bnUsd(r.interestUsd),
      marginUsd: bnUsd(r.currentMarginUsd),
      leverageBps: r.currentLeverage.toNumber(),
      leverageHuman: bnLev(r.currentLeverage),
      maxLeverageBps: r.maxLeverage,
      maxLeverageHuman: r.maxLeverage / BPS_POWER.toNumber(),
      isLiquidatable: r.isLiquidatable,
      distanceToLiqPct: r.distanceToLiqPct,
      liquidationPrice: r.liquidationPrice.toString(),
      marketAddress: r.marketAddress.toBase58(),
      // Trace-level detail
      raw: pos ? {
        sizeUsdRaw: pos.sizeUsd.toString(),
        collateralUsdRaw: pos.collateralUsd.toString(),
        lockedAmount: pos.lockedAmount.toString(),
        lockedDecimals: pos.lockedDecimals,
        lockedUsd: pos.lockedUsd.toString(),
        entryPriceRaw: pos.entryPrice.price.toString(),
        entryPriceExponent: pos.entryPrice.exponent,
        cumulativeLockFeeSnapshot: pos.cumulativeLockFeeSnapshot.toString(),
        openTime: pos.openTime.toNumber(),
        degenSizeUsd: pos.degenSizeUsd.toString(),
        unsettledValueUsd: pos.unsettledValueUsd.toString(),
        unsettledFeesUsd: pos.unsettledFeesUsd.toString(),
      } : null,
      targetOracle: tOracle ? {
        address: tCustody!.oracle.intOracleAccount.toBase58(),
        priceRaw: tOracle.price.toString(),
        expo: tOracle.expo,
        conf: tOracle.conf.toString(),
        ema: tOracle.ema.toString(),
        publishTime: tOracle.publishTime.toNumber(),
        stalenessSec: curtime - tOracle.publishTime.toNumber(),
        maxPriceAgeSec: tCustody!.oracle.maxPriceAgeSec,
      } : null,
      collateralOracle: cOracle ? {
        address: cCustody!.oracle.intOracleAccount.toBase58(),
        priceRaw: cOracle.price.toString(),
        expo: cOracle.expo,
        publishTime: cOracle.publishTime.toNumber(),
        stalenessSec: curtime - cOracle.publishTime.toNumber(),
      } : null,
      custodyParams: tCustody ? {
        maxLeverageBps: tCustody.pricing.maxLeverage,
        maxLeverageHuman: tCustody.pricing.maxLeverage / BPS_POWER.toNumber(),
        closeFeeRaw: tCustody.fees.closePosition.toString(),
        tradeSpreadMin: tCustody.pricing.tradeSpreadMin.toString(),
        tradeSpreadMax: tCustody.pricing.tradeSpreadMax.toString(),
      } : null,
      borrowState: cCustody ? {
        currentRate: cCustody.borrowRateState.currentRate.toString(),
        cumulativeLockFee: cCustody.borrowRateState.cumulativeLockFee.toString(),
        lastUpdate: cCustody.borrowRateState.lastUpdate.toNumber(),
      } : null,
    };
  });

  // ─── RPC Health ───────────────────────────────────────────────────────
  const totalExpected = allCustodyAddrs.length + allMarketAddrs.length + oracleAddresses.length;
  const totalFetched = custodies.size + markets.size + oracles.size;
  const fetchConsistency = totalExpected > 0 ? (totalFetched / totalExpected) * 100 : 100;
  const rpcCallEstimate = MAINNET_POOLS.length +
    Math.ceil(allCustodyAddrs.length / 4) +
    Math.ceil(allMarketAddrs.length / 4) +
    Math.ceil(oracleAddresses.length / 4) + 1;
  const totalSkipped = Object.values(skipReasons).reduce((a, b) => a + b, 0);
  const errorRate = (riskErrors / Math.max(1, risks.length + riskErrors)) * 100;

  const durationMs = Date.now() - startTime;
  const mem = process.memoryUsage();

  // ─── Build Snapshot ───────────────────────────────────────────────────
  return {
    meta: {
      slot,
      timestamp: new Date().toISOString(),
      durationMs,
      rpcUrl,
      programId: PROGRAM_ID.toBase58(),
      idlVersion,
      deterministic: true,
    },
    summary: {
      totalPositions: summary.totalPositions,
      totalOiUsd: bnUsd(summary.totalOiUsd),
      liquidatablePositions: summary.liquidatablePositions,
      liquidatableExposureUsd: bnUsd(summary.liquidatableExposureUsd),
      liqWithin1Pct: { count: summary.liqWithin1Pct.count, exposureUsd: bnUsd(summary.liqWithin1Pct.exposureUsd) },
      liqWithin5Pct: { count: summary.liqWithin5Pct.count, exposureUsd: bnUsd(summary.liqWithin5Pct.exposureUsd) },
      highestLeverage: summary.highestLeverage ? {
        value: bnLev(summary.highestLeverage.currentLeverage),
        address: summary.highestLeverage.address.toBase58(),
        side: summary.highestLeverage.side,
        sizeUsd: bnUsd(summary.highestLeverage.sizeUsd),
      } : null,
      highestUtilization: highestUtil.utilization > 0 ? highestUtil : null,
      highestBorrowRate: highestRate.ratePerHour > 0 ? highestRate : null,
    },
    liquidationDensity: liqDensity.map((b) => ({
      label: b.label,
      positionCount: b.positionCount,
      exposureUsd: bnUsd(b.totalExposureUsd),
    })),
    leverageDistribution: levDist.map((b) => ({
      label: b.label,
      positionCount: b.positionCount,
      oiUsd: bnUsd(b.totalOiUsd),
      oiPct: (b.totalOiUsd.toNumber() / totalOiNum) * 100,
    })),
    custodyUtilization: custodyUtil,
    rpcHealth: {
      status: fetchConsistency >= 90 ? "OK" : "DEGRADED",
      callCount: rpcCallEstimate,
      errorRate,
      fetchConsistency,
      staleOracles: staleOracleCount,
    },
    dataReport: {
      poolsFetched: pools.size,
      poolsFailed: MAINNET_POOLS.length - pools.size,
      custodiesFetched: custodies.size,
      custodiesFailed: allCustodyAddrs.length - custodies.size,
      marketsFetched: markets.size,
      marketsFailed: allMarketAddrs.length - markets.size,
      oraclesFetched: oracles.size,
      oraclesFailed: oracleAddresses.length - oracles.size,
      positionsFetched: positions.length,
      positionsAssessed: risks.length,
      positionsSkipped: totalSkipped,
      skipReasons,
      staleOracles: staleOracleCount,
      dataIntegrityCounts,
      decodeSuccessRate: totalExpected > 0 ? (totalFetched / totalExpected) * 100 : 100,
      memoryUsage: {
        heapUsed: mem.heapUsed,
        heapTotal: mem.heapTotal,
        rss: mem.rss,
      },
    },
    positions: serializedPositions,
  };
}
