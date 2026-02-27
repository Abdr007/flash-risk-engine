/**
 * Flash Trade — Mainnet Pool Configuration
 *
 * VERIFIED from: flash-trade/flash-trade-sdk  SDK/src/PoolConfig.json
 * All addresses extracted directly from the official PoolConfig.json.
 *
 * This provides the entry-point pool addresses. At runtime, the engine
 * fetches Pool accounts on-chain to resolve current custodies/markets,
 * ensuring new custodies or markets added after this snapshot are captured.
 */

import { PublicKey } from "@solana/web3.js";

export interface PoolEntry {
  name: string;
  poolAddress: PublicKey;
}

/**
 * All 8 mainnet-beta pools.
 * Source: PoolConfig.json → pools[].cluster === "mainnet-beta"
 */
export const MAINNET_POOLS: PoolEntry[] = [
  {
    name: "Crypto.1",
    poolAddress: new PublicKey("HfF7GCcEc76xubFCHLLXRdYcgRzwjEPdfKWqzRS8Ncog"),
  },
  {
    name: "Virtual.1",
    poolAddress: new PublicKey("KwhpybQPe9xuZFmAfcjLHj3ukownWex1ratyascAC1X"),
  },
  {
    name: "Governance.1",
    poolAddress: new PublicKey("D6bfytnxoZBSzJM7fcixg5sgWJ2hj8SbwkPvb2r8XpbH"),
  },
  {
    name: "Community.1",
    poolAddress: new PublicKey("6HukhSeVVLQekKaGJYkwztBacjhKLKywVPrmcvccaYMz"),
  },
  {
    name: "Community.2",
    poolAddress: new PublicKey("DP1FnZjWzDjSMQA64BcMzUdpDpyAQ6723d5fpX4yTk5G"),
  },
  {
    name: "Trump.1",
    poolAddress: new PublicKey("Crk3yzGpPCt9thXmV9wCkBM9nBq8EHhBct71ArkKY9wA"),
  },
  {
    name: "Ore.1",
    poolAddress: new PublicKey("B2FWYRHJpDe8T9CeWz7JR2MLqfvxKxa6oRwJLZF62FW9"),
  },
  {
    name: "Remora.1",
    poolAddress: new PublicKey("AKqWYgwiM198BsvuSqWQs1x5FSVRJfo8MNABEQjzsDJk"),
  },
];

/**
 * Perpetuals global state PDA.
 * Source: PoolConfig.json → pools[0].perpetuals
 */
export const PERPETUALS_ADDRESS = new PublicKey(
  "7DWCtB5Z8rPiyBMKUwqyC95R9tJpbhoQhLM9LbK3Z5QZ"
);

/**
 * Transfer authority PDA.
 * Source: PoolConfig.json → pools[0].transferAuthority
 */
export const TRANSFER_AUTHORITY = new PublicKey(
  "81xGAvJ27ZeRThU2JEfKAUeT4Fx6qCCd8WHZpujZbiiG"
);
