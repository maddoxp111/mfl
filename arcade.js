// MFL Arcade: mini-games that pay out coins, plus the other ways to earn coins
// (daily challenges, the game-day check-in, achievement rewards).
//
// Coins are worked out live from each user's records, like everything else:
//   user.arcade   = [{ id, game, level, risk, stake, seed, at, local, status, payout, score, stats }]
//                   status: open (counts as a loss: refresh/quit forfeits) | won | lost | void
//   user.checkins = ['YYYY-MM-DD', ...]
// Daily challenges and achievement rewards are derived from what the user did.
const crypto = require('crypto');
const path = require('path');
const { Worker } = require('worker_threads');
const cards = require('./cards');
const bjMod = require('./blackjack');
const { DUNK } = require('./dunkwitness');
// The teams the games use: the live teams (the 4-team league's archived Pineapples and KTCS keep frozen copies of players).
const liveTeams = (db) => Object.values(db.teams || {}).filter((t) => !t.archived);
// The real team you play as in 3D Blitz without a full Lineup: the one with the most players (ties: the first).
const defaultTeam = (db) => liveTeams(db).reduce((a, t) => (!a || t.roster.length > a.roster.length ? t : a), null);
const BJ = bjMod.BJ;

// Levels by stored index. 3D Blitz alone has the two past Legend: GOAT (index 4) and Hall of Fame (index 5, between Legend and
// GOAT; added later, so it keeps a new index and saved GOAT games stay GOAT). LEVEL_ORDER is easiest to hardest.
const LEVELS = ['Rookie', 'Pro', 'All-Pro', 'Legend', 'GOAT', 'Hall of Fame'];
const LEVEL_ORDER = [0, 1, 2, 3, 5, 4];
const RISK_MULT = [3, 4, 5, 6, 7, 6.5];
const levelsOf = (G) => LEVEL_ORDER.filter((i) => i < G.prizes.length);
const OPEN_MAX_MS = 3 * 3600e3; // an unfinished match is a loss after this
// A 3D Blitz game of a run (Double or Nothing / Double or Double) can be continued where it was left: the page sends the game's
// save (the latest only) to /arcade/run/save, kept in its own doc "blitzrun/<user>" = { id (the match), seq, at, last, act, snap, live,
// sum, data (the start's data, so the game resumes with the same Lineup) }. A run game with a save is never forfeited by another
// game (only by starting or playing on in a run) or voided by a restart, and its 'ran too long' limit counts active play time (act:
// the time between saves, each gap counted up to RSM_GAP), so time away never counts. It stays resumable for RSM_KEEP after its
// last save. The save carries no do-overs: the page sends one at every snap with that play already settled against the player,
// replaced by the real result when the play ends (78-resume.js in the engine).
const RSM_MAX = 96 * 1024, RSM_GAP = 5 * 60e3, RSM_KEEP = 7 * 24 * 3600e3;
const rsKey = (name) => 'blitzrun/' + name;
const rsOf = (doc, m) => (doc && m && doc.id === m.id && doc.seq > 0 && m.status === 'open' && m.run && m.game === 'blitz3d' ? doc : null);
const rsLive = (doc, m) => !!rsOf(doc, m) && Date.now() - (Date.parse(doc.at) || 0) < RSM_KEEP;
const rsActive = (doc) => (doc.act || 0) + Math.min(RSM_GAP, Math.max(0, Date.now() - (doc.last || 0))); // active play time so far (ms)
// one save at a time per user (a beacon and a fetch can arrive together)
const rsLocks = new Map();
function rsLock(k, fn) {
  const p = (rsLocks.get(k) || Promise.resolve()).then(fn, fn);
  const t = p.catch(() => {}); rsLocks.set(k, t); t.then(() => { if (rsLocks.get(k) === t) rsLocks.delete(k); });
  return p;
}

// prizes: coins for a win at each level (every win pays, no daily cap). minSec: fastest believable game.
const GAMES = {
  bowl: { name: 'Modern Bowl', emoji: '🏈', tag: 'Retro football with YOUR Lineup.', prizes: [200, 450, 900, 1600], daily: 5, minSec: 50, maxScore: 250, practice: true },
  chess: { name: 'Chess', emoji: '♟️', tag: 'Checkmate the computer.', prizes: [80, 200, 450, 900], daily: 4, minSec: 15, verify: 'chess' },
  pool: { name: '8-Ball Pool', emoji: '🎱', tag: 'Sink your group, then the 8.', prizes: [60, 150, 300, 550], daily: 5, minSec: 10, maxScore: 7 },
  checkers: { name: 'Checkers', emoji: '🔴', tag: 'Jump every piece on the board.', prizes: [60, 150, 300, 550], daily: 4, minSec: 15, verify: 'checkers' },
  connect4: { name: 'Connect Four', emoji: '🟡', tag: 'Four in a row beats the CPU.', prizes: [40, 100, 220, 420], daily: 5, minSec: 6, verify: 'connect4' },
  trivia: { name: 'MFL Trivia', emoji: '🧠', tag: 'How well do you know the league?', prizes: [50, 120, 240, 400], daily: 3, minSec: 10, graded: true },
  fieldgoal: { name: 'Field Goal Frenzy', emoji: '🥅', tag: 'Ten kicks. Wind. Pressure.', prizes: [40, 90, 180, 320], daily: 5, minSec: 25, maxScore: 10, need: [5, 6, 7, 8] },
  bullseye: { name: 'QB Bullseye', emoji: '🎯', tag: 'Hit moving targets downfield.', prizes: [40, 90, 180, 320], daily: 5, minSec: 12, maxScore: 100, need: [8, 13, 18, 24] },
  flagpull: { name: 'Flag Pull', emoji: '🚩', tag: 'Pull flags. Don\'t touch your teammates.', prizes: [30, 80, 160, 300], daily: 5, minSec: 43, maxScore: 100 },
  blitz3d: { name: '3D Blitz', emoji: '🏟️', tag: 'Full 3D football: pull back to throw from the QB, scramble, sprint, real catches, tackles and hurdles, a 66-play playbook with Coach\'s Choice picks, 2-minute quarters. Plus Career mode. The biggest payouts in Extras.', prizes: [250, 550, 1100, 2000, 3500, 2800], daily: 5, minSec: 150, maxScore: 90, isNew: true },
  // 3D Dunk pays like 3D Blitz: the same six levels and prizes, Risk mode and both runs (RUN_GAMES). A coin game is always
  // 2-minute quarters (only Practice picks the quarter length).
  dunk3d: { name: '3D Dunk', emoji: '🏀', tag: '5-on-5 basketball. Move, shoot, pass.', prizes: [250, 550, 1100, 2000, 3500, 2800], daily: 5, minSec: 240, maxScore: 200, isNew: true },
  memory: { name: 'Card Memory', emoji: '🃏', tag: 'Match MFL player cards from memory.', prizes: [30, 70, 150, 280], daily: 5, minSec: 7, maxScore: 12 },
};
// Double or Nothing / Double or Double: a run of 3D Blitz games at Legend, Hall of Fame (the main one) or GOAT. After every win
// you cash out or play on, and the next game's level sets the multiplier: Legend x1.5, Hall of Fame x2, GOAT x2.5.
//   don: nothing up front; the cash-out starts at the first game's prize and grows with every win. One loss and the run pays nothing.
//   dod: the first game's prize is at risk for its Risk payout; the risk and the cash-out grow together. The risk is never capped
//        by the balance (each step charges the difference), so a loss can take an account into debt.
// Each game of a run is an ordinary arcade match with m.run = { id, mode, step, level, cash, atRisk, v, opts, pending?, rolled?, cashedOut? }.
// A won step pays nothing until the player cashes out (pending), or is rolled into the next step; its stake stays spent, so
// the coin totals always add up: cashing out at step n nets cash - atRisk, losing at step n loses atRisk.
const RUNS = {
  don: { name: 'Double or Nothing', emoji: '🎲', stake: () => 0, cash: (level, game = 'blitz3d') => GAMES[game].prizes[level] },
  dod: { name: 'Double or Double', emoji: '🔥', stake: (level, game = 'blitz3d') => GAMES[game].prizes[level], cash: (level, game = 'blitz3d') => GAMES[game].prizes[level] * RISK_MULT[level] },
};
const RUN_GAMES = ['blitz3d', 'dunk3d']; // the games a run can be played in (a run stays in the game it started in)
// 3D Blitz setup choices: where (The Stadium or Metcalf), Metcalf's three settings (crowd, big field, two-hand touch) and the
// time of day and weather (every mode). A run (Double or Nothing / Double or Double) at Metcalf always has the crowd, whatever the
// client sends (the big field and two-hand touch are picked). Each game of a run keeps the run's choices (m.run.opts) unless the
// player changes them on the play-on screen before the next game (where, big field, two-hand touch, time of day, weather).
// "Usual" (anything not on the lists) is the venue's own look: the stadium on a clear night, Metcalf on a sunny noon.
const BLITZ_TODS = ['morning', 'noon', 'sunset', 'night'], BLITZ_WX = ['clear', 'cloudy', 'overcast', 'rain', 'storm', 'snow', 'fog'];
const BLITZ_USUAL = { stadium: { tod: 'night', weather: 'clear' }, metcalf: { tod: 'noon', weather: 'clear' }, hancock: { tod: 'night', weather: 'clear' } };
const BLITZ_VENUE_N = { stadium: 'The Stadium', metcalf: 'Wildcat Blacktop', hancock: 'Hancock Stadium' };
// a short label of a run's setup, for the run-waiting banner: "Metcalf · Big field · Sunset · Snow"
const BLITZ_TOD_N = { morning: 'Morning', noon: 'Noon', sunset: 'Sunset', night: 'Night' }, BLITZ_WX_N = { clear: 'Sunny', cloudy: 'Partly cloudy', overcast: 'Overcast', rain: 'Rain', storm: 'Thunderstorm', snow: 'Snow', fog: 'Fog' };
const BLITZ_FIELDS = ['blacktop', 'sideways', 'regular', 'full'], BLITZ_FIELD_N = { blacktop: '', sideways: 'Sideways Blacktop', regular: 'Field Regular', full: 'Full Field' }; // Metcalf's fields (big field: the blacktop field only)
const blitzLabel = (o) => [BLITZ_VENUE_N[o.venue] || 'The Stadium', BLITZ_FIELD_N[o.mfield] || '', o.big ? 'Big field' : '', o.touch ? 'Two-hand touch' : '', BLITZ_TOD_N[o.tod], o.weather === 'clear' && o.tod === 'night' ? 'Clear' : BLITZ_WX_N[o.weather]].filter(Boolean).join(' · ');
function blitzSetup(b, run) {
  b = b || {};
  const venue = BLITZ_USUAL[b.venue] ? b.venue : 'stadium', met = venue === 'metcalf', on = (v) => [true, 1, '1', 'true', 'on'].includes(v);
  const mfield = met && BLITZ_FIELDS.includes(b.mfield) ? b.mfield : 'blacktop';
  return { venue, crowd: met && (!!run || on(b.crowd)), big: met && on(b.big) && mfield === 'blacktop', touch: met && on(b.touch), mfield,
    tod: BLITZ_TODS.includes(b.tod) ? b.tod : BLITZ_USUAL[venue].tod, weather: BLITZ_WX.includes(b.weather) ? b.weather : BLITZ_USUAL[venue].weather };
}
const RUN_LEVELS = [3, 5, 4], RUN_MAIN = 5, RUN_FACTOR = { 3: 1.5, 5: 2, 4: 2.5 }, RUN_V = 2;
const runLevel = (v) => (RUN_LEVELS.includes(+v) ? +v : RUN_MAIN);
const runFirst = (mode, level, game = 'blitz3d') => { const R = RUNS[mode]; return { step: 1, level, cash: R.cash(level, game), atRisk: R.stake(level, game), charge: R.stake(level, game) }; };
const runNext = (cur, level) => { const f = RUN_FACTOR[level], cash = Math.round(cur.cash * f), atRisk = Math.round(cur.atRisk * f); return { step: cur.step + 1, level, cash, atRisk, charge: atRisk - cur.atRisk }; };
// Runs played before the rule change (every game doubled, at Legend) pay as if every step had been x1.5 (the Legend rule now)
function runEffective(m) {
  if (!m.run) return { stake: m.stake || 0, payout: m.payout || 0 };
  if (m.run.v >= RUN_V) return { stake: m.stake || 0, payout: m.payout || 0 };
  let cur = runFirst(m.run.mode, 3);
  for (let i = 2; i <= m.run.step; i++) cur = runNext(cur, 3);
  return { stake: cur.charge, payout: m.payout ? cur.cash : 0, cash: cur.cash, atRisk: cur.atRisk };
}
// what the page and the client need to show a run step: the offer now, and the offer after one more win at either level
const runInfo = (m) => { const e = runEffective(m), cur = { step: m.run.step, level: m.run.level || 3, cash: e.cash || m.run.cash, atRisk: e.atRisk != null ? e.atRisk : m.run.atRisk }; return { id: m.id, mode: m.run.mode, name: RUNS[m.run.mode].name, emoji: RUNS[m.run.mode].emoji, step: cur.step, level: cur.level, levelName: LEVELS[cur.level], cash: cur.cash, atRisk: cur.atRisk, charge: e.stake, factor: RUN_FACTOR, order: RUN_LEVELS, main: RUN_MAIN, next: Object.fromEntries(RUN_LEVELS.map((l) => [l, { ...runNext(cur, l), levelName: LEVELS[l] }])), opts: m.game === 'dunk3d' ? null : blitzSetup(m.run.opts, true) }; };
// Refund a lost coin game: it becomes void (a void match nets 0, so its stake comes back). In a run, the run goes back to where it
// was before that game: the game before it is won again with its choice waiting (cash out, or play on).
function refundMatch(user, m, why) {
  if (!m || m.status !== 'lost') return false;
  m.status = 'void'; m.refund = { why: why || 'refund', at: new Date().toISOString() };
  if (m.run && m.run.step > 1) {
    const prev = (user.arcade || []).find((x) => x.run && x.run.id === m.run.id && x.run.step === m.run.step - 1 && x.status === 'won');
    if (prev) { prev.run.rolled = false; prev.run.pending = true; }
  }
  return true;
}
// Mark a game won that the player won but that counted as a loss (its result never reached the server, e.g. during an update).
// An ordinary game pays its prize; a run game becomes a won step with its choice waiting (cash out, or play on), as if the
// result had arrived. Not for a run that has already gone on past this game.
function markWon(user, m, why) {
  if (!m) return { ok: false, why: 'That game was not found.' };
  if (m.versus) return { ok: false, why: 'Head to Head games are settled by the Head to Head server.' };
  const refunded = m.status === 'void' && !!m.refund; // refunded by mistake: the win goes back in, and the refund is undone
  if (!(m.status === 'lost' || m.status === 'open' || refunded)) return { ok: false, why: m.status === 'won' ? 'That game is already a win.' : 'Only a lost, open or refunded game can be marked won.' };
  const later = m.run ? (user.arcade || []).filter((x) => x.run && x.run.id === m.run.id && x.run.step > m.run.step) : [];
  if (later.length) return { ok: false, why: `That run already went on to game ${Math.max(...later.map((x) => x.run.step))}, so this game can't be changed.` };
  const G = GAMES[m.game]; if (!G) return { ok: false, why: 'Unknown game.' };
  if (m.run && refunded && m.run.step > 1) { // the refund put the run back to the choice after the game before; it moves on again
    const prev = (user.arcade || []).find((x) => x.run && x.run.id === m.run.id && x.run.step === m.run.step - 1 && x.status === 'won');
    if (prev) { prev.run.pending = false; prev.run.rolled = true; if (prev.run.cashedOut) { prev.run.cashedOut = false; prev.payout = 0; delete prev.run.auto; } }
  }
  if (refunded) { m.unrefunded = m.refund; delete m.refund; }
  m.status = 'won'; delete m.forfeit; delete m.quit; m.fixed = { why: why || 'admin', at: new Date().toISOString() };
  if (m.run) { m.payout = 0; m.run.pending = true; m.run.rolled = false; m.run.cashedOut = false; delete m.run.auto; }
  else m.payout = Math.round(G.prizes[m.level] * (m.risk ? RISK_MULT[m.level] : 1));
  return { ok: true, why: m.run ? `${RUNS[m.run.mode].name} game ${m.run.step} is a win now, with the choice to cash out or play on waiting on the ${G.name} page.` : `Marked won: ${m.payout} coins.` };
}
// A game still open from before this server started was cut off by a restart (an update, a crash): its result had nowhere to go.
// A restart never turns a game into a loss: when the player starts something else and no result has come in, it is refunded
// (void, stake back), and in a run the run goes back to the choice after the game before it, as an admin refund does.
const SERVER_START = Date.now();
function cutOffByRestart(user, m, rs) {
  if (!m || m.status !== 'open' || m.versus || m.game === 'blackjack' || !(Date.parse(m.at) < SERVER_START)) return false; // a blackjack hand is never cut off: it is still there to finish
  if (rsOf(rs, m)) return false; // a run game with a save was not cut off: it is still there to continue
  m.status = 'void'; m.refund = { why: 'restart', at: new Date().toISOString() };
  if (m.run && m.run.step > 1) {
    const prev = (user.arcade || []).find((x) => x.run && x.run.id === m.run.id && x.run.step === m.run.step - 1 && x.status === 'won');
    if (prev) { prev.run.rolled = false; prev.run.pending = true; }
  }
  return true;
}
// (no longer called: a run waiting on its cash-out / play-on choice stays waiting while you play anything else, Nov 10; kept for
// reference) a won step whose choice was never made used to be cashed out when the player started anything else
function settlePending(user) {
  let n = 0;
  for (const m of user.arcade || []) if (m.run && m.run.pending && m.status === 'won') { m.payout = m.run.cash; m.run.pending = false; m.run.cashedOut = true; m.run.auto = true; n++; }
  return n;
}
// Hidden games can't be opened or started, and nothing on the site lists them; their code, routes and everyone's records stay,
// so emptying a set brings a game back. Since Dec 10, 2026 the commissioner keeps only 3D Blitz and Modern Bowl (under the name
// "Extras"): everything else is switched off here (EXTRAS_OFF also hides Hit or Stand and 3D Dunk Head to Head).
const EXTRAS_OFF = true;
const HIDDEN = new Set(EXTRAS_OFF ? ['dunk3d', 'chess', 'pool', 'trivia', 'checkers', 'connect4', 'fieldgoal', 'bullseye', 'flagpull', 'memory'] : []);
const ORDER = ['blitz3d', 'bowl', 'dunk3d', 'chess', 'pool', 'trivia', 'checkers', 'connect4', 'fieldgoal', 'bullseye', 'flagpull', 'memory'].filter((g) => !HIDDEN.has(g));
const CPU_TEAMS = [
  { name: 'JV Squad', abbr: 'JV', color: '#64748b', color2: '#e2e8f0' },
  { name: 'Hall Monitors', abbr: 'HMS', color: '#7c3aed', color2: '#f5f3ff' },
  { name: 'Detention Kings', abbr: 'DTK', color: '#b91c1c', color2: '#111111' },
  { name: 'The Faculty', abbr: 'FAC', color: '#0f172a', color2: '#facc15' },
  { name: 'The Board', abbr: 'BRD', color: '#111827', color2: '#f87171' },
  { name: 'The Principals', abbr: 'PRI', color: '#1e3a8a', color2: '#fbbf24' },
];
// The 11-player Lineup. Modern Bowl's runtime knows the first 8 spots (BOWL_SIZE); 3D Blitz uses
// all 11: WR3 is the slot, and UTIL1, UTIL2, OL1, OL2, OL3 are the five linemen (left to right).
const POSITIONS = ['QB', 'RB', 'WR1', 'WR2', 'WR3', 'TE', 'UTIL1', 'UTIL2', 'OL1', 'OL2', 'OL3'];
const POS_LABEL = ['QB', 'RB', 'WR1', 'WR2', 'WR3', 'TE', 'UTIL', 'UTIL', 'OL', 'OL', 'OL'];
const BOWL_SIZE = 8;

// ---------- player attributes ----------
// Base attributes for every real player: p.attr (set in /admin/ratings) when present, otherwise
// derived from the site rating and the Pick'em tendencies. Skills are 0-99, hgt is inches (54-78)
// and wgt pounds (70-250): these are middle-schoolers. Cards add their deltas on top (bowlPlayer).
const pickem = require('./pickem');
const ATTR_KEYS = ['thr', 'acc', 'spd', 'agi', 'sta', 'str', 'cat', 'def', 'kick', 'hgt', 'wgt'];
const SKILL_KEYS = ATTR_KEYS.slice(0, 9);
const ATTR_RANGE = { hgt: [54, 78], wgt: [70, 250] }; // everything else 0-99
const ATTR_LABEL = { thr: 'Throw power', acc: 'Accuracy', spd: 'Speed', agi: 'Agility', sta: 'Stamina', str: 'Strength', cat: 'Catching', def: 'Defense', kick: 'Kicking', hgt: 'Height', wgt: 'Weight' };
// Body types for 3D Blitz (stored as p.look.build; card effects can override).
const BUILDS = [['slim', 'Slim', 'thin and light'], ['lanky', 'Lanky', 'tall and thin, long arms and legs'], ['normal', 'Normal', 'average frame'], ['stocky', 'Stocky', 'compact and solid'], ['tank', 'Tank', 'big and strong all over'], ['fat', 'Fat', 'wide and heavy around the middle'], ['stubby', 'Stubby', 'short and thick'], ['tall', 'Tall', 'taller than most, normal frame'], ['short', 'Short', 'shorter than most, normal frame']];
const BUILD_IDS = BUILDS.map((b) => b[0]);
const clampN = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const clampAttr = (k, v, lo = 0) => (ATTR_RANGE[k] ? clampN(v, ATTR_RANGE[k][0], ATTR_RANGE[k][1]) : clampN(v, lo, 99));
let rateFn = null; // the site's player rating (server.js ratingOf), set when the routes load
function scoutOvr(et, t, p) { // same as server.js scoutRating, for scripts that load this file alone
  if (Number.isFinite(+p.tend?.ovr)) return clampN(Math.round(+p.tend.ovr), 40, 99);
  const v = ['td', 'pass', 'int'].map((k) => et.player(t, p, k)).sort((a, b) => b - a);
  return Math.round(clampN(40 + 0.45 * v[0] + 0.15 * v[1], 40, 95));
}
const etMemo = new WeakMap(); // effTend replays every game, so share it for a moment
function tendOf(db) {
  const m = etMemo.get(db);
  if (m && Date.now() - m.at < 3000) return m.et;
  const et = pickem.effTend(db);
  etMemo.set(db, { at: Date.now(), et });
  return et;
}
// Default height/weight from position, how they joined, their look and a steady per-player spread.
const POS_BODY = [[/QB|QUARTER/, 1, 0], [/RB|RUNNING|HALF/, -1, 8], [/WR|RECEIVER|WIDE/, 1, -6], [/\bTE\b|TIGHT/, 2, 22], [/OL|LINEMAN|CENTER/, 1, 40], [/DL|DEF.*LINE/, 1, 35], [/LB|LINEBACK/, 1, 15], [/DB|CB|CORNER|SAFETY/, 0, -4], [/\bK\b|KICK/, -1, -8]];
const TAG_BODY = { C: [1.5, 10], TR: [0.5, 4], 'Rd 1': [1, 6], 'Rd 2': [0.5, 3], 'Rd 4': [-0.5, -3] };
const BUILD_BODY = { slim: [0, -15], lanky: [2, -12], stocky: [-1, 18], tank: [1, 45], fat: [0, 50], stubby: [-3, 20], tall: [4, 8], short: [-4, -8] };
function bodyOf(t, p) {
  const pos = String(p.position || '').toUpperCase(), L = p.look || {};
  const [, ph, pw] = POS_BODY.find(([re]) => re.test(pos)) || [0, 0, 0];
  const [th, tw] = TAG_BODY[p.tag] || [0, 0];
  const [bh, bw] = BUILD_BODY[L.build] || [0, 0];
  const lh = L.height === 'short' ? -3 : L.height === 'tall' ? 3 : 0;
  const r = hashNum('mfl-body:' + (t ? t.id : '') + ':' + p.id);
  const hgt = clampAttr('hgt', Math.round(61 + ph + th + bh + lh + ((r % 7) - 3)));
  const wgt = clampAttr('wgt', Math.round(105 + pw + tw + bw + (hgt - 61) * 4 + (((r >>> 4) % 31) - 15)));
  return { hgt, wgt };
}
// What a player's attributes are with no admin edits (the Modern Bowl formulas, before card boosts).
function derivedAttrs(db, t, p) {
  const et = tendOf(db);
  const ovr = rateFn ? rateFn(db, t, p) : scoutOvr(et, t, p);
  const td = et.player(t, p, 'td'), pass = et.player(t, p, 'pass'), int = et.player(t, p, 'int');
  const c = (v) => Math.round(clampN(v, 30, 99));
  return { thr: c(ovr * 0.55 + pass * 0.45), acc: c(ovr * 0.6 + pass * 0.4), spd: c(ovr * 0.7 + td * 0.3), agi: c(ovr * 0.75 + td * 0.25), sta: c(ovr * 0.8 + 12),
    str: c(ovr * 0.9 + 4), cat: c(ovr * 0.6 + td * 0.4), def: c(ovr * 0.6 + int * 0.4), kick: c(ovr * 0.8 + 8), ...bodyOf(t, p), ovr: c(ovr) };
}
// Overall for edited attributes: the derived overall moved by the average skill change.
function attrOvr(base, a) {
  const d = SKILL_KEYS.reduce((s, k) => s + (a[k] - base[k]), 0) / SKILL_KEYS.length;
  return clampN(Math.round(base.ovr + d), 0, 99);
}
// playerAttrs(db, team, player) -> { thr, acc, spd, agi, sta, str, cat, def, kick, hgt, wgt, ovr }
function playerAttrs(db, team, player) {
  const t = typeof team === 'string' ? db.teams[team] : team;
  const p = typeof player === 'string' ? t && t.roster.find((x) => x.id === player) : player;
  if (!t || !p) return null;
  const base = derivedAttrs(db, t, p), a = p.attr && typeof p.attr === 'object' ? p.attr : null;
  if (!a) return base;
  const has = (k) => a[k] != null && a[k] !== '' && Number.isFinite(+a[k]);
  const out = {};
  for (const k of ATTR_KEYS) out[k] = has(k) ? clampAttr(k, Math.round(+a[k])) : base[k];
  out.ovr = has('ovr') ? clampN(Math.round(+a.ovr), 0, 99) : attrOvr(base, out);
  return out;
}
// A player on a card plays at the card's overall (cards.cardOvr): on average the player's skills sit as far above (or
// below) their own ratings as the card's overall is from the player's rating. The card's own changes (cards.cardEffects) only decide which
// skills sit higher or lower than that, so they never stack on top of the overall. `shift` is the move every skill gets
// before the card's own changes. Returns { base, attr, shift, ovr, eff }.
function cardAttrs(db, team, player, card) {
  const t = typeof team === 'string' ? db.teams[team] : team;
  const p = typeof player === 'string' ? t && t.roster.find((x) => x.id === player) : player;
  const base = t && p ? playerAttrs(db, t, p) : null;
  if (!base) return null;
  if (!card) return { base, attr: base, shift: 0, ovr: base.ovr, eff: null };
  const rating = rateFn ? rateFn(db, t, p) : base.ovr;
  const ovr = cards.cardOvr(card, rating);
  const eff = cards.cardEffects(card), d = (eff && eff.attr) || {}, dv = (k) => Math.round(+d[k]) || 0;
  const avgD = SKILL_KEYS.reduce((s, k) => s + dv(k), 0) / SKILL_KEYS.length;
  const shift = Math.round(ovr - rating - avgD);
  const attr = {};
  for (const k of ATTR_KEYS) attr[k] = clampAttr(k, Math.round(base[k] + (SKILL_KEYS.includes(k) ? shift : 0) + dv(k)), 30);
  if (cards.isAllMax(card)) for (const k of SKILL_KEYS) attr[k] = 99; // the Invincible set: 99 in everything
  attr.ovr = ovr;
  return { base, attr, shift, ovr, eff };
}

// ---------- basketball (3D Dunk) ----------
// A real player's basketball ratings (cards.bbBase): the admin's p.bb (Basketball overall and any of the 15 ratings) wins, the rest
// comes from his football attributes above and his height/weight. On a card, cards.bbAttrs plays him at the card's basketball overall.
function bbBaseOf(db, team, player) {
  const t = typeof team === 'string' ? db.teams[team] : team;
  const p = typeof player === 'string' ? t && t.roster.find((x) => x.id === player) : player;
  const fb = t && p ? playerAttrs(db, t, p) : null;
  return fb ? cards.bbBase(p, fb) : null;
}
// -> { base, attr: { 15 ratings, ovr, hgt, wgt }, shift, ovr, eff } (eff null with no card)
function bbCardAttrs(db, team, player, card) {
  const base = bbBaseOf(db, team, player);
  return base ? cards.bbAttrs(card || null, base) : null;
}

// ---------- coins ----------
// Same seeded generator as public/arcade/arcade.js and engines.js.
function rngFrom(seed) {
  let h = 2166136261 >>> 0;
  const s = String(seed);
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  let a = h >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function matchNet(m) {
  if (m.status === 'void') return 0;
  if (m.game === 'blackjack') return m.status === 'open' ? -(m.stake || 0) : (m.payout || 0) - (m.stake || 0); // a lost split can still pay back one hand's bet
  const e = runEffective(m);
  if (m.status === 'won') return e.payout - e.stake;
  return -e.stake; // open or lost
}

// ---------- daily challenges ----------
const CHALLENGES = [
  { id: 'picks2', text: 'Make 2 picks', reward: 75, easy: true, need: 2, count: (d) => d.bets },
  { id: 'arcade3', text: 'Play 3 times in Extras', reward: 100, easy: true, need: 3, count: (d) => d.played },
  { id: 'lineup', text: 'Save your Lineup', reward: 60, easy: true, need: 1, count: (d) => d.lineups },
  { id: 'pack', text: 'Open a pack', reward: 60, easy: true, need: 1, count: (d) => d.packs },
  { id: 'win1', text: 'Win once in Extras', reward: 120, need: 1, count: (d) => d.wins },
  { id: 'win3', text: 'Win 3 times in Extras', reward: 220, need: 3, count: (d) => d.wins },
  { id: 'bowlwin', text: 'Win at 3D Blitz or Modern Bowl', reward: 200, need: 1, count: (d) => (d.winsBy.bowl || 0) + (d.winsBy.blitz3d || 0) },
  { id: 'bowltd', text: 'Score 3 TDs in one 3D Blitz or Modern Bowl match', reward: 150, need: 3, count: (d) => d.bowlTds },
  { id: 'prowin', text: 'Win in Extras on Pro or harder', reward: 160, need: 1, count: (d) => d.proWins },
  { id: 'risk', text: 'Win in Risk mode', reward: 200, need: 1, count: (d) => d.riskWins },
  { id: 'board', text: 'Win at Chess, Checkers or Connect Four', reward: 150, need: 1, count: (d) => (d.winsBy.chess || 0) + (d.winsBy.checkers || 0) + (d.winsBy.connect4 || 0) },
  { id: 'trivia', text: 'Get 6 trivia questions right in one game', reward: 120, need: 6, count: (d) => d.triviaBest },
  { id: 'variety', text: 'Play 3 different Arcade games', reward: 140, need: 3, count: (d) => d.kinds },
];
const CH_START = '2026-10-29';
// From this day on, challenges that need a hidden game aren't picked (earlier days keep the full list, so no past reward changes).
const CH_TRIM_FROM = '2026-12-10';
const CH_NEEDS_HIDDEN = new Set(['board', 'trivia', 'variety']);
const CHECKIN = 150; // coins for the game-day check-in
function hashNum(s) { return parseInt(crypto.createHash('sha1').update(String(s)).digest('hex').slice(0, 8), 16); }
const challengePool = (day) => (EXTRAS_OFF && day >= CH_TRIM_FROM ? CHALLENGES.filter((c) => !CH_NEEDS_HIDDEN.has(c.id)) : CHALLENGES);
function challengesFor(day) {
  const pool = challengePool(day);
  const easy = pool.filter((c) => c.easy), hard = pool.filter((c) => !c.easy);
  const h = hashNum('mfl-ch:' + day);
  const a = hard[h % hard.length], b = hard[(h >>> 8) % hard.length] === a ? hard[((h >>> 8) + 1) % hard.length] : hard[(h >>> 8) % hard.length];
  return [easy[(h >>> 16) % easy.length], a, b];
}

module.exports = function arcade(app, h) {
  const { esc, icon, layout, pk, TZ, load, getDoc, putDoc, userKey, currentUser, loadAccount, ratingOf, coins, shortDate, assetUrl } = h;
  const localDay = (iso) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date(iso));
  const today = () => localDay(new Date().toISOString());

  // What a user did on one day (for challenges).
  function dayFacts(user, day) {
    const ms = (user.arcade || []).filter((m) => m.local?.slice(0, 10) === day && m.game !== 'blackjack'); // Blackjack hands are bets, not games: they don't count for challenges
    const won = ms.filter((m) => m.status === 'won' && !(m.versus && m.versus.reason !== 'final'));
    const winsBy = {}; for (const m of won) winsBy[m.game] = (winsBy[m.game] || 0) + 1;
    return {
      bets: (user.bets || []).filter((b) => localDay(b.placed) === day).length,
      played: ms.length, wins: won.length, winsBy, kinds: new Set(ms.map((m) => m.game)).size,
      bowlTds: Math.max(0, ...ms.filter((m) => m.game === 'bowl' || m.game === 'blitz3d').map((m) => m.stats?.td || 0)),
      proWins: won.filter((m) => m.level >= 1).length, riskWins: won.filter((m) => m.risk).length,
      triviaBest: Math.max(0, ...ms.filter((m) => m.game === 'trivia').map((m) => m.score || 0)),
      packs: (user.packs || []).filter((p) => p.local?.slice(0, 10) === day).length,
      lineups: (user.lineups || []).filter((l) => l.local?.slice(0, 10) === day).length,
    };
  }
  function challengeStatus(user, day) {
    const f = dayFacts(user, day);
    return challengesFor(day).map((c) => { const n = c.count(f); return { ...c, n: Math.min(n, c.need), done: n >= c.need }; });
  }
  // Every day since challenges started: coins for each one completed.
  // Challenge coins by day (for the coin history), and the total.
  function challengeDays(user) {
    const days = new Set([...(user.arcade || []).map((m) => m.local?.slice(0, 10)), ...(user.bets || []).map((b) => localDay(b.placed)), ...(user.packs || []).map((p) => p.local?.slice(0, 10)), ...(user.lineups || []).map((l) => l.local?.slice(0, 10))]);
    const out = [];
    for (const d of [...days].sort()) if (d && d >= CH_START) { const done = challengeStatus(user, d).filter((c) => c.done); const coins = done.reduce((t, c) => t + c.reward, 0); if (coins) out.push({ day: d, coins, n: done.length }); }
    return out;
  }
  function challengeCoins(user) { return challengeDays(user).reduce((t, x) => t + x.coins, 0); }

  function canCheckIn(db, user) {
    const day = today(), now = pk.nowLocal(TZ).slice(11, 16);
    const game = db.games.find((g) => g.date === day && g.status !== 'postponed');
    if (!game) return { ok: false, why: 'Check-in opens on game days.' };
    if (now < '11:30' || now > '14:30') return { ok: false, why: 'Check-in is open 11:30 AM to 2:30 PM on game days.' };
    if ((user.checkins || []).includes(day)) return { ok: false, done: true, why: 'Checked in today ✓' };
    return { ok: true };
  }
  // Coins from the Arcade, challenges and check-ins (server.js adds these to the wallet).
  function arcadeCoins(user) {
    // won = what wins paid on top of their stakes; lost = stakes lost (Risk mode). Career games are in here too.
    let won = 0, lost = 0, played = 0;
    for (const m of user.arcade || []) { const n = matchNet(m); if (n > 0) won += n; else lost -= n; if (m.status === 'won' || m.status === 'lost') played++; }
    const bo = user.bjOld; // older Blackjack hands, folded together (blackjack.js)
    if (bo) { won += bo.wonNet || 0; lost += bo.lostNet || 0; played += (bo.won || 0) + (bo.lost || 0); }
    return { arcade: won - lost, arcadeWon: won, arcadeLost: lost, arcadePlayed: played, challenges: challengeCoins(user), checkins: (user.checkins || []).length * CHECKIN };
  }
  h.arcadeCoins = arcadeCoins;

  // ---------- Modern Bowl / 3D Blitz rosters ----------
  rateFn = ratingOf;
  // A player in a game: on a card, the player plays at the card's overall (cardAttrs); with no card, at their own attributes.
  function bowlPlayer(db, t, p, pos, card) {
    const base = playerAttrs(db, t, p);
    const ca = card ? cardAttrs(db, t, p, card) : null;
    const eff = ca ? ca.eff : null;
    const g = (k, v) => clampAttr(k, Math.round(v), 30);
    const r = ca ? { ...ca.attr } : Object.fromEntries([...ATTR_KEYS, 'ovr'].map((k) => [k, g(k, base[k])]));
    const build = (eff && BUILD_IDS.includes(eff.build) && eff.build) || (p.look && BUILD_IDS.includes(p.look.build) && p.look.build) || null;
    return { pos, id: p.id, name: p.name, num: p.number || '', ...r, stars: clampN(Math.round(r.ovr / 20), 1, 5), card: card ? card.label : null, look: p.look || null, photo: p.photo ? '/media/' + p.photo : null, build, fx: (eff && eff.fx) || null };
  }
  // A real team's best 11 (fewer if the roster is smaller), placed by what they're good at.
  const FIT = {
    QB: (a) => a.thr * 0.5 + a.acc * 0.4 + a.agi * 0.1, RB: (a) => a.spd * 0.4 + a.agi * 0.35 + a.str * 0.15 + a.cat * 0.1,
    WR: (a) => a.cat * 0.45 + a.spd * 0.35 + a.agi * 0.2, TE: (a) => a.cat * 0.5 + a.str * 0.5,
    UTIL1: (a) => a.ovr * 0.6 + a.str * 0.4, UTIL2: (a) => a.ovr * 0.6 + a.kick * 0.4, OL: (a) => a.str * 0.6 + ((a.wgt - 70) / 180) * 99 * 0.4,
  };
  function realLineup(db, t) {
    const left = t.roster.map((p) => ({ p, a: playerAttrs(db, t, p) }));
    const out = [];
    for (const pos of POSITIONS) {
      const fit = FIT[pos] || FIT[pos.replace(/\d$/, '')];
      left.sort((x, y) => fit(y.a) - fit(x.a));
      const x = left.shift();
      if (x) out.push(bowlPlayer(db, t, x.p, pos, null));
    }
    return out;
  }
  function myLineup(db, user) {
    const own = cards.collection(user);
    const ids = ((user.lineups || []).at(-1)?.cards || []);
    return POSITIONS.map((pos, i) => { const c = ids[i] && own[ids[i]] ? cards.cardInfo(db, ids[i]) : null; return c ? bowlPlayer(db, c.t, c.p, pos, c) : null; });
  }
  function bowlTeam(db, user, which) {
    if (which === 'mine') {
      const ps = user ? myLineup(db, user) : [];
      if (ps.filter(Boolean).length < POSITIONS.length) return null;
      const nm = `${user.name}'s Lineup`;
      return { name: nm.length <= 18 ? nm : user.name.slice(0, 18), abbr: user.name.slice(0, 3).toUpperCase(), color: '#ffc21a', color2: '#151515', players: ps };
    }
    const t = db.teams[which];
    if (t) return { name: t.name, abbr: t.abbr, color: t.color, color2: t.color2, players: realLineup(db, t) };
    const cpu = CPU_TEAMS[Number(String(which).replace('cpu', ''))];
    return cpu ? { ...cpu, players: [] } : null;
  }
  // Modern Bowl's runtime takes the first 8 Lineup spots (QB..UTIL2).
  const bowl8 = (team) => (team && team.players ? { ...team, players: team.players.slice(0, BOWL_SIZE) } : team);
  // One 3D Blitz roster entry (the shared game-roster shape).
  const R_KEYS = ['spd', 'str', 'agi', 'cat', 'thr', 'acc', 'sta', 'kick', 'def', 'hgt', 'wgt', 'ovr'];
  const rosterEntry = (team, p) => ({ id: p.id, name: p.name, pos: p.pos, team: team.name, color: team.color, color2: team.color2, number: p.num || '', photo: p.photo || null,
    look: { ...(p.look || {}), build: p.build || null }, r: Object.fromEntries(R_KEYS.map((k) => [k, p[k]])), fx: p.fx || null });
  const teamOvr = (team) => (team.players || []).filter(Boolean).reduce((s, p, _, a) => s + p.ovr / a.length, 0) || 60;

  // ---------- trivia ----------
  function seasonLines(db) {
    const tot = {};
    for (const g of db.games.filter((x) => x.status === 'final')) {
      const L = cards.gameLines(db, g, null);
      for (const [k, l] of Object.entries(L)) { const o = (tot[k] = tot[k] || { td: 0, pass: 0, int: 0, gp: 0 }); o.td += l.td; o.pass += l.pass; o.int += l.int; o.gp++; }
    }
    return tot;
  }
  function triviaQuiz(db, rng, n) {
    const teams = liveTeams(db), players = teams.flatMap((t) => t.roster.map((p) => ({ t, p })));
    const tot = seasonLines(db), stat = (x, k) => tot[x.t.id + '|' + x.p.id]?.[k] || 0;
    const finals = db.games.filter((g) => g.status === 'final' && g.homeScore != null && !g.scoreText);
    const pick = (arr) => arr[Math.floor(rng() * arr.length)];
    const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
    const others = (right, pool, k = 3) => shuffle(pool.filter((x) => x !== right)).slice(0, k);
    const gens = [
      () => { const x = pick(players); return { q: `Which team does ${x.p.name} play for?`, a: x.t.name, opts: teams.map((t) => t.name) }; },
      () => { const best = [...players].sort((a, b) => stat(b, 'td') - stat(a, 'td'))[0]; if (!stat(best, 'td')) return null; return { q: 'Who has the most touchdowns this season?', a: best.p.name, opts: [best.p.name, ...others(best, players).map((x) => x.p.name)] }; },
      () => { const best = [...players].sort((a, b) => stat(b, 'pass') - stat(a, 'pass'))[0]; if (!stat(best, 'pass')) return null; return { q: 'Who has thrown the most TD passes?', a: best.p.name, opts: [best.p.name, ...others(best, players).map((x) => x.p.name)] }; },
      () => { const best = [...players].sort((a, b) => stat(b, 'int') - stat(a, 'int'))[0]; if (!stat(best, 'int')) return null; return { q: 'Who has the most interceptions?', a: best.p.name, opts: [best.p.name, ...others(best, players).map((x) => x.p.name)] }; },
      () => { const g = pick(finals); if (!g) return null; const A = db.teams[g.home], B = db.teams[g.away]; const right = `${A.abbr} ${g.homeScore} - ${g.awayScore} ${B.abbr}`; const fake = new Set([right]); while (fake.size < 4) { fake.add(`${A.abbr} ${7 * Math.floor(rng() * 5)} - ${7 * Math.floor(rng() * 5)} ${B.abbr}`); } return { q: `What was the final score on ${shortDate(g.date)}?`, a: right, opts: [...fake] }; },
      () => { const t = pick(teams); const c = t.roster.find((p) => p.tag === 'C'); if (!c) return null; return { q: `Who is the captain of the ${t.name}?`, a: c.name, opts: [c.name, ...others(c, t.roster.concat(...teams.map((x) => x.roster))).map((p) => p.name)] }; },
      () => { const x = pick(players.filter((y) => stat(y, 'td') > 0)); if (!x) return null; const n0 = stat(x, 'td'); const opts = new Set([String(n0)]); while (opts.size < 4) opts.add(String(Math.max(0, n0 + Math.floor(rng() * 7) - 3))); return { q: `How many touchdowns does ${x.p.name} have this season?`, a: String(n0), opts: [...opts] }; },
      () => { const x = pick(players.filter((y) => y.p.number)); if (!x) return null; const opts = new Set([String(x.p.number)]); while (opts.size < 4) opts.add(String(1 + Math.floor(rng() * 30))); return { q: `What number does ${x.p.name} wear?`, a: String(x.p.number), opts: [...opts] }; },
      () => { const g = pick(finals); if (!g) return null; const A = db.teams[g.home], B = db.teams[g.away]; const right = g.homeScore > g.awayScore ? A.name : g.awayScore > g.homeScore ? B.name : 'It was a tie'; return { q: `Who won the game on ${shortDate(g.date)}?`, a: right, opts: [A.name, B.name, 'It was a tie'] }; },
      () => { const x = pick(players); const rows = { C: 'Captain', TR: 'Team Rep', FA: 'Free Agent' }; const right = rows[x.p.tag] || (x.p.tag?.startsWith('Rd') ? `Drafted (${x.p.tag.replace('Rd', 'Round')})` : null); if (!right) return null; return { q: `How did ${x.p.name} join their team?`, a: right, opts: shuffle(['Captain', 'Team Rep', 'Free Agent', 'Drafted (Round 1)', 'Drafted (Round 2)', 'Drafted (Round 3)', 'Drafted (Round 4)'].filter((o) => o !== right)).slice(0, 3).concat(right) }; },
    ];
    const qs = [], seen = new Set();
    for (let tries = 0; qs.length < n && tries < 200; tries++) {
      const q = gens[Math.floor(rng() * gens.length)]();
      if (!q || seen.has(q.q)) continue;
      seen.add(q.q);
      const opts = shuffle([...new Set(q.opts)]).slice(0, 4);
      if (!opts.includes(q.a)) opts[Math.floor(rng() * opts.length)] = q.a;
      qs.push({ q: q.q, opts, a: opts.indexOf(q.a) });
    }
    return qs;
  }
  const TRIVIA = { n: [6, 8, 10, 12], need: [4, 6, 8, 10], secs: [20, 15, 12, 10] };

  // ---------- board-game verification (off the main thread) ----------
  function verifyBoard(game, moves, level, seed) {
    return new Promise((resolve) => {
      const w = new Worker(`const { parentPort, workerData } = require('worker_threads');
        const E = require(workerData.file);
        try { parentPort.postMessage(E.verify(workerData.game, workerData.moves, workerData.level, workerData.seed)); }
        catch (e) { parentPort.postMessage({ result: 'invalid', reason: String(e && e.message || e) }); }`, { eval: true, workerData: { file: path.join(__dirname, 'public/arcade/engines.js'), game, moves, level, seed } });
      const timer = setTimeout(() => { w.terminate(); resolve({ result: 'invalid', reason: 'Verification timed out' }); }, 60000);
      w.on('message', (m) => { clearTimeout(timer); w.terminate(); resolve(m); });
      w.on('error', (e) => { clearTimeout(timer); resolve({ result: 'invalid', reason: e.message }); });
    });
  }

  // A game page loads its code as ordinary script files from /static/arcade/ (gzipped, cached until the file changes).
  const gameScripts = (names) => names.map((f) => `<script src="${esc(assetUrl('arcade/' + f + '.js'))}"></script>`).join('');

  // ---------- routes ----------
  require('./career')(app, h, db => liveTeams(db).map(t => ({
    ...bowlTeam(db, null, t.id), id: t.id,
  })));
  // The supplied runtime has global input handlers, so isolate it in a frame. Its scripts load as ordinary files from
  // /static/football/ (in this order).
  app.get('/play/football', (req, res) => {
    const src = (name) => `<script src="${esc(assetUrl('football/' + name))}"></script>`;
    res.type('html').set('X-Robots-Tag', 'noindex').send(require('fs').readFileSync(path.join(__dirname, 'public/football/frame.html'), 'utf8')
      .replace('<!-- MFL_EXTENSION -->', () => src('html5game/uph_poki.js'))
      .replace('<!-- MFL_RUNTIME -->', () => src('runtime.js'))
      .replace('<!-- MFL_QUALITY -->', () => src('quality.js'))
      .replace('<!-- MFL_APPEARANCE -->', () => src('appearance.js'))
      .replace('<!-- MFL_RENDERER -->', () => src('renderer.js'))
      .replace('<!-- MFL_DIFFICULTY -->', () => src('difficulty.js'))
      .replace('<!-- MFL_BRIDGE -->', () => src('bridge.js')));
  });
  const json = (res, o) => res.set('Cache-Control', 'no-store').json(o);
  const paidToday = (user, game) => (user.arcade || []).filter((m) => m.game === game && m.status === 'won' && m.local?.slice(0, 10) === today()).length;

  app.post('/arcade/start', async (req, res) => {
    try {
      const db = load();
      const G = !HIDDEN.has(req.body.game) && GAMES[req.body.game];
      if (!G) return json(res, { ok: false, error: 'Unknown game.' });
      if (G.practiceOnly && req.body.mode !== 'practice') return json(res, { ok: false, error: `${G.name} is practice only for now. Coin games are coming soon.` });
      const runMode = RUN_GAMES.includes(req.body.game) && RUNS[req.body.mode] ? req.body.mode : null; // a Double or Nothing / Double or Double run: Legend or GOAT
      const career = !runMode && ['bowl', 'blitz3d'].includes(req.body.game) && [true, '1', 'true'].includes(req.body.career); // career games: plain prize, no Risk, no Lineup check
      const level = runMode ? runLevel(req.body.level) : Math.max(0, Math.min(career && req.body.game === 'bowl' ? 3 : G.prizes.length - 1, Math.floor(Number(req.body.level) || 0))); // (the Modern Bowl career has four levels, Rookie to Legend; the 3D Blitz career has all six)
      const practice = !runMode && !career && req.body.mode === 'practice';
      const risk = !runMode && !practice && !career && (req.body.risk === '1' || req.body.risk === true || req.body.risk === 'on');
      const name = currentUser(req);
      if (!practice && !name) return json(res, { ok: false, error: runMode ? 'Log in to start a run.' : 'Log in to play for coins (or pick Practice).' });
      const user = name ? await getDoc(userKey(name), { fresh: true }) : null;
      const seed = crypto.randomBytes(8).toString('hex');
      const rng = rngFrom(seed);
      let data = {}, secret = null;
      if (req.body.game === 'bowl' && !career) {
        const mine = practice ? String(req.body.team || 'mine') : 'mine';
        const home = bowlTeam(db, user, mine);
        if (!home) return json(res, { ok: false, error: mine === 'mine' ? 'Set a full Lineup (all 11 positions) on the Cards page first, or play Practice as a real team.' : 'Pick a team.' });
        let away = practice ? bowlTeam(db, user, String(req.body.opp || 'cpu' + level)) : bowlTeam(db, user, 'cpu' + level);
        if (!away || away.name === home.name) away = bowlTeam(db, user, 'cpu' + level);
        away = { ...bowl8(away), boost: practice && away.players?.length ? (teamOvr(bowl8(away)) - 60) / 250 : 0 };
        data = { mode: practice ? 'practice' : 'coins', home: bowl8(home), away };
      } else if (req.body.game === 'trivia') {
        const quiz = triviaQuiz(db, rng, TRIVIA.n[level]);
        secret = quiz.map((q) => q.a);
        data = { questions: quiz.map(({ q, opts }) => ({ q, opts })), secs: TRIVIA.secs[level], need: TRIVIA.need[level], ...(practice ? { answers: secret } : {}) };
      } else if (req.body.game === 'blitz3d') {
        data = blitzData(db, user);
        if (!career) Object.assign(data, blitzSetup(req.body, !!runMode)); // where, Metcalf's settings, time of day and weather (Career plays its own way)
      } else if (req.body.game === 'dunk3d') {
        data = dunkData(db, user, level, seed, { qmin: practice ? req.body.qmin : 2 });
      } else if (req.body.game === 'memory') {
        data = { players: liveTeams(db).flatMap((t) => t.roster.map((p) => ({ name: p.name, team: t.name, color: t.color, color2: t.color2, photo: p.photo ? '/media/' + p.photo : null, number: p.number || '' }))) };
      }
      if (practice) return json(res, { ok: true, id: null, seed, level, levelName: LEVELS[level], risk: false, data });
      user.arcade = user.arcade || [];
      // Starting a new match forfeits any unfinished one (that's the "refresh = you still pay" rule). A live Head to Head
      // match (m.versus) is settled by versus.js, not here.
      // A run game with a save stays open to continue while anything but another run is played (starting a run ends it, as before).
      const rs = await getDoc(rsKey(name), { fresh: true });
      for (const m of user.arcade) if (m.status === 'open' && !m.versus && m.game !== 'blackjack' && !(!runMode && rsLive(rs, m)) && !cutOffByRestart(user, m, rs)) { m.status = 'lost'; m.forfeit = true; } // a Blackjack hand is never forfeited (blackjack.js)
      // a run waiting on its choice (cash out or play on) stays waiting: playing something else in between never ends it
      const step = runMode ? runFirst(runMode, level, req.body.game) : null;
      const stake = runMode ? step.charge : risk ? G.prizes[level] : 0; // Risk mode: the whole prize goes on the line; a run's risk is never capped by the balance
      if (stake && !runMode) {
        const bal = h.accountOf(db, user, await h.survivorNow(db)).balance;
        if (bal < stake) { await putDoc(userKey(name), user); return json(res, { ok: false, error: `Risk mode costs ${stake} coins up front. You have ${bal}.` }); }
      }
      const m = { id: crypto.randomBytes(6).toString('hex'), game: req.body.game, level, risk, stake, seed, at: new Date().toISOString(), local: pk.nowLocal(TZ), status: 'open', payout: 0 };
      if (secret) m.secret = secret;
      if (career) m.career = true;
      if (runMode) m.run = { id: crypto.randomBytes(4).toString('hex'), mode: runMode, step: 1, level, cash: step.cash, atRisk: step.atRisk, v: RUN_V, ...(req.body.game === 'blitz3d' ? { opts: blitzSetup(data, true) } : {}) };
      user.arcade.push(m);
      if (user.arcade.length > 600) user.arcade = user.arcade.slice(-600);
      await putDoc(userKey(name), user);
      if (runMode && req.body.game === 'blitz3d') await rsLock(name, () => putDoc(rsKey(name), { id: m.id, seq: 0, act: 0, last: Date.now(), at: m.at, data })); // only a 3D Blitz run game is saved to continue later
      json(res, { ok: true, id: m.id, seed, level, levelName: LEVELS[level], risk, stake, data, ...(runMode ? { run: runInfo(m) } : {}), ...(career ? { career: true, prize: G.prizes[level], lineup: !!(typeof bowlTeam === 'function' && bowlTeam(db, user, 'mine')) } : {}) });
    } catch (e) { console.error(e); json(res, { ok: false, error: 'Could not start the game.' }); }
  });
  // Your Lineup if you have one (all 11, QB first), otherwise a real team's lineup.
  function blitzData(db, user) {
    const team = bowlTeam(db, user, 'mine') || bowlTeam(db, user, (defaultTeam(db) || {}).id);
    return { players: (team.players || []).filter(Boolean).map((p) => rosterEntry(team, p)) };
  }
  // ---------- 3D Dunk ----------
  // The game's data (the engine contract): home and away, 6 to 8 players each (5 starters PG, SG, SF, PF, C, then the sixth, seventh and eighth man), every
  // player with his basketball ratings (bb, 25-99) and what the engine needs to draw him (exact roster name and id for scanned heads,
  // number, photo, look, height in inches and weight in pounds).
  const DUNK_KEEP = 6, DUNK_MAX = 8;
  const dunkCpuNames = ['J. Carter', 'M. Brooks', 'D. Ellis', 'T. Grant', 'K. Hayes', 'R. Lowe', 'A. Price', 'C. Reed', 'L. Shaw', 'B. Wells'];
  function dunkPlayer(db, t, p, card, pos, sixth) {
    const ca = bbCardAttrs(db, t, p, card);
    const eff = card ? cards.cardEffects(card) : null;
    const build = (eff && BUILD_IDS.includes(eff.build) && eff.build) || (p.look && BUILD_IDS.includes(p.look.build) && p.look.build) || null;
    const bb = { ovr: ca.attr.ovr };
    for (const k of cards.BB_KEYS) bb[k] = ca.attr[k];
    return { id: p.id, name: p.name, num: p.number || '', photo: p.photo ? '/media/' + p.photo : null, look: { ...(p.look || {}), build },
      hgt: clampAttr('hgt', ca.attr.hgt), wgt: clampAttr('wgt', ca.attr.wgt), pos, sixth: !!sixth, bb, team: t.name,
      fx: (eff && eff.fx) || null, card: card ? { id: card.id, rarity: card.rarity, label: card.label } : null };
  }
  // 5 starters placed by what they're good at (cards.bbPlace), in PG..C order, then the sixth man at his best spot.
  function dunkOrder(list) {
    const st = list.slice(0, 5), pos = cards.bbPlace(st.map((x) => x.a));
    const out = st.map((x, i) => ({ ...x, pos: pos[i] })).sort((a, b) => cards.BB_POS.indexOf(a.pos) - cards.BB_POS.indexOf(b.pos));
    for (let i = 5; i < list.length && i < DUNK_MAX; i++) out.push({ ...list[i], pos: cards.bbBestPos(list[i].a), sixth: i === 5 });
    return out;
  }
  // A made-up player (CPU teams, or to fill a real roster shorter than 6).
  function dunkCpuPlayer(team, i, ovr, rnd, nameAt = 0) {
    const r = (lo, hi) => Math.round(lo + (hi - lo) * rnd());
    const arche = [{ spd: 8, agi: 8, acc: 4, hgt: -2 }, { acc: 8, thr: 6, spd: 3 }, { agi: 4, cat: 4, def: 3, hgt: 1 }, { str: 8, def: 5, hgt: 3 }, { str: 10, def: 8, hgt: 5 }, {}][i % 6];
    const fb = { thr: 60, acc: 60, spd: 60, agi: 60, sta: 65, str: 60, cat: 60, def: 60, kick: 55, hgt: 62, wgt: 120, ovr };
    for (const [k, v] of Object.entries(arche)) fb[k] += v;
    fb.hgt = clampAttr('hgt', fb.hgt + r(-1, 2)); fb.wgt = clampAttr('wgt', 105 + (fb.hgt - 60) * 5 + r(-8, 12));
    const b = cards.bbBase({ bb: { ovr: clampN(ovr + r(-3, 2), 25, 99) } }, fb);
    const bb = { ovr: b.ovr }; for (const k of cards.BB_KEYS) bb[k] = b[k];
    return { id: null, name: dunkCpuNames[(i + nameAt) % dunkCpuNames.length], num: String(r(1, 55)), photo: null, look: { skin: r(0, 5) }, hgt: b.hgt, wgt: b.wgt, pos: null, sixth: false, bb, team: team.name, fx: null, card: null, a: b };
  }
  // A real MFL team: its top 6 by basketball overall.
  // `skip`: player ids already on the other team (your cards can be of this team's players): they only fill in when fewer than 6 others are left.
  function dunkRealTeam(db, t, rnd, skip) {
    const top = (ps) => ps.map((p) => ({ p, a: bbBaseOf(db, t, p) })).filter((x) => x.a).sort((x, y) => y.a.ovr - x.a.ovr);
    const out = skip && skip.size ? top(t.roster.filter((p) => !skip.has(p.id))) : top(t.roster);
    // a player already on the other side never plays twice: a short roster is filled with made-up players below
    const ps = out.slice(0, DUNK_MAX);
    const list = ps.map((x) => ({ ...dunkPlayer(db, t, x.p, null, null, false), a: x.a }));
    for (let i = list.length; i < DUNK_KEEP; i++) list.push(dunkCpuPlayer(t, i, 58, rnd));
    return { name: t.name, abbr: t.abbr, color: t.color, color2: t.color2, mine: false, teamId: t.id, players: dunkOrder(list) };
  }
  // The CPU teams (GOAT and Hall of Fame play one): made-up players, rated by the level.
  function dunkCpuTeam(level, rnd) {
    const c = CPU_TEAMS[Math.floor(rnd() * CPU_TEAMS.length)], ovr = [62, 68, 74, 80, 90, 86][level] || 70;
    const at = Math.floor(rnd() * dunkCpuNames.length);
    const list = Array.from({ length: DUNK_MAX }, (_, i) => dunkCpuPlayer(c, i, ovr - (i < 5 ? 0 : 4 + (i - 5) * 2), rnd, at));
    return { name: c.name, abbr: c.abbr, color: c.color, color2: c.color2, mine: false, cpu: true, players: dunkOrder(list) };
  }
  // The user's saved Dunk lineup (user.bbLineup.cards: PG, SG, SF, PF, C, sixth man, then an optional 7th and 8th), or null unless all of them are still owned and different players.
  function dunkLineupCards(db, user) {
    const ids = user && user.bbLineup && Array.isArray(user.bbLineup.cards) ? user.bbLineup.cards : null;
    if (!ids || ids.length < DUNK_KEEP || ids.length > DUNK_MAX) return null;
    const own = cards.collection(user), seen = new Set(), out = [];
    for (const id of ids) {
      const c = id && own[id] ? cards.cardInfo(db, id) : null;
      if (!c || seen.has(c.pid)) return null;
      seen.add(c.pid); out.push(c);
    }
    return out;
  }
  function dunkMine(db, user, owned) {
    const cs = owned || dunkLineupCards(db, user);
    if (!cs) return null;
    const nm = `${user.name}'s Five`;
    return { name: nm.length <= 18 ? nm : user.name.slice(0, 18), abbr: user.name.slice(0, 3).toUpperCase(), color: '#ffc21a', color2: '#151515', mine: true,
      players: cs.map((c, i) => { const ca = i >= 5 ? bbCardAttrs(db, c.t, c.p, c) : null; return dunkPlayer(db, c.t, c.p, c, i < 5 ? cards.BB_POS[i] : cards.bbBestPos(ca.attr), i === 5); }) };
  }
  const strip = (team) => ({ ...team, players: team.players.map(({ a, ...p }) => p) });
  // Auto-pick (Head to Head, when a player has no saved Dunk lineup): the same pick as the page's Auto-pick best button. Each
  // player's best card, the top 6 players by overall, then the five starters and the sixth man placed for the best total fit.
  // -> 6 cards in slot order (PG, SG, SF, PF, C, sixth man), or null with cards of fewer than 6 different players.
  function dunkAutoCards(db, user) {
    const own = cards.collection(user), best = new Map();
    for (const id of Object.keys(own)) {
      const c = cards.cardInfo(db, id), ca = c ? bbCardAttrs(db, c.t, c.p, c) : null;
      if (!ca) continue;
      const cur = best.get(c.pid);
      if (!cur || ca.attr.ovr > cur.ca.attr.ovr || (ca.attr.ovr === cur.ca.attr.ovr && String(c.id) < String(cur.c.id))) best.set(c.pid, { c, ca });
    }
    const top = [...best.values()].sort((x, y) => y.ca.attr.ovr - x.ca.attr.ovr || String(x.c.id).localeCompare(String(y.c.id))).slice(0, 6);
    if (top.length < 6) return null;
    let bs = -Infinity, bp = null;
    for (let sixth = 0; sixth < 6; sixth++) {
      const st = top.filter((_, i) => i !== sixth);
      const perm = (a, l) => {
        if (l === 5) { const t = a.reduce((m, ci, i) => m + cards.BB_FIT[cards.BB_POS[i]](st[ci].ca.attr), 0); if (t > bs) { bs = t; bp = { sixth, order: a.slice(), st }; } return; }
        for (let i = l; i < 5; i++) { [a[l], a[i]] = [a[i], a[l]]; perm(a, l + 1); [a[l], a[i]] = [a[i], a[l]]; }
      };
      perm([0, 1, 2, 3, 4], 0);
    }
    return [...bp.order.map((ci) => bp.st[ci].c), top[bp.sixth].c];
  }
  // The team a player brings to Head to Head: his saved Dunk lineup, else an auto-pick from his cards, else a real MFL team
  // (rnd picks it; avoidId: the team the other side already plays as, when there is another one to take). The same real player
  // may be on both sides. -> { kind: 'lineup' | 'auto' | 'real', team } (team in the engine's shape, with no rating helpers)
  function dunkTeamFor(db, user, rnd, avoidId) {
    const saved = dunkLineupCards(db, user);
    if (saved) return { kind: 'lineup', team: strip(dunkMine(db, user, saved)) };
    const auto = dunkAutoCards(db, user);
    if (auto) return { kind: 'auto', team: strip(dunkMine(db, user, auto)) };
    const teams = liveTeams(db).filter((t) => t.roster && t.roster.length), pool = teams.filter((t) => t.id !== avoidId);
    const list = pool.length ? pool : teams;
    const r = rnd || Math.random;
    if (list.length) { const t = dunkRealTeam(db, list[Math.floor(r() * list.length)], r); const id = t.teamId; delete t.teamId; return { kind: 'real', team: strip(t), teamId: id }; }
    return { kind: 'real', team: strip(dunkCpuTeam(0, r)) };
  }
  // What the other side will see before a wager is accepted: which team it is and its overall (the five starters' average).
  function dunkPreview(t) {
    const five = t.team.players.slice(0, 5);
    return { kind: t.kind, name: t.team.name, ovr: Math.round(five.reduce((a, p) => a + ((p.bb && p.bb.ovr) || 0), 0) / (five.length || 1)), five: five.map((p) => ({ n: p.name, pos: p.pos, o: (p.bb && p.bb.ovr) || 0 })) };
  }
  function dunkData(db, user, level, seed, opts = {}) {
    const rnd = rngFrom('dunk:' + seed);
    const teams = liveTeams(db).filter((t) => t.roster && t.roster.length);
    // his saved lineup, else his six best cards (the same auto-pick Head to Head uses), else a random real MFL team
    const auto = user && !dunkLineupCards(db, user) ? dunkAutoCards(db, user) : null;
    const mine = dunkMine(db, user) || (auto ? dunkMine(db, user, auto) : null);
    const home = mine || (teams.length ? dunkRealTeam(db, teams[Math.floor(rnd() * teams.length)], rnd) : dunkCpuTeam(0, rnd));
    const used = new Set(home.players.map((p) => p.id).filter(Boolean));
    const others0 = teams.filter((t) => t.id !== home.teamId);
    // prefer opponents that still have a full six once the home side's players are taken out
    const full = others0.filter((t) => t.roster.filter((p) => !used.has(p.id)).length >= DUNK_KEEP);
    const others = full.length ? full : others0;
    const away = level >= 4 || !others.length ? dunkCpuTeam(level, rnd) : dunkRealTeam(db, others[Math.floor(rnd() * others.length)], rnd, used);
    const qmin = clampN(Math.round(Number(opts.qmin) || 2), 1, 4);
    const out = { home: strip(home), away: strip(away), level, quarterSecs: qmin * 60, seed };
    delete out.home.teamId; delete out.away.teamId;
    return out;
  }
  // the won step of a run that is waiting for the player's choice
  const pendingRun = (user, game = 'blitz3d') => (user && user.arcade || []).find((m) => m.run && m.run.pending && m.status === 'won' && m.game === game);
  async function runChoice(req, res, want) {
    const db = load();
    const name = currentUser(req);
    if (!name) return json(res, { ok: false, error: 'Log in again.' });
    const user = await getDoc(userKey(name), { fresh: true });
    const m = (user.arcade || []).find((x) => x.id === String(req.body.id || ''));
    if (!m || !m.run) return json(res, { ok: false, error: 'That run was not found.' });
    if (!m.run.pending || m.status !== 'won') return json(res, { ok: false, error: m.run.cashedOut ? 'That run was already cashed out.' : m.run.rolled ? 'That game was already doubled.' : 'That game has no choice to make.' });
    m.run.pending = false;
    if (want === 'cashout') {
      const info = runInfo(m);
      m.payout = info.cash; m.run.cashedOut = true;
      await putDoc(userKey(name), user);
      const bal = h.accountOf(db, user, await h.survivorNow(db)).balance;
      return json(res, { ok: true, payout: info.cash, atRisk: info.atRisk, net: info.cash - info.atRisk, balance: bal });
    }
    // play on: the won step is rolled into the next one, at the level asked for (Legend x1.5, GOAT x2); dod charges the risk's growth now
    m.run.rolled = true;
    const rs = await getDoc(rsKey(name), { fresh: true });
    for (const x of user.arcade) if (x.status === 'open' && !x.versus && x.game !== 'blackjack' && !cutOffByRestart(user, x, rs)) { x.status = 'lost'; x.forfeit = true; }
    const level = runLevel(req.body.level), step = runNext(runInfo(m), level), seed = crypto.randomBytes(8).toString('hex');
    const game = RUN_GAMES.includes(m.game) ? m.game : 'blitz3d', bz = game === 'blitz3d';
    // 3D Blitz: the setup picked on the play-on screen (cleaned: a run at Metcalf has the crowd), else the run's setup so far
    const n = { id: crypto.randomBytes(6).toString('hex'), game, level, risk: false, stake: step.charge, seed, at: new Date().toISOString(), local: pk.nowLocal(TZ), status: 'open', payout: 0, run: { id: m.run.id, mode: m.run.mode, step: step.step, level, cash: step.cash, atRisk: step.atRisk, v: RUN_V, ...(bz ? { opts: blitzSetup(req.body.venue != null ? req.body : m.run.opts, true) } : {}) } };
    user.arcade.push(n);
    if (user.arcade.length > 600) user.arcade = user.arcade.slice(-600);
    await putDoc(userKey(name), user);
    const data = bz ? { ...blitzData(db, user), ...n.run.opts } : dunkData(db, user, level, seed, { qmin: 2 });
    if (bz) await rsLock(name, () => putDoc(rsKey(name), { id: n.id, seq: 0, act: 0, last: Date.now(), at: n.at, data }));
    json(res, { ok: true, id: n.id, seed, level, levelName: LEVELS[level], risk: false, stake: n.stake, data, run: runInfo(n) });
  }
  app.post('/arcade/run/cashout', (req, res) => runChoice(req, res, 'cashout').catch((e) => { console.error(e); json(res, { ok: false, error: 'Could not cash out.' }); }));
  app.post('/arcade/run/double', (req, res) => runChoice(req, res, 'double').catch((e) => { console.error(e); json(res, { ok: false, error: 'Could not start the next game.' }); }));

  // ---------- 3D Blitz run games: save, and continue later ----------
  // POST /arcade/run/save  body (text/plain JSON, so a page going away can send it with a beacon):
  //   { id: match id, seq: the save's number (only a higher one replaces the one kept), live: null | the live play it was sent at
  //     ('snap', 'pass', 'kick', 'ko', 'ons', 'dsnap': that play is already settled against the player in it), snap: the save }
  const rsText = require('express').text({ type: 'text/plain', limit: '200kb' });
  app.post('/arcade/run/save', rsText, async (req, res) => {
    const name = currentUser(req);
    if (!name) return json(res, { ok: false, error: 'Log in again.' });
    let b = req.body;
    if (typeof b === 'string') { try { b = JSON.parse(b); } catch (e) { b = null; } }
    const id = b && String(b.id || ''), seq = b ? Math.floor(+b.seq) : 0, snap = b && b.snap;
    if (!id || !(seq > 0) || !snap || typeof snap !== 'object' || Array.isArray(snap)) return json(res, { ok: false, error: 'Bad save.' });
    if (JSON.stringify(snap).length > RSM_MAX) return json(res, { ok: false, error: 'That save is too big.' });
    try {
      const out = await rsLock(name, async () => {
        const user = await getDoc(userKey(name), { fresh: true });
        const m = ((user && user.arcade) || []).find((x) => x.id === id);
        if (!m || m.status !== 'open' || !m.run || m.game !== 'blitz3d') return { ok: false, gone: true, error: 'That game is not in progress.' };
        let doc = await getDoc(rsKey(name), { fresh: true });
        if (!doc || doc.id !== m.id) doc = { id: m.id, seq: 0, act: 0, last: Date.parse(m.at) || Date.now(), at: m.at, data: null };
        if (seq <= (doc.seq || 0)) return { ok: true, stale: true, seq: doc.seq };
        const now = Date.now(), S = snap.S || {}, n = (v) => (Number.isFinite(+v) ? +v : null);
        doc.act = rsActive(doc); doc.last = now; doc.seq = seq; doc.snap = snap; doc.at = new Date(now).toISOString();
        doc.live = b.live ? { kind: String(b.live).slice(0, 12), at: doc.at } : null; // a live play was on when this one was sent (it is the settled one)
        doc.sum = { hs: n(S.hs), as: n(S.as), qtr: n(S.qtr), clock: n(S.clock) };
        await putDoc(rsKey(name), doc);
        return { ok: true, seq };
      });
      json(res, out);
    } catch (e) { console.error(e); json(res, { ok: false, error: 'Could not save the game.' }); }
  });
  // POST /arcade/run/resume { id }: the run game in progress, from its latest save (the same answer as /arcade/start, plus save)
  app.post('/arcade/run/resume', async (req, res) => {
    try {
      const name = currentUser(req);
      if (!name) return json(res, { ok: false, error: 'Log in to continue your game.' });
      const db = load();
      const user = await getDoc(userKey(name), { fresh: true });
      const m = ((user && user.arcade) || []).find((x) => x.id === String(req.body.id || ''));
      const out = await rsLock(name, async () => {
        const doc = await getDoc(rsKey(name), { fresh: true });
        if (!m || !rsLive(doc, m)) return null;
        doc.last = Date.now(); doc.resumes = (doc.resumes || 0) + 1; // the time away never counts
        await putDoc(rsKey(name), doc);
        return doc;
      });
      if (!out) return json(res, { ok: false, error: m && m.status !== 'open' ? 'That game already ended.' : 'That game can\'t be continued.' });
      json(res, { ok: true, id: m.id, seed: m.seed, level: m.level, levelName: LEVELS[m.level], risk: false, stake: m.stake, data: out.data || { ...blitzData(db, user), ...m.run.opts }, run: runInfo(m), save: { seq: out.seq, snap: out.snap }, resumed: true });
    } catch (e) { console.error(e); json(res, { ok: false, error: 'Could not continue the game.' }); }
  });
  // the run game this user can continue, for the 3D Blitz page
  async function resumable(name, user) {
    if (!name || !user) return null;
    const doc = await getDoc(rsKey(name), { fresh: true });
    const m = doc && doc.id ? (user.arcade || []).find((x) => x.id === doc.id) : null;
    if (!m || !rsLive(doc, m)) return null;
    return { id: m.id, mode: m.run.mode, name: RUNS[m.run.mode].name, emoji: RUNS[m.run.mode].emoji, step: m.run.step, levelName: LEVELS[m.level], sum: doc.sum || null, at: doc.at };
  }

  app.post('/arcade/finish', async (req, res) => {
    try {
      const db = load();
      const name = currentUser(req);
      if (!name) return json(res, { ok: false, error: 'Log in again to save your result.' });
      const user = await getDoc(userKey(name), { fresh: true });
      const m = (user.arcade || []).find((x) => x.id === String(req.body.id || ''));
      if (!m) return json(res, { ok: false, error: 'That game was not found.' });
      if (m.versus) return json(res, { ok: false, error: 'Head to Head games are settled by the server.' });
      if (m.game === 'blackjack' || !GAMES[m.game]) return json(res, { ok: false, error: 'Hit or Stand hands are played on the Hit or Stand page.' });
      if (m.status !== 'open') return json(res, { ok: false, error: m.forfeit ? 'That game was forfeited when another one started.' : 'That game already ended.' });
      const G = GAMES[m.game], r = req.body.result || {};
      const secs = (Date.now() - Date.parse(m.at)) / 1000;
      let won = !!r.won, note = '';
      const score = Number.isFinite(+r.score) ? +r.score : null;
      const rs = m.run ? rsOf(await getDoc(rsKey(name), { fresh: true }), m) : null; // a run game with a save: only the time spent playing counts
      if ((rs ? rsActive(rs) : secs * 1000) > OPEN_MAX_MS) { won = false; note = 'That game ran too long.'; }
      if (won && secs < G.minSec) { won = false; note = 'That was too fast to count.'; }
      if (won && G.maxScore != null && score != null && (score < 0 || score > G.maxScore)) { won = false; note = 'That score is not possible.'; }
      if (won && G.need && score != null && score < G.need[m.level]) won = false;
      if (G.graded) {
        const ans = Array.isArray(r.answers) ? r.answers : [];
        const right = (m.secret || []).filter((a, i) => Number(ans[i]) === a).length;
        m.score = right; won = right >= TRIVIA.need[m.level] && secs >= G.minSec;
        note = `${right} of ${(m.secret || []).length} right.`;
      }
      if (won && G.verify) {
        const v = await verifyBoard(G.verify, Array.isArray(r.moves) ? r.moves.slice(0, 600).map(String) : [], m.level, m.seed);
        if (v.result !== 'win') { won = false; note = v.result === 'invalid' ? 'That game could not be verified.' : ''; console.warn('arcade verify', name, m.game, v); }
      }
      if (won && m.career && h.careerResult) { const c = await h.careerResult(name, m); if (c && !c.won) { won = false; note = c.note || note; } }
      // Re-read in case another tab changed the user meanwhile.
      const fresh = await getDoc(userKey(name), { fresh: true });
      const fm = (fresh.arcade || []).find((x) => x.id === m.id);
      if (!fm || fm.status !== 'open') return json(res, { ok: false, error: 'That game already ended.' });
      fm.status = won ? 'won' : 'lost';
      fm.payout = won && !fm.run ? Math.round(G.prizes[m.level] * (m.risk ? RISK_MULT[m.level] : 1)) : 0; // every win pays: no daily cap (a run's win waits for the cash out)
      if (fm.run && won) fm.run.pending = true;
      fm.score = m.score ?? score;
      fm.stats = r.stats && typeof r.stats === 'object' ? { td: Math.min(30, +r.stats.td || +r.stats.tds || 0), ...(Number.isFinite(+r.stats.opp) ? { opp: Math.max(0, Math.min(200, Math.round(+r.stats.opp))) } : {}) } : undefined;
      if (r.quit) fm.quit = true; // shown in Admin > Arcade, where a quit forced by a bug can be refunded
      const tied = !won && !!r.tie && !r.quit && fm.stats && fm.stats.opp != null && fm.stats.opp === score;
      if (tied) { fm.tie = true; if (refundMatch(fresh, fm, 'tie')) note = 'A tie: your coins are back.'; }
      fm.secs = Math.round(secs);
      if (rs) fm.secsPlayed = Math.round(rsActive(rs) / 1000);
      delete fm.secret;
      await putDoc(userKey(name), fresh);
      if (fm.run) await rsLock(name, async () => { const d = await getDoc(rsKey(name), { fresh: true }); if (d && d.id === fm.id) await putDoc(rsKey(name), { id: null, done: fm.id, at: new Date().toISOString() }); });
      const bal = h.accountOf(db, fresh, await h.survivorNow(db)).balance;
      json(res, { ok: true, won, tie: !!fm.tie, net: fm.status === 'void' ? 0 : fm.status === 'won' ? fm.payout - fm.stake : -fm.stake, balance: bal, message: note, ...(fm.run ? { run: { ...runInfo(fm), choice: won, over: !won && !fm.tie } } : {}) });
    } catch (e) { console.error(e); json(res, { ok: false, error: 'Could not save the result.' }); }
  });

  app.post('/arcade/checkin', async (req, res) => {
    const name = currentUser(req);
    if (!name) return res.redirect('/pickem/login?next=/arcade');
    const user = await getDoc(userKey(name), { fresh: true });
    if (canCheckIn(load(), user).ok) { (user.checkins = user.checkins || []).push(today()); await putDoc(userKey(name), user); }
    res.redirect('/arcade?m=checkin');
  });

  // ---------- pages ----------
  const fmt = (n) => Number(n).toLocaleString('en-US');
  function earnList(user, db) {
    const ch = user ? challengeStatus(user, today()) : challengesFor(today()).map((c) => ({ ...c, n: 0, done: false }));
    const ci = user ? canCheckIn(db, user) : { ok: false, why: 'Log in to check in on game days.' };
    return `<section class="card arc-earn"><div class="card-h"><h2>${icon('coin')} Daily challenges</h2><span class="muted sm">New ones every day</span></div>
      <div class="ch-list">${ch.map((c) => `<div class="ch ${c.done ? 'done' : ''}"><span class="ch-ic">${c.done ? '✓' : ''}</span><div><b>${esc(c.text)}</b><div class="ch-bar"><i style="width:${Math.round((c.n / c.need) * 100)}%"></i></div></div><span class="ch-r">+${c.reward}</span></div>`).join('')}</div>
      <div class="ci">${ci.ok ? `<form method="post" action="/arcade/checkin"><button class="btn">${icon('pin')} Game-day check-in · +${CHECKIN}</button></form>` : `<span class="muted sm">${icon('pin')} Game-day check-in (+${CHECKIN}): ${esc(ci.why)}</span>`}</div>
    </section>`;
  }
  const WAYS = [
    ['🏈', 'Extras', EXTRAS_OFF ? 'Win at 3D Blitz or Modern Bowl. Risk mode multiplies it up to 7×.' : 'Win any Arcade game. Risk mode multiplies it up to 5×.'],
    ...(EXTRAS_OFF ? [] : [[BJ.emoji, 'Hit or Stand', `Play up to ${fmt(BJ.max)} a hand. A win pays 1:1, 21 in two cards ${BJ.pays.join(':')}.`]]),
    ['✅', 'Daily challenges', 'Three new challenges every day.'],
    ['📍', 'Game-day check-in', `+${CHECKIN} for showing up on game days.`],
    ['🏆', 'Achievements', '+150 for every achievement you unlock.'],
    ['🎯', "Pick'em", 'Win picks on the next MFL game.'],
    ['🃏', 'Lineup', 'Your cards earn coins every game.'],
    ['🏝️', 'Survivor', 'Last one standing wins 250.'],
    ['📅', 'Daily bonus', 'Log in every day, streaks pay more.'],
    ['💰', 'Sell cards', 'Extra copies sell for coins.'],
  ];
  app.get('/arcade', async (req, res, next) => {
    try {
      const db = load();
      const name = currentUser(req);
      const { user, acct } = await loadAccount(db, name);
      const BIG_TILES = ['blitz3d', 'bowl', 'dunk3d']; // the full-width banners at the top
      const DK = EXTRAS_OFF ? '' : ' and 3D Dunk';
      const tile = (id) => { const G = GAMES[id];
        if (G.practiceOnly) return `<a class="arc-tile dk-tile" href="/arcade/${id}"><span class="arc-emoji">${G.emoji}</span><div><b>${esc(G.name)}${G.isNew ? ' <span class="arc-new">NEW</span>' : ''}</b><small>${esc(G.tag)}</small></div><span class="arc-pay dk-po">Practice only for now</span></a>`; // a practice-only game promises no coins
        return `<a class="arc-tile ${BIG_TILES.includes(id) ? 'big' : ''}" href="/arcade/${id}"><span class="arc-emoji">${G.emoji}</span><div><b>${esc(G.name)}${G.isNew ? ' <span class="arc-new">NEW</span>' : ''}</b><small>${esc(G.tag)}</small></div><span class="arc-pay">Up to ${fmt(Math.max(...G.prizes.map((p, i) => Math.round(p * RISK_MULT[i]))))}</span>${user ? `<span class="arc-left">${paidToday(user, id)} paid ${paidToday(user, id) === 1 ? 'win' : 'wins'} today</span>` : ''}</a>`; };
      const bjTile = `<a class="arc-tile" href="/arcade/hitorstand"><span class="arc-emoji">${BJ.emoji}</span><div><b>${esc(BJ.name)} <span class="arc-new">NEW</span></b><small>${esc(BJ.tag)}</small></div><span class="arc-pay">21 in two cards pays ${BJ.pays.join(':')}</span></a>`;
      const tiles = ORDER.map(tile); if (!EXTRAS_OFF) tiles.splice(Math.max(...BIG_TILES.map((g) => ORDER.indexOf(g))) + 1, 0, bjTile); // after the big tiles
      const recent = user ? (user.arcade || []).filter((m) => m.status !== 'open').slice(-6).reverse() : [];
      res.send(layout(req, 'Extras', `<section class="arc-hero"><div class="wrap">
          <div class="arc-hero-in">
            <div>${EXTRAS_OFF ? `<div class="kicker">${icon('star')} MFL Extras</div><h1>3D Blitz and Modern Bowl.</h1>
              <p>Football with the league's teams and your Lineup. 4 levels (6 in 3D Blitz: Hall of Fame and GOAT past Legend), Risk mode for up to ${Math.max(...RISK_MULT)}× the coins, live Head to Head, MFL Career, and two runs in 3D Blitz: Double or Nothing and Double or Double.</p>` : `<div class="kicker">${icon('star')} New · MFL Arcade</div><h1>Play games.<br>Win coins.</h1>
              <p>${ORDER.filter((g) => !GAMES[g].practiceOnly).length} games plus Hit or Stand (up to ${fmt(BJ.max)} a hand), 4 levels each (6 in 3D Blitz and 3D Dunk: Hall of Fame and GOAT past Legend), Risk mode for up to ${Math.max(...RISK_MULT)}× the coins, and two runs in 3D Blitz and 3D Dunk: Double or Nothing and Double or Double.</p>`}
              <div class="arc-cta"><a class="btn" href="/arcade/blitz3d?mode=don">${RUNS.don.emoji} Double or Nothing</a><a class="btn ghost" href="/arcade/blitz3d/versus">🆚 Head to Head</a><a class="btn ghost" href="/career">MFL Career</a>${user ? `<span class="arc-bal">${coins(acct.balance)}</span>` : `<a class="btn ghost" href="/pickem/signup">Sign up free</a>`}</div></div>
            <div class="arc-hero-art" aria-hidden="true"><div class="px-field"><i></i><i></i><i></i><i></i><b></b></div></div>
          </div></div></section>
        <div class="wrap">${req.query.m === 'checkin' ? '<div class="toast">Checked in ✓</div>' : ''}
          <div class="arc-grid">${tiles.join('')}</div>
          <div class="home-grid"><div class="col">${earnList(user, db)}
            ${recent.length ? `<section class="card"><div class="card-h"><h2>${EXTRAS_OFF ? 'Your recent results' : 'Your recent games'}</h2></div><ol class="lb">${recent.map((m) => `<li><b>${esc(GAMES[m.game]?.name || (m.game === 'blackjack' ? BJ.name : m.game))}</b>${m.game === 'blackjack' ? `<small>${esc(bjMod.detail(m))}</small><span class="${matchNet(m) > 0 ? 'up' : 'down'}">${matchNet(m) > 0 ? '+' + fmt(matchNet(m)) : matchNet(m) ? fmt(matchNet(m)) : 'Push'}</span></li>` : `<small>${m.versus ? `Head to Head vs @${esc(m.versus.opp)}` : LEVELS[m.level]}${m.risk ? ' · Risk' : ''}${m.run ? ` · ${RUNS[m.run.mode].name} · game ${m.run.step}` : ''}</small><span class="${m.status === 'won' ? 'up' : 'down'}">${m.status === 'void' ? 'Refunded' : m.versus && !m.stake ? (m.status === 'won' ? 'Win' : 'Loss') : m.status === 'open' && m.run ? 'In progress' : m.run && m.run.pending ? 'Choice waiting' : m.run && m.run.rolled ? 'Played on' : m.status === 'won' ? '+' + fmt(matchNet(m)) : matchNet(m) ? fmt(matchNet(m)) : 'Loss'}</span></li>`}`).join('')}</ol></section>` : ''}</div>
            <div class="col"><section class="card"><div class="card-h"><h2>Every way to earn coins</h2></div><div class="ways">${WAYS.map(([e, t, d]) => `<div><span>${e}</span><b>${t}</b><small>${d}</small></div>`).join('')}</div></section>
            <section class="card"><div class="card-h"><h2>${EXTRAS_OFF ? 'How Extras coins work' : 'How Arcade coins work'}</h2></div><ul class="how">
              <li>Pick a level: Rookie, Pro, All-Pro or Legend, and in 3D Blitz${DK} also Hall of Fame and GOAT. Harder levels pay more.</li>
              <li><b>Risk mode:</b> you put up the whole prize up front. Win and you get the prize × ${RISK_MULT.slice(0, 4).join(' / ')} (by level; ×${RISK_MULT[5]} at Hall of Fame and ×${RISK_MULT[4]} at GOAT in 3D Blitz${DK}). Lose and every coin you put up is gone.</li>
              <li><b>Double or Nothing (3D Blitz${DK}):</b> nothing up front. After every win, cash out or play one more; the next one's level sets the multiplier: Legend ×1.5, Hall of Fame ×2 (the main one), GOAT ×2.5. From Hall of Fame: ${fmt(RUNS.don.cash(5))}, then ${fmt(RUNS.don.cash(5) * 2)}, ${fmt(RUNS.don.cash(5) * 4)}… One loss and the run pays nothing.</li>
              <li><b>Double or Double (3D Blitz${DK}):</b> from Hall of Fame, ${fmt(RUNS.dod.stake(5))} at risk to cash out ${fmt(Math.round(RUNS.dod.cash(5)))} (Legend: ${fmt(RUNS.dod.stake(3))} to cash out ${fmt(RUNS.dod.cash(3))}; GOAT: ${fmt(RUNS.dod.stake(4))} to cash out ${fmt(RUNS.dod.cash(4))}), and the risk grows with the cash-out, ×1.5, ×2 or ×2.5 a game. The risk is never capped by your balance: lose and you go into debt.</li>
              <li>${EXTRAS_OFF ? 'Leaving or refreshing a match counts as a loss, except in a 3D Blitz run (Double or Nothing / Double or Double): that one you can continue later, right where you left it.' : 'Leaving or refreshing a game counts as a loss, except a game of a 3D Blitz run (Double or Nothing / Double or Double): that one you can continue later, right where you left it. (A 3D Dunk run game can\'t be continued: leaving it is a loss.)'}</li>
              <li>Every win pays, as many as you can get. <b>Practice</b> is always free and unlimited.</li></ul></section></div></div>
        </div>`));
    } catch (e) { next(e); }
  });

  // ---------- 3D Blitz career mode (formerly "franchise": routes /api/bf/* and doc keys keep that name) ----------
  // Saves live in docs "blitzfranchise/<user>": { slots: { 1: { meta, data, updated } } }. The client owns
  // the save; the server only stores it (size-capped). Coins for 3D wins go through /arcade/start + /arcade/finish
  // with the career flag, so they get the same server checks as the Arcade.
  const BF_SLOTS = ['1', '2', '3'], BF_MAX = 1400 * 1024; // (State and Nationals are 32-team brackets: a save peaks around 450 KB in a first season)
  const bfKey = (name) => 'blitzfranchise/' + name;
  const bfMeta = (m) => (m && typeof m === 'object' ? Object.fromEntries(Object.entries(m).slice(0, 12).map(([k, v]) => [String(k).slice(0, 24), typeof v === 'number' ? v : String(v).slice(0, 80)])) : {});
  // The user's card Lineup for Dynamic Lineup careers (both games). Null until the Lineup is full.
  h.careerLineup = (db, user) => (user ? bowlTeam(db, user, 'mine') : null);
  app.get('/arcade/blitz3d/franchise', (req, res) => res.redirect(302, '/career/blitz'));
  app.get('/career/blitz', async (req, res, next) => {
    try {
      const db = load();
      const name = currentUser(req);
      const { user, acct } = await loadAccount(db, name);
      // Every real MFL player with ratings, photo and look, for building rosters.
      const players = liveTeams(db).flatMap((t) => t.roster.map((p) => ({ ...bowlPlayer(db, t, p, '', null), id: p.id, team: t.id, photo: p.photo ? '/media/' + p.photo : null, tag: p.tag || '' })));
      const teams = liveTeams(db).map((t) => ({ id: t.id, name: t.name, city: t.city, abbr: t.abbr, color: t.color, color2: t.color2 }));
      const realOf = (nm) => { for (const t of [...liveTeams(db), ...Object.values(db.teams)]) { const x = t.roster.find((r) => r.name === nm); if (x) return { id: x.id, team: t.id, photo: x.photo ? '/media/' + x.photo : null }; } return {}; };
      const mine = h.careerLineup(db, user);
      const lineup = mine ? mine.players.filter(Boolean).map((p) => ({ ...p, ...realOf(p.name) })) : null;
      const boot = { user: name || null, players, teams, cpuTeams: CPU_TEAMS, slots: BF_SLOTS, prizes: GAMES.blitz3d.prizes.slice(0, 6), lineup };
      const script = gameScripts(['arcade', 'blitz3d', 'blitzfranchise']);
      res.send(layout(req, '3D Blitz Career', `<div class="wrap arc-page bf-page">
        <div class="arc-head"><a href="/career" class="muted sm">${icon('arrow')} Career</a><h1><span>🏟️</span> 3D Blitz Career</h1><p class="muted">Build a program, play every game, win titles. Every game you win in 3D pays ${[0, 1, 2, 3, 5, 4].map((i) => `${fmt(GAMES.blitz3d.prizes[i])} (${LEVELS[i]})`).join(', ')} coins.</p>${user ? `<span class="arc-bal">${coins(acct.balance)}</span>` : ''}</div>
        ${name ? '' : `<p class="muted sm"><a href="/pickem/login?next=/career/blitz">Log in</a> to save your career to your account and earn coins for wins (otherwise it saves on this device only).</p>`}
        <div id="bfRoot"></div></div>
        <script>window.MFL_BLITZ_CAREER=${JSON.stringify(boot).replace(/</g, '\\u003c')}</script>${script}`, { ticker: false }));
    } catch (e) { next(e); }
  });
  app.get('/api/bf/saves', async (req, res) => {
    const name = currentUser(req);
    if (!name) return json(res, { ok: false, error: 'Log in to use account saves.' });
    const doc = (await getDoc(bfKey(name), { fresh: true })) || { slots: {} };
    json(res, { ok: true, saves: BF_SLOTS.map((slot) => ({ slot, ...(doc.slots[slot] ? { meta: doc.slots[slot].meta, updated: doc.slots[slot].updated } : { empty: true }) })) });
  });
  app.get('/api/bf/save/:slot', async (req, res) => {
    const name = currentUser(req), slot = String(req.params.slot);
    if (!name || !BF_SLOTS.includes(slot)) return json(res, { ok: false, error: 'Not found.' });
    const doc = (await getDoc(bfKey(name), { fresh: true })) || { slots: {} };
    json(res, doc.slots[slot] ? { ok: true, ...doc.slots[slot] } : { ok: false, error: 'Empty slot.' });
  });
  app.post('/api/bf/save/:slot', async (req, res) => {
    const name = currentUser(req), slot = String(req.params.slot);
    if (!name || !BF_SLOTS.includes(slot)) return json(res, { ok: false, error: 'Log in to save.' });
    const data = req.body && req.body.data;
    if (!data || typeof data !== 'object' || JSON.stringify(data).length > BF_MAX) return json(res, { ok: false, error: 'That save is too big or empty.' });
    const doc = (await getDoc(bfKey(name), { fresh: true })) || { owner: name, slots: {} };
    doc.owner = name;
    doc.slots[slot] = { meta: bfMeta(req.body.meta), data, updated: new Date().toISOString() };
    await putDoc(bfKey(name), doc);
    json(res, { ok: true, updated: doc.slots[slot].updated });
  });
  app.post('/api/bf/delete/:slot', async (req, res) => {
    const name = currentUser(req), slot = String(req.params.slot);
    if (!name || !BF_SLOTS.includes(slot)) return json(res, { ok: false });
    const doc = (await getDoc(bfKey(name), { fresh: true })) || { owner: name, slots: {} };
    delete doc.slots[slot];
    await putDoc(bfKey(name), doc);
    json(res, { ok: true });
  });

  // ---------- 3D Dunk page: the Dunk lineup (5 starters + a sixth man from your cards) and Practice ----------
  // Saved on its own as user.bbLineup = { at, cards: [PG, SG, SF, PF, C, sixth man, 7th?, 8th?] } (never user.lineups: that one is the fantasy Lineup).
  app.post('/arcade/dunk3d/lineup', async (req, res) => {
    try {
      const name = currentUser(req);
      if (!name) return json(res, { ok: false, error: 'Log in to save a Dunk lineup.' });
      const db = load();
      const ids = Array.isArray(req.body && req.body.cards) ? req.body.cards.map((x) => String(x || '').slice(0, 120)) : [];
      if (ids.length < DUNK_KEEP || ids.length > DUNK_MAX || ids.some((id) => !id)) return json(res, { ok: false, error: 'Pick at least 6: five starters (PG, SG, SF, PF, C) and a sixth man. A 7th and 8th man are optional.' });
      const user = await getDoc(userKey(name), { fresh: true });
      const own = cards.collection(user), seen = new Set();
      for (const id of ids) {
        const c = own[id] ? cards.cardInfo(db, id) : null;
        if (!c) return json(res, { ok: false, error: 'You can only use cards you own.' });
        if (seen.has(c.pid)) return json(res, { ok: false, error: `${c.p.name} is in your lineup twice. Every spot needs a different player.` });
        seen.add(c.pid);
      }
      user.bbLineup = { at: new Date().toISOString(), cards: ids };
      await putDoc(userKey(name), user);
      json(res, { ok: true, lineup: user.bbLineup });
    } catch (e) { console.error(e); json(res, { ok: false, error: 'Could not save the lineup.' }); }
  });
  app.get('/arcade/dunk3d', async (req, res, next) => {
    try {
      const id = 'dunk3d', G = GAMES[id];
      if (!G || HIDDEN.has(id)) return next();
      const db = load();
      const name = currentUser(req);
      const { user, acct } = await loadAccount(db, name);
      // Every owned card (one row per card, never the catalog: hidden cards only show to their owner) with its basketball ratings.
      const own = user ? cards.collection(user) : {};
      const pool = Object.keys(own).map((cid) => cards.cardInfo(db, cid)).filter(Boolean).map((c) => {
        const ca = bbCardAttrs(db, c.t, c.p, c);
        if (!ca) return null;
        const a = Object.fromEntries(cards.BB_KEYS.map((k) => [k, ca.attr[k]]));
        return { id: c.id, pid: c.pid, n: c.p.name, num: c.p.number || '', tm: c.t.abbr || c.t.name, c1: c.t.color, c2: c.t.color2, ph: c.p.photo ? '/media/' + c.p.photo : null,
          lab: c.label, r: c.rarity, rn: c.rarityName, o: ca.attr.ovr, h: ca.attr.hgt, a, x: own[c.id] };
      }).filter(Boolean).sort((x, y) => y.o - x.o || x.n.localeCompare(y.n));
      const saved = user && user.bbLineup && Array.isArray(user.bbLineup.cards) ? user.bbLineup.cards : [];
      const mine = user ? dunkMine(db, user) : null;
      const firstTeam = liveTeams(db)[0];
      const levels = levelsOf(G).map((i) => `<label class="lvl"><input type="radio" name="level" value="${i}" ${i === 0 ? 'checked' : ''}><span><b>${LEVELS[i]}</b><small>Win ${fmt(G.prizes[i])}</small><em>Risk: put up ${fmt(G.prizes[i])} → win ${fmt(Math.round(G.prizes[i] * RISK_MULT[i]))}</em><small class="dk-lvl-s">${i >= 4 ? 'vs a CPU all-star team' : 'vs a real MFL team'}</small></span></label>`).join('');
      const runs = Object.keys(RUNS), pending = pendingRun(user, id), pi = pending ? runInfo(pending) : null;
      const qm = String(req.query.mode), want = user && (runs.includes(qm) || qm === 'coins') ? qm : 'practice'; // a free practice game unless the link asks for coins or a run
      const modeLabel = (m) => m === 'coins' ? `${icon('coin')} Play for coins` : m === 'practice' ? `${icon('star')} Practice` : `${RUNS[m].emoji} ${RUNS[m].name}`;
      const runInfoHtml = runs.map((m) => { const R = RUNS[m], c = Math.round(R.cash(5, id)), r = R.stake(5, id); return `<div class="run-info" data-run="${m}" hidden>${m === 'don'
        ? `<b>Hall of Fame is the main level, nothing up front.</b> Win and choose: cash out, or play one more. The next game's level sets the multiplier: Legend ×1.5, Hall of Fame ×2, GOAT ×2.5. From Hall of Fame that is ${fmt(c)}, then ${fmt(c * 2)}, ${fmt(c * 4)} and up (a Legend start begins at ${fmt(R.cash(3, id))}, GOAT at ${fmt(R.cash(4, id))}). One loss and the run pays nothing.`
        : `<b>Hall of Fame is the main level, your coins on the line.</b> From Hall of Fame, ${fmt(r)} at risk to cash out ${fmt(c)} (Legend: ${fmt(R.stake(3, id))} to cash out ${fmt(R.cash(3, id))}; GOAT: ${fmt(R.stake(4, id))} to cash out ${fmt(R.cash(4, id))}). After every win: cash out, or play one more and both grow by the next game's level, ×1.5 at Legend, ×2 at Hall of Fame, ×2.5 at GOAT. The risk is never capped by your balance. Lose and you go into debt.`}</div>`; }).join('');
      const keyCols = cards.BB_KEYS.map((k) => [k, cards.BB_SHORT[k], cards.BB_LABELS[k]]);
      const hasLu = !!(user && mine), hasAuto = !!(user && !mine && pool.length >= DUNK_KEEP);
      const lvlName = (i) => LEVELS[i];
      res.send(layout(req, G.name, `<div class="wrap arc-page dk-page">
        <div class="arc-head"><a href="/arcade" class="muted sm">${icon('arrow')} ${EXTRAS_OFF ? 'Extras' : 'Arcade'}</a><h1><span>${G.emoji}</span> ${esc(G.name)}</h1><p class="muted">5-on-5 basketball. Move, shoot, pass.</p>${user && acct ? `<span class="arc-bal">${coins(acct.balance)}</span>` : ''}</div>
        <section class="card arc-setup dk-quick"><form id="arcSetup">
          ${pending ? `<div class="run-wait" id="runWait"><b>${pi.emoji} Your ${pi.name} run is waiting.</b><span>You won game ${pi.step}. Cash out ${fmt(pi.cash)}, or play one more for ${((xs) => xs.slice(0, -1).join(', ') + ' or ' + xs[xs.length - 1])(RUN_LEVELS.map((l) => `${fmt(pi.next[l].cash)} at ${LEVELS[l]}`))}.</span><button type="button" class="btn" id="runResume">Decide now</button></div>` : ''}
          <button type="submit" class="btn arc-go dk-play">🏀 <span data-label>Play</span></button>
          <p class="dk-sub" id="dkSub" aria-live="polite"><span id="dkLvlNow">${lvlName(0)}</span> <i class="dk-here" id="dkHere">START HERE</i></p>
          <div class="dk-seg" role="radiogroup" aria-label="Game type">${['practice', 'coins'].map((m) => `<label class="mode"><input type="radio" name="mode" value="${m}" ${m === want ? 'checked' : ''} ${m !== 'practice' && !user ? 'disabled' : ''}><span>${m === 'coins' ? 'For coins' : 'Practice'}</span></label>`).join('')}</div>
          ${!user ? `<p class="muted sm dk-li"><a href="/pickem/login?next=/arcade/${id}">Log in</a> to play for coins.</p>` : ''}
          <p class="muted sm dk-warn" data-nopractice>Leaving mid-game counts as a loss.</p>
          <a class="dk-h2h" href="/arcade/dunk3d/versus"><span>🆚</span><b>Play a friend</b>${icon('arrow')}</a>
          <details class="dk-more" id="dkMore"><summary>More options</summary>
            <div class="dk-more-in">
              <div class="dk-sec"><h3>Game type</h3>
                <div class="arc-modes dk-runs">${runs.map((m) => `<label class="mode run ${m}"><input type="radio" name="mode" value="${m}" ${m === want ? 'checked' : ''} ${!user ? 'disabled' : ''}><span>${RUNS[m].emoji} ${RUNS[m].name}</span></label>`).join('')}</div>
                ${runInfoHtml}
                ${!user ? `<p class="muted sm">Log in to start a run.</p>` : ''}
              </div>
              <div class="dk-sec"><h3>Level</h3><div class="lvls six">${levels}</div></div>
              <fieldset class="bz-defmode dk-qlen" data-practice><legend>Quarter length</legend><div class="bz-chips dk-q">${[1, 2, 3, 4].map((m) => `<label><input type="radio" name="qmin" value="${m}" ${m === 2 ? 'checked' : ''}><span><i>⏱️</i><b>${m} min</b></span></label>`).join('')}</div></fieldset>
              <label class="risk" data-coins><input type="checkbox" name="risk" value="1"><span><b>Risk mode</b><small>Put up the whole prize for ${RISK_MULT[0]}× to ${Math.max(...RISK_MULT.slice(0, G.prizes.length))}× back when you win. Lose it all when you don't.</small></span></label>
              <div class="dk-sec dk-lu"><h3>Your lineup</h3>
                <p class="muted sm" id="dkWho">${hasLu ? 'Your saved lineup plays.' : hasAuto ? 'Your six best cards play. Save a lineup to choose your own.' : `${user ? 'Open packs to get six cards.' : 'Log in to use your cards.'} Until then you play as a real MFL team${firstTeam ? ` (like the ${esc(firstTeam.name)})` : ''}.`}</p>
                ${user && pool.length ? `<p class="muted sm">5 starters and a sixth man, plus an optional 7th and 8th man (they sub in at timeouts).</p><div class="dk-slots" id="dkSlots"></div>
                <div class="dk-bar"><button type="button" class="btn ghost sm" id="dkAuto">Auto-pick best</button><button type="button" class="btn ghost sm" id="dkClear">Clear</button><button type="button" class="btn sm" id="dkSave">Save lineup</button><span class="dk-msg" id="dkMsg" role="status"></span></div>
                <div class="dk-pick" id="dkPick" hidden><div class="dk-pick-h"><b id="dkPickT">Pick a player</b><input type="search" id="dkFind" placeholder="Search your cards" aria-label="Search your cards"><button type="button" class="btn ghost sm" id="dkPickNone" hidden>Leave empty</button><button type="button" class="btn ghost sm" id="dkPickX">Done</button></div><div class="dk-list" id="dkList"></div></div>`
                : user ? `<p class="muted sm"><a href="/pickem/cards">Open a pack →</a></p>` : ''}
              </div>
            </div>
          </details>
          <p id="arcMsg" class="err"></p>
        </form></section>
        <section id="arcStage" class="arc-stage" hidden></section>
      </div>
      <style>.dk-prac .lvl small:not(.dk-lvl-s),.dk-prac .lvl em{display:none}</style>
      <script>window.MFL_ARCADE=${JSON.stringify({ game: id, pending: pi, resume: null })};
      (function(){const f=document.getElementById('arcSetup');const RUN=${JSON.stringify(runs)};const sync=()=>{const m=f.mode?f.mode.value:'coins',p=m==='practice',run=RUN.includes(m);
        f.querySelectorAll('[data-coins]').forEach(e=>e.hidden=p||run);f.querySelectorAll('[data-practice]').forEach(e=>e.hidden=!p);f.querySelectorAll('[data-nopractice]').forEach(e=>e.hidden=p);f.querySelectorAll('[data-run]').forEach(e=>{e.hidden=e.getAttribute('data-run')!==m;});
        f.classList.toggle('dk-prac',p);f.classList.toggle('dk-coin',!p&&!run);if((p||run)&&f.risk)f.risk.checked=false;
        const RL=${JSON.stringify(RUN_LEVELS.map(String))};f.querySelectorAll('input[name=level]').forEach(i=>{const okv=RL.includes(i.value);i.disabled=run&&!okv;i.closest('.lvl').classList.toggle('locked',run&&!okv);});if(run&&!RL.includes(f.level.value))f.querySelector('input[name=level][value="${RUN_MAIN}"]').checked=true;
        const b=f.querySelector('.arc-go [data-label]');if(b)b.textContent=run?'Start the run':p?'Play':'Play for coins';
        const lv=f.querySelector('input[name=level]:checked'),LN=document.getElementById('dkLvlNow'),HR=document.getElementById('dkHere');if(lv&&LN){LN.textContent=lv.closest('.lvl').querySelector('b').textContent;if(HR)HR.hidden=lv.value!=='0';}};
      var LS=function(k,v){try{if(v===undefined)return localStorage.getItem(k);localStorage.setItem(k,v);}catch(e){}return null;};
      var last=LS('dunk.lastLevel');if(last!=null){var li=f.querySelector('input[name=level][value="'+String(last).replace(/[^0-9]/g,'')+'"]');if(li&&!li.disabled)li.checked=true;}
      f.addEventListener('change',function(e){if(e.target&&e.target.name==='level')LS('dunk.lastLevel',e.target.value);sync();});sync();
      var more=document.getElementById('dkMore');if(more){if(LS('dunk.more')==='1')more.open=true;more.addEventListener('toggle',function(){LS('dunk.more',more.open?'1':'0');});}
      f.addEventListener('keydown',function(e){if(e.key==='Enter'&&e.target&&e.target.type==='search')e.preventDefault();});})();</script>
      <style>
      .dk-quick{padding:18px}.dk-quick .dk-play{width:100%;justify-content:center;font-size:24px;padding:22px 14px;border-radius:18px;letter-spacing:.02em}
      .dk-sub{margin:8px 0 12px;text-align:center;font:700 14px Inter;color:var(--ink2)}.dk-here{font-style:normal;margin-left:6px;padding:2px 8px;border-radius:999px;background:#4ade80;color:#06230f;font:800 11px Inter;letter-spacing:.06em}.dk-here[hidden]{display:none}
      .dk-seg{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:0 0 10px}.dk-seg span{padding:10px 6px}
      .dk-li,.dk-warn{text-align:center;margin:0 0 10px}
      .dk-h2h{display:flex;align-items:center;justify-content:center;gap:8px;margin:2px 0 12px;padding:10px;border-radius:14px;border:1px solid var(--line2);background:var(--card2);color:var(--ink);text-decoration:none;font:700 15px Inter}.dk-h2h .ic{width:14px;height:14px}
      .dk-more>summary{cursor:pointer;list-style:none;text-align:center;padding:10px;border-radius:12px;font:700 14px Inter;color:var(--ink2)}.dk-more>summary::-webkit-details-marker{display:none}.dk-more>summary::after{content:' \u25BE'}.dk-more[open]>summary::after{content:' \u25B4'}
      .dk-more-in{padding-top:8px;display:flex;flex-direction:column;gap:14px}.dk-sec h3{margin:0 0 8px;font:800 13px Inter;letter-spacing:.06em;text-transform:uppercase;color:var(--muted)}
      .dk-runs{grid-template-columns:1fr 1fr!important;margin-bottom:8px!important}
      @media(max-width:520px){.dk-quick{padding:14px}.dk-quick .dk-play{font-size:22px;padding:18px 12px}}
      </style>
      ${user && pool.length ? `<script>(function(){
        var POOL=${JSON.stringify(pool).replace(/</g, '\\u003c')},SAVED=${JSON.stringify(saved).replace(/</g, '\\u003c')},KEYS=${JSON.stringify(keyCols)},POS=['PG','SG','SF','PF','C','6TH','7TH','8TH'],BENCH=function(p){return p==='6TH'||p==='7TH'||p==='8TH';};
        var POSN={PG:'Point guard',SG:'Shooting guard',SF:'Small forward',PF:'Power forward',C:'Center','6TH':'Sixth man','7TH':'7th man (optional)','8TH':'8th man (optional)'};
        var KEY={PG:['hand','pass','three','spd'],SG:['three','mid','hand','spd'],SF:['fin','mid','three','perD'],PF:['reb','intD','fin','str'],C:['blk','reb','intD','str'],'6TH':['spd','fin','three','reb'],'7TH':['spd','fin','three','reb'],'8TH':['spd','fin','three','reb']};
        var FIT={PG:function(a){return .3*a.hand+.3*a.pass+.15*a.three+.15*a.spd+.1*a.perD;},SG:function(a){return .35*a.three+.2*a.mid+.15*a.hand+.15*a.spd+.15*a.perD;},SF:function(a){return .2*a.fin+.2*a.mid+.15*a.three+.15*a.vert+.15*a.perD+.15*a.reb;},PF:function(a){return .25*a.reb+.2*a.intD+.2*a.fin+.2*a.str+.15*a.blk;},C:function(a,h){return .25*a.blk+.25*a.reb+.2*a.intD+.15*a.str+.15*((h||62)-54)*4;}};
        var byId={};POOL.forEach(function(c){byId[c.id]=c;});
        var lu=POS.map(function(_,i){return SAVED[i]&&byId[SAVED[i]]?SAVED[i]:'';});
        var cur=-1,slots=document.getElementById('dkSlots'),pick=document.getElementById('dkPick'),list=document.getElementById('dkList'),find=document.getElementById('dkFind'),msg=document.getElementById('dkMsg');
        var E=function(s){return String(s).replace(/[&<>"']/g,function(m){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m];});};
        var ft=function(h){return Math.floor(h/12)+'\\u2032'+(h%12)+'\\u2033';};
        var ini=function(c){return '<span class="dk-face dk-ini" style="--c:'+E(c.c1)+';--c2:'+E(c.c2)+'">'+E(c.n.split(' ').map(function(w){return w[0];}).join('').slice(0,2))+'</span>';};
        var face=function(c){return c.ph?'<img class="dk-face" src="'+E(c.ph)+'" alt="" loading="lazy" data-ini="'+E(ini(c))+'" onerror="this.outerHTML=this.dataset.ini">':ini(c);};
        var keys=function(c,pos){return KEY[pos].map(function(k){var L=KEYS.find(function(x){return x[0]===k;});return '<i title="'+E(L[2])+'"><small>'+E(L[1])+'</small>'+c.a[k]+'</i>';}).join('');};
        var dirty=false,say=function(t,ok){msg.textContent=t;msg.className='dk-msg'+(ok?' ok':'');};
        function draw(){slots.innerHTML=POS.map(function(p,i){var c=byId[lu[i]];return '<button type="button" class="dk-slot'+(i>=5?' six':'')+(i>5?' opt':'')+(i===cur?' on':'')+(c?' full r-'+E(c.r):'')+'" data-i="'+i+'"><span class="dk-pos" title="'+POSN[p]+'">'+p+'</span>'+(c?face(c)+'<b class="dk-n">'+E(c.n)+'</b><small class="dk-l">'+E(c.lab)+'</small><span class="dk-o"><b>'+c.o+'</b><small>OVR</small></span><span class="dk-k">'+keys(c,p)+'</span>':'<span class="dk-empty">'+(i>5?'+ Optional':'+ Pick')+'</span>')+'</button>';}).join('');}
        function taken(c){return lu.some(function(id,i){return id&&i!==cur&&byId[id].pid===c.pid;});}
        function drawList(){var q=(find.value||'').toLowerCase().trim(),p=POS[cur];document.getElementById('dkPickT').textContent='Pick your '+POSN[p];document.getElementById('dkPickNone').hidden=!(cur>5&&lu[cur]);
          var rows=POOL.filter(function(c){return !q||(c.n+' '+c.lab+' '+c.tm).toLowerCase().indexOf(q)>=0;}).map(function(c){return {c:c,f:BENCH(p)?c.o:FIT[p](c.a,c.h)};}).sort(function(x,y){return y.f-x.f||y.c.o-x.c.o;});
          list.innerHTML=rows.slice(0,150).map(function(r){var c=r.c,t=taken(c),on=lu[cur]===c.id;return '<button type="button" class="dk-row r-'+E(c.r)+(on?' on':'')+(t?' taken':'')+'" data-id="'+E(c.id)+'"'+(t?' disabled':'')+'>'+face(c)+'<span class="dk-rn"><b>'+E(c.n)+'</b><small>'+E(c.tm)+(c.num?' #'+E(c.num):'')+' · '+E(c.lab.indexOf(c.rn)===0?c.lab:c.rn+' '+c.lab)+' · '+ft(c.h)+(t?' · in lineup':'')+'</small></span><span class="dk-o"><b>'+c.o+'</b><small>OVR</small></span><span class="dk-k">'+keys(c,p)+'</span></button>';}).join('')||'<p class="muted">No cards match.</p>';}
        function open(i){cur=i;pick.hidden=false;find.value='';draw();drawList();try{pick.scrollIntoView({block:'nearest',behavior:'smooth'});}catch(e){}}
        function close(){cur=-1;pick.hidden=true;draw();}
        slots.addEventListener('click',function(e){var b=e.target.closest('.dk-slot');if(b)open(+b.dataset.i);});
        list.addEventListener('click',function(e){var b=e.target.closest('.dk-row');if(!b||b.disabled)return;lu[cur]=b.dataset.id;dirty=true;say('Not saved yet');var nx=lu.findIndex(function(x,i){return !x&&i<6;});if(nx>=0)open(nx);else close();});
        find.addEventListener('input',drawList);document.getElementById('dkPickX').addEventListener('click',close);document.getElementById('dkPickNone').addEventListener('click',function(){if(cur>5){lu[cur]='';dirty=true;say('Not saved yet');}close();});
        document.getElementById('dkClear').addEventListener('click',function(){lu=POS.map(function(){return '';});dirty=true;close();say('Not saved yet');});
        // Auto-pick: each player's best card, the top 6 by overall, then the 5 starters and the sixth man placed for the best total fit.
        document.getElementById('dkAuto').addEventListener('click',function(){var best={};POOL.forEach(function(c){if(!best[c.pid]||c.o>best[c.pid].o)best[c.pid]=c;});
          var top=Object.keys(best).map(function(k){return best[k];}).sort(function(x,y){return y.o-x.o;}).slice(0,6);if(top.length<6){say('You need cards of 6 different players.');return;}
          var five=['PG','SG','SF','PF','C'],bs=-1e9,bp=null;
          for(var s=0;s<6;s++){var st=top.filter(function(_,i){return i!==s;});(function perm(a,l){if(l===5){var t=a.reduce(function(m,ci,i){return m+FIT[five[i]](st[ci].a,st[ci].h);},0);if(t>bs){bs=t;bp={s:s,a:a.slice(),st:st};}return;}for(var i=l;i<5;i++){var x=a[l];a[l]=a[i];a[i]=x;perm(a,l+1);x=a[l];a[l]=a[i];a[i]=x;}})([0,1,2,3,4],0);}
          var all=Object.keys(best).map(function(k){return best[k];}).sort(function(x,y){return y.o-x.o;});lu=bp.a.map(function(ci){return bp.st[ci].id;}).concat([top[bp.s].id,all[6]?all[6].id:'',all[7]?all[7].id:'']);dirty=true;close();say('Auto-picked. Save to keep it.',true);});
        document.getElementById('dkSave').addEventListener('click',function(){if(lu.slice(0,6).some(function(x){return !x;})){say('Pick the first 6 first.');return;}var btn=this;btn.disabled=true;say('Saving…',true);
          fetch('/arcade/dunk3d/lineup',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({cards:lu.slice(0,6).concat(lu.slice(6).filter(Boolean))})}).then(function(r){return r.json();}).then(function(r){btn.disabled=false;if(r.ok){dirty=false;say('Saved ✓',true);var w=document.getElementById('dkWho');if(w)w.textContent='Your saved Dunk lineup takes the court.';}else say(r.error||'Could not save.');},function(){btn.disabled=false;say('Could not reach the server.');});});
        window.addEventListener('beforeunload',function(e){if(dirty){e.preventDefault();e.returnValue='';}});
        document.getElementById('arcSetup').addEventListener('submit',function(){dirty=false;},true);
        draw();})();</script>` : ''}
      ${gameScripts(['arcade', id])}`));
    } catch (e) { next(e); }
  });

  // Blackjack has its own page and JSON actions (blackjack.js), registered before /arcade/:game
  require('./blackjack')(app, h);
  app.get('/arcade/:game', async (req, res, next) => {
    try {
      const id = req.params.game, G = !HIDDEN.has(id) && GAMES[id];
      if (HIDDEN.has(id) && GAMES[id]) return res.redirect(302, '/arcade'); // switched off (EXTRAS_OFF): back to Extras
      if (!G) return next();
      const db = load();
      const name = currentUser(req);
      if (name === 'mpedon') { try { await fixAll(); } catch (e) {} }
      const { user, acct } = await loadAccount(db, name);
      const fullLineup = !!user && myLineup(db, user).filter(Boolean).length === POSITIONS.length;
      const lineupOk = id !== 'bowl' || fullLineup;
      const levels = levelsOf(G).map((i) => [LEVELS[i], i]).map(([n, i]) => `<label class="lvl"><input type="radio" name="level" value="${i}" ${i === 0 ? 'checked' : ''}><span><b>${n}</b><small>Win ${fmt(G.prizes[i])}</small><em>Risk: put up ${fmt(G.prizes[i])} → win ${fmt(Math.round(G.prizes[i] * RISK_MULT[i]))}</em></span></label>`).join('');
      const teamOpts = (sel) => [user ? ['mine', 'My Lineup'] : null, ...liveTeams(db).map((t) => [t.id, t.name]), ...CPU_TEAMS.slice(0, 4).map((c, i) => ['cpu' + i, c.name + ' (CPU)'])].filter(Boolean).map(([v, n]) => `<option value="${v}" ${v === sel ? 'selected' : ''}>${esc(n)}</option>`).join('');
      const teamsIds = liveTeams(db).map((t) => t.id);
      const script = gameScripts(['arcade', ...(G.verify ? ['engines'] : []), id]);
      const runs = id === 'blitz3d' ? Object.keys(RUNS) : [], pending = id === 'blitz3d' ? pendingRun(user, id) : null;
      const cont = id === 'blitz3d' ? await resumable(name, user) : null; // a run game left in progress
      const contSum = (c) => { const q = c.sum; if (!q || q.hs == null) return ''; const t = Math.max(0, Math.ceil(q.clock || 0)), clk = `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`; return ` ${q.hs}–${q.as}, ${q.qtr >= 5 ? 'overtime' : 'Q' + q.qtr} ${clk}.`; };
      const want = user && runs.includes(String(req.query.mode)) ? String(req.query.mode) : (user ? 'coins' : 'practice');
      const modeLabel = (m) => m === 'coins' ? `${icon('coin')} Play for coins` : m === 'practice' ? `${icon('star')} Practice${id === 'bowl' ? ' / Exhibition' : ''}` : `${RUNS[m].emoji} ${RUNS[m].name}`;
      const runInfoHtml = runs.map((m) => { const R = RUNS[m], c = Math.round(R.cash(5)), r = R.stake(5); return `<div class="run-info" data-run="${m}" hidden>${m === 'don'
        ? `<b>Hall of Fame is the main level, nothing up front.</b> Win and choose: cash out, or play one more. The next game's level sets the multiplier: Legend ×1.5, Hall of Fame ×2, GOAT ×2.5. From Hall of Fame that is ${fmt(c)}, then ${fmt(c * 2)}, ${fmt(c * 4)} and up (a Legend start begins at ${fmt(R.cash(3))}, GOAT at ${fmt(R.cash(4))}). One loss and the run pays nothing.`
        : `<b>Hall of Fame is the main level, your coins on the line.</b> From Hall of Fame, ${fmt(r)} at risk to cash out ${fmt(c)} (Legend: ${fmt(R.stake(3))} to cash out ${fmt(R.cash(3))}; GOAT: ${fmt(R.stake(4))} to cash out ${fmt(R.cash(4))}). After every win: cash out, or play one more and both grow by the next game's level, ×1.5 at Legend, ×2 at Hall of Fame, ×2.5 at GOAT. The risk is never capped by your balance. Lose and you go into debt.`}</div>`; }).join('');
      res.send(layout(req, G.name, `<div class="wrap arc-page">
        <div class="arc-head"><a href="/arcade" class="muted sm">${icon('arrow')} ${EXTRAS_OFF ? 'Extras' : 'Arcade'}</a><h1><span>${G.emoji}</span> ${esc(G.name)}</h1><p class="muted">${esc(G.tag)}</p>${user ? `<span class="arc-bal">${coins(acct.balance)}</span>` : ''}</div>
        ${id === 'blitz3d' ? `<a class="card bf-promo" href="/career/blitz"><span class="bf-promo-e">🏆</span><div><b>Career mode</b><small>Coach your Metcalf team against the McLean County schools: home games at Metcalf, away games at their fields, then State at Hancock Stadium and Nationals. Recruiting, upgrades, records. 3 save slots. Every 3D win pays coins.</small></div><span class="btn">Play Career ${icon('arrow')}</span></a>
          <a class="card bf-promo" href="/arcade/blitz3d/versus"><span class="bf-promo-e">🆚</span><div><b>Head to Head</b><small>Play another MFL player live, your Lineup against theirs. Put coins on it (the winner takes both wagers) or play a friendly.</small></div><span class="btn">Find a game ${icon('arrow')}</span></a>` : ''}
        ${id === 'bowl' ? '<section class="card bowl-career-promo" style="padding:20px;margin-bottom:20px"><h2>MFL Football Career</h2><p class="muted">Lead a Metcalf team through a McLean County season. Develop players, build your program, and chase the County Cup.</p><a class="btn" href="/career/bowl">Play Career →</a></section><style>body.arc-playing .bowl-career-promo{display:none}</style>' : ''}
        <section class="arc-setup card"><form id="arcSetup">
          ${cont ? `<div class="run-wait run-cont" id="runCont"><b>${cont.emoji} Your ${esc(cont.name)} game ${cont.step} is still going.</b><span>You left it at ${esc(cont.levelName)}:${contSum(cont)} Pick it up right where you left off. A play you left in the middle of counts the way it went (or, if the page was cut off, the worst way).</span><button type="button" class="btn" id="runContinue">Continue game ${cont.step}</button></div>` : ''}
          ${pending ? `<div class="run-wait" id="runWait"><b>${RUNS[pending.run.mode].emoji} Your ${RUNS[pending.run.mode].name} run is waiting.</b><span>You won game ${pending.run.step}. Cash out ${fmt(runInfo(pending).cash)}, or play one more for ${((xs) => xs.slice(0, -1).join(', ') + ' or ' + xs[xs.length - 1])(RUN_LEVELS.map((l) => `${fmt(runInfo(pending).next[l].cash)} at ${LEVELS[l]}`))}.</span><small class="run-wait-nx">Next game: ${esc(blitzLabel(runInfo(pending).opts))}. You can change where you play, the field, the time of day and the weather before it starts.</small><button type="button" class="btn" id="runResume">Decide now</button></div>` : ''}
          <div class="arc-modes ${runs.length ? 'four' : ''}">${['coins', 'practice', ...runs].map((m) => `<label class="mode ${runs.includes(m) ? 'run ' + m : ''}"><input type="radio" name="mode" value="${m}" ${m === want ? 'checked' : ''} ${m !== 'practice' && !user ? 'disabled' : ''}><span>${modeLabel(m)}</span></label>`).join('')}</div>
          ${runInfoHtml}
          ${!user ? `<p class="muted sm"><a href="/pickem/login?next=/arcade/${id}">Log in</a> to play for coins${runs.length ? ' or start a run' : ''}. Practice is free.</p>` : ''}
          <div class="lvls ${G.prizes.length > 4 ? 'six' : ''}">${levels}</div>
          ${id === 'bowl' ? `<div class="bowl-teams" data-practice><label>Your team<select name="team">${teamOpts(user ? 'mine' : teamsIds[0])}</select></label><label>Opponent<select name="opp">${teamOpts(user ? teamsIds[0] : teamsIds[1])}</select></label></div>
            ${user && !lineupOk ? `<p class="muted sm">To play for coins you need a full Lineup (all 11 positions). <a href="/pickem/cards">Set it up →</a></p>` : ''}` : ''}
          ${id === 'blitz3d' ? `<fieldset class="bz-defmode"><legend>Defense <small>how many of their snaps you play yourself</small></legend><div class="bz-dm-opts">${[['none', 'None', 'Their drives are simulated'], ['quick', 'Quick', 'Clutch time and goal-line stands'], ['medium', 'Medium', '1-2 snaps a drive, plus clutch and goal line'], ['high', 'High', '2-4 snaps a drive, plus clutch and goal line'], ['full', 'Full', 'Every snap']].map(([v, n, d]) => `<label><input type="radio" name="defmode" value="${v}" ${v === 'medium' ? 'checked' : ''}><span><b>${n}</b><small>${d}</small></span></label>`).join('')}</div></fieldset>
          <script>(function(){var K='mfl-blitz-def',f=document.getElementById('arcSetup');try{var m=localStorage.getItem(K),r=m&&f.querySelector('input[name=defmode][value="'+m+'"]');if(r)r.checked=true;}catch(e){}f.addEventListener('change',function(e){if(e.target&&e.target.name==='defmode'){try{localStorage.setItem(K,e.target.value);}catch(x){}}});})();</script>
          <fieldset class="bz-defmode bz-venue"><legend>Where <small>pick the field</small></legend><div class="bz-dm-opts bz-vn-opts">${[['stadium', '🏟️ The Stadium', 'The big stadium: 100 yards, kickoffs, punts and field goals'], ['metcalf', '🏫 Wildcat Blacktop', 'The real Wildcat Blacktop: throw-offs, no punts, a TD is 7'], ['hancock', '🔴 Hancock Stadium', 'Illinois State\'s stadium in Normal: always tackle, stadium rules']].map(([v, n, d]) => `<label><input type="radio" name="venue" value="${v}" ${v === 'stadium' ? 'checked' : ''}><span><b>${n}</b><small>${d}</small></span></label>`).join('')}</div></fieldset>
          <fieldset class="bz-defmode bz-met" data-met hidden><legend>Wildcat Blacktop settings</legend><div class="bz-chips bz-mfield" style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:8px">${[['blacktop', '🏫', 'Blacktop'], ['sideways', '↔️', 'Sideways Blacktop'], ['regular', '🌱', 'Field Regular'], ['full', '🏈', 'Full Field']].map(([v, e, n]) => `<label><input type="radio" name="mfield" value="${v}" ${v === 'blacktop' ? 'checked' : ''}><span><i>${e}</i><b>${n}</b></span></label>`).join('')}</div><div class="bz-togs">${[['crowd', '👥', 'Crowd', 'A crowd all around the field'], ['big', '📏', 'Big field', 'Scaled up to a real field'], ['touch', '✋', 'Two-hand touch', 'Instead of tackle']].map(([v, e, n, d]) => `<label class="bz-tog"><input type="checkbox" name="${v}" value="1"><span><i>${e}</i><b>${n}</b><small>${d}</small></span></label>`).join('')}</div>
            <p class="bz-lock" data-metlock hidden>🔒 Double or Nothing and Double or Double always have the crowd on. The field size and two-hand touch are up to you.</p></fieldset>
          <fieldset class="bz-defmode bz-sky"><legend>Time of day</legend><div class="bz-chips bz-tod">${[['', '✨', 'Usual'], ['morning', '🌄', 'Morning'], ['noon', '☀️', 'Noon'], ['sunset', '🌇', 'Sunset'], ['night', '🌙', 'Night']].map(([v, e, n]) => `<label><input type="radio" name="tod" value="${v}" ${v === '' ? 'checked' : ''}><span><i>${e}</i><b>${n}</b>${v === '' ? '<small data-usual="tod">Night</small>' : ''}</span></label>`).join('')}</div></fieldset>
          <fieldset class="bz-defmode bz-sky"><legend>Weather</legend><div class="bz-chips bz-wx">${[['', '✨', 'Usual'], ['clear', '☀️', 'Sunny'], ['cloudy', '⛅', 'Partly cloudy'], ['overcast', '☁️', 'Overcast'], ['rain', '🌧️', 'Rain'], ['storm', '⛈️', 'Thunder&shy;storm'], ['snow', '❄️', 'Snow'], ['fog', '🌫️', 'Fog']].map(([v, e, n]) => `<label><input type="radio" name="weather" value="${v}" ${v === '' ? 'checked' : ''}><span><i>${e}</i><b ${v === 'clear' ? 'data-sunny' : ''}>${n}</b>${v === '' ? '<small data-usual="wx">Clear</small>' : ''}</span></label>`).join('')}</div></fieldset>
          <script>(function(){var f=document.getElementById('arcSetup'),RUN=${JSON.stringify(runs)},K='mfl-blitz-',TODS=${JSON.stringify(BLITZ_TODS)},WX=${JSON.stringify(BLITZ_WX)},USUAL={stadium:'Night',metcalf:'Noon',hancock:'Night'},MK=['crowd','big','touch'],LOCK={crowd:true};
            var get=function(k){try{return localStorage.getItem(K+k);}catch(e){return null;}},put=function(k,v){try{localStorage.setItem(K+k,v);}catch(e){}},pick=function(n,v){var r=v!=null&&f.querySelector('input[name='+n+'][value="'+v+'"]');if(r)r.checked=true;};
            var q;try{q=new URLSearchParams(location.search);}catch(e){q={get:function(){return null;}};}
            pick('venue',q.get('venue')||get('venue'));pick('mfield',q.get('mfield')||get('mfield'));
            var t=q.get('tod')!=null?q.get('tod'):get('tod');if(t===''||TODS.indexOf(t)>=0)pick('tod',t);
            var w=q.get('weather')!=null?q.get('weather'):get('weather');if(w===''||WX.indexOf(w)>=0)pick('weather',w);
            var mine={};try{mine=JSON.parse(get('met')||'{}')||{};}catch(e){}MK.forEach(function(k){var v=q.get(k);if(v!=null)mine[k]=v==='1'||v==='true'||v==='on';});
            var sync=function(){var m=f.mode?f.mode.value:'coins',run=RUN.indexOf(m)>=0,met=f.venue&&f.venue.value==='metcalf',u=USUAL[(f.venue&&USUAL[f.venue.value])?f.venue.value:'stadium'];
              f.querySelectorAll('[data-met]').forEach(function(e){e.hidden=!met;});f.querySelectorAll('[data-metlock]').forEach(function(e){e.hidden=!run;});
              var bt=!f.mfield||f.mfield.value==='blacktop';MK.forEach(function(k){var i=f.querySelector('input[name='+k+']');if(!i)return;var lk=run&&(k in LOCK);i.disabled=lk||(k==='big'&&!bt);i.checked=lk?LOCK[k]:k==='big'&&!bt?false:!!mine[k];i.closest('label').classList.toggle('locked',lk||(k==='big'&&!bt));});
              var tv=f.tod?f.tod.value:'',clr=(tv||u.toLowerCase())==='night'?'Clear':'Sunny';f.querySelectorAll('[data-usual=tod]').forEach(function(e){e.textContent=u;});f.querySelectorAll('[data-usual=wx],[data-sunny]').forEach(function(e){e.textContent=clr;});};
            f.addEventListener('change',function(e){var n=e.target&&e.target.name;if(n==='venue'||n==='tod'||n==='weather'||n==='mfield')put(n,e.target.value);if(MK.indexOf(n)>=0&&!e.target.disabled){mine[n]=e.target.checked;put('met',JSON.stringify(mine));}sync();});sync();})();</script>` : ''}
          ${id === 'blitz3d' ? `<p class="muted sm">${fullLineup ? 'Your Lineup takes the field: all 11 (QB, RB, three WRs, TE and five linemen).' : `Set a full Lineup (all 11 positions) to play with your own cards. <a href="/pickem/cards">Set it up →</a> Until then you play as ${esc(defaultTeam(db) ? (/^the /i.test(defaultTeam(db).name) ? defaultTeam(db).name : 'the ' + defaultTeam(db).name) : 'an MFL team')}.`}</p>` : ''}
          <label class="risk" data-coins><input type="checkbox" name="risk" value="1"><span><b>Risk mode</b><small>Put up the whole prize for ${RISK_MULT[0]}× to ${Math.max(...RISK_MULT.slice(0, G.prizes.length))}× back when you win. Lose it all when you don't.</small></span></label>
          ${user ? `<p class="muted sm" data-coins>Every win pays. Leaving mid-game counts as a loss.</p>` : ''}
          <button type="submit" class="btn arc-go">${icon('fire')} <span data-label>Play</span></button><p id="arcMsg" class="err"></p>
        </form></section>
        <section id="arcStage" class="arc-stage" hidden></section>
      </div>
      <script>window.MFL_ARCADE=${JSON.stringify({ game: id, pending: pending ? runInfo(pending) : null, resume: cont })};
      (function(){const f=document.getElementById('arcSetup');const RUN=${JSON.stringify(runs)};const sync=()=>{const m=f.mode?f.mode.value:'coins',p=m==='practice',run=RUN.includes(m);
        f.querySelectorAll('[data-coins]').forEach(e=>e.hidden=p||run);f.querySelectorAll('[data-norun]').forEach(e=>e.hidden=run);f.querySelectorAll('[data-practice]').forEach(e=>e.hidden=!p);f.querySelectorAll('[data-run]').forEach(e=>{if(e.tagName!=='BUTTON')e.hidden=e.getAttribute('data-run')!==m;});
        if((p||run)&&f.risk)f.risk.checked=false;
        const RL=${JSON.stringify(RUN_LEVELS.map(String))};f.querySelectorAll('input[name=level]').forEach(i=>{const okv=RL.includes(i.value);i.disabled=run&&!okv;i.closest('.lvl').classList.toggle('locked',run&&!okv);});if(run&&!RL.includes(f.level.value))f.querySelector('input[name=level][value="${RUN_MAIN}"]').checked=true;
        const b=f.querySelector('.arc-go [data-label]');if(b)b.textContent=run?'Start the run':'Play';};
      f.addEventListener('change',sync);sync();})();</script>${script}`));
    } catch (e) { next(e); }
  });

  // ---------- admin: recent paid wins, with a Void button for anything fishy ----------
  app.get('/admin/arcade', h.requireAdmin, async (req, res) => {
    const users = await h.listDocs('users/');
    const who = String(req.query.u || '').trim().toLowerCase();
    const rows = users.filter((u) => !who || String(u.name).toLowerCase() === who).flatMap((u) => (u.arcade || []).filter((m) => m.status === 'won' || m.status === 'void' || (m.status === 'lost' && (matchNet(m) < 0 || m.run)) || (m.status === 'open' && !m.versus && Date.now() - Date.parse(m.at) > 5 * 60e3)).map((m) => ({ u: u.name, m }))).sort((a, b) => b.m.at.localeCompare(a.m.at)).slice(0, 200);
    const scoreOf = (m) => (m.score ?? '') + (m.stats && m.stats.opp != null ? '–' + m.stats.opp : '');
    const form = (action, u, m, label) => `<form method="post" action="${action}"><input type="hidden" name="u" value="${esc(u)}"><input type="hidden" name="id" value="${esc(m.id)}"><button class="btn ghost sm">${label}</button></form>`;
    res.send(layout(req, 'Arcade admin', h.pageHead('Admin', 'Arcade wins and losses') + `<div class="wrap">${h.adminNav('/admin/arcade')}
      <div class="card"><p class="muted sm">Recent paid wins and coin losses, newest first. <b>Void</b> takes a win's coins back (and gives back a Risk stake). <b>Refund</b> gives a lost game's coins back; in a Double or Nothing / Double or Double run it also puts the run back to the choice after the game before it. <b>Mark won</b> is for a game that was won but counted as a loss (its result never reached the server, e.g. during an update): it pays the win, and in a run it brings back the choice to cash out or play on. <i>Open</i> games never sent a result and count as losses. Games before Nov 4 did not record the other team's score or a quit, so a tie or a quit shows as a plain loss: look for the time.</p>
      ${req.query.msg ? `<p class="notice" style="margin:8px 0;padding:10px 12px;border-radius:10px;background:rgba(255,194,26,.12);border:1px solid rgba(255,194,26,.4)">${esc(String(req.query.msg).slice(0, 300))}</p>` : ''}
      <form method="get" action="/admin/arcade" class="row" style="gap:8px;margin:8px 0"><input name="u" value="${esc(req.query.u || '')}" placeholder="Filter by player"><button class="btn ghost sm">Filter</button></form>
      <table class="tbl"><thead><tr><th class="l">When</th><th class="l">Player</th><th class="l">Game</th><th>Level</th><th>Time</th><th>Score</th><th>Coins</th><th></th></tr></thead><tbody>
      ${rows.map(({ u, m }) => `<tr><td class="l">${esc(m.local || '')}</td><td class="l">@${esc(u)}</td><td class="l">${esc(GAMES[m.game]?.name || (m.game === 'blackjack' ? BJ.name : m.game))}${m.run ? ` · ${RUNS[m.run.mode].name} game ${m.run.step}` : ''}${m.game === 'blackjack' ? ` · ${esc(bjMod.label(m))}` : ''}</td><td>${m.game === 'blackjack' ? 'Bet ' + fmt(m.stake) : LEVELS[m.level]}${m.risk ? ' · Risk' : ''}</td><td>${m.secs != null ? m.secs + 's' : ''}</td><td>${scoreOf(m)}${m.tie ? ' (tie)' : ''}${m.quit ? ' (quit)' : ''}</td><td>${m.status === 'void' ? (m.refund ? 'refunded' : 'void') : m.run && m.run.pending ? 'choice waiting' : m.run && m.run.rolled ? 'played on' : (matchNet(m) >= 0 ? '+' : '') + fmt(matchNet(m))}</td>
        <td>${m.game === 'blackjack' && m.status === 'open' ? '<span class="muted sm">in play</span>' : m.status === 'won' && !(m.run && (m.run.pending || m.run.rolled)) ? form('/admin/arcade/void', u, m, 'Void') : m.status === 'lost' || m.status === 'open' || (m.status === 'void' && m.refund) ? (m.status === 'lost' ? form('/admin/arcade/refund', u, m, 'Refund') : m.status === 'open' ? '<span class="muted sm">open</span>' : '<span class="muted sm">refunded</span>') + (!m.versus && m.game !== 'blackjack' ? form('/admin/arcade/won', u, m, 'Mark won') : '') : ''}</td></tr>`).join('') || '<tr><td colspan="8" class="muted">Nothing yet.</td></tr>'}</tbody></table></div></div>`));
  });
  // ---------- admin: how each real player looks (Modern Bowl and 3D Blitz) and their 3D build ----------
  const LOOK_OPTS = { skin: [0, 1, 2, 3, 4], height: ['short', 'normal', 'tall'], cleats: ['black', 'white', 'team', 'gold', 'red'] };
  const BUILD_SHAPE = { slim: [0.8, 1], lanky: [0.78, 1.1], normal: [1, 1], stocky: [1.18, 0.94], tank: [1.32, 1.05], fat: [1.38, 1], stubby: [1.22, 0.86], tall: [1, 1.12], short: [1, 0.88] };
  app.get('/admin/looks', h.requireAdmin, (req, res) => {
    const db = load();
    const sel = (name, vals, cur, labels) => `<select name="${name}">${vals.map((v, i) => `<option value="${v}" ${String(v) === String(cur) ? 'selected' : ''}>${esc(labels ? labels[i] : v)}</option>`).join('')}</select>`;
    const buildDesc = (b) => { const x = BUILDS.find((y) => y[0] === b); return x ? `${x[1]}: ${x[2]}` : 'Default: set by height'; };
    const rows = liveTeams(db).map((t) => `<section class="card"><div class="card-h"><h2>${esc(t.name)}</h2></div><div class="looks">
      ${t.roster.map((p) => { const L = p.look || {}; return `<form method="post" action="/admin/looks/${esc(t.id)}/${esc(p.id)}" class="look" id="${esc(p.id)}" data-color="${esc(t.color)}" data-color2="${esc(t.color2)}">
        <div class="look-art"><canvas width="10" height="25"></canvas><svg class="bsil" viewBox="0 0 40 60" aria-hidden="true"><g><circle cx="20" cy="10" r="6"/><rect x="12" y="17" width="16" height="20" rx="5"/><rect x="13" y="36" width="6" height="21" rx="3"/><rect x="21" y="36" width="6" height="21" rx="3"/><rect x="6" y="18" width="5" height="16" rx="2.5"/><rect x="29" y="18" width="5" height="16" rx="2.5"/></g></svg></div><b>${esc(p.name)}</b>
        <label>Skin ${sel('skin', LOOK_OPTS.skin, L.skin ?? 0, ['Light', 'Fair', 'Tan', 'Brown', 'Dark'])}</label>
        <label>Height ${sel('height', LOOK_OPTS.height, L.height || 'normal', ['Short', 'Normal', 'Tall'])}</label>
        <label>Cleats ${sel('cleats', LOOK_OPTS.cleats, L.cleats || 'black', ['Black', 'White', 'Team color', 'Gold', 'Red'])}</label>
        <label>Build ${sel('build', ['', ...BUILD_IDS], L.build || '', ['Default', ...BUILDS.map((x) => x[1])])}</label>
        <small class="bdesc">${esc(buildDesc(L.build))}</small>
        <label class="chk"><input type="checkbox" name="visor" value="1" ${L.visor ? 'checked' : ''}> Tinted visor</label>
        <label class="chk"><input type="checkbox" name="sleeves" value="1" ${L.sleeves ? 'checked' : ''}> Long sleeves</label>
        <button class="btn sm">Save</button></form>`; }).join('')}</div></section>`).join('');
    res.send(layout(req, 'Looks & builds', h.pageHead('Admin', 'Looks & builds') + `<div class="wrap">${h.adminNav('/admin/looks')}${req.query.saved ? '<div class="toast">Saved ✓</div>' : ''}
      <p class="muted">Set each player's appearance. Skin, height, cleats, visor and sleeves show in Modern Bowl and 3D Blitz; <b>Build</b> shapes the body in 3D Blitz (some cards change it in game). Changes apply to new games. <a href="/admin/ratings">Ratings →</a> <a href="/admin/teams">Team colors →</a></p>${rows}</div>
      <style>.looks{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:12px}.look{display:grid;grid-template-columns:70px 1fr;gap:6px 10px;align-items:center;padding:12px;border-radius:14px;background:var(--card2)}
      .look-art{grid-row:span 9;display:flex;flex-direction:column;align-items:center;gap:8px;align-self:start}.look canvas{width:60px;height:auto;image-rendering:pixelated;background:#4a8f3c;border-radius:10px}.look .bsil{width:46px;height:69px;background:var(--card);border-radius:10px}.look .bsil g{transition:transform .15s}
      .look b{font-size:14px}.look label{display:flex;justify-content:space-between;align-items:center;gap:6px;font-size:12px;color:var(--ink2)}.look select{background:var(--card);color:var(--ink);border:1px solid var(--line2);border-radius:8px;padding:3px;max-width:120px}.look .bdesc{font-size:11px;color:var(--muted);line-height:1.3;margin-top:-3px}.look .btn{justify-self:start}</style>
      <script>${require('fs').readFileSync(path.join(__dirname, 'public/football/appearance.js'), 'utf8').replace(/<\/script/gi, '<\\/script')}</script>
      <script>(function(){const BD=${JSON.stringify(Object.fromEntries(BUILDS.map((x) => [x[0], x[1] + ': ' + x[2]])))},BS=${JSON.stringify(BUILD_SHAPE)};
      document.querySelectorAll('.look').forEach((f)=>{const c=f.querySelector('canvas'),x=c.getContext('2d'),g=f.querySelector('.bsil g');x.imageSmoothingEnabled=false;g.style.fill=f.dataset.color;
        const draw=()=>{const look={skin:+f.skin.value,height:f.height.value,cleats:f.cleats.value,visor:f.visor.checked,sleeves:f.sleeves.checked};
          const img=MFLFootballLooks.preview({color:f.dataset.color,color2:f.dataset.color2},look);c.width=img.width;c.height=img.height+1;x.imageSmoothingEnabled=false;x.drawImage(img,0,1);
          const b=f.build.value,s=BS[b]||[1,look.height==='short'?0.9:look.height==='tall'?1.1:1];g.setAttribute('transform','translate(20 58) scale('+s[0]+' '+s[1]+') translate(-20 -58)');
          f.querySelector('.bdesc').textContent=BD[b]||'Default: set by height';};
        f.addEventListener('change',draw);draw();});})();</script>`));
  });
  app.post('/admin/looks/:team/:pid', h.requireAdmin, async (req, res) => {
    const db = load(), t = db.teams[req.params.team], p = t && t.roster.find((x) => x.id === req.params.pid);
    if (p) {
      const b = req.body, pick = (v, opts, d) => (opts.map(String).includes(String(v)) ? v : d);
      p.look = { skin: Number(pick(b.skin, LOOK_OPTS.skin, 0)), height: pick(b.height, LOOK_OPTS.height, 'normal'), cleats: pick(b.cleats, LOOK_OPTS.cleats, 'black'), visor: !!b.visor, sleeves: !!b.sleeves, build: pick(b.build, BUILD_IDS, null) };
      await h.save();
    }
    res.redirect('/admin/looks?saved=1#' + encodeURIComponent(req.params.pid));
  });

  // ---------- admin: base ratings (attributes) for every player ----------
  const wantsJson = (req) => req.is('application/json') || /application\/json/.test(req.get('accept') || '');
  const attrText = (k, v) => (k === 'hgt' ? `${Math.floor(v / 12)}'${v % 12}"` : k === 'wgt' ? `${v} lb` : String(v));
  const TAG_NAME = { C: 'Captain', TR: 'Team rep', FA: 'Free agent' };
  app.get('/admin/ratings', h.requireAdmin, (req, res) => {
    const db = load(), teams = liveTeams(db);
    const row = (t, p) => {
      const d = derivedAttrs(db, t, p), a = playerAttrs(db, t, p), custom = !!(p.attr && typeof p.attr === 'object');
      const tag = TAG_NAME[p.tag] || (String(p.tag || '').startsWith('Rd') ? 'Round ' + String(p.tag).replace(/\D/g, '') : '');
      const pic = p.photo ? `<img src="/media/${esc(p.photo)}" alt="" loading="lazy">` : `<span style="background:${esc(t.color)}">${esc(p.name.split(/\s+/).map((w) => w[0]).join('').slice(0, 2))}</span>`;
      return `<form method="post" action="/admin/ratings/${esc(t.id)}/${esc(p.id)}" class="rp${custom ? ' custom' : ''}" id="r-${esc(p.id)}" data-name="${esc(p.name.toLowerCase())}" data-derived="${esc(JSON.stringify(d))}">
        <div class="rp-h"><div class="rp-pic">${pic}</div><div class="rp-n"><b>${esc(p.name)}</b><small>${[p.number ? '#' + esc(p.number) : '', esc(tag)].filter(Boolean).join(' · ')}<span class="rp-st">${custom ? 'Custom' : 'Derived'}</span></small></div>
          <div class="rp-ovr" title="Overall: the derived overall moved by the average skill change"><output>${a.ovr}</output><small>OVR</small></div></div>
        <div class="rp-g">${ATTR_KEYS.map((k) => { const [lo, hi] = ATTR_RANGE[k] || [0, 99]; return `<label class="rs${a[k] !== d[k] ? ' chg' : ''}"><span>${ATTR_LABEL[k]}<output>${attrText(k, a[k])}</output></span><input type="range" name="${k}" min="${lo}" max="${hi}" step="1" value="${a[k]}"></label>`; }).join('')}</div>
        <div class="rp-f"><button class="btn sm rp-save" name="save" value="1">Save</button><button class="btn ghost sm" name="reset" value="1">Reset to derived</button><span class="rp-ok" role="status"></span></div>
      </form>`;
    };
    res.send(layout(req, 'Player ratings', h.pageHead('Admin', 'Player ratings', 'Base attributes every game uses (Modern Bowl and 3D Blitz). Cards add their boosts on top.') + `<div class="wrap rt-page">${h.adminNav('/admin/ratings')}${req.query.saved ? '<div class="toast">Saved ✓</div>' : ''}
      <div class="rt-top"><input type="search" id="rtFind" placeholder="Find a player" autocomplete="off" aria-label="Find a player"><div class="rt-jump">${teams.map((t) => `<a class="chip" href="#rt-${esc(t.id)}"><i style="background:${esc(t.color)}"></i>${esc(t.name)}</a>`).join('')}</div></div>
      <p class="muted sm rt-note">Players start <b>Derived</b>: worked out from their overall (set on <a href="/admin/tendencies">Tendencies</a>) and game results. Move a slider to make them <b>Custom</b>, then Save (or <kbd>Ctrl</kbd>+<kbd>S</kbd> to save every changed player). Skills are 0 to 99; height is in feet and inches, weight in pounds. Builds and looks are on <a href="/admin/looks">Looks &amp; builds</a>.</p>
      ${teams.map((t) => `<section class="card rt-team" id="rt-${esc(t.id)}"><div class="card-h"><h2>${esc(t.name)}</h2><span class="muted sm">${t.roster.length} players</span></div><div class="rt-list">${t.roster.map((p) => row(t, p)).join('')}</div></section>`).join('')}
      <div class="savebar rt-bar" id="rtBar" hidden><span id="rtCount"></span><button type="button" class="btn" id="rtAll">Save all</button></div></div>
      <style>.rt-top{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin-bottom:6px}.rt-top input{flex:1 1 220px;min-width:0;background:var(--card);color:var(--ink);border:1px solid var(--line2);border-radius:999px;padding:10px 16px;font:inherit}
      .rt-jump{display:flex;flex-wrap:wrap;gap:6px}.rt-jump .chip{display:inline-flex;align-items:center;gap:6px;padding:7px 12px;border-radius:999px;background:var(--card2);border:1px solid var(--line2);font-size:13px;font-weight:600}.rt-jump .chip i{width:10px;height:10px;border-radius:50%}
      .rt-team{scroll-margin-top:80px}.rt-list{display:grid;gap:12px}.rp{background:var(--card2);border:1px solid transparent;border-radius:14px;padding:14px;scroll-margin-top:80px}.rp.dirty{border-color:var(--amber)}
      .rp-h{display:flex;align-items:center;gap:12px;margin-bottom:10px}.rp-pic img,.rp-pic span{width:42px;height:42px;border-radius:50%;object-fit:cover;display:grid;place-items:center;font:800 14px var(--disp);color:#fff}
      .rp-n{flex:1;min-width:0}.rp-n b{display:block;font-size:15px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.rp-n small{color:var(--muted);font-size:12px;display:flex;gap:8px;flex-wrap:wrap;align-items:center}
      .rp-st{font:700 10px Inter;letter-spacing:.06em;text-transform:uppercase;padding:2px 7px;border-radius:999px;background:var(--card);color:var(--muted)}.rp.custom .rp-st{background:rgba(245,179,1,.14);color:var(--amber)}
      .rp-ovr{display:grid;justify-items:center;line-height:1;min-width:52px}.rp-ovr output{font:900 26px var(--disp)}.rp-ovr small{font:700 10px Inter;letter-spacing:.08em;color:var(--muted);margin-top:3px}
      .rp-g{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:8px 16px}.rs{display:grid;gap:2px;font-size:12px;color:var(--ink2)}.rs span{display:flex;justify-content:space-between;gap:6px}.rs output{font:800 13px var(--disp);color:var(--ink)}
      .rs.chg output{color:var(--amber)}
      .rs input{width:100%;margin:0;height:26px;accent-color:var(--red);padding:0;border:0;background:none}
      .rp-f{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-top:10px}.rp-save:disabled{opacity:.45;cursor:default}.rp-ok{font-size:13px;font-weight:600;color:var(--green)}.rp-ok.err{color:var(--red2)}
      .rt-bar[hidden],.rp[hidden],.rt-team[hidden]{display:none}.rt-bar span{align-self:center;padding-left:10px;font-weight:600}.rt-note a{color:var(--ink);text-decoration:underline;text-underline-offset:2px}kbd{font:600 11px Inter;background:var(--card2);border:1px solid var(--line2);border-radius:5px;padding:1px 5px}
      @media (max-width:520px){.rp{padding:12px}.rp-g{grid-template-columns:1fr 1fr;gap:6px 12px}.rt-bar{border-radius:16px}}</style>
      <script>(function(){
        const KEYS=${JSON.stringify(ATTR_KEYS)},SK=${JSON.stringify(SKILL_KEYS)};
        const fmt=(k,v)=>k==='hgt'?Math.floor(v/12)+"'"+(v%12)+'"':k==='wgt'?v+' lb':String(v);
        const forms=[...document.querySelectorAll('.rp')],dirty=new Set(),bar=document.getElementById('rtBar'),cnt=document.getElementById('rtCount');
        const vals=(f)=>Object.fromEntries(KEYS.map((k)=>[k,+f.elements[k].value]));
        const bump=()=>{bar.hidden=!dirty.size;cnt.textContent=dirty.size+(dirty.size===1?' player':' players')+' changed';};
        function update(f){const d=JSON.parse(f.dataset.derived),v=vals(f);let s=0;
          for(const k of KEYS){const inp=f.elements[k],lab=inp.closest('.rs');lab.querySelector('output').textContent=fmt(k,v[k]);lab.classList.toggle('chg',v[k]!==d[k]);}
          for(const k of SK)s+=v[k]-d[k];
          f.querySelector('.rp-ovr output').textContent=Math.max(0,Math.min(99,Math.round(d.ovr+s/SK.length)));
          const ch=KEYS.some((k)=>v[k]!==f._saved[k]);f.classList.toggle('dirty',ch);f.querySelector('.rp-save').disabled=!ch;ch?dirty.add(f):dirty.delete(f);bump();}
        async function save(f,reset){const ok=f.querySelector('.rp-ok');ok.className='rp-ok';ok.textContent='Saving…';
          try{const r=await fetch(f.getAttribute('action'),{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify(reset?{reset:1}:vals(f))});
            if(!(r.headers.get('content-type')||'').includes('json'))throw new Error('Log in again to save.');
            const j=await r.json();if(!j.ok)throw new Error(j.error||'Not saved.');
            f.dataset.derived=JSON.stringify(j.derived);for(const k of KEYS)f.elements[k].value=j.attr[k];f._saved=vals(f);
            f.classList.toggle('custom',!!j.custom);f.querySelector('.rp-st').textContent=j.custom?'Custom':'Derived';update(f);
            f.querySelector('.rp-ovr output').textContent=j.attr.ovr;ok.textContent=reset?'Reset ✓':'Saved ✓';clearTimeout(f._t);f._t=setTimeout(()=>{ok.textContent='';},2500);return true;
          }catch(e){ok.className='rp-ok err';ok.textContent=e.message||'Not saved.';return false;}}
        forms.forEach((f)=>{f._saved=vals(f);f.addEventListener('input',()=>update(f));
          f.addEventListener('submit',(e)=>{e.preventDefault();save(f,!!(e.submitter&&e.submitter.name==='reset'));});update(f);});
        const saveAll=async()=>{const b=document.getElementById('rtAll');b.disabled=true;for(const f of [...dirty])await save(f,false);b.disabled=false;};
        document.getElementById('rtAll').addEventListener('click',saveAll);
        document.addEventListener('keydown',(e)=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'){e.preventDefault();if(dirty.size)saveAll();}});
        window.addEventListener('beforeunload',(e)=>{if(dirty.size){e.preventDefault();e.returnValue='';}});
        const q=document.getElementById('rtFind');q.addEventListener('input',()=>{const s=q.value.trim().toLowerCase();
          forms.forEach((f)=>{f.hidden=!!s&&!f.dataset.name.includes(s);});document.querySelectorAll('.rt-team').forEach((t)=>{t.hidden=![...t.querySelectorAll('.rp')].some((f)=>!f.hidden);});});
      })();</script>`, { ticker: false }));
  });
  app.post('/admin/ratings/:team/:pid', h.requireAdmin, async (req, res) => {
    const db = load(), t = db.teams[req.params.team], p = t && t.roster.find((x) => x.id === req.params.pid);
    if (!p) return wantsJson(req) ? json(res.status(404), { ok: false, error: 'That player was not found.' }) : res.redirect('/admin/ratings');
    const b = req.body || {}, base = derivedAttrs(db, t, p);
    if (b.reset) delete p.attr;
    else {
      const cur = playerAttrs(db, t, p), a = {};
      for (const k of ATTR_KEYS) { const v = b[k] != null && b[k] !== '' ? Number(b[k]) : NaN; a[k] = Number.isFinite(v) ? clampAttr(k, Math.round(v)) : cur[k]; }
      if (ATTR_KEYS.every((k) => a[k] === base[k])) delete p.attr; // same as derived: keep following the ratings
      else p.attr = { ...a, ovr: attrOvr(base, a) };
    }
    await h.save();
    if (wantsJson(req)) return json(res, { ok: true, custom: !!p.attr, attr: playerAttrs(db, t, p), derived: base });
    res.redirect('/admin/ratings?saved=1#r-' + encodeURIComponent(p.id));
  });
  app.post('/admin/arcade/void', h.requireAdmin, async (req, res) => {
    const name = String(req.body.u || '');
    const user = await getDoc(userKey(name), { fresh: true });
    const m = user && (user.arcade || []).find((x) => x.id === String(req.body.id || ''));
    if (m && m.status === 'won') { m.status = 'void'; await putDoc(userKey(name), user); }
    res.redirect('/admin/arcade');
  });
  app.post('/admin/arcade/won', h.requireAdmin, async (req, res) => {
    const name = String(req.body.u || '');
    const user = await getDoc(userKey(name), { fresh: true });
    const m = user && (user.arcade || []).find((x) => x.id === String(req.body.id || ''));
    const r = markWon(user, m, 'admin');
    if (r.ok) await putDoc(userKey(name), user);
    res.redirect('/admin/arcade?' + new URLSearchParams({ ...(req.body.u ? { u: name } : {}), msg: (r.ok ? '' : "Couldn't mark it won: ") + r.why }).toString());
  });
  app.post('/admin/arcade/refund', h.requireAdmin, async (req, res) => {
    const name = String(req.body.u || '');
    const user = await getDoc(userKey(name), { fresh: true });
    const m = user && (user.arcade || []).find((x) => x.id === String(req.body.id || ''));
    if (m && refundMatch(user, m, 'admin')) await putDoc(userKey(name), user);
    res.redirect('/admin/arcade' + (req.body.u ? '?u=' + encodeURIComponent(name) : ''));
  });

  // One-time fix (Nov 9, 2026): @mpedon quit a Double or Double game because the new Metcalf CPU defense made it unplayable. That
  // game is refunded as if it never happened (stake back) and the run goes back to the choice after the game before it, so the run
  // carries on from there. Runs once (flag on the account): at start-up (retrying until the account loads) and whenever he opens
  // the Arcade.
  async function fixQuitRun(FLAG = 'dod-quit-2026-11-09c', SINCE = '2026-11-09T02:00:00Z') {
    const name = 'mpedon';
    const user = await getDoc(userKey(name), { fresh: true });
    if (!user || !Array.isArray(user.arcade)) return false;
    if (user.fixes && user.fixes[FLAG]) return true;
    const cands = user.arcade.filter((x) => x.game === 'blitz3d' && x.run && x.run.mode === 'dod' && (x.status === 'lost' || x.status === 'open') && !x.refund && Date.parse(x.at) > Date.parse(SINCE));
    const m = cands.sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0];
    if (m) { if (m.status === 'open') m.status = 'lost'; refundMatch(user, m, 'quit: Metcalf defense too hard (admin fix)'); }
    user.fixes = Object.assign({}, user.fixes, { [FLAG]: m ? { id: m.id, step: m.run.step, at: new Date().toISOString() } : { none: true, at: new Date().toISOString() } });
    await putDoc(userKey(name), user);
    console.log('arcade fix', FLAG, m ? `refunded ${m.id} (run step ${m.run.step})` : 'no matching game');
    return true;
  }
  // Second one-time fix (Nov 9): that run's game 4 got cashed out by accident; undo the cash-out so the choice is waiting again.
  async function fixUncash() {
    const name = 'mpedon', FLAG = 'dod-uncash-2026-11-09';
    const user = await getDoc(userKey(name), { fresh: true });
    if (!user || !Array.isArray(user.arcade)) return false;
    if (user.fixes && user.fixes[FLAG]) return true;
    const m = user.arcade.filter((x) => x.game === 'blitz3d' && x.run && x.run.mode === 'dod' && x.status === 'won' && x.run.cashedOut && Date.parse(x.at) > Date.parse('2026-11-09T00:00:00Z'))
      .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0];
    const later = m ? user.arcade.filter((x) => x.run && x.run.id === m.run.id && x.run.step > m.run.step && x.status !== 'void') : [];
    if (m && !later.length) { m.payout = 0; m.run.cashedOut = false; m.run.pending = true; m.run.rolled = false; delete m.run.auto; m.uncashed = { at: new Date().toISOString() }; }
    user.fixes = Object.assign({}, user.fixes, { [FLAG]: m && !later.length ? { id: m.id, step: m.run.step, at: new Date().toISOString() } : { none: true, at: new Date().toISOString() } });
    await putDoc(userKey(name), user);
    console.log('arcade fix', FLAG, m && !later.length ? `uncashed ${m.id} (run step ${m.run.step})` : 'no matching game');
    return true;
  }
  // Third (Nov 9): the game 5 he played on after that (10:46 PM, Metcalf defense still too hard) is refunded the same way.
  // Fourth (Nov 10): a coins game started while his Double or Double run waited on its choice auto-cashed the run (the old rule,
  // now gone); undo that cash-out so the choice is waiting again.
  async function fixUncashAuto(FLAG = 'dod-uncash-auto-2026-11-10', SINCE = '2026-11-09T20:00:00Z') {
    const name = 'mpedon';
    const user = await getDoc(userKey(name), { fresh: true });
    if (!user || !Array.isArray(user.arcade)) return false;
    if (user.fixes && user.fixes[FLAG]) return true;
    const m = user.arcade.filter((x) => x.game === 'blitz3d' && x.run && x.status === 'won' && x.run.cashedOut && x.run.auto && Date.parse(x.at) > Date.parse(SINCE))
      .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0];
    const later = m ? user.arcade.filter((x) => x.run && x.run.id === m.run.id && x.run.step > m.run.step && x.status !== 'void') : [];
    const ok = m && !later.length;
    if (ok) { m.payout = 0; m.run.cashedOut = false; m.run.pending = true; m.run.rolled = false; delete m.run.auto; m.uncashed = { at: new Date().toISOString() }; }
    user.fixes = Object.assign({}, user.fixes, { [FLAG]: ok ? { id: m.id, step: m.run.step, at: new Date().toISOString() } : { none: true, at: new Date().toISOString() } });
    await putDoc(userKey(name), user);
    console.log('arcade fix', FLAG, ok ? `uncashed ${m.id} (run step ${m.run.step})` : 'no matching game');
    return true;
  }
  const fixAll = async () => (await fixQuitRun()) && (await fixUncash()) && (await fixQuitRun('dod-quit-2026-11-09e', '2026-11-09T04:40:00Z')) && (await fixUncashAuto()) && (await fixQuitRun('dod-quit-2026-11-10b', '2026-11-10T03:00:00Z')); // (fifth, Nov 10: game 3, left in progress, voided so the run is back at the choice after game 2)
  let fixTries = 0;
  const fixLoop = async () => { let done = false; try { done = await fixAll(); } catch (e) { console.error('arcade fix failed', e && e.message); } if (!done && ++fixTries < 40) setTimeout(fixLoop, 30000); };
  setTimeout(fixLoop, 8000);

  return { GAMES, ORDER, LEVELS, LEVEL_ORDER, RISK_MULT, POSITIONS, POS_LABEL, arcadeCoins, challengeStatus, challengeDays, today, playerAttrs, bowlPlayer, bowlTeam, myLineup, realLineup, blitzData, dunkData, dunkMine, dunkLineupCards, dunkAutoCards, dunkTeamFor, dunkPreview };
};
module.exports.GAMES = GAMES;
module.exports.EXTRAS_OFF = EXTRAS_OFF;
module.exports.HIDDEN = HIDDEN;
module.exports.POSITIONS = POSITIONS;
module.exports.POS_LABEL = POS_LABEL;
module.exports.LINEUP_POS = POSITIONS;
module.exports.BOWL_SIZE = BOWL_SIZE;
module.exports.ATTR_KEYS = ATTR_KEYS;
module.exports.ATTR_RANGE = ATTR_RANGE;
module.exports.BUILDS = BUILDS;
module.exports.playerAttrs = playerAttrs;
module.exports.derivedAttrs = derivedAttrs;
module.exports.cardAttrs = cardAttrs;
module.exports.bbBaseOf = bbBaseOf;
module.exports.bbCardAttrs = bbCardAttrs;
// For the /coins page (earn.js): what everything pays, read from the values above.
module.exports.EARN = { LEVELS, LEVEL_ORDER, RISK_MULT, ORDER, CHALLENGES, challengePool, EXTRAS_OFF, CHECKIN, RUNS, RUN_GAMES, RUN_LEVELS, RUN_MAIN, RUN_FACTOR, matchNet };
