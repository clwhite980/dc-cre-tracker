/* DC Metro CRE Tracker — loads the JSON files in /data, works out the latest
   readings, and draws the cards, charts, tables and weekly takes. */
(() => {
  'use strict';
  const FILES = ['office', 'industrial', 'multifamily', 'datacenter', 'macro', 'weekly', 'national', 'cre_delinquency'];
  const OPTIONAL = ['leading', 'federal_leases', 'office_jobs', 'rents'];   // newer files: the page still works without them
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
    'lead-sloos': (D) => ({ kind: 'q', label: 'Net share of banks tightening CRE lending standards', yFmt: (v) => d3.format('.0f')(v) + '%', height: 230, zero: true,
      series: [['nonres', 'Office, retail, industrial', 3], ['multifamily', 'Apartments', 4], ['construction', 'Construction', 1]]
        .map(([k, n, c]) => ({ name: n, color: COLORS[c], rows: (D.leading || {}).lending || [], x: 'quarter', y: k })) }),
    'lead-prices': (D) => ({ kind: 'q', label: 'Commercial property prices, year over year', yFmt: (v) => sign(v, d3.format('.0f')(Math.abs(v))) + '%', height: 230, zero: true,
      series: [{ name: 'Price change, YoY', color: COLORS[3], rows: (D.leading || {}).cre_prices || [], x: 'quarter', y: 'yoy' }] }),
    'lead-permits': (D) => ({ kind: 'm', label: 'Apartment permits, DC metro, trailing 12 months', yFmt: (v) => d3.format(',.0f')(v), height: 230,
      series: [{ name: 'Units, last 12 months', color: COLORS[3], rows: (D.leading || {}).permits || [], x: 'month', y: 'multi_12m' }] }),
    'lead-costs': (D) => ({ kind: 'm', label: 'Construction material costs, year over year', yFmt: (v) => sign(v, d3.format('.0f')(Math.abs(v))) + '%', height: 230, zero: true,
      series: [{ name: 'Cost change, YoY', color: COLORS[4], rows: (D.leading || {}).costs || [], x: 'month', y: 'yoy' }] }),
  };

  // Office-type jobs, each indexed to Dec 2024 = 100
  function ojobsIndex(D) {
    const base = '2024-12';
    const idxRows = (rows, f) => {
      const b = rows.find((r) => r.month === base && r[f] != null);
      return b ? rows.filter((r) => r[f] != null && r.month >= '2023-01').map((r) => ({ month: r.month, v: r1((r[f] / b[f]) * 1000) / 10 })) : [];
    };
    const oj = D.office_jobs || [];
    return [['Federal government', idxRows(D.macro, 'dc_federal_k'), 0], ['Professional & business services', idxRows(oj, 'prof_business_k'), 3],
      ['Financial activities', idxRows(oj, 'financial_k'), 4], ['Information', idxRows(oj, 'information_k'), 1]];
  }
  CHARTS['ojobs-index'] = (D) => ({ kind: 'm', label: 'Office-type jobs indexed to December 2024', yFmt: (v) => d3.format('.0f')(v), height: 250,
    series: ojobsIndex(D).map(([n, rows, c]) => ({ name: n, color: COLORS[c], rows, x: 'month', y: 'v' })) });

  function drawCharts(D, scope) {
    (scope || document).querySelectorAll('[data-chart]').forEach((el) => {
      if (el.closest('[hidden]')) return;
      const make = CHARTS[el.dataset.chart];
      if (make) chart(el, make(D));
    });
  }


  // ---------- outlook: cycle clock ----------
  // Rule: vacancy above/below a balanced level, and its direction over ~4 quarters.
  // Balanced levels are stated assumptions, shown next to each sector.
  const PHASES = [
    { name: 'Recovery', from: 180, hint: 'Vacancy high but falling' },
    { name: 'Expansion', from: 270, hint: 'Vacancy low and falling' },
    { name: 'Oversupply', from: 0, hint: 'Vacancy low but rising' },
    { name: 'Downturn', from: 90, hint: 'Vacancy high and rising' },
  ];

  function trend(rows, key, idxFn, span) {
    const rs = rows.filter((r) => r.vacancy != null).sort((a, b) => idxFn(a[key]) - idxFn(b[key]));
    if (!rs.length) return null;
    const cur = rs[rs.length - 1];
    // compare with the oldest reading in the last `span` periods, but only if it is at least half that far back
    const back = rs.filter((r) => idxFn(r[key]) >= idxFn(cur[key]) - span && idxFn(r[key]) <= idxFn(cur[key]) - Math.ceil(span / 2));
    const base = back[0] || null;
    return { cur, base };
  }

  function cycleSectors(D) {
    const S = [];
    const add = (label, code, color, t, normal, gmax, period, fmtP) => {
      if (!t) return;
      const v = t.cur.vacancy, gap = v - normal;
      const d = t.base ? Math.round((v - t.base.vacancy) * 100) : null;
      let phase, f;
      if (d == null) { phase = null; }
      else if (Math.abs(d) <= 10) { phase = gap > 0 ? 'Trough' : 'Peak'; }
      else if (d < 0) { phase = gap > 0 ? 'Recovery' : 'Expansion'; }
      else { phase = gap < 0 ? 'Oversupply' : 'Downturn'; }
      const g = Math.min(Math.abs(gap) / gmax, 1);
      f = { Recovery: 1 - g, Expansion: g, Oversupply: 1 - g, Downturn: g }[phase];
      let ang = phase === 'Trough' ? 180 : phase === 'Peak' ? 0 : null;
      if (f != null) ang = PHASES.find((p) => p.name === phase).from + 90 * Math.min(0.9, Math.max(0.1, f));
      S.push({ label, code, color, v, normal, d, phase, ang,
        when: fmtP(t.cur[period]), since: t.base ? fmtP(t.base[period]) : null });
    };
    const off = (mk) => trend(D.office.filter((r) => r.market === mk), 'quarter', qi, 4);
    const ind = (mk) => trend(D.industrial.filter((r) => r.market === mk), 'quarter', qi, 4);
    add('Office, Washington DC', 'O', COLORS[0], off('Washington DC'), 15, 8, 'quarter', fmt.q);
    add('Office, Northern Virginia', 'O', COLORS[1], off('Northern Virginia'), 15, 8, 'quarter', fmt.q);
    add('Office, Suburban Maryland', 'O', COLORS[2], off('Suburban Maryland'), 15, 8, 'quarter', fmt.q);
    add('Industrial, Northern Virginia', 'I', COLORS[1], ind('Northern Virginia'), 7, 4, 'quarter', fmt.q);
    add('Industrial, Suburban Maryland', 'I', COLORS[2], ind('Suburban Maryland'), 7, 4, 'quarter', fmt.q);
    add('Apartments, DC metro', 'A', COLORS[3], trend(D.multifamily, 'quarter', qi, 4), 5, 3, 'quarter', fmt.q);
    add('Data centers, Northern Virginia', 'D', COLORS[4], trend(D.datacenter, 'period', hi, 2), 5, 5, 'period', fmt.h);
    return S;
  }

  function drawBoard(D) {
    const el = document.getElementById('hero-board');
    if (!el) return;
    const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const groups = [];
    cycleSectors(D).forEach((s) => {
      const [sector, place] = s.label.split(', ');
      let g = groups.find((x) => x.sector === sector);
      if (!g) { g = { sector, color: s.color, rows: [] }; groups.push(g); }
      g.rows.push({ ...s, place });
    });
    el.innerHTML = groups.map((g) => `<div class="bd" style="--c:${g.color}"><div class="bd-k">${esc(g.sector)}</div>` +
      g.rows.map((s) => {
        const ch = s.d == null ? esc(s.when) : `<span class="${s.d < 0 ? 'ok' : s.d > 0 ? 'bad' : ''}">${fmt.bps(s.d)}</span> since ${esc(s.since)}`;
        return `<div class="bd-row"><div class="bd-place">${esc(s.place || '')}${s.phase ? ` <i>${esc(s.phase)}</i>` : ''}</div>` +
          `<div class="bd-v">${fmt.pct(s.v)}</div><div class="bd-s">${ch}</div></div>`;
      }).join('') + `</div>`).join('');
  }

  function drawCycle(D) {
    const box = document.getElementById('cycle-clock'), list = document.getElementById('cycle-list');
    if (!box || box.closest('[hidden]')) return;
    const S = cycleSectors(D);
    box.replaceChildren();
    const W = Math.min(box.clientWidth, 440), H = W, cx = W / 2, cy = H / 2, R = W / 2 - 58;
    const svg = d3.select(box).append('svg').attr('width', W).attr('height', H).attr('viewBox', `0 0 ${W} ${H}`);
    const pt = (deg, r) => [cx + r * Math.sin((deg * Math.PI) / 180), cy - r * Math.cos((deg * Math.PI) / 180)];
    const arc = d3.arc().innerRadius(R - 9).outerRadius(R + 9).cornerRadius(9).padAngle(0.05);
    const tints = { Recovery: 'var(--md)', Expansion: 'var(--rate)', Oversupply: 'var(--va)', Downturn: 'var(--dc)' };
    PHASES.forEach((p) => {
      svg.append('path').attr('transform', `translate(${cx},${cy})`)
        .attr('d', arc({ startAngle: (p.from * Math.PI) / 180, endAngle: ((p.from + 90) * Math.PI) / 180 }))
        .style('fill', tints[p.name]).style('opacity', 0.22);
      const [lx, ly] = pt(p.from + 45, R + 36);
      svg.append('text').attr('class', 'ph').attr('x', lx).attr('y', ly).attr('text-anchor', 'middle').attr('dy', '0.35em').text(p.name);
    });
    // direction of travel
    [['Peak', 0, -1], ['Trough', 180, 1]].forEach(([t, deg, s]) => {
      const [x, y] = pt(deg, R - 30);
      svg.append('text').attr('class', 'pk').attr('x', x).attr('y', y + s * 2).attr('text-anchor', 'middle').attr('dy', '0.35em').text(t);
    });
    svg.append('text').attr('class', 'mid').attr('x', cx).attr('y', cy - 8).attr('text-anchor', 'middle').text('Markets move');
    svg.append('text').attr('class', 'mid').attr('x', cx).attr('y', cy + 10).attr('text-anchor', 'middle').text('clockwise ↻');
    // stack sectors that land near each other by nudging them inward
    const placed = [];
    S.filter((s) => s.ang != null).sort((a, b) => a.ang - b.ang).forEach((s) => {
      let r = R;
      while (placed.some((p) => Math.abs(p.ang - s.ang) < 14 && p.r === r)) r -= 26;
      placed.push({ ang: s.ang, r });
      const [x, y] = pt(s.ang, r);
      const g = svg.append('g').attr('transform', `translate(${x},${y})`);
      g.append('title').text(`${s.label}: ${s.phase}`);
      g.append('circle').attr('r', 12).style('fill', s.color).style('stroke', 'var(--panel)').attr('stroke-width', 3);
      g.append('text').attr('class', 'bul').attr('text-anchor', 'middle').attr('dy', '0.35em').text(s.code);
    });
    list.replaceChildren();
    S.forEach((s) => {
      const row = document.createElement('div'); row.className = 'cyc';
      const b = document.createElement('span'); b.className = 'bullet'; b.style.background = s.color; b.textContent = s.code;
      const body = document.createElement('div');
      const h = document.createElement('div'); h.className = 'cyc-h';
      const name = document.createElement('b'); name.textContent = s.label;
      const ph = document.createElement('span'); ph.className = 'cyc-ph'; ph.textContent = s.phase || 'Not enough history yet';
      ph.style.color = { Recovery: 'var(--md)', Expansion: 'var(--rate)', Oversupply: 'var(--va)', Downturn: 'var(--dc)' }[s.phase] || 'var(--muted)';
      h.append(name, ph);
      const p = document.createElement('div'); p.className = 'cre-sub';
      const dir = s.d == null ? 'not enough earlier readings to judge direction' : `${fmt.bps(s.d)} since ${s.since}`;
      p.textContent = `Vacancy ${fmt.pct(s.v)} in ${s.when} (${dir}); balanced level used: ${s.normal}%`;
      body.append(h, p); row.append(b, body); list.append(row);
    });
  }

  // ---------- outlook: five-year ranges ----------
  function lastYears(pts, years, idxFn) {
    if (!pts.length) return [];
    const end = idxFn(pts[pts.length - 1].t);
    const span = idxFn === mi ? years * 12 : years * 4;
    return pts.filter((p) => idxFn(p.t) > end - span);
  }

  function rangeRows(D) {
    const L = D.leading || {};
    const mk = (rows, t, v) => rows.filter((r) => r[v] != null).map((r) => ({ t: r[t], v: r[v] }));
    const nfYoy = D.macro.filter((r) => r.dc_nonfarm_k != null).map((r) => {
      const b = D.macro.find((x) => mi(x.month) === mi(r.month) - 12 && x.dc_nonfarm_k != null);
      return b ? { t: r.month, v: Math.round((r.dc_nonfarm_k - b.dc_nonfarm_k) * 1000) } : null;
    }).filter(Boolean);
    const k = (v) => sign(v, d3.format(',.1f')(Math.abs(v) / 1000) + 'K');
    return [
      { label: '10-year Treasury yield', pts: mk(D.macro, 'month', 'treasury_10y'), f: fmt.pct2, idx: mi, hint: 'Higher means pricier debt and pressure on values' },
      { label: 'Fed funds rate', pts: mk(D.national, 'month', 'fed_funds'), f: fmt.pct2, idx: mi, hint: 'Sets the cost of floating-rate and construction loans' },
      { label: 'Inflation (CPI, YoY)', pts: mk(D.cpi_yoy, 'month', 'cpi_yoy'), f: fmt.pct, idx: mi, hint: 'Keeps long-term rates high when it runs hot' },
      { label: 'DC metro jobs, YoY change', pts: nfYoy, f: k, idx: mi, hint: 'The demand side for every property type' },
      { label: 'Federal jobs, DC metro', pts: mk(D.macro, 'month', 'dc_federal_k').map((p) => ({ t: p.t, v: p.v * 1000 })), f: fmt.k, idx: mi, hint: 'The region’s anchor office tenant' },
      { label: 'DC metro unemployment', pts: mk(D.macro, 'month', 'dc_unemployment'), f: fmt.pct, idx: mi, hint: 'Not seasonally adjusted' },
      { label: 'Banks tightening CRE loans', pts: mk(L.lending || [], 'quarter', 'nonres'), f: (v) => d3.format('.1f')(v) + '%', idx: qi, hint: 'Net share tightening, nonresidential CRE' },
      { label: 'Commercial property prices, YoY', pts: mk(L.cre_prices || [], 'quarter', 'yoy'), f: fmt.spct, idx: qi, hint: 'U.S. index; turns before fundamentals do' },
      { label: 'Apartment permits, 12 months', pts: mk(L.permits || [], 'month', 'multi_12m'), f: fmt.int, idx: mi, hint: 'DC metro; tomorrow’s supply' },
      { label: 'Construction material costs, YoY', pts: mk(L.costs || [], 'month', 'yoy'), f: fmt.spct, idx: mi, hint: 'Faster cost growth means fewer new starts' },
      { label: 'CRE loan delinquency', pts: mk(D.cre_delinquency, 'quarter', 'delinquency'), f: fmt.pct2, idx: qi, hint: 'U.S. banks, 30+ days past due' },
    ].map((r) => {
      const pts = lastYears(r.pts.sort((a, b) => r.idx(a.t) - r.idx(b.t)), 5, r.idx);
      if (pts.length < 8) return null;
      const cur = pts[pts.length - 1];
      const lo = d3.min(pts, (p) => p.v), hiV = d3.max(pts, (p) => p.v);
      const below = pts.filter((p) => p.v < cur.v).length / (pts.length - 1);
      return { ...r, pts, cur, lo, hi: hiV, pct: Math.round(below * 100), when: r.idx === mi ? fmt.month(cur.t) : fmt.q(cur.t),
        first: r.idx === mi ? fmt.month(pts[0].t) : fmt.q(pts[0].t) };
    }).filter(Boolean);
  }

  function describePct(r) {
    if (r.cur.v >= r.hi) return 'Highest in five years';
    if (r.cur.v <= r.lo) return 'Lowest in five years';
    if (r.pct >= 50) return `Higher than ${r.pct}% of the last five years`;
    return `Lower than ${100 - r.pct}% of the last five years`;
  }

  function drawRanges(D) {
    const box = document.getElementById('ranges');
    if (!box) return;
    box.replaceChildren();
    rangeRows(D).forEach((r) => {
      const row = document.createElement('div'); row.className = 'rng';
      const a = document.createElement('div'); a.className = 'rng-l';
      const t = document.createElement('b'); t.textContent = r.label;
      const h = document.createElement('span'); h.className = 'cre-sub'; h.textContent = r.hint;
      a.append(t, h);
      const v = document.createElement('div'); v.className = 'rng-v';
      const vv = document.createElement('b'); vv.textContent = r.f(r.cur.v);
      const vw = document.createElement('span'); vw.className = 'cre-sub'; vw.textContent = r.when;
      v.append(vv, vw);
      const bar = document.createElement('div'); bar.className = 'rng-b';
      const track = document.createElement('div'); track.className = 'rng-track';
      const span = r.hi - r.lo || 1;
      const x = ((r.cur.v - r.lo) / span) * 100;
      const fill = document.createElement('i'); fill.className = 'rng-fill'; fill.style.width = x + '%';
      const dot = document.createElement('i'); dot.className = 'rng-dot'; dot.style.left = x + '%';
      track.append(fill, dot);
      const ends = document.createElement('div'); ends.className = 'rng-ends';
      const e0 = document.createElement('span'); e0.textContent = r.f(r.lo);
      const e1 = document.createElement('span'); e1.textContent = r.f(r.hi);
      ends.append(e0, e1);
      const d = document.createElement('div'); d.className = 'rng-d';
      d.textContent = `${describePct(r)} (since ${r.first})`;
      if (r.pct >= 90 || r.pct <= 10) d.classList.add('edge');
      bar.append(track, ends, d);
      row.append(a, v, bar);
      box.append(row);
    });
  }

  // ---------- outlook: federal lease expirations ----------
  function drawFederal(D) {
    const F = D.federal_leases;
    const cards = document.getElementById('fed-cards'), bars = document.getElementById('fed-bars'), top = document.getElementById('fed-top');
    if (!cards || !F) { if (bars && !F) bars.innerHTML = '<p class="cre-empty">Lease data isn’t available yet.</p>'; return; }
    document.getElementById('fed-asof').textContent = fmt.date(F.as_of);
    document.getElementById('fed-horizon').textContent = fmt.date(F.horizon);
    const nearBuckets = F.buckets.slice(0, 4); // past due, rest of this year, next two years
    cards.replaceChildren();
    MK.forEach((m) => {
      const rows = F.by_year.filter((r) => r.market === m);
      const near = rows.filter((r) => nearBuckets.includes(r.bucket));
      const n = d3.sum(near, (r) => r.leases), tot = (F.totals[m] || {}).leases || 0;
      const c = document.createElement('div'); c.className = 'cre-card'; c.dataset.market = m;
      const h = document.createElement('div'); h.className = 'cre-card-h'; h.textContent = m === 'Washington DC' ? 'Washington, DC' : m;
      const big = document.createElement('div'); big.className = 'cre-big'; big.textContent = tot ? Math.round((n / tot) * 100) + '%' : '—';
      const sub = document.createElement('div'); sub.className = 'cre-sub';
      sub.textContent = `of ${tot} GSA leases are past due or expire by ${F.horizon.slice(0, 4)} (${n} leases in ${d3.sum(near, (r) => r.buildings)} buildings)`;
      c.append(h, big, sub); cards.append(c);
    });
    if (!bars.closest('[hidden]')) {
      bars.replaceChildren();
      const W = bars.clientWidth, H = 250, m = { l: 34, r: 8, t: 16, b: 28 };
      const svg = d3.select(bars).append('svg').attr('width', W).attr('height', H).attr('role', 'img').attr('aria-label', 'GSA leases expiring by year and market');
      const x0 = d3.scaleBand().domain(F.buckets).range([m.l, W - m.r]).paddingInner(0.22);
      const x1 = d3.scaleBand().domain(MK).range([0, x0.bandwidth()]).padding(0.08);
      const ymax = d3.max(F.by_year, (r) => r.leases);
      const y = d3.scaleLinear().domain([0, ymax]).nice(4).range([H - m.b, m.t]);
      y.ticks(4).forEach((t) => {
        svg.append('line').attr('x1', m.l).attr('x2', W - m.r).attr('y1', y(t)).attr('y2', y(t)).style('stroke', 'var(--grid)');
        svg.append('text').attr('x', m.l - 6).attr('y', y(t)).attr('dy', '0.32em').attr('text-anchor', 'end').text(t);
      });
      const narrow = W < 560;
      F.buckets.forEach((b) => {
        svg.append('text').attr('x', x0(b) + x0.bandwidth() / 2).attr('y', H - 8).attr('text-anchor', 'middle')
          .text(narrow ? b.replace('Rest of ', '').replace('Past due', 'Past') : b);
        MK.forEach((mk, i) => {
          const r = F.by_year.find((q) => q.market === mk && q.bucket === b);
          if (!r) return;
          const rect = svg.append('rect').attr('x', x0(b) + x1(mk)).attr('width', x1.bandwidth()).attr('y', y(r.leases))
            .attr('height', y(0) - y(r.leases)).attr('rx', 2).style('fill', COLORS[i]);
          rect.append('title').text(`${mk}, ${b}: ${r.leases} leases in ${r.buildings} buildings`);
        });
      });
    }
    top.replaceChildren();
    const hr = top.createTHead().insertRow();
    [['Building', ''], ['Market', ''], ['Building size (SF)', 'r'], ['Earliest expiration', 'r'], ['Leases', 'r']].forEach(([t, c]) => {
      const th = document.createElement('th'); th.textContent = t; if (c) th.className = c; hr.append(th);
    });
    const tb = top.createTBody();
    F.top.forEach((r) => {
      const tr = tb.insertRow();
      const name = tr.insertCell(); const b = document.createElement('b'); b.textContent = r.name; name.append(b, document.createTextNode(` · ${r.address}, ${r.city}`));
      tr.insertCell().textContent = SHORT[r.market];
      const c2 = tr.insertCell(); c2.className = 'r'; c2.textContent = d3.format(',')(r.building_rsf);
      const c3 = tr.insertCell(); c3.className = 'r'; c3.textContent = fmt.date(r.expires) + (r.expires < F.as_of ? ' (past due)' : '');
      const c4 = tr.insertCell(); c4.className = 'r'; c4.textContent = r.leases;
    });
  }

  // ---------- outlook: rate sensitivity calculator ----------
  function setupCalc(D) {
    const $ = (id) => document.getElementById(id);
    if (!$('calc')) return;
    const ten = (weeklyLatest(D.weekly).find((r) => r.series === 'treasury_10y') || {}).value;
    const money = (v) => (Math.abs(v) >= 1e6 ? '$' + d3.format(',.2f')(v / 1e6) + 'M' : '$' + d3.format(',.0f')(v));
    const run = () => {
      const noi = Math.max(0, +$('calc-noi').value || 0), cap = Math.max(0.5, +$('calc-cap').value || 6.5);
      const ltv = Math.min(95, Math.max(0, +$('calc-ltv').value || 0)) / 100, mv = +$('calc-move').value;
      const cap1 = cap + mv / 100, v0 = noi / (cap / 100), v1 = noi / (cap1 / 100);
      const loan = v0 * ltv, e0 = v0 - loan, e1 = v1 - loan;
      const dv = (v1 / v0 - 1) * 100, de = e0 > 0 ? (e1 / e0 - 1) * 100 : null;
      $('calc-move-out').textContent = mv === 0 ? '0 bps' : fmt.bps(mv) + ` (to ${d3.format('.2f')(cap1)}%)`;
      $('calc-v0').textContent = money(v0); $('calc-v1').textContent = money(v1);
      const set = (el, v) => { el.textContent = v == null ? 'n/a' : fmt.spct(v); el.className = v == null || Math.abs(v) < 0.05 ? '' : v < 0 ? 'cre-bad' : 'cre-good'; };
      set($('calc-dv'), dv); set($('calc-de'), de);
      if (e1 < 0) $('calc-de').textContent += ' (underwater)';
      $('calc-spread').textContent = ten != null
        ? `At a ${d3.format('.2f')(cap1)}% cap rate, the property yields ${fmt.bps(Math.round((cap1 - ten) * 100)).replace('+', '')} over today’s ${fmt.pct2(ten)} 10-year Treasury. That gap is the extra return for owning property instead of a risk-free bond; when it gets thin, buyers tend to step back.`
        : '';
      const el = $('calc-chart');
      if (el.closest('[hidden]')) return;
      el.replaceChildren();
      const W = el.clientWidth, H = 170, m = { l: 44, r: 12, t: 10, b: 26 };
      const xs = d3.range(-150, 301, 25);
      const pts = xs.map((b) => ({ b, v: (cap / (cap + b / 100) - 1) * 100 }));
      const x = d3.scaleLinear().domain([-150, 300]).range([m.l, W - m.r]);
      const y = d3.scaleLinear().domain(d3.extent(pts, (p) => p.v)).nice(4).range([H - m.b, m.t]);
      const svg = d3.select(el).append('svg').attr('width', W).attr('height', H).attr('role', 'img').attr('aria-label', 'Value change for each cap rate move');
      y.ticks(4).forEach((t) => {
        svg.append('line').attr('x1', m.l).attr('x2', W - m.r).attr('y1', y(t)).attr('y2', y(t)).style('stroke', t === 0 ? 'var(--axis)' : 'var(--grid)');
        svg.append('text').attr('x', m.l - 6).attr('y', y(t)).attr('dy', '0.32em').attr('text-anchor', 'end').text(sign(t, Math.abs(t)) + '%');
      });
      [-150, 0, 150, 300].forEach((b) => svg.append('text').attr('x', x(b)).attr('y', H - 6).attr('text-anchor', b === -150 ? 'start' : b === 300 ? 'end' : 'middle').text(b === 0 ? '0' : sign(b, Math.abs(b)) + ' bps'));
      svg.append('path').datum(pts).attr('d', d3.line().x((p) => x(p.b)).y((p) => y(p.v)).curve(d3.curveMonotoneX))
        .attr('fill', 'none').attr('stroke-width', 3).attr('stroke-linecap', 'round').style('stroke', 'var(--rate)');
      svg.append('circle').attr('cx', x(mv)).attr('cy', y(dv)).attr('r', 6).attr('stroke-width', 3).style('fill', 'var(--panel)').style('stroke', 'var(--ink)');
    };
    ['calc-noi', 'calc-cap', 'calc-ltv', 'calc-move'].forEach((id) => $(id).addEventListener('input', run));
    run();
    return run;
  }

  let calcRun = null;
  function drawOutlook(D) {
    drawCycle(D); drawRanges(D); drawFederal(D);
    if (calcRun) calcRun();
  }

  // ---------- office: who is filling the desks ----------
  function officeJobs(D) {
    const oj = D.office_jobs;
    if (!oj || !oj.length) return null;
    const tot = (r) => r.prof_business_k + r.financial_k + r.information_k;
    const rs = [...oj].sort((a, b) => mi(a.month) - mi(b.month));
    const cur = rs[rs.length - 1], dec = rs.find((r) => r.month === '2024-12'), yago = rs.find((r) => mi(r.month) === mi(cur.month) - 12);
    const fed = D.macro.filter((r) => r.dc_federal_k != null).sort((a, b) => mi(a.month) - mi(b.month));
    const fcur = fed[fed.length - 1], fdec = fed.find((r) => r.month === '2024-12');
    return {
      month: cur.month, priv: tot(cur) * 1000, privSince: dec ? Math.round((tot(cur) - tot(dec)) * 1000) : null,
      privYoy: yago ? Math.round((tot(cur) - tot(yago)) * 1000) : null,
      fed: fcur.dc_federal_k * 1000, fedMonth: fcur.month, fedSince: fdec ? Math.round((fcur.dc_federal_k - fdec.dc_federal_k) * 1000) : null,
      parts: [['Professional & business services', 'prof_business_k'], ['Financial activities', 'financial_k'], ['Information', 'information_k']]
        .map(([n, k]) => ({ name: n, now: cur[k] * 1000, since: dec ? Math.round((cur[k] - dec[k]) * 1000) : null })),
    };
  }

  function drawOfficeJobs(D) {
    const box = document.getElementById('ojobs-cards');
    if (!box) return;
    const J = officeJobs(D);
    box.replaceChildren();
    if (!J) { box.innerHTML = '<p class="cre-empty">Office job data loads after the next data refresh.</p>'; return; }
    const card = (h, v, sub, good) => {
      const c = document.createElement('div'); c.className = 'cre-card';
      const a = document.createElement('div'); a.className = 'cre-card-h'; a.textContent = h;
      const b = document.createElement('div'); b.className = 'cre-big'; b.textContent = v;
      if (good != null && good !== 0) b.classList.add(good > 0 ? 'cre-good' : 'cre-bad');
      const s2 = document.createElement('div'); s2.className = 'cre-sub'; s2.textContent = sub;
      c.append(a, b, s2); box.append(c);
    };
    const net = J.privSince != null && J.fedSince != null ? J.privSince + J.fedSince : null;
    card('Private office-type jobs', fmt.k(J.priv), `${fmt.month(J.month)} · ${J.privYoy == null ? '' : fmt.signedk(J.privYoy) + ' over 12 months'}`);
    card('Private change since Dec 2024', J.privSince == null ? '—' : fmt.signedk(J.privSince), 'Consulting, law, tech, finance and similar', J.privSince);
    card('Federal change since Dec 2024', J.fedSince == null ? '—' : fmt.signedk(J.fedSince), `Federal government jobs, ${fmt.month(J.fedMonth)}`, J.fedSince);
    card('All office-type jobs, net', net == null ? '—' : fmt.signedk(net), 'Private plus federal since Dec 2024', net);
    const slider = document.getElementById('dem-sf');
    const run = () => {
      const sf = +slider.value;
      document.getElementById('dem-sf-out').textContent = sf + ' SF';
      const rows = document.getElementById('dem-rows'); rows.replaceChildren();
      const line = (label, jobs) => {
        const r = document.createElement('div'); r.className = 'calc-row';
        const a = document.createElement('span'); a.textContent = `${label} (${fmt.signedk(jobs)} jobs)`;
        const b = document.createElement('b'); b.textContent = msf(jobs * sf);
        r.append(a, b); rows.append(r);
      };
      line('Federal', J.fedSince); line('Private office-type', J.privSince);
      const tot = document.getElementById('dem-total');
      tot.textContent = msf(net * sf); tot.className = net < 0 ? 'cre-bad' : 'cre-good';
      document.getElementById('dem-note').textContent = `That is roughly ${d3.format(',.0f')(Math.abs(net * sf) / 500000)} buildings of 500,000 SF${net < 0 ? ' worth of demand gone' : ' of new demand'}. Reported vacancy has moved far less, because many of these workers were part-remote, some federal jobs were never in leased space, and tenants usually give space back only when a lease ends. The gap between job math and vacancy is space that could still come back to market.`;
    };
    const msf = (v) => sign(v, d3.format(',.1f')(Math.abs(v) / 1e6)) + 'M SF';
    if (net == null) return;
    slider.oninput = run; run();
  }

  // ---------- multifamily: rent by neighborhood ----------
  let rentSort = 'rent';
  function drawRents(D) {
    const box = document.getElementById('rents');
    const R = D.rents;
    if (!box || !R || !R.areas || !R.areas.length) return;
    const mcol = { 'Washington DC': COLORS[0], 'Northern Virginia': COLORS[1], 'Suburban Maryland': COLORS[2] };
    const areas = [...R.areas].sort((a, b) => (b[rentSort] ?? -1e9) - (a[rentSort] ?? -1e9));
    const isRent = rentSort === 'rent';
    const vals = areas.map((a) => a[rentSort]).filter((v) => v != null);
    const lo = isRent ? 0 : Math.min(0, d3.min(vals)), hiV = Math.max(0, d3.max(vals)) || 1;
    const span = hiV - lo || 1;
    box.replaceChildren();
    areas.forEach((a, i) => {
      const v = a[rentSort];
      const row = document.createElement('div'); row.className = 'rent';
      row.style.setProperty('--d', `${i * 18}ms`);
      const n = document.createElement('div'); n.className = 'rent-n';
      const b = document.createElement('i'); b.className = 'dot'; b.style.background = mcol[a.market];
      const t = document.createElement('span'); t.textContent = a.name;
      const z = document.createElement('small'); z.textContent = a.zip;
      n.append(b, t, z);
      const track = document.createElement('div'); track.className = 'rent-t';
      if (v != null) {
        const bar = document.createElement('i'); bar.className = 'rent-b'; bar.style.background = mcol[a.market];
        const x0 = ((Math.min(0, v) - lo) / span) * 100, w = (Math.abs(v) / span) * 100;
        bar.style.left = x0 + '%'; bar.style.width = Math.max(w, 0.6) + '%';
        track.append(bar);
        if (!isRent && lo < 0) { const zl = document.createElement('i'); zl.className = 'rent-0'; zl.style.left = ((0 - lo) / span) * 100 + '%'; track.append(zl); }
      }
      const val = document.createElement('div'); val.className = 'rent-v';
      const main = document.createElement('b'); main.textContent = isRent ? fmt.usd0(a.rent) : v == null ? 'n/a' : fmt.spct(v);
      const side = document.createElement('span');
      const other = isRent ? a.yoy : a.rent;
      side.textContent = isRent ? (other == null ? '' : fmt.spct(other) + ' 1-yr') : fmt.usd0(other) + '/mo';
      if (isRent && other != null) side.className = other < 0 ? 'cre-bad' : 'cre-good';
      if (!isRent && v != null) main.className = v < 0 ? 'cre-bad' : 'cre-good';
      val.append(main, side);
      row.title = `${a.name} (${a.zip}), ${a.market}: ${fmt.usd0(a.rent)}/mo, ${a.yoy == null ? 'n/a' : fmt.spct(a.yoy)} over 1 year, ${a.chg_3y == null ? 'n/a' : fmt.spct(a.chg_3y)} over 3 years`;
      row.append(n, track, val); box.append(row);
    });
    const note = document.getElementById('rents-note');
    if (note && !note.dataset.done) {
      note.dataset.done = '1';
      const m = R.metro;
      note.textContent = (m ? `DC metro typical rent: ${fmt.usd0(m.rent)}/mo, ${fmt.spct(m.yoy)} over a year. ` : '') + note.textContent + ` Latest month: ${fmt.month(R.as_of)}.`;
    }
  }
  function setupRentSort(D) {
    document.querySelectorAll('.seg [data-sort]').forEach((btn) => btn.addEventListener('click', () => {
      rentSort = btn.dataset.sort;
      document.querySelectorAll('.seg [data-sort]').forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
      drawRents(D);
    }));
  }

  // ---------- this week: auto-written signals ----------
  function buildSignals(D) {
    const box = document.getElementById('signals');
    if (!box) return;
    const S = [];
    const add = (tag, color, text) => S.push({ tag, color, text });
    // Office: which market moved most last quarter
    const ol = D.office_latest.filter((r) => r.vacancy_change_bps != null);
    if (ol.length) {
      const best = [...ol].sort((a, b) => a.vacancy_change_bps - b.vacancy_change_bps)[0];
      const worst = [...ol].sort((a, b) => b.vacancy_change_bps - a.vacancy_change_bps)[0];
      const nm = (m) => (m === 'Washington DC' ? 'the District' : m);
      let t = `${nm(best.market)} posted the biggest office improvement in ${fmt.q(best.quarter)}: vacancy ${best.vacancy_change_bps <= 0 ? 'fell' : 'rose'} ${Math.abs(best.vacancy_change_bps)} bps to ${fmt.pct(best.vacancy)}.`;
      if (worst.vacancy_change_bps > 0) t += ` ${nm(worst.market)} went the other way, up ${worst.vacancy_change_bps} bps.`;
      else if (ol.every((r) => r.vacancy_change_bps < 0)) t += ' Vacancy fell in all three markets.';
      add('Office', COLORS[best === undefined ? 3 : MK.indexOf(best.market)], t);
    }
    // Jobs: federal vs private office-type
    const J = officeJobs(D);
    if (J && J.fedSince != null && J.privSince != null) {
      add('Office demand', COLORS[0], `Since December 2024 the region has ${J.fedSince < 0 ? 'lost' : 'added'} ${fmt.k(Math.abs(J.fedSince))} federal jobs, and private office-type employers have ${J.privSince < 0 ? 'cut' : 'added'} ${fmt.k(Math.abs(J.privSince))}. ${J.privSince < 0 ? 'So far the private sector is not filling the federal gap.' : 'Private hiring is partly offsetting the federal cuts.'}`);
    }
    // Rates: 10-year against its five-year range
    const rr = rangeRows(D).find((r) => r.label === '10-year Treasury yield');
    const ten = D.weekly_latest.find((r) => r.series === 'treasury_10y');
    if (ten) {
      let t = `The 10-year Treasury is at ${fmt.pct2(ten.value)}, ${fmt.bps(ten.change_yoy_bps)} from a year ago`;
      if (rr) t += `, ${describePct(rr).replace('Higher than', 'higher than').replace('Lower than', 'lower than').replace('Highest', 'the highest').replace('Lowest', 'the lowest')}`;
      t += ten.change_yoy_bps > 0 ? '. Higher long rates push cap rates up and make refinancing harder.' : '. Lower long rates ease pressure on values and refinancing.';
      add('Rates', COLORS[3], t);
    }
    // Federal leases
    const F = D.federal_leases;
    if (F) {
      const near = F.buckets.slice(0, 4);
      const pc = MK.map((m) => {
        const rows = F.by_year.filter((r) => r.market === m && near.includes(r.bucket));
        const tot = (F.totals[m] || {}).leases || 0;
        return { m, p: tot ? Math.round((d3.sum(rows, (r) => r.leases) / tot) * 100) : 0 };
      }).sort((a, b) => b.p - a.p);
      add('Federal leases', COLORS[MK.indexOf(pc[0].m)], `${pc[0].p}% of GSA leases in ${pc[0].m === 'Washington DC' ? 'the District' : pc[0].m} are past due or expire by ${F.horizon.slice(0, 4)}, the most exposed of the three markets. Each one is a renew-or-leave decision.`);
    }
    // Apartments
    const R = D.rents;
    if (R && R.areas && R.areas.length > 3) {
      const ys = R.areas.filter((a) => a.yoy != null).sort((a, b) => b.yoy - a.yoy);
      const top = ys[0], bot = ys[ys.length - 1];
      add('Apartments', COLORS[2], `Rent growth ranges from ${fmt.spct(top.yoy)} in ${top.name} to ${fmt.spct(bot.yoy)} in ${bot.name} over the past year${R.metro ? `, against ${fmt.spct(R.metro.yoy)} for the metro` : ''}.`);
    } else if (D.mf_latest[0]) {
      const m = D.mf_latest[0];
      add('Apartments', COLORS[2], `Metro apartment vacancy is ${fmt.pct(m.vacancy)} in ${fmt.q(m.quarter)} and asking rents are ${fmt.spct(m.rent_yoy)} over a year: new supply is still being absorbed.`);
    }
    // Credit
    const L = (D.leading || {}).lending || [];
    const lc = [...L].reverse().find((r) => r.nonres != null);
    if (lc) add('Credit', COLORS[4], `A net ${Math.abs(lc.nonres)}% of banks ${lc.nonres >= 0 ? 'tightened' : 'eased'} lending standards for office, retail and industrial loans in ${fmt.q(lc.quarter)}. ${lc.nonres >= 0 ? 'Tighter credit usually shows up in fewer deals a few quarters later.' : 'Easier credit usually leads deal volume.'}`);
    box.replaceChildren();
    S.forEach((x) => { x.text = x.text.charAt(0).toUpperCase() + x.text.slice(1); });
    S.forEach((x, i) => {
      const c = document.createElement('div'); c.className = 'sig'; c.style.setProperty('--sc', x.color); c.style.setProperty('--d', `${i * 70}ms`);
      const t = document.createElement('span'); t.className = 'sig-t'; t.textContent = x.tag;
      const p = document.createElement('p'); p.textContent = x.text;
      c.append(t, p); box.append(c);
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
      if (D) { drawCharts(D, panel); if (id === 'outlook') drawOutlook(D); }
      panel.classList.remove('enter'); void panel.offsetWidth; panel.classList.add('enter');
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
      const extra = await Promise.all(OPTIONAL.map((f) => getJSON(f).catch(() => null)));
      OPTIONAL.forEach((f, i) => { D[f] = extra[i]; });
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
    calcRun = setupCalc(D);
    buildSignals(D); drawOfficeJobs(D); drawRents(D); setupRentSort(D);
    setupTabs(D);
    drawCharts(D); drawOutlook(D); drawBoard(D);
    fetch('data/meta.json', { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : null)).then((m) => {
      const el = document.getElementById('refreshed');
      if (el && m && m.refreshed) el.textContent = fmt.date(m.refreshed.slice(0, 10));
      const pill = document.getElementById('live-pill');
      if (pill && m && m.refreshed) pill.lastChild.textContent = 'Data as of ' + fmt.date(m.refreshed.slice(0, 10));
    }).catch(() => {});
    let tmr; window.addEventListener('resize', () => { clearTimeout(tmr); tmr = setTimeout(() => { drawCharts(D); drawOutlook(D); }, 150); });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', main); else main();
})();
