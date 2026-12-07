// Seat scoring shared by the page and node tests. Screen is at y = 0.
(function (root) {
  const DEFAULTS = { party: 5, depth: 0.67, depthTol: 0.15, latTol: 0.3, excludeDbox: true };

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
    layout._bounds = { xmin, xmax, ymin, ymax };
    return layout;
  }

  // 0 = ideal spot; <= 1 is "good"; <= 2 is "ok".
  function seatScore(s, o) {
    return Math.hypot((s.depth - o.depth) / o.depthTol, s.lat / o.latTol);
  }

  function analyze(layout, availableIds, opts) {
    const o = Object.assign({}, DEFAULTS, opts);
    prepare(layout);
    const avail = new Set(availableIds);
    const usable = s => avail.has(s.id) && s.type !== 'Wheelchair' && !(o.excludeDbox && s.area === 'dbox');
    const scores = new Map(layout._seats.map(s => [s.id, seatScore(s, o)]));

    const good = layout._seats.filter(s => usable(s) && scores.get(s.id) <= 1)
      .sort((a, b) => scores.get(a.id) - scores.get(b.id));

    let block = null;
    for (const row of layout._rows) {
      let run = [];
      const flush = () => {
        for (let i = 0; i + o.party <= run.length; i++) {
          const win = run.slice(i, i + o.party);
          const score = Math.max(...win.map(s => scores.get(s.id)));
          if (!block || score < block.score) block = { seats: win, score };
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
    };
  }

  const api = { DEFAULTS, prepare, analyze, seatScore };
  if (typeof module !== 'undefined') module.exports = api; else root.SeatAnalysis = api;
})(this);
