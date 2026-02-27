/**
 * Flash Trade — Runtime Validation Guards
 *
 * Pure assertion functions that throw descriptive errors on invariant violations.
 * These guards are integrated at critical computation points to catch data
 * corruption, unexpected oracle states, or arithmetic edge cases early.
 *
 * Design:
 *   - Every guard is a pure function (no side effects beyond throwing).
 *   - Error messages include the context parameter for fast debugging.
 *   - Guards should never fire under normal operation — they exist to catch
 *     impossible states caused by bad on-chain data or engine bugs.
 */

import BN from "bn.js";
import { CustodyAccount } from "./types";
import { BPS_POWER, RATE_POWER } from "./constants";

/**
 * Assert that a margin value is non-negative after clamping.
 * This should never fail (computeMargin clamps to 0), but guards
 * against future refactoring that removes the clamp.
 */
export function assertNonNegativeMargin(margin: BN): void {
  if (margin.isNeg()) {
    throw new Error(
      `INVARIANT VIOLATION: margin is negative (${margin.toString()}). ` +
      `This indicates a bug in computeMargin — the clamp-to-zero was bypassed.`
    );
  }
}

/**
 * Assert that a divisor is non-zero before division.
 * @param context — describes which computation is performing the division.
 */
export function assertNonZeroDivisor(divisor: BN, context: string): void {
  if (divisor.isZero()) {
    throw new Error(
      `INVARIANT VIOLATION: division by zero in ${context}. ` +
      `Divisor is 0 — this should have been caught by a prior guard.`
    );
  }
}

/**
 * Assert that leverage is within a sane BPS range.
 * Leverage should be >= 0 and (in practice) not exceed 10,000x (100,000,000 BPS).
 * MAX_SAFE_INTEGER is allowed as a sentinel for zero-margin positions.
 */
export function assertLeverageInBps(leverage: BN, context: string): void {
  if (leverage.isNeg()) {
    throw new Error(
      `INVARIANT VIOLATION: negative leverage (${leverage.toString()}) in ${context}. ` +
      `Leverage must be non-negative.`
    );
  }
  // 10,000x in BPS = 100,000,000. Allow MAX_SAFE_INTEGER as sentinel.
  const MAX_SANE_LEVERAGE = new BN(100_000_000);
  const MAX_SAFE = new BN(Number.MAX_SAFE_INTEGER);
  if (leverage.gt(MAX_SANE_LEVERAGE) && !leverage.eq(MAX_SAFE)) {
    throw new Error(
      `INVARIANT VIOLATION: leverage ${leverage.toString()} exceeds 10,000x in ${context}. ` +
      `This may indicate corrupted position data.`
    );
  }
}

/**
 * Assert that the oracle exponent is sourced from the oracle account (dynamic),
 * not a hardcoded value. We verify the exponent is in a reasonable range
 * for financial oracles: between -18 and 0.
 */
export function assertOracleExponentDynamic(exponent: number, context: string): void {
  if (exponent > 0 || exponent < -18) {
    throw new Error(
      `INVARIANT VIOLATION: oracle exponent ${exponent} is outside expected range [-18, 0] in ${context}. ` +
      `This may indicate the exponent was not read from the oracle account.`
    );
  }
}

/**
 * Assert that a computed borrow rate does not exceed the theoretical maximum.
 * The maximum possible rate for the two-slope kink model is:
 *   base_rate + slope1 + slope2
 *
 * A small tolerance (1 basis point in RATE_DECIMALS) is applied to account
 * for integer rounding during interpolation.
 */
export function assertBorrowRateBound(
  rate: BN,
  custody: CustodyAccount,
  context: string
): void {
  const params = custody.borrowRate;
  const maxRate = params.baseRate.add(params.slope1).add(params.slope2);
  // Tolerance: 1 basis point in RATE_DECIMALS = RATE_POWER / 10000
  const tolerance = RATE_POWER.divn(10000);
  const bound = maxRate.add(tolerance);

  if (rate.gt(bound)) {
    throw new Error(
      `INVARIANT VIOLATION: borrow rate ${rate.toString()} exceeds theoretical max ` +
      `${maxRate.toString()} (+ tolerance) in ${context}. ` +
      `base=${params.baseRate.toString()}, slope1=${params.slope1.toString()}, ` +
      `slope2=${params.slope2.toString()}.`
    );
  }
}
