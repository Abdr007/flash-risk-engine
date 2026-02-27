/**
 * Flash Trade — Account Decoder
 *
 * Uses Anchor's BorshAccountsCoder with the canonical IDL to deserialize
 * on-chain accounts. Includes rate-limit-aware batched fetching for
 * public RPC compatibility.
 *
 * Source for discriminators: perpetuals.json → accounts[].discriminator
 * Source for struct layouts: perpetuals.json → types[]
 */

import {
  Connection,
  PublicKey,
} from "@solana/web3.js";
import { Program, AnchorProvider, Wallet, Idl } from "@coral-xyz/anchor";
import { Keypair } from "@solana/web3.js";
import * as fs from "fs";
import * as path from "path";
import { PROGRAM_ID } from "./constants";
import {
  PositionAccount,
  MarketAccount,
  CustodyAccount,
  PoolAccount,
  CustomOracleAccount,
} from "./types";
import { MAINNET_POOLS } from "./pool-config";

// =============================================================================
// IDL Loading
// =============================================================================

function loadIdl(): any {
  const idlPath = path.resolve(__dirname, "idl", "perpetuals.json");
  if (!fs.existsSync(idlPath)) {
    throw new Error(
      `IDL not found at ${idlPath}. Run: npm run setup`
    );
  }
  const raw = fs.readFileSync(idlPath, "utf-8");
  return JSON.parse(raw);
}

// =============================================================================
// Provider Setup (read-only)
// =============================================================================

function createReadOnlyProvider(connection: Connection): AnchorProvider {
  const dummyWallet = new Wallet(Keypair.generate());
  return new AnchorProvider(connection, dummyWallet, {
    commitment: "confirmed",
  });
}

// =============================================================================
// Rate-Limit-Aware Batching
// =============================================================================

/** Run async tasks in serial batches to avoid RPC 429s. */
async function batchedFetch<K, V>(
  items: K[],
  fetchFn: (item: K) => Promise<V | null>,
  batchSize: number = 5,
  delayMs: number = 200
): Promise<Map<K, V>> {
  const results = new Map<K, V>();
  const MAX_LOGGED_ERRORS = 10;
  let errorCount = 0;

  for (let i = 0; i < items.length; i += batchSize) {
    const batch = items.slice(i, i + batchSize);
    const batchResults = await Promise.all(
      batch.map(async (item) => {
        try {
          const result = await fetchFn(item);
          return { item, result, error: null as string | null };
        } catch (e: any) {
          return { item, result: null, error: e.message || String(e) };
        }
      })
    );

    for (const { item, result, error } of batchResults) {
      if (result !== null) {
        results.set(item, result);
      } else if (error !== null) {
        errorCount++;
        if (errorCount <= MAX_LOGGED_ERRORS) {
          console.warn(`  [FETCH ERROR ${errorCount}] ${String(item)}: ${error}`);
        }
      }
    }

    // Delay between batches to respect rate limits
    if (i + batchSize < items.length) {
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }

  if (errorCount > 0) {
    console.warn(
      `  Fetch summary: ${results.size} succeeded, ${errorCount} failed out of ${items.length} total`
    );
  }

  return results;
}

// =============================================================================
// FlashDecoder
// =============================================================================

export class FlashDecoder {
  public connection: Connection;
  public program: Program;
  private provider: AnchorProvider;

  constructor(connection: Connection) {
    this.connection = connection;
    const idl = loadIdl();
    this.provider = createReadOnlyProvider(connection);
    this.program = new Program(idl as Idl, this.provider);
  }

  // ---------------------------------------------------------------------------
  // Pool
  // ---------------------------------------------------------------------------

  async fetchPool(address: PublicKey): Promise<PoolAccount> {
    const account = await (this.program.account as any).pool.fetch(address);
    return account as unknown as PoolAccount;
  }

  async fetchAllPools(): Promise<Map<string, PoolAccount>> {
    const pools = new Map<string, PoolAccount>();

    for (const entry of MAINNET_POOLS) {
      try {
        const pool = await this.fetchPool(entry.poolAddress);
        pools.set(entry.poolAddress.toBase58(), pool);
      } catch (e: any) {
        console.warn(`  Warning: Failed to fetch pool ${entry.name}: ${e.message}`);
      }
      // Small delay between pool fetches
      await new Promise((r) => setTimeout(r, 150));
    }

    return pools;
  }

  // ---------------------------------------------------------------------------
  // Custody — batched to avoid rate limits
  // ---------------------------------------------------------------------------

  async fetchCustody(address: PublicKey): Promise<CustodyAccount> {
    const account = await (this.program.account as any).custody.fetch(address);
    return account as unknown as CustodyAccount;
  }

  async fetchCustodies(
    addresses: PublicKey[]
  ): Promise<Map<string, CustodyAccount>> {
    const results = await batchedFetch<string, CustodyAccount>(
      addresses.map((a) => a.toBase58()),
      async (addrStr) => {
        return this.fetchCustody(new PublicKey(addrStr));
      },
      4, // batch size
      300 // delay between batches (ms)
    );

    // Re-key with string addresses
    const custodies = new Map<string, CustodyAccount>();
    for (const [addr, custody] of results) {
      custodies.set(addr, custody);
    }
    return custodies;
  }

  // ---------------------------------------------------------------------------
  // Market — batched
  // ---------------------------------------------------------------------------

  async fetchMarket(address: PublicKey): Promise<MarketAccount> {
    const account = await (this.program.account as any).market.fetch(address);
    return account as unknown as MarketAccount;
  }

  async fetchMarkets(
    addresses: PublicKey[]
  ): Promise<Map<string, MarketAccount>> {
    const results = await batchedFetch<string, MarketAccount>(
      addresses.map((a) => a.toBase58()),
      async (addrStr) => {
        return this.fetchMarket(new PublicKey(addrStr));
      },
      4,
      300
    );

    const markets = new Map<string, MarketAccount>();
    for (const [addr, market] of results) {
      markets.set(addr, market);
    }
    return markets;
  }

  // ---------------------------------------------------------------------------
  // Positions — fetch ALL positions for the entire program
  // Uses getProgramAccounts with discriminator filter (single RPC call)
  // ---------------------------------------------------------------------------

  async fetchAllPositions(): Promise<
    Array<{ address: PublicKey; account: PositionAccount }>
  > {
    const accounts = await (this.program.account as any).position.all();
    return accounts.map((a: any) => ({
      address: a.publicKey as PublicKey,
      account: a.account as unknown as PositionAccount,
    }));
  }

  // ---------------------------------------------------------------------------
  // Custom Oracle — batched
  // ---------------------------------------------------------------------------

  async fetchCustomOracle(
    address: PublicKey
  ): Promise<CustomOracleAccount | null> {
    try {
      const account = await (this.program.account as any).customOracle.fetch(
        address
      );
      return account as unknown as CustomOracleAccount;
    } catch (e: any) {
      console.warn(`  [ORACLE FETCH FAILED] ${address.toBase58()}: ${e.message || String(e)}`);
      return null;
    }
  }

  async fetchCustomOracles(
    addresses: PublicKey[]
  ): Promise<Map<string, CustomOracleAccount>> {
    // Deduplicate
    const unique = [...new Set(addresses.map((a) => a.toBase58()))];

    const results = await batchedFetch<string, CustomOracleAccount>(
      unique,
      async (addrStr) => {
        return this.fetchCustomOracle(new PublicKey(addrStr));
      },
      4,
      300
    );

    const oracles = new Map<string, CustomOracleAccount>();
    for (const [addr, oracle] of results) {
      oracles.set(addr, oracle);
    }
    return oracles;
  }
}
