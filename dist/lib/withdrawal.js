// WHAT THE PAGE CAN SAY ABOUT A SWAP FOUND BY THE KEY: what it needs, from the chain, and the state of its XMR in
// the withdrawal step.
//
// The page has one job: move the XMR from a swap's one-time address to the person's own wallet. That happens in
// two cases, and both need the half the maker published on the settlement chain:
//   - a buy the maker completed: it took the ETH by revealing its half (claimed);
//   - a sell that failed: the maker took its ETH back after the deadline, revealing its half (refunded).
// Every other state needs nothing from this page, or needs time. The words live in locales/<tag>/.

// List rows use only the order and topic-only settlement events. An open order can be inspected.
export function swapState({
  side,
  status,
  deadline = null,
  identified = null,
  identifiedReason = null,
  saltMatches = 0,
} = {}) {
  const unknown = { state: "unknown", action: "unknown", params: {} };
  // A KEY MATCH IS NOT AN IDENTITY. More than one escrow under one salt, or a factory read that did not name
  // this escrow, leaves no signing path: the row says why and offers nothing to press.
  if (identified === false || Number(saltMatches) > 1) {
    return {
      state: "ambiguous",
      action: "none",
      params: { reason: Number(saltMatches) > 1 ? "ambiguous-salt" : identifiedReason || "not-read" },
    };
  }
  if ((side !== "buy" && side !== "sell") || !status || typeof status !== "object" || status.isFunded !== true)
    return unknown;
  // A DECLINE IS NOT AN ORDINARY REFUND. It reveals no half, so a sell has nothing to withdraw even though the
  // escrow's `refunded` flag is set. The event reader names it; status() alone cannot.
  if (status.isDeclined === true)
    return { state: side === "buy" ? "buy.refunded" : "sell.declined", action: "none", params: {} };
  if (status.isClaimed === true)
    return { state: `${side}.claimed`, action: side === "buy" ? "withdraw" : "none", params: {} };
  if (status.isRefunded === true)
    return { state: `${side}.refunded`, action: side === "buy" ? "none" : "withdraw", params: {} };
  if (!Number.isFinite(deadline) || deadline <= 0) return unknown;
  return { state: side + ".open", action: "open", params: { deadline } };
}

// THE STATUS FROM THE ESCROW'S EVENTS, WITHOUT ONE CALL PER ORDER. A found order starts funded. A claim emits
// `HalfRevealed(half, true)`; an ordinary refund emits `HalfRevealed(half, false)`; a decline emits `Declined`
// and sets the escrow's refunded flag without revealing any half. The last fact wins if an RPC returns duplicates.
export function statusFromEvents(events = []) {
  const status = { isFunded: true, isClaimed: false, isRefunded: false, isDeclined: false, isReady: false };
  for (const event of Array.isArray(events) ? events : []) {
    if (!event || typeof event !== "object") continue;
    if (event.event === "Ready") {
      // Ready(address(0)) is a DEPOSIT MARKER, not a readiness mark: only the depositor's non-zero address opens
      // the claim before readyBy.
      const by = String(event.by || "").toLowerCase();
      if (/^0x[0-9a-f]{40}$/.test(by) && !/^0x0{40}$/.test(by)) status.isReady = true;
    } else if (event.event === "HalfRevealed") {
      if (event.byClaimer === true) status.isClaimed = true;
      else status.isRefunded = true;
    } else if (event.event === "Declined") {
      status.isDeclined = true;
      status.isRefunded = true;
    }
  }
  return status;
}

// THE START HEIGHT THE PAGE MAY SCAN FROM. A height in the future is not a scan: the wallet would read no blocks and
// report a complete, empty balance, while the XMR is below the tip the node already has. The tip is the node's own
// height; an unavailable tip is left unknown and does not turn a valid request into a refusal.
export function scanStartHeight(value, tip) {
  const height = value === null || value === undefined || value === "" ? 0 : Number(value);
  if (!Number.isSafeInteger(height) || height < 0) return { ok: false, reason: "bad" };
  const top = tip === null || tip === undefined || tip === "" ? null : Number(tip);
  if (Number.isSafeInteger(top) && top >= 0 && height > top) return { ok: false, reason: "above-tip", tip: top };
  return { ok: true, height };
}

// A NODE'S TIP IS READ AS A COUNT OF BLOCKS, NOT AS A BLOCK HEIGHT. monero's `get_info.height` is the number of
// blocks (top + 1); a header asked at that value does not exist. The header of the top block is one below it.
export function tipHeaderHeight(daemonHeight) {
  const height = Number(daemonHeight);
  return Number.isSafeInteger(height) && height >= 1 ? height - 1 : null;
}

export const TIP_MAX_AGE_MS = 2 * 60 * 60 * 1000;
// THE SETTLEMENT CHAIN AND MONERO DO NOT SHARE A CLOCK. A lock can be mined a little before the EVM order's block
// timestamp by seconds; a block of margin prevents a fresh swap from being called a short chain on that difference.
export const TIP_ORDER_MARGIN_SECONDS = 10 * 60;

export function tipTrusted({
  tipTime = null,
  orderTime = null,
  now = Date.now(),
  maxAgeMs = TIP_MAX_AGE_MS,
  marginSeconds = TIP_ORDER_MARGIN_SECONDS,
} = {}) {
  if (!Number.isFinite(tipTime) || !Number.isFinite(now) || tipTime < 0) return false;
  if (Math.abs(now - tipTime * 1000) > maxAgeMs) return false;
  if (Number.isFinite(orderTime) && orderTime > 0 && tipTime < orderTime - marginSeconds) return false;
  return true;
}

// On a network without a marked node the existing wallet scan is the first observation.
export function walletState({ plan, balance } = {}) {
  if (!plan?.revealedHalf) return "unread";
  if (!balance) return "unchecked";
  if (balance.scanComplete !== true) return "incomplete";
  if (balance.total <= 0n) {
    if (balance.txs == null) return "nothing";
    return balance.txs > 0 ? "withdrawn" : "unseen";
  }
  return balance.unlocked > 0n ? "ready" : "locked";
}

export const XMR_CONFIRMATIONS = 10;
export const SALE_AMOUNT_RULE = "sale-105";

// readRecovery computes these amounts from verified output commitments and mapped key images.
export function recoveryState(read) {
  // AN EXCLUDED OUTPUT IS NOT AN EMPTY ADDRESS. A one-time key seen in two transactions is left out of the transfers
  // and totals (duplicateOutputKeys), so what the address holds is unknown, whatever the totals say.
  if (Array.isArray(read.duplicateOutputKeys) && read.duplicateOutputKeys.length > 0) return "unknown";
  switch (read.withdrawalState) {
    case "empty":
      return "empty";
    case "pending":
      // PENDING IS THE ADDRESS'S OWN SPEND WAITING IN THE POOL, OR A PAYMENT TO IT STILL IN THE POOL. Every spend and
      // every transfer of the read says whether it is in the pool; a read that shows neither is not worded.
      if (!Array.isArray(read.spends)) return "unknown";
      if (read.spends.some((spend) => spend.pool === true)) return "pending";
      if (!read.transfers.some((tx) => tx.pool === true)) return "unknown";
      return read.transfers.every((tx) => tx.pool === true) ? "incoming" : "waiting";
    case "withdrawn":
      return "withdrawn";
    case "partly-withdrawn":
    case "unspent":
      if (read.availableAtomic == null || read.unspentAtomic == null) return "unknown";
      if (BigInt(read.availableAtomic) > 0n && read.availableAtomic === read.unspentAtomic)
        return read.withdrawalState === "partly-withdrawn" ? "partial" : "available";
      return read.transfers.every((tx) => tx.pool) ? "incoming" : "waiting";
    default:
      return "unknown";
  }
}
