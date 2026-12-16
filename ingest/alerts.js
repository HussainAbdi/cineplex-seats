// Seat alerts, step 2: apply the site's IMAX good-seat zones to alerts-input.json and post to the alerts issue.
// A show is announced once, when it newly has a good block of PARTY seats; state lives in the issue body.
// Env: GITHUB_TOKEN, GITHUB_REPOSITORY, ISSUE, MENTION, PARTY (default 3), TEST ('true' posts a test comment),
// DRY_RUN (print what it sees, post nothing), SIMULATE ('true' counts OK blocks as good, to test a real alert).
const fs = require('fs');
const path = require('path');
const A = require(path.join(__dirname, '../site/app/analysis.js'));
global.window = {};
eval(fs.readFileSync(path.join(__dirname, '../site/dune/rooms.js'), 'utf8'));
const ROOMS = window.ROOMS;

const { GITHUB_TOKEN, GITHUB_REPOSITORY, ISSUE, MENTION } = process.env;
const PARTY = Number(process.env.PARTY || 3), TEST = process.env.TEST === 'true', SIM = process.env.SIMULATE === 'true';
const api = async (method, url, body) => {
  const r = await fetch(`https://api.github.com/repos/${GITHUB_REPOSITORY}${url}`, {
    method, body: body && JSON.stringify(body),
    headers: { Authorization: `Bearer ${GITHUB_TOKEN}`, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' },
  });
  if (!r.ok) throw new Error(`${method} ${url}: ${r.status} ${await r.text()}`);
  return r.json();
};
const when = s => {
  const d = new Date(s.start.slice(0, 10) + 'T12:00:00');
  const [h, m] = s.start.slice(11, 16).split(':').map(Number);
  return `${d.toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric' })}, ${(h + 11) % 12 + 1}:${String(m).padStart(2, '0')}${h < 12 ? 'am' : 'pm'}`;
};
const MARK = /<!-- seat-alerts-state:(.*?) -->/s;
const BEAT = /<!-- seat-alerts-checked:[^>]*-->.*$/m;

(async () => {
  const input = JSON.parse(fs.readFileSync('alerts-input.json', 'utf8'));
  const rows = input.shows.map(s => {
    const z = ROOMS[s.theatreId].imax.zone;
    const r = A.analyze(s.layout, s.available, { party: PARTY, zone: z, latTol: z.latTol || 0.5, excludeCompanion: true });
    const b = r.block;
    return { s, good: !!b && (b.rating === 'good' || (SIM && b.rating === 'ok')), seats: b ? `${b.labels[0]}–${b.labels.at(-1)}` : '', rating: b ? b.rating : 'none' };
  });
  for (const x of rows) console.log(`${x.s.theatre} ${when(x.s)}: ${x.seats || 'no block'} (${x.rating})`);

  if (process.env.DRY_RUN) return;
  const issue = await api('GET', `/issues/${ISSUE}`);
  const m = (issue.body || '').match(MARK);
  const prev = m ? JSON.parse(m[1]) : {};
  const now = Object.fromEntries(rows.map(x => [x.s.sessionId, x.good ? x.seats : '']));
  const line = x => `- **${x.s.theatre}**, ${when(x.s)}: ${x.seats} ([seat map](${x.s.link}))`;

  const opened = rows.filter(x => x.good && !prev[x.s.sessionId]);
  if (opened.length) {
    await api('POST', `/issues/${ISSUE}/comments`, { body: `@${MENTION} ${SIM ? 'SIMULATED ALERT (OK blocks counted as good, to test the real path): ' : ''}Good seats opened for ${PARTY}:\n${opened.map(line).join('\n')}` });
    console.log(`Announced ${opened.length} show(s).`);
  }
  if (TEST) {
    const status = rows.map(x => `- ${x.s.theatre}, ${when(x.s)}: ${x.good ? `**${x.seats} good**` : x.seats ? `${x.seats} (${x.rating}, not good enough)` : 'no block of ' + PARTY}`).join('\n');
    await api('POST', `/issues/${ISSUE}/comments`, { body: `@${MENTION} Test alert: if this reached your phone, seat alerts work.\n\nRight now (blocks of ${PARTY}):\n${status || '- nothing watched'}` });
    console.log('Posted test comment.');
  }
  // Save state, and stamp every successful check so anyone can see the watch is alive.
  const at = new Date(), nGood = rows.filter(x => x.good).length;
  const t = at.toLocaleString('en-US', { timeZone: 'America/Toronto', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const beat = `<!-- seat-alerts-checked:${at.toISOString()} -->_Last check: ${t} Toronto time · ${rows.length} shows, ${nGood ? nGood + ' with good seats' : 'none with good seats yet'}_`;
  const state = `<!-- seat-alerts-state:${JSON.stringify(now)} -->`;
  let body = issue.body || '';
  body = m ? body.replace(MARK, () => state) : `${body}\n\n${state}`;
  body = BEAT.test(body) ? body.replace(BEAT, () => beat) : body.includes('\n---\n') ? body.replace('\n---\n', () => `\n${beat}\n\n---\n`) : `${beat}\n\n${body}`;
  if (body !== issue.body) await api('PATCH', `/issues/${ISSUE}`, { body });
  console.log(beat);
})().catch(e => { console.error(e); process.exit(1); });
