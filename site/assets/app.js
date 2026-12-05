/* DC Metro CRE Tracker — loads the JSON files in /data, works out the latest
   readings, and draws the cards, charts, tables and weekly takes. */
(() => {
  'use strict';
  const FILES = ['office', 'industrial', 'multifamily', 'datacenter', 'macro', 'weekly', 'national', 'cre_delinquency'];
  const COLORS = ['--c0', '--c1', '--c2', '--c3', '--c4'].map((v) => `var(${v})`);
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  // ---------- helpers ----------
  const qi = (q) => +q.slice(0, 4) * 4 + +q.slice(-1) - 1;            // "2026-Q3"
  const mi = (m) => +m.slice(0, 4) * 12 + +m.slice(5, 7) - 1;          // "2026-10"
  const hi = (p) => +p.slice(0, 4) * 2 + +p.slice(-1) - 1;             // "2026-H1"
  const di = (s) => Math.round(Date.parse(s + 'T00:00:00Z') / 864e5);  // "2026-11-20"
  const r1 = (x) => Math.round(x * 10) / 10;
  // '+' for gains, a true minus sign for losses; s is the formatted absolute value
  const sign = (v, s) => (v > 0 ? '+' : v < 0 ? '\u2212' : '') + s;
  const dayDate = (i) => new Date(i * 864e5);

  const fmt = {
    pct: (v) => d3.format('.1f')(v) + '%',
    pct2: (v) => d3.format('.2f')(v) + '%',
    spct: (v) => sign(v, d3.format('.1f')(Math.abs(v))) + '%',
    bps: (v) => sign(v, String(Math.abs(v))) + ' bps',
    pts: (v) => sign(v, d3.format('.1f')(Math.abs(v))),
    sf: (v) => sign(v, d3.format(',')(Math.abs(v))) + ' SF',
    sf0: (v) => d3.format(',')(v) + ' SF',
    usd2: (v) => '$' + d3.format(',.2f')(v),
    usd0: (v) => '$' + d3.format(',')(v),
    mw: (v) => d3.format(',.1f')(v) + ' MW',
    k: (v) => (Math.abs(v) >= 1e6 ? d3.format(',.2f')(v / 1e6) + 'M' : d3.format(',.1f')(v / 1000) + 'K'),
    signedk: (v) => sign(v, d3.format(',.1f')(Math.abs(v) / 1000)) + 'K',
    int: (v) => d3.format(',')(v),
    dec1: (v) => d3.format(',.1f')(v),
    q: (q) => (q ? `Q${q.slice(-1)} ${q.slice(0, 4)}` : ''),
    qp: (q) => (q ? `(Q${q.slice(-1)} ${q.slice(0, 4)})` : ''),
    h: (p) => (p ? `H${p.slice(-1)} ${p.slice(0, 4)}` : ''),
    month: (m) => (m ? `${MON[+m.slice(5, 7) - 1]} ${m.slice(0, 4)}` : ''),
    date: (d) => (d ? d3.utcFormat('%b %-d, %Y')(new Date(d + 'T00:00:00Z')) : ''),
  };

  // ---------- calculations ----------
  function latestByMarket(rows) {
    const markets = [...new Set(rows.map((r) => r.market))];
    return markets.map((m) => {
      const rs = rows.filter((r) => r.market === m).sort((a, b) => qi(a.quarter) - qi(b.quarter));
      const cur = rs[rs.length - 1];
      const prev = rs.find((r) => qi(r.quarter) === qi(cur.quarter) - 1);
      const lastWith = (f) => [...rs].reverse().find((r) => r[f] != null);
      const rent = lastWith('asking_rent'), uc = lastWith('under_construction');
      return {
        market: m, quarter: cur.quarter, vacancy: cur.vacancy,
        vacancy_change_bps: prev ? Math.round((cur.vacancy - prev.vacancy) * 100) : null,
        net_absorption: cur.net_absorption,
        asking_rent: rent ? rent.asking_rent : null, rent_quarter: rent ? rent.quarter : null,
        under_construction: uc ? uc.under_construction : null, uc_quarter: uc ? uc.quarter : null,
      };
    });
  }

  function mfLatest(rows) {
    const rs = [...rows].sort((a, b) => qi(a.quarter) - qi(b.quarter));
    const cur = rs[rs.length - 1], prev = rs[rs.length - 2];
    return [{ ...cur, vacancy_change_bps: prev ? Math.round((cur.vacancy - prev.vacancy) * 100) : null }];
  }

  function dcLatest(rows) {
    const rs = [...rows].sort((a, b) => hi(a.period) - hi(b.period));
    const cur = rs[rs.length - 1];
    const yago = rs.find((r) => hi(r.period) === hi(cur.period) - 2);
    return [{ ...cur, vacancy_change_yoy_bps: yago ? Math.round((cur.vacancy - yago.vacancy) * 100) : null }];
  }

  function monthly(rows) {
    const rs = [...rows].sort((a, b) => mi(a.month) - mi(b.month));
    const latest = (f) => [...rs].reverse().find((r) => r[f] != null);
    const base = (r, f) => [...rs].reverse().find((x) => x[f] != null && mi(x.month) <= mi(r.month) - 12);
    return { rs, latest, base };
  }

  function macroLatest(rows) {
    const { rs, latest, base } = monthly(rows);
    const u = latest('dc_unemployment'), n = latest('dc_nonfarm_k'), f = latest('dc_federal_k');
    const ub = base(u, 'dc_unemployment'), nb = base(n, 'dc_nonfarm_k');
    const dec24 = rs.find((r) => r.month === '2024-12');
    return [{
      unemployment: u.dc_unemployment, unemployment_month: u.month, unemployment_base_month: ub ? ub.month : null,
      unemployment_change_yoy_pts: ub ? r1(u.dc_unemployment - ub.dc_unemployment) : null,
      nonfarm_jobs: Math.round(n.dc_nonfarm_k * 1000), nonfarm_month: n.month, nonfarm_base_month: nb ? nb.month : null,
      nonfarm_change_yoy: nb ? Math.round(r1(n.dc_nonfarm_k - nb.dc_nonfarm_k) * 1000) : null,
      federal_jobs: Math.round(f.dc_federal_k * 1000), federal_month: f.month,
      federal_change_since_dec24: dec24 ? Math.round(r1(f.dc_federal_k - dec24.dc_federal_k) * 1000) : null,
    }];
  }

  function nationalLatest(rows) {
    const { rs, latest, base } = monthly(rows);
    const ff = latest('fed_funds'), ffb = base(ff, 'fed_funds');
    const yr = (x) => rs.find((y) => mi(y.month) === mi(x.month) - 12 && y.cpi != null);
    const c = [...rs].reverse().find((x) => x.cpi != null && yr(x)), cb = c ? yr(c) : null;
    const p = latest('payrolls_k'), pb = base(p, 'payrolls_k');
    const u = latest('us_unemployment'), ub = base(u, 'us_unemployment');
    return [{
      fed_funds: ff.fed_funds, fed_funds_month: ff.month,
      fed_funds_change_yoy_bps: ffb ? Math.round((ff.fed_funds - ffb.fed_funds) * 100) : null,
      cpi_yoy: cb ? r1((c.cpi / cb.cpi - 1) * 100) : null, cpi_month: c ? c.month : null,
      payrolls_change_12m: pb ? (p.payrolls_k - pb.payrolls_k) * 1000 : null, payrolls_month: p.month, payrolls_base_month: pb ? pb.month : null,
      us_unemployment: u.us_unemployment, us_unemployment_month: u.month,
      us_unemployment_change_yoy_pts: ub ? r1(u.us_unemployment - ub.us_unemployment) : null,
    }];
  }

  function cpiYoy(rows) {
    return rows.filter((r) => r.cpi != null).map((r) => {
      const b = rows.find((x) => mi(x.month) === mi(r.month) - 12 && x.cpi != null);
      return b ? { month: r.month, cpi_yoy: r1((r.cpi / b.cpi - 1) * 100) } : null;
    }).filter(Boolean);
  }

  function weeklyLatest(rows) {
    const by = {};
    rows.forEach((r) => { (by[r.series] = by[r.series] || []).push(r); });
    Object.values(by).forEach((rs) => rs.sort((a, b) => di(a.date) - di(b.date)));
    const reg = [];
    (by.claims_dc || []).forEach((r) => {
      const va = (by.claims_va || []).find((x) => x.date === r.date);
      const md = (by.claims_md || []).find((x) => x.date === r.date);
      if (va && md) reg.push({ date: r.date, value: r.value + va.value + md.value });
    });
    if (reg.length) by.claims_region = reg;
    return Object.keys(by).map((s) => {
      const rs = by[s];
      const cur = rs[rs.length - 1], prev = rs[rs.length - 2];
      const yago = [...rs].reverse().find((x) => di(x.date) <= di(cur.date) - 364);
      return {
        series: s, date: cur.date, value: cur.value,
        change_bps: prev ? Math.round((cur.value - prev.value) * 100) : null,
        avg_4wk: rs.length >= 4 ? Math.round(rs.slice(-4).reduce((a, x) => a + x.value, 0) / 4) : null,
        change_yoy_pct: yago ? r1((cur.value / yago.value - 1) * 100) : null,
        change_yoy_bps: yago ? Math.round((cur.value - yago.value) * 100) : null,
      };
    });
  }

  function delinqLatest(rows) {
    const rs = [...rows].sort((a, b) => qi(a.quarter) - qi(b.quarter));
    const cur = rs[rs.length - 1];
    const yago = rs.find((r) => qi(r.quarter) === qi(cur.quarter) - 4);
    return [{ quarter: cur.quarter, delinquency: cur.delinquency,
      change_yoy_bps: yago ? Math.round((cur.delinquency - yago.delinquency) * 100) : null }];
  }

  // ---------- values on the page ----------
  function setValue(el, v, f, good) {
    el.classList.remove('cre-good', 'cre-bad', 'cre-na');
    if (v == null || v === '') { el.textContent = f === 'qp' ? '' : 'Not reported'; el.classList.add('cre-na'); return; }
    el.textContent = (fmt[f] || String)(v);
    if (good && typeof v === 'number' && v !== 0) el.classList.add((good === 'down') === (v < 0) ? 'cre-good' : 'cre-bad');
  }

  function fillValues(D) {
    document.querySelectorAll('[data-k]').forEach((el) => {
      const [src, where, field, f] = el.dataset.k.split('|');
      const rows = D[src] || [];
      let row = rows[0];
      if (where) { const [k, v] = where.split('='); row = rows.find((r) => String(r[k]) === v); }
      setValue(el, row ? row[field] : null, f, el.dataset.good);
    });
  }

  function marketCards(D) {
    document.querySelectorAll('[data-market-cards]').forEach((grid) => {
      const rows = D[grid.dataset.marketCards] || [];
      grid.querySelectorAll('[data-market]').forEach((card) => {
        const r = rows.find((x) => x.market === card.dataset.market);
        const head = card.querySelector('.cre-card-h');
        card.replaceChildren(head);
        if (!r) return;
        const big = document.createElement('div'); big.className = 'cre-big'; setValue(big, r.vacancy, 'pct');
        const sub = document.createElement('div'); sub.className = 'cre-sub';
        const ch = document.createElement('span'); setValue(ch, r.vacancy_change_bps, 'bps', 'down');
        sub.append(`Vacancy, ${fmt.q(r.quarter)} · `, ch, ' QoQ');
        const dl = document.createElement('dl'); dl.className = 'cre-dl';
        const line = (label, v, f, extra) => {
          const dt = document.createElement('dt'); dt.textContent = label;
          const dd = document.createElement('dd'); const s = document.createElement('span'); setValue(s, v, f); dd.append(s);
          if (extra && v != null) { const e = document.createElement('span'); e.className = 'cre-na'; e.textContent = ' ' + fmt.qp(extra); dd.append(e); }
          dl.append(dt, dd);
        };
        line('Net absorption', r.net_absorption, 'sf');
        line(grid.dataset.rentLabel || 'Asking rent', r.asking_rent, 'usd2', r.rent_quarter !== r.quarter ? r.rent_quarter : null);
        line('Under construction', r.under_construction, 'sf0', r.uc_quarter !== r.quarter ? r.uc_quarter : null);
        card.append(big, sub, dl);
      });
    });
  }

  function tables(D) {
    const cols = [['market', 'Market'], ['quarter', 'Quarter'], ['vacancy', 'Vacancy', 'r', (v) => fmt.pct(v)],
      ['net_absorption', 'Net absorption (SF)', 'r', (v) => d3.format(',')(v)], ['asking_rent', 'Asking rent ($/SF)', 'r', (v) => fmt.usd2(v)],
      ['under_construction', 'Under constr. (SF)', 'r', (v) => d3.format(',')(v)], ['note', 'Source note', 'n']];
    document.querySelectorAll('[data-table]').forEach((t) => {
      const rows = [...(D[t.dataset.table] || [])].sort((a, b) => (a.market === b.market ? qi(b.quarter) - qi(a.quarter) : a.market < b.market ? -1 : 1));
      t.replaceChildren();
      const hr = t.createTHead().insertRow();
      cols.forEach(([, label, c]) => { const th = document.createElement('th'); th.textContent = label; if (c === 'r') th.className = 'r'; hr.append(th); });
      const tb = t.createTBody();
      rows.forEach((r) => {
        const tr = tb.insertRow();
        cols.forEach(([k, , c, f]) => { const td = tr.insertCell(); td.textContent = r[k] == null ? '' : f ? f(r[k]) : r[k]; if (c) td.className = c; });
      });
    });
  }

  // ---------- charts ----------
  const idx = { q: qi, m: mi, h: hi, d: di };
  const lab = {
    q: (i) => `Q${(i % 4) + 1} ${String(Math.floor(i / 4)).slice(2)}`,
    m: (i) => `${MON[i % 12]} ${String(Math.floor(i / 12)).slice(2)}`,
    h: (i) => `H${(i % 2) + 1} ${Math.floor(i / 2)}`,
    d: (i) => `${MON[dayDate(i).getUTCMonth()]} ${dayDate(i).getUTCDate()}`,
  };
  const tipLab = {
    q: (i) => `Q${(i % 4) + 1} ${Math.floor(i / 4)}`, m: (i) => `${MON[i % 12]} ${Math.floor(i / 12)}`,
    h: (i) => `H${(i % 2) + 1} ${Math.floor(i / 2)}`, d: (i) => `${lab.d(i)}, ${dayDate(i).getUTCFullYear()}`,
  };

  function chart(el, cfg) {
    el.replaceChildren();
    const W = el.clientWidth; if (!W) return;
    const H = cfg.height || 230;
    const parse = idx[cfg.kind], xl = lab[cfg.kind];
    const S = cfg.series.map((s) => ({
      name: s.name, color: s.color, short: s.short || s.name,
      pts: s.rows.filter((r) => r[s.y] != null).map((r) => ({ i: parse(r[s.x]), y: +r[s.y] })).sort((a, b) => a.i - b.i),
    }));
    const all = S.flatMap((s) => s.pts);
    if (!all.length) { const p = document.createElement('p'); p.className = 'cre-empty'; p.textContent = 'No figures on file yet.'; el.append(p); return; }
    const [x0, x1] = d3.extent(all, (d) => d.i);
    let [y0, y1] = d3.extent(all, (d) => d.y);
    if (cfg.zero) y0 = Math.min(0, y0);
    const padY = (y1 - y0) * 0.15 || Math.abs(y1) * 0.1 || 1;
    const lo = cfg.zero ? y0 : (y0 >= 0 ? Math.max(0, y0 - padY) : y0 - padY);
    const y = d3.scaleLinear().domain([lo, y1 + padY]).nice(4);
    const svg = d3.select(el).append('svg').attr('width', W).attr('height', H).attr('role', 'img').attr('aria-label', cfg.label);
    const ticks = y.ticks(4);
    const meas = svg.append('g');
    const tw = d3.max(ticks, (t) => meas.append('text').text(cfg.yFmt(t)).node().getComputedTextLength()) || 30;
    meas.remove();
    const m = { l: Math.ceil(tw) + 10, r: cfg.hero ? 118 : 16, t: 12, b: 26 };
    y.range([H - m.b, m.t]);
    const x = d3.scaleLinear().domain(cfg.bars ? [x0 - 0.5, x1 + 0.5] : [x0, x1])
      .range([m.l + (cfg.bars ? 0 : 14), W - m.r - (cfg.bars ? 0 : 14)]);
    const g = svg.append('g');
    ticks.forEach((t) => {
      g.append('line').attr('x1', m.l).attr('x2', W - m.r).attr('y1', y(t)).attr('y2', y(t)).style('stroke', 'var(--grid)');
      g.append('text').attr('x', m.l - 8).attr('y', y(t)).attr('dy', '0.32em').attr('text-anchor', 'end').text(cfg.yFmt(t));
    });
    if (cfg.zero && y0 < 0) g.append('line').attr('x1', m.l).attr('x2', W - m.r).attr('y1', y(0)).attr('y2', y(0)).style('stroke', 'var(--axis)');
    const room = Math.max(1, Math.floor((W - m.l - m.r) / 62));
    const step = Math.max(1, Math.ceil((x1 - x0 + 1) / room));
    for (let i = x1; i >= x0; i -= step) {
      if (!cfg.bars && i !== x1 && x(x1) - x(i) < 64) continue;  // keep clear of the end label
      g.append('text').attr('x', x(i)).attr('y', H - 6)
        .attr('text-anchor', cfg.bars ? 'middle' : i === x1 ? 'end' : i === x0 ? 'start' : 'middle').text(xl(i));
    }
    if (cfg.bars) {
      const bw = Math.min(56, (x(x0 + 1) - x(x0)) * 0.55);
      S[0].pts.forEach((p) => {
        svg.append('rect').attr('x', x(p.i) - bw / 2).attr('width', bw).attr('y', y(Math.max(0, p.y)))
          .attr('height', Math.abs(y(p.y) - y(0))).attr('rx', 2).style('fill', S[0].color);
        svg.append('text').attr('x', x(p.i)).attr('y', y(Math.max(0, p.y)) - 6).attr('text-anchor', 'middle').style('fill', 'var(--ink)').text(cfg.yFmt(p.y));
      });
    } else {
      // Transit-map lines: thick strokes, round joins, open "station" dots at each data point.
      const line = d3.line().x((d) => x(d.i)).y((d) => y(d.y));
      const sw = cfg.hero ? 7 : 3;
      const animate = cfg.hero && !el.dataset.drawn && window.matchMedia('(prefers-reduced-motion: no-preference)').matches;
      el.dataset.drawn = '1';
      S.forEach((s, si) => {
        const path = svg.append('path').datum(s.pts).attr('d', line).attr('fill', 'none').attr('stroke-width', sw)
          .attr('stroke-linejoin', 'round').attr('stroke-linecap', 'round').style('stroke', s.color);
        const stations = svg.append('g');
        if (s.pts.length < 16) s.pts.forEach((p) => stations.append('circle').attr('cx', x(p.i)).attr('cy', y(p.y))
          .attr('r', cfg.hero ? 6 : 4).attr('stroke-width', cfg.hero ? 3.5 : 2.5).style('fill', 'var(--panel)').style('stroke', s.color));
        if (cfg.hero && s.pts.length) {
          const last = s.pts[s.pts.length - 1];
          const tag = svg.append('g').attr('class', 'tag').attr('transform', `translate(${x(last.i) + 14},${y(last.y)})`);
          const label = `${s.short} ${cfg.yFmt(last.y)}`;
          const txt = tag.append('text').attr('x', 10).attr('dy', '0.35em').text(label);
          const w = txt.node().getComputedTextLength() + 20;
          tag.insert('rect', 'text').attr('x', 0).attr('y', -12).attr('width', w).attr('height', 24).attr('rx', 12).style('fill', s.color);
          if (animate) { stations.style('opacity', 0); tag.style('opacity', 0); }
          if (animate) {
            const len = path.node().getTotalLength();
            path.attr('stroke-dasharray', `${len} ${len}`).attr('stroke-dashoffset', len)
              .transition().delay(si * 180).duration(1300).ease(d3.easeCubicOut).attr('stroke-dashoffset', 0)
              .on('end', () => path.attr('stroke-dasharray', null));
            stations.transition().delay(si * 180 + 900).duration(400).style('opacity', 1);
            tag.transition().delay(si * 180 + 1200).duration(400).style('opacity', 1);
          }
        }
      });
    }
    const tip = document.createElement('div'); tip.className = 'cre-tip'; tip.hidden = true; el.append(tip);
    const rule = svg.append('line').attr('y1', m.t).attr('y2', H - m.b).style('stroke', 'var(--axis)').style('display', 'none');
    const xsAll = [...new Set(all.map((d) => d.i))].sort((a, b) => a - b);
    const tol = cfg.kind === 'd' ? 3 : 0;
    svg.append('rect').attr('x', m.l).attr('y', m.t).attr('width', W - m.l - m.r).attr('height', H - m.t - m.b).attr('fill', 'transparent')
      .on('pointermove', (ev) => {
        const [px] = d3.pointer(ev);
        const xi = xsAll.reduce((a, b) => (Math.abs(x(b) - px) < Math.abs(x(a) - px) ? b : a));
        rule.attr('x1', x(xi)).attr('x2', x(xi)).style('display', null);
        tip.replaceChildren();
        const t = document.createElement('div'); t.className = 't'; t.textContent = tipLab[cfg.kind](xi); tip.append(t);
        S.forEach((s) => {
          const p = s.pts.reduce((a, q) => (Math.abs(q.i - xi) <= tol && (!a || Math.abs(q.i - xi) < Math.abs(a.i - xi)) ? q : a), null);
          if (!p) return;
          const r = document.createElement('div');
          const a = document.createElement('span'); a.textContent = s.name;
          const b = document.createElement('b'); b.textContent = cfg.yFmt(p.y, true);
          r.append(a, b); tip.append(r);
        });
        tip.hidden = false;
        const w = tip.offsetWidth, tx = x(xi) + 12;
        tip.style.left = (tx + w > W ? x(xi) - w - 12 : tx) + 'px';
        tip.style.top = m.t + 'px';
      })
      .on('pointerleave', () => { tip.hidden = true; rule.style('display', 'none'); });
  }

  const pctAx = (v) => d3.format('.1f')(v) + '%';
  const pct2Tip = (v, tip) => d3.format(tip ? '.2f' : '.1f')(v) + '%';
  const MK = ['Washington DC', 'Northern Virginia', 'Suburban Maryland'];
  const series = (rows, key) => rows.filter((r) => r.series === key);
  const SHORT = { 'Washington DC': 'DC', 'Northern Virginia': 'NoVA', 'Suburban Maryland': 'Sub. MD' };
  const CHARTS = {
    'hero': (D) => ({ kind: 'q', hero: true, label: 'Office vacancy by quarter for Washington DC, Northern Virginia and Suburban Maryland', yFmt: pctAx, height: 330,
      series: MK.map((mk, i) => ({ name: mk, short: SHORT[mk], color: COLORS[i], rows: D.office.filter((r) => r.market === mk), x: 'quarter', y: 'vacancy' })) }),
    'office': (D) => ({ kind: 'q', label: 'Office vacancy by quarter', yFmt: pctAx,
      series: MK.map((mk, i) => ({ name: mk, color: COLORS[i], rows: D.office.filter((r) => r.market === mk), x: 'quarter', y: 'vacancy' })) }),
    'ind-vac': (D) => ({ kind: 'q', label: 'Industrial vacancy by quarter', yFmt: pctAx, height: 210,
      series: ['Northern Virginia', 'Suburban Maryland'].map((mk, i) => ({ name: mk, color: COLORS[i + 1], rows: D.industrial.filter((r) => r.market === mk), x: 'quarter', y: 'vacancy' })) }),
    'ind-rent': (D) => ({ kind: 'q', label: 'Industrial asking rent by quarter', yFmt: (v) => '$' + d3.format('.2f')(v), height: 210,
      series: ['Northern Virginia', 'Suburban Maryland'].map((mk, i) => ({ name: mk, color: COLORS[i + 1], rows: D.industrial.filter((r) => r.market === mk), x: 'quarter', y: 'asking_rent' })) }),
    'mf-vac': (D) => ({ kind: 'q', label: 'Apartment vacancy', yFmt: pctAx, height: 210, series: [{ name: 'Vacancy', color: COLORS[3], rows: D.multifamily, x: 'quarter', y: 'vacancy' }] }),
    'mf-rent': (D) => ({ kind: 'q', label: 'Apartment rent growth', yFmt: (v) => sign(v, d3.format('.1f')(Math.abs(v))) + '%', height: 210, zero: true,
      series: [{ name: 'Rent growth', color: COLORS[3], rows: D.multifamily, x: 'quarter', y: 'rent_yoy' }] }),
    'dc': (D) => ({ kind: 'h', label: 'Data center vacancy', yFmt: pctAx, height: 200, bars: true, zero: true,
      series: [{ name: 'Vacancy', color: COLORS[1], rows: D.datacenter, x: 'period', y: 'vacancy' }] }),
    'fed': (D) => ({ kind: 'm', label: 'Federal jobs, DC metro', yFmt: (v) => d3.format(',.0f')(v) + 'K', height: 240,
      series: [{ name: 'Federal jobs', color: COLORS[3], rows: D.macro, x: 'month', y: 'dc_federal_k' }] }),
    '10y': (D) => ({ kind: 'm', label: '10-year Treasury yield', yFmt: pct2Tip, height: 210, series: [{ name: '10-yr yield', color: COLORS[3], rows: D.macro, x: 'month', y: 'treasury_10y' }] }),
    'unemp': (D) => ({ kind: 'm', label: 'DC metro unemployment', yFmt: pctAx, height: 210, series: [{ name: 'Unemployment', color: COLORS[4], rows: D.macro, x: 'month', y: 'dc_unemployment' }] }),
    'wk-rates': (D) => ({ kind: 'd', label: 'Weekly rates', yFmt: pct2Tip, height: 220, series: [
      { name: '10-yr Treasury', color: COLORS[3], rows: series(D.weekly, 'treasury_10y'), x: 'date', y: 'value' },
      { name: '30-yr mortgage', color: COLORS[4], rows: series(D.weekly, 'mortgage_30y'), x: 'date', y: 'value' }] }),
    'wk-claims': (D) => ({ kind: 'd', label: 'Weekly jobless claims', yFmt: (v) => d3.format(',')(v), height: 220, series: [
      { name: 'DC', color: COLORS[0], rows: series(D.weekly, 'claims_dc'), x: 'date', y: 'value' },
      { name: 'Virginia', color: COLORS[1], rows: series(D.weekly, 'claims_va'), x: 'date', y: 'value' },
      { name: 'Maryland', color: COLORS[2], rows: series(D.weekly, 'claims_md'), x: 'date', y: 'value' }] }),
    'wk-loans': (D) => ({ kind: 'd', label: 'Bank CRE loans', yFmt: (v) => '$' + d3.format(',.0f')(v) + 'B', height: 220,
      series: [{ name: 'Bank CRE loans', color: COLORS[3], rows: series(D.weekly, 'bank_cre_loans_bn'), x: 'date', y: 'value' }] }),
    'nat-rates': (D) => ({ kind: 'm', label: 'Fed funds vs 10-year Treasury', yFmt: pct2Tip, height: 210, series: [
      { name: 'Fed funds', color: COLORS[4], rows: D.national, x: 'month', y: 'fed_funds' },
      { name: '10-yr Treasury', color: COLORS[3], rows: D.macro, x: 'month', y: 'treasury_10y' }] }),
    'cpi': (D) => ({ kind: 'm', label: 'Inflation', yFmt: pctAx, height: 210, series: [{ name: 'CPI, YoY', color: COLORS[3], rows: D.cpi_yoy, x: 'month', y: 'cpi_yoy' }] }),
    'delinq': (D) => ({ kind: 'q', label: 'CRE loan delinquency', yFmt: pct2Tip, height: 220,
      series: [{ name: 'Delinquency rate', color: COLORS[4], rows: D.cre_delinquency, x: 'quarter', y: 'delinquency' }] }),
  };

  function drawCharts(D, scope) {
    (scope || document).querySelectorAll('[data-chart]').forEach((el) => {
      if (el.closest('[hidden]')) return;
      const make = CHARTS[el.dataset.chart];
      if (make) chart(el, make(D));
    });
  }

  // ---------- weekly takes (takes.md) ----------
  // Format: each take starts with "## YYYY-MM-DD | Headline", then optional
  // "Outlook:" and "Watching:" lines, then the write-up.
  function parseTakes(md) {
    const text = md.replace(/<!--[\s\S]*?-->/g, '');
    const out = [];
    text.split(/^## /m).slice(1).forEach((block) => {
      const lines = block.split(/\r?\n/);
      const m = lines.shift().match(/^(\d{4}-\d{2}-\d{2})\s*\|\s*(.+)$/);
      if (!m) return;
      const t = { week_of: m[1], headline: m[2].trim(), outlook: [], watching: '', body: [] };
      let para = [];
      const flush = () => { if (para.length) { t.body.push(para.join(' ')); para = []; } };
      lines.forEach((ln) => {
        const s = ln.trim();
        const o = s.match(/^Outlook:\s*(.+)$/i), w = s.match(/^Watching:\s*(.+)$/i);
        if (o) { o[1].split(',').forEach((pair) => { const [k, v] = pair.split('=').map((x) => (x || '').trim()); if (k && v) t.outlook.push([k, v]); }); }
        else if (w) t.watching = w[1].trim();
        else if (!s) flush();
        else para.push(s);
      });
      flush();
      out.push(t);
    });
    return out.sort((a, b) => (a.week_of < b.week_of ? 1 : -1));
  }

  function takeEl(t) {
    const art = document.createElement('article'); art.className = 'cre-entry';
    const w = document.createElement('div'); w.className = 'wk'; w.textContent = 'Week of ' + fmt.date(t.week_of);
    const h = document.createElement('h3'); h.textContent = t.headline;
    art.append(w, h);
    t.body.forEach((s) => { const p = document.createElement('p'); p.textContent = s; art.append(p); });
    if (t.outlook.length) {
      const chips = document.createElement('div'); chips.className = 'cre-chips';
      t.outlook.forEach(([k, v]) => {
        const c = document.createElement('span'); const lv = v.toLowerCase();
        c.className = 'cre-chip' + (lv.startsWith('bull') ? ' bull' : lv.startsWith('bear') ? ' bear' : '');
        c.textContent = `${k}: ${v}`; chips.append(c);
      });
      art.append(chips);
    }
    if (t.watching) { const p = document.createElement('p'); p.className = 'cre-note'; p.textContent = 'Watching next: ' + t.watching; art.append(p); }
    return art;
  }

  function renderTakes(md) {
    const latest = document.getElementById('take-latest'), archive = document.getElementById('take-archive');
    const takes = md == null ? null : parseTakes(md);
    latest.replaceChildren(); archive.replaceChildren();
    const msg = (el, s) => { const p = document.createElement('p'); p.className = 'cre-empty'; p.textContent = s; el.append(p); };
    if (takes == null) { msg(latest, 'The weekly takes didn’t load.'); return; }
    if (!takes.length) { msg(latest, 'The first weekly take is coming soon.'); msg(archive, 'Earlier weeks will collect here.'); return; }
    latest.append(takeEl(takes[0]));
    if (takes.length < 2) { msg(archive, 'Earlier weeks will collect here.'); return; }
    takes.slice(1).forEach((t) => {
      const d = document.createElement('details'); const s = document.createElement('summary');
      s.textContent = `Week of ${fmt.date(t.week_of)} · ${t.headline}`;
      d.append(s, takeEl(t)); archive.append(d);
    });
  }

  // ---------- tabs ----------
  function setupTabs(D) {
    const tabs = document.querySelectorAll('.cre-tab'), panels = document.querySelectorAll('.cre-panel');
    const show = (id, push) => {
      const panel = document.getElementById(id);
      if (!panel || !panel.classList.contains('cre-panel')) return;
      panels.forEach((p) => { p.hidden = p !== panel; });
      tabs.forEach((t) => t.setAttribute('aria-selected', String(t.dataset.tab === id)));
      if (push) history.replaceState(null, '', '#' + id);
      if (D) drawCharts(D, panel);
    };
    tabs.forEach((t) => t.addEventListener('click', () => show(t.dataset.tab, true)));
    const h = location.hash.slice(1); if (h) show(h, false);
    window.addEventListener('beforeprint', () => { panels.forEach((p) => { p.hidden = false; }); if (D) drawCharts(D); });
  }

  // ---------- start ----------
  async function getJSON(name) { const r = await fetch(`data/${name}.json`, { cache: 'no-cache' }); if (!r.ok) throw new Error(name); return r.json(); }

  async function main() {
    fetch('takes.md', { cache: 'no-cache' }).then((r) => (r.ok ? r.text() : null)).catch(() => null).then(renderTakes);
    let D;
    try {
      const vals = await Promise.all(FILES.map(getJSON));
      D = Object.fromEntries(FILES.map((f, i) => [f, vals[i]]));
    } catch (e) {
      document.querySelectorAll('[data-chart]').forEach((el) => { el.innerHTML = '<p class="cre-err">The data didn’t load. Please refresh the page.</p>'; });
      setupTabs(null);
      return;
    }
    Object.assign(D, {
      office_latest: latestByMarket(D.office), industrial_latest: latestByMarket(D.industrial),
      mf_latest: mfLatest(D.multifamily), dc_latest: dcLatest(D.datacenter), macro_latest: macroLatest(D.macro),
      weekly_latest: weeklyLatest(D.weekly), national_latest: nationalLatest(D.national),
      cpi_yoy: cpiYoy(D.national), delinq_latest: delinqLatest(D.cre_delinquency),
    });
    fillValues(D); marketCards(D); tables(D);
    setupTabs(D);
    drawCharts(D);
    fetch('data/meta.json', { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : null)).then((m) => {
      const el = document.getElementById('refreshed');
      if (el && m && m.refreshed) el.textContent = fmt.date(m.refreshed.slice(0, 10));
    }).catch(() => {});
    let tmr; window.addEventListener('resize', () => { clearTimeout(tmr); tmr = setTimeout(() => drawCharts(D), 150); });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', main); else main();
})();
