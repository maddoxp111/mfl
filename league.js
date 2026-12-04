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
const sideOf = (db, g, pid) => [g.home, g.away].find((tid) => (db.teams[tid]?.roster || []).some((p) => p.id === pid)) || null;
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

module.exports = { FOUR, DRAFT, FIELDS, GAME_TIME, CUTOVER, REG_END, PLAYOFF_DAYS, BOWLS, SUPER_BOWL, isArchivedTeam, liveTeams, isFour, isArchivedGame,
  sideOf, currentTeamOf, fieldName, schoolDays, isSchoolDay, addDay, buildSchedule, migrateToFour };
