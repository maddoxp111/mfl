// Who runs a team. Each live team has exactly one captain and one rep: the players (team.captainPid / team.repPid, tags 'C' and
// 'TR' on the roster) and the site accounts that act for them (team.captains / team.reps, usernames; the commissioner sets the
// accounts on Admin > Captains & reps, one of each per team). A team can also have helpers (team.helpers, usernames): accounts
// with the same team panel access as the rep, without the rep seat. Shared by server.js (nav, admin) and teampanel.js.
const L = require('./league');

const lc = (s) => String(s || '').trim().toLowerCase();
const isCaptainOf = (t, name) => !!t && !!name && (t.captains || []).some((n) => lc(n) === lc(name));
const isRepOf = (t, name) => !!t && !!name && (t.reps || []).some((n) => lc(n) === lc(name));
const isHelperOf = (t, name) => !!t && !!name && (t.helpers || []).some((n) => lc(n) === lc(name));
const isStaffOf = (t, name) => isCaptainOf(t, name) || isRepOf(t, name) || isHelperOf(t, name);
// The live team this account helps run: { team, role: 'captain' | 'rep' | 'helper' } (captain, then rep, then helper), or null.
function staffOf(db, name) {
  if (!name) return null;
  const live = L.liveTeams(db);
  for (const t of live) if (isCaptainOf(t, name)) return { team: t, role: 'captain' };
  for (const t of live) if (isRepOf(t, name)) return { team: t, role: 'rep' };
  for (const t of live) if (isHelperOf(t, name)) return { team: t, role: 'helper' };
  return null;
}
// Trade offers waiting for this account's captain to accept (shown as a badge in the nav).
function offersWaiting(db, name) {
  const st = staffOf(db, name);
  if (!st || st.role !== 'captain') return 0;
  return (db.tradeOffers || []).filter((o) => o.status === 'open' && o.teams.includes(st.team.id) && !(o.accepts || {})[st.team.id]).length;
}
module.exports = { lc, isCaptainOf, isRepOf, isHelperOf, isStaffOf, staffOf, offersWaiting };
