/**
 * Flash Trade Perpetuals — TypeScript Type Definitions
 *
 * These interfaces match the on-chain account layouts as defined in the
 * canonical IDL (perpetuals.json v15.1.0).
 *
 * Source: flash-trade/flash-trade-sdk  SDK/src/idl/perpetuals.json
 *
 * Type mapping for Anchor deserialization:
 *   u8, u16, u32      → number
 *   u64, i64, u128     → BN
 *   pubkey             → PublicKey
 *   bool               → boolean
 *   [u8; N]            → number[] | Buffer
 *   enum               → object with variant key
 */

import BN from "bn.js";
import { PublicKey } from "@solana/web3.js";

// =============================================================================
// Enums
// =============================================================================

export type Side = { none: {} } | { long: {} } | { short: {} };

export type OracleType = { none: {} } | { custom: {} } | { pyth: {} };

export type FeesMode = { fixed: {} } | { linear: {} };

// =============================================================================
// Sub-structs
// =============================================================================

/** Oracle price with exponent. Normalized to ORACLE_EXPONENT_SCALE (-9). */
export interface OraclePrice {
  price: BN; // u64
  exponent: number; // i32
}

export interface OracleParams {
  intOracleAccount: PublicKey;
  extOracleAccount: PublicKey;
  oracleType: OracleType;
  maxDivergenceBps: BN; // u64
  maxConfBps: BN; // u64
  maxPriceAgeSec: number; // u32
  maxBackupAgeSec: number; // u32
}

/**
 * PricingParams — IDL canonical types.
 * NOTE: In the IDL, leverage fields are u32. In the Rust SDK reader, they are u64.
 * The IDL is authoritative for the production program.
 */
export interface PricingParams {
  tradeSpreadMin: BN; // u64, in 100ths of bps
  tradeSpreadMax: BN; // u64, in 100ths of bps
  swapSpread: BN; // u64, BPS_DECIMALS
  minInitLeverage: number; // u32, BPS_DECIMALS
  minInitDegenLeverage: number; // u32
  maxInitLeverage: number; // u32, BPS_DECIMALS
  maxInitDegenLeverage: number; // u32
  maxLeverage: number; // u32, BPS_DECIMALS — LIQUIDATION THRESHOLD
  maxDegenLeverage: number; // u32
  minCollateralUsd: number; // u32
  minDegenCollateralUsd: number; // u32
  delaySeconds: BN; // i64
  maxUtilization: number; // u32, BPS_DECIMALS
  degenPositionFactor: number; // u16
  degenExposureFactor: number; // u16
  maxPositionSizeUsd: BN; // u64
  maxExposureUsd: BN; // u64
}

export interface BorrowRateParams {
  baseRate: BN; // u64, RATE_DECIMALS, per-hour
  slope1: BN; // u64, RATE_DECIMALS
  slope2: BN; // u64, RATE_DECIMALS
  optimalUtilization: BN; // u64, RATE_DECIMALS
}

export interface BorrowRateState {
  currentRate: BN; // u64, RATE_DECIMALS, per-hour
  cumulativeLockFee: BN; // u128, RATE_DECIMALS
  lastUpdate: BN; // i64
}

export interface Assets {
  collateral: BN; // u64 — collateral held in custody
  owned: BN; // u64 — deposited by LPs + settled PnL
  locked: BN; // u64 — locked for PnL payoff
}

export interface FeesStats {
  accrued: BN; // u128
  distributed: BN; // u128
  paid: BN; // u128
  rewardPerLpStaked: BN; // u64
  protocolFee: BN; // u64
}

export interface RatioFees {
  minFee: BN; // u64
  targetFee: BN; // u64
  maxFee: BN; // u64
}

export interface Fees {
  mode: FeesMode;
  swapIn: RatioFees;
  swapOut: RatioFees;
  stableSwapIn: RatioFees;
  stableSwapOut: RatioFees;
  addLiquidity: RatioFees;
  removeLiquidity: RatioFees;
  openPosition: BN; // u64, RATE_DECIMALS
  closePosition: BN; // u64, RATE_DECIMALS
  volatility: BN; // u64
}

export interface Permissions {
  allowSwap: boolean;
  allowAddLiquidity: boolean;
  allowRemoveLiquidity: boolean;
  allowOpenPosition: boolean;
  allowClosePosition: boolean;
  allowCollateralWithdrawal: boolean;
  allowSizeChange: boolean;
  allowLiquidation: boolean;
  allowLpStaking: boolean;
  allowFeeDistribution: boolean;
  allowUngatedTrading: boolean;
  allowFeeDiscounts: boolean;
  allowReferralRebates: boolean;
}

export interface MarketPermissions {
  allowOpenPosition: boolean;
  allowClosePosition: boolean;
  allowCollateralWithdrawal: boolean;
  allowSizeChange: boolean;
}

export interface PositionStats {
  openPositions: BN; // u64
  updateTime: BN; // i64
  averageEntryPrice: OraclePrice;
  sizeAmount: BN; // u64
  sizeUsd: BN; // u64
  lockedAmount: BN; // u64
  lockedUsd: BN; // u64
  collateralAmount: BN; // u64
  collateralLiabilityUsd: BN; // u64
  unsettledFeeUsd: BN; // u64
  cumulativeLockFeeSnapshot: BN; // u128
  sizeDecimals: number; // u8
  lockedDecimals: number; // u8
  collateralDecimals: number; // u8
}

export interface StakeStats {
  pendingActivation: BN; // u64
  activeAmount: BN; // u64
  pendingDeactivation: BN; // u64
  deactivatedAmount: BN; // u64
}

export interface TokenRatios {
  target: BN; // u64
  min: BN; // u64
  max: BN; // u64
}

export interface CompoundingStats {
  activeAmount: BN; // u64
  totalSupply: BN; // u64
  rewardSnapshot: BN; // u128
  feeShareBps: BN; // u64
  lastCompoundTime: BN; // i64
}

// =============================================================================
// Account Structs
// =============================================================================

/**
 * Position account — canonical IDL layout.
 * Source: perpetuals.json → types → Position
 */
export interface PositionAccount {
  owner: PublicKey;
  market: PublicKey;
  delegate: PublicKey;
  openTime: BN; // i64
  updateTime: BN; // i64
  entryPrice: OraclePrice;
  sizeAmount: BN; // u64
  sizeUsd: BN; // u64
  lockedAmount: BN; // u64
  lockedUsd: BN; // u64
  priceImpactUsd: BN; // u64
  collateralUsd: BN; // u64
  unsettledValueUsd: BN; // u64
  unsettledFeesUsd: BN; // u64
  cumulativeLockFeeSnapshot: BN; // u128
  degenSizeUsd: BN; // u64
  referencePrice: OraclePrice;
  isActive: boolean;
  buffer: number[]; // [u8; 2]
  priceImpactSet: number; // u8
  sizeDecimals: number; // u8
  lockedDecimals: number; // u8
  collateralDecimals: number; // u8
  bump: number; // u8
  padding: number[]; // [u8; 8]
}

/**
 * Market account — canonical IDL layout.
 * Source: perpetuals.json → types → Market
 */
export interface MarketAccount {
  pool: PublicKey;
  targetCustody: PublicKey;
  collateralCustody: PublicKey;
  side: Side;
  correlation: boolean;
  maxPayoffBps: BN; // u64
  permissions: MarketPermissions;
  degenExposureUsd: BN; // u64
  collectivePosition: PositionStats;
  targetCustodyUid: number; // u8
  padding: number[]; // [u8; 7]
  collateralCustodyUid: number; // u8
  padding2: number[]; // [u8; 7]
  bump: number; // u8
}

/**
 * Custody account — canonical IDL layout.
 * Source: perpetuals.json → types → Custody
 */
export interface CustodyAccount {
  pool: PublicKey;
  mint: PublicKey;
  tokenAccount: PublicKey;
  decimals: number; // u8
  isStable: boolean;
  depegAdjustment: boolean;
  isVirtual: boolean;
  inversePrice: boolean;
  oracle: OracleParams;
  pricing: PricingParams;
  permissions: Permissions;
  fees: Fees;
  borrowRate: BorrowRateParams;
  rewardThreshold: BN; // u64
  assets: Assets;
  feesStats: FeesStats;
  borrowRateState: BorrowRateState;
  bump: number; // u8
  tokenAccountBump: number; // u8
  token22: boolean;
  uid: number; // u8
  reservedAmount: BN; // u64
  minReserveUsd: BN; // u64
  limitPriceBufferBps: BN; // u64
  padding: number[]; // [u8; 32]
}

/**
 * Pool account — canonical IDL layout.
 * Source: perpetuals.json → types → Pool
 */
export interface PoolAccount {
  name: string;
  permissions: Permissions;
  inceptionTime: BN; // i64
  lpMint: PublicKey;
  oracleAuthority: PublicKey;
  stakedLpVault: PublicKey;
  rewardCustody: PublicKey;
  custodies: PublicKey[];
  ratios: TokenRatios[];
  markets: PublicKey[];
  maxAumUsd: BN; // u64
  buffer: BN; // u64
  rawAumUsd: BN; // u64
  equityUsd: BN; // u64
  totalStaked: StakeStats;
  stakingFeeShareBps: BN; // u64
  bump: number; // u8
  lpMintBump: number; // u8
  stakedLpVaultBump: number; // u8
  vpVolumeFactor: number; // u8
  uniqueCustodyCount: number; // u8
  padding: number[]; // [u8; 3]
  stakingFeeBoostBps: BN[]; // [u64; 6]
  compoundingMint: PublicKey;
  compoundingLpVault: PublicKey;
  compoundingStats: CompoundingStats;
  compoundingMintBump: number; // u8
  compoundingLpVaultBump: number; // u8
  minLpPriceUsd: BN; // u64
  maxLpPriceUsd: BN; // u64
  lpPrice: BN; // u64
  compoundingLpPrice: BN; // u64
  lastUpdatedTimestamp: BN; // i64
  feesObligationUsd: BN; // u64
  rebateObligationUsd: BN; // u64
  thresholdUsd: BN; // u64
}

/**
 * CustomOracle account — canonical IDL layout.
 * Source: perpetuals.json → types → CustomOracle
 */
export interface CustomOracleAccount {
  price: BN; // u64
  expo: number; // i32
  conf: BN; // u64
  ema: BN; // u64
  publishTime: BN; // i64
  lazerFeedId: number; // u32
  lazerPrice: BN; // u64
  _reserved: number[]; // [u8; 20]
}

// =============================================================================
// Data Integrity Classification
// =============================================================================

/**
 * Data integrity status for each position risk assessment.
 * Positions with non-'valid' status are excluded from liquidation computation.
 *
 * - valid:           All inputs verified from live on-chain data
 * - stale_oracle:    Oracle publishTime exceeds maxPriceAgeSec
 * - incomplete_data: Missing custody, market, or oracle account
 * - invalid_data:    Corrupted or zero oracle price, zero entry price, bad market side
 */
export type DataIntegrity = "valid" | "stale_oracle" | "incomplete_data" | "invalid_data";

// =============================================================================
// Enriched Types (used by the risk engine)
// =============================================================================

/** Decoded position with its associated market data resolved. */
export interface EnrichedPosition {
  address: PublicKey;
  position: PositionAccount;
  market: MarketAccount;
  targetCustody: CustodyAccount;
  collateralCustody: CustodyAccount;
  side: "long" | "short";
}

/** Result of a risk computation for a single position. */
export interface PositionRisk {
  address: PublicKey;
  owner: PublicKey;
  side: "long" | "short";
  sizeUsd: BN;
  collateralUsd: BN;
  entryPrice: BN;
  currentPrice: BN;
  exitPrice: BN;
  profitUsd: BN;
  lossUsd: BN;
  interestUsd: BN;
  currentMarginUsd: BN;
  currentLeverage: BN; // in BPS_DECIMALS
  maxLeverage: number; // from custody.pricing.maxLeverage (BPS)
  isLiquidatable: boolean;
  distanceToLiqPct: number; // percentage price move to liquidation
  liquidationPrice: BN;
  marketAddress: PublicKey;
  dataIntegrity: DataIntegrity;
}
