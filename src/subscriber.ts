/**
 * Flash Trade — WebSocket Account Subscriber
 *
 * Subscribes to on-chain account changes for:
 *   1) All program accounts (positions, markets, custodies)
 *   2) Oracle accounts (for real-time price updates)
 *
 * On every relevant account change, triggers a recomputation callback.
 *
 * Architecture:
 *   - Uses connection.onProgramAccountChange for program-wide monitoring
 *   - Uses connection.onAccountChange for specific oracle accounts
 *   - In-memory state is updated on each change
 *   - Metric recomputation is debounced to avoid excessive CPU
 */

import { Connection, PublicKey, AccountInfo, Context } from "@solana/web3.js";
import { PROGRAM_ID } from "./constants";

export type AccountChangeCallback = (
  accountKey: PublicKey,
  accountInfo: AccountInfo<Buffer>,
  context: Context
) => void;

export class FlashSubscriber {
  private connection: Connection;
  private programSubId: number | null = null;
  private oracleSubIds: Map<string, number> = new Map();
  private onChange: AccountChangeCallback;
  private debounceMs: number;
  private debounceTimer: NodeJS.Timeout | null = null;
  private pendingCallback: (() => void) | null = null;

  constructor(
    connection: Connection,
    onChange: AccountChangeCallback,
    debounceMs: number = 500
  ) {
    this.connection = connection;
    this.onChange = onChange;
    this.debounceMs = debounceMs;
  }

  /**
   * Subscribe to all account changes for the Flash Trade program.
   * This captures position opens/closes, custody updates, market updates.
   */
  subscribeToProgramAccounts(): void {
    if (this.programSubId !== null) return;

    this.programSubId = this.connection.onProgramAccountChange(
      PROGRAM_ID,
      (accountInfo, context) => {
        this.debouncedChange(accountInfo.accountId, accountInfo.accountInfo, context);
      },
      "confirmed"
    );

    console.log(`  Subscribed to program account changes (sub: ${this.programSubId})`);
  }

  /**
   * Subscribe to specific oracle accounts for price change notifications.
   */
  subscribeToOracles(oracleAddresses: PublicKey[]): void {
    for (const addr of oracleAddresses) {
      const key = addr.toBase58();
      if (this.oracleSubIds.has(key)) continue;

      const subId = this.connection.onAccountChange(
        addr,
        (accountInfo, context) => {
          this.debouncedChange(addr, accountInfo, context);
        },
        "confirmed"
      );

      this.oracleSubIds.set(key, subId);
    }

    console.log(
      `  Subscribed to ${oracleAddresses.length} oracle accounts`
    );
  }

  /**
   * Debounced callback to avoid excessive recomputation.
   */
  private debouncedChange(
    accountKey: PublicKey,
    accountInfo: AccountInfo<Buffer>,
    context: Context
  ): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
    }

    this.pendingCallback = () => {
      this.onChange(accountKey, accountInfo, context);
    };

    this.debounceTimer = setTimeout(() => {
      if (this.pendingCallback) {
        this.pendingCallback();
        this.pendingCallback = null;
      }
    }, this.debounceMs);
  }

  /**
   * Unsubscribe from all WebSocket subscriptions.
   */
  async unsubscribeAll(): Promise<void> {
    if (this.programSubId !== null) {
      await this.connection.removeProgramAccountChangeListener(
        this.programSubId
      );
      this.programSubId = null;
    }

    for (const [key, subId] of this.oracleSubIds) {
      await this.connection.removeAccountChangeListener(subId);
    }
    this.oracleSubIds.clear();

    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
    }

    console.log("  Unsubscribed from all account changes");
  }
}
