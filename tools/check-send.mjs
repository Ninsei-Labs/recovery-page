// Execute the page's send path against a fake facade and a small DOM. The production recovery.js is bundled in
// memory; only locale startup, the DOM and the wallet facade are substitutes. The relay is the boundary the checks
// count: it must be called once after the confirmation, and never from the steps that only build or sign.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { build } from "esbuild";
import { msFromOrderSeconds } from "@ninsei-labs/sdk/core";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

function element(tag = "div") {
  const node = {
    tag,
    nodeType: 1,
    children: [],
    attributes: {},
    style: {},
    dataset: {},
    value: "",
    files: [],
    textContent: "",
    hidden: false,
    disabled: false,
    className: "",
    scrollTop: 0,
    scrollHeight: 0,
    listeners: {},
    classList: {
      add() {},
      remove() {},
      toggle() {},
      contains() {
        return false;
      },
    },
    setAttribute(name, value) {
      this.attributes[name] = String(value);
    },
    getAttribute(name) {
      return this.attributes[name] ?? null;
    },
    removeAttribute(name) {
      delete this.attributes[name];
    },
    appendChild(child) {
      this.children.push(child);
      return child;
    },
    append(...children) {
      this.children.push(...children);
    },
    insertBefore(child) {
      this.children.push(child);
      return child;
    },
    replaceChildren(...children) {
      this.children = [...children];
    },
    after() {},
    addEventListener(type, handler) {
      this.listeners[type] = handler;
    },
    scrollIntoView() {},
    querySelector() {
      return element();
    },
  };
  return node;
}

async function pageBundle({ rowSdk: extraSdk = {}, context: extraContext = {} } = {}) {
  const source = await readFile(new URL("../recovery.js", import.meta.url), "utf8");
  const exports = [
    "sendTx",
    "dropKeys",
    "buildTx",
    "withdraw",
    "openSwap",
    "syncWallet",
    "findKeySwaps",
    "newFacade",
    "reason",
    "onKeyFileChosen",
    "startNode",
    "recheck",
    "closeSwap",
    "refreshBalance",
    "log",
    "actionCore",
    "runPreflight",
    "chooseListed",
  ];
  const built = await build({
    stdin: {
      // The appended exports expose existing bindings only in this in-memory test bundle.
      contents:
        source +
        `\nmod = globalThis.rowSdk;\nexport { ${exports.join(", ")} };\n` +
        `\nexport function __seed(values) {\n` +
        `  if ("key" in values) key = values.key;\n` +
        `  if ("search" in values) search = values.search;\n` +
        `  if ("nodeNetwork" in values) nodeAnswer = { url: nodeUrl(), network: values.nodeNetwork };\n` +
        `  if ("current" in values) current = values.current && openedSwap(values.current);\n` +
        `  const own = ["settlement", "network", "contents", "plan", "adapter", "wallet", "balance"];\n` +
        `  const given = own.filter((name) => name in values && values[name] !== null);\n` +
        `  if (given.length) {\n` +
        `    current ||= openedSwap({ net: { id: values.settlement, monero: values.network }, swap: {}, time: null });\n` +
        `    for (const name of given) current[name] = values[name];\n` +
        `    current.key ||= { mnemonic: "words", fingerprint: "fp" };\n` +
        `    const { settlement, network } = current;\n` +
        `    current.core = mod.createNinsei({ settlement: { chain: settlement }, xmrNetwork: network });\n` +
        `  }\n` +
        `  if ("loadWallet" in values) loadWalletImpl = values.loadWallet;\n` +
        `  if ("walletCheck" in values) walletCheck = values.walletCheck;\n` +
        `  if ("dest" in values) destInput.value = values.dest;\n` +
        `  if ("height" in values) heightInput.value = String(values.height);\n` +
        `  if (values.wallet && current.plan) Object.assign(current, { node: nodeUrl(), height: selectedHeight(current) });\n` +
        `  if (values.lastTx) destInput.value = values.lastTx.dest;\n` +
        `  if (values.signedToken) {\n` +
        `    const transfer = newTransfer(current, destInput.value.trim());\n` +
        `    current.transfer = Object.assign(transfer, values.lastTx, { token: values.signedToken });\n` +
        `  }\n` +
        `}\n` +
        `export const __swap = () => current;\n` +
        `export const __from = () => ({ node: nodeUrl(), height: selectedHeight(current) });\n` +
        `export const __withdrawal = () => (current.transfer = newTransfer(current, destInput.value.trim()));\n` +
        `\nexport function __doneLinks() {\n` +
        `  const out = [];\n` +
        `  const walk = (node) => {\n` +
        `    if (!node) return;\n` +
        `    if (node.href) out.push(node.href);\n` +
        `    for (const child of node.children || []) walk(child);\n` +
        `  };\n` +
        `  walk(resultListEl);\n` +
        `  return out;\n` +
        `}\n` +
        `\nexport function __state() {\n` +
        `  const { row = null, contents = null, plan = null, adapter = null, wallet = null, balance = null } = current || {};\n` +
        `  const { network = null, settlement = null, transfer = null, core = null } = current || {};\n` +
        `  return { signedToken: transfer && transfer.token, transfer, key, search, contents, plan, current: row, adapter, wallet,\n` +
        `    network, settlement, balance, nodeNetwork: nodeNetwork(), confirmHidden: confirmEl.hidden,\n` +
        `    results: results.map((one) => one.state), withdrawDisabled: withdrawBtn.disabled,\n` +
        `    withdrawText: withdrawErrorEl.textContent, keyText: keyErrorEl.textContent, openErrorText: openErrorEl.textContent, keyPassHidden: keyPassField.hidden,\n` +
        `    core, steps: logEl.children.map((line) => line.textContent.trim()) };\n` +
        `}\n` +
        `export function __text(id) {\n` +
        `  const out = [];\n` +
        `  const walk = (node) => {\n` +
        `    if (!node) return;\n` +
        `    if (node.nodeType === 3) out.push(node.textContent);\n` +
        `    else if (!node.children || !node.children.length) out.push(node.textContent);\n` +
        `    for (const child of node.children || []) walk(child);\n` +
        `  };\n` +
        `  walk(document.getElementById(id));\n` +
        `  return out.join(" ");\n` +
        `}\n`,
      resolveDir: ROOT,
      sourcefile: "recovery.js",
    },
    bundle: true,
    write: false,
    format: "iife",
    globalName: "sendPage",
    plugins: [
      {
        name: "send-locale",
        setup(plugin) {
          plugin.onResolve({ filter: /locales\/index\.js$/ }, () => ({ path: "locale", namespace: "send-test" }));
          plugin.onLoad({ filter: /.*/, namespace: "send-test" }, () => ({
            // Startup waits for language loading; leave that promise pending so it cannot start preflight. A text is
            // its key, or what the context's `pageText(key, params)` makes of it when a check needs the parameters.
            contents:
              "export const t = (key, params) => (typeof pageText === 'function' ? pageText(key, params) : key)," +
              " n = String, d = String, init = () => new Promise(() => {});",
          }));
        },
      },
    ],
  });
  assert.equal(built.outputFiles.length, 1, "one executable page bundle");

  const elements = new Map();
  const document = {
    hidden: false,
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, element());
      return elements.get(id);
    },
    createElement: (tag) => element(tag),
    createElementNS: (_namespace, tag) => element(tag),
    createTextNode: (text) => ({ nodeType: 3, textContent: text }),
    addEventListener() {},
  };
  const window = {};
  // THE FACADE OF A SWAP, by its networks: the SDK's constructor answers with what a check put here.
  const facades = new Map();
  const rowSdk = {
    createNinsei: ({ settlement, xmrNetwork }) => facades.get(settlement.chain + "/" + xmrNetwork) || null,
    // THE SDK OWNS THE LOG TRANSPORT. The fake forwards one request to the context fetch so a check can still see
    // the filter the page asked for; the real reader's range rules are covered by the SDK's own checks.
    createSettlementLogReader({ rpcs, fetchImpl }) {
      return async (request) => {
        const response = await fetchImpl(rpcs[0], {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_getLogs", params: [request] }),
        });
        const body = await response.json();
        if (!body || body.error) throw { code: "recovery-failed", params: { stage: "logs" } };
        return body.result;
      };
    },
    msFromOrderSeconds,
    formatXmr: (value) => String(value),
    memoryAdapter: () => ({}),
    decodeAddressKeys: () => ({ spendPub: "spend-pub" }),
    ...extraSdk,
  };
  const context = {
    rowSdk,
    document,
    window,
    navigator: {},
    self: { isSecureContext: true },
    location: { search: "", origin: "https://example.invalid", href: "https://example.invalid/" },
    sessionStorage: {
      getItem() {
        return null;
      },
      setItem() {},
      removeItem() {},
    },
    performance: { now: () => 0 },
    setInterval: () => 0,
    clearInterval: () => {},
    setTimeout: () => 0,
    fetch: (...args) => globalThis.fetch(...args),
    AbortSignal: globalThis.AbortSignal,
    ...extraContext,
  };
  runInNewContext(built.outputFiles[0].text, context);
  const page = { ...context.sendPage, facades };
  assert.equal(typeof page.sendTx, "function", "the send bundle exposes the page functions");
  return { page, elements, window };
}

function fakeCore({ relay = async () => ({ txids: [] }), planResult = null, fromOrderResult = null } = {}) {
  const calls = {
    relay: 0,
    sign: 0,
    destination: 0,
    disconnect: 0,
    fromOrder: 0,
    plan: 0,
    wallet: 0,
    restore: 0,
    readRecovery: 0,
    keyImages: 0,
  };
  const core = {
    calls,
    lastSign: null,
    lastRead: null,
    lastRestore: null,
    restoreResult: null,
    wallet: {
      use() {},
      async connect() {},
      async disconnect() {
        calls.disconnect += 1;
      },
    },
    swaps: {
      async readRecovery(request) {
        calls.readRecovery += 1;
        core.lastRead = request;
        return {
          complete: true,
          spends: [],
          transfers: [
            {
              pool: false,
              locked: false,
              confirmations: 1,
              outputs: [
                {
                  index: 0,
                  key: "cd".repeat(32),
                  amountAtomic: "1",
                  amountVerified: true,
                  derivation: "ef".repeat(32),
                },
              ],
            },
          ],
        };
      },
    },
    sweep: {
      async keyImages(request) {
        calls.keyImages += 1;
        assert.ok(
          request.keys && request.arrival && request.arrival.outputs.length,
          "key images come from the page read",
        );
        return ["ab".repeat(32)];
      },
      async relay(request) {
        calls.relay += 1;
        return relay(request);
      },
      async sign(request) {
        calls.sign += 1;
        core.lastSign = request;
        if (!Array.isArray(request.keyImages) || !request.keyImages.length) {
          const error = new Error("the signed set has no key images");
          error.code = "bad-input";
          throw error;
        }
        return { token: "signed-token", amount: 5000n, fee: null, receive: null };
      },
      async destination() {
        calls.destination += 1;
        return { ok: true };
      },
      async restore(request) {
        calls.restore += 1;
        core.lastRestore = request;
        return core.restoreResult || { unlocked: 10n, total: 10n, passes: 1, lockedPass: false, scanComplete: true };
      },
      async plan() {
        calls.plan += 1;
        return planResult || { address: "address", restoreHeight: 1, missing: [], revealedHalf: true };
      },
      async fromOrder() {
        calls.fromOrder += 1;
        return fromOrderResult || { contents: { kind: "file" }, address: "address" };
      },
      async keys() {
        return { privateSpendKey: "spend", privateViewKey: "view", address: "address" };
      },
      wallet() {
        calls.wallet += 1;
        return { driver: () => wallet, async connect() {}, async close() {} };
      },
    },
  };
  return core;
}

const wallet = {
  async getBalance() {
    return 10n;
  },
  async getOutputs(query) {
    assert.equal(query.isSpent, false, "the page asks for unspent outputs");
    return [
      {
        getIsLocked: () => false,
        getIsFrozen: () => false,
        getKeyImage: () => ({ getHex: () => "ab".repeat(32) }),
      },
    ];
  },
  async getTxs() {
    return [];
  },
  async getHeight() {
    return 100;
  },
  async getDaemonHeight() {
    return 100;
  },
};
const tipFetch =
  (timestamp = Math.floor(Date.now() / 1000)) =>
  async (_url, init) => {
    const request = JSON.parse(init.body);
    assert.equal(request.method, "get_block_header_by_height");
    return {
      ok: true,
      status: 200,
      json: async () => ({ result: { block_header: { height: request.params.height, timestamp } } }),
    };
  };

const address = "1".repeat(95);
const row = {
  swap: { escrow: "0x" + "11".repeat(20), amount: "1000", side: "locker", t1: 2_000_000_000, readyBy: 1_999_999_000 },
  net: { id: "testnet", monero: "testnet", chainId: 31337, name: "Test", native: { decimals: 18, symbol: "ETH" } },
  side: "buy",
  status: { isFunded: true, isClaimed: true, isRefunded: false, isReady: false },
  time: 1_700_000_000,
};

export async function checkOpenAndSync() {
  // OPENING A FOUND SWAP READS THE ORDER AND BUILDS ITS PLAN; SYNCING THE WALLET READS THE MONEY. Neither relays.
  const opened = await pageBundle();
  const openCore = fakeCore();
  opened.page.facades.set("testnet/testnet", openCore);
  opened.page.__seed({
    key: { mnemonic: "words", fingerprint: "fp" },
    search: null,
    current: null,
    plan: null,
    contents: null,
    balance: null,
    nodeNetwork: "testnet",
    dest: address,
  });
  assert.equal(await opened.page.openSwap(row), true);
  assert.equal(openCore.calls.relay, 0, "opening a swap must not relay");
  assert.equal(openCore.calls.fromOrder, 1, "opening a swap builds it through sweep.fromOrder");
  assert.equal(openCore.calls.plan, 1, "opening a swap builds its plan through the SDK");
  assert.equal(opened.page.__state().plan.revealedHalf, true);
  assert.equal(opened.elements.get("heightBox").hidden, true, "a known restore height hides the height field");
  assert.equal(opened.elements.get("restoreHeight").value, "1", "the field carries the plan's restore height");

  // AN IDENTIFIED SALE WITHOUT THE MAKER PROOF HAS NO PAYMENT INSTRUCTION. fromOrder still returns the address
  // used by the claim and the withdrawal, but the page must not show it as where to send XMR.
  const unproved = await pageBundle();
  const unprovedCore = fakeCore({
    fromOrderResult: { contents: { kind: "file" }, address: "address", paymentAddress: null },
  });
  unproved.page.facades.set("testnet/testnet", unprovedCore);
  unproved.page.__seed({
    key: { mnemonic: "words", fingerprint: "fp" },
    nodeNetwork: "testnet",
    dest: address,
  });
  const saleRow = {
    ...row,
    side: "sell",
    swap: { ...row.swap, side: "claimer" },
    status: { isFunded: true, isClaimed: false, isRefunded: true, isReady: false },
  };
  assert.equal(await unproved.page.openSwap(saleRow), true);
  assert.equal(unprovedCore.calls.fromOrder, 1, "the sale still builds its withdrawal material");
  const unprovedSteps = unproved.page.__state().steps;
  assert.ok(
    unprovedSteps.some((line) => line.includes("log.swap.payment.none")),
    "a sale without the maker proof must say why no payment address is shown",
  );
  assert.ok(
    !unprovedSteps.some((line) => line.includes("log.swap.address.checked")),
    "a sale without the maker proof must not show address as a payment instruction",
  );

  // AN UNIDENTIFIED SALE HAS NO HALF: opening it directly must not reach fromOrder.
  const unidentified = await pageBundle();
  const unidentifiedCore = fakeCore();
  unidentified.page.facades.set("testnet/testnet", unidentifiedCore);
  unidentified.page.__seed({ key: { mnemonic: "words", fingerprint: "fp" }, nodeNetwork: "testnet", dest: address });
  const unidentifiedRow = {
    ...saleRow,
    swap: { ...saleRow.swap, identified: false, identifiedReason: "ambiguous-salt", saltMatches: 2 },
  };
  assert.equal(await unidentified.page.openSwap(unidentifiedRow), false);
  assert.equal(unidentifiedCore.calls.fromOrder, 0, "an unidentified sale must not return a half");

  // A MISSING HEIGHT IS A NAMED STATE: the field is empty and the warning beside it is shown, never a zero scan.
  const missingHeight = await pageBundle();
  const missingCore = fakeCore({
    planResult: { address: "address", restoreHeight: 0, missing: [], revealedHalf: true },
  });
  missingHeight.page.facades.set("testnet/testnet", missingCore);
  missingHeight.page.__seed({
    key: { mnemonic: "words", fingerprint: "fp" },
    nodeNetwork: "testnet",
    current: null,
    plan: null,
    contents: null,
    balance: null,
    dest: address,
  });
  assert.equal(await missingHeight.page.openSwap(row), true);
  assert.equal(missingHeight.elements.get("heightBox").hidden, false, "a missing height shows the field and warning");
  assert.equal(missingHeight.elements.get("restoreHeight").value, "", "a missing height is not written as zero");

  // THE SEARCH'S START HEIGHT REACHES THE OPEN: a known height is logged, a missing one is named with the SDK's
  // reason. The field is filled from the plan's restore height, not guessed from a zero.
  const started = await pageBundle();
  const startCore = fakeCore();
  started.page.facades.set("testnet/testnet", startCore);
  started.page.__seed({
    key: { mnemonic: "words", fingerprint: "fp" },
    nodeNetwork: "testnet",
    current: null,
    plan: null,
    contents: null,
    balance: null,
    dest: address,
  });
  assert.equal(await started.page.openSwap({ ...row, swap: { ...row.swap, startHeight: 321 } }), true);
  assert.ok(
    started.page.__state().steps.some((line) => line.includes("log.height.found")),
    "a known start height must be logged",
  );
  assert.equal(
    await started.page.openSwap({ ...row, swap: { ...row.swap, startHeight: null, startHeightReason: "no-header" } }),
    true,
  );
  assert.ok(
    started.page.__state().steps.some((line) => line.includes("log.height.failed")),
    "a missing start height must be named with the SDK's reason",
  );

  const synced = await pageBundle({ context: { fetch: tipFetch() } });
  const syncCore = fakeCore();
  syncCore.sweep.wallet = () => ({
    driver: () => wallet,
    async connect() {},
    async close() {},
    async addListener() {},
    async removeListener() {},
    async unlockedBalance() {
      return 10n;
    },
  });
  synced.page.facades.set("31337/testnet", syncCore);
  synced.page.__seed({
    key: { mnemonic: "words", fingerprint: "fp" },
    settlement: "31337",
    network: "testnet",
    nodeNetwork: "testnet",
    contents: { kind: "file" },
    plan: { address: "address", restoreHeight: 1, missing: [], revealedHalf: true },
    height: 2,
    dest: address,
    adapter: null,
    wallet: null,
  });
  assert.equal(await synced.page.syncWallet(synced.page.__swap(), synced.page.__from()), true);
  assert.equal(syncCore.calls.relay, 0, "syncing the wallet must not relay");
  assert.equal(syncCore.calls.restore, 1, "the sync must run the full restore");
  assert.equal(syncCore.lastRestore.fromHeight, 2, "the full scan must use the height field, not the plan's fallback");
  assert.equal(syncCore.lastRestore.scanBack, 10, "the full scan keeps the SDK's scan-back bound");
  assert.equal(synced.page.__state().balance.scanComplete, true, "a trusted tip must keep the SDK's complete scan");

  // A RESTORE THAT DID NOT FINISH IS NOT A COMPLETE ADDRESS: the page keeps the SDK's verdict and its reason.
  const incompleteSync = await pageBundle({ context: { fetch: tipFetch() } });
  const incompleteCore = fakeCore();
  incompleteCore.sweep.wallet = () => ({
    driver: () => wallet,
    async connect() {},
    async close() {},
    async addListener() {},
    async removeListener() {},
    async unlockedBalance() {
      return 0n;
    },
  });
  incompleteCore.restoreResult = {
    unlocked: 0n,
    total: 0n,
    passes: 1,
    lockedPass: false,
    scanComplete: false,
    scanIncompleteReason: "behind-node",
  };
  incompleteSync.page.facades.set("31337/testnet", incompleteCore);
  incompleteSync.page.__seed({
    key: { mnemonic: "words", fingerprint: "fp" },
    settlement: "31337",
    network: "testnet",
    nodeNetwork: "testnet",
    contents: { kind: "file" },
    plan: { address: "address", restoreHeight: 1, missing: [], revealedHalf: true },
    height: 1,
    dest: address,
    adapter: null,
    wallet: null,
  });
  assert.equal(await incompleteSync.page.syncWallet(incompleteSync.page.__swap(), incompleteSync.page.__from()), true);
  assert.equal(
    incompleteSync.page.__state().balance.scanComplete,
    false,
    "an incomplete restore must not become a complete scan",
  );
  assert.equal(
    incompleteSync.page.__state().balance.scanIncompleteReason,
    "behind-node",
    "an incomplete restore must keep the SDK's reason",
  );

  // A START HEIGHT ABOVE THE NODE TIP IS REFUSED BEFORE THE SCAN: no restore is run.
  const aboveTip = await pageBundle({ context: { fetch: tipFetch() } });
  const aboveCore = fakeCore();
  aboveCore.sweep.wallet = () => ({
    driver: () => wallet,
    async connect() {},
    async close() {},
    async addListener() {},
    async removeListener() {},
    async unlockedBalance() {
      return 0n;
    },
  });
  aboveTip.page.facades.set("31337/testnet", aboveCore);
  aboveTip.page.__seed({
    key: { mnemonic: "words", fingerprint: "fp" },
    settlement: "31337",
    network: "testnet",
    nodeNetwork: "testnet",
    contents: { kind: "file" },
    plan: { address: "address", restoreHeight: 1, missing: [], revealedHalf: true },
    height: 101,
    dest: address,
    adapter: null,
    wallet: null,
  });
  assert.equal(
    await aboveTip.page.syncWallet(aboveTip.page.__swap(), aboveTip.page.__from()),
    "flow.err.height",
    "a start height above the tip must be refused before scanning",
  );
  assert.equal(aboveCore.calls.restore, 0, "a start height above the tip must not run the scan");

  // A STALE TIP IS NOT CORROBORATION: a restore marked complete stays incomplete in the page.
  const staleSync = await pageBundle({ context: { fetch: tipFetch(Math.floor(Date.now() / 1000) - 3 * 60 * 60) } });
  const staleCore = fakeCore();
  staleCore.sweep.wallet = () => ({
    driver: () => wallet,
    async connect() {},
    async close() {},
    async addListener() {},
    async removeListener() {},
    async unlockedBalance() {
      return 10n;
    },
  });
  staleSync.page.facades.set("31337/testnet", staleCore);
  staleSync.page.__seed({
    key: { mnemonic: "words", fingerprint: "fp" },
    settlement: "31337",
    network: "testnet",
    nodeNetwork: "testnet",
    contents: { kind: "file" },
    plan: { address: "address", restoreHeight: 1, missing: [], revealedHalf: true },
    height: 1,
    dest: address,
    adapter: null,
    wallet: null,
  });
  assert.equal(await staleSync.page.syncWallet(staleSync.page.__swap(), staleSync.page.__from()), true);
  assert.equal(
    staleSync.page.__state().balance.scanComplete,
    false,
    "a stale tip must leave the restored scan incomplete",
  );

  // A CLOSED OR INCOMPLETE WALLET IS REBUILT, NOT READ FROM THE OLD ADAPTER. The rebuilt scan is still incomplete,
  // so a refresh cannot upgrade the old verdict merely by opening the wallet again.
  const refreshed = await pageBundle();
  const refreshCore = fakeCore();
  refreshCore.restoreResult = {
    unlocked: 0n,
    total: 0n,
    passes: 1,
    lockedPass: false,
    scanComplete: false,
    scanIncompleteReason: "behind-node",
  };
  let rebuilt = 0;
  refreshCore.sweep.wallet = () => {
    rebuilt += 1;
    return {
      driver: () => wallet,
      async connect() {},
      async close() {},
      async addListener() {},
      async removeListener() {},
      async unlockedBalance() {
        return 10n;
      },
    };
  };
  refreshed.page.facades.set("31337/testnet", refreshCore);
  refreshed.page.__seed({
    settlement: "31337",
    network: "testnet",
    nodeNetwork: "testnet",
    contents: { kind: "file" },
    plan: { address: "address", restoreHeight: 1, missing: [], revealedHalf: true },
    dest: address,
    adapter: {
      async sync() {},
      async unlockedBalance() {
        return 10n;
      },
      async close() {},
    },
    wallet,
    balance: { total: 10n, unlocked: 10n, txs: 1, scanComplete: false, scanIncompleteReason: "behind-node" },
  });
  assert.equal(await refreshed.page.refreshBalance(refreshed.page.__swap(), refreshed.page.__from()), true);
  assert.equal(rebuilt, 1, "an incomplete balance reopens the wallet");
  assert.equal(refreshCore.calls.restore, 1, "the rebuilt wallet runs the full scan");
  assert.equal(refreshed.page.__state().balance.scanComplete, false, "a refresh must not upgrade an incomplete scan");
  assert.equal(
    refreshed.page.__state().balance.scanIncompleteReason,
    "behind-node",
    "a refresh keeps the incomplete scan reason",
  );
  assert.equal(refreshCore.calls.relay, 0, "refreshing the balance must not relay");

  // A PLAIN SYNC MUST NOT UPGRADE A COMPLETE SCAN WHEN THE NODE'S TIP IS STALE. The node can stop advancing
  // while the wallet reaches the same height; the balance is then a view of a short chain, not of the swap's chain.
  const stale = await pageBundle({
    context: {
      fetch: tipFetch(Math.floor(Date.now() / 1000) - 3 * 60 * 60),
    },
  });
  stale.page.facades.set("31337/testnet", fakeCore());
  stale.page.__seed({
    settlement: "31337",
    network: "testnet",
    nodeNetwork: "testnet",
    current: { ...row, time: Math.floor(Date.now() / 1000) - 24 * 60 * 60 },
    contents: { kind: "file" },
    plan: { address: "address", restoreHeight: 1, missing: [], revealedHalf: true },
    dest: address,
    adapter: {
      async sync() {},
      async unlockedBalance() {
        return 10n;
      },
      async close() {},
    },
    wallet,
    balance: { total: 10n, unlocked: 10n, txs: 1, scanComplete: true },
  });
  assert.equal(await stale.page.refreshBalance(stale.page.__swap(), stale.page.__from()), true);
  assert.equal(
    stale.page.__state().balance.scanComplete,
    false,
    "a stale node tip must leave the refreshed scan incomplete",
  );
  // THE LOG IS COPIED TO THE CLIPBOARD, and an error's text may hold the key: none of it is said, only its name.
  const said = await pageBundle();
  said.page.log(said.page.reason(new TypeError("failure: abandon ability able after")));
  assert.deepEqual(said.page.__state().steps, ["reason.none"]);
  return "openSwap and syncWallet run without a relay; an incomplete balance reopens the wallet; a stale tip stays incomplete; secrets never reach the log";
}

export async function checkSend() {
  const { page, elements } = await pageBundle();
  const core = fakeCore();
  let closed = 0;
  page.facades.set("31337/testnet", core);

  // A SIGNED TRANSFER IS THE ONLY THING THE SEND BUTTON CAN RELAY, AND A SUCCESSFUL RELAY REMOVES THE KEYS.
  page.__seed({
    signedToken: "token",
    settlement: "31337",
    network: "testnet",
    key: { mnemonic: "words", fingerprint: "fp" },
    search: { rows: [], failed: [], done: true, searching: false, sources: [] },
    contents: { kind: "file" },
    plan: { address: "address", restoreHeight: 1, missing: [], revealedHalf: true },
    lastTx: { amount: 5000n, fee: null, receive: null, dest: address },
    adapter: {
      async close() {
        closed += 1;
      },
    },
    wallet,
    balance: { total: 10n, unlocked: 10n, txs: 1, scanComplete: true },
  });
  core.sweep.relay = async (request) => {
    core.calls.relay += 1;
    assert.equal(request.token, "token");
    assert.equal(
      JSON.stringify(request.keyImages),
      JSON.stringify(["ab".repeat(32)]),
      "the relay gets a fresh unspent set",
    );
    return { txids: ["a1".repeat(32), "b2".repeat(32), "not an id"] };
  };
  assert.equal(await page.sendTx(), true);
  const after = page.__state();
  assert.equal(core.calls.relay, 1, "the relay is called once");
  assert.equal(core.calls.readRecovery, 1, "the relay uses one fresh page read of the node");
  assert.equal(core.calls.keyImages, 1, "the page derives the images from its own read, not the wallet");
  assert.equal(after.signedToken, null, "the consumed session is dropped");
  assert.equal(after.transfer, null, "the signed transaction is dropped");
  assert.equal(after.key, null, "the recovery key is dropped");
  assert.equal(after.search, null, "the search is dropped");
  assert.equal(after.contents, null, "the swap payload is dropped");
  assert.equal(after.adapter, null, "the wallet adapter is dropped");
  assert.equal(after.core, null, "the facade, with its signed sessions, is dropped");
  assert.equal(closed, 1, "the swap's wallet is closed when the key is dropped");
  assert.equal(after.withdrawDisabled, true, "the withdraw button stays disabled after the send");
  assert.equal(after.results.join(), "sent", "the result stays");
  assert.equal(elements.get("results").hidden, false, "the result is shown");
  assert.equal(after.confirmHidden, true, "the confirmation is closed");
  const links = page.__doneLinks();
  assert.equal(links.length, 2, "both transactions are listed");
  assert.equal(links[0], "https://testnet.xmrchain.net/tx/" + "a1".repeat(32));
  assert.equal(links[1], "https://testnet.xmrchain.net/tx/" + "b2".repeat(32));
  assert.ok(after.steps.includes("log.sent"), "a successful relay is logged");
  assert.ok(after.steps.includes("log.forgotten"), "the keys are dropped after the relay");
  return "one relay, keys and payload dropped, the result kept";
}

export async function checkLostRelay() {
  const { page } = await pageBundle();
  const core = fakeCore();
  core.sweep.relay = async () => {
    core.calls.relay += 1;
    throw new Error("lost answer");
  };
  page.facades.set("31337/testnet", core);
  page.__seed({
    signedToken: "token",
    settlement: "31337",
    network: "testnet",
    key: { mnemonic: "words", fingerprint: "fp" },
    contents: { kind: "file" },
    plan: { address: "address", restoreHeight: 1, missing: [], revealedHalf: true },
    lastTx: { amount: 5000n, fee: null, receive: null, dest: address },
    adapter: { async close() {} },
    wallet,
  });
  assert.equal(await page.sendTx(), false);
  const after = page.__state();
  assert.equal(core.calls.relay, 1, "a lost relay answer is still one attempt");
  assert.equal(after.signedToken, null, "a consumed session is not reusable");
  assert.equal(after.transfer, null, "a transaction that may be on chain is not shown as signed data");
  assert.equal(after.results.join(), "unknown", "a lost answer is not a result it did not give");
  assert.equal(after.confirmHidden, true, "the consumed confirmation is hidden");
  assert.equal(after.withdrawText, "flow.err.sendUnknown", "a lost answer is unknown, not not-sent");
  assert.equal(after.key.mnemonic, "words", "the key is kept for a fresh balance read");
  return "lost relay answer reads as unknown and consumes the session";
}

export async function checkBeforeConfirm() {
  const { page } = await pageBundle();
  const core = fakeCore();
  page.facades.set("31337/testnet", core);
  let syncCalls = 0;
  page.__seed({
    settlement: "31337",
    network: "testnet",
    nodeNetwork: "testnet",
    contents: { kind: "file" },
    plan: { address: "address", restoreHeight: 1, missing: [], revealedHalf: true },
    current: row,
    adapter: {
      async sync() {
        syncCalls += 1;
      },
      async unlockedBalance() {
        return 10n;
      },
      async close() {},
    },
    wallet,
    balance: { total: 10n, unlocked: 10n, txs: 1, scanComplete: true },
    dest: address,
  });

  // SIGNING BUILDS THE CONFIRMATION; IT DOES NOT RELAY.
  assert.equal(await page.buildTx(page.__swap(), page.__withdrawal()), true);
  assert.equal(core.calls.sign, 1);
  assert.equal(core.calls.readRecovery, 1, "signing reads the page's own node");
  assert.equal(core.calls.keyImages, 1, "signing derives key images from the verified page read");
  assert.equal(core.calls.relay, 0, "buildTx must not relay");
  assert.equal(core.lastSign.maxFeeAtomic, 10_000_000_000n, "buildTx must name the fee ceiling");
  assert.equal(
    JSON.stringify(core.lastSign.keyImages),
    JSON.stringify(["ab".repeat(32)]),
    "buildTx must pass the unspent key images",
  );
  assert.equal(core.lastSign.wallet, page.__state().adapter, "buildTx must reuse the restored adapter");
  assert.ok(!("connectWallet" in core.lastSign), "buildTx must not replace the restored adapter");
  assert.equal(syncCalls, 0, "buildTx must not re-read the balance before confirming");
  assert.equal(page.__state().signedToken, "signed-token");

  // THE SAME PAGE, A FRESH STATE: WITHDRAW SIGNS AND SHOWS THE CONFIRMATION, STILL WITHOUT A RELAY.
  const second = await pageBundle({ context: { fetch: tipFetch() } });
  const core2 = fakeCore();
  second.page.facades.set("31337/testnet", core2);
  let syncCalls2 = 0;
  second.page.__seed({
    settlement: "31337",
    network: "testnet",
    nodeNetwork: "testnet",
    contents: { kind: "file" },
    plan: { address: "address", restoreHeight: 1, missing: [], revealedHalf: true },
    current: row,
    adapter: {
      async sync() {
        syncCalls2 += 1;
      },
      async unlockedBalance() {
        return 10n;
      },
      async close() {},
    },
    wallet,
    balance: { total: 10n, unlocked: 10n, txs: 1, scanComplete: true },
    dest: address,
  });
  assert.equal(await second.page.withdraw(), true);
  assert.equal(core2.calls.sign, 1);
  assert.equal(core2.calls.relay, 0, "withdraw must not relay");
  assert.equal(syncCalls2, 1, "withdraw refreshes the balance before signing");
  assert.equal(second.page.__state().confirmHidden, false, "withdraw opens the confirmation");

  // THE SEND BUTTON'S HANDLER REFUSES A MISSING SESSION, AND THAT REFUSAL DOES NOT REACH THE RELAY.
  const third = await pageBundle();
  const core3 = fakeCore();
  third.page.facades.set("31337/testnet", core3);
  third.page.__seed({ signedToken: null, settlement: "31337", network: "testnet" });
  assert.equal(await third.page.sendTx(), false);
  assert.equal(core3.calls.relay, 0, "sendTx must not relay without a signed session");
  assert.equal(third.page.__state().withdrawText, "flow.err.send");

  // A FEE REFUSAL NAMES THE FEE, NOT THE GENERIC SIGN ERROR.
  for (const code of ["sweep-fee-too-high", "sweep-fee-unknown"]) {
    const fee = await pageBundle();
    const feeCore = fakeCore();
    feeCore.sweep.sign = async () => {
      throw { code, params: {} };
    };
    fee.page.facades.set("31337/testnet", feeCore);
    fee.page.__seed({
      settlement: "31337",
      network: "testnet",
      nodeNetwork: "testnet",
      contents: { kind: "file" },
      plan: { address: "address", restoreHeight: 1, missing: [], revealedHalf: true },
      current: row,
      wallet,
      dest: address,
    });
    assert.equal(
      await fee.page.buildTx(fee.page.__swap(), fee.page.__withdrawal()),
      "sdk." + code,
      `${code} must reach the step`,
    );
  }

  // AN INCOMPLETE NODE READ IS NOT A SET TO SIGN. A page that cannot see the whole range stops before the wallet.
  const incomplete = await pageBundle();
  const incompleteCore = fakeCore();
  incompleteCore.swaps.readRecovery = async () => ({ complete: false, transfers: [], spends: [] });
  incomplete.page.facades.set("31337/testnet", incompleteCore);
  incomplete.page.__seed({
    settlement: "31337",
    network: "testnet",
    nodeNetwork: "testnet",
    contents: { kind: "file" },
    plan: { address: "address", restoreHeight: 1, missing: [], revealedHalf: true },
    current: row,
    adapter: { async close() {} },
    wallet,
    balance: { total: 10n, unlocked: 10n, txs: 1, scanComplete: true },
    dest: address,
  });
  assert.equal(
    await incomplete.page.buildTx(incomplete.page.__swap(), incomplete.page.__withdrawal()),
    "flow.err.sign",
    "an incomplete node read must not sign",
  );
  assert.equal(incompleteCore.calls.sign, 0, "the wallet is not asked to sign without a complete page read");

  // A SPENT OUTPUT IS REMOVED FROM THE PAGE SET, SO THE WALLET CANNOT SIGN IT EITHER.
  const spent = await pageBundle();
  const spentCore = fakeCore();
  spentCore.swaps.readRecovery = async () => ({
    complete: true,
    spends: [{ keyImage: "ab".repeat(32) }],
    transfers: [
      {
        pool: false,
        locked: false,
        confirmations: 1,
        outputs: [
          { index: 0, key: "cd".repeat(32), amountAtomic: "1", amountVerified: true, derivation: "ef".repeat(32) },
        ],
      },
    ],
  });
  spent.page.facades.set("31337/testnet", spentCore);
  spent.page.__seed({
    settlement: "31337",
    network: "testnet",
    nodeNetwork: "testnet",
    contents: { kind: "file" },
    plan: { address: "address", restoreHeight: 1, missing: [], revealedHalf: true },
    current: row,
    adapter: { async close() {} },
    wallet,
    balance: { total: 10n, unlocked: 10n, txs: 1, scanComplete: true },
    dest: address,
  });
  assert.equal(
    await spent.page.buildTx(spent.page.__swap(), spent.page.__withdrawal()),
    "flow.err.sign",
    "a spent output must not reach the signature",
  );
  assert.deepEqual(spentCore.lastSign.keyImages, [], "the page removes the spent output from the set");

  // THE SEND BUTTON'S OWN HANDLER REACHES THE RELAY: the markup check above and this call together prove the
  // confirmation control is wired to the one function that can send.
  const button = await pageBundle();
  const core4 = fakeCore();
  button.page.facades.set("31337/testnet", core4);
  button.page.__seed({
    signedToken: "token",
    settlement: "31337",
    network: "testnet",
    key: { mnemonic: "words", fingerprint: "fp" },
    search: { rows: [], failed: [], done: true, searching: false, sources: [] },
    contents: { kind: "file" },
    plan: { address: "address", restoreHeight: 1, missing: [], revealedHalf: true },
    lastTx: { amount: 5000n, fee: null, receive: null, dest: address },
    adapter: { async close() {} },
    wallet,
  });
  const click = button.elements.get("send").listeners.click;
  assert.equal(typeof click, "function", "the send button has a click handler");
  await click();
  assert.equal(core4.calls.relay, 1, "the send button reaches the relay");
  return "build, sign and confirmation run without a relay; an unsigned send is refused; the button relays";
}

export async function checkPreflight() {
  let loads = 0;
  let probes = 0;
  const opened = await pageBundle({
    rowSdk: {
      async probeMoneroNode() {
        probes += 1;
        return { ok: true, network: "testnet", height: 100, synchronized: true, nettype: "testnet" };
      },
    },
  });
  opened.page.__seed({
    loadWallet: async () => {
      loads += 1;
      return true;
    },
    walletCheck: null,
    nodeNetwork: "testnet",
  });

  assert.equal(await opened.page.runPreflight({ probeNode: false }), true, "a ready wallet makes the page ready");
  assert.equal(await opened.page.runPreflight({ probeNode: false }), true);
  assert.equal(loads, 1, "the wallet is loaded once across two preflights");
  assert.equal(opened.elements.get("findSwaps").disabled, false, "the search opens once the wallet is ready");

  await opened.page.startNode();
  opened.page.chooseListed("https://node.example");
  assert.equal(probes, 0, "an unlisted node receives no request");
  assert.match(opened.page.__text("nodeList"), /node.badge.ours/, "the picker identifies our node");
  opened.page.chooseListed("https://xmr.nodely.dev:18089");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(probes, 1, "picking a node asks that node, not the wallet again");
  assert.equal(loads, 1, "picking a node does not load the wallet again");
  return "the wallet is loaded once, the search opens when it is ready, and a node change asks only the node";
}

export async function checkNoService() {
  let options = null;
  let created = 0;
  const opened = await pageBundle({
    rowSdk: {
      createNinsei(seen) {
        created += 1;
        options = seen;
        return { actions: {}, sweep: {} };
      },
    },
  });
  await opened.page.newFacade("testnet", "testnet");
  assert.equal(created, 1, "the search facade is built once");
  assert.equal(typeof options.fetch, "function", "the search facade gets a fetch");
  await assert.rejects(options.fetch(), /no service/, "the search facade must not reach a service");

  const action = opened.page.actionCore({ settlement: "testnet", network: "testnet" });
  assert.ok(action, "the action facade is built");
  assert.equal(created, 2, "the action facade is a second createNinsei");
  await assert.rejects(options.fetch(), /no service/, "the action facade must not reach a service");
  return "both facades get a fetch that refuses, so only the node and the chain hear from the tab";
}

export async function checkKeySecret() {
  const mnemonic = "abandon ability able about above absent absorb abstract absurd abuse access accident";
  const opened = await pageBundle({
    context: {
      pageText: (key, params) => key + (params ? " " + JSON.stringify(params) : ""),
      fetch: async () => ({ ok: true, status: 200, json: async () => ({ result: "0x100" }) }),
    },
    rowSdk: {
      CHAINS: [
        {
          id: "arbitrum-sepolia",
          name: "Arbitrum Sepolia",
          chainId: 421614,
          escrow: { mode: "live", address: "0x" + "ab".repeat(20) },
          native: { decimals: 18, symbol: "ETH" },
        },
      ],
      importRecoveryKey(words) {
        return { mnemonic: words, fingerprint: "fp" };
      },
      async findSwaps() {
        throw new Error("search failed for " + mnemonic);
      },
      async probeMoneroNode() {
        return { ok: true, network: "testnet", height: 100, synchronized: true, nettype: "testnet" };
      },
      async readEscrowEventsByTopic() {
        return [];
      },
    },
  });
  opened.page.__seed({ key: null, search: null, current: null, nodeNetwork: "testnet" });
  opened.elements.get("keyWords").value = mnemonic;
  await opened.page.findKeySwaps();

  assert.equal(opened.elements.get("keyWords").value, "", "the words stay in the field after the search");
  assert.equal(opened.elements.get("keyPass").value, "", "the password stays in the field after the search");
  assert.deepEqual(Object.keys(opened.window), [], "the page keeps a diagnostic on the window");
  const steps = opened.page.__state().steps.join("\n");
  assert.ok(!steps.includes(mnemonic), "the words reach the log");
  assert.ok(!steps.includes(mnemonic.split(" ")[0]), "a word of the key reaches the log");
  return "the search clears the fields and keeps the words out of the log and the window state";
}

export async function checkNodeReadHeight() {
  const opened = await pageBundle();
  const { page } = opened;
  const core = fakeCore();
  let progress = false;
  core.swaps.readRecovery = async (request) => {
    core.calls.readRecovery += 1;
    core.lastRead = request;
    progress = true;
    request.onProgress?.({
      phase: "blocks",
      through: 12,
      blocksVerified: 5,
      blocksTotal: 10,
      bytes: 0,
      operator: "test",
    });
    return { complete: true, transfers: [], spends: [] };
  };
  core.sweep.keyImages = async () => ["ab".repeat(32)];
  page.facades.set("31337/testnet", core);
  page.__seed({
    settlement: "31337",
    network: "testnet",
    key: { mnemonic: "words", fingerprint: "fp" },
    contents: { kind: "file" },
    plan: { address: "address", restoreHeight: 1, missing: [], revealedHalf: true },
    height: 2,
    current: row,
    adapter: { async close() {} },
    wallet,
    balance: { total: 10n, unlocked: 10n, txs: 1, scanComplete: true },
    dest: address,
  });
  const built = await page.buildTx(page.__swap(), page.__withdrawal());
  assert.equal(built, true);
  assert.equal(core.calls.readRecovery, 1, "signing reads the page's own node");
  assert.equal(core.lastRead.fromHeight, 2, "the node read must use the height typed for the restore");
  assert.equal(progress, true, "the node read must report its progress");
  assert.equal(page.__text("progressHead"), "flow.progress.scan", "the progress line is the block read");
  assert.equal(page.__text("progressSub"), "flow.progress.blocks", "the progress line names the block");

  const blank = await pageBundle();
  const blankCore = fakeCore();
  blank.page.facades.set("31337/testnet", blankCore);
  blank.page.__seed({
    key: { mnemonic: "words", fingerprint: "fp" },
    contents: { kind: "file" },
    plan: { address: "address", restoreHeight: 0, missing: [], revealedHalf: true },
    height: "",
    current: row,
    adapter: { async close() {} },
    balance: { total: 10n, unlocked: 10n, txs: 1, scanComplete: true },
    dest: address,
  });
  assert.equal(
    await blank.page.syncWallet(blank.page.__swap(), blank.page.__from()),
    "flow.err.height.blank",
    "a blank height must be refused",
  );
  assert.equal(blank.page.__state().wallet, null, "a blank height must not build a wallet");
  assert.equal(blankCore.calls.wallet, 0, "a blank height must not reach the node");

  const invalid = await pageBundle();
  const invalidCore = fakeCore();
  invalid.page.facades.set("31337/testnet", invalidCore);
  invalid.page.__seed({
    key: { mnemonic: "words", fingerprint: "fp" },
    contents: { kind: "file" },
    plan: { address: "address", restoreHeight: 1, missing: [], revealedHalf: true },
    height: 12.5,
    current: row,
    adapter: { async close() {} },
    dest: address,
  });
  assert.equal(
    await invalid.page.syncWallet(invalid.page.__swap(), invalid.page.__from()),
    "flow.err.height.invalid",
    "a fractional height must be named",
  );
  assert.equal(invalidCore.calls.wallet, 0, "an invalid height must not reach the node");
  return "the node read starts at the typed height, shows its progress, and refuses a blank or invalid height";
}

if (import.meta.main) {
  console.log("ok    " + (await checkOpenAndSync()));
  console.log("ok    " + (await checkSend()));
  console.log("ok    " + (await checkLostRelay()));
  console.log("ok    " + (await checkBeforeConfirm()));
  console.log("ok    " + (await checkPreflight()));
  console.log("ok    " + (await checkNoService()));
  console.log("ok    " + (await checkKeySecret()));
  console.log("ok    " + (await checkNodeReadHeight()));
}

export { pageBundle, fakeCore, element, address, row, wallet };
