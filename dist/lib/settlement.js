// THE SETTLEMENT CHAINS A RECOVERY KEY IS SEARCHED ON, AND HOW THE PAGE READS THEM.
//
// The page never moves ETH. It reads the settlement chain for the swaps a key made (the factory's OrderCreated
// logs), for each swap's state and the time of its order, and for the key half the escrow published when the deal
// settled (a claim or a refund), without which a halves wallet cannot spend.
//
// THE CALLS AND BLOCK READS ARE PLAIN JSON-RPC over the public RPCs below, tried in order. The log search is the
// SDK's `createSettlementLogReader`, which the page feeds this same RPC list; the package owns range splitting,
// provider fallthrough and the block-receipts fallback. Each endpoint was checked from this page's own origin: it
// answers CORS for the JSON content type and names the chain id below. Many public RPCs do not (no CORS, or an API
// key), and fail in a browser while answering curl. Every answer is public chain data; a request carries a factory
// or an escrow address, a topic, a block number or a call, never a key. The topic-only log request names no escrow.
//
// PER NETWORK, BESIDE ITS RPCS:
//   monero    - the Monero network its swaps settle against. A key names no network, and the SDK's registry does
//               not pair a settlement chain with a Monero one, so the pairing lives here: testnet with stagenet.
//   factories - every factory the key search reads, each with a block at or before its deployment. Public RPCs
//               refuse a log query from block 0, and a search that starts after a factory's first order would miss
//               it and say "no swaps". A factory without a block here fails the repository's checks instead of
//               being searched from a guess.

import { pageFailure } from "./reason.js?v=0.4.7";

export const SETTLEMENT = Object.freeze({
  arbitrum: Object.freeze({
    chainId: 42161,
    monero: "mainnet",
    factories: Object.freeze({}),
    rpcs: Object.freeze([
      "https://arb1.arbitrum.io/rpc",
      "https://arbitrum-one-rpc.publicnode.com",
      "https://arbitrum.drpc.org",
    ]),
  }),
  "arbitrum-sepolia": Object.freeze({
    chainId: 421614,
    monero: "stagenet",
    factories: Object.freeze({
      // Release contracts-testnet-2026.10.21 (SDK 0.46.2). The block is the first of 2026-10-14 UTC, a week before
      // the release: public RPCs keep no state that old, so the deployment block itself cannot be read back.
      "0x3ee25f12758ec28e5b3045d16132d89cd0bf341f": 318_911_595,
      // Release contracts-testnet-2026.10.26 (SDK 0.52.0): the factory creation block from its receipt.
      "0x69b5a6878b542960af4d239ecc60ad1c9e3e6932": 323_014_007,
      // Release contracts-testnet-2026.11.04 (SDK 0.57.2): the previous factory's creation block.
      "0x245d3a4ac4b98d713f6c5130b56cd5d550f8cefe": 326_005_419,
      // Release contracts-testnet-2026.12.04-fix (SDK 0.65.1): the launch factory. The anchor is its deployment block.
      "0xe692b3526f79d85f666af4b506999f78e0e016c9": 334_990_793,
    }),
    rpcs: Object.freeze([
      "https://sepolia-rollup.arbitrum.io/rpc",
      "https://arbitrum-sepolia-rpc.publicnode.com",
      "https://arbitrum-sepolia.drpc.org",
    ]),
  }),
});

// AN RPC THAT TAKES LONGER than this is skipped for the next one.
export const RPC_TIMEOUT_MS = 8000;

export function settlementOf(network) {
  return Object.prototype.hasOwnProperty.call(SETTLEMENT, network) ? SETTLEMENT[network] : null;
}

// THE NETWORKS A KEY IS SEARCHED ON: every chain the SDK's registry (CHAINS) gives a live factory, except a hidden
// one (a local test chain). `search` holds what the search needs; a live chain the page cannot read (no RPCs here,
// another chain id, or no deployment block for its factory) goes to `unreadable`, so the page says it was not
// searched instead of finding nothing there.
export function keyNetworks(chains) {
  const search = [];
  const unreadable = [];
  for (const chain of Array.isArray(chains) ? chains : []) {
    const escrow = chain && chain.escrow;
    if (!escrow || escrow.mode !== "live" || typeof escrow.address !== "string" || chain.hidden) continue;
    const own = settlementOf(chain.id);
    // EVERY FACTORY THIS CHAIN HAD, EACH WITH ITS OWN DEPLOYMENT BLOCK. The current factory is not enough after a
    // contract change: an older order would disappear from "no swaps". The SDK searches the list target by target.
    const factories = own
      ? Object.entries(own.factories).map(([address, deploymentBlock]) => ({ address, deploymentBlock }))
      : [];
    if (
      !own ||
      own.chainId !== chain.chainId ||
      !factories.length ||
      factories.some((factory) => !Number.isSafeInteger(factory.deploymentBlock) || factory.deploymentBlock <= 0)
    ) {
      unreadable.push(chain.id);
      continue;
    }
    search.push({
      id: chain.id,
      name: chain.name || chain.id,
      chainId: chain.chainId,
      factories,
      // The earliest factory's block also bounds the bulk escrow-event read for this network.
      since: Math.min(...factories.map((factory) => factory.deploymentBlock)),
      monero: own.monero,
      native: chain.native || null,
      explorer: chain.explorerTx || null,
    });
  }
  return { search, unreadable };
}

const HEX = /^0x[0-9a-fA-F]*$/;

// THE SDK'S CHAIN-READ SEAM: ({ to, data }) -> hex. A transport failure moves on to the next RPC; a
// revert is the chain's answer and is the same on every RPC, so it is thrown at once. When no RPC
// answers, the read throws: a missing answer is unknown, never "0x" (which would read as an empty
// result and look like a state of the deal).
export async function evmCall(network, request, fetchImpl = globalThis.fetch) {
  const chain = settlementOf(network);
  if (!chain) throw new Error(`unknown settlement network: ${network}`);
  const to = request && request.to;
  const data = request && request.data;
  if (typeof to !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(to)) throw new Error("eth_call: bad address");
  if (typeof data !== "string" || !HEX.test(data)) throw new Error("eth_call: bad data");
  const failures = [];
  for (const url of chain.rpcs) {
    let body;
    try {
      const response = await fetchImpl(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_call", params: [{ to, data }, "latest"] }),
        signal: AbortSignal.timeout(RPC_TIMEOUT_MS),
      });
      if (!response.ok) {
        failures.push(`${url}: HTTP ${response.status}`);
        continue;
      }
      body = await response.json();
    } catch (error) {
      failures.push(`${url}: ${(error && error.name) || "error"}`);
      continue;
    }
    if (body && body.error) {
      const revert = /revert/i.test(String(body.error.message || "")) || body.error.code === 3;
      if (revert) throw pageFailure("revert", {}, `eth_call reverted: ${body.error.message || body.error.code}`);
      failures.push(`${url}: RPC ${body.error.code ?? "error"}`);
      continue;
    }
    if (!body || typeof body.result !== "string" || !HEX.test(body.result)) {
      failures.push(`${url}: no result`);
      continue;
    }
    return body.result;
  }
  throw pageFailure("rpc", {}, `no ${network} RPC answered (${failures.join("; ")})`);
}

// THE TIME OF ONE BLOCK, in seconds: the block that holds a found order's OrderCreated, from which the SDK derives
// the swap's Monero start height (findSwaps). The request names a block number, never a key. A transport
// failure or an answer without a time moves on to the next RPC; when none answers, the read throws: a missing time
// is unknown, never 0.
export async function evmBlockTime(network, blockNumber, fetchImpl = globalThis.fetch) {
  const chain = settlementOf(network);
  if (!chain) throw new Error(`unknown settlement network: ${network}`);
  if (!Number.isSafeInteger(blockNumber) || blockNumber < 0) throw new Error("eth_getBlockByNumber: bad block number");
  const failures = [];
  for (const url of chain.rpcs) {
    let body;
    try {
      const response = await fetchImpl(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "eth_getBlockByNumber",
          params: ["0x" + blockNumber.toString(16), false],
        }),
        signal: AbortSignal.timeout(RPC_TIMEOUT_MS),
      });
      if (!response.ok) {
        failures.push(`${url}: HTTP ${response.status}`);
        continue;
      }
      body = await response.json();
    } catch (error) {
      failures.push(`${url}: ${(error && error.name) || "error"}`);
      continue;
    }
    const stamp = body && body.result && body.result.timestamp;
    if (typeof stamp !== "string" || !/^0x[0-9a-fA-F]+$/.test(stamp) || BigInt(stamp) === 0n) {
      failures.push(`${url}: ${body && body.error ? `RPC ${body.error.code ?? "error"}` : "no block time"}`);
      continue;
    }
    return Number(BigInt(stamp));
  }
  throw pageFailure("rpc", {}, `no ${network} RPC answered the time of block ${blockNumber} (${failures.join("; ")})`);
}

// THE TIMES OF THE BLOCKS A SEARCH FOUND, read in the order the SDK asks for them. The SDK calls this seam with
// every OrderCreated block in the log answer, matched or not, so the requests do not depend on which orders belong
// to the key. A block nobody answers stays an Error in the map: one unreadable date must not hide the others.
export async function evmBlockTimes(network, blockNumbers, fetchImpl = globalThis.fetch) {
  if (!Array.isArray(blockNumbers)) throw new Error("eth_getBlockByNumber: blocks must be an array");
  if (!settlementOf(network)) throw new Error(`unknown settlement network: ${network}`);
  const times = new Map();
  for (const blockNumber of blockNumbers) {
    try {
      times.set(blockNumber, await evmBlockTime(network, blockNumber, fetchImpl));
    } catch (error) {
      times.set(blockNumber, error instanceof Error ? error : new Error("block time read failed"));
    }
  }
  return times;
}

// THE CURRENT HEIGHT, for bounding a log search: public RPCs refuse a query that spans tens of millions of blocks.
export async function evmBlockNumber(network, fetchImpl = globalThis.fetch) {
  const chain = settlementOf(network);
  if (!chain) throw new Error(`unknown settlement network: ${network}`);
  for (const url of chain.rpcs) {
    try {
      const response = await fetchImpl(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_blockNumber", params: [] }),
        signal: AbortSignal.timeout(RPC_TIMEOUT_MS),
      });
      if (!response.ok) continue;
      const body = await response.json();
      if (body && typeof body.result === "string" && /^0x[0-9a-fA-F]+$/.test(body.result))
        return Number(BigInt(body.result));
    } catch {
      /* try the next RPC */
    }
  }
  throw pageFailure("rpc", {}, `no ${network} RPC answered eth_blockNumber`);
}
