// Extra league pages of the 4-team format: playoff odds (a simulation of the rest of the season), the MVP race, a page for
// every head-to-head matchup, and the weekly awards. Display only: nothing here pays coins or changes a balance.
const L = require('./league');

// ---------- playoff odds ----------
// Each team's strength is its win rate pulled toward .500 (as if it had also gone 2-2), so a 1-0 team isn't treated as
// unbeatable. A game between two teams is a weighted coin flip from the two strengths. The rest of the regular season and the
// double-elimination bracket are played out a few thousand times; the shares are the odds. Games already played count as played.
const SIMS = 4000;
let oddsMemo = { sig: '', out: null };
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function playoffOdds(db) {
  if (!L.isFour(db)) return null;
  const rows = L.standings(db), bv = L.bracketView(db);
  const left = db.games.filter((g) => g.type === 'regular' && g.era === 'four-team' && (g.status === 'scheduled' || g.status === 'live') && !g.cancelled && rows.some((r) => r.id === g.home) && rows.some((r) => r.id === g.away));
  const known = Object.fromEntries(bv.nodes.filter((n) => n.winner).map((n) => [n.node.code, n.winner]));
  const sig = JSON.stringify([rows.map((r) => [r.id, r.w, r.l, r.t, r.pf, r.pa]), left.length, bv.projected ? 0 : bv.seeds, known, bv.champion]);
  if (oddsMemo.sig === sig) return oddsMemo.out;
  const ids = rows.map((r) => r.id), by = Object.fromEntries(rows.map((r) => [r.id, r]));
  const base = Object.fromEntries(ids.map((id) => [id, (by[id].w + by[id].t / 2 + 2) / (by[id].gp + 4)]));
  // How good a team really is isn't known from a few games: every run of the season redraws each strength around its record,
  // widely early on and tighter as games pile up. Without this a 2-0 team would be "certain" of the #1 seed.
  const sd = Object.fromEntries(ids.map((id) => [id, 0.5 / Math.sqrt(by[id].gp + 4)]));
  let str = base;
  const pWin = (a, b) => { const x = str[a] * (1 - str[b]), y = str[b] * (1 - str[a]); return x + y ? x / (x + y) : 0.5; };
  const out = Object.fromEntries(ids.map((id) => [id, { seed: ids.map(() => 0), final: 0, champ: 0 }]));
  const r = rng(ids.join('').length * 7919 + left.length * 31 + rows.reduce((n, x) => n + x.w * 3 + x.l, 0));
  const played = (code, a, b) => (known[code] && (known[code] === a || known[code] === b) ? known[code] : r() < pWin(a, b) ? a : b);
  const gauss = () => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
  for (let i = 0; i < SIMS; i++) {
    str = Object.fromEntries(ids.map((id) => [id, Math.min(0.92, Math.max(0.08, base[id] + gauss() * sd[id]))]));
    let seeds;
    if (!bv.projected) seeds = bv.seeds;
    else {
      const w = Object.fromEntries(ids.map((id) => [id, by[id].w + by[id].t / 2])), gp = Object.fromEntries(ids.map((id) => [id, by[id].gp]));
      for (const g of left) { const win = r() < pWin(g.home, g.away) ? g.home : g.away; w[win]++; gp[g.home]++; gp[g.away]++; }
      const tie = Object.fromEntries(ids.map((id) => [id, r()])); // ties in the simulated standings go either way
      seeds = [...ids].sort((a, b) => (gp[b] ? w[b] / gp[b] : 0) - (gp[a] ? w[a] / gp[a] : 0) || (left.length ? tie[a] - tie[b] : by[a].rank - by[b].rank));
    }
    seeds.forEach((id, k) => { out[id].seed[k]++; });
    const other = (w, a, b) => (w === a ? b : a);
    const w1 = played('W1', seeds[0], seeds[3]), w2 = played('W2', seeds[1], seeds[2]);
    const wf = played('WF', w1, w2), l1 = played('L1', other(w1, seeds[0], seeds[3]), other(w2, seeds[1], seeds[2]));
    const lf = played('LF', other(wf, w1, w2), l1);
    out[wf].final++; out[lf].final++;
    let champ = played('SB', wf, lf);
    if (champ === lf) champ = played('IF', wf, lf); // the winners-final winner has only lost once: one more game
    if (bv.champion) champ = bv.champion;
    out[champ].champ++;
  }
  for (const id of ids) { out[id].seed = out[id].seed.map((n) => n / SIMS); out[id].final /= SIMS; out[id].champ /= SIMS; }
  oddsMemo = { sig, out: { teams: out, order: [...ids].sort((a, b) => out[b].champ - out[a].champ), projected: bv.projected, gamesLeft: left.length } };
  return oddsMemo.out;
}

module.exports = function mount(app, h) {
  const { esc, icon, logo, layout, pageHead, load, today, shortDate, avatar, playerUrl, ratings, gameMvp, isFinal, winner, gameCard } = h;
  const pct = (x) => (x >= 0.995 ? '>99%' : x > 0 && x < 0.005 ? '<1%' : Math.round(x * 100) + '%');
  const nf = (res, req) => res.status(404).send(layout(req, 'Not Found', pageHead('404', 'Page not found')));
  const liveTeam = (db, id) => L.liveTeams(db).find((t) => t.id === id) || null;

  // The odds as a card: one row per team, the title chance as a bar.
  function oddsCard(db, opts = {}) {
    const o = playoffOdds(db);
    if (!o) return '';
    return `<div class="card odds-card"><div class="card-h"><h2>${icon('chart')} Playoff odds</h2>${opts.link ? `<a href="/playoffs#odds">How it works ${icon('arrow')}</a>` : ''}</div>
      <div class="scroll"><table class="tbl odds"><thead><tr><th class="l">Team</th>${o.projected ? '<th>#1 seed</th><th class="hide-s">Top 2</th>' : ''}<th>Super Bowl</th><th class="l">Win it all</th></tr></thead><tbody>
      ${o.order.map((id) => { const t = db.teams[id], x = o.teams[id]; return `<tr><td class="l"><a class="h2-tm" href="/teams/${esc(id)}">${logo(t, 26)}<b>${esc(opts.short ? t.abbr : t.name)}</b></a></td>${o.projected ? `<td>${pct(x.seed[0])}</td><td class="hide-s">${pct(x.seed[0] + x.seed[1])}</td>` : ''}<td>${pct(x.final)}</td><td class="l"><span class="odds-bar"><i style="width:${Math.max(2, x.champ * 100).toFixed(1)}%;background:${esc(t.color)}"></i></span><b>${pct(x.champ)}</b></td></tr>`; }).join('')}
      </tbody></table></div>
      ${opts.note === false ? '' : `<p class="muted sm" id="odds-note">The rest of the season and the bracket, played out ${SIMS.toLocaleString('en-US')} times. Each game is a weighted coin flip from the two teams' records so far, with more guesswork early in the season${o.gamesLeft ? ` (${o.gamesLeft} regular-season games left)` : ''}. An estimate for fun: it moves after every game.</p>`}</div>`;
  }

  // ---------- the MVP race ----------
  const MVP_PTS = { td: 6, pass: 4, int: 5, mvp: 3, wins: 1, picked: -3 };
  function mvpRace(db) {
    return ratings(db).filter((x) => !x.t.archived && x.gp > 0).map((x) => ({ ...x, pts: Object.entries(MVP_PTS).reduce((n, [k, v]) => n + v * (x[k] || 0), 0) }))
      .filter((x) => x.pts > 0).sort((a, b) => b.pts - a.pts || b.td - a.td || b.r - a.r);
  }
  const statLine = (x) => [[x.td, 'TD'], [x.pass, 'TD pass'], [x.int, 'INT'], [x.mvp, 'game MVP']].filter(([n]) => n).map(([n, l]) => `${n} ${l}${n === 1 || l === 'TD' || l === 'INT' ? '' : l === 'TD pass' ? 'es' : 's'}`).join(' · ') || 'No stats yet';
  app.get('/stats/mvp', (req, res, next) => {
    const db = load();
    if (!L.isFour(db)) return next();
    const race = mvpRace(db), top = race[0] ? race[0].pts : 1;
    res.send(layout(req, 'MVP race', pageHead('2026–27 Season', 'MVP race', 'Who is having the best season. It updates after every game.') + `<div class="wrap">
      ${race.length ? `<div class="mvp-top">${race.slice(0, 3).map((x, i) => `<a class="mvp-pod p${i + 1}" href="${playerUrl(x.t, x.p)}" style="--a:${esc(x.t.color)}"><span class="mvp-rk">${i + 1}</span>${avatar(x.t, x.p, 84, 'xl')}<b>${esc(x.p.name)}</b><small>${logo(x.t, 16)} ${esc(x.t.name)}</small><strong>${x.pts}<em>pts</em></strong><span class="muted sm">${esc(statLine(x))}</span></a>`).join('')}</div>
      <div class="card"><div class="card-h"><h2>The race</h2><span class="muted sm">Top ${Math.min(race.length, 15)}</span></div>
        ${race.slice(0, 15).map((x, i) => `<a class="mvp-row" href="${playerUrl(x.t, x.p)}"><span class="h2-rk">${i + 1}</span>${avatar(x.t, x.p, 38)}<span class="mvp-n"><b>${esc(x.p.name)}</b><small>${esc(x.t.abbr)} · ${esc(statLine(x))}</small><i class="mvp-bar"><i style="width:${(x.pts / top * 100).toFixed(1)}%;background:${esc(x.t.color)}"></i></i></span><strong>${x.pts}</strong></a>`).join('')}</div>` : '<div class="card"><p class="muted" style="margin:0">No games played yet.</p></div>'}
      <div class="card"><p class="muted sm" style="margin:0">MVP points: ${MVP_PTS.td} per touchdown, ${MVP_PTS.pass} per TD pass, ${MVP_PTS.int} per interception, ${MVP_PTS.mvp} per game MVP, ${MVP_PTS.wins} per team win, ${MVP_PTS.picked} per interception thrown. The whole season counts, Pineapples and KTCS games included. This is a fan ranking: it doesn't pay coins.</p></div>
    </div>`));
  });

  // ---------- one page per matchup ----------
  app.get('/h2h/:a/:b', (req, res) => {
    const db = load(), a = liveTeam(db, req.params.a), b = liveTeam(db, req.params.b);
    if (!L.isFour(db) || !a || !b || a.id === b.id) return nf(res, req);
    const all = db.games.filter((g) => g.era === 'four-team' && g.date && ((g.home === a.id && g.away === b.id) || (g.home === b.id && g.away === a.id))).sort((x, y) => `${x.date} ${x.time}`.localeCompare(`${y.date} ${y.time}`));
    const done = all.filter((g) => isFinal(g) && g.type !== 'exhibition'), next = all.filter((g) => g.status === 'scheduled' && g.date >= today()).slice(0, 3);
    const sc = (g, id) => (g.home === id ? g.homeScore : g.awayScore);
    const wA = done.filter((g) => winner(g) === a.id).length, wB = done.filter((g) => winner(g) === b.id).length, ties = done.length - wA - wB;
    const pfA = done.reduce((n, g) => n + sc(g, a.id), 0), pfB = done.reduce((n, g) => n + sc(g, b.id), 0);
    let streak = '';
    if (done.length) { const lw = winner(done[done.length - 1]); let n = 0; for (let i = done.length - 1; i >= 0 && winner(done[i]) === lw; i--) n++; streak = lw ? `${db.teams[lw].name} ${n === 1 ? 'won the last one' : `have won ${n} in a row`}` : 'The last one was a tie'; }
    const big = [...done].sort((x, y) => Math.abs(y.homeScore - y.awayScore) - Math.abs(x.homeScore - x.awayScore))[0];
    const others = L.liveTeams(db).flatMap((x, i, arr) => arr.slice(i + 1).map((y) => [x, y]));
    const side = (t, w) => `<a class="hh-side" href="/teams/${esc(t.id)}">${logo(t, 84)}<b>${esc(t.name)}</b><strong>${w}</strong></a>`;
    res.send(layout(req, `${a.abbr} vs ${b.abbr}`, `<div class="hh-hero" style="--a:${esc(a.color)};--b:${esc(b.color)}"><div class="wrap"><div class="kicker">Head-to-head</div>
        <div class="hh-row">${side(a, wA)}<span class="hh-mid">${done.length ? `${done.length} game${done.length === 1 ? '' : 's'}${ties ? ` · ${ties} tie${ties === 1 ? '' : 's'}` : ''}` : 'Not played yet'}</span>${side(b, wB)}</div>
        ${done.length ? `<div class="hh-bar"><i style="flex:${wA || 0.0001};background:${esc(a.color)}"></i>${ties ? `<i style="flex:${ties};background:rgba(255,255,255,.25)"></i>` : ''}<i style="flex:${wB || 0.0001};background:${esc(b.color)}"></i></div><p class="hh-note">${esc(streak)}.</p>` : ''}</div></div>
      <div class="wrap">
      ${done.length ? `<div class="rec-grid"><div class="card"><small>Points</small><b>${esc(a.abbr)} ${pfA} · ${pfB} ${esc(b.abbr)}</b></div><div class="card"><small>Average score</small><b>${(pfA / done.length).toFixed(1)} – ${(pfB / done.length).toFixed(1)}</b></div><div class="card"><small>Biggest win</small><b><a href="/games/${esc(big.id)}">${esc(db.teams[winner(big) || big.home].abbr)} ${Math.max(big.homeScore, big.awayScore)}–${Math.min(big.homeScore, big.awayScore)}</a></b></div></div>` : ''}
      ${next.length ? `<div class="sec-h"><h2>Next meeting${next.length > 1 ? 's' : ''}</h2></div><div class="gc-pair">${next.slice(0, 2).map((g) => gameCard(db, g)).join('')}</div>` : ''}
      <div class="card"><div class="card-h"><h2>Every game</h2></div>${done.length ? `<div class="scroll"><table class="tbl"><thead><tr><th class="l">Date</th><th>${esc(a.abbr)}</th><th>${esc(b.abbr)}</th><th class="l">Winner</th><th class="l"></th></tr></thead><tbody>
        ${[...done].reverse().map((g) => { const w = winner(g), lbl = h.gameLabel(db, g); return `<tr><td class="l"><a href="/games/${esc(g.id)}">${esc(shortDate(g.date))}</a></td><td><b class="${w === b.id ? 'dim' : ''}">${sc(g, a.id)}</b></td><td><b class="${w === a.id ? 'dim' : ''}">${sc(g, b.id)}</b></td><td class="l">${w ? `${logo(db.teams[w], 20)} ${esc(db.teams[w].name)}` : 'Tie'}</td><td class="l">${lbl ? `<span class="tag bowl">${esc(lbl)}</span>` : ''}</td></tr>`; }).join('')}
        </tbody></table></div>` : `<p class="muted" style="margin:0">These two haven't played yet.</p>`}</div>
      <div class="card"><div class="card-h"><h2>Other matchups</h2><a href="/history">All head-to-head ${icon('arrow')}</a></div><div class="hh-links">${others.filter(([x, y]) => !(x.id === a.id && y.id === b.id) && !(x.id === b.id && y.id === a.id)).map(([x, y]) => `<a href="/h2h/${esc(x.id)}/${esc(y.id)}">${logo(x, 22)}<b>${esc(x.abbr)}</b><i>vs</i><b>${esc(y.abbr)}</b>${logo(y, 22)}</a>`).join('')}</div></div>
    </div>`));
  });

  // ---------- weekly awards ----------
  const mondayOf = (ds) => { const d = new Date(ds + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.toISOString().slice(0, 10); };
  // Every week that has a finished game, newest first: the Player of the Week (touchdowns, TD passes, picks and game MVPs that
  // week) and the Team of the Week (best record, then point difference). A week is final once its Friday has passed.
  function weeklyAwards(db) {
    const games = db.games.filter((g) => isFinal(g) && g.date && g.type !== 'exhibition');
    const weeks = [...new Set(games.map((g) => mondayOf(g.date)))].sort().reverse();
    const td = today();
    return weeks.map((wk) => {
      const gs = games.filter((g) => mondayOf(g.date) === wk);
      const P = {}, T = {};
      const bump = (team, name, k, n = 1) => { if (!name) return; const key = team + '|' + name.toLowerCase(); (P[key] = P[key] || { team, name, td: 0, pass: 0, int: 0, mvp: 0, picked: 0 })[k] += n; };
      for (const g of gs) {
        for (const [id, mine, theirs] of [[g.home, g.homeScore, g.awayScore], [g.away, g.awayScore, g.homeScore]]) { const x = (T[id] = T[id] || { id, w: 0, l: 0, t: 0, pf: 0, pa: 0 }); x.pf += mine; x.pa += theirs; if (mine > theirs) x.w++; else if (mine < theirs) x.l++; else x.t++; }
        for (const e of g.events || []) {
          if (e.type === 'TD') { bump(e.team, e.player, 'td'); bump(e.team, e.passer, 'pass'); }
          else if (e.type === 'INT') { bump(e.team, e.player, 'int'); bump(e.team === g.home ? g.away : g.home, e.passer, 'picked'); }
        }
        const m = gameMvp(db, g); if (m) bump(m.team, m.name, 'mvp');
      }
      const score = (x) => 6 * x.td + 4 * x.pass + 5 * x.int + 3 * x.mvp - 3 * x.picked;
      const player = Object.values(P).map((x) => ({ ...x, pts: score(x) })).filter((x) => x.pts > 0).sort((a, b) => b.pts - a.pts || b.td - a.td || a.name.localeCompare(b.name))[0] || null;
      const team = Object.values(T).sort((a, b) => (b.w + b.t / 2) / (b.w + b.l + b.t) - (a.w + a.t / 2) / (a.w + a.l + a.t) || (b.pf - b.pa) - (a.pf - a.pa) || b.pf - a.pf)[0] || null;
      return { wk, end: L.addDay(wk, 4), final: L.addDay(wk, 4) < td, four: gs.some((g) => g.era === 'four-team'), games: gs.length, player, team };
    });
  }
  // The player as he is now (his current team first), for the link and photo.
  function whoIs(db, x) {
    const teams = [...L.liveTeams(db), ...Object.values(db.teams).filter((t) => t.archived)];
    for (const t of teams) { const p = t.roster.find((q) => q.name.toLowerCase() === x.name.toLowerCase()); if (p) return { t, p }; }
    return null;
  }
  const weekName = (w) => `${shortDate(w.wk).replace(/^\w+, /, '')} to ${shortDate(w.end).replace(/^\w+, /, '')}`;
  function awardCards(db, w) {
    const who = w.player && whoIs(db, w.player), pt = w.player && (who ? who.t : db.teams[w.player.team]);
    const tm = w.team && db.teams[w.team.id];
    return `${w.player ? `<a class="aw-card" href="${who ? playerUrl(who.t, who.p) : '#'}" style="--a:${esc(pt.color)}"><small>${icon('star')} Player of the Week</small>${who ? avatar(who.t, who.p, 72, 'xl') : ''}<b>${esc(w.player.name)}</b><span>${esc(pt.name)}</span><em>${esc(statLine(w.player))}</em></a>` : ''}
      ${tm ? `<a class="aw-card" href="${tm.archived ? '/archive' : '/teams/' + esc(tm.id)}" style="--a:${esc(tm.color)}"><small>${icon('trophy')} Team of the Week</small>${logo(tm, 72)}<b>${esc(tm.name)}</b><span>${w.team.w}-${w.team.l}${w.team.t ? '-' + w.team.t : ''} this week</span><em>${w.team.pf} points scored, ${w.team.pa} allowed</em></a>` : ''}`;
  }
  app.get('/awards', (req, res) => {
    const db = load(), weeks = weeklyAwards(db);
    res.send(layout(req, 'Weekly awards', pageHead('2026–27 Season', 'Weekly awards', 'The Player of the Week and the Team of the Week, every week of the season.') + `<div class="wrap">
      ${weeks.map((w) => `<div class="sec-h"><h2>${esc(weekName(w))}</h2><span class="muted sm">${w.final ? `${w.games} game${w.games === 1 ? '' : 's'}` : 'This week so far'}</span></div><div class="aw-pair">${awardCards(db, w)}</div>`).join('') || '<div class="card"><p class="muted" style="margin:0">The first awards come after the first week of games.</p></div>'}
      <div class="card"><p class="muted sm" style="margin:0">Player of the Week: 6 per touchdown, 4 per TD pass, 5 per interception, 3 per game MVP, minus 3 per interception thrown, that week only. Team of the Week: the best record that week, then point difference. Awards are for bragging rights: they don't pay coins.</p></div>
    </div>`));
  });
  // The latest finished week's awards, for Home.
  function awardsHome(db) {
    const w = weeklyAwards(db).find((x) => x.four && (x.player || x.team)); // the newest week of this league, finished or not
    return w ? `<div class="card"><div class="card-h"><h2>${icon('trophy')} Awards</h2><a href="/awards">All weeks ${icon('arrow')}</a></div><p class="muted sm" style="margin:0 0 10px">${w.final ? '' : 'So far this week · '}Week of ${esc(weekName(w))}</p><div class="aw-pair sm">${awardCards(db, w)}</div></div>` : '';
  }

  // Which captain and rep seats have an account (no usernames): lets the launch be checked from outside the admin panel.
  app.get('/league-status.json', (req, res) => {
    const db = load();
    res.json({ format: L.isFour(db) ? 4 : 2, seats: Object.fromEntries(L.liveTeams(db).map((t) => [t.id, { captain: (t.captains || []).length > 0, rep: (t.reps || []).length > 0 }])) });
  });

  return { oddsCard, playoffOdds, mvpRace, awardsHome, weeklyAwards };
};
module.exports.playoffOdds = playoffOdds;
