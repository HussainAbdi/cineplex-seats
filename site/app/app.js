// Seat finder page, shared by every movie. A movie's folder holds a stub index.html
// (<body data-movie="slug">) and its data.js; titles, tags and defaults come from ../movies.json.
(async () => {
const esc = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const slug = document.body.dataset.movie;
let catalog = { movies: [], regions: {} };
try { catalog = await (await fetch('../movies.json')).json(); } catch (e) {}
const M = catalog.movies.find(m => m.slug === slug) || { slug, title: slug, tags: [] };
const region = catalog.regions[M.region] || {};
const D = window.DATA, A = window.SeatAnalysis;
// Optional per-movie auditorium ranking and IMAX seat zones (e.g. dune/rooms.js). Without it nothing changes.
const ROOMS = window.ROOMS || null;
const expHas = (s, w) => (' ' + s.experience + ' ').includes(' ' + w + ' ');
const roomOf = s => {
  const t = ROOMS && ROOMS[String(s.theatreId)];
  if (!t) return null;
  return expHas(s, 'IMAX') ? t.imax || null : expHas(s, 'UltraAVX') ? t.ultraavx || null : null;
};
const rankOf = s => (roomOf(s) || {}).rank || 99;
const has3D = D.shows.some(s => s.is3D);
const crumbs = ['<a href="../">All movies</a>', ...(M.extraPages || []).map(p => `<a href="${esc(p.href)}">${esc(p.label)}</a>`)].join('');
const keyHtml = `<div class="key"><span><i style="background:var(--party)"></i>Best party block</span><span><i style="background:var(--good)"></i>Sweet-spot seat free</span><span><i style="background:var(--free)"></i>Free</span><span><i style="background:var(--occ)"></i>Taken</span>${ROOMS ? '<span><i class="cutk"></i>IMAX: too close in front</span>' : ''}</div>`;
document.getElementById('root').innerHTML = `<div class="tbar band" id="tbar" aria-hidden="true"><div class="wrap">${esc(M.title)} seat finder${region.label ? ', ' + esc(region.label) : ''}</div></div>
<header class="band"><div class="wrap">
  <p class="crumbs">${crumbs}</p>
  <h1>${esc(M.title)} seat finder${region.label ? ', ' + esc(region.label) : ''}</h1>
  <p class="lede" id="lede">Loading showtimes…</p>
  <p class="fresh" id="fresh"></p>
  <div class="figs" id="figs"></div>
</div></header>

<div class="bar band" id="bar"><div class="wrap ctl">
  <label for="party"><span>Party<span class="sz"> size</span></span><input id="party" type="number" min="1" max="12" value="${M.defaultParty || 5}"></label>
  <div class="seg" id="fmt" role="group" aria-label="Format"${has3D ? '' : ' hidden'}>
    <button data-v="all" aria-pressed="true">All</button><button data-v="3D" aria-pressed="false">3D</button><button data-v="2D" aria-pressed="false">2D</button>
  </div>
  <div class="seg" id="tags" role="group" aria-label="Format tags"></div>
  <button class="good" id="only" aria-pressed="false" title="Only showtimes with a sweet-spot block for my party">Good seats</button>
  <details class="pick" id="cinemas" hidden><summary id="cinSum">Cinemas</summary><div class="pickpanel" id="cinPanel"></div></details>
</div><div class="wrap dates" id="dates" role="group" aria-label="Dates"></div><div class="wrap cur" id="cur" style="visibility:hidden">&nbsp;</div></div>

<main class="band"><div class="wrap">
  ${keyHtml}
  <div id="out"></div>
  <details id="linkbox"><summary>All preview links</summary><div class="links" id="links"></div></details>
  <p class="note" id="note"></p>
</div></main>
<button class="totop" id="totop" type="button" aria-label="Back to top" tabindex="-1">↑</button>`;
const $ = id => document.getElementById(id);
const st = { party: M.defaultParty || 5, fmt: 'all', only: false, theatres: new Set(), tags: new Set(), dates: new Set() };
// A tag is one or more experience words; a showtime needs all of them (so 'IMAX' also matches IMAX 70mm).
const TAGS = M.tags || [];
// tagMode: 'all' = showtime needs every selected tag, 'any' = at least one, 'one' = picking a tag deselects the others.
const TAG_MODE = M.tagMode || 'all';
const hasTag = (s, t) => t.split(' ').every(w => (' ' + s.experience + ' ').includes(' ' + w + ' '));
const day = d => new Date(d + 'T12:00:00');
const wk = d => day(d).toLocaleDateString('en-CA', { weekday: 'short' });
const md = d => day(d).toLocaleDateString('en-CA', { month: 'short', day: 'numeric' });
const tm = s => { const [h, m] = s.slice(11, 16).split(':').map(Number); return `${(h + 11) % 12 + 1}:${String(m).padStart(2, '0')}${h < 12 ? 'am' : 'pm'}`; };
const fmtOf = s => s.is3D ? '3D' : '2D';
const expOf = s => {
  const base = s.experience.split(' ').filter(w => !['3D', 'Laser', 'Projection', 'Dolby', 'Atmos', 'Recliner', 'Regular'].includes(w)).join(' ');
  return s.is3D ? `${base || 'Regular'} 3D` : (base || 'Regular');
};

for (const L of Object.values(D.layouts)) A.prepare(L);
for (const s of D.shows) s.available = s.available.map(i => typeof i === 'number' ? D.layouts[s.layoutKey].seats[i][0] : i);

const tids = Object.keys(D.theatres);
const cityOf = t => D.cities[String(t)];
// City order comes from the catalog's region (falls back to the snapshot's), then A–Z.
const order = M.cityOrder || region.cityOrder || D.cityOrder || []; // a movie can override its region's order
const cityRank = c => order.includes(c) ? order.indexOf(c) : order.length;
const cities = [...new Set(tids.map(cityOf))].sort((a, b) => cityRank(a) - cityRank(b) || a.localeCompare(b));
const tName = t => D.theatres[t];
// With a room ranking, cinemas within a city follow it (best room first); otherwise A–Z.
const tBest = t => { const r = ROOMS && ROOMS[t]; return r ? Math.min(...Object.values(r).map(x => x.rank)) : 99; };
const theatresIn = c => tids.filter(t => cityOf(t) === c).sort((a, b) => tBest(a) - tBest(b) || tName(a).localeCompare(tName(b)));
const sortedT = cities.flatMap(theatresIn);
const tRank = new Map(sortedT.map((t, i) => [t, i]));
D.shows.sort((a, b) => tRank.get(String(a.theatreId)) - tRank.get(String(b.theatreId)) || a.start.localeCompare(b.start));

// Cinema picker: remembered per movie; default is the movie's defaultCities, else everything.
{
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(slug + '-cinemas')); } catch (e) {}
  const init = Array.isArray(saved) ? saved.filter(t => tRank.has(t))
    : M.defaultCities ? tids.filter(t => M.defaultCities.includes(cityOf(t))) : tids;
  for (const t of (init.length ? init : tids)) st.theatres.add(t);
}
const saveCinemas = () => { try { localStorage.setItem(slug + '-cinemas', JSON.stringify([...st.theatres])); } catch (e) {} };
function paintCinemas() {
  const n = st.theatres.size;
  const full = cities.filter(c => theatresIn(c).every(t => st.theatres.has(t)));
  const label = n === tids.length ? 'All cinemas'
    : full.length && full.reduce((k, c) => k + theatresIn(c).length, 0) === n ? full.join(', ')
    : `${n} cinema${n === 1 ? '' : 's'}`;
  $('cinSum').innerHTML = `<span class="cs">Cinemas: ${esc(label)}</span>`;
  for (const b of $('cinPanel').querySelectorAll('input[data-t]')) b.checked = st.theatres.has(b.dataset.t);
  for (const b of $('cinPanel').querySelectorAll('input[data-c]')) {
    const ts = theatresIn(b.dataset.c), k = ts.filter(t => st.theatres.has(t)).length;
    b.checked = k === ts.length; b.indeterminate = k > 0 && k < ts.length;
  }
}
if (tids.length > 1) {
  $('cinemas').hidden = false;
  $('cinPanel').innerHTML = `<div class="pickall"><button type="button" data-all="1">All</button><button type="button" data-all="0">None</button></div>` +
    cities.map(c => `<fieldset><legend><label><input type="checkbox" data-c="${esc(c)}"> ${esc(c)}</label></legend>` +
      theatresIn(c).map(t => `<label><input type="checkbox" data-t="${esc(t)}"> ${esc(tName(t))}</label>`).join('') + '</fieldset>').join('');
  $('cinPanel').addEventListener('change', e => {
    const i = e.target;
    const ts = i.dataset.c ? theatresIn(i.dataset.c) : [i.dataset.t];
    for (const t of ts) i.checked ? st.theatres.add(t) : st.theatres.delete(t);
    saveCinemas(); paintCinemas(); render();
  });
  $('cinPanel').addEventListener('click', e => {
    const b = e.target.closest('button[data-all]'); if (!b) return;
    st.theatres = new Set(b.dataset.all === '1' ? tids : []);
    saveCinemas(); paintCinemas(); render();
  });
  // While the cinema list is open, a tap or click anywhere else only closes it (nothing underneath fires).
  let swallow = false;
  const outside = t => $('cinemas').open && !$('cinemas').contains(t);
  document.addEventListener('pointerdown', e => { swallow = outside(e.target); }, true);
  document.addEventListener('click', e => {
    if (!swallow && !outside(e.target)) return;
    swallow = false;
    e.preventDefault(); e.stopPropagation();
    $('cinemas').open = false;
  }, true);
  document.addEventListener('keydown', e => { if (e.key === 'Escape') $('cinemas').open = false; });
  paintCinemas();
}
const matchT = s => st.theatres.has(String(s.theatreId));

const mapAspect = L => { const b = L._bounds; return `${(b.xmax - b.xmin + 1.2).toFixed(2)} / ${(b.ymax - b.ymin + 3.2).toFixed(2)}`; };
let pending = [], io = null, heads = [], curName = null, ticking = false;

function updateCur() {
  ticking = false;
  const line = $('bar').getBoundingClientRect().bottom + 4;
  let h = null;
  for (const x of heads) { if (x.getBoundingClientRect().top <= line) h = x; else break; }
  const name = h ? h.dataset.name : null;
  if (name === curName) return;
  curName = name;
  const el = $('cur');
  el.style.visibility = h ? 'visible' : 'hidden';
  if (h) el.innerHTML = `${h.dataset.rank ? `<span class="rank">#${esc(h.dataset.rank)}</span> ` : ''}${esc(h.dataset.name.replace(/^Cineplex (Cinemas|Odeon) /, ''))} <span class="city">${esc(h.dataset.city)}</span>`;
}
addEventListener('scroll', () => { if (!ticking) { ticking = true; requestAnimationFrame(() => { updateCur(); updatePin(); }); } }, { passive: true });

// Pinned state: once the header has scrolled away, a slim title bar sits above the sticky controls, and a
// back-to-top button shows while scrolling up (it hides again on the way down and when back at the top).
const head = document.querySelector('#root > header'), toTop = $('totop');
let lastY = scrollY, pinned = false;
function updatePin() {
  const p = head.getBoundingClientRect().bottom <= $('tbar').offsetHeight;
  if (p !== pinned) { pinned = p; document.body.classList.toggle('pinned', p); }
  const y = scrollY, dy = y - lastY;
  const show = p && (dy < -4 ? true : dy > 4 ? false : toTop.classList.contains('show'));
  toTop.classList.toggle('show', show);
  toTop.tabIndex = show ? 0 : -1;
  if (Math.abs(dy) > 4 || !p) lastY = y;
}
toTop.addEventListener('click', () => scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }));

function mapSvg(L, res) {
  const b = L._bounds, pad = 0.6, top = 2.2;
  const w = b.xmax - b.xmin + 2 * pad, h = b.ymax - b.ymin + 1 + top;
  const free = new Set(res.freeIds);
  const rects = L._seats.map(s => {
    const c = res.block && res.block.ids.has(s.id) ? 'var(--party)' : res.goodIds.has(s.id) ? 'var(--good)' : free.has(s.id) ? 'var(--free)' : 'var(--occ)';
    const sw = s.w * 0.82;
    return `<rect x="${(s.x - b.xmin + pad - sw / 2).toFixed(2)}" y="${(s.y - b.ymin + top).toFixed(2)}" width="${sw.toFixed(2)}" height=".8" rx=".15" fill="${c}"/>`;
  }).join('');
  // IMAX zones: a dashed line just in front of the first good row ("too close" above it).
  const cut = res.zone && res.zone.from > b.ymin
    ? `<line x1="0" x2="${w.toFixed(2)}" y1="${(res.zone.from - b.ymin + top - 0.1).toFixed(2)}" y2="${(res.zone.from - b.ymin + top - 0.1).toFixed(2)}" stroke="var(--party)" stroke-width=".07" stroke-dasharray=".35 .25"/>` : '';
  return `<svg class="map" viewBox="0 0 ${w.toFixed(2)} ${h.toFixed(2)}" role="img" aria-label="Seat map"><rect x="${(w * 0.15).toFixed(2)}" y=".2" width="${(w * 0.7).toFixed(2)}" height=".45" rx=".2" fill="var(--screen)"/>${rects}${cut}</svg>`;
}

function render() {
  const now = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16); // local time, like s.start
  const shows = D.shows.filter(s => s.start.slice(0, 16) >= now && (!st.dates.size || st.dates.has(s.date)) && matchT(s) &&(st.fmt === 'all' || fmtOf(s) === st.fmt) && (!st.tags.size || [...st.tags][TAG_MODE === 'any' ? 'some' : 'every'](t => hasTag(s, t))));
  const rows = shows.map(s => {
    const L = D.layouts[s.layoutKey];
    const room = roomOf(s);
    const opts = { party: st.party };
    const z = room && room.zone;
    if (z) Object.assign(opts, { zone: z, latTol: z.latTol || 0.5, excludeCompanion: true });
    const r = A.analyze(L, s.available, opts);
    r.freeIds = s.available;
    return { s, r, L, room, hit: r.block && r.block.rating === 'good', ok: r.block && r.block.rating === 'ok' };
  });
  const anyFree = rows.filter(x => x.r.goodCount > 0);
  const hits = rows.filter(x => x.hit);

  // With a room ranking, lead with the best-ranked room that has a block; otherwise the earliest show.
  const before = (a, b) => ROOMS ? rankOf(a.s) - rankOf(b.s) || a.s.start.localeCompare(b.s.start) : a.s.start.localeCompare(b.s.start);
  const first = hits.reduce((a, b) => !a || before(b, a) < 0 ? b : a, null);
  const firstRank = first && first.room ? `#${first.room.rank} ` : '';
  $('lede').innerHTML = first
    ? `<b>${hits.length}</b> of ${rows.length} showtimes still have ${st.party} seats together in the sweet spot. ${ROOMS ? 'Best-ranked room' : 'Earliest'}: <b>${esc(wk(first.s.date))} ${esc(md(first.s.date))}, ${esc(tm(first.s.start))} ${esc(expOf(first.s))}</b>${tids.length > 1 ? ' at ' + esc(firstRank + D.theatres[first.s.theatreId]) : ''} (${esc(first.r.block.labels[0])}–${esc(first.r.block.labels.at(-1))}).`
    : `None of the ${rows.length} showtimes has ${st.party} seats together in the sweet spot right now. Try a smaller party or check the closest options below.`;
  $('figs').innerHTML = [
    [rows.length, 'showtimes'],
    [anyFree.length, 'with at least 1 sweet-spot seat free'],
    [hits.length, `with a sweet-spot block of ${st.party}`],
    [rows.filter(x => x.ok).length, `with an OK block of ${st.party}`],
  ].map(([n, l]) => `<div class="fig1"><strong>${n}</strong><span>${esc(l)}</span></div>`).join('');

  const vis = st.only ? hits : rows;
  const byT = new Map();
  for (const x of vis) {
    const t = x.s.theatreId;
    if (!byT.has(t)) byT.set(t, new Map());
    const m = byT.get(t);
    if (!m.has(x.s.date)) m.set(x.s.date, []);
    m.get(x.s.date).push(x);
  }
  let html = '';
  pending = [];
  // With a room ranking, cinemas run best room first (a cinema ranks by its best room on show).
  const order = [...byT];
  if (ROOMS) {
    const best = ([, dates]) => Math.min(...[...dates.values()].flat().map(x => rankOf(x.s)));
    order.sort((a, b) => best(a) - best(b));
  }
  for (const [t, dates] of order) {
    // A cinema's rank is its best room on show; it leads the heading and the pinned cinema line.
    const rk = ROOMS ? Math.min(...[...dates.values()].flat().map(x => rankOf(x.s))) : 99;
    const rank = rk < 99 ? String(rk) : '';
    html += `<h2 class="th" data-name="${esc(D.theatres[t])}" data-rank="${rank}" data-city="${esc(cityOf(String(t)))}">${rank ? `<span class="rank">#${rank}</span> ` : ''}${esc(D.theatres[t])} <span class="city">${esc(cityOf(String(t)))}</span></h2>`;
    const rooms = [...new Set([...dates.values()].flat().map(x => x.room).filter(Boolean))].sort((a, b) => a.rank - b.rank);
    for (const rm of rooms) {
      const z = rm.zone;
      const aim = z && (z.best.at(-1) !== z.best[0] ? `${z.best[0]}–${z.best.at(-1)}` : z.best[0]);
      // Phrases never break inside and the good-seats clause stays whole; lines wrap only between them.
      const parts = rm.what.split(' · ').concat(z ? [rm.screen ? rm.screen + ' screen' : 'screen size not published'] : []);
      const seats = z ? [`for good seats: rows ${z.from} to ${z.to},`, `best ${aim},`, 'middle of the row'] : ['for good seats: about two-thirds back,', 'middle of the row'];
      const nw = t => `<span class="nw">${esc(t)}</span>`;
      html += `<p class="room">${rooms.length > 1 ? `<span class="rank">#${rm.rank}</span> ` : ''}${parts.map(t => nw(t + ' ·')).join(' ')} <span class="nw2">${seats.map(nw).join(' ')}</span></p>`;
    }
    for (const [d, xs] of dates) {
      const nHit = xs.filter(x => x.hit).length;
      html += `<section class="day"><div class="dlabel"><strong>${esc(wk(d))} ${esc(md(d))}</strong><span>${xs.length} show${xs.length > 1 ? 's' : ''}${nHit ? ` · ${nHit} with a block` : ''}</span></div><div class="tiles">`;
      for (const { s, r, L, hit, ok } of xs) {
        const blk = r.block ? `${r.block.labels[0]}–${r.block.labels.at(-1)}` : '';
        const blockLine = !r.block ? `<span class="m">No ${st.party} seats together</span>`
          : hit ? `<span class="p">Block of ${st.party}: ${esc(blk)}</span>`
          : `<span class="m">Best block of ${st.party}: ${esc(blk)}${ok ? ' (OK)' : ' (poor)'}</span>`;
        html += `<a class="tile${hit ? ' hit' : ''}" href="${esc(s.link)}" target="_blank" rel="noopener">
          <div class="thead"><strong>${esc(tm(s.start))}</strong><span class="pill">${esc(expOf(s))}</span><span class="aud">${esc(s.auditorium)}</span></div>
          <div class="mapslot" data-k="${pending.push({ L, r }) - 1}" style="aspect-ratio:${mapAspect(L)}"></div>
          <div class="stats">${r.goodCount ? `<span class="g">${r.goodCount} sweet-spot seat${r.goodCount > 1 ? 's' : ''}</span>` : '<span class="m">Sweet spot full</span>'} <span class="m">· ${r.available} free</span><br>${blockLine}</div>
          <span class="go">Preview seats ↗</span></a>`;
      }
      html += '</div></section>';
    }
  }
  $('out').innerHTML = html || '<p class="empty">No showtimes match these filters.</p>';
  if (io) io.disconnect();
  io = new IntersectionObserver(entries => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      const p = pending[+e.target.dataset.k];
      e.target.innerHTML = mapSvg(p.L, p.r);
      io.unobserve(e.target);
    }
  }, { rootMargin: '600px 0px' });
  for (const el of $('out').querySelectorAll('.mapslot')) io.observe(el);
  heads = [...$('out').querySelectorAll('h2.th')];
  updateCur();

  const groups = new Map();
  for (const x of rows) {
    const k = `${D.theatres[x.s.theatreId]} · ${wk(x.s.date)} ${md(x.s.date)} · ${expOf(x.s)}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(x.s);
  }
  $('links').innerHTML = [...groups].map(([k, ss]) => `<div><strong>${esc(k)}</strong><br>${ss.map(s => `<a href="${esc(s.link)}" target="_blank" rel="noopener">${esc(tm(s.start))}</a>`).join(' · ')}</div>`).join('');
  $('note').textContent = `Seat availability snapshot from ${D.generatedAt.replace('T', ' ')}; past showtimes are hidden. ${M.refresh ? 'Refreshes about every hour.' : 'Frozen snapshot, no longer refreshing.'} Sweet spot = about two-thirds of the way back from the screen and near the centre line. D-BOX and wheelchair seats are not counted.${ROOMS ? ' IMAX rooms use their own rows instead (shown under each cinema): rows start where the middle of the picture is no more than about 25° above eye level (row D in the 70mm and Scotiabank rooms), only in the raised section behind any cross-aisle; good means the middle half of the row, nearest the centre first; companion seats are not counted there. Cinemas are listed best room first.' : ''}`;
}

$('party').addEventListener('input', e => { const v = Math.max(1, Math.min(12, parseInt(e.target.value, 10) || 1)); st.party = v; render(); });
$('fmt').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  st.fmt = b.dataset.v;
  for (const x of $('fmt').children) x.setAttribute('aria-pressed', String(x === b));
  render();
});
$('tags').innerHTML = TAGS.map(t => `<button data-t="${esc(t)}" aria-pressed="false">${esc(t)}</button>`).join('');
$('tags').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  const t = b.dataset.t, on = !st.tags.has(t);
  if (TAG_MODE === 'one') st.tags.clear();
  if (on) st.tags.add(t); else st.tags.delete(t);
  for (const x of $('tags').children) x.setAttribute('aria-pressed', String(st.tags.has(x.dataset.t)));
  render();
});
$('only').addEventListener('click', e => { st.only = !st.only; e.currentTarget.setAttribute('aria-pressed', String(st.only)); render(); });

// Date chips: none selected = all dates. Picks are remembered per browser.
{
  const now = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  const all = [...new Set(D.shows.filter(s => s.start.slice(0, 16) >= now).map(s => s.date))].sort();
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(slug + '-dates')); } catch (e) {}
  for (const d of (Array.isArray(saved) ? saved : M.defaultDates || [])) if (all.includes(d)) st.dates.add(d);
  const paint = () => {
    for (const b of $('dates').children) b.setAttribute('aria-pressed', String(b.dataset.d ? st.dates.has(b.dataset.d) : !st.dates.size));
    try { localStorage.setItem(slug + '-dates', JSON.stringify([...st.dates])); } catch (e) {}
  };
  $('dates').innerHTML = `<button data-d="">All dates<small>${all.length} days</small></button>` +
    all.map(d => `<button data-d="${esc(d)}">${esc(wk(d))}<small>${esc(md(d))}</small></button>`).join('');
  $('dates').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    const d = b.dataset.d;
    if (!d) st.dates.clear(); else if (st.dates.has(d)) st.dates.delete(d); else st.dates.add(d);
    paint(); render();
  });
  paint();
  $('dates').querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest', inline: 'center' });
}
// Last refreshed: when the seat data was pulled and how old it is; flagged once it's over 3 hours old.
function showFresh() {
  const g = D.generatedAt, d = g.slice(0, 10), utc = D.generatedAtUtc && Date.parse(D.generatedAtUtc);
  const mins = utc ? Math.max(0, Math.round((Date.now() - utc) / 60000)) : null;
  const age = mins == null ? '' : mins < 60 ? ` (${mins} min ago)` : ` (${Math.floor(mins / 60)} h ${mins % 60} min ago)`;
  const stale = M.refresh && mins != null && mins > 180;
  $('fresh').textContent = `${M.refresh ? 'Seats last refreshed' : 'Frozen snapshot from'} ${wk(d)} ${md(d)}, ${tm(g)}${age}${stale ? '. May be out of date' : ''}`;
  $('fresh').classList.toggle('stale', stale);
}
render();
updatePin();
showFresh();
setInterval(showFresh, 60000);
})();
