// Survivor pool: each game, everyone still alive picks one player who has to score a
// touchdown. Miss and you're out; you can't use the same player twice in a round. The
// last one standing wins the round (and coins), then a new round starts next game.
// Everything is worked out live from the picks and the box scores, so fixing a box
// score or marking a player out re-settles it automatically.
const pk = require('./pickem');

const PRIZE = 250; // coins for winning a round
const isFinal = require('./settle').settled; // payouts wait for the score lock (settle.js)

function scored(db, g, team, pid) {
  const p = (require('./settle').rosterOf(db, g, team) || []).find((x) => x.id === pid);
  if (!p) return false;
  return (g.events || []).some((e) => e.type === 'TD' && e.team === team && (e.player || '').toLowerCase() === p.name.toLowerCase());
}
const teamOf = (db, pid) => (Object.values(db.teams).find((t) => !t.archived && t.roster.some((p) => p.id === pid)) || Object.values(db.teams).find((t) => t.roster.some((p) => p.id === pid)))?.id;
const ST = require('./settle');
// His side in game g: the rosters as they were if a trade has happened since (g.rosterSnap), else the teams' rosters (frozen for old games).
const sideOf = (db, g, pid) => ST.snapSide(g, pid) || [g.home, g.away].find((tid) => (db.teams[tid]?.roster || []).some((p) => p.id === pid)) || null;
// A step of the pool is a slot: all the games that kick off together (old 2-team games: one per slot; the 4-team league
// plays two a day). `rep` (first by id) is the game id picks are stored under; a pick may be any player in the slot's games.
const slotKey = (g) => `${g.date} ${g.time}`;
const byId = (a, b) => String(a.id).localeCompare(String(b.id), undefined, { numeric: true });
function slotsOf(db) {
  const games = db.games.filter((g) => g.date && g.status !== 'postponed').sort((a, b) => slotKey(a).localeCompare(slotKey(b)) || byId(a, b));
  const out = [];
  for (const g of games) { const last = out[out.length - 1]; if (last && slotKey(last.rep) === slotKey(g)) last.all.push(g); else out.push({ rep: g, all: [g] }); }
  return out;
}
const pickOf = (entry, slot) => { for (const x of slot.all) if (entry?.picks?.[x.id]) return entry.picks[x.id]; return null; };
// The game of the slot this player is in, with his side, or null.
function slotSide(db, slot, pid) { for (const g of slot.all) { const team = sideOf(db, g, pid); if (team) return { g, team }; } return null; }

function survivorState(db, users, tz) {
  const now = pk.nowLocal(tz);
  const games = slotsOf(db);
  const startId = db.survivor?.start;
  let i = Math.max(0, games.findIndex((s) => s.all.some((g) => g.id === startId)));
  if (!startId) i = games.findIndex((s) => s.rep.status === 'scheduled' && now < `${s.rep.date} ${pk.lockTime(s.rep)}`);
  const finished = [];
  let n = 1;
  let cur = null;
  while (i >= 0 && i < games.length) {
    const r = n;
    const entry = (u) => u.survivor?.[r];
    let alive = null, startGame = null;
    const history = [];
    for (; i < games.length; i++) {
      const slot = games[i], g = slot.rep, lock = `${g.date} ${pk.lockTime(g)}`;
      if (!alive) {
        // The round starts at the first game that locks with 2+ entries.
        const entrants = users.filter((u) => entry(u)?.joined && entry(u).joined < lock);
        if (now < lock || entrants.length < 2) {
          if (now < lock) { cur = { n: r, active: false, entrants: users.filter((u) => entry(u)?.joined).map((u) => u.name), alive: [], pickGame: g, pickSlot: slot.all, history }; break; }
          continue;
        }
        alive = new Set(entrants.map((u) => u.name));
        startGame = g;
      }
      if (now < lock) { cur = { n: r, active: true, alive: [...alive], startGame, pickGame: g, pickSlot: slot.all, history }; break; }
      if (!slot.all.every(isFinal)) { cur = { n: r, active: true, alive: [...alive], startGame, pickGame: null, waiting: slot.all.find((x) => !isFinal(x)), history }; break; }
      const results = {};
      for (const name of alive) {
        const u = users.find((x) => x.name === name);
        const pid = pickOf(entry(u), slot);
        const ps = pid && slotSide(db, slot, pid); // his game and side in this slot (old games: their frozen rosters)
        const team = ps && ps.team, gm = ps && ps.g;
        results[name] = !pid ? { pid: null, res: 'nopick' } : team && pk.isOut(gm, team, pid) ? { pid, res: 'out' } : team && scored(db, gm, team, pid) ? { pid, res: 'safe' } : { pid, res: 'miss' };
      }
      const missed = Object.keys(results).filter((k) => results[k].res === 'miss' || results[k].res === 'nopick');
      const allMissed = missed.length === alive.size;
      if (!allMissed) for (const k of missed) alive.delete(k);
      history.push({ g, slot: slot.all, results, allMissed });
      if (alive.size <= 1) {
        finished.push({ n: r, winner: [...alive][0] || null, startGame, endGame: g, history });
        i++;
        alive = null;
        break;
      }
    }
    if (!cur && alive) cur = { n: r, active: true, alive: [...alive], startGame, pickGame: null, history }; // ran out of scheduled games
    if (cur || i >= games.length) break;
    n++;
  }
  if (!cur) cur = { n, active: false, entrants: [], alive: [], pickGame: null, history: [] };
  return { round: cur, finished, prize: PRIZE };
}

// Coins a user has won from Survivor.
const survivorPoints = (state, name) => state.finished.filter((f) => f.winner === name).length * PRIZE;

module.exports = { PRIZE, survivorState, survivorPoints, scored, teamOf, slotsOf, slotSide, pickOf };
