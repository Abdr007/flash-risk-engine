/**
 * Flash Trade Perpetuals — Verified Precision Constants
 *
 * Sources:
 *   - Rust SDK:  flash-trade/flash-sdk-rust  programs/flash-read/src/states.rs  (impl Perpetuals)
 *   - TS SDK:    flash-trade/flash-trade-sdk  SDK/src/constants/index.ts
 *   - IDL:       flash-trade/flash-trade-sdk  SDK/src/idl/perpetuals.json
 *
 * All constants below are cross-verified between Rust and TS sources.
 */

import BN from "bn.js";
import { PublicKey } from "@solana/web3.js";

// =============================================================================
// Program ID — VERIFIED from 3 independent sources:
//   1) SDK/src/PoolConfig.json  → "programId"
//   2) SDK/src/idl/perpetuals.json → "address"
//   3) flash-sdk-rust/programs/flash-read/src/lib.rs → declare_id! (mainnet feature)
// =============================================================================
export const PROGRAM_ID = new PublicKey(
  "FLASH6Lo6h3iasJKWDs2F8TkW2UKf3s15C8PMGuVfgBn"
);

// =============================================================================
// Precision Constants
// Source: flash-sdk-rust/programs/flash-read/src/states.rs  impl Perpetuals {}
// =============================================================================

/** Basis-point decimal places. Leverage and fee ratios use this scale. */
export const BPS_DECIMALS = 4;

/** 10^4 = 10,000.  A leverage of 10x = 100_000 BPS. */
export const BPS_POWER = new BN(10_000);

/** USD amounts are stored with 6 decimal places (like USDC). */
export const USD_DECIMALS = 6;

/** LP token amounts use the same 6 decimal places as USD. */
export const LP_DECIMALS = 6;

/** 10^6. */
export const LP_POWER = new BN(1_000_000);

/** Borrow rates and utilization use 9 decimal places. */
export const RATE_DECIMALS = 9;

/** 10^9. Borrow rate accumulator and utilization scaling. */
export const RATE_POWER = new BN(1_000_000_000);

/** Seconds in a day. Used in the Rust SDK (not the TS SDK which uses 3600). */
export const DAY_SECONDS = 86_400;

// =============================================================================
// Oracle Constants
// Source: flash-sdk-rust/programs/flash-read/src/states.rs  (top-level consts)
// =============================================================================

/** All oracle prices are normalized to this exponent. */
export const ORACLE_EXPONENT_SCALE = -9;

/** 10^9. Price normalization scale. */
export const ORACLE_PRICE_SCALE = new BN(1_000_000_000);

/** Maximum representable oracle price: (1 << 28) - 1. */
export const ORACLE_MAX_PRICE = new BN(268_435_455);

// =============================================================================
// Borrow Rate — Time Denominator
// Source: flash-perpetuals/programs/perpetuals/src/state/custody.rs
//         get_cumulative_interest(): divides by 3600 (hourly rate)
// =============================================================================

/** Borrow rates are per-hour. Accumulation divides by 3600 seconds. */
export const BORROW_RATE_PERIOD_SECS = 3600;

// =============================================================================
// Account Discriminators — from IDL "accounts" array
// Source: flash-trade/flash-trade-sdk  SDK/src/idl/perpetuals.json
// =============================================================================
export const DISCRIMINATORS = {
  Position: Buffer.from([170, 188, 143, 228, 122, 64, 247, 208]),
  Custody: Buffer.from([1, 184, 48, 81, 93, 131, 63, 145]),
  Market: Buffer.from([219, 190, 213, 55, 0, 227, 198, 154]),
  Pool: Buffer.from([241, 154, 109, 4, 17, 177, 109, 188]),
  CustomOracle: Buffer.from([227, 170, 164, 218, 127, 16, 35, 223]),
  Perpetuals: Buffer.from([28, 167, 98, 191, 104, 82, 108, 196]),
} as const;
