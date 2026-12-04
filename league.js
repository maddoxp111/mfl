// The 4-team league (from Dec 2026). Everything that knows about eras, the four teams, the schedule and the playoffs
// starts here.
//
// Eras: the first half of the season was two teams (Pineapples 'pedon' and KTCS 'xavier'). Those two teams stay in
// db.teams with `archived: true` and their rosters FROZEN as they were at the switch, so every old game still resolves
// its players exactly as before (Lineup, Survivor, "Your player", MVP and AI recaps are all worked out live from the
// game's two teams — a frozen roster keeps everyone's coins unchanged). The same players (same ids, so cards, links and
// stats carry over) are copied onto the four new teams. Anything asking "which team is he on NOW" must use liveTeams().
const SCHOOL = require('./schoolcal');

const FOUR = [
  { id: 'nightmare', name: 'Nightmare Squad', abbr: 'NMS', color: '#e3141b', color2: '#16161b', accent: '#c9ced6', logo: '/static/teams/nightmare.webp',
    captain: 'Xavier Davenport', rep: 'Charlie Waddell', players: ['Luther Nuesken', 'Theo Miner'] },
  { id: 'bigboys', name: 'The Big Boys', abbr: 'BIG', color: '#6b2bd9', color2: '#e0a814', accent: '#e0a814', logo: '/static/teams/bigboys.webp',
    captain: 'Finn Hopkins', rep: 'Maddox Pedon', players: ['Braxton Iliff-Murphy', 'Luka Corrales', 'Wally Barickman'] },
  { id: 'footballers', name: 'The Footballers', abbr: 'FTB', color: '#1e9bff', color2: '#0d1830', accent: '#c9d1dc', logo: '/static/teams/footballers.webp',
    captain: 'Giovani Pelaez', rep: 'Kamden Doage', players: ['Clayton Kinsella', 'Dom Chiodo', 'Bowen Ince'] },
  { id: 'mm', name: 'M&M', abbr: 'M&M', color: '#ff6a13', color2: '#5a2a12', accent: '#ffffff', logo: '/static/teams/mm.webp',
    captain: 'Maddox Marsaglia', rep: 'Carson Tabaka', players: ['Kayson Link', 'Liam Bair'] },
];
// The draft (in pick order) from the owner's sheet, for the "Round N" tag of everyone who isn't a captain or rep.
const DRAFT = ['Carson Tabaka', 'Charlie Waddell', 'Bowen Ince', 'Braxton Iliff-Murphy', 'Luther Nuesken', 'Maddox Pedon', 'Kamden Doage',
  'Clayton Kinsella', 'Wally Barickman', 'Luka Corrales', 'Kayson Link', 'Liam Bair', 'Theo Miner', 'Dom Chiodo'];

const FIELDS = { large: 'Large Wildcat Blacktop Field', junior: 'Junior Wildcat Blacktop Field' };
const GAME_TIME = '12:35';
const CUTOVER = '2026-12-07'; // first day of the 4-team league
const REG_END = '2027-05-17'; // last regular-season day
const PLAYOFF_DAYS = ['2027-05-18', '2027-05-19', '2027-05-20']; // the Playoffs; the Super Bowl is on the last day
// Bowl days: both games that day are regular games, named for the day.
const BOWLS = [
  { slug: 'christmas-bowl', name: 'Christmas Bowl', date: '2026-12-18', why: 'Last day before winter break' },
  { slug: 'new-year-bowl', name: "New Year's Bowl", date: '2027-01-05', why: 'First day back in the new year' },
  { slug: 'valentines-bowl', name: "Valentine's Bowl", date: '2027-02-12', why: "The Friday before Valentine's Day" },
  { slug: 'spring-bowl', name: 'Spring Bowl', date: '2027-03-05', why: 'Last day before spring break' },
  { slug: 'shamrock-bowl', name: 'Shamrock Bowl', date: '2027-03-17', why: "St. Patrick's Day" },
  { slug: 'april-fools-bowl', name: "April Fools' Bowl", date: '2027-04-01', why: "April Fools' Day" },
  { slug: 'cinco-bowl', name: 'Cinco de Mayo Bowl', date: '2027-05-05', why: 'Cinco de Mayo' },
  { slug: 'finale-bowl', name: 'Finale Bowl', date: '2027-05-17', why: 'The last day of the regular season' },
];
const SUPER_BOWL = { slug: 'super-bowl', name: 'Super Bowl', date: '2027-05-20' };

const isArchivedTeam = (t) => !!(t && t.archived);
const liveTeams = (db) => Object.values(db.teams || {}).filter((t) => !t.archived);
const isFour = (db) => !!(db.league && db.league.format === 4);
const isArchivedGame = (db, g) => !!(g && (g.era === 'two-team' || isArchivedTeam(db.teams[g.home]) || isArchivedTeam(db.teams[g.away])));
// The side of game g whose roster (frozen for old games) has this player, or null.
const sideOf = (db, g, pid) => (g.rosterSnap ? [g.home, g.away].find((t) => (g.rosterSnap[t] || []).some((p) => p.id === pid)) : null) || [g.home, g.away].find((tid) => (db.teams[tid]?.roster || []).some((p) => p.id === pid)) || null;
// A player's team now (live teams first, then anyone, for a released or archived-only player).
function currentTeamOf(db, pid) {
  for (const t of liveTeams(db)) { const p = t.roster.find((x) => x.id === pid); if (p) return { t, p }; }
  for (const t of Object.values(db.teams || {})) { const p = t.roster.find((x) => x.id === pid); if (p) return { t, p }; }
  return null;
}
const fieldName = (g) => FIELDS[g && g.field] || FIELDS.large;

// ---------- schedule ----------
const isoDay = (d) => d.toISOString().slice(0, 10);
const addDay = (s, n) => { const d = new Date(s + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return isoDay(d); };
const weekday = (s) => new Date(s + 'T12:00:00Z').getUTCDay();
const isSchoolDay = (s) => weekday(s) >= 1 && weekday(s) <= 5 && !SCHOOL.offReason(s);
function schoolDays(from, to) { const out = []; for (let d = from; d <= to; d = addDay(d, 1)) if (isSchoolDay(d)) out.push(d); return out; }
// Small seeded random, so the same inputs always give the same schedule.
function rng(seed) { let s = 0; for (const ch of String(seed)) s = (s * 31 + ch.charCodeAt(0)) >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }

// Every school day from `from` through REG_END: two games at 12:35, one on each field. The three ways to pair four
// teams rotate every school day (so each team plays each other team once every 3 days), home and away flip each
// cycle, and the fields are random but balanced (the game whose teams have had fewer Large-field games gets it).
function buildSchedule(teamIds, from = CUTOVER, to = REG_END, seed = 'mfl-4') {
  const [a, b, c, d] = teamIds;
  const PAIRS = [[[a, b], [c, d]], [[a, c], [b, d]], [[a, d], [b, c]]];
  const rand = rng(seed), large = Object.fromEntries(teamIds.map((t) => [t, 0]));
  const bowlOn = Object.fromEntries(BOWLS.map((x) => [x.date, x.slug]));
  const games = [];
  schoolDays(from, to).forEach((day, k) => {
    const flip = Math.floor(k / 3) % 2 === 1;
    const pair = PAIRS[k % 3].map(([h, aw]) => (flip ? [aw, h] : [h, aw]));
    const load = pair.map(([h, aw]) => large[h] + large[aw]);
    const first = load[0] === load[1] ? (rand() < 0.5 ? 0 : 1) : load[0] < load[1] ? 0 : 1; // this game gets the Large field
    pair.forEach(([home, away], i) => {
      const field = i === first ? 'large' : 'junior';
      if (field === 'large') { large[home]++; large[away]++; }
      games.push({ date: day, time: GAME_TIME, home, away, field, status: 'scheduled', type: 'regular', bowl: bowlOn[day] || null, reason: '', homeScore: null, awayScore: null, events: [], era: 'four-team' });
    });
  });
  return games;
}

// ---------- the migration ----------
// Switch a 2-team db to the 4-team league. Pure on `db` (no I/O); run it on a copy first. Returns a report.
function migrateToFour(db, opts = {}) {
  if (isFour(db)) return { ok: false, why: 'Already on the 4-team format.' };
  const cutover = opts.cutover || CUTOVER, at = opts.at || new Date().toISOString();
  const report = { cutover, moved: [], missing: [], cancelled: 0, created: 0, archivedTeams: [] };
  const old = Object.values(db.teams);
  const byName = new Map();
  for (const t of old) for (const p of t.roster) if (!byName.has(p.name.toLowerCase())) byName.set(p.name.toLowerCase(), { t, p });
  for (const t of old) { t.archived = true; t.era = 'two-team'; t.archivedAt = at; report.archivedTeams.push(t.id); }
  // Old-era games: tag them; the old schedule from the switch on is replaced (left as postponed, so picks refund).
  for (const g of db.games) {
    g.era = g.era || 'two-team';
    if (g.era === 'two-team' && g.date && g.date >= cutover && g.status === 'scheduled') {
      g.status = 'postponed'; g.reason = 'Replaced by the new 4-team schedule'; g.cancelled = true; report.cancelled++;
    }
    if (g.era === 'two-team' && !g.date && g.status === 'scheduled') { g.status = 'postponed'; g.reason = 'Replaced by the new 4-team schedule'; g.cancelled = true; report.cancelled++; }
  }
  // The four teams, with copies of the same players (frozen originals stay on the archived teams).
  const clone = (p) => JSON.parse(JSON.stringify(p));
  const draftRound = (n) => { const i = DRAFT.findIndex((x) => x.toLowerCase() === n.toLowerCase()); return i < 0 ? '' : `Rd ${Math.floor(i / 4) + 1}`; };
  for (const T of FOUR) {
    if (db.teams[T.id]) throw new Error(`Team id ${T.id} already exists`);
    const roster = [];
    for (const name of [T.captain, T.rep, ...T.players]) {
      const hit = byName.get(name.toLowerCase());
      if (!hit) { report.missing.push(name); continue; }
      const p = clone(hit.p);
      p.tag = name === T.captain ? 'C' : name === T.rep ? 'TR' : draftRound(name);
      delete p.ir;
      roster.push(p);
      report.moved.push(`${name} (${hit.t.id} -> ${T.id})`);
    }
    db.teams[T.id] = { id: T.id, name: T.name, city: '', abbr: T.abbr, color: T.color, color2: T.color2, accent: T.accent, logo: T.logo,
      captain: T.captain, captainPid: roster.find((p) => p.tag === 'C')?.id || null, repPid: roster.find((p) => p.tag === 'TR')?.id || null,
      captains: [], reps: [], firstPlays: 0, lastPlays: 0, roster, era: 'four-team', createdAt: at };
  }
  // Anyone on the old rosters the sheet didn't place.
  const placed = new Set(FOUR.flatMap((T) => [T.captain, T.rep, ...T.players]).map((n) => n.toLowerCase()));
  report.unplaced = [...byName.keys()].filter((n) => !placed.has(n));
  // Bowls: old ones become archive; the new bowl days and the Super Bowl.
  // Old bowl entries move under db.archive so their slugs don't clash with the new Christmas/Spring/Super Bowl.
  for (const b of db.bowls || []) { b.archived = true; b.era = 'two-team'; }
  db.archive = db.archive || {};
  db.archive.bowls = (db.bowls || []).filter((b) => b.archived);
  db.bowls = [...BOWLS.map((b) => ({ ...b, era: 'four-team' })), { ...SUPER_BOWL, era: 'four-team', playoff: true }];
  for (const g of db.games) if (g.era === 'two-team' && g.bowl) { g.archBowl = g.bowl; g.bowl = null; }
  // The new schedule.
  db.nextId = db.nextId || 1;
  for (const g of buildSchedule(FOUR.map((T) => T.id), cutover)) { db.games.push({ id: String(db.nextId++), ...g }); report.created++; }
  db.league = { format: 4, cutover, regEnd: REG_END, playoffDays: PLAYOFF_DAYS, migratedAt: at };
  return { ok: true, ...report };
}

// ---------- who is in play now ----------
// The games the current pages list: after the switch, only 4-team games that weren't cancelled (old games live in the
// Archive); before the switch, every game, exactly as before.
const isCancelled = (g) => !!(g && g.cancelled);
const currentGames = (db) => (isFour(db) ? db.games.filter((g) => !isArchivedGame(db, g) && !isCancelled(g)) : db.games);
const archivedGames = (db) => (isFour(db) ? db.games.filter((g) => isArchivedGame(db, g)) : []);
const isFinalGame = (g) => !!g && g.status === 'final' && g.homeScore != null && g.awayScore != null;
const winnerOf = (g) => (isFinalGame(g) && g.homeScore !== g.awayScore ? (g.homeScore > g.awayScore ? g.home : g.away) : null);
const loserOf = (g) => { const w = winnerOf(g); return w ? (w === g.home ? g.away : g.home) : null; };

// ---------- standings ----------
// Four-team regular-season games only (bowl days are regular games; exhibitions and the Playoffs don't count).
// Ties in win percentage are broken by head-to-head among the tied teams, then point differential, then points scored, then a
// coin flip that is the same every time (a hash of the team id and the league's coin seed).
const regularFour = (db) => db.games.filter((g) => g.type === 'regular' && g.era === 'four-team' && !isCancelled(g));
function coin(db, id) { let h = 2166136261; for (const ch of `${(db.league && db.league.coinSeed) || 'mfl'}|${id}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0; return h; }
const pctOf = (w, t, gp) => (gp ? (w + t / 2) / gp : 0);
function standings(db) {
  const teams = liveTeams(db);
  const live = new Set(teams.map((t) => t.id));
  const rows = new Map(teams.map((t) => [t.id, { id: t.id, team: t, w: 0, l: 0, t: 0, gp: 0, pf: 0, pa: 0, rem: 0 }]));
  const finals = [];
  for (const g of regularFour(db)) {
    if (!live.has(g.home) || !live.has(g.away)) continue;
    if (isFinalGame(g)) {
      finals.push(g);
      for (const [me, mine, theirs] of [[g.home, g.homeScore, g.awayScore], [g.away, g.awayScore, g.homeScore]]) {
        const r = rows.get(me); r.gp++; r.pf += mine; r.pa += theirs;
        if (mine > theirs) r.w++; else if (mine < theirs) r.l++; else r.t++;
      }
    } else if (g.status === 'scheduled' || g.status === 'live') { rows.get(g.home).rem++; rows.get(g.away).rem++; }
  }
  const list = [...rows.values()];
  for (const r of list) { r.pct = pctOf(r.w, r.t, r.gp); r.diff = r.pf - r.pa; r.record = `${r.w}-${r.l}${r.t ? '-' + r.t : ''}`; }
  // head-to-head record of each team against only the teams in `grp`
  const h2h = (r, grp) => {
    let w = 0, t = 0, n = 0;
    for (const g of finals) {
      const o = g.home === r.id ? g.away : g.away === r.id ? g.home : null;
      if (!o || !grp.has(o)) continue;
      const mine = g.home === r.id ? g.homeScore : g.awayScore, theirs = g.home === r.id ? g.awayScore : g.homeScore;
      n++; if (mine > theirs) w++; else if (mine === theirs) t++;
    }
    return pctOf(w, t, n);
  };
  list.sort((a, b) => b.pct - a.pct || a.id.localeCompare(b.id));
  const out = [];
  for (let i = 0; i < list.length;) {
    let j = i; while (j < list.length && list[j].pct === list[i].pct) j++;
    const grp = list.slice(i, j), ids = new Set(grp.map((r) => r.id));
    if (grp.length > 1) for (const r of grp) r.h2h = h2h(r, ids);
    grp.sort((a, b) => (grp.length > 1 ? b.h2h - a.h2h : 0) || b.diff - a.diff || b.pf - a.pf || coin(db, a.id) - coin(db, b.id));
    // which rule separated each team from the one above it
    grp.forEach((r, k) => { if (k) { const p = grp[k - 1]; r.tb = r.h2h !== p.h2h ? 'Head-to-head' : r.diff !== p.diff ? 'Point differential' : r.pf !== p.pf ? 'Points scored' : 'Coin flip'; } });
    out.push(...grp); i = j;
  }
  out.forEach((r, k) => { r.rank = k + 1; });
  return out;
}

// Which seeds each team can still finish in, from the games left: { id: { best, worst } } (best and worst rank over every way
// the rest of the season can go; a tie in win percentage counts as possibly going either way, so it never overclaims).
function seedRanges(db, rows = standings(db)) {
  const ids = rows.map((r) => r.id), n = ids.length;
  const by = Object.fromEntries(rows.map((r) => [r.id, r]));
  const left = regularFour(db).filter((g) => (g.status === 'scheduled' || g.status === 'live') && by[g.home] && by[g.away]);
  const G = Object.fromEntries(ids.map((i) => [i, by[i].gp + by[i].rem]));
  const base2 = Object.fromEntries(ids.map((i) => [i, 2 * by[i].w + by[i].t]));
  const beats = (a, b, p2) => p2[a] * G[b] > p2[b] * G[a]; // a's win % is above b's (cross-multiplied)
  const same = (a, b, p2) => p2[a] * G[b] === p2[b] * G[a];
  if (left.length <= 12) {
    const range = Object.fromEntries(ids.map((i) => [i, { best: n, worst: 1 }]));
    const total = 3 ** left.length, p2 = {};
    for (let m = 0; m < total; m++) {
      for (const i of ids) p2[i] = base2[i];
      let x = m;
      for (const g of left) { const o = x % 3; x = (x - o) / 3; if (o === 0) p2[g.home] += 2; else if (o === 1) p2[g.away] += 2; else { p2[g.home]++; p2[g.away]++; } }
      for (const i of ids) {
        let ahead = 0, tied = 0;
        for (const j of ids) if (j !== i) { if (beats(j, i, p2)) ahead++; else if (same(j, i, p2)) tied++; }
        if (1 + ahead < range[i].best) range[i].best = 1 + ahead;
        if (1 + ahead + tied > range[i].worst) range[i].worst = 1 + ahead + tied;
      }
    }
    return range;
  }
  // Too many games left to try every ending: a cruder bound that still never overclaims.
  const hi = {}, lo = {};
  for (const i of ids) { hi[i] = base2[i] + 2 * by[i].rem; lo[i] = base2[i]; }
  const out = {};
  for (const i of ids) {
    let best = 1, worst = 1;
    for (const j of ids) if (j !== i) { if (lo[j] * G[i] > hi[i] * G[j]) best++; if (hi[j] * G[i] >= lo[i] * G[j]) worst++; }
    out[i] = { best, worst };
  }
  return out;
}
// Clinched / eliminated tags for the Playoff picture. All four teams make the Playoffs; the seed decides who plays whom
// (1 v 4 and 2 v 3 on the first day).
function clinchTags(db, rows = standings(db)) {
  const rg = seedRanges(db, rows), done = rows.every((r) => !r.rem);
  const tags = {};
  for (const r of rows) {
    const { best, worst } = rg[r.id], t = [];
    if (done) t.push({ kind: 'locked', text: `#${r.rank} seed` });
    else if (best === worst) t.push({ kind: 'locked', text: `Locked in as the #${best} seed` });
    else {
      if (worst === 1) t.push({ kind: 'clinched', text: 'Clinched the #1 seed' });
      else if (worst === 2) t.push({ kind: 'clinched', text: 'Clinched a top-2 seed' });
      if (best > 1) t.push({ kind: 'elim', text: 'Eliminated from the #1 seed' });
      if (best > 2) t.push({ kind: 'elim', text: 'Eliminated from the top 2' });
    }
    tags[r.id] = { best, worst, tags: t };
  }
  return tags;
}

// ---------- the Playoffs: double elimination ----------
// Day 1: W1 (#1 v #4) and W2 (#2 v #3). Day 2: WF (winners of W1 and W2) and L1 (their losers; the loser is out).
// Day 3: LF (loser of WF v winner of L1), then the Super Bowl SB (winner of WF v winner of LF). If the team that came
// through the losers bracket wins the Super Bowl, IF (if necessary) is played the same day: each team has one loss, so that
// game decides it.
const PLAYOFF_TIMES = { W1: '12:35', W2: '12:35', WF: '12:35', L1: '12:35', LF: '12:35', SB: '12:50', IF: '13:05' };
const NODES = [
  { code: 'W1', day: 0, name: 'Winners round: #1 v #4', field: 'large' },
  { code: 'W2', day: 0, name: 'Winners round: #2 v #3', field: 'junior' },
  { code: 'WF', day: 1, name: 'Winners final', from: [['W1', 'W'], ['W2', 'W']], field: 'large' },
  { code: 'L1', day: 1, name: 'Losers round (loser is out)', from: [['W1', 'L'], ['W2', 'L']], field: 'junior' },
  { code: 'LF', day: 2, name: 'Losers final', from: [['WF', 'L'], ['L1', 'W']], field: 'large' },
  { code: 'SB', day: 2, name: 'Super Bowl', from: [['WF', 'W'], ['LF', 'W']], field: 'large' },
  { code: 'IF', day: 2, name: 'Super Bowl: if necessary', from: [['WF', 'W'], ['LF', 'W']], field: 'large', ifNeeded: true },
];
const bracketLabel = (g) => { const n = g && g.bracket && NODES.find((x) => x.code === g.bracket); return n ? n.name : ''; };
const playoffGame = (db, code) => db.games.find((g) => g.type === 'playoff' && g.bracket === code && g.status !== 'postponed') || null;
const playoffDay = (db, k) => ((db.league && db.league.playoffDays) || PLAYOFF_DAYS)[k];

// The season is over when every four-team regular game is final or postponed, or the last regular day has passed.
function regularSeasonOver(db, today) {
  const regs = regularFour(db).filter((g) => g.status !== 'postponed');
  const reg = (db.league && db.league.regEnd) || REG_END;
  return (regs.length > 0 && regs.every(isFinalGame)) || (!!today && today > reg);
}
// The two sides of a node from the results so far: [home, away] ids, or null where not known yet.
function nodeTeams(db, node, seeds) {
  if (node.code === 'W1') return seeds ? [seeds[0], seeds[3]] : [null, null];
  if (node.code === 'W2') return seeds ? [seeds[1], seeds[2]] : [null, null];
  return node.from.map(([c, wl]) => { const g = playoffGame(db, c); return g ? (wl === 'W' ? winnerOf(g) : loserOf(g)) : null; });
}
// Create the playoff games whose teams are now known (seeds once the regular season is over; later rounds as their feeder
// games go final). Safe to run any number of times; returns true when it changed the db (the caller saves).
function syncPlayoffs(db, today) {
  if (!isFour(db)) return false;
  const lg = db.league, po = (lg.playoffs = lg.playoffs || { seeds: null, champion: null });
  let changed = false;
  const started = () => db.games.some((g) => g.type === 'playoff' && g.bracket && (g.status === 'final' || g.status === 'live'));
  const drop = (g) => { db.games = db.games.filter((x) => x !== g); changed = true; };
  if (!regularSeasonOver(db, today)) {
    // A corrected regular-season score can reopen the season: drop the not-yet-played bracket until it is over again.
    if (po.seeds && !started()) { for (const g of db.games.filter((x) => x.type === 'playoff' && x.bracket)) drop(g); po.seeds = null; po.champion = null; }
    return changed;
  }
  if (!started()) {
    const seeds = standings(db).map((r) => r.id);
    if (seeds.length === 4 && JSON.stringify(seeds) !== JSON.stringify(po.seeds)) { po.seeds = seeds; po.seededAt = new Date().toISOString(); changed = true; }
  }
  if (!po.seeds) return changed;
  for (const node of NODES) {
    const [home, away] = nodeTeams(db, node, po.seeds);
    const g = playoffGame(db, node.code);
    if (node.code === 'IF') {
      const sb = playoffGame(db, 'SB'), wf = playoffGame(db, 'WF');
      const need = isFinalGame(sb) && winnerOf(sb) && winnerOf(sb) !== winnerOf(wf);
      if (!need) { if (g && g.status === 'scheduled') drop(g); continue; }
    }
    if (!home || !away) { if (g && g.status === 'scheduled') drop(g); continue; }
    if (g) {
      if (g.status !== 'final' && g.status !== 'live' && (g.home !== home || g.away !== away)) { g.home = home; g.away = away; changed = true; }
      continue;
    }
    db.nextId = db.nextId || 1;
    db.games.push({ id: String(db.nextId++), date: playoffDay(db, node.day), time: PLAYOFF_TIMES[node.code] || GAME_TIME, home, away, field: node.field, status: 'scheduled', type: 'playoff',
      bowl: node.code === 'SB' ? 'super-bowl' : null, bracket: node.code, reason: '', homeScore: null, awayScore: null, events: [], era: 'four-team' });
    changed = true;
  }
  // The champion: the Super Bowl winner if he came from the winners bracket, else the winner of the if-necessary game.
  const sb = playoffGame(db, 'SB'), wf = playoffGame(db, 'WF'), iff = playoffGame(db, 'IF');
  let champ = null;
  if (isFinalGame(sb) && winnerOf(sb)) champ = winnerOf(sb) === winnerOf(wf) ? winnerOf(sb) : isFinalGame(iff) ? winnerOf(iff) : null;
  if ((po.champion || null) !== champ) { po.champion = champ; changed = true; }
  return changed;
}
// db.js calls this on every save and load, so the bracket fills in by itself (the league clock, like the rest of the site).
const leagueToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: process.env.TZ_LEAGUE || 'America/Chicago' }).format(new Date());
const syncPlayoffsNow = (db) => syncPlayoffs(db, leagueToday());

// The bracket as the Playoff picture draws it: each node with its two sides (a team id, or the text of who feeds it), its
// game, and the winner. With no seeds yet it is projected from the standings as they stand ("if the season ended today").
function bracketView(db) {
  const po = (db.league && db.league.playoffs) || {};
  const projected = !po.seeds;
  const seeds = po.seeds || standings(db).map((r) => r.id);
  const seedNo = (id) => seeds.indexOf(id) + 1;
  const nodes = [];
  for (const node of NODES) {
    const g = projected ? null : playoffGame(db, node.code);
    const ids = projected ? nodeTeams({ games: [] }, node, seeds) : nodeTeams(db, node, seeds);
    const sides = [0, 1].map((k) => {
      const id = g ? (k ? g.away : g.home) : ids[k];
      const label = node.from ? `${node.from[k][1] === 'W' ? 'Winner' : 'Loser'} of ${node.from[k][0]}` : '';
      return { id: id || null, seed: id ? seedNo(id) : null, label };
    });
    nodes.push({ node, game: g, sides, winner: g ? winnerOf(g) : null });
  }
  const sb = nodes.find((n) => n.node.code === 'SB'), wf = nodes.find((n) => n.node.code === 'WF');
  const ifNeeded = !!(sb.game && isFinalGame(sb.game) && sb.winner && sb.winner !== wf.winner);
  return { projected, seeds, nodes, ifNeeded, champion: po.champion || null };
}

// ---------- sliding the schedule ----------
// Cancel a school day: from that date on, every scheduled 4-team regular game moves to the next school day (order, time and
// fields stay). The cancelled day is remembered as an off day. Games that would slide past the last regular day are cancelled
// instead (the Playoffs start the next day). Without `apply` it only reports what would happen.
const isSchoolDayDb = (db, s) => isSchoolDay(s) && !(db.league && db.league.offDays && db.league.offDays[s]);
function nextSchoolDay(db, s) { let d = addDay(s, 1); for (let i = 0; i < 400 && !isSchoolDayDb(db, d); i++) d = addDay(d, 1); return d; }
function slideSchedule(db, from, opts = {}) {
  if (!isFour(db)) return { ok: false, why: 'The league is not on the 4-team format yet.' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(from))) return { ok: false, why: 'Pick a date.' };
  const regEnd = db.league.regEnd || REG_END;
  if (from > regEnd) return { ok: false, why: 'That date is after the last regular-season day.' };
  const games = db.games.filter((g) => g.type === 'regular' && g.era === 'four-team' && g.status === 'scheduled' && g.date && g.date >= from && !isCancelled(g));
  const withOff = { league: { offDays: { ...(db.league.offDays || {}), [from]: 'Cancelled' } } };
  const dates = [...new Set(games.map((g) => g.date))].sort();
  const plan = dates.map((d) => ({ from: d, to: nextSchoolDay(withOff, d), games: games.filter((g) => g.date === d) }));
  const res = { ok: true, from, plan, moved: plan.filter((p) => p.to <= regEnd).reduce((s, p) => s + p.games.length, 0), dropped: plan.filter((p) => p.to > regEnd).reduce((s, p) => s + p.games.length, 0) };
  if (opts.apply) {
    db.league.offDays = withOff.league.offDays;
    for (const p of plan) for (const g of p.games) {
      if (p.to > regEnd) { g.status = 'postponed'; g.cancelled = true; g.bowl = null; g.reason = 'Cut when the schedule slid back: the Playoffs start the next day'; continue; }
      g.date = p.to;
    }
    // bowl days follow the calendar date, not the game
    const bowlOn = Object.fromEntries((db.bowls || []).filter((b) => !b.playoff && b.era !== 'two-team' && b.date).map((b) => [b.date, b.slug]));
    for (const g of db.games) if (g.type === 'regular' && g.era === 'four-team' && g.status === 'scheduled') g.bowl = bowlOn[g.date] || null;
    db.league.slides = [...(db.league.slides || []), { date: from, at: new Date().toISOString(), moved: res.moved, dropped: res.dropped }];
  }
  return res;
}

module.exports = { FOUR, DRAFT, FIELDS, GAME_TIME, CUTOVER, REG_END, PLAYOFF_DAYS, BOWLS, SUPER_BOWL, isArchivedTeam, liveTeams, isFour, isArchivedGame,
  sideOf, currentTeamOf, fieldName, schoolDays, isSchoolDay, addDay, buildSchedule, migrateToFour,
  currentGames, archivedGames, isCancelled, isFinalGame, winnerOf, loserOf, standings, seedRanges, clinchTags, NODES, PLAYOFF_TIMES, bracketLabel, playoffGame,
  regularSeasonOver, syncPlayoffs, syncPlayoffsNow, bracketView, slideSchedule, nextSchoolDay };
