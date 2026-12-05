// Token Radar's model, radar-2: one snapshot of the protocol universe in, one ranked board out.
//
// The board ranks every protocol in the snapshot that records no token and is not a wrapped, staked,
// bridged or versioned product of a token that already trades — the watchlist's own rule, without its
// TVL floor. The watchlist is the floor, never the ceiling: the 40 watchlist slugs are all in, and the
// early radar adds every other protocol the rule keeps, however small. A protocol is pre-token when its
// record carries no token (no market cap, no CoinGecko id, no symbol); live-token protocols are kept
// apart and shown with the market's own values, never mixed into the ranked board.
//
// Implied value follows only from the snapshot's own figures, in three factors:
//
//   base multiple  the median market cap per dollar of TVL that live-token protocols in the same
//                  category already trade at, computed from this snapshot at run time (categories
//                  with fewer than five live protocols fall back to the median over all live
//                  protocols), clamped to [0.05, 0.80]. A new token is priced the way the market
//                  already prices live ones of its kind — a conservative anchor, since a launch's
//                  fully diluted value is typically above its circulating market cap.
//   growth         change_7d, winsorised to [-80, +200] per cent, through a saturating curve:
//                  growthMult = 1 + 0.6 * tanh(g / 75). A protocol up 200% in a week scores 1.59x,
//                  one down 80% scores 0.53x, and the week's wildest spike (+4448% in this snapshot)
//                  cannot carry the board on its own.
//   maturity       how long the protocol has run with no token, with diminishing returns:
//                  maturityMult = 0.55 + 0.45 * ln(1 + min(age_days, 1095)) / ln(1096). A protocol
//                  listed yesterday scores 0.55, one listed three years ago 1.00. An unknown age
//                  scores 0.70, below the 25th percentile of known ages.
//
//   implied = max(1, round(tvl_usd * baseMultiple * growthMult * maturityMult))
//
// No protocol name is ever special-cased: the same function scores every row, and the calibration is
// recomputed from whatever snapshot the program is handed.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's constants, as the dashboard states them and the sandbox may scale them. */
export interface ModelConstants {
  growth_weight: number;
  growth_scale: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
  unknown_age_multiplier: number;
  multiple_floor: number;
  multiple_cap: number;
  min_live_for_category: number;
}

export const MODEL: ModelConstants = {
  growth_weight: 0.6,
  growth_scale: 75,
  growth_floor: -80,
  growth_cap: 200,
  maturity_floor: 0.55,
  maturity_range: 0.45,
  maturity_days: 1095,
  unknown_age_days: 365,
  unknown_age_multiplier: 0.7,
  multiple_floor: 0.05,
  multiple_cap: 0.8,
  min_live_for_category: 5,
};

/** The model's version label: the dashboard names it and the rules quote it. */
export const MODEL_VERSION = 'radar-2';

/** How many live-token protocols the Live token view carries, by market cap. */
export const LIVE_ROWS = 32;

/** A farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** One row of board.json: the ranked board's row. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  age_days: number | null;
  implied_value_usd: number;
  model: {
    base_multiple: number;
    base_multiple_source: string;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    age_days: number | null;
  };
  farm_steps: string[];
}

/** The dashboard's compact view of one row, with farm plans generated in the page. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  base_multiple: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  watchlist: boolean;
}

/** A live-token protocol: it already trades, so the board shows the market's own value, not a model's. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** The calibration the model computed from the snapshot's live-token protocols. */
export interface Calibration {
  overall_median: number;
  by_category: Record<string, { median: number; n: number }>;
}

/** Everything the dashboard needs: the board, the live set, the calibration and the model it runs. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  calibration: Calibration;
  rows: RadarRow[];
  live: LiveRow[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** The median of a sorted array, or null when it is empty. */
function medianOf(sorted: number[]): number | null {
  if (sorted.length === 0) return null;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** A whole day count from `from` to `to`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
/** A whole word that marks a wrapped or staked product of a token that already trades. */
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
/** Exchanges whose products are not launches of their own. */
const EXCHANGES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];
/** Categories the watchlist rule treats as wrapped, staked, bridged or exchange products. */
const EXCLUDED_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);

/**
 * Whether a protocol may be ranked: it records no token, and it is not a wrapped, staked, bridged or
 * versioned product of a token that already trades. This is the watchlist's own rule, without its TVL
 * floor — the same test for a $2B protocol and a $6M one.
 */
export function isRankable(p: SnapshotProtocol): boolean {
  if (!isPreToken(p)) return false;
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return false;
  if (VERSIONED.test(p.name)) return false;
  if (WRAPPED_WORD.test(p.name)) return false;
  if (EXCHANGES.some((e) => p.name.startsWith(e))) return false;
  return true;
}

/**
 * The base multiple for a category: the median market cap per dollar of TVL among the snapshot's
 * live-token protocols of that category (five or more of them), else the median over all live-token
 * protocols, clamped to the model's band. Computed from the snapshot at run time, never hard-coded.
 */
export function calibrate(snapshot: Snapshot, model: ModelConstants): Calibration {
  const live = snapshot.protocols.filter((p) => !isPreToken(p) && p.mcap_usd !== null && p.tvl_usd > 0);
  const overall = medianOf(live.map((p) => p.mcap_usd! / p.tvl_usd).sort((a, b) => a - b)) ?? 0.25;
  const byCategory: Record<string, { median: number; n: number }> = {};
  const cats = new Map<string, number[]>();
  for (const p of live) {
    const c = p.category ?? 'Other';
    const arr = cats.get(c) ?? [];
    arr.push(p.mcap_usd! / p.tvl_usd);
    cats.set(c, arr);
  }
  for (const [c, arr] of [...cats.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    arr.sort((a, b) => a - b);
    const m = medianOf(arr);
    if (m !== null) byCategory[c] = { median: Math.min(model.multiple_cap, Math.max(model.multiple_floor, m)), n: arr.length };
  }
  return { overall_median: Math.min(model.multiple_cap, Math.max(model.multiple_floor, overall)), by_category: byCategory };
}

/** A category's base multiple from the calibration, falling back to the overall median. */
export function baseMultiple(category: string | null, calibration: Calibration, model: ModelConstants): { multiple: number; source: string } {
  const c = category ?? 'Other';
  const hit = calibration.by_category[c];
  if (hit !== undefined && hit.n >= model.min_live_for_category) {
    return { multiple: hit.median, source: `median mcap/TVL of ${hit.n} live ${c} protocols` };
  }
  return { multiple: calibration.overall_median, source: `median mcap/TVL of all live protocols` };
}

/** The three multipliers and the implied value one protocol gets under `model`. */
export function impliedValue(
  protocol: SnapshotProtocol,
  asOf: string,
  calibration: Calibration,
  model: ModelConstants,
): { implied: number; baseMultiple: number; baseSource: string; growthPct: number; growthMult: number; maturityMult: number; age: number | null } {
  const age = ageDays(asOf, protocol.listed_at);
  const { multiple, source } = baseMultiple(protocol.category, calibration, model);
  const rawGrowth = finite(protocol.change_7d, 0);
  const growthPct = Math.min(model.growth_cap, Math.max(model.growth_floor, rawGrowth));
  const growthMult = 1 + model.growth_weight * Math.tanh(growthPct / model.growth_scale);
  const maturityMult =
    age === null
      ? model.unknown_age_multiplier
      : model.maturity_floor +
        (Math.log(1 + Math.min(Math.max(age, 0), model.maturity_days)) / Math.log(1 + model.maturity_days)) * model.maturity_range;
  const implied = Math.max(1, Math.round(protocol.tvl_usd * multiple * growthMult * maturityMult));
  return { implied, baseMultiple: multiple, baseSource: source, growthPct, growthMult, maturityMult, age };
}

/** The snapshot's protocol by slug. */
function bySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  return new Map(protocols.map((p) => [p.slug, p]));
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; calibration: Calibration } {
  const calibration = calibrate(snapshot, model);
  const index = bySlug(snapshot.protocols);
  const chosen = new Map<string, SnapshotProtocol>();
  // The watchlist is the floor: every slug, even one the snapshot no longer carries (it cannot, but
  // the board's coverage is the gate's row and is never gambled on a missing record).
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  // The early radar: every other rankable protocol, however small. Never a replacement for a
  // watchlist row: a chosen protocol stays chosen.
  for (const p of snapshot.protocols) {
    if (!chosen.has(p.slug) && isRankable(p)) chosen.set(p.slug, p);
  }

  const scored = [...chosen.values()].map((p) => {
    const v = impliedValue(p, snapshot.as_of, calibration, model);
    return { p, ...v };
  });
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  const board = scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    mcap_usd: s.p.mcap_usd,
    listed_at: s.p.listed_at,
    gecko_id: s.p.gecko_id,
    symbol: s.p.symbol,
    token_status: 'pre-token' as const,
    age_days: s.age,
    implied_value_usd: s.implied,
    model: {
      // Full precision, not rounded: the dashboard recomputes a row from these three numbers and
      // must land on exactly the implied value board.json carries. A rounded multiple would put the
      // page a few dollars off its own board.
      base_multiple: s.baseMultiple,
      base_multiple_source: s.baseSource,
      growth_pct: s.growthPct,
      growth_multiplier: s.growthMult,
      maturity_multiplier: s.maturityMult,
      age_days: s.age,
    },
    farm_steps: farmSteps(s.p, s.age).map(stepText),
  }));
  return { board, calibration };
}

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** How much capital one farm position needs, from the protocol's own TVL. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** What one transaction costs on a chain, in the words a farmer budgets with. */
function gasFor(chain: string): string {
  const c = chain.toLowerCase();
  if (c === 'ethereum') return 'about $8 of gas';
  if (c === 'solana') return 'under $0.10 of gas';
  if (c === 'base' || c === 'arbitrum' || c === 'optimism' || c === 'zksync era' || c === 'blast') return 'under $0.50 of gas';
  if (c === 'bsc' || c === 'binance') return 'under $0.30 of gas';
  if (c === 'polygon' || c === 'avalanche' || c === 'fantom') return 'under $0.50 of gas';
  return 'about $2 of gas';
}

/** A farm step template: {name}, {capital}, {half}, {chain}, {gas} and {hold} are filled from the protocol's own record. */
export interface PlanTemplate {
  text: string;
  cost: string;
  time: string;
}

/** One category's plan: its core steps and its weekly qualifying action. */
export interface CategoryPlan {
  core: PlanTemplate[];
  weekly: string;
}

/** One row of the category table: the substrings that select it, in order, and its plan. */
interface CategoryPlanEntry {
  match: string[];
  core: PlanTemplate[];
  weekly: string;
}

/**
 * The farm plan per category: concrete steps for what to do with this kind of protocol, each with
 * what it costs and how long it takes. The steps are templates filled from the protocol's own record
 * (name, capital, chain, gas, hold) — no protocol name is special-cased, and a category the table
 * does not name falls through to the generic plan at the end. The table is matched in order: an
 * index fund is an index before it is a dex, a cross-chain bridge is a bridge before it is a chain.
 */
const CATEGORY_PLANS: CategoryPlanEntry[] = [
  {
    match: ['curator', 'allocator', 'onchain capital'],
    weekly: 'a deposit, a rebalance or a vote',
    core: [
      {
        text: "Deposit {capital} into a {name} vault on {chain} and read the curator's allocation page first: a vault is only as good as the curator's picks, so know what you are holding.",
        cost: '{capital} of capital and {gas}',
        time: '15 minutes to set up',
      },
      {
        text: "Check the vault's allocation once a week and note any rebalancing; a curator that moves capital between markets is the one the snapshots notice.",
        cost: 'no fee to check',
        time: '10 minutes a week',
      },
      {
        text: 'Deposit a second, smaller amount into a different vault of the same curator after two weeks, so the record shows more than one position.',
        cost: '{half} of capital and {gas}',
        time: '15 minutes',
      },
    ],
  },
  {
    match: ['lend', 'cdp', 'collateral'],
    weekly: 'a deposit, a borrow, a repayment or a vote',
    core: [
      {
        text: 'Supply {capital} of USDC to {name} on {chain} as collateral and note the liquidation price the app shows; stay well above it.',
        cost: '{capital} of capital and {gas}',
        time: '15 minutes to set up',
      },
      {
        text: 'Borrow a small amount — no more than a third of what you supplied — against the position, then repay half of it a week later, so the record shows both sides of the market.',
        cost: 'the borrowed amount plus {gas} per transaction',
        time: '10 minutes a week',
      },
      {
        text: "Supply a second asset the app accepts, such as wrapped ETH, and keep the account's health factor above 2 at all times.",
        cost: '{half} of capital and {gas}',
        time: '15 minutes',
      },
    ],
  },
  {
    match: ['index'],
    weekly: 'a purchase or a rebalance',
    core: [
      {
        text: "Buy {capital} of {name}'s index token on {chain} and hold it in the farm wallet.",
        cost: '{capital} of capital and {gas}',
        time: '15 minutes to set up',
      },
      {
        text: "Check the index's composition once a week and note any rebalancing; an index farm follows its constituents.",
        cost: 'no fee to check',
        time: '10 minutes a week',
      },
      {
        text: 'Add a second, smaller purchase after a month to show continued accumulation rather than a single buy.',
        cost: '{half} of capital and {gas}',
        time: '10 minutes',
      },
    ],
  },
  {
    match: ['dexs', 'liquidity manager'],
    weekly: 'a swap, a deposit or a withdrawal',
    core: [
      {
        text: "Provide {capital} of liquidity to {name}'s deepest pool on {chain} in a narrow range around the current price, so the position earns fees from the first day.",
        cost: '{capital} of capital and {gas}',
        time: '15 minutes to set up',
      },
      {
        text: 'Swap a small amount through {name} once a week — even $5 counts — so the record shows trading activity as well as liquidity.',
        cost: 'about $5 per swap and {gas}',
        time: '5 minutes a week',
      },
      {
        text: 'When the price moves out of the range, withdraw and re-deposit around the new price instead of leaving a dead range to sit.',
        cost: '{gas} per transaction',
        time: '10 minutes',
      },
    ],
  },
  {
    match: ['yield', 'leveraged', 'farm'],
    weekly: 'a deposit, a claim, a compound or a withdrawal',
    core: [
      {
        text: "Deposit {capital} of USDC into {name}'s highest-TVL vault on {chain} and read the strategy page so you know what the vault actually does with it.",
        cost: '{capital} of capital and {gas}',
        time: '15 minutes to set up',
      },
      {
        text: "Claim or compound the vault's yield once a week instead of letting it sit unclaimed; a claimed reward is a second on-chain action.",
        cost: '{gas} per claim',
        time: '10 minutes a week',
      },
      {
        text: 'Withdraw a small test amount — about $10 — after the first week to confirm the exit works, then redeposit it.',
        cost: 'about $10 plus {gas}',
        time: '10 minutes',
      },
    ],
  },
  {
    match: ['rwa'],
    weekly: 'a mint, a transfer or a claim',
    core: [
      {
        text: "Complete {name}'s onboarding on {chain} first — most real-world-asset protocols ask for an identity check before they let you mint, so do it early and keep the approval.",
        cost: 'no fee to onboard',
        time: '30 minutes',
      },
      {
        text: "Mint {capital} of the protocol's yield-bearing asset and hold it; the yield accrues to the token itself, so there is nothing to claim each week.",
        cost: '{capital} of capital and {gas}',
        time: '15 minutes to set up',
      },
      {
        text: 'Read the redemption terms before you mint: note the minimum hold, the redemption window and any fee, and keep a note of them in the farm log.',
        cost: 'no fee to check',
        time: '10 minutes',
      },
    ],
  },
  {
    match: ['basis'],
    weekly: 'a deposit or a withdrawal',
    core: [
      {
        text: "Deposit {capital} of USDC into {name}'s basis position on {chain} and note the funding rate the app shows at entry.",
        cost: '{capital} of capital and {gas}',
        time: '15 minutes to set up',
      },
      {
        text: 'Hold the position through at least one full funding cycle and check the rate each week; a basis trade earns while funding stays positive.',
        cost: 'no fee to check',
        time: '10 minutes a week',
      },
      {
        text: 'Withdraw a small test amount after the first month to confirm the exit path, then redeposit it if the rate still pays.',
        cost: 'about $10 plus {gas}',
        time: '10 minutes',
      },
    ],
  },
  {
    match: ['derivative'],
    weekly: 'a trade or a close',
    core: [
      {
        text: 'Deposit {capital} of USDC as margin on {name} on {chain} and open one small hedge — a tenth of the margin at most — so the position is live without risking the farm.',
        cost: '{capital} of capital and {gas}',
        time: '15 minutes to set up',
      },
      {
        text: 'Close and reopen the hedge once a week instead of leaving one trade open for a month; each close is a qualifying action.',
        cost: '{gas} per trade',
        time: '10 minutes a week',
      },
      {
        text: 'Check the funding rate before each trade and skip the week when it is sharply negative; paying funding to hold a hedge eats the farm.',
        cost: 'no fee to check',
        time: '5 minutes a week',
      },
    ],
  },
  {
    match: ['staking', 'restak'],
    weekly: 'a stake, an unstake or a claim',
    core: [
      {
        text: "Stake {capital} of the chain's staking asset through {name} on {chain} and keep the receipt token the protocol issues.",
        cost: '{capital} of capital and {gas}',
        time: '15 minutes to set up',
      },
      {
        text: 'Claim the staking rewards once a week and restake them, so the record shows repeated staking activity rather than one deposit.',
        cost: '{gas} per claim',
        time: '10 minutes a week',
      },
      {
        text: 'Check which validators or operators the protocol delegates to and note any change; a staking position follows its operators.',
        cost: 'no fee to check',
        time: '10 minutes a week',
      },
    ],
  },
  {
    match: ['stable'],
    weekly: 'a mint, a redeem or a swap',
    core: [
      {
        text: 'Mint {capital} of the stable asset through {name} on {chain} and hold it in the farm wallet.',
        cost: '{capital} of capital and {gas}',
        time: '15 minutes to set up',
      },
      {
        text: 'Swap a small amount of the stable asset for USDC and back once a week so the record shows the token moving, not just sitting.',
        cost: 'about $5 per swap and {gas}',
        time: '5 minutes a week',
      },
      {
        text: 'Redeem a $10 test amount after the first month to confirm the peg and the redemption path work.',
        cost: 'about $10 plus {gas}',
        time: '10 minutes',
      },
    ],
  },
  {
    match: ['prediction'],
    weekly: 'a market position',
    core: [
      {
        text: 'Fund the farm wallet with {capital} on {chain} and place one small position on a {name} market that resolves within the month.',
        cost: '{capital} of capital and {gas}',
        time: '15 minutes to set up',
      },
      {
        text: 'Place a second position on the opposite side of a different market so the record shows more than one outcome.',
        cost: '{half} of capital and {gas}',
        time: '10 minutes',
      },
      {
        text: "Claim any winnings from the market's own page once it resolves and redeposit them into the next market.",
        cost: '{gas} per claim',
        time: '10 minutes',
      },
    ],
  },
  {
    match: ['bridge'],
    weekly: 'a bridge in either direction',
    core: [
      {
        text: 'Bridge {capital} of USDC to {chain} through {name} and use the bridged funds in its app the same day.',
        cost: '{capital} of capital and {gas}',
        time: '15 minutes to set up',
      },
      {
        text: 'Bridge back a small amount the following week so the record shows traffic in both directions.',
        cost: 'about $10 plus {gas}',
        time: '10 minutes',
      },
      {
        text: 'Try a second route — a different destination chain {name} serves — once, to widen the activity.',
        cost: '{half} of capital and {gas}',
        time: '15 minutes',
      },
    ],
  },
  {
    match: ['btc'],
    weekly: 'a deposit, a mint or a swap',
    core: [
      {
        text: 'Deposit {capital} of BTC or a wrapped equivalent into {name} on {chain} and mint its BTC-backed asset.',
        cost: '{capital} of capital and {gas}',
        time: '15 minutes to set up',
      },
      {
        text: 'Check the peg once a week and note any drift; a BTC-backed asset that holds its peg is the one worth holding.',
        cost: 'no fee to check',
        time: '5 minutes a week',
      },
      {
        text: "Use the minted asset in one of {name}'s own pools or vaults rather than leaving it idle in the wallet.",
        cost: '{gas} per transaction',
        time: '10 minutes',
      },
    ],
  },
  {
    match: ['cedefi'],
    weekly: 'a deposit or a withdrawal',
    core: [
      {
        text: 'Deposit {capital} into {name} on {chain} and read the custody note first: a CeDeFi position is only as safe as the custodian behind it.',
        cost: '{capital} of capital and {gas}',
        time: '15 minutes to set up',
      },
      {
        text: 'Check the yield source the app states — lending, staking or basis — and confirm it matches what the protocol pays.',
        cost: 'no fee to check',
        time: '10 minutes',
      },
      {
        text: 'Withdraw a small test amount after the first week to confirm the exit works before the position grows.',
        cost: 'about $10 plus {gas}',
        time: '10 minutes',
      },
    ],
  },
  {
    match: ['chain'],
    weekly: 'a swap, a deposit or a vote',
    core: [
      {
        text: "Bridge {capital} of USDC onto {chain} through the chain's own bridge and use it in {name}'s app the same day.",
        cost: '{capital} of capital and {gas}',
        time: '15 minutes to set up',
      },
      {
        text: 'Make one on-chain action a week on {chain} — a swap, a deposit or a vote in an app built on it.',
        cost: '{gas} per action',
        time: '10 minutes a week',
      },
      {
        text: "Hold a small balance of the chain's gas token in the farm wallet so a week is never missed for want of gas.",
        cost: 'about $5 of the gas token',
        time: '5 minutes',
      },
    ],
  },
  {
    match: ['insurance'],
    weekly: 'a cover purchase or a claim check',
    core: [
      {
        text: 'Buy {capital} of cover from {name} on {chain} for a protocol you already use, and keep the policy receipt.',
        cost: '{capital} of capital and {gas}',
        time: '15 minutes to set up',
      },
      {
        text: "Read the policy's exclusions before you buy: know exactly which events it pays for and which it does not.",
        cost: 'no fee to check',
        time: '10 minutes',
      },
      {
        text: 'Read the claim process once — file nothing, just read it — so a real claim would not be your first time through the form.',
        cost: 'no fee to check',
        time: '10 minutes',
      },
    ],
  },
  {
    match: ['payment', 'card'],
    weekly: 'a payment',
    core: [
      {
        text: 'Fund the farm wallet with {capital} on {chain} and make one real payment through {name}.',
        cost: '{capital} of capital and {gas}',
        time: '15 minutes to set up',
      },
      {
        text: 'Repeat the payment once a week with a small amount, so the record shows regular use rather than a single transaction.',
        cost: 'about $5 per payment and {gas}',
        time: '5 minutes a week',
      },
      {
        text: 'Keep the receipt for every payment in the farm log; a payments farm is proved by its history.',
        cost: 'nothing but the log',
        time: '5 minutes',
      },
    ],
  },
  {
    match: ['governance'],
    weekly: 'a vote or a claim',
    core: [
      {
        text: "Deposit {capital} into {name}'s governance vault on {chain} and delegate the voting power it gives you.",
        cost: '{capital} of capital and {gas}',
        time: '15 minutes to set up',
      },
      {
        text: 'Vote on every proposal {name} puts up while you farm, even the routine ones; an empty ballot is not participation.',
        cost: '{gas} per vote',
        time: '10 minutes a week',
      },
      {
        text: 'Claim the governance incentives once a week and redeposit them into the vault.',
        cost: '{gas} per claim',
        time: '10 minutes a week',
      },
    ],
  },
  {
    match: ['otc'],
    weekly: 'a listing or a trade',
    core: [
      {
        text: 'List a small amount — about {capital} — for sale through {name} on {chain} and note the spread the marketplace quotes.',
        cost: '{capital} of capital and {gas}',
        time: '15 minutes to set up',
      },
      {
        text: 'Complete one OTC trade, even a small one, so the record shows a settled deal rather than a listing alone.',
        cost: '{gas} per trade',
        time: '10 minutes',
      },
      {
        text: 'Check the escrow terms before you trade: know who holds the funds while the deal settles.',
        cost: 'no fee to check',
        time: '10 minutes',
      },
    ],
  },
];

/** The generic plan for a category the table does not name. */
const FALLBACK_PLAN: CategoryPlan = {
  weekly: 'a deposit, a swap or a vote',
  core: [
    {
      text: 'Deposit {capital} of USDC into {name} on {chain} and keep the position open.',
      cost: '{capital} of capital and {gas}',
      time: '15 minutes to set up',
    },
    {
      text: "Use the position once a week inside {name}'s app — a deposit, a swap or a vote — so the record shows a live position.",
      cost: '{gas} per action',
      time: '10 minutes a week',
    },
  ],
};

/** Fill a template's placeholders from the protocol's own record. */
function fill(tpl: PlanTemplate, p: SnapshotProtocol, capital: number, chain: string, gas: string, hold: number): FarmStep {
  const vars: Record<string, string> = {
    name: p.name,
    capital: '$' + String(capital),
    half: '$' + String(Math.round(capital / 2)),
    chain,
    gas,
    hold: String(hold),
  };
  const sub = (s: string): string => s.replace(/\{(name|capital|half|chain|gas|hold)\}/g, (_, k: string) => vars[k] ?? '');
  return { text: sub(tpl.text), cost: sub(tpl.cost), time: sub(tpl.time) };
}

/** A category's farm plan: the first table row whose substrings its name carries, else the fallback. */
export function planFor(category: string | null): CategoryPlan {
  const c = (category ?? '').toLowerCase();
  for (const entry of CATEGORY_PLANS) {
    if (entry.match.some((m) => c.includes(m))) return { core: entry.core, weekly: entry.weekly };
  }
  return FALLBACK_PLAN;
}

/**
 * A protocol's farm plan: nine or ten steps, each an action with a cost and a time. A fresh wallet
 * first, then the category's own core steps (what to do with this kind of protocol, in its own
 * words), one qualifying action a week, a hold of 30-60 days by age, a repeat on a second chain when
 * the protocol runs on more than one, then the points page, the claim warning and the farm log. The
 * plan is derived from the protocol's own record (category, chains, TVL, age), never from a
 * hand-written list of names.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const gas = gasFor(chain);
  const plan = planFor(p.category);
  const steps: FarmStep[] = [
    {
      text: `Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.`,
      cost: `under $3 of gas for the first transaction on ${chain}`,
      time: '5 minutes',
    },
    ...plan.core.map((tpl) => fill(tpl, p, capital, chain, gas, hold)),
    {
      text: `Make one qualifying action each week, such as ${plan.weekly}.`,
      cost: `${gas} a week`,
      time: '10 minutes a week',
    },
    {
      text: `Hold the position for at least ${hold} days so the activity is counted in more than one snapshot.`,
      cost: `the $${capital} stays in the position`,
      time: `${hold} days`,
    },
  ];
  if (p.chains.length > 1) {
    const second = p.chains[1]!;
    steps.push({
      text: `Repeat the core action on ${second} too, since most snapshots count activity per chain.`,
      cost: `$${Math.round(capital / 2)} of capital and ${gasFor(second)}`,
      time: '15 minutes',
    });
  }
  steps.push(
    {
      text: `Check the protocol's own points, quests or rewards page once a week and finish any task it lists.`,
      cost: 'no fee to check',
      time: '10 minutes a week',
    },
    {
      text: `Before you withdraw, open the protocol's own page and claim only from the link it publishes; never pay anyone to claim for you.`,
      cost: 'no fee to check, and never pay to claim',
      time: '10 minutes',
    },
    {
      text: `Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it.`,
      cost: 'nothing but the log',
      time: '5 minutes',
    },
  );
  return steps;
}

/** The live-token protocols, by market cap, for the dashboard's Live token view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
    }));
}

/** A board row's compact form for data.js, with the farm plan generated in the page. */
export function radarRow(row: BoardRow, watchlist: Set<string>): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    mcap_usd: row.mcap_usd,
    listed_at: row.listed_at,
    age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    base_multiple: row.model.base_multiple,
    growth_multiplier: row.model.growth_multiplier,
    maturity_multiplier: row.model.maturity_multiplier,
    watchlist: watchlist.has(row.slug),
  };
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const { board, calibration } = buildBoard(snapshot, model);
  const live = liveRows(snapshot);
  const early = board.filter((r) => !snapshot.watchlist.includes(r.slug)).length;
  const radar: RadarData = {
    as_of: snapshot.as_of,
    // A plain label, not the snapshot's source string: the snapshot names its own address, and no
    // address belongs in the dashboard's data — the page fetches nothing, and the gate refuses any
    // http(s):// address in a dashboard file.
    source: 'DefiLlama protocol index',
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    calibration,
    rows: board.map((r) => radarRow(r, new Set(snapshot.watchlist))),
    live,
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, one shared implied value, and farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
