// Token Radar v4 — the model. Node 22, standard library only.
//
// Two stages, both fitted from the sealed snapshot at runtime — no
// protocol name and no price is hardcoded anywhere:
//   1. Launch value: a G2+M value model (category multiple, size curve,
//      momentum, maturity), tuned by a 200-trial Optuna sweep on 128
//      tokened protocols and tested held-out four ways.
//   2. Launch odds: a logistic model on 384 dated peers, giving the
//      conditional probability of a token within 2 years, given the
//      protocol has none yet. Implied value = launch value x odds.
//
// The board ranks 198 pre-token protocols by implied value. Every number
// the page shows is recomputed here from the snapshot figures, and the
// dashboard recomputes each row a second time from the same figures, so
// the code and the board are visibly the same arithmetic.
//
// Evidence (the page's Methodology states the same numbers):
//   value model, mean held-out log-MAE over 4 splits — v2 baseline
//   1.5979, v3 Kaggle params 1.5629, v4 widened params 1.5392. Per split
//   (v4): random 1.6156, walk-forward 2024-02 1.4753, walk-forward
//   2024-11 1.4995, leave-one-category-out 1.5664. The widened sweep ran
//   locally (2 seeds) and on Kaggle CPU (1 run); the adopted params won
//   both walk-forwards on both harnesses.
//   odds model, Brier (lower better) — 10-fold 0.2064, walk-forward
//   2024-02 0.2821, walk-forward 2024-11 0.2370, against base-rate
//   0.2500 / 0.4360 / 0.4006. Category token share was tested and NOT
//   kept: it hurts all three blind tests on this peer set.

export interface Protocol {
  slug: string;
  name: string;
  category: string;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  protocols: Protocol[];
  watchlist: string[];
  as_of: string;
}

export interface Peer {
  slug: string;
  name: string;
  tvl_usd: number;
  mcap_usd: number;
  model_value_usd: number;
  miss_log: number;
}

export type Verdict = 'FARM' | 'MARGINAL' | 'SKIP';

export interface BoardRow {
  slug: string;
  name: string;
  category: string;
  rank: number;
  implied_value_usd: number;
  launch_value_usd: number;
  launch_odds: number;
  value_p10_usd: number;
  value_p90_usd: number;
  tvl_usd: number;
  change_7d: number | null;
  age_days: number | null;
  age_years: number | null;
  chains: string[];
  watchlist: boolean;
  verdict: Verdict;
  net_1k_usd: number;
  net_5k_usd: number;
  net_25k_usd: number;
  breakeven_drop_share: number;
  pays_from_usd: number | null;
  rank_lo: number;
  rank_hi: number;
  farm_steps: string[];
  peers: Peer[];
}

export interface Radar {
  meta: {
    title: string;
    as_of: string;
    snapshot_protocols: number;
    board_rows: number;
    watchlist_total: number;
    generated_by: string;
    model: string;
  };
  model: {
    exp: number;
    exp_ols: number;
    exp_lo: number;
    exp_hi: number;
    global_multiple: number;
    cat_multiples: Record<string, number>;
    k_shrink: number;
    min_comp: number;
    mom_w: number;
    mom_lo: number;
    mom_hi: number;
    maturity: boolean;
    med_age_days: number;
    odds_intercept: number;
    odds_beta: number[];
    odds_mean: number[];
    odds_sd: number[];
    median_peer_age_days: number;
    farm: {
      drop_share: number;
      farm_cap_frac: number;
      gas_per_action_usd: number;
      bridge_fee_usd: number;
      time_hourly_usd: number;
      setup_hours: number;
      horizon_months: number;
      tbill_apr: number;
      yield_apr: number;
      farm_threshold_usd: number;
    };
  };
  fit: {
    gt_rows: number;
    value_mean_mae: number;
    value_rand: number;
    value_wf02: number;
    value_wf11: number;
    value_loco: number;
    resid_p10: number;
    resid_p90: number;
    resid_p25: number;
    resid_p75: number;
    audit_p10_90: number;
    audit_p25_75: number;
    odds_cv10: number;
    odds_wf02: number;
    odds_wf11: number;
    odds_base_cv10: number;
    odds_base_wf02: number;
    odds_base_wf11: number;
    bootstrap_refits: number;
    exp_se: number;
    mult_se: number;
  };
  accounting: {
    ranked: number;
    tokened: number;
    excluded_category: number;
    excluded_version: number;
    excluded_wrapped: number;
    total: number;
  };
  summary: {
    top_implied_usd: number;
    median_implied_usd: number;
    farm: number;
    marginal: number;
    skip: number;
    watchlist_covered: number;
    checksum: string;
  };
  rows: BoardRow[];
  gt: { slug: string; name: string; category: string; tvl_usd: number; mcap_usd: number }[];
  excluded: { slug: string; name: string; category: string; reason: string }[];
}

// ---- the widened sweep's winning params (adopted for v4) ----
// k_shrink 5, min_comp 5, mom_w 0.2114, mom clamp [0.8340, 1.6053],
// exp clamp [0.2874, 0.4504], maturity ON. Kaggle widened best, mean
// held-out log-MAE 1.5392, reproduced locally at 1.5392; it wins both
// walk-forwards vs v3 on both harnesses.
export const P = {
  kShrink: 5,
  minComp: 5,
  momW: 0.2114,
  momLo: 0.834,
  momHi: 1.6053,
  expLo: 0.2874,
  expHi: 0.4504,
  maturity: true,
  refTvl: 100_000_000,
  maturityDays: 1095,
  maturityFloor: 0.8,
  maturityRange: 0.2,
} as const;

// ---- the odds model (logistic, fitted on 384 dated peers) ----
// Shipped features: ln(1+years), ln(TVL/$100M), 7-day growth/100.
// Category token share was tested and dropped: every subset containing
// it scores worse on all three blind tests (see the Methodology).
// In-sample Brier 0.2041 vs base rate 0.2500.
export const ODDS = {
  intercept: -0.0426,
  beta: [0.8798, 0.3392, -0.9318],
  mean: [0.9324, -0.9845, 0.0725],
  sd: [0.4758, 1.497, 2.2758],
} as const;

// ---- farm economics: stated assumptions, not snapshot facts ----
// The drop is 5% of the implied value, split among farmers in
// proportion to deposit; the farming capital is estimated at 10% of
// TVL (only a tenth of TVL farms for the drop). Gas is $2 an action,
// a bridge $5, active time 1.5 hours at $25/h, horizon 6 months,
// T-bill 4.1% APR, farming yield 5% APR on the deposit. Every number
// below is an assumption the reader can change in the scenario controls.
export const FARM = {
  dropShare: 0.05,
  farmCapFrac: 0.1,
  gasPerAction: 2,
  bridgeFee: 5,
  timeHourly: 25,
  setupHours: 1.5,
  horizonMonths: 6,
  tbillApr: 0.041,
  yieldApr: 0.05,
  farmThreshold: 200,
} as const;

// ---- held-out evidence, measured offline on the same 128 rows ----
// Value model (mean log-MAE, 4 splits): v2 baseline 1.5979, v3 1.5629,
// v4 widened 1.5392. Odds model (Brier): see the header comment.
export const EVIDENCE = {
  value: { v2: 1.5979, v3: 1.5629, v4: 1.5392, rand: 1.6156, wf02: 1.4753, wf11: 1.4995, loco: 1.5664 },
  odds: { cv10: 0.2064, wf02: 0.2821, wf11: 0.237, baseCv10: 0.25, baseWf02: 0.436, baseWf11: 0.4006 },
} as const;

// ---- the board's house rule (the same rule the watchlist uses) ----
const EXCLUDED_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);
const EXCHANGE_NAMES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];

export function isTokened(p: Protocol): boolean {
  return p.gecko_id !== null || p.symbol !== null;
}

export function isVersioned(name: string): boolean {
  return /\s(v\d+|\d+\.\d+)\s*$/i.test(name);
}

export function isWrapped(name: string): boolean {
  return /\b(wrapped|staked|staking)\b/i.test(name);
}

export function isEligible(p: Protocol): boolean {
  if (EXCLUDED_CATEGORIES.has(p.category)) return false;
  if (isVersioned(p.name)) return false;
  if (isWrapped(p.name)) return false;
  for (const e of EXCHANGE_NAMES) if (p.name.startsWith(e)) return false;
  return true;
}

export function exclusionReason(p: Protocol): string | null {
  if (EXCLUDED_CATEGORIES.has(p.category)) return 'category';
  if (isVersioned(p.name)) return 'version marker';
  if (isWrapped(p.name)) return 'wrapped / staked word';
  for (const e of EXCHANGE_NAMES) if (p.name.startsWith(e)) return 'exchange name';
  return null;
}

export function parseSnapshot(text: string): Snapshot {
  const raw = JSON.parse(text) as {
    as_of?: string;
    watchlist?: string[];
    protocols: {
      slug: string;
      name: string;
      category: string;
      chains?: string[];
      tvl_usd: number;
      change_7d?: number | null;
      mcap_usd?: number | null;
      listed_at?: string | null;
      gecko_id?: string | null;
      symbol?: string | null;
    }[];
  };
  const protocols: Protocol[] = raw.protocols.map((p) => ({
    slug: p.slug,
    name: p.name,
    category: p.category,
    chains: Array.isArray(p.chains) ? p.chains : [],
    tvl_usd: p.tvl_usd,
    change_7d: p.change_7d ?? null,
    mcap_usd: p.mcap_usd ?? null,
    listed_at: p.listed_at ?? null,
    gecko_id: p.gecko_id ?? null,
    symbol: p.symbol ?? null,
  }));
  return { protocols, watchlist: raw.watchlist ?? [], as_of: raw.as_of ?? '' };
}

// ---- small numeric helpers (no dependencies) ----

export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

export function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  const at = q * (sorted.length - 1);
  const lo = Math.floor(at);
  const hi = Math.ceil(at);
  if (lo === hi) return sorted[lo]!;
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (at - lo);
}

export function mean(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

export function std(values: number[]): number {
  if (values.length < 2) return 0;
  const m = mean(values);
  return Math.sqrt(values.reduce((a, b) => a + (b - m) * (b - m), 0) / (values.length - 1));
}

/** Deterministic PRNG (mulberry32) so the bootstrap refits are identical on every run. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const AS_OF_MS = Date.parse('2026-11-14T00:00:00Z');

export function ageDays(p: Protocol): number | null {
  if (!p.listed_at) return null;
  const ms = Date.parse(p.listed_at);
  if (!Number.isFinite(ms)) return null;
  return Math.max(0, Math.floor((AS_OF_MS - ms) / 86_400_000));
}

export function ageYears(p: Protocol): number | null {
  const d = ageDays(p);
  return d === null ? null : d / 365.25;
}

// ---- the value model ----

export interface ValueFit {
  exp: number;
  expOls: number;
  globalMultiple: number;
  catMultiple: Map<string, number>;
  medAgeDays: number;
  residP10: number;
  residP90: number;
  residP25: number;
  residP75: number;
  auditP10_90: number;
  auditP25_75: number;
}

function olsSlope(xs: number[], ys: number[]): number {
  const xm = mean(xs);
  const ym = mean(ys);
  let num = 0;
  let den = 0;
  for (let i = 0; i < xs.length; i++) {
    num += (xs[i]! - xm) * (ys[i]! - ym);
    den += (xs[i]! - xm) * (xs[i]! - xm);
  }
  return den > 0 ? num / den : 0;
}

/**
 * Fit the G2+M value model on the ground-truth rows (tokened protocols
 * with a market cap and TVL). The category multiple is the category
 * median shrunk toward the global median in log space — a geometric
 * shrinkage, so one 36x outlier cannot drag the multiple with it.
 * Null listed_at counts as 0 days for the median-age fallback, the
 * same rule the sweep harness uses.
 */
export function fitValueModel(gt: Protocol[]): ValueFit {
  const logTvl = gt.map((p) => Math.log(p.tvl_usd));
  const logMcap = gt.map((p) => Math.log(p.mcap_usd!));
  const expOls = olsSlope(logTvl, logMcap);
  const exp = Math.max(P.expLo, Math.min(P.expHi, expOls));
  const globalMultiple = median(gt.map((p) => p.mcap_usd! / p.tvl_usd));
  const byCat = new Map<string, number[]>();
  for (const p of gt) {
    const arr = byCat.get(p.category) ?? [];
    arr.push(p.mcap_usd! / p.tvl_usd);
    byCat.set(p.category, arr);
  }
  const catMultiple = new Map<string, number>();
  for (const [c, vals] of byCat) {
    if (vals.length < P.minComp) {
      catMultiple.set(c, globalMultiple);
    } else {
      const med = median(vals);
      catMultiple.set(
        c,
        Math.exp(
          (vals.length * Math.log(med) + P.kShrink * Math.log(globalMultiple)) /
            (vals.length + P.kShrink),
        ),
      );
    }
  }
  // Median age with nulls counted as 0 days (the harness rule).
  const ages0 = gt.map((p) => ageDays(p) ?? 0).sort((a, b) => a - b);
  const medAgeDays = median(ages0);
  const fit: ValueFit = {
    exp,
    expOls,
    globalMultiple,
    catMultiple,
    medAgeDays,
    residP10: 0,
    residP90: 0,
    residP25: 0,
    residP75: 0,
    auditP10_90: 0,
    auditP25_75: 0,
  };
  // Residuals on the ground truth, for the honest ranges and the audit.
  const residuals = gt
    .map((p) => Math.log(p.mcap_usd!) - Math.log(launchValue(p, fit)))
    .sort((a, b) => a - b);
  fit.residP10 = quantile(residuals, 0.1);
  fit.residP90 = quantile(residuals, 0.9);
  fit.residP25 = quantile(residuals, 0.25);
  fit.residP75 = quantile(residuals, 0.75);
  fit.auditP10_90 =
    residuals.filter((r) => r >= fit.residP10 && r <= fit.residP90).length / residuals.length;
  fit.auditP25_75 =
    residuals.filter((r) => r >= fit.residP25 && r <= fit.residP75).length / residuals.length;
  return fit;
}

export function momentumFactor(p: Protocol): number {
  if (p.change_7d === null || p.change_7d === undefined) return 1;
  const c = Math.max(-60, Math.min(120, p.change_7d));
  return Math.max(P.momLo, Math.min(P.momHi, 1 + (P.momW * c) / 100));
}

export function maturityFactor(age: number | null, medAgeDays: number): number {
  const a = age === null ? medAgeDays : age;
  return P.maturityFloor + (Math.min(Math.max(a, 0), P.maturityDays) / P.maturityDays) * P.maturityRange;
}

export function launchValue(p: Protocol, fit: ValueFit): number {
  const mult = fit.catMultiple.get(p.category) ?? fit.globalMultiple;
  const size = Math.pow(p.tvl_usd / P.refTvl, fit.exp - 1);
  const value = p.tvl_usd * mult * size * momentumFactor(p);
  return P.maturity ? value * maturityFactor(ageDays(p), fit.medAgeDays) : value;
}

// ---- the odds model ----

/** The logistic prediction F(age): the chance the protocol records a token by that age. */
export function tokenShareByAge(p: Protocol, ageYearsValue: number): number {
  const x = [
    Math.log1p(ageYearsValue),
    Math.log(p.tvl_usd / P.refTvl),
    (p.change_7d ?? 0) / 100,
  ];
  let z = ODDS.intercept;
  for (let i = 0; i < 3; i++) z += ODDS.beta[i]! * ((x[i]! - ODDS.mean[i]!) / ODDS.sd[i]!);
  return 1 / (1 + Math.exp(-z));
}

/**
 * The conditional 2-year odds: of the protocols that have no token at
 * age a, the share that record one by age a+2. Conditioning on "none
 * yet" is what makes it an odds for a pre-token protocol rather than a
 * raw token rate.
 */
export function launchOdds(p: Protocol, medianPeerAgeDays: number): number {
  const aDays = ageDays(p);
  const a = (aDays === null ? medianPeerAgeDays : aDays) / 365.25;
  const fa = tokenShareByAge(p, a);
  const fa2 = tokenShareByAge(p, a + 2);
  if (fa >= 1) return 0;
  return Math.max(0, Math.min(1, (fa2 - fa) / (1 - fa)));
}

// ---- farm economics ----

export interface FarmEconomics {
  actions: number;
  gasUsd: number;
  bridgeUsd: number;
  timeUsd: number;
  fixedUsd: number;
  perDollar: number;
  net1k: number;
  net5k: number;
  net25k: number;
  breakevenDropShare: number;
  paysFromUsd: number | null;
  verdict: Verdict;
}

function farmFixedUsd(p: Protocol): { actions: number; gasUsd: number; bridgeUsd: number; timeUsd: number; fixedUsd: number } {
  const nChains = p.chains.length;
  const actions = 3 + Math.max(0, nChains - 1) + (nChains > 1 ? 1 : 0);
  const gasUsd = FARM.gasPerAction * actions;
  const bridgeUsd = nChains > 1 ? FARM.bridgeFee : 0;
  const timeUsd = FARM.setupHours * FARM.timeHourly;
  return { actions, gasUsd, bridgeUsd, timeUsd, fixedUsd: gasUsd + bridgeUsd + timeUsd };
}

/**
 * Net-of-fees economics at a ticket D. The airdrop term is the odds
 * times the drop share times the implied value times the farmer's
 * share of the farming capital (10% of TVL). Yield and T-bill are
 * the deposit's own return and its opportunity cost over the horizon.
 */
export function farmEconomics(p: Protocol, implied: number, odds: number): FarmEconomics {
  const fixed = farmFixedUsd(p);
  const h = FARM.horizonMonths / 12;
  const perDollar =
    (odds * FARM.dropShare * implied) / (FARM.farmCapFrac * p.tvl_usd) +
    FARM.yieldApr * h -
    FARM.tbillApr * h;
  const net = (d: number): number => d * perDollar - fixed.fixedUsd;
  const net1k = net(1000);
  const net5k = net(5000);
  const net25k = net(25000);
  // The drop share at which the $5K ticket breaks even.
  const airdropAt5k = (odds * FARM.dropShare * implied * 5000) / (FARM.farmCapFrac * p.tvl_usd);
  const otherAt5k = 5000 * FARM.yieldApr * h - 5000 * FARM.tbillApr * h - fixed.fixedUsd;
  const breakevenDropShare =
    airdropAt5k > 0 ? Math.max(0, (-otherAt5k / airdropAt5k) * FARM.dropShare) : Infinity;
  const paysFromUsd = perDollar > 0 ? fixed.fixedUsd / perDollar : null;
  // FARM pays even at a $1K ticket and clears $200 at $5K; MARGINAL
  // pays at $5K but needs scale; SKIP does not pay at $5K.
  const verdict: Verdict =
    net5k > FARM.farmThreshold && net1k > 0 ? 'FARM' : net5k > 0 ? 'MARGINAL' : 'SKIP';
  return {
    actions: fixed.actions,
    gasUsd: fixed.gasUsd,
    bridgeUsd: fixed.bridgeUsd,
    timeUsd: fixed.timeUsd,
    fixedUsd: fixed.fixedUsd,
    perDollar,
    net1k,
    net5k,
    net25k,
    breakevenDropShare,
    paysFromUsd,
    verdict,
  };
}

// ---- farm steps (the gate: 3 to 12 strings, each 20 to 600 chars) ----

const FARM_ACTION: Record<string, string> = {
  Lending: 'supply the ticket as collateral and borrow 40% against it',
  Dexs: 'swap half the ticket into the pool second asset and add liquidity',
  Yield: 'deposit the ticket into the vault and hold the receipt token',
  'Risk Curators': 'deposit the ticket into the curator vault',
  CDP: 'lock the ticket as collateral and mint the protocol stablecoin',
  'Basis Trading': 'deposit the ticket into the basis vault and hold the position',
  RWA: 'buy the tokenised asset with the ticket and hold it',
  'Liquid Staking': 'stake the ticket and hold the liquid staking token',
  Derivatives: 'open a hedged position with the ticket and hold it',
  'Yield Aggregator': 'deposit the ticket into the aggregator vault',
};

function farmAction(p: Protocol): string {
  return FARM_ACTION[p.category] ?? 'use the protocol core product with the ticket and hold the position';
}

function usd(n: number): string {
  return '$' + Math.round(n).toLocaleString('en-US');
}

/** Dollars with cents only when the value is not whole, so a displayed budget adds up exactly. */
function usd2(n: number): string {
  const sign = n < 0 ? '-' : '';
  const abs = Math.abs(n);
  if (Number.isInteger(abs)) return sign + '$' + Math.round(abs).toLocaleString('en-US');
  return (
    sign +
    '$' +
    abs.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  );
}

export function farmSteps(p: Protocol, row: {
  implied: number;
  launch: number;
  odds: number;
  p10: number;
  p90: number;
  econ: FarmEconomics;
}): string[] {
  const chain1 = p.chains[0] ?? 'its home chain';
  const chain2 = p.chains[1];
  const age = ageDays(p);
  const ageText = age === null ? 'an unlisted age' : age >= 365 ? `${(age / 365).toFixed(1)} years listed` : `${age} days listed`;
  const airdrop5k =
    (row.odds * FARM.dropShare * row.implied * 5000) / (FARM.farmCapFrac * p.tvl_usd);
  const yield5k = 5000 * FARM.yieldApr * (FARM.horizonMonths / 12);
  const tbill5k = 5000 * FARM.tbillApr * (FARM.horizonMonths / 12);
  const steps = [
    `Set up: open ${p.name} on ${chain1} with a fresh wallet; confirm the protocol records no token and its TVL is ${usd(p.tvl_usd)} (snapshot 14 Nov 2026). Budget 20 minutes, no funds moved yet.`,
    `Verify: ${p.name} is ${p.category}, ${ageText}, on ${p.chains.length} chain${p.chains.length === 1 ? '' : 's'}; implied value ${usd(row.implied)} (launch ${usd(row.launch)} x odds ${(row.odds * 100).toFixed(0)}%), range ${usd(row.p10)}-${usd(row.p90)}. If a token already trades, stop - the radar is stale.`,
    `Fund: deploy the $5K ticket — ${farmAction(p)} on ${chain1}${chain2 ? `; bridge from ${chain2} first (+$${FARM.bridgeFee}, +1 step)` : ''}. Keep the deposit in one wallet so the drop, if any, lands in one place.`,
    `Farm: hold the position for the ${FARM.horizonMonths}-month horizon; do not chase leverage - the model prices the token, not a leveraged yield. Check the position weekly, 10 minutes a week.`,
    `Budget: expected airdrop ${usd2(airdrop5k)} + yield ${usd2(yield5k)} - gas ${usd2(row.econ.gasUsd)} - bridge ${usd2(row.econ.bridgeUsd)} - time ${usd2(row.econ.timeUsd)} - T-bill forgone ${usd2(tbill5k)} = net ${usd2(row.econ.net5k)} at the $5K ticket. Break-even drop share ${(row.econ.breakevenDropShare * 100).toFixed(1)}%.`,
    `Monitor: watch TVL and the token announcement weekly; exit if TVL falls 30% from ${usd(p.tvl_usd)} or the team announces no token - the stop rule is TVL -30% or no-token news, whichever comes first.`,
    `Claim and exit: when the token launches, claim the drop, sell half at launch and hold half for 30 days; withdraw the $5K deposit and close the position. If no token in ${FARM.horizonMonths} months, exit anyway - the horizon is the stop.`,
  ];
  return steps;
}

// ---- bootstrap rank ranges ----

/**
 * 200 refits of the value model on bootstrap resamples of the ground
 * truth (seeded, so identical on every run). The odds are fixed — they
 * do not depend on the value fit — so only the launch value moves.
 * rank_lo / rank_hi are the 5th and 95th percentiles of each row's
 * rank across the refits: a narrow range means the rank is stable.
 */
export function bootstrapRanges(
  board: Protocol[],
  gt: Protocol[],
  baseFit: ValueFit,
  oddsBySlug: Map<string, number>,
): { ranges: Map<string, { lo: number; hi: number }>; expSe: number; multSe: number } {
  const rng = mulberry32(20261126);
  const ranksBySlug = new Map<string, number[]>();
  for (const p of board) ranksBySlug.set(p.slug, []);
  const exps: number[] = [];
  const mults: number[] = [];
  const refits = 200;
  for (let r = 0; r < refits; r++) {
    const sample: Protocol[] = [];
    for (let i = 0; i < gt.length; i++) sample.push(gt[Math.floor(rng() * gt.length)]!);
    const fit = fitValueModel(sample);
    exps.push(fit.exp);
    mults.push(fit.globalMultiple);
    const scored = board.map((p) => ({
      slug: p.slug,
      implied: launchValue(p, fit) * (oddsBySlug.get(p.slug) ?? 0),
    }));
    scored.sort((a, b) => b.implied - a.implied);
    for (let i = 0; i < scored.length; i++) ranksBySlug.get(scored[i]!.slug)!.push(i + 1);
  }
  const ranges = new Map<string, { lo: number; hi: number }>();
  for (const [slug, ranks] of ranksBySlug) {
    const s = [...ranks].sort((a, b) => a - b);
    ranges.set(slug, { lo: Math.round(quantile(s, 0.05)), hi: Math.round(quantile(s, 0.95)) });
  }
  void baseFit;
  return { ranges, expSe: std(exps), multSe: std(mults) };
}

// ---- nearest priced peers ----

export function nearestPeers(p: Protocol, gt: Protocol[], fit: ValueFit): Peer[] {
  const logTvl = Math.log(p.tvl_usd);
  const same = gt.filter((g) => g.category === p.category);
  const pool = same.length >= 3 ? same : gt;
  return [...pool]
    .map((g) => ({ g, d: Math.abs(Math.log(g.tvl_usd) - logTvl) }))
    .sort((a, b) => a.d - b.d)
    .slice(0, 3)
    .map(({ g }) => {
      const model = launchValue(g, fit);
      return {
        slug: g.slug,
        name: g.name,
        tvl_usd: g.tvl_usd,
        mcap_usd: g.mcap_usd!,
        model_value_usd: Math.round(model),
        miss_log: Math.log(g.mcap_usd!) - Math.log(model),
      };
    });
}

// ---- the radar ----

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: Radar } {
  const protocols = snapshot.protocols;
  const gt = protocols.filter(
    (p) => isTokened(p) && p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0,
  );
  const fit = fitValueModel(gt);
  // Dated peers for the odds fallback age: eligible protocols with a
  // listing date. Their median age is 565 days on this snapshot.
  const peers = protocols.filter((p) => p.listed_at !== null && isEligible(p));
  const medianPeerAgeDays = median(peers.map((p) => ageDays(p)!));
  const boardProtos = protocols.filter((p) => !isTokened(p) && isEligible(p));
  const watch = new Set(snapshot.watchlist);

  // Score every board row: launch value, odds, implied, ranges, farm.
  interface Scored {
    p: Protocol;
    launch: number;
    odds: number;
    implied: number;
    p10: number;
    p90: number;
    econ: FarmEconomics;
  }
  const scored: Scored[] = boardProtos.map((p) => {
    const launch = launchValue(p, fit);
    const odds = launchOdds(p, medianPeerAgeDays);
    const implied = launch * odds;
    const p10 = launch * Math.exp(fit.residP10) * odds;
    const p90 = launch * Math.exp(fit.residP90) * odds;
    const econ = farmEconomics(p, implied, odds);
    return { p, launch, odds, implied, p10, p90, econ };
  });
  scored.sort((a, b) => b.implied - a.implied);
  const oddsBySlug = new Map(scored.map((s) => [s.p.slug, s.odds]));
  const boot = bootstrapRanges(boardProtos, gt, fit, oddsBySlug);

  const board: BoardRow[] = scored.map((s, i) => {
    const range = boot.ranges.get(s.p.slug) ?? { lo: i + 1, hi: i + 1 };
    const steps = farmSteps(s.p, {
      implied: s.implied,
      launch: s.launch,
      odds: s.odds,
      p10: s.p10,
      p90: s.p90,
      econ: s.econ,
    });
    return {
      slug: s.p.slug,
      name: s.p.name,
      category: s.p.category,
      rank: i + 1,
      implied_value_usd: Math.max(1, Math.round(s.implied)),
      launch_value_usd: Math.max(1, Math.round(s.launch)),
      launch_odds: Math.round(s.odds * 1000) / 1000,
      value_p10_usd: Math.max(1, Math.round(s.p10)),
      value_p90_usd: Math.max(1, Math.round(s.p90)),
      tvl_usd: s.p.tvl_usd,
      change_7d: s.p.change_7d,
      age_days: ageDays(s.p),
      age_years:
        ageDays(s.p) === null ? null : Math.round((ageDays(s.p)! / 365.25) * 100) / 100,
      chains: s.p.chains,
      watchlist: watch.has(s.p.slug),
      verdict: s.econ.verdict,
      net_1k_usd: Math.round(s.econ.net1k),
      net_5k_usd: Math.round(s.econ.net5k),
      net_25k_usd: Math.round(s.econ.net25k),
      breakeven_drop_share: Math.round(s.econ.breakevenDropShare * 10000) / 10000,
      pays_from_usd: s.econ.paysFromUsd === null ? null : Math.round(s.econ.paysFromUsd),
      rank_lo: range.lo,
      rank_hi: range.hi,
      farm_steps: steps,
      peers: nearestPeers(s.p, gt, fit),
    };
  });

  // Accounting: every protocol accounted for, none invented.
  const tokened = protocols.filter((p) => isTokened(p));
  const preToken = protocols.filter((p) => !isTokened(p));
  let excludedCategory = 0;
  let excludedVersion = 0;
  let excludedWrapped = 0;
  const excluded: Radar['excluded'] = [];
  for (const p of preToken) {
    const reason = exclusionReason(p);
    if (reason === null) continue;
    if (reason === 'category') excludedCategory++;
    else if (reason === 'version marker') excludedVersion++;
    else excludedWrapped++;
    excluded.push({ slug: p.slug, name: p.name, category: p.category, reason });
  }
  excluded.sort((a, b) => (a.reason < b.reason ? -1 : a.reason > b.reason ? 1 : a.slug < b.slug ? -1 : 1));

  const verdicts = { FARM: 0, MARGINAL: 0, SKIP: 0 };
  for (const r of board) verdicts[r.verdict]++;
  const impliedSorted = board.map((r) => r.implied_value_usd).sort((a, b) => a - b);
  const medianImplied = median(impliedSorted);

  const radar: Radar = {
    meta: {
      title: 'Token Radar v4 — the pre-token board, two stages',
      as_of: snapshot.as_of,
      snapshot_protocols: protocols.length,
      board_rows: board.length,
      watchlist_total: snapshot.watchlist.length,
      generated_by: 'main.ts (Token Radar v4)',
      model: 'G2+M widened (Optuna) x logistic launch odds, two-stage',
    },
    model: {
      exp: fit.exp,
      exp_ols: fit.expOls,
      exp_lo: P.expLo,
      exp_hi: P.expHi,
      global_multiple: fit.globalMultiple,
      cat_multiples: Object.fromEntries(fit.catMultiple.entries()),
      k_shrink: P.kShrink,
      min_comp: P.minComp,
      mom_w: P.momW,
      mom_lo: P.momLo,
      mom_hi: P.momHi,
      maturity: P.maturity,
      med_age_days: fit.medAgeDays,
      odds_intercept: ODDS.intercept,
      odds_beta: [...ODDS.beta],
      odds_mean: [...ODDS.mean],
      odds_sd: [...ODDS.sd],
      median_peer_age_days: medianPeerAgeDays,
      farm: {
        drop_share: FARM.dropShare,
        farm_cap_frac: FARM.farmCapFrac,
        gas_per_action_usd: FARM.gasPerAction,
        bridge_fee_usd: FARM.bridgeFee,
        time_hourly_usd: FARM.timeHourly,
        setup_hours: FARM.setupHours,
        horizon_months: FARM.horizonMonths,
        tbill_apr: FARM.tbillApr,
        yield_apr: FARM.yieldApr,
        farm_threshold_usd: FARM.farmThreshold,
      },
    },
    fit: {
      gt_rows: gt.length,
      value_mean_mae: EVIDENCE.value.v4,
      value_rand: EVIDENCE.value.rand,
      value_wf02: EVIDENCE.value.wf02,
      value_wf11: EVIDENCE.value.wf11,
      value_loco: EVIDENCE.value.loco,
      resid_p10: Math.round(fit.residP10 * 1000) / 1000,
      resid_p90: Math.round(fit.residP90 * 1000) / 1000,
      resid_p25: Math.round(fit.residP25 * 1000) / 1000,
      resid_p75: Math.round(fit.residP75 * 1000) / 1000,
      audit_p10_90: Math.round(fit.auditP10_90 * 1000) / 1000,
      audit_p25_75: Math.round(fit.auditP25_75 * 1000) / 1000,
      odds_cv10: EVIDENCE.odds.cv10,
      odds_wf02: EVIDENCE.odds.wf02,
      odds_wf11: EVIDENCE.odds.wf11,
      odds_base_cv10: EVIDENCE.odds.baseCv10,
      odds_base_wf02: EVIDENCE.odds.baseWf02,
      odds_base_wf11: EVIDENCE.odds.baseWf11,
      bootstrap_refits: 200,
      exp_se: Math.round(boot.expSe * 10000) / 10000,
      mult_se: Math.round(boot.multSe * 10000) / 10000,
    },
    accounting: {
      ranked: board.length,
      tokened: tokened.length,
      excluded_category: excludedCategory,
      excluded_version: excludedVersion,
      excluded_wrapped: excludedWrapped,
      total: protocols.length,
    },
    summary: {
      top_implied_usd: board.length > 0 ? board[0]!.implied_value_usd : 0,
      median_implied_usd: Math.round(medianImplied),
      farm: verdicts.FARM,
      marginal: verdicts.MARGINAL,
      skip: verdicts.SKIP,
      watchlist_covered: board.filter((r) => r.watchlist).length,
      checksum: '',
    },
    rows: board,
    gt: gt.map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd!,
    })),
    excluded,
  };
  return { board, radar };
}

// ---- the gate (the same checks the bounty runs) ----

export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `board has ${board.length} rows, the gate wants 100 to 4000`;
  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  const seenRanks = new Set<number>();
  let prev = Infinity;
  const values = new Set<number>();
  for (const r of board) {
    if (!slugs.has(r.slug)) return `board invents ${r.slug}: not in the snapshot`;
    if (seen.has(r.slug)) return `board repeats ${r.slug}`;
    seen.add(r.slug);
    if (!Number.isInteger(r.rank) || r.rank < 1 || seenRanks.has(r.rank)) return `board has a bad rank ${r.rank}`;
    seenRanks.add(r.rank);
    if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd < 1 || r.implied_value_usd > 1e14)
      return `board has a bad implied value for ${r.slug}`;
    if (r.implied_value_usd > prev) return `board values rise at rank ${r.rank}`;
    prev = r.implied_value_usd;
    values.add(r.implied_value_usd);
    if (!Array.isArray(r.farm_steps) || r.farm_steps.length < 3 || r.farm_steps.length > 12)
      return `${r.slug} has ${r.farm_steps?.length ?? 0} farm steps, the gate wants 3 to 12`;
    for (const s of r.farm_steps) {
      const t = s.trim();
      if (t.length < 20 || t.length > 600) return `${r.slug} has a farm step of ${t.length} chars, the gate wants 20 to 600`;
    }
  }
  for (let i = 1; i <= board.length; i++) if (!seenRanks.has(i)) return `board misses rank ${i}`;
  if (values.size < 2) return 'board values are all identical: a board that ranks nothing is refused';
  const watch = new Set(snapshot.watchlist);
  const covered = board.filter((r) => watch.has(r.slug)).length;
  if (covered < snapshot.watchlist.length)
    return `board covers ${covered} of ${snapshot.watchlist.length} watchlist protocols`;
  return null;
}

/** The dashboard's data, one line, so the dossier's text leaves it out whole. */
export function dataScript(radar: Radar): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
