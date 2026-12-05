# Token Radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/eenaiittt/makefun-token-radar-20261205/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/eenaiittt/makefun-token-radar-20261205/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A radar for pre-token protocols: it reads a sealed DefiLlama snapshot
(758 protocols at or above $5M TVL, 40 on the watchlist) and ranks every
pre-token protocol the rule keeps by an implied value — the market's own
price for TVL, per category — with a farm plan for each row and a
dashboard to explore it. Built for make.fun's
[`token-radar-01`](https://make.fun/bounty/token-radar-01) bounty.

## How it works

`main.ts` is the entrypoint (Node 22, standard library only). It reads
`/input/snapshot.json`, scores the board with the model in `lib/model.ts`,
and writes `/output/board.json`, `/output/data.js`, a copy of
`dashboard/` and `screenshots/`, and `/output/dossier.json` (built with
the vendored `vendor/makefun-board.ts`).

### The model (radar-2)

```
implied = round( tvl_usd
  x base_multiple
  x (1 + 0.6 x tanh(clamp(change_7d, -80, 200) / 75))
  x (0.55 + 0.45 x ln(1 + min(age_days, 1095)) / ln(1096)) )
```

- **Base multiple.** Not a guess: the median market cap per dollar of TVL
  that live-token protocols in the same category already trade at,
  computed from the snapshot itself at run time (overall median 0.169;
  e.g. Dexs 0.342, Basis Trading 0.482, Lending 0.132, Yield 0.121, RWA
  0.275; Liquid Staking's raw median 0.034 is clamped up to the 0.05
  floor). Categories with fewer than 5 live-token protocols fall back to
  the overall median. Multiples are clamped to [0.05, 0.80].
- **Growth.** Seven-day TVL change, winsorised to [-80, +200] and passed
  through tanh, so one week's spike saturates instead of carrying the
  board.
- **Maturity.** Time since the protocol was first listed, log-scaled to a
  three-year ceiling; a protocol with no listing date scores 0.70, below
  the 25th percentile of known ages. Older protocols with no token have
  had longer to launch one, and the longer they have run, the more
  established their TVL.
- **Rankability.** A protocol is ranked when it records no token
  (`gecko_id` and `symbol` null), its category is not Bridge, Canonical
  Bridge, Liquid Staking, Liquid Restaking, Restaked BTC or CEX, its name
  is not versioned and carries no whole word wrapped/staked/staking, and
  it does not begin with an exchange name. The watchlist is a floor, never
  a ceiling: the board holds all 40 watchlist protocols plus every early
  protocol below the $5M floor the rule keeps (198 rows in total).

No protocol name is special-cased and no row is hand-picked; the ranking
is a pure function of the snapshot figures.

### Farm plans

Each row carries 9–10 steps the page also shows: a fresh wallet, then the
category's own core steps — lending gets a supply, a small borrow-and-repay
loop and a health-factor note; Dexs get a ranged liquidity position, a
weekly swap and a range reset; yield vaults get a strategy check, a weekly
claim-or-compound and a test withdrawal; basis trading gets a funding-rate
note and a hold through one funding cycle; RWA gets its onboarding and
redemption terms; curators get an allocation check and a second vault.
After the core steps come one qualifying action a week, a hold of 30–60
days by age, the protocol's own points or quests page, a claim warning
(claim only from the link the protocol itself publishes; never pay anyone
to claim), and a farm log. Capital scales with TVL ($50/$100/$150/$250),
gas is quoted per chain (Ethereum about $8, Solana under $0.10,
Base/Arbitrum/Optimism under $0.50), and multi-chain protocols get a
repeat-on-a-second-chain step. The plans are templates filled from each
protocol's own record — no protocol name is special-cased.

### The dashboard

`dashboard/` is a static page with no framework and no network: search,
category and chain filters, a watchlist-only toggle, pre-token and live
tabs, sortable columns, a detail drawer per protocol with the model's own
inputs, a score breakdown and the farm plan, and a model panel that states
the formula and calibration — with a worked example that applies the
formula to the current rank-1 protocol's own numbers, so a reader can
check the arithmetic — and a sandbox (base-multiple scale and
growth weight) that re-ranks the board live. The page recomputes each
row from the snapshot figures and shows the same number `board.json`
carries.

## Run it

```sh
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json
```

The run is deterministic: two runs write identical bytes.

## Files

- `main.ts` — entrypoint: read the snapshot, build the board, write the
  output, build the dossier.
- `lib/model.ts` — the radar-2 model, farm plans, the board self-check
  and the dashboard data.
- `vendor/makefun-board.ts` — the kit's dossier library, byte for byte.
- `dashboard/` — the static dashboard (`index.html`, `app.css`, `app.js`).
- `screenshots/` — three renders of the dashboard: the board, a protocol
  detail, and a filtered view.

---

<sub>Entered on [make.fun](https://make.fun/?ref=2xgw4n16&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
