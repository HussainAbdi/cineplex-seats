// Seat scoring shared by the page and node tests. Screen is at y = 0.
(function (root) {
  const DEFAULTS = { party: 5, depth: 0.67, depthTol: 0.15, latTol: 0.3, excludeDbox: true, excludeCompanion: false, zone: null };

  function prepare(layout) {
    if (layout._seats) return layout;
    const seats = layout.seats.map(([id, label, x, y, type, area, w]) => ({ id, label, x, y, type, area, w }));
    const xs = seats.map(s => s.x), ys = seats.map(s => s.y);
    const xmin = Math.min(...xs), xmax = Math.max(...xs), ymin = Math.min(...ys), ymax = Math.max(...ys);
    const rows = new Map();
    for (const s of seats) {
      s.depth = (s.y - ymin) / (ymax - ymin || 1);
      s.lat = Math.abs(s.x - (xmin + xmax) / 2) / ((xmax - xmin) / 2 || 1);
      const k = s.area + ':' + s.y;
      if (!rows.has(k)) rows.set(k, []);
      rows.get(k).push(s);
    }
    for (const r of rows.values()) r.sort((a, b) => a.x - b.x);
    layout._seats = seats;
    layout._rows = [...rows.values()];
    layout._ys = [...new Set(ys)].sort((a, b) => a - b);
    layout._bounds = { xmin, xmax, ymin, ymax };
    return layout;
  }

  // 0 = ideal spot; <= 1 is "good"; <= 2 is "ok".
  function seatScore(s, o) {
    return Math.hypot((s.depth - o.depth) / o.depthTol, s.lat / o.latTol);
  }

  // Row zones (IMAX rooms): rows are named by their seat-label letters, e.g. 'F'.
  const rowName = label => (String(label).match(/^[A-Za-z]+/) || [''])[0].toUpperCase();
  function rowY(layout, name) {
    const n = String(name).toUpperCase();
    let m = layout._seats.filter(s => rowName(s.label) === n);
    if (!m.length) m = layout._seats.filter(s => rowName(s.label).startsWith(n)); // 'E' also finds 'EW'
    return m.length ? Math.min(...m.map(s => s.y)) : null;
  }
  // Resolves a zone's row names to y values on this layout; null if the rows aren't there.
  function zoneOf(layout, z) {
    const key = JSON.stringify(z);
    layout._zones = layout._zones || {};
    if (key in layout._zones) return layout._zones[key];
    const ys = layout._ys, best = z.best || [z.from, z.to];
    const from = rowY(layout, z.from);
    const to = z.to ? rowY(layout, z.to) : ys[ys.length - 1];
    const b0 = rowY(layout, best[0]), b1 = rowY(layout, best[best.length - 1]);
    const Z = from == null || to == null ? null
      : { from, to, bestFrom: b0 == null ? from : b0, bestTo: b1 == null ? to : b1 };
    return (layout._zones[key] = Z);
  }
  // Depth part of a zone score: 0 in the best rows, 0.5 elsewhere from..to (good), then OK for one row ahead
  // of `from` or one to two rows behind `to`, and poor beyond that.
  function zoneDepth(s, Z, ys) {
    if (s.y >= Z.bestFrom && s.y <= Z.bestTo) return 0;
    if (s.y >= Z.from && s.y <= Z.to) return 0.5;
    if (s.y < Z.from) return 1 + 0.6 * (ys.indexOf(Z.from) - ys.indexOf(s.y));
    return 1 + 0.5 * (ys.indexOf(s.y) - ys.indexOf(Z.to));
  }

  function analyze(layout, availableIds, opts) {
    const o = Object.assign({}, DEFAULTS, opts);
    prepare(layout);
    const avail = new Set(availableIds);
    const usable = s => avail.has(s.id) && s.type !== 'Wheelchair' && !(o.excludeCompanion && s.type === 'Companion')
      && !(o.excludeDbox && s.area === 'dbox');
    const Z = o.zone ? zoneOf(layout, o.zone) : null;
    const scores = new Map(), ties = new Map();
    for (const s of layout._seats) {
      if (Z) {
        const d = zoneDepth(s, Z, layout._ys), l = s.lat / o.latTol;
        scores.set(s.id, Math.max(d, l));
        ties.set(s.id, d + l); // among equal scores, prefer the best rows and the centre
      } else {
        scores.set(s.id, seatScore(s, o));
        ties.set(s.id, 0);
      }
    }

    const good = layout._seats.filter(s => usable(s) && scores.get(s.id) <= 1)
      .sort((a, b) => scores.get(a.id) - scores.get(b.id) || ties.get(a.id) - ties.get(b.id));

    let block = null;
    for (const row of layout._rows) {
      let run = [];
      const flush = () => {
        for (let i = 0; i + o.party <= run.length; i++) {
          const win = run.slice(i, i + o.party);
          const score = Math.max(...win.map(s => scores.get(s.id)));
          const tie = win.reduce((t, s) => t + ties.get(s.id), 0) / win.length;
          if (!block || score < block.score || (score === block.score && tie < block.tie)) block = { seats: win, score, tie };
        }
        run = [];
      };
      for (const s of row) {
        const prev = run[run.length - 1];
        if (!usable(s) || (prev && s.x - prev.x > Math.max(s.w, prev.w) * 1.05)) flush();
        if (usable(s)) run.push(s);
      }
      flush();
    }

    return {
      available: layout._seats.filter(usable).length,
      goodCount: good.length,
      good: good.map(s => s.label),
      goodIds: new Set(good.map(s => s.id)),
      block: block && {
        labels: block.seats.map(s => s.label),
        ids: new Set(block.seats.map(s => s.id)),
        score: block.score,
        rating: block.score <= 1 ? 'good' : block.score <= 2 ? 'ok' : 'poor',
      },
      scores,
      zone: Z,
    };
  }

  const api = { DEFAULTS, prepare, analyze, seatScore, zoneOf, rowName };
  if (typeof module !== 'undefined') module.exports = api; else root.SeatAnalysis = api;
})(this);
