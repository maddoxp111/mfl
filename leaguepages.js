// The league pages of the 4-team format: standings, the Playoff picture and live bracket, bowl days, team stats and the
// head-to-head matrix for four teams, the Archive of the old 2-team league, and the admin "Slide schedule" tool.
// Every route here is only used once the league is on the 4-team format (db.league.format 4); before that the old pages in
// server.js answer (they call next() only when the league is 4-team).
const L = require('./league');

module.exports = function mount(app, h) {
  const { esc, icon, logo, layout, pageHead, gameCard, record, shortDate, longDate, time12, load, save, today, requireAdmin, adminNav, TZ, pk, teamStats } = h;
  const isFinal = L.isFinalGame;
  const four = (db) => L.isFour(db);
  const tl = (t) => `<a class="th" href="/teams/${esc(t.id)}">${logo(t, 24)} ${esc(t.name)}</a>`;
  const sgn = (n) => (n > 0 ? '+' + n : String(n));
  const tagHtml = (t) => `<span class="tag ${t.kind === 'elim' ? 'ppd' : 'final'}">${esc(t.text)}</span>`;
  const nf = (res, req) => res.status(404).send(layout(req, 'Not Found', pageHead('404', 'Page not found')));
  const season = '2026–27 Season';

  // ---------- standings ----------
  function standingsTable(db, opts = {}) {
    const rows = L.standings(db), tags = opts.tags === false ? null : L.clinchTags(db, rows);
    return `<div class="scroll"><table class="tbl standings"><thead><tr><th>#</th><th class="l">Team</th><th>GP</th><th>W</th><th>L</th><th>T</th><th>PCT</th><th>PF</th><th>PA</th><th>DIFF</th><th>Left</th>${tags ? '<th class="l">Status</th>' : ''}</tr></thead><tbody>
      ${rows.map((r) => `<tr><td><b>${r.rank}</b></td><td class="l">${tl(r.team)}${r.tb && r.gp ? `<br><small class="muted">Ahead on: ${esc(r.tb)}</small>` : ''}</td><td>${r.gp}</td><td>${r.w}</td><td>${r.l}</td><td>${r.t}</td><td>${r.gp ? r.pct.toFixed(3).replace(/^0/, '') : '.000'}</td><td>${r.pf}</td><td>${r.pa}</td><td>${sgn(r.diff)}</td><td>${r.rem}</td>${tags ? `<td class="l">${tags[r.id].tags.map(tagHtml).join(' ')}</td>` : ''}</tr>`).join('')}
    </tbody></table></div>
    <p class="muted sm">Regular season, bowl days included (exhibitions and the Playoffs don't count). Ties in the standings are broken by head-to-head, then point differential, then points scored, then a coin flip.</p>`;
  }
  // Standings as glass rows: a win-percentage bar in each team's color.
  function standingsRows(db, opts = {}) {
    const rows = L.standings(db), tags = opts.tags ? L.clinchTags(db, rows) : null;
    return rows.map((r) => `<a class="stand" href="/teams/${esc(r.id)}" style="--c:${esc(r.team.color)}"><span class="rank">${r.rank}</span>${logo(r.team, 38)}<div class="stand-n"><b>${esc(r.team.name)}</b><small>${r.gp ? `${sgn(r.diff)} pts${r.rem ? ' · ' + r.rem + ' to play' : ''}` : `${r.rem} to play`}</small><div class="bar"><i style="width:${r.gp ? Math.max(4, Math.round(r.pct * 100)) : 4}%;background:${esc(r.team.color)}"></i></div></div><b class="rec">${esc(r.record)}<small>${r.gp ? r.pct.toFixed(3).replace(/^0/, '') : '.000'}</small></b></a>${tags && tags[r.id].tags.length ? `<div class="stand-tags">${tags[r.id].tags.map(tagHtml).join(' ')}</div>` : ''}`).join('');
  }
  function standingsCard(db) {
    return `<div class="card"><div class="card-h"><h2>${icon('list')} Standings</h2><a href="/standings">Full table ${icon('arrow')}</a></div>${standingsRows(db)}</div>`;
  }
  app.get('/standings', (req, res) => {
    const db = load();
    if (!four(db)) return res.redirect('/stats/team');
    res.send(layout(req, 'Standings', pageHead(season, 'Standings', 'Regular season, bowl days included. All four teams make the <a href="/playoffs">Playoffs</a>.') + `<div class="wrap"><div class="card">${standingsRows(db, { tags: true })}</div>
      <div class="card"><div class="card-h"><h2>The full table</h2></div>${standingsTable(db, { tags: false })}</div></div>`));
  });

  // ---------- bracket drawing ----------
  const sideHtml = (db, s, g, k) => {
    const t = s.id && db.teams[s.id];
    const score = g && isFinal(g) ? (k ? g.awayScore : g.homeScore) : '';
    const won = g && isFinal(g) && L.winnerOf(g) === s.id;
    return t ? `<div class="bk-side ${won ? 'won' : ''}" style="border-left:3px solid ${esc(t.color)};padding-left:10px">${s.seed ? `<small>#${s.seed}</small> ` : ''}${tl(t)} <b>${score}</b></div>` : `<div class="bk-side tbd muted">${esc(s.label || 'To be decided')}</div>`;
  };
  const nodeHtml = (db, n) => {
    const g = n.game;
    const when = g ? `${esc(shortDate(g.date))} · ${time12(g.time)} · ${esc(L.fieldName(g))}` : '';
    return `<div class="card bk-node ${n.node.ifNeeded ? 'bk-if' : ''}"><div class="card-h"><h3>${esc(n.node.name)}</h3>${g ? `<a href="/games/${esc(g.id)}">${esc(g.status === 'final' ? 'Final' : 'Game')} ${icon('arrow')}</a>` : ''}</div>
      ${sideHtml(db, n.sides[0], g, 0)}${sideHtml(db, n.sides[1], g, 1)}${when ? `<p class="muted sm">${when}</p>` : ''}</div>`;
  };
  function bracketHtml(db, bv) {
    const days = [['Day 1', 0], ['Day 2', 1], ['Day 3', 2]];
    const dates = (db.league && db.league.playoffDays) || L.PLAYOFF_DAYS || [];
    return days.map(([name, k]) => {
      const nodes = bv.nodes.filter((n) => n.node.day === k && (!n.node.ifNeeded || bv.ifNeeded || n.game));
      const ifNote = k === 2 && !bv.ifNeeded && !nodes.some((n) => n.node.ifNeeded) ? '<p class="muted sm">If the team that came through the losers bracket wins the Super Bowl, one more game is played the same day: "if necessary".</p>' : '';
      return `<section class="day"><h3>${name}${dates[k] ? ` <small>${esc(longDate(dates[k]).replace(/, \d{4}$/, ''))}</small>` : ''}</h3><div class="grid-cards">${nodes.map((n) => nodeHtml(db, n)).join('')}</div>${ifNote}</section>`;
    }).join('');
  }
  const champHtml = (db, bv) => {
    const c = bv.champion && db.teams[bv.champion];
    return c ? `<div class="card champ" style="--a:${esc(c.color)}">${logo(c, 88)}<div><div class="kicker">Super Bowl Champions</div><h2>${esc(c.name)}</h2></div></div>` : '';
  };

  // ---------- /playoffs ----------
  app.get('/playoffs', (req, res) => {
    const db = load();
    if (!four(db)) { const b = (db.bowls || [])[0]; return res.redirect(b ? `/playoffs/${b.slug}` : '/'); }
    const bv = L.bracketView(db), rows = L.standings(db);
    const left = rows.reduce((s, r) => s + r.rem, 0) / 2;
    const over = L.regularSeasonOver(db, today());
    const proj = bv.projected;
    const seedList = bv.seeds.map((id, i) => `<li><b>#${i + 1}</b> ${tl(db.teams[id])}</li>`).join('');
    res.send(layout(req, 'Playoff picture', pageHead(season, 'Playoff picture', 'All four teams make the Playoffs: double elimination, May 18 to 20. The Super Bowl is the last game of the season.') + `<div class="wrap">
      ${champHtml(db, bv)}
      <div class="card" id="standings"><div class="card-h"><h2>Standings</h2><span class="muted sm">${over ? 'Regular season over' : `About ${Math.round(left)} game${Math.round(left) === 1 ? '' : 's'} left`}</span></div>${standingsRows(db, { tags: true })}<details class="more-tbl"><summary>Full table</summary>${standingsTable(db, { tags: false })}</details></div>
      <div class="card"><div class="card-h"><h2>${proj ? 'If the season ended today' : 'Playoff seeds'}</h2></div><ol class="plain">${seedList}</ol>
        <p class="muted sm">Day 1 is #1 v #4 and #2 v #3. Day 2: the winners meet, and the two losers play (that loser is out). Day 3: the losers final, then the Super Bowl. A team has to lose twice to be out.</p></div>
      <div class="sec-h"><h2>${proj ? 'Projected bracket' : 'The bracket'}</h2></div>
      ${bracketHtml(db, bv)}
      <div id="odds">${h.extras ? h.extras.oddsCard(db) : ''}</div>
      <p class="muted sm">Bowl days are regular games: ${(db.bowls || []).filter((b) => !b.playoff).map((b) => `<a href="/playoffs/${esc(b.slug)}">${esc(b.name)}</a>`).join(' · ')}</p>
    </div>`));
  });

  // ---------- bowl days (two games each) and the Super Bowl ----------
  app.get('/playoffs/:slug', (req, res) => {
    const db = load();
    if (!four(db)) return nf(res, req);
    const b = (db.bowls || []).find((x) => x.slug === req.params.slug && x.era !== 'two-team');
    if (!b) return ((db.archive && db.archive.bowls) || []).some((x) => x.slug === req.params.slug) ? res.redirect(`/archive/bowl/${encodeURIComponent(req.params.slug)}`) : nf(res, req);
    const games = L.currentGames(db).filter((g) => g.bowl === b.slug).sort((x, y) => `${x.date} ${x.time}`.localeCompare(`${y.date} ${y.time}`));
    const date = (games[0] && games[0].date) || b.date;
    const bv = b.playoff ? L.bracketView(db) : null;
    const sbGames = b.playoff ? L.currentGames(db).filter((g) => g.type === 'playoff' && g.bracket && ['LF', 'SB', 'IF'].includes(g.bracket)) : [];
    const list = b.playoff ? sbGames : games;
    const open = list.some((g) => pk.isOpen(db, g, TZ));
    res.send(layout(req, b.name, pageHead(b.playoff ? 'The Playoffs' : 'Bowl day', b.name, `${date ? esc(longDate(date)) : 'Date TBD'}${b.why ? ' · ' + esc(b.why) : ''}`) + `<div class="wrap">
      ${b.playoff ? champHtml(db, bv) : '<p class="muted" style="margin-top:0">A bowl day is a regular-season day with a name: both games count in the standings.</p>'}
      <section class="day"><div class="gc-pair">${list.map((g) => gameCard(db, g, { big: true, noDate: true, noBowl: true })).join('') || '<div class="card"><p class="muted" style="margin:0">The games for this day are not set yet.</p></div>'}</div></section>
      ${open ? `<p><a class="btn" href="/pickem">${icon('coin')} Make picks for ${esc(b.name)}</a></p>` : ''}
      ${b.playoff ? `<p><a href="/playoffs">See the full bracket ${icon('arrow')}</a></p>` : `<div class="card"><div class="card-h"><h2>Standings</h2><a href="/standings">Full table ${icon('arrow')}</a></div>${standingsRows(db)}</div>`}
      <div class="card"><div class="card-h"><h2>All bowl days</h2></div><ol class="road">${(db.bowls || []).filter((x) => x.era !== 'two-team').map((x) => `<li class="${x.slug === b.slug ? 'cur' : ''}"><a href="/playoffs/${esc(x.slug)}"><span class="road-dot"></span><div><b>${esc(x.name)}</b><small>${esc(x.date ? shortDate(x.date) : 'Date TBD')}</small></div></a></li>`).join('')}</ol></div>
    </div>`));
  });

  // ---------- team stats: four teams side by side ----------
  app.get('/stats/team', (req, res, next) => {
    const db = load();
    if (!four(db)) return next();
    const teams = L.liveTeams(db), st = Object.fromEntries(teams.map((t) => [t.id, teamStats(db, t.id)]));
    const per = (n, gp) => (gp ? +(n / gp).toFixed(1) : 0);
    // [label, value fn, lower is better]
    const cats = [['Wins', (s) => s.w], ['Points scored', (s) => s.pf], ['Points / game', (s) => per(s.pf, s.gp)], ['Points allowed', (s) => s.pa, true], ['Touchdowns', (s) => s.td],
      ['Interceptions', (s) => s.int], ['INTs thrown', (s) => s.intThrown, true], ['Point differential', (s) => s.diff], ['Playoff wins', (s) => s.pw]];
    const cell = (cat, t) => { const v = cat[1](st[t.id]), vals = teams.map((x) => cat[1](st[x.id])), best = cat[2] ? Math.min(...vals) : Math.max(...vals); return `<td>${v === best && vals.some((x) => x !== best) ? `<b>${v}</b>` : v}</td>`; };
    res.send(layout(req, 'Team Stats', pageHead(season, 'Team Stats', 'The four teams. Regular season, bowl days and Playoffs; exhibitions are not counted.') + `<div class="wrap">
      <div class="card"><div class="card-h"><h2>Compare</h2></div><div class="scroll"><table class="tbl"><thead><tr><th class="l">Stat</th>${teams.map((t) => `<th>${logo(t, 26)}<br>${esc(t.abbr)}</th>`).join('')}</tr></thead><tbody>
        ${cats.map((c) => `<tr><td class="l">${c[0]}</td>${teams.map((t) => cell(c, t)).join('')}</tr>`).join('')}
      </tbody></table></div><p class="muted sm">The leader in each row is in bold. Fewer is better for points allowed and INTs thrown.</p></div>
      <div class="card"><div class="card-h"><h2>Full Table</h2></div><div class="scroll"><table class="tbl"><thead><tr><th class="l">Team</th><th>GP</th><th>W</th><th>L</th><th>T</th><th>PCT</th><th>PF</th><th>PA</th><th>DIFF</th><th>TD</th><th>INT</th><th>Playoff</th><th>Exh</th><th>Strk</th></tr></thead><tbody>
      ${teams.map((t) => { const s = st[t.id]; return `<tr><td class="l">${tl(t)}</td><td>${s.gp}</td><td>${s.w}</td><td>${s.l}</td><td>${s.t}</td><td>${s.pct}</td><td>${s.pf}</td><td>${s.pa}</td><td>${sgn(s.diff)}</td><td>${s.td}</td><td>${s.int}</td><td>${s.pw}-${s.pl}</td><td>${s.exW}-${s.exL}</td><td>${esc(s.streak || '–')}</td></tr>`; }).join('')}
      </tbody></table></div><p class="muted sm">Records start at 0-0 with the 4-team league. The first half of the season (Pineapples and KTCS) is in the <a href="/archive">Archive</a>; player stats count both halves.</p></div>
    </div>`));
  });

  // ---------- head-to-head matrix ----------
  app.get('/history', (req, res, next) => {
    const db = load();
    if (!four(db)) return next();
    const teams = L.liveTeams(db);
    const games = L.currentGames(db).filter((g) => isFinal(g) && g.type !== 'exhibition').sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`));
    const series = (a, b) => { const gs = games.filter((g) => (g.home === a.id && g.away === b.id) || (g.home === b.id && g.away === a.id)); return { gs, w: gs.filter((g) => L.winnerOf(g) === a.id).length, l: gs.filter((g) => L.winnerOf(g) === b.id).length, t: gs.filter((g) => !L.winnerOf(g)).length }; };
    const margin = (g) => Math.abs(g.homeScore - g.awayScore), tot = (g) => g.homeScore + g.awayScore;
    const gline = (g) => (g ? `<a href="/games/${esc(g.id)}">${esc(db.teams[L.winnerOf(g) || g.home].abbr)} ${Math.max(g.homeScore, g.awayScore)}–${Math.min(g.homeScore, g.awayScore)} · ${esc(shortDate(g.date))}</a>` : '–');
    const by = (fn) => [...games].sort(fn)[0];
    const pairs = [];
    for (let i = 0; i < teams.length; i++) for (let j = i + 1; j < teams.length; j++) pairs.push([teams[i], teams[j], series(teams[i], teams[j])]);
    res.send(layout(req, 'Head-to-Head', pageHead('4-team league', 'Head-to-Head', 'How every team has done against every other team.') + `<div class="wrap">
      <div class="card"><div class="card-h"><h2>Matrix</h2></div><div class="scroll"><table class="tbl h2h-matrix"><thead><tr><th class="l">Row team v</th>${teams.map((t) => `<th>${logo(t, 26)}<br>${esc(t.abbr)}</th>`).join('')}</tr></thead><tbody>
      ${teams.map((a) => `<tr><td class="l">${tl(a)}</td>${teams.map((b) => { if (a.id === b.id) return '<td class="muted">–</td>'; const s = series(a, b); return `<td><a href="/h2h/${esc(a.id)}/${esc(b.id)}">${s.w}-${s.l}${s.t ? '-' + s.t : ''}</a></td>`; }).join('')}</tr>`).join('')}
      </tbody></table></div><p class="muted sm">Wins-losses of the row team against the column team. Regular season, bowl days and Playoffs.</p></div>
      <div class="rec-grid">
        <div class="card"><small>Biggest win</small><b>${gline(games.length ? by((x, y) => margin(y) - margin(x)) : null)}</b></div>
        <div class="card"><small>Highest scoring</small><b>${gline(games.length ? by((x, y) => tot(y) - tot(x)) : null)}</b></div>
        <div class="card"><small>Lowest scoring</small><b>${gline(games.length ? by((x, y) => tot(x) - tot(y)) : null)}</b></div>
        <div class="card"><small>Games played</small><b>${games.length}</b></div>
      </div>
      <div class="card"><div class="card-h"><h2>Series</h2></div><div class="scroll"><table class="tbl"><thead><tr><th class="l">Matchup</th><th>Series</th><th>Games</th></tr></thead><tbody>
        ${pairs.map(([a, b, s]) => `<tr><td class="l">${tl(a)} v ${tl(b)}</td><td><a href="/h2h/${esc(a.id)}/${esc(b.id)}">${s.w}-${s.l}${s.t ? '-' + s.t : ''}</a></td><td class="l">${s.gs.length ? s.gs.slice(-6).reverse().map((g) => `<a href="/games/${esc(g.id)}">${esc(shortDate(g.date))}</a>`).join(', ') : '<span class="muted">Not played yet</span>'}</td></tr>`).join('')}
      </tbody></table></div></div>
      <div class="card"><div class="card-h"><h2>Every result</h2></div>${games.length ? `<div class="scroll"><table class="tbl"><thead><tr><th class="l">Date</th><th class="l">Game</th><th class="l">Home</th><th class="l">Away</th><th class="l">Winner</th></tr></thead><tbody>
        ${[...games].reverse().map((g) => { const w = L.winnerOf(g), lbl = h.gameLabel(db, g); return `<tr><td class="l"><a href="/games/${esc(g.id)}">${esc(shortDate(g.date))}</a></td><td class="l">${lbl ? `<span class="tag ${esc(g.type)}">${esc(lbl)}</span>` : 'Regular season'}</td><td class="l">${esc(db.teams[g.home].abbr)} <b>${esc(h.scoreOf(g, 'home'))}</b></td><td class="l">${esc(db.teams[g.away].abbr)} <b>${esc(h.scoreOf(g, 'away'))}</b></td><td class="l">${w ? esc(db.teams[w].name) : 'Tie'}</td></tr>`; }).join('')}
        </tbody></table></div>` : '<p class="muted">No games played yet.</p>'}</div>
      <p class="muted sm">The old Pineapples v KTCS series is in the <a href="/archive">Archive</a>.</p>
    </div>`));
  });

  // ---------- the Archive: the 2-team half of the season ----------
  app.get('/archive', (req, res) => {
    const db = load();
    const old = Object.values(db.teams).filter((t) => t.archived);
    const games = L.archivedGames(db).filter((g) => g.status !== 'postponed' || !g.cancelled).sort((a, b) => `${b.date || ''} ${b.time || ''}`.localeCompare(`${a.date || ''} ${a.time || ''}`));
    const finals = games.filter(isFinal);
    const bowls = ((db.archive && db.archive.bowls) || []).filter((b) => finals.some((g) => g.archBowl === b.slug)); // the old bowls that were played
    const [A, B] = old;
    const real = finals.filter((g) => g.type !== 'exhibition');
    const wins = (t) => real.filter((g) => L.winnerOf(g) === t.id).length;
    res.send(layout(req, 'Archive', pageHead('Archive', 'The 2-team league', 'The first half of the season: the Pineapples and KTCS. Everything here is final and read-only; player stats from this time still count.') + `<div class="wrap">
      ${old.length ? `<div class="card"><div class="card-h"><h2>Final standings</h2></div><div class="scroll"><table class="tbl"><thead><tr><th class="l">Team</th><th>GP</th><th>W</th><th>L</th><th>T</th><th>PCT</th><th>PF</th><th>PA</th><th>Bowl</th></tr></thead><tbody>
        ${old.map((t) => ({ t, s: teamStats(db, t.id) })).sort((x, y) => y.s.w - x.s.w || y.s.diff - x.s.diff).map(({ t, s }) => `<tr><td class="l">${tl(t)}</td><td>${s.gp}</td><td>${s.w}</td><td>${s.l}</td><td>${s.t}</td><td>${s.pct}</td><td>${s.pf}</td><td>${s.pa}</td><td>${s.pw}-${s.pl}</td></tr>`).join('')}
        </tbody></table></div>${A && B ? `<p class="muted sm">Series: ${esc(A.name)} ${wins(A)}, ${esc(B.name)} ${wins(B)}${real.length - wins(A) - wins(B) ? `, ${real.length - wins(A) - wins(B)} tied` : ''}.</p>` : ''}</div>
      <div class="card"><div class="card-h"><h2>Teams</h2></div><div class="links">${old.map((t) => `<a href="/teams/${esc(t.id)}">${logo(t, 28)} ${esc(h.teamFull(t))} (roster as it was)</a>`).join(' ')}</div></div>` : '<div class="card"><p class="muted">Nothing is archived yet: the league is still on the first (2-team) format.</p></div>'}
      ${bowls.length ? `<div class="card"><div class="card-h"><h2>Old bowls</h2></div><ol class="road">${bowls.map((b) => { const g = db.games.find((x) => x.archBowl === b.slug); const w = g && L.winnerOf(g); return `<li class="${g && isFinal(g) ? 'done' : ''}"><a href="${g ? '/games/' + esc(g.id) : '#'}"><span class="road-dot"></span><div><b>${esc(b.name)}</b><small>${esc(g && g.date ? shortDate(g.date) : 'Date TBD')}${g && isFinal(g) ? ` · ${esc(h.scoreOf(g, 'home'))}–${esc(h.scoreOf(g, 'away'))}` : ''}</small></div>${w ? `<span class="road-w">${logo(db.teams[w], 22)} ${esc(db.teams[w].abbr)}</span>` : ''}</a></li>`; }).join('')}</ol></div>` : ''}
      <div class="card"><div class="card-h"><h2>All old games</h2><span class="muted sm">${finals.length} played</span></div>
        <div class="grid-cards">${finals.map((g) => gameCard(db, g)).join('') || '<p class="muted">No old games.</p>'}</div></div>
    </div>`));
  });
  // Old bowl links (the old /playoffs/<slug> addresses) land on the archived game.
  app.get('/archive/bowl/:slug', (req, res) => {
    const db = load(), g = db.games.find((x) => x.archBowl === req.params.slug);
    return g ? res.redirect(`/games/${g.id}`) : nf(res, req);
  });

  // ---------- admin: league & schedule ----------
  const slideBox = (db, preview) => {
    const sl = (db.league && db.league.slides) || [];
    return `<div class="card"><div class="card-h"><h2>Slide schedule</h2></div>
      <p class="muted sm">Cancel a school day (snow day, assembly...): every scheduled 4-team game from that date on moves to the next school day, keeping its order, time and field. The day is marked off. Games that would slide past the last regular-season day (${esc(db.league.regEnd || L.REG_END)}) are cancelled, because the Playoffs start the next day.</p>
      <form method="post" class="form"><input type="hidden" name="do" value="preview"><div class="fgrid"><label>Cancelled day<input type="date" name="date" value="${esc((preview && preview.from) || today())}" required></label></div><div class="actions"><button class="btn ghost">Preview</button></div></form>
      ${preview ? (preview.ok ? `<div class="card"><p><b>${preview.moved}</b> game${preview.moved === 1 ? '' : 's'} on ${preview.plan.length} day${preview.plan.length === 1 ? '' : 's'} would move${preview.dropped ? `, and <b>${preview.dropped}</b> would be cancelled at the end of the season` : ''}.</p>
        <div class="scroll"><table class="tbl"><thead><tr><th class="l">From</th><th class="l">To</th><th>Games</th></tr></thead><tbody>${preview.plan.slice(0, 12).map((p) => `<tr><td class="l">${esc(shortDate(p.from))}</td><td class="l">${esc(shortDate(p.to))}</td><td>${p.games.length}</td></tr>`).join('')}${preview.plan.length > 12 ? `<tr><td class="l muted" colspan="3">...and ${preview.plan.length - 12} more days</td></tr>` : ''}</tbody></table></div>
        <form method="post" class="form" onsubmit="return confirm('Slide the schedule back one school day from ${esc(preview.from)}?')"><input type="hidden" name="do" value="apply"><input type="hidden" name="date" value="${esc(preview.from)}"><div class="actions"><button class="btn">Slide the schedule</button></div></form></div>` : `<p class="err">${esc(preview.why)}</p>`) : ''}
      ${sl.length ? `<p class="muted sm">Slid so far: ${sl.map((x) => `${esc(shortDate(x.date))} (${x.moved} moved${x.dropped ? `, ${x.dropped} cut` : ''})`).join(' · ')}</p>` : ''}</div>`;
  };
  const playoffBox = (db) => {
    const po = (db.league && db.league.playoffs) || {};
    return `<div class="card"><div class="card-h"><h2>Playoffs</h2></div><p class="muted sm">The bracket builds itself: seeds when the regular season is over (every regular game final, or ${esc(db.league.regEnd || L.REG_END)} passed), later rounds as results come in. A tied playoff game has to be fixed before the bracket can go on.</p>
      <p>${po.seeds ? `Seeds: ${po.seeds.map((id, i) => `#${i + 1} ${esc(db.teams[id].abbr)}`).join(', ')}.` : 'Not seeded yet.'} ${po.champion ? `Champion: <b>${esc(db.teams[po.champion].name)}</b>.` : ''} <a href="/playoffs">Playoff picture ${icon('arrow')}</a></p></div>`;
  };
  app.get('/admin/league', requireAdmin, (req, res) => {
    const db = load();
    res.send(layout(req, 'League', pageHead('Admin', 'League & schedule') + `<div class="wrap">${adminNav('/admin/league')}${req.query.saved ? '<p class="ok">Saved.</p>' : ''}
      ${four(db) ? slideBox(db, null) + playoffBox(db) : '<div class="card"><p class="muted">The league is not on the 4-team format yet. Use the 4-team switch first.</p></div>'}</div>`, { ticker: false }));
  });
  app.post('/admin/league', requireAdmin, async (req, res) => {
    const db = load();
    const date = String((req.body && req.body.date) || '');
    if ((req.body && req.body.do) === 'apply') {
      const r = L.slideSchedule(db, date, { apply: true });
      if (r.ok) { L.syncPlayoffsNow(db); await save(); return res.redirect('/admin/league?saved=1'); }
      return res.send(layout(req, 'League', pageHead('Admin', 'League & schedule') + `<div class="wrap">${adminNav('/admin/league')}${slideBox(db, r)}</div>`, { ticker: false }));
    }
    const r = L.slideSchedule(db, date, { apply: false });
    res.send(layout(req, 'League', pageHead('Admin', 'League & schedule') + `<div class="wrap">${adminNav('/admin/league')}${slideBox(db, r)}${playoffBox(db)}</div>`, { ticker: false }));
  });

  return { standingsCard, standingsRows, standingsTable, bracketHtml };
};
