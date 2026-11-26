// Token Radar v4 — plain dashboard. It reads window.RADAR (written by
// main.ts into zz-data.js beside this file) and renders the ranked board,
// a filterable table, a per-protocol detail view with the model's own
// inputs and the protocol's farm plan. No network: every byte it shows
// is in zz-data.js.
//
// The page recomputes each row a second time from the snapshot figures
// and checks the number the board carries, so the page's code and the
// board's data are visibly the same arithmetic. The integrity strip at
// the top of the page says how many rows recomputed clean.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var M = DATA.model;
  var F = M.farm;
  var rows = DATA.rows;
  var bySlug = {};
  rows.forEach(function (r) { bySlug[r.slug] = r; });

  var app = document.getElementById('board');
  app.setAttribute('aria-busy', 'false');

  var state = { q: '', category: 'all', wl: false, tab: 'board', sort: 'implied', dir: -1, selected: null,
    ticket: 5000, drop: 0.05, horizon: 6, tbill: 0.041 };

  // ---- formatting ----
  var usd0 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usd0.format(n);
  }
  function fmtInt(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return '$' + Math.round(n).toLocaleString('en-US');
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
  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  // ---- the model, a second time, in the browser ----
  // Mirrors lib/model.ts exactly: launch = TVL x category multiple x
  // (TVL/$100M)^(exp-1) x momentum x maturity; odds = the logistic
  // conditional 2-year odds; implied = launch x odds.
  function launchOf(r) {
    var mult = M.cat_multiples[r.category] !== undefined ? M.cat_multiples[r.category] : M.global_multiple;
    var size = Math.pow(r.tvl_usd / 1e8, M.exp - 1);
    var mom = 1;
    if (r.change_7d !== null && r.change_7d !== undefined) {
      var c = Math.max(-60, Math.min(120, r.change_7d));
      mom = Math.max(M.mom_lo, Math.min(M.mom_hi, 1 + (M.mom_w * c) / 100));
    }
    var age = r.age_days === null || r.age_days === undefined ? M.med_age_days : r.age_days;
    var mat = 0.8 + (Math.min(Math.max(age, 0), 1095) / 1095) * 0.2;
    return r.tvl_usd * mult * size * mom * mat;
  }
  function oddsOf(r) {
    var a = (r.age_days === null || r.age_days === undefined ? M.median_peer_age_days : r.age_days) / 365.25;
    function share(ageY) {
      var x = [Math.log1p(ageY), Math.log(r.tvl_usd / 1e8), (r.change_7d || 0) / 100];
      var z = M.odds_intercept;
      for (var i = 0; i < 3; i++) z += M.odds_beta[i] * ((x[i] - M.odds_mean[i]) / M.odds_sd[i]);
      return 1 / (1 + Math.exp(-z));
    }
    var fa = share(a);
    var fa2 = share(a + 2);
    if (fa >= 1) return 0;
    return Math.max(0, Math.min(1, (fa2 - fa) / (1 - fa)));
  }
  function impliedOf(r) { return launchOf(r) * oddsOf(r); }

  // Farm economics at a ticket, under the scenario controls.
  function farmNet(r, ticket, drop, horizonMo, tbill) {
    var nCh = r.chains.length;
    var fixed = F.gas_per_action_usd * (3 + Math.max(0, nCh - 1) + (nCh > 1 ? 1 : 0))
      + (nCh > 1 ? F.bridge_fee_usd : 0) + F.setup_hours * F.time_hourly_usd;
    var h = horizonMo / 12;
    var perDollar = (r.launch_odds * drop * r.implied_value_usd) / (F.farm_cap_frac * r.tvl_usd)
      + F.yield_apr * h - tbill * h;
    return { net: ticket * perDollar - fixed, fixed: fixed, perDollar: perDollar };
  }
  function verdictFor(r, ticket, drop, horizonMo, tbill) {
    var n5 = farmNet(r, 5000, drop, horizonMo, tbill).net;
    var nT = farmNet(r, ticket, drop, horizonMo, tbill).net;
    if (ticket === 5000) return n5 > F.farm_threshold_usd && farmNet(r, 1000, drop, horizonMo, tbill).net > 0 ? 'FARM' : n5 > 0 ? 'MARGINAL' : 'SKIP';
    return nT > 0 ? 'FARM' : nT > -100 ? 'MARGINAL' : 'SKIP';
  }

  // ---- integrity: recompute every row, count the mismatches ----
  var mismatches = 0;
  rows.forEach(function (r) {
    var again = impliedOf(r);
    if (Math.abs(again - r.implied_value_usd) > Math.max(2, r.implied_value_usd * 1e-6)) mismatches++;
  });

  // ---- coverage + integrity strips ----
  var cov = document.getElementById('coverage');
  var acc = DATA.accounting;
  cov.innerHTML =
    '<div><dt>Protocols</dt><dd>' + acc.total + '</dd></div>' +
    '<div><dt>Ranked</dt><dd>' + acc.ranked + '</dd></div>' +
    '<div><dt>Watchlist</dt><dd>' + DATA.summary.watchlist_covered + ' / ' + DATA.meta.watchlist_total + '</dd></div>' +
    '<div><dt>Top implied</dt><dd>' + fmtUsd(DATA.summary.top_implied_usd) + '</dd></div>';

  var integ = document.getElementById('integrity');
  integ.innerHTML = 'Integrity: recomputed <b>' + (rows.length - mismatches) + ' of ' + rows.length +
    ' rows</b> from the snapshot figures, ' + (mismatches === 0 ? '0 mismatches' : '<b>' + mismatches + ' mismatches</b>') +
    '. Seal (sha256 of board.json): <code>' + esc(DATA.summary.checksum.slice(0, 16)) + '&hellip;</code> ' +
    '&middot; Model: launch value &times; launch odds &middot; ' + DATA.fit.bootstrap_refits +
    ' bootstrap refits behind every rank range.';

  // ---- category filter options ----
  var catSel = document.getElementById('category');
  var cats = {};
  rows.forEach(function (r) { cats[r.category] = (cats[r.category] || 0) + 1; });
  Object.keys(cats).sort().forEach(function (c) {
    var o = document.createElement('option');
    o.value = c;
    o.textContent = c + ' (' + cats[c] + ')';
    catSel.appendChild(o);
  });

  // ---- book / portfolio summary (for the list in view) ----
  function renderBook(list) {
    var el = document.getElementById('book');
    var v = { FARM: 0, MARGINAL: 0, SKIP: 0 };
    list.forEach(function (r) { v[r.verdict]++; });
    var wlInView = list.filter(function (r) { return r.watchlist; }).length;
    var total = list.reduce(function (a, r) { return a + r.implied_value_usd; }, 0);
    var med = list.length ? list.slice().sort(function (a, b) { return a.implied_value_usd - b.implied_value_usd; })[Math.floor(list.length / 2)].implied_value_usd : 0;
    var odds = list.length ? list.reduce(function (a, r) { return a + r.launch_odds; }, 0) / list.length : 0;
    el.innerHTML =
      '<div><span>Rows shown</span><b>' + list.length + '</b></div>' +
      '<div><span>Total implied value</span><b>' + fmtUsd(total) + '</b></div>' +
      '<div><span>Median implied</span><b>' + fmtUsd(med) + '</b></div>' +
      '<div><span>Mean launch odds</span><b>' + (odds * 100).toFixed(0) + '%</b></div>' +
      '<div><span>Verdict FARM / MARGINAL / SKIP</span><b>' + v.FARM + ' / ' + v.MARGINAL + ' / ' + v.SKIP + '</b></div>' +
      '<div><span>Watchlist in view</span><b>' + wlInView + ' / ' + DATA.meta.watchlist_total + '</b></div>';
  }

  // ---- the board table ----
  function filtered() {
    var q = state.q.trim().toLowerCase();
    var list = rows.filter(function (r) {
      if (state.wl && !r.watchlist) return false;
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (q && (r.name.toLowerCase().indexOf(q) < 0 && r.slug.toLowerCase().indexOf(q) < 0 && r.category.toLowerCase().indexOf(q) < 0)) return false;
      return true;
    });
    var key = state.sort;
    var dir = state.dir;
    list = list.slice().sort(function (a, b) {
      var av, bv;
      if (key === 'implied') { av = a.implied_value_usd; bv = b.implied_value_usd; }
      else if (key === 'net') { av = farmNet(a, state.ticket, state.drop, state.horizon, state.tbill).net; bv = farmNet(b, state.ticket, state.drop, state.horizon, state.tbill).net; }
      else if (key === 'launch') { av = a.launch_value_usd; bv = b.launch_value_usd; }
      else if (key === 'odds') { av = a.launch_odds; bv = b.launch_odds; }
      else if (key === 'tvl') { av = a.tvl_usd; bv = b.tvl_usd; }
      else { av = a.age_days === null ? -1 : a.age_days; bv = b.age_days === null ? -1 : b.age_days; }
      return (av - bv) * dir;
    });
    return list;
  }

  function renderTable() {
    var wrap = document.getElementById('table-wrap');
    var setaside = document.getElementById('setaside');
    var detail = document.getElementById('detail');
    if (state.tab === 'setaside') {
      wrap.innerHTML = '';
      detail.hidden = true;
      setaside.hidden = false;
      renderSetAside();
      renderBook(rows);
      return;
    }
    setaside.hidden = true;
    var list = filtered();
    renderBook(list);
    var html = '<p class="count">' + list.length + ' of ' + rows.length + ' rows. Click a row for its detail, farm plan and evidence.</p>';
    html += '<table class="board"><thead><tr><th>#</th><th class="name">Protocol</th><th>Implied value</th><th>Launch value</th><th>Odds</th><th>Net at ' + fmtUsd(state.ticket) + '</th><th>Verdict</th><th>Rank range</th></tr></thead><tbody>';
    list.forEach(function (r) {
      var net = farmNet(r, state.ticket, state.drop, state.horizon, state.tbill).net;
      var v = verdictFor(r, state.ticket, state.drop, state.horizon, state.tbill);
      html += '<tr data-slug="' + esc(r.slug) + '"' + (state.selected === r.slug ? ' class="selected"' : '') + '>' +
        '<td>' + r.rank + '</td>' +
        '<td class="name"><b>' + esc(r.name) + '</b>' + (r.watchlist ? '<span class="wl">WATCHLIST</span>' : '') + '<small>' + esc(r.category) + ' &middot; TVL ' + fmtUsd(r.tvl_usd) + ' &middot; ' + fmtAge(r.age_days) + '</small></td>' +
        '<td><b>' + fmtUsd(r.implied_value_usd) + '</b><span class="range">' + fmtUsd(r.value_p10_usd) + '&ndash;' + fmtUsd(r.value_p90_usd) + '</span></td>' +
        '<td>' + fmtUsd(r.launch_value_usd) + '</td>' +
        '<td>' + (r.launch_odds * 100).toFixed(0) + '%</td>' +
        '<td class="' + (net >= 0 ? 'pos' : 'neg') + '">' + (net >= 0 ? '+' : '&minus;') + fmtUsd(Math.abs(net)).replace('$', '$') + '</td>' +
        '<td><span class="chip ' + v + '">' + v + '</span></td>' +
        '<td>' + r.rank_lo + '&ndash;' + r.rank_hi + '</td></tr>';
    });
    html += '</tbody></table>';
    html += '<div class="export"><button id="exp-csv" type="button">Download board as CSV</button><button id="exp-json" type="button">Download board as JSON</button></div>';
    wrap.innerHTML = html;
    wrap.querySelectorAll('tbody tr').forEach(function (tr) {
      tr.addEventListener('click', function () { select(tr.getAttribute('data-slug')); });
    });
    var csvBtn = document.getElementById('exp-csv');
    if (csvBtn) csvBtn.addEventListener('click', exportCsv);
    var jsonBtn = document.getElementById('exp-json');
    if (jsonBtn) jsonBtn.addEventListener('click', exportJson);
  }

  function exportCsv() {
    var head = 'rank,slug,name,category,implied_value_usd,launch_value_usd,launch_odds,tvl_usd,change_7d,age_days,watchlist,verdict,net_5k_usd,rank_lo,rank_hi';
    var lines = [head].concat(rows.map(function (r) {
      return [r.rank, r.slug, '"' + r.name.replace(/"/g, '""') + '"', '"' + r.category + '"', r.implied_value_usd, r.launch_value_usd, r.launch_odds, r.tvl_usd, r.change_7d === null ? '' : r.change_7d, r.age_days === null ? '' : r.age_days, r.watchlist ? 1 : 0, r.verdict, r.net_5k_usd, r.rank_lo, r.rank_hi].join(',');
    }));
    download('token-radar-v4-board.csv', lines.join('\n'), 'text/csv');
  }
  function exportJson() {
    download('token-radar-v4-board.json', JSON.stringify({ rows: rows }, null, 2), 'application/json');
  }
  function download(name, text, type) {
    var blob = new Blob([text], { type: type });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 100);
  }

  // ---- the detail view ----
  function sensitivity(r) {
    function withLaunch(mult) {
      var l = launchOf(r) * mult;
      return l * oddsOf(r);
    }
    function withOdds(d) {
      var o = Math.max(0, Math.min(1, r.launch_odds + d));
      return r.launch_value_usd * o;
    }
    function withTvl(mult) {
      var r2 = Object.assign({}, r, { tvl_usd: r.tvl_usd * mult });
      return impliedOf(r2);
    }
    var base = r.implied_value_usd;
    function row(label, value) {
      var d = (value - base) / base * 100;
      return '<tr><td>' + label + '</td><td>' + fmtUsd(value) + '</td><td class="' + (d >= 0 ? 'pos' : 'neg') + '">' + (d >= 0 ? '+' : '') + d.toFixed(0) + '%</td></tr>';
    }
    return '<table class="mini"><thead><tr><th>What moves the value</th><th>Implied</th><th>Change</th></tr></thead><tbody>' +
      row('Exponent +0.05 (size curve steeper)', withLaunch(Math.pow(r.tvl_usd / 1e8, 0.05))) +
      row('Exponent -0.05 (size curve flatter)', withLaunch(Math.pow(r.tvl_usd / 1e8, -0.05))) +
      row('Launch odds +10 points', withOdds(0.10)) +
      row('Launch odds -10 points', withOdds(-0.10)) +
      row('TVL +20%', withTvl(1.2)) +
      row('TVL -20%', withTvl(0.8)) +
      '</tbody></table><p class="scatter-note">The exponent moves the value through the size curve; the odds move it one-for-one; TVL moves it through both the multiple and the size curve.</p>';
  }

  function scatterSvg(r) {
    var gt = DATA.gt;
    var pts = gt.map(function (g) {
      return { x: Math.log(g.tvl_usd), y: Math.log(g.mcap_usd), cat: g.category };
    });
    var xs = pts.map(function (p) { return p.x; });
    var ys = pts.map(function (p) { return p.y; });
    var x0 = Math.min.apply(null, xs) - 0.3, x1 = Math.max.apply(null, xs) + 0.3;
    var y0 = Math.min.apply(null, ys) - 0.3, y1 = Math.max.apply(null, ys) + 0.3;
    var W = 640, H = 300, PL = 46, PR = 12, PT = 12, PB = 32;
    function sx(v) { return PL + ((v - x0) / (x1 - x0)) * (W - PL - PR); }
    function sy(v) { return H - PB - ((v - y0) / (y1 - y0)) * (H - PT - PB); }
    var s = '';
    s += '<svg class="scatter" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Priced comparables against the fitted curve">';
    s += '<line x1="' + PL + '" y1="' + (H - PB) + '" x2="' + (W - PR) + '" y2="' + (H - PB) + '" stroke="#c9bfa9"/>';
    s += '<line x1="' + PL + '" y1="' + PT + '" x2="' + PL + '" y2="' + (H - PB) + '" stroke="#c9bfa9"/>';
    // Fitted curve: global multiple, momentum 1, maturity at the median age.
    var mat = 0.8 + (Math.min(Math.max(M.med_age_days, 0), 1095) / 1095) * 0.2;
    var path = '';
    for (var i = 0; i <= 40; i++) {
      var lx = x0 + ((x1 - x0) * i) / 40;
      var ly = lx + Math.log(M.global_multiple) + (M.exp - 1) * (lx - Math.log(1e8)) + Math.log(mat);
      path += (i === 0 ? 'M' : 'L') + sx(lx).toFixed(1) + ' ' + sy(ly).toFixed(1) + ' ';
    }
    s += '<path d="' + path + '" fill="none" stroke="#0e7c5a" stroke-width="2"/>';
    pts.forEach(function (p) {
      var same = p.cat === r.category;
      s += '<circle cx="' + sx(p.x).toFixed(1) + '" cy="' + sy(p.y).toFixed(1) + '" r="' + (same ? 4 : 2.5) + '" fill="' + (same ? '#b45309' : '#8a8378') + '" opacity="' + (same ? 0.95 : 0.55) + '"/>';
    });
    var rx = Math.log(r.tvl_usd), ry = Math.log(r.launch_value_usd);
    s += '<circle cx="' + sx(rx).toFixed(1) + '" cy="' + sy(ry).toFixed(1) + '" r="6" fill="none" stroke="#9b2c2c" stroke-width="2"/>';
    s += '<text x="' + PL + '" y="' + (H - 10) + '" font-size="11" fill="#8a8378">log TVL</text>';
    s += '<text x="8" y="' + (PT + 8) + '" font-size="11" fill="#8a8378">log mcap</text>';
    s += '</svg>';
    s += '<p class="scatter-note">128 priced comparables (log TVL vs log market cap). Amber: same category as ' + esc(r.name) + '. Green line: the fitted curve at the global multiple. Red ring: this protocol&rsquo;s launch value. The curve is the model; the dots are the evidence.</p>';
    return s;
  }

  function renderDetail(slug) {
    var r = bySlug[slug];
    var el = document.getElementById('detail');
    if (!r) { el.hidden = true; return; }
    state.selected = slug;
    var net = farmNet(r, state.ticket, state.drop, state.horizon, state.tbill);
    var v = verdictFor(r, state.ticket, state.drop, state.horizon, state.tbill);
    var nCh = r.chains.length;
    var fixed = F.gas_per_action_usd * (3 + Math.max(0, nCh - 1) + (nCh > 1 ? 1 : 0)) + (nCh > 1 ? F.bridge_fee_usd : 0) + F.setup_hours * F.time_hourly_usd;
    var h = state.horizon / 12;
    function netAt(ticket, drop) {
      var perDollar = (r.launch_odds * drop * r.implied_value_usd) / (F.farm_cap_frac * r.tvl_usd) + F.yield_apr * h - state.tbill * h;
      return ticket * perDollar - fixed;
    }
    var matrix = '<div class="matrix">' +
      [1000, 5000, 25000].map(function (t) {
        return '<div><span>Ticket ' + fmtUsd(t) + '</span><b class="' + (netAt(t, state.drop) >= 0 ? 'pos' : 'neg') + '">' + (netAt(t, state.drop) >= 0 ? '+' : '&minus;') + fmtUsd(Math.abs(netAt(t, state.drop))).replace('$', '$') + '</b>net at ' + (state.drop * 100).toFixed(0) + '% drop</div>';
      }).join('') +
      '<div><span>Break-even drop share</span><b>' + (r.breakeven_drop_share * 100).toFixed(1) + '%</b>at the $5K ticket</div>' +
      '<div><span>Pays from</span><b>' + (r.pays_from_usd === null ? 'never' : fmtUsd(r.pays_from_usd)) + '</b>deposit at 5% drop</div>' +
      '</div>';
    var peers = '<table class="mini"><thead><tr><th>Nearest priced peer</th><th>TVL</th><th>Actual mcap</th><th>Model value</th><th>Model miss (log)</th></tr></thead><tbody>' +
      r.peers.map(function (p) {
        return '<tr><td>' + esc(p.name) + '</td><td>' + fmtUsd(p.tvl_usd) + '</td><td>' + fmtUsd(p.mcap_usd) + '</td><td>' + fmtUsd(p.model_value_usd) + '</td><td class="' + (Math.abs(p.miss_log) > 1 ? 'neg' : '') + '">' + (p.miss_log >= 0 ? '+' : '') + p.miss_log.toFixed(2) + '</td></tr>';
      }).join('') + '</tbody></table>' +
      '<p class="scatter-note">Model-blind values: the peer&rsquo;s actual market cap, not the model&rsquo;s prediction. The miss is log(actual) &minus; log(model) — the model&rsquo;s error on a protocol it could have priced.</p>';
    var steps = '<ol class="steps">' + r.farm_steps.map(function (s, i) {
      var head = ['SETUP', 'VERIFY', 'FUND', 'FARM', 'BUDGET', 'MONITOR', 'CLAIM'][i] || 'STEP';
      return '<li><b>' + head + '.</b> ' + esc(s) + '</li>';
    }).join('') + '</ol>';
    el.innerHTML =
      '<h2>#' + r.rank + ' ' + esc(r.name) + ' ' + (r.watchlist ? '<span class="wl">WATCHLIST</span>' : '') + ' <span class="chip ' + v + '">' + v + '</span></h2>' +
      '<p class="sub">' + esc(r.category) + ' &middot; TVL ' + fmtUsd(r.tvl_usd) + ' &middot; 7-day ' + fmtPct(r.change_7d) + ' &middot; ' + fmtAge(r.age_days) + ' listed &middot; chains: ' + esc(r.chains.join(', ') || '—') + ' &middot; rank range ' + r.rank_lo + '&ndash;' + r.rank_hi + ' across 200 refits.</p>' +
      '<h3>Value, two stages</h3><dl class="kv">' +
      '<div><dt>Implied value (launch &times; odds)</dt><dd>' + fmtInt(r.implied_value_usd) + '</dd></div>' +
      '<div><dt>Launch value</dt><dd>' + fmtInt(r.launch_value_usd) + ' <small>p10&ndash;p90 ' + fmtUsd(r.value_p10_usd) + '&ndash;' + fmtUsd(r.value_p90_usd) + '</small></dd></div>' +
      '<div><dt>Launch odds (2-year, conditional)</dt><dd>' + (r.launch_odds * 100).toFixed(1) + '%</dd></div>' +
      '<div><dt>Category multiple</dt><dd>' + (M.cat_multiples[r.category] !== undefined ? M.cat_multiples[r.category].toFixed(4) : M.global_multiple.toFixed(4)) + ' <small>global ' + M.global_multiple.toFixed(4) + '</small></dd></div>' +
      '<div><dt>Size exponent (fitted, clamped)</dt><dd>' + M.exp.toFixed(4) + ' <small>OLS ' + M.exp_ols.toFixed(4) + '</small></dd></div>' +
      '<div><dt>Net at ' + fmtUsd(state.ticket) + ' ticket</dt><dd class="' + (net.net >= 0 ? 'pos' : 'neg') + '">' + (net.net >= 0 ? '+' : '&minus;') + fmtUsd(Math.abs(net.net)).replace('$', '$') + '</dd></div>' +
      '</dl>' +
      '<h3>Farm plan — net by drop share &times; deposit</h3>' + matrix +
      '<p class="scenario-note">Scenario: ticket ' + fmtUsd(state.ticket) + ', drop share ' + (state.drop * 100).toFixed(0) + '%, horizon ' + state.horizon + ' months, T-bill ' + (state.tbill * 100).toFixed(1) + '%. Fixed costs ' + fmtInt(fixed) + ' (gas + bridge + 1.5h at $25/h). Change the scenario above and this plan recomputes.</p>' +
      '<h3>Farm steps</h3>' + steps +
      '<h3>What moves the value</h3>' + sensitivity(r) +
      '<h3>Nearest priced peers</h3>' + peers +
      '<h3>Comparables against the fitted curve</h3>' + scatterSvg(r);
    el.hidden = false;
    el.scrollIntoView({ behavior: 'auto', block: 'start' });
  }

  // ---- set aside tab ----
  function renderSetAside() {
    var el = document.getElementById('setaside');
    var ex = DATA.excluded;
    var byReason = {};
    ex.forEach(function (e) { (byReason[e.reason] = byReason[e.reason] || []).push(e); });
    var html = '<div class="setaside-list"><p class="count">Not ranked, with the reason each time. Nothing is hidden: ' + acc.tokened + ' tokened comparables sit below the board, and ' + ex.length + ' pre-token protocols are set aside by the house rule.</p>';
    html += '<h3>Tokened comparables — ' + acc.tokened + ' protocols</h3><p class="count">They already trade, so they are the ground truth the model learns from, not the board. ' + DATA.gt.length + ' of them carry a market cap and TVL and are priced in the scatter above; the rest record a token but no usable market cap.</p>';
    Object.keys(byReason).sort().forEach(function (reason) {
      var list = byReason[reason];
      html += '<h3>Set aside by ' + esc(reason) + ' — ' + list.length + '</h3><table><thead><tr><th>Protocol</th><th>Category</th><th>Slug</th></tr></thead><tbody>';
      list.forEach(function (e) {
        html += '<tr><td>' + esc(e.name) + '</td><td>' + esc(e.category) + '</td><td>' + esc(e.slug) + '</td></tr>';
      });
      html += '</tbody></table>';
    });
    html += '</div>';
    el.innerHTML = html;
  }

  // ---- selection + routing ----
  function select(slug) {
    renderTable();
    renderDetail(slug);
    if (slug) window.history.replaceState(null, '', '#/protocol/' + slug);
  }
  function route() {
    var hash = window.location.hash.replace(/^#/, '');
    var m = hash.match(/^\/protocol\/([\w-]+)$/);
    if (m) { state.tab = 'board'; syncTabs(); renderTable(); renderDetail(m[1]); }
    else { renderTable(); document.getElementById('detail').hidden = true; state.selected = null; }
  }
  function syncTabs() {
    document.getElementById('tab-board').setAttribute('aria-selected', state.tab === 'board' ? 'true' : 'false');
    document.getElementById('tab-setaside').setAttribute('aria-selected', state.tab === 'setaside' ? 'true' : 'false');
  }

  // ---- controls ----
  document.getElementById('search').addEventListener('input', function (e) { state.q = e.target.value; renderTable(); });
  document.getElementById('category').addEventListener('change', function (e) { state.category = e.target.value; renderTable(); });
  document.getElementById('watchlist-only').addEventListener('change', function (e) { state.wl = e.target.checked; renderTable(); });
  document.getElementById('sort').addEventListener('change', function (e) { state.sort = e.target.value; renderTable(); });
  document.getElementById('tab-board').addEventListener('click', function () { state.tab = 'board'; syncTabs(); renderTable(); window.history.replaceState(null, '', window.location.pathname + window.location.search); });
  document.getElementById('tab-setaside').addEventListener('click', function () { state.tab = 'setaside'; syncTabs(); renderTable(); });
  document.getElementById('sc-ticket').addEventListener('change', function (e) { state.ticket = Number(e.target.value); renderTable(); if (state.selected) renderDetail(state.selected); });
  document.getElementById('sc-drop').addEventListener('change', function (e) { state.drop = Number(e.target.value); renderTable(); if (state.selected) renderDetail(state.selected); });
  document.getElementById('sc-horizon').addEventListener('change', function (e) { state.horizon = Number(e.target.value); renderTable(); if (state.selected) renderDetail(state.selected); });
  document.getElementById('sc-tbill').addEventListener('change', function (e) { state.tbill = Number(e.target.value); renderTable(); if (state.selected) renderDetail(state.selected); });
  window.addEventListener('hashchange', route);
  route();
})();
