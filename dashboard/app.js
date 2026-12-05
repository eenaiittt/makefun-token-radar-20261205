// Token Radar's dashboard, radar-2. It reads window.RADAR (written beside dashboard/ by main.ts)
// and renders the ranked board, a filterable table, a per-protocol detail drawer with the model's own
// inputs, a score breakdown and the protocol's farm plan, plus a model sandbox that recomputes the
// board live. No network: every byte it shows is in data.js.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  if (!app) return;
  var MODEL = DATA.model;
  var state = { q: '', category: 'all', chain: 'all', watchlistOnly: false, tab: 'pre-token', sort: 'implied', dir: -1, selected: null, multScale: 1, growthWeight: MODEL.growth_weight };

  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usd.format(n);
  }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }
  function fmtAge(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(days)) + 'd';
  }
  function clampGrowth(g) {
    return Math.min(MODEL.growth_cap, Math.max(MODEL.growth_floor, g === null || g === undefined ? 0 : g));
  }
  // The model in one function: the page recomputes a row from the snapshot figures and checks the
  // number board.json carries, so the page's code and the board's data are visibly the same arithmetic.
  // The sandbox scales the base multiple and the growth weight; at the defaults the recomputation is
  // exactly the board's number.
  function impliedOf(row, multScale, growthWeight) {
    var growth = clampGrowth(row.change_7d);
    var growthMult = 1 + growthWeight * Math.tanh(growth / MODEL.growth_scale);
    var maturity;
    if (row.age_days === null || row.age_days === undefined) maturity = MODEL.unknown_age_multiplier;
    else maturity = MODEL.maturity_floor + (Math.log(1 + Math.min(Math.max(row.age_days, 0), MODEL.maturity_days)) / Math.log(1 + MODEL.maturity_days)) * MODEL.maturity_range;
    return Math.max(1, Math.round(row.tvl_usd * row.base_multiple * multScale * growthMult * maturity));
  }
  function sandboxActive() {
    return state.multScale !== 1 || state.growthWeight !== MODEL.growth_weight;
  }
  function shownImplied(row) {
    return sandboxActive() ? impliedOf(row, state.multScale, state.growthWeight) : row.implied_value_usd;
  }

  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k === 'html') node.innerHTML = attrs[k];
        else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), attrs[k]);
        else if (attrs[k] !== null && attrs[k] !== undefined) node.setAttribute(k, attrs[k]);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var child = arguments[i];
      if (child === null || child === undefined) continue;
      if (Array.isArray(child)) child.forEach(function (c) { if (c) node.appendChild(c); });
      else if (typeof child === 'string') node.appendChild(document.createTextNode(child));
      else node.appendChild(child);
    }
    return node;
  }

  // The farm plan is the same derivation main.ts writes to board.json: category, chains, TVL and age
  // decide the action, the capital, the hold and every cost and time. No name is special-cased.
  function chainOf(p) { return p.chains && p.chains.length > 0 ? p.chains[0] : 'its main chain'; }
  function capitalFor(p) {
    if (p.tvl_usd >= 5e9) return 250;
    if (p.tvl_usd >= 1e9) return 150;
    if (p.tvl_usd >= 1e8) return 100;
    return 50;
  }
  function holdDaysFor(age) {
    if (age === null || age === undefined) return 30;
    if (age < 180) return 60;
    if (age < 365) return 45;
    return 30;
  }
  function gasFor(chain) {
    var c = (chain || '').toLowerCase();
    if (c === 'ethereum') return 'about $8 of gas';
    if (c === 'solana') return 'under $0.10 of gas';
    if (c === 'base' || c === 'arbitrum' || c === 'optimism' || c === 'zksync era' || c === 'blast') return 'under $0.50 of gas';
    if (c === 'bsc' || c === 'binance') return 'under $0.30 of gas';
    if (c === 'polygon' || c === 'avalanche' || c === 'fantom') return 'under $0.50 of gas';
    return 'about $2 of gas';
  }
  // The farm plan per category, the same table lib/model.ts carries: concrete steps for what to do
  // with this kind of protocol, each with what it costs and how long it takes. The page regenerates
  // the plan from the row's own record, so the drawer shows exactly the plan board.json carries.
  // Matched in order: an index fund is an index before it is a dex, a cross-chain bridge is a
  // bridge before it is a chain.
  var CATEGORY_PLANS = [
    {
      match: ['curator', 'allocator', 'onchain capital'],
      weekly: 'a deposit, a rebalance or a vote',
      core: [
        { text: "Deposit {capital} into a {name} vault on {chain} and read the curator's allocation page first: a vault is only as good as the curator's picks, so know what you are holding.", cost: '{capital} of capital and {gas}', time: '15 minutes to set up' },
        { text: "Check the vault's allocation once a week and note any rebalancing; a curator that moves capital between markets is the one the snapshots notice.", cost: 'no fee to check', time: '10 minutes a week' },
        { text: 'Deposit a second, smaller amount into a different vault of the same curator after two weeks, so the record shows more than one position.', cost: '{half} of capital and {gas}', time: '15 minutes' }
      ]
    },
    {
      match: ['lend', 'cdp', 'collateral'],
      weekly: 'a deposit, a borrow, a repayment or a vote',
      core: [
        { text: 'Supply {capital} of USDC to {name} on {chain} as collateral and note the liquidation price the app shows; stay well above it.', cost: '{capital} of capital and {gas}', time: '15 minutes to set up' },
        { text: 'Borrow a small amount — no more than a third of what you supplied — against the position, then repay half of it a week later, so the record shows both sides of the market.', cost: 'the borrowed amount plus {gas} per transaction', time: '10 minutes a week' },
        { text: "Supply a second asset the app accepts, such as wrapped ETH, and keep the account's health factor above 2 at all times.", cost: '{half} of capital and {gas}', time: '15 minutes' }
      ]
    },
    {
      match: ['index'],
      weekly: 'a purchase or a rebalance',
      core: [
        { text: "Buy {capital} of {name}'s index token on {chain} and hold it in the farm wallet.", cost: '{capital} of capital and {gas}', time: '15 minutes to set up' },
        { text: "Check the index's composition once a week and note any rebalancing; an index farm follows its constituents.", cost: 'no fee to check', time: '10 minutes a week' },
        { text: 'Add a second, smaller purchase after a month to show continued accumulation rather than a single buy.', cost: '{half} of capital and {gas}', time: '10 minutes' }
      ]
    },
    {
      match: ['dexs', 'liquidity manager'],
      weekly: 'a swap, a deposit or a withdrawal',
      core: [
        { text: "Provide {capital} of liquidity to {name}'s deepest pool on {chain} in a narrow range around the current price, so the position earns fees from the first day.", cost: '{capital} of capital and {gas}', time: '15 minutes to set up' },
        { text: 'Swap a small amount through {name} once a week — even $5 counts — so the record shows trading activity as well as liquidity.', cost: 'about $5 per swap and {gas}', time: '5 minutes a week' },
        { text: 'When the price moves out of the range, withdraw and re-deposit around the new price instead of leaving a dead range to sit.', cost: '{gas} per transaction', time: '10 minutes' }
      ]
    },
    {
      match: ['yield', 'leveraged', 'farm'],
      weekly: 'a deposit, a claim, a compound or a withdrawal',
      core: [
        { text: "Deposit {capital} of USDC into {name}'s highest-TVL vault on {chain} and read the strategy page so you know what the vault actually does with it.", cost: '{capital} of capital and {gas}', time: '15 minutes to set up' },
        { text: "Claim or compound the vault's yield once a week instead of letting it sit unclaimed; a claimed reward is a second on-chain action.", cost: '{gas} per claim', time: '10 minutes a week' },
        { text: 'Withdraw a small test amount — about $10 — after the first week to confirm the exit works, then redeposit it.', cost: 'about $10 plus {gas}', time: '10 minutes' }
      ]
    },
    {
      match: ['rwa'],
      weekly: 'a mint, a transfer or a claim',
      core: [
        { text: "Complete {name}'s onboarding on {chain} first — most real-world-asset protocols ask for an identity check before they let you mint, so do it early and keep the approval.", cost: 'no fee to onboard', time: '30 minutes' },
        { text: "Mint {capital} of the protocol's yield-bearing asset and hold it; the yield accrues to the token itself, so there is nothing to claim each week.", cost: '{capital} of capital and {gas}', time: '15 minutes to set up' },
        { text: 'Read the redemption terms before you mint: note the minimum hold, the redemption window and any fee, and keep a note of them in the farm log.', cost: 'no fee to check', time: '10 minutes' }
      ]
    },
    {
      match: ['basis'],
      weekly: 'a deposit or a withdrawal',
      core: [
        { text: "Deposit {capital} of USDC into {name}'s basis position on {chain} and note the funding rate the app shows at entry.", cost: '{capital} of capital and {gas}', time: '15 minutes to set up' },
        { text: 'Hold the position through at least one full funding cycle and check the rate each week; a basis trade earns while funding stays positive.', cost: 'no fee to check', time: '10 minutes a week' },
        { text: 'Withdraw a small test amount after the first month to confirm the exit path, then redeposit it if the rate still pays.', cost: 'about $10 plus {gas}', time: '10 minutes' }
      ]
    },
    {
      match: ['derivative'],
      weekly: 'a trade or a close',
      core: [
        { text: 'Deposit {capital} of USDC as margin on {name} on {chain} and open one small hedge — a tenth of the margin at most — so the position is live without risking the farm.', cost: '{capital} of capital and {gas}', time: '15 minutes to set up' },
        { text: 'Close and reopen the hedge once a week instead of leaving one trade open for a month; each close is a qualifying action.', cost: '{gas} per trade', time: '10 minutes a week' },
        { text: 'Check the funding rate before each trade and skip the week when it is sharply negative; paying funding to hold a hedge eats the farm.', cost: 'no fee to check', time: '5 minutes a week' }
      ]
    },
    {
      match: ['staking', 'restak'],
      weekly: 'a stake, an unstake or a claim',
      core: [
        { text: "Stake {capital} of the chain's staking asset through {name} on {chain} and keep the receipt token the protocol issues.", cost: '{capital} of capital and {gas}', time: '15 minutes to set up' },
        { text: 'Claim the staking rewards once a week and restake them, so the record shows repeated staking activity rather than one deposit.', cost: '{gas} per claim', time: '10 minutes a week' },
        { text: 'Check which validators or operators the protocol delegates to and note any change; a staking position follows its operators.', cost: 'no fee to check', time: '10 minutes a week' }
      ]
    },
    {
      match: ['stable'],
      weekly: 'a mint, a redeem or a swap',
      core: [
        { text: 'Mint {capital} of the stable asset through {name} on {chain} and hold it in the farm wallet.', cost: '{capital} of capital and {gas}', time: '15 minutes to set up' },
        { text: 'Swap a small amount of the stable asset for USDC and back once a week so the record shows the token moving, not just sitting.', cost: 'about $5 per swap and {gas}', time: '5 minutes a week' },
        { text: 'Redeem a $10 test amount after the first month to confirm the peg and the redemption path work.', cost: 'about $10 plus {gas}', time: '10 minutes' }
      ]
    },
    {
      match: ['prediction'],
      weekly: 'a market position',
      core: [
        { text: 'Fund the farm wallet with {capital} on {chain} and place one small position on a {name} market that resolves within the month.', cost: '{capital} of capital and {gas}', time: '15 minutes to set up' },
        { text: 'Place a second position on the opposite side of a different market so the record shows more than one outcome.', cost: '{half} of capital and {gas}', time: '10 minutes' },
        { text: "Claim any winnings from the market's own page once it resolves and redeposit them into the next market.", cost: '{gas} per claim', time: '10 minutes' }
      ]
    },
    {
      match: ['bridge'],
      weekly: 'a bridge in either direction',
      core: [
        { text: 'Bridge {capital} of USDC to {chain} through {name} and use the bridged funds in its app the same day.', cost: '{capital} of capital and {gas}', time: '15 minutes to set up' },
        { text: 'Bridge back a small amount the following week so the record shows traffic in both directions.', cost: 'about $10 plus {gas}', time: '10 minutes' },
        { text: 'Try a second route — a different destination chain {name} serves — once, to widen the activity.', cost: '{half} of capital and {gas}', time: '15 minutes' }
      ]
    },
    {
      match: ['btc'],
      weekly: 'a deposit, a mint or a swap',
      core: [
        { text: 'Deposit {capital} of BTC or a wrapped equivalent into {name} on {chain} and mint its BTC-backed asset.', cost: '{capital} of capital and {gas}', time: '15 minutes to set up' },
        { text: 'Check the peg once a week and note any drift; a BTC-backed asset that holds its peg is the one worth holding.', cost: 'no fee to check', time: '5 minutes a week' },
        { text: "Use the minted asset in one of {name}'s own pools or vaults rather than leaving it idle in the wallet.", cost: '{gas} per transaction', time: '10 minutes' }
      ]
    },
    {
      match: ['cedefi'],
      weekly: 'a deposit or a withdrawal',
      core: [
        { text: 'Deposit {capital} into {name} on {chain} and read the custody note first: a CeDeFi position is only as safe as the custodian behind it.', cost: '{capital} of capital and {gas}', time: '15 minutes to set up' },
        { text: 'Check the yield source the app states — lending, staking or basis — and confirm it matches what the protocol pays.', cost: 'no fee to check', time: '10 minutes' },
        { text: 'Withdraw a small test amount after the first week to confirm the exit works before the position grows.', cost: 'about $10 plus {gas}', time: '10 minutes' }
      ]
    },
    {
      match: ['chain'],
      weekly: 'a swap, a deposit or a vote',
      core: [
        { text: "Bridge {capital} of USDC onto {chain} through the chain's own bridge and use it in {name}'s app the same day.", cost: '{capital} of capital and {gas}', time: '15 minutes to set up' },
        { text: 'Make one on-chain action a week on {chain} — a swap, a deposit or a vote in an app built on it.', cost: '{gas} per action', time: '10 minutes a week' },
        { text: "Hold a small balance of the chain's gas token in the farm wallet so a week is never missed for want of gas.", cost: 'about $5 of the gas token', time: '5 minutes' }
      ]
    },
    {
      match: ['insurance'],
      weekly: 'a cover purchase or a claim check',
      core: [
        { text: 'Buy {capital} of cover from {name} on {chain} for a protocol you already use, and keep the policy receipt.', cost: '{capital} of capital and {gas}', time: '15 minutes to set up' },
        { text: "Read the policy's exclusions before you buy: know exactly which events it pays for and which it does not.", cost: 'no fee to check', time: '10 minutes' },
        { text: 'Read the claim process once — file nothing, just read it — so a real claim would not be your first time through the form.', cost: 'no fee to check', time: '10 minutes' }
      ]
    },
    {
      match: ['payment', 'card'],
      weekly: 'a payment',
      core: [
        { text: 'Fund the farm wallet with {capital} on {chain} and make one real payment through {name}.', cost: '{capital} of capital and {gas}', time: '15 minutes to set up' },
        { text: 'Repeat the payment once a week with a small amount, so the record shows regular use rather than a single transaction.', cost: 'about $5 per payment and {gas}', time: '5 minutes a week' },
        { text: 'Keep the receipt for every payment in the farm log; a payments farm is proved by its history.', cost: 'nothing but the log', time: '5 minutes' }
      ]
    },
    {
      match: ['governance'],
      weekly: 'a vote or a claim',
      core: [
        { text: "Deposit {capital} into {name}'s governance vault on {chain} and delegate the voting power it gives you.", cost: '{capital} of capital and {gas}', time: '15 minutes to set up' },
        { text: 'Vote on every proposal {name} puts up while you farm, even the routine ones; an empty ballot is not participation.', cost: '{gas} per vote', time: '10 minutes a week' },
        { text: 'Claim the governance incentives once a week and redeposit them into the vault.', cost: '{gas} per claim', time: '10 minutes a week' }
      ]
    },
    {
      match: ['otc'],
      weekly: 'a listing or a trade',
      core: [
        { text: 'List a small amount — about {capital} — for sale through {name} on {chain} and note the spread the marketplace quotes.', cost: '{capital} of capital and {gas}', time: '15 minutes to set up' },
        { text: 'Complete one OTC trade, even a small one, so the record shows a settled deal rather than a listing alone.', cost: '{gas} per trade', time: '10 minutes' },
        { text: 'Check the escrow terms before you trade: know who holds the funds while the deal settles.', cost: 'no fee to check', time: '10 minutes' }
      ]
    }
  ];
  var FALLBACK_PLAN = {
    weekly: 'a deposit, a swap or a vote',
    core: [
      { text: 'Deposit {capital} of USDC into {name} on {chain} and keep the position open.', cost: '{capital} of capital and {gas}', time: '15 minutes to set up' },
      { text: "Use the position once a week inside {name}'s app — a deposit, a swap or a vote — so the record shows a live position.", cost: '{gas} per action', time: '10 minutes a week' }
    ]
  };
  function fill(tpl, p, capital, chain, gas, hold) {
    var vars = { name: p.name, capital: '$' + capital, half: '$' + Math.round(capital / 2), chain: chain, gas: gas, hold: String(hold) };
    function sub(s) { return s.replace(/\{(name|capital|half|chain|gas|hold)\}/g, function (m, k) { return vars[k] === undefined ? '' : vars[k]; }); }
    return { text: sub(tpl.text), cost: sub(tpl.cost), time: sub(tpl.time) };
  }
  function planFor(category) {
    var c = (category || '').toLowerCase();
    for (var i = 0; i < CATEGORY_PLANS.length; i++) {
      var entry = CATEGORY_PLANS[i];
      for (var j = 0; j < entry.match.length; j++) {
        if (c.indexOf(entry.match[j]) >= 0) return { core: entry.core, weekly: entry.weekly };
      }
    }
    return FALLBACK_PLAN;
  }
  function stepText(step) {
    var s = step.text + ' Cost: ' + step.cost + '. Time: ' + step.time + '.';
    if (s.length > 600) s = s.slice(0, 596) + '...';
    if (s.length < 20) s = s + " Hold the position and check the protocol's own page.";
    return s;
  }
  function farmSteps(p) {
    var chain = chainOf(p);
    var capital = capitalFor(p);
    var hold = holdDaysFor(p.age_days);
    var gas = gasFor(chain);
    var plan = planFor(p.category);
    var steps = [
      { text: 'Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.', cost: 'under $3 of gas for the first transaction on ' + chain, time: '5 minutes' }
    ];
    plan.core.forEach(function (tpl) { steps.push(fill(tpl, p, capital, chain, gas, hold)); });
    steps.push(
      { text: 'Make one qualifying action each week, such as ' + plan.weekly + '.', cost: gas + ' a week', time: '10 minutes a week' },
      { text: 'Hold the position for at least ' + hold + ' days so the activity is counted in more than one snapshot.', cost: 'the $' + capital + ' stays in the position', time: hold + ' days' }
    );
    if (p.chains && p.chains.length > 1) {
      var second = p.chains[1];
      steps.push({ text: 'Repeat the core action on ' + second + ' too, since most snapshots count activity per chain.', cost: '$' + Math.round(capital / 2) + ' of capital and ' + gasFor(second), time: '15 minutes' });
    }
    steps.push(
      { text: "Check the protocol's own points, quests or rewards page once a week and finish any task it lists.", cost: 'no fee to check', time: '10 minutes a week' },
      { text: "Before you withdraw, open the protocol's own page and claim only from the link it publishes; never pay anyone to claim for you.", cost: 'no fee to check, and never pay to claim', time: '10 minutes' },
      { text: 'Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it.', cost: 'nothing but the log', time: '5 minutes' }
    );
    return steps.map(stepText);
  }

  function readHash() {
    var hash = window.location.hash.replace(/^#/, '');
    if (!hash) return;
    var params = new URLSearchParams(hash);
    if (params.get('q')) state.q = params.get('q');
    if (params.get('p')) state.selected = params.get('p');
    if (params.get('category')) state.category = params.get('category');
    if (params.get('chain')) state.chain = params.get('chain');
    if (params.get('watch') === '1') state.watchlistOnly = true;
  }
  function writeHash() {
    var params = new URLSearchParams();
    if (state.q) params.set('q', state.q);
    if (state.category !== 'all') params.set('category', state.category);
    if (state.chain !== 'all') params.set('chain', state.chain);
    if (state.watchlistOnly) params.set('watch', '1');
    if (state.selected) params.set('p', state.selected);
    var next = params.toString();
    if (next) window.history.replaceState(null, '', '#' + next);
    else window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }

  function rows() {
    var q = state.q.trim().toLowerCase();
    return DATA.rows.filter(function (r) {
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.chain !== 'all' && !(r.chains || []).some(function (c) { return c === state.chain; })) return false;
      if (state.watchlistOnly && !r.watchlist) return false;
      if (!q) return true;
      var hay = [r.name, r.slug, r.category, (r.chains || []).join(' ')].join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });
  }
  function sortedRows(list) {
    var key = state.sort;
    return list.slice().sort(function (a, b) {
      var av, bv;
      if (key === 'name') { av = a.name.toLowerCase(); bv = b.name.toLowerCase(); }
      else if (key === 'tvl') { av = a.tvl_usd; bv = b.tvl_usd; }
      else if (key === 'growth') { av = a.change_7d === null ? -Infinity : a.change_7d; bv = b.change_7d === null ? -Infinity : b.change_7d; }
      else if (key === 'age') { av = a.age_days === null ? Infinity : a.age_days; bv = b.age_days === null ? Infinity : b.age_days; }
      else { av = shownImplied(a); bv = shownImplied(b); }
      if (av < bv) return -state.dir;
      if (av > bv) return state.dir;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });
  }

  function header() {
    return el('header', { class: 'top' },
      el('div', { class: 'brand' }, el('span', { class: 'mark' }), el('span', { class: 'brand-name', text: 'Token Radar' })),
      el('div', { class: 'top-meta' },
        el('span', { text: 'Snapshot ' + DATA.as_of }),
        el('span', { text: 'DefiLlama protocol index' }),
        el('span', { text: DATA.model_version + ' model' })
      )
    );
  }

  function lede() {
    return el('section', { class: 'lede' },
      el('div', null,
        el('h1', { text: DATA.watchlist_size + ' watchlist protocols, ranked by implied value' }),
        el('p', { text: 'The watchlist is the floor: every protocol with at least $' + Math.round(DATA.floor_usd / 1e6) + 'M of TVL and no token on record. The early radar adds ' + DATA.early_size + ' pre-token protocols below that floor — every one the rule keeps, however small. Implied value is a model, not a promise.' })
      ),
      el('div', { class: 'facts' },
        el('div', { class: 'fact' }, el('span', { text: 'Watchlist covered' }), el('b', { text: DATA.watchlist_size + ' / ' + DATA.watchlist_size })),
        el('div', { class: 'fact' }, el('span', { text: 'Pre-token rows scored' }), el('b', { text: String(DATA.board_size) })),
        el('div', { class: 'fact' }, el('span', { text: 'Early rows below the floor' }), el('b', { text: String(DATA.early_size) })),
        el('div', { class: 'fact' }, el('span', { text: 'Live-token protocols set aside' }), el('b', { text: String(DATA.live_size) }))
      )
    );
  }

  function controls() {
    var categories = Array.from(new Set(DATA.rows.map(function (r) { return r.category || 'Other'; }))).sort();
    var chains = Array.from(new Set(DATA.rows.reduce(function (acc, r) { return acc.concat(r.chains || []); }, []))).sort();
    var search = el('input', { type: 'search', id: 'q', placeholder: 'Search name, category or chain', value: state.q, 'aria-label': 'Search the board' });
    search.addEventListener('input', function () { state.q = search.value; writeHash(); render(); });
    var select = el('select', { id: 'category', 'aria-label': 'Filter by category' },
      el('option', { value: 'all', text: 'All categories' }),
      categories.map(function (c) { return el('option', { value: c, text: c, selected: c === state.category ? 'selected' : null }); })
    );
    select.addEventListener('change', function () { state.category = select.value; writeHash(); render(); });
    var chainSelect = el('select', { id: 'chain', 'aria-label': 'Filter by chain' },
      el('option', { value: 'all', text: 'All chains' }),
      chains.map(function (c) { return el('option', { value: c, text: c, selected: c === state.chain ? 'selected' : null }); })
    );
    chainSelect.addEventListener('change', function () { state.chain = chainSelect.value; writeHash(); render(); });
    var watchBox = el('input', { type: 'checkbox', id: 'watch', checked: state.watchlistOnly ? 'checked' : null, 'aria-label': 'Watchlist only' });
    watchBox.addEventListener('change', function () { state.watchlistOnly = watchBox.checked; writeHash(); render(); });
    var pre = el('button', { type: 'button', 'aria-pressed': state.tab === 'pre-token' ? 'true' : 'false', text: 'Pre-token', onclick: function () { state.tab = 'pre-token'; render(); } });
    var live = el('button', { type: 'button', 'aria-pressed': state.tab === 'live' ? 'true' : 'false', text: 'Live token', onclick: function () { state.tab = 'live'; render(); } });
    return el('div', { class: 'controls' },
      el('div', { class: 'field' }, el('label', { for: 'q', text: 'Search' }), search),
      el('div', { class: 'field' }, el('label', { for: 'category', text: 'Category' }), select),
      el('div', { class: 'field' }, el('label', { for: 'chain', text: 'Chain' }), chainSelect),
      el('label', { class: 'check', for: 'watch' }, watchBox, 'Watchlist only'),
      el('div', { class: 'field' }, el('span', { class: 'sub', text: 'Token status' }), el('div', { class: 'tabs' }, pre, live)),
      el('span', { class: 'count', text: state.tab === 'pre-token' ? rows().length + ' rows shown' : DATA.live.length + ' live-token protocols' })
    );
  }

  function sortHeader(key, label) {
    return el('th', { scope: 'col' },
      el('button', { type: 'button', onclick: function () { if (state.sort === key) state.dir = -state.dir; else { state.sort = key; state.dir = -1; } render(); } },
        label,
        state.sort === key ? el('span', { 'aria-hidden': 'true', text: state.dir < 0 ? ' v' : ' ^' }) : null
      )
    );
  }

  function boardTable() {
    var list = sortedRows(rows());
    if (list.length === 0) {
      return el('div', { class: 'panel' }, el('div', { class: 'empty' },
        el('h2', { text: 'No protocol matches that filter' }),
        el('p', { text: 'Clear the search or pick another category to see the board again.' }),
        el('button', { class: 'button primary', type: 'button', text: 'Clear filters', onclick: function () { state.q = ''; state.category = 'all'; state.chain = 'all'; state.watchlistOnly = false; writeHash(); render(); } })
      ));
    }
    var max = list.reduce(function (m, r) { return Math.max(m, shownImplied(r)); }, 1);
    var tbody = el('tbody');
    list.forEach(function (r) {
      var growth = r.change_7d === null ? 'n/a' : fmtPct(r.change_7d);
      var growthClass = r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg';
      var implied = shownImplied(r);
      var tr = el('tr', {
        'data-selected': state.selected === r.slug ? 'true' : 'false',
        class: r.rank <= 3 ? 'top3' : null,
        tabindex: '0',
        onclick: function () { openDetail(r.slug); },
        onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(r.slug); } }
      },
        el('td', { class: 'num', text: String(r.rank) }),
        el('td', null, el('div', { class: 'name' },
          el('b', null, el('span', { text: r.name }), r.watchlist ? el('span', { class: 'watch', text: 'WATCHLIST' }) : null),
          el('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') })
        )),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + growthClass, text: growth }),
        el('td', { class: 'num', text: fmtAge(r.age_days) }),
        el('td', null, el('div', { class: 'implied' },
          el('div', { class: 'bar', 'aria-hidden': 'true' }, el('i', { style: 'width:' + Math.max(3, Math.round((implied / max) * 100)) + '%' })),
          el('span', { class: 'num', text: fmtUsd(implied) })
        )),
        el('td', null, el('span', { class: 'status', text: 'no token' }))
      );
      tbody.appendChild(tr);
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { class: 'sub', text: 'Pre-token protocols, strongest implied value first. Select a row for its model and farm plan.' + (sandboxActive() ? ' Sandbox on: values recomputed live; board.json keeps the model as submitted.' : '') }),
          el('thead', null, el('tr', null,
            sortHeader('implied', 'Rank'),
            sortHeader('name', 'Protocol'),
            sortHeader('tvl', 'TVL'),
            sortHeader('growth', '7d'),
            sortHeader('age', 'Age'),
            sortHeader('implied', 'Implied value'),
            el('th', { scope: 'col', text: 'Token' })
          )),
          tbody
        )
      )
    );
  }

  function liveTable() {
    var tbody = el('tbody');
    DATA.live.forEach(function (r) {
      tbody.appendChild(el('tr', null,
        el('td', { class: 'num', text: 'live' }),
        el('td', null, el('div', { class: 'name' }, el('b', { text: r.name }), el('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') }))),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + (r.change_7d !== null && r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }),
        el('td', { class: 'num', text: fmtUsd(r.mcap_usd) }),
        el('td', null, el('span', { class: 'status live', text: 'already trades' }))
      ));
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { class: 'sub', text: 'Token live: these protocols already trade, so their market cap is a fact, not a model. They are set aside from the pre-token ranking — and their mcap/TVL is what calibrates it.' }),
          el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Status' }), el('th', { scope: 'col', text: 'Protocol' }), el('th', { scope: 'col', text: 'TVL' }), el('th', { scope: 'col', text: '7d' }), el('th', { scope: 'col', text: 'Market cap' }), el('th', { scope: 'col', text: 'Token' }))),
          tbody
        )
      )
    );
  }

  // A worked example: the formula applied to the current rank-1 row with its own numbers, so a
  // reader can check the arithmetic. It follows the sandbox sliders when they move; at the defaults
  // it is the number board.json carries for rank 1.
  function workedExample() {
    var row = DATA.rows[0];
    if (!row) return null;
    var calib = DATA.calibration.by_category[row.category] || null;
    var useCategory = calib && calib.n >= MODEL.min_live_for_category;
    var source = useCategory
      ? 'median mcap/TVL of ' + calib.n + ' live ' + row.category + ' protocols'
      : 'median mcap/TVL of all live protocols';
    var base = row.tvl_usd * row.base_multiple * state.multScale;
    var growth = clampGrowth(row.change_7d);
    var growthMult = 1 + state.growthWeight * Math.tanh(growth / MODEL.growth_scale);
    var maturity = row.age_days === null || row.age_days === undefined
      ? MODEL.unknown_age_multiplier
      : MODEL.maturity_floor + (Math.log(1 + Math.min(Math.max(row.age_days, 0), MODEL.maturity_days)) / Math.log(1 + MODEL.maturity_days)) * MODEL.maturity_range;
    var implied = Math.max(1, Math.round(base * growthMult * maturity));
    var matches = !sandboxActive() && implied === row.implied_value_usd;
    return el('div', { class: 'worked' },
      el('h3', { text: 'Worked example: rank 1, ' + row.name }),
      el('p', { class: 'sub', text: "The same formula, with rank 1's own numbers — check the arithmetic:" }),
      el('div', { class: 'equation' },
        el('div', null, el('span', { text: 'TVL' }), el('b', { class: 'num', text: fmtUsd(row.tvl_usd) })),
        el('div', null, el('span', { text: 'Base multiple (' + source + ')' }), el('b', { class: 'num', text: row.base_multiple.toFixed(4) })),
        el('div', null, el('span', { text: 'Base value (TVL x multiple)' }), el('b', { class: 'num', text: fmtUsd(base) })),
        el('div', null, el('span', { text: 'Seven-day growth ' + fmtPct(row.change_7d) + ' → growth multiplier' }), el('b', { class: 'num', text: growthMult.toFixed(4) })),
        el('div', null, el('span', { text: 'Age ' + fmtAge(row.age_days) + ' with no token → maturity multiplier' }), el('b', { class: 'num', text: maturity.toFixed(4) })),
        el('div', null, el('span', { text: 'Implied value' }), el('b', { class: 'num', text: fmtUsd(implied) }))
      ),
      el('p', { class: 'sub', text: fmtUsd(row.tvl_usd) + ' x ' + row.base_multiple.toFixed(4) + ' x ' + growthMult.toFixed(4) + ' x ' + maturity.toFixed(4) + ' = ' + fmtUsd(implied) + (sandboxActive() ? ". Sandbox on: the example follows the sliders; reset the model to see the board's own number." : (matches ? ', the same number board.json carries for rank 1.' : ', which differs from the board: the data would be stale.')) })
    );
  }

  function modelPanel() {
    var m = MODEL;
    var calib = DATA.calibration;
    var calibText = Object.keys(calib.by_category).filter(function (c) { return calib.by_category[c].n >= 5; }).map(function (c) { return c + ' ' + calib.by_category[c].median.toFixed(3) + ' (n=' + calib.by_category[c].n + ')'; }).join(', ');
    var multSlider = el('input', { type: 'range', id: 'mult-scale', min: '0.5', max: '2', step: '0.05', value: String(state.multScale), 'aria-label': 'Base multiple scale' });
    var multOut = el('output', { for: 'mult-scale', text: 'x' + state.multScale.toFixed(2) });
    multSlider.addEventListener('input', function () { state.multScale = parseFloat(multSlider.value); multOut.textContent = 'x' + state.multScale.toFixed(2); render(); });
    var growthSlider = el('input', { type: 'range', id: 'growth-weight', min: '0', max: '1', step: '0.05', value: String(state.growthWeight), 'aria-label': 'Growth weight' });
    var growthOut = el('output', { for: 'growth-weight', text: state.growthWeight.toFixed(2) });
    growthSlider.addEventListener('input', function () { state.growthWeight = parseFloat(growthSlider.value); growthOut.textContent = state.growthWeight.toFixed(2); render(); });
    var reset = el('button', { class: 'button', type: 'button', text: 'Reset model', onclick: function () { state.multScale = 1; state.growthWeight = MODEL.growth_weight; render(); } });
    return el('section', { class: 'panel model' },
      el('h2', { text: 'How implied value is computed' }),
      el('p', { class: 'sub', text: 'Every row is scored by one function of the snapshot figures. No protocol name is special-cased, and no row is hand-picked.' }),
      el('div', { class: 'formula' },
        'implied = round( tvl_usd x base_multiple x (1 + ' + m.growth_weight + ' x tanh(clamp(change_7d, ' + m.growth_floor + ', ' + m.growth_cap + ') / ' + m.growth_scale + ')) x (0.55 + 0.45 x ln(1 + min(age_days, 1095)) / ln(1096)) )'
      ),
      el('p', { class: 'sub', text: 'The base multiple is not a guess: it is the median market cap per dollar of TVL that live-token protocols in the same category already trade at, computed from this snapshot (overall median ' + calib.overall_median.toFixed(3) + '; ' + calibText + '). Growth is winsorised and saturating, so one week\'s spike cannot carry the board. Age is the time since the protocol was first listed; an unknown age scores 0.70, below the 25th percentile of known ages. TVL and seven-day growth come from the snapshot.' }),
      workedExample(),
      el('div', { class: 'sandbox' },
        el('label', null, el('span', { text: 'Base multiple scale' }), multSlider, multOut),
        el('label', null, el('span', { text: 'Growth weight' }), growthSlider, growthOut),
        el('div', null, el('p', { class: 'sandbox-note', text: 'Move a slider and the board re-ranks live, with the same function. At the defaults the page recomputes exactly the number board.json carries.' }), reset)
      )
    );
  }

  var dialog = el('dialog', { class: 'detail', id: 'detail', 'aria-labelledby': 'detail-title' });
  dialog.addEventListener('close', function () { state.selected = null; writeHash(); });

  function openDetail(slug) {
    var row = DATA.rows.filter(function (r) { return r.slug === slug; })[0];
    if (!row) return;
    state.selected = slug;
    writeHash();
    dialog.textContent = '';
    var steps = farmSteps(row);
    var base = row.tvl_usd * row.base_multiple;
    var growthPart = base * (row.growth_multiplier - 1);
    var maturityPart = base * row.growth_multiplier * (row.maturity_multiplier - 1);
    var total = row.implied_value_usd;
    var parts = [
      { label: 'Base value (TVL x ' + row.base_multiple.toFixed(4) + ' category multiple)', value: base },
      { label: 'Growth (' + (row.growth_multiplier >= 1 ? '+' : '') + Math.round((row.growth_multiplier - 1) * 100) + '% from the last 7 days)', value: growthPart },
      { label: 'Maturity (' + Math.round(row.maturity_multiplier * 100) + '% of full value after ' + fmtAge(row.age_days) + ' with no token)', value: maturityPart }
    ];
    dialog.appendChild(el('div', { class: 'detail-head' },
      el('div', null,
        el('span', { class: 'brand-name', text: 'Rank ' + row.rank + ' of ' + DATA.board_size + (row.watchlist ? '  ·  WATCHLIST' : '') }),
        el('h2', { id: 'detail-title', text: row.name }),
        el('p', { class: 'sub', text: (row.category || 'Other') + ' on ' + (row.chains && row.chains.length ? row.chains.join(', ') : 'an unnamed chain') })
      ),
      el('button', { class: 'close', type: 'button', 'aria-label': 'Close details', text: 'Close', onclick: function () { dialog.close(); } })
    ));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Implied value' }),
      el('div', { class: 'equation' },
        el('div', null, el('span', { text: 'TVL' }), el('b', { class: 'num', text: fmtUsd(row.tvl_usd) })),
        el('div', null, el('span', { text: 'Seven-day growth' }), el('b', { class: 'num', text: fmtPct(row.change_7d) })),
        el('div', null, el('span', { text: 'Age with no token' }), el('b', { class: 'num', text: fmtAge(row.age_days) })),
        el('div', null, el('span', { text: 'Base multiple' }), el('b', { class: 'num', text: row.base_multiple.toFixed(4) })),
        el('div', null, el('span', { text: 'Growth multiplier' }), el('b', { class: 'num', text: row.growth_multiplier.toFixed(4) })),
        el('div', null, el('span', { text: 'Maturity multiplier' }), el('b', { class: 'num', text: row.maturity_multiplier.toFixed(4) })),
        el('div', null, el('span', { text: 'Implied value' }), el('b', { class: 'num', text: fmtUsd(row.implied_value_usd) }))
      ),
      el('div', { class: 'breakdown' }, parts.map(function (part) {
        var share = total > 0 ? Math.max(0, Math.round((part.value / total) * 100)) : 0;
        return el('div', { class: 'row' },
          el('span', { text: part.label }),
          el('span', { class: 'num', text: (part.value >= 0 ? '+' : '-') + fmtUsd(Math.abs(part.value)) }),
          el('div', { class: 'track', 'aria-hidden': 'true' }, el('i', { style: 'width:' + Math.min(100, share) + '%' }))
        );
      })),
      el('p', { class: 'sub', text: 'Model ' + DATA.model_version + ': the same function scores every protocol. The page recomputes this row as ' + fmtUsd(impliedOf(row, 1, MODEL.growth_weight)) + (impliedOf(row, 1, MODEL.growth_weight) === row.implied_value_usd ? ', the same number board.json carries.' : ', which differs from the board: the data would be stale.') + ' This is an estimate, not a price.' })
    ));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Farm plan' }),
      el('ol', { class: 'steps' }, steps.map(function (s) {
        var at = s.indexOf(' Cost: ');
        var action = at >= 0 ? s.slice(0, at) : s;
        var tail = at >= 0 ? s.slice(at + 1) : '';
        return el('li', null, el('b', { text: action }), el('span', { class: 'cost', text: tail }));
      }))
    ));
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
  }

  function render() {
    app.textContent = '';
    var shell = el('div', { class: 'shell' });
    shell.appendChild(header());
    shell.appendChild(lede());
    shell.appendChild(controls());
    shell.appendChild(state.tab === 'pre-token' ? boardTable() : liveTable());
    if (state.tab === 'pre-token') shell.appendChild(modelPanel());
    app.appendChild(shell);
    app.setAttribute('aria-busy', 'false');
    if (!dialog.isConnected) app.appendChild(dialog);
    if (state.selected) openDetail(state.selected);
  }

  readHash();
  render();
  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && dialog.open) dialog.close();
  });
})();
