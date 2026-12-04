// When a game's result counts for coins. A four-team game scored from the team panel locks one hour after its first save
// (g.lockAt, an ISO time); picks, the Lineup, "Your player", Survivor and achievements wait until then. Games with no
// lockAt (every old game, and any game the commissioner scored) are settled as soon as they are final, exactly as before.
const isFinal = (g) => g.status === 'final' && g.homeScore != null && g.awayScore != null;
const lockedAt = (g, now) => !g.lockAt || now >= Date.parse(g.lockAt);
const locked = (g) => lockedAt(g, Date.now());
// One argument only: it is passed straight to Array.filter, which would hand it an index as a second one.
const settled = (g) => isFinal(g) && lockedAt(g, Date.now());
// Rosters change by trade, but a game played before it must keep working out the same: when a trade is accepted, every game
// already played by a team in it gets the two rosters as they were (g.rosterSnap: { teamId: [{ id, name }] }). Games with no
// snapshot (every old game, and any game not yet affected by a trade) read the team's roster as it is now.
const rosterOf = (db, g, tid) => (g.rosterSnap && g.rosterSnap[tid]) || (db.teams[tid] ? db.teams[tid].roster : []);
const snapSide = (g, pid) => (g.rosterSnap ? [g.home, g.away].find((t) => (g.rosterSnap[t] || []).some((p) => p.id === pid)) || null : null);
module.exports = { isFinal, locked, lockedAt, settled, rosterOf, snapSide };
