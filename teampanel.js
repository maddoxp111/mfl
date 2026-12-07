// The team panel (/team): what a team's captain and rep do for their own team. Functional pages with the site's plain styling.
//
//   Scoring    caps and reps of BOTH teams in a game can score it. The first save starts a one-hour window (g.scoredAt, g.lockAt,
//              g.scoreLog) in which either team's captain or rep can edit; after that only the commissioner can (admin game
//              editor). The other team can flag a score as disputed (g.dispute): it shows on the admin dashboard. Coins and
//              picks on a game wait for lockAt (settle.js).
//   Trades     2 to 4 teams per offer (db.tradeOffers): players and first/last plays, proposed by a captain or a rep, accepted by
//              the captain of every other team, with a chat and counter-offers on each. Accepting moves everything and logs
//              Transactions; the commissioner can reverse one (Admin > Transactions).
//   Manage     the captain: name, logo, colors, the rep, signings and releases, announcement; plus the team schedule and
//              depth chart.
const L = require('./league');
const TR = require('./teamroles');
const S = require('./settle');

const MIN_ROSTER = 3, MAX_ROSTER = 6; // players on a team after any trade, signing or release
const WINDOW_MS = 60 * 60 * 1000; // how long both teams can edit a score after its first save
const TRADE_DEADLINE = L.addDay(L.REG_END, -7); // one week before the regular season ends: 2027-05-10, last day to trade
const MAX_TEAMS = 4;
const POS = [['QB', 'Quarterback'], ['RB', 'Running back'], ['WR', 'Wide receiver'], ['TE', 'Tight end'], ['UTIL', 'Utility'], ['OL', 'Lineman']];

module.exports = function (app, h) {
  const { load, save, esc, icon, layout, pageHead, currentUser, logo, avatar, today, TZ, requireAdmin, shortDate, time12, gameForm, readGame,
    statusBadge, gameLabel, slug, playsLeft, grantedPlays, intIn, tagName, playerUrl, shrinkLogos, LOGO_UPLOAD_SCRIPT, listDocs, pk, STATS, PENALTIES } = h;
  const arr = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);
  const lc = TR.lc;
  const nowIso = () => new Date().toISOString();
  const when = (iso) => new Date(iso).toLocaleString('en-US', { timeZone: TZ, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const clock = (iso) => new Date(iso).toLocaleString('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' });
  let chain = Promise.resolve(); // one change at a time: two accepts can't move the same player twice
  const locked = (fn) => (chain = chain.then(fn, fn));
  const safe = (fn) => (req, res, next) => Promise.resolve().then(() => fn(req, res, next)).catch(next);
  const draftTag = (name) => { const i = L.DRAFT.findIndex((x) => x.toLowerCase() === String(name).toLowerCase()); return i < 0 ? '' : `Rd ${Math.floor(i / 4) + 1}`; };
  const nameOf = (t, pid) => ((t && t.roster.find((p) => p.id === pid)) || {}).name || '';
  const liveById = (db, id) => L.liveTeams(db).find((t) => t.id === id) || null;

  // ---------- page shell ----------
  const TABS = [['/team', 'Overview'], ['/team/today', "Who's playing"], ['/team/score', 'Score games'], ['/team/trades', 'Trades'], ['/team/manage', 'Manage team'], ['/team/depth', 'Depth chart'], ['/team/schedule', 'Schedule'], ['/team/help', 'How it works']];
  const MSGS = { saved: 'Saved ✓', sent: 'Trade offer sent ✓', accepted: 'Accepted ✓', done: 'Trade done. The players and plays have moved ✓', rejected: 'Offer rejected.', cancelled: 'Offer cancelled.', countered: 'Counter-offer sent ✓', disputed: 'Flagged. The commissioner will look at it.', unplayed: 'Thanks. The commissioner has been told the game was not played.', rep: 'Your new rep is set ✓', signed: 'Player signed ✓', released: 'Player released ✓' };
  const toast = (req) => (MSGS[req.query.msg] ? `<div class="toast">${esc(MSGS[req.query.msg])}</div>` : '') + (req.query.err ? `<div class="toast bad">${esc(String(req.query.err).slice(0, 300))}</div>` : '');
  function page(req, c, title, sub, body, tab) {
    const rep = c.team.needsRep ? `<div class="card"><p><b>${esc(c.team.name)} needs a new rep.</b> ${c.role === 'captain' ? `Name one now: <a href="/team/manage#rep">Manage team</a>. Until you do, the team can't accept trades.` : 'Your captain has to name one.'}</p></div>` : '';
    return layout(req, title, pageHead(`${c.team.name} · ${{ captain: 'Captain', rep: 'Rep' }[c.role] || 'Helper'}`, title, sub) + `<div class="wrap"><div class="seg sec-nav">${TABS.map(([hr, n]) => `<a class="${tab === hr ? 'on' : ''}" href="${hr}">${n}</a>`).join('')}</div>${toast(req)}${rep}${body}</div>`, { ticker: false });
  }
  // The signed-in captain or rep, or a redirect / 403 page (returns null).
  function ctx(req, res) {
    const name = currentUser(req);
    if (!name) { res.redirect('/pickem/login?next=' + encodeURIComponent(req.originalUrl)); return null; }
    const db = load(), st = TR.staffOf(db, name);
    if (!st) {
      res.status(403).send(layout(req, 'My team', pageHead('My team', 'Not a captain or rep') + '<div class="wrap"><div class="card"><p>Only a team\'s captain and rep can use the team panel. The commissioner links accounts to teams on the admin Captains &amp; reps page.</p></div></div>', { ticker: false }));
      return null;
    }
    return { db, name, team: st.team, role: st.role };
  }
  const back = (res, path, kind, v) => res.redirect(`${path}${path.includes('?') ? '&' : '?'}${kind}=${encodeURIComponent(v)}`);

  // ---------- overview ----------
  app.get('/team', safe((req, res) => {
    const c = ctx(req, res); if (!c) return;
    const { db, team: t } = c, td = today();
    const mine = db.games.filter((g) => g.era === 'four-team' && (g.home === t.id || g.away === t.id) && g.status !== 'postponed');
    const toScore = mine.filter((g) => g.date <= td && scoreState(g).open && g.status !== 'final').sort((a, b) => a.date.localeCompare(b.date)).slice(-3);
    const next = mine.filter((g) => g.date >= td && g.status === 'scheduled').sort((a, b) => a.date.localeCompare(b.date)).slice(0, 3);
    const offers = (db.tradeOffers || []).filter((o) => o.status === 'open' && o.teams.includes(t.id));
    const waiting = offers.filter((o) => !o.accepts[t.id]);
    const left = playsLeft(db, t.id), gr = grantedPlays(t);
    const game = (g) => { const o = db.teams[g.home === t.id ? g.away : g.home]; return `<a class="score-g" href="/team/score/${esc(g.id)}"><span class="sg-d">${esc(shortDate(g.date))}<small>${esc(time12(g.time))}</small></span><span class="sg-m">${g.home === t.id ? 'vs' : 'at'} ${esc(o.name)}<small>${esc(L.fieldName(g))}</small></span><span class="sg-r">${statusBadge(g)}</span><span class="btn sm">Score</span></a>`; };
    res.send(page(req, c, 'My team', c.role === 'helper' ? `You help run the ${esc(t.name)}, with the same access as the rep.` : `You are the ${c.role} of the ${esc(t.name)}.`, `
      <div class="card"><div class="card-h"><h2>${logo(t, 26)} ${esc(t.name)}</h2><a class="btn sm ghost" href="/teams/${esc(t.id)}">Public page ${icon('arrow')}</a></div>
        <p>Captain: <b>${esc(nameOf(t, t.captainPid) || t.captain || '–')}</b> · Rep: <b>${esc(nameOf(t, t.repPid) || '–')}</b> · ${t.roster.length} players (${MIN_ROSTER} to ${MAX_ROSTER})${gr.first || gr.last ? ` · ${Math.max(0, left.first)} first and ${Math.max(0, left.last)} last plays left` : ''}</p></div>
      ${toScore.length ? `<div class="card score-list"><div class="card-h"><h2>Games to score</h2></div>${toScore.map(game).join('')}</div>` : ''}
      ${waiting.length ? `<div class="card"><div class="card-h"><h2>Trade offers ${c.role === 'captain' ? 'waiting for you' : 'waiting for your captain'}</h2></div>${waiting.map((o) => `<p><a href="/team/trades/${o.id}">Offer #${o.id}</a>: ${esc(o.teams.map((id) => db.teams[id].abbr).join(' · '))}</p>`).join('')}</div>` : ''}
      <div class="card"><div class="card-h"><h2>Coming up</h2><a href="/team/schedule">Full schedule ${icon('arrow')}</a></div>${next.map((g) => { const o = db.teams[g.home === t.id ? g.away : g.home]; return `<p>${esc(shortDate(g.date))} · ${esc(time12(g.time))} · ${g.home === t.id ? 'vs' : 'at'} <b>${esc(o.name)}</b> · ${esc(L.fieldName(g))}</p>`; }).join('') || '<p class="muted">Nothing scheduled.</p>'}</div>
      <div class="card"><p class="muted sm">${icon('swap')} Trades close after ${esc(shortDate(TRADE_DEADLINE))}. <a href="/trade-rules">Trade rules</a></p></div>`, '/team'));
  }));

  // ---------- scoring ----------
  // Whether the teams can still edit this game's score: not yet scored (open once the day comes), inside the hour after the first
  // save, or closed (an hour has passed, or the commissioner scored it).
  function scoreState(g, now = Date.now()) {
    if (g.era !== 'four-team' || g.status === 'postponed') return { open: false, why: 'This game can\'t be scored here.' };
    if (g.lockAt) {
      const left = Date.parse(g.lockAt) - now;
      return left > 0 ? { open: true, left, why: '' } : { open: false, locked: true, why: 'The hour is up. Only the commissioner can change this score now.' };
    }
    if (g.status === 'final') return { open: false, locked: true, why: 'The commissioner scored this game. Only the commissioner can change it.' };
    if (g.date && g.date > today()) return { open: false, why: 'This game is not until ' + shortDate(g.date) + '.' };
    return { open: true, left: null, why: '' };
  }
  const minutes = (ms) => Math.max(1, Math.ceil(ms / 60000));
  const snap = (db, g) => ({ status: g.status, score: `${db.teams[g.home]?.abbr || g.home} ${g.homeScore ?? '–'}–${g.awayScore ?? '–'} ${db.teams[g.away]?.abbr || g.away}`, plays: (g.events || []).length, out: (g.out || []).length });
  // A game this account's team plays in (or null with the reason).
  function myGame(db, c, id) { const g = db.games.find((x) => x.id === id); return g && (g.home === c.team.id || g.away === c.team.id) ? g : null; }

  app.get('/team/score', safe((req, res) => {
    const c = ctx(req, res); if (!c) return;
    const { db, team: t } = c, td = today();
    const games = db.games.filter((g) => g.era === 'four-team' && (g.home === t.id || g.away === t.id) && g.status !== 'postponed' && g.date && g.date >= L.addDay(td, -21) && g.date <= L.addDay(td, 7)).sort((a, b) => a.date.localeCompare(b.date));
    const now = games.filter((g) => g.date === td && scoreState(g).open && !g.lockAt); // today's game, not posted yet: open it straight away
    if (now.length === 1 && req.query.all == null && !req.query.err) return res.redirect(`/team/score/${now[0].id}`);
    const row = (g) => {
      const st = scoreState(g), o = db.teams[g.home === t.id ? g.away : g.home];
      const act = st.open ? `${g.lockAt ? `Edit · ${minutes(st.left)} min left` : 'Score'}` : st.locked ? 'Locked' : 'Not yet';
      return `<a class="score-g ${g.date === td ? 'today' : ''}" href="/team/score/${esc(g.id)}"><span class="sg-d">${esc(shortDate(g.date))}<small>${g.date === td ? 'Today' : esc(time12(g.time))}</small></span><span class="sg-m">${g.home === t.id ? 'vs' : 'at'} ${esc(o.name)}<small>${esc(L.fieldName(g))}${g.dispute && g.dispute.open ? ' · disputed' : ''}</small></span><span class="sg-r">${g.status === 'final' ? `<b>${g.homeScore}–${g.awayScore}</b>` : statusBadge(g)}</span><span class="btn sm ${st.open ? '' : 'ghost'}">${act}</span></a>`;
    };
    res.send(page(req, c, 'Score games', 'Enter the result, the plays and who did not play. The captain or rep of either team can score a game.', `
      <div class="card score-list">${games.map(row).join('') || '<p class="empty">No games in the last three weeks or the next week.</p>'}</div>
      <div class="card"><p class="muted sm">The first save starts a one-hour window: until it ends, the captain and rep of both teams can edit the score. After that only the commissioner can. Picks and coins on a game wait until its window ends. If you think the score is wrong, open the game and flag it as disputed.</p></div>`, '/team/score'));
  }));

  // ---------- the quick score sheet (phone first) ----------
  // Tap a player to add his touchdown: the score adds itself up (7 a TD, 8 with a good 2-point try, 6 with a missed one), then one
  // button posts it. Interceptions the same way; other plays and who didn't play are optional. The order of plays isn't asked
  // for. Posts the same fields as the admin game editor, so readGame (server.js) reads it.
  const OTHER = () => Object.entries(STATS).map(([k, st]) => [k, st.label, st.who]);
  function nameSel(tm, name, cur, first, extraCls = '') {
    const names = tm.roster.map((p) => p.name), extra = cur && !names.some((n) => n.toLowerCase() === cur.toLowerCase()) ? [cur] : [];
    return `<select name="${name}" class="qs-sel ${extraCls}">${first ? `<option value="">${esc(first)}</option>` : ''}${[...names, ...extra].map((n) => `<option value="${esc(n)}" ${cur && n.toLowerCase() === cur.toLowerCase() ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>`;
  }
  function qsRow(db, g, e) {
    const tm = db.teams[e.team], opp = db.teams[e.team === g.home ? g.away : g.home], type = e.type;
    const p = tm.roster.find((x) => x.name.toLowerCase() === String(e.player || '').toLowerCase());
    const who = p ? `${avatar(tm, p, 34)}<b>${esc(p.name)}</b>` : `<span class="av" style="width:34px;height:34px;background:var(--card2)">?</span><b>${esc(e.player || 'Not sure who')}</b>`;
    const hid = (n, v) => `<input type="hidden" name="${n}" value="${esc(v || '')}">`;
    const st = STATS[type];
    let extra = '', two = hid('ev_two', '') + hid('ev_twoby', '') + hid('ev_twopass', '');
    if (type === 'TD') {
      extra = `<label class="qs-f"><span>Thrown by</span>${nameSel(tm, 'ev_passer', e.passer, 'Run (no pass)')}</label>`;
      const tv = e.two === 'good' || e.two === 'fail' ? e.two : '';
      two = `<div class="qs-two" role="group" aria-label="2-point try">${[['', '7', 'No try'], ['good', '8', '2 good'], ['fail', '6', '2 missed']].map(([v, pts, n]) => `<button type="button" class="${v === tv ? 'on' : ''}" data-two="${v}"><b>${pts}</b>${n}</button>`).join('')}</div>${hid('ev_two', tv)}
        <div class="qs-2by" ${tv === 'good' ? '' : 'hidden'}><label class="qs-f"><span>2 pts by</span>${nameSel(tm, 'ev_twoby', e.twoBy, 'Not sure')}</label><label class="qs-f"><span>2 pts thrown by</span>${nameSel(tm, 'ev_twopass', e.twoPasser, 'Run (no pass)')}</label></div>`;
    } else if (type === 'INT') extra = `<label class="qs-f"><span>Thrown by</span>${nameSel(opp, 'ev_passer', e.passer, 'Not sure')}</label>`;
    else if (st && st.by) extra = `<label class="qs-f"><span>${esc(st.by.replace(' (optional)', ''))}</span>${nameSel(st.side === 'same' ? tm : opp, 'ev_passer', e.passer, 'Not sure')}</label>`;
    else extra = hid('ev_passer', e.passer);
    const pen = type === 'PEN' ? `<label class="qs-f"><span>Penalty</span><select name="ev_pen" class="qs-sel">${Object.entries(PENALTIES).map(([k, n]) => `<option value="${k}" ${(e.pen || 'PI') === k ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></label>` : hid('ev_pen', '');
    const note = type === 'CATCH' || type === 'PLAY' ? `<label class="qs-f wide"><span>What happened? (optional)</span><input name="ev_note" class="qs-in" maxlength="200" value="${esc(e.note)}" placeholder="${type === 'CATCH' ? 'e.g. one-handed in traffic' : 'e.g. blocked the throw at the line'}"></label>` : hid('ev_note', e.note || (e.player || e.tpl ? '' : 'Player not recorded'));
    const label = type === 'TD' ? 'TD' : type === 'INT' ? 'INT' : (st ? st.label : type);
    return `<div class="qs-row" data-type="${esc(type)}" data-team="${esc(tm.id)}" style="--c:${esc(tm.color)}">${hid('ev_type', type)}${hid('ev_team', tm.id)}${hid('ev_player', e.player)}
      <div class="qs-rh">${who}<span class="qs-tag t-${esc(type.toLowerCase())}">${esc(label)}</span><button type="button" class="qs-x" aria-label="Remove">✕</button></div>
      <div class="qs-rf">${extra}${pen}${two}${note}</div></div>`;
  }
  function quickForm(db, g, c) {
    const A = db.teams[g.home], B = db.teams[g.away], teams = [A, B];
    const evs = g.events || [];
    const tdPts = (e) => (e.two === 'good' ? 8 : e.two === 'fail' ? 6 : 7);
    const sum = (id) => evs.filter((e) => e.type === 'TD' && e.team === id).reduce((n, e) => n + tdPts(e), 0);
    const manual = g.homeScore != null && (g.homeScore !== sum(A.id) || g.awayScore !== sum(B.id));
    const outNow = new Set(g.out || []);
    const grid = (t, type) => `<div class="qs-grid" data-team="${esc(t.id)}" data-type="${type}">${t.roster.map((p) => `<button type="button" class="qs-p ${outNow.has(t.id + '|' + p.id) ? 'is-out' : ''}" data-name="${esc(p.name)}" data-pid="${esc(p.id)}">${avatar(t, p, 40)}<span>${esc(p.name)}</span></button>`).join('')}<button type="button" class="qs-p qs-unk" data-name=""><span class="av" style="width:40px;height:40px;background:var(--card2)">?</span><span>Not sure</span></button></div>`;
    const tpl = teams.flatMap((t) => ['TD', 'INT', ...Object.keys(STATS)].map((type) => `<template id="qt-${esc(t.id)}-${type}">${qsRow(db, g, { team: t.id, type, player: '', tpl: true })}</template>`)).join('');
    const rowsOf = (t, pred) => evs.filter((e) => e.team === t.id && pred(e)).map((e) => qsRow(db, g, e)).join('');
    const block = (t, type, title) => `<div class="qs-team" style="--c:${esc(t.color)}"><div class="qs-th">${logo(t, 26)}<b>${esc(t.name)}</b><span class="qs-cnt" data-cnt="${esc(t.id)}-${type}"></span></div>
      <div class="qs-rows" data-rows="${esc(t.id)}-${type}">${rowsOf(t, (e) => e.type === type)}</div>
      <details class="qs-add" ${type === 'TD' ? 'open' : ''}><summary>${icon('plus')} ${title}</summary>${grid(t, type)}</details></div>`;
    const others = evs.filter((e) => e.type !== 'TD' && e.type !== 'INT');
    const gr = (t) => grantedPlays(t), hasPlays = teams.some((t) => gr(t).first || gr(t).last || (g.firstUsed || {})[t.id] || (g.lastUsed || {})[t.id]);
    const left = (t, k) => Math.max(0, playsLeft(db, t.id)[k] + (((k === 'first' ? g.firstUsed : g.lastUsed) || {})[t.id] || 0));
    const plays = hasPlays ? `<section class="card qs-card"><div class="card-h"><h2>First &amp; last plays used</h2></div>${teams.map((t) => `<div class="qs-plays"><span>${logo(t, 22)} ${esc(t.abbr)}</span>
        <label>First <input type="number" class="qs-in num" name="first_${esc(t.id)}" min="0" max="99" inputmode="numeric" value="${((g.firstUsed || {})[t.id]) || 0}"><small>of ${left(t, 'first')}</small></label>
        <label>Last <input type="number" class="qs-in num" name="last_${esc(t.id)}" min="0" max="99" inputmode="numeric" value="${((g.lastUsed || {})[t.id]) || 0}"><small>of ${left(t, 'last')}</small></label></div>`).join('')}</section>`
      : teams.map((t) => `<input type="hidden" name="first_${esc(t.id)}" value="${((g.firstUsed || {})[t.id]) || 0}"><input type="hidden" name="last_${esc(t.id)}" value="${((g.lastUsed || {})[t.id]) || 0}">`).join('');
    return `<form method="post" class="qs" id="qs" data-a="${esc(A.id)}" data-b="${esc(B.id)}">
      <input type="hidden" name="home" value="${esc(A.id)}"><input type="hidden" name="away" value="${esc(B.id)}"><input type="hidden" name="boxStatus" value="${manual ? 'incomplete' : 'complete'}">
      <section class="qs-board">
        <div class="qs-sb"><div class="qs-side">${logo(A, 52)}<span>${esc(A.abbr)}</span></div><b class="qs-score" data-score="a">${manual ? g.homeScore : sum(A.id)}</b><i>–</i><b class="qs-score" data-score="b">${manual ? g.awayScore : sum(B.id)}</b><div class="qs-side">${logo(B, 52)}<span>${esc(B.abbr)}</span></div></div>
        <p class="qs-how" id="qsHow"></p>
        <details class="qs-man" ${manual ? 'open' : ''}><summary>Score doesn't match? Type it in</summary>
          <div class="qs-mrow"><label>${esc(A.abbr)}<input type="number" class="qs-in num" name="homeScore" min="0" max="150" inputmode="numeric" value="${esc(g.homeScore ?? sum(A.id))}"></label><label>${esc(B.abbr)}<input type="number" class="qs-in num" name="awayScore" min="0" max="150" inputmode="numeric" value="${esc(g.awayScore ?? sum(B.id))}"></label><button type="button" class="btn sm ghost" id="qsAuto">Use the touchdowns</button></div>
          <p class="muted sm">Only if you didn't get every touchdown down. The box score is then marked incomplete.</p></details>
      </section>

      <section class="card qs-card"><div class="card-h"><h2>Touchdowns</h2><span class="muted sm">Tap who scored</span></div>
        <div class="qs-two-col">${teams.map((t) => block(t, 'TD', 'Add a touchdown')).join('')}</div></section>

      <section class="card qs-card"><div class="card-h"><h2>Interceptions</h2><span class="muted sm">Tap who caught it</span></div>
        <div class="qs-two-col">${teams.map((t) => block(t, 'INT', 'Add an interception')).join('')}</div></section>

      <details class="card qs-card qs-more" ${others.length ? 'open' : ''}><summary><h2>Other plays</h2><span class="muted sm">Optional${others.length ? ` · ${others.length}` : ''}</span>${icon('chev')}</summary>
        <div class="qs-types">${OTHER().map(([k, n], i) => `<button type="button" class="${i ? '' : 'on'}" data-otype="${k}">${esc(n)}</button>`).join('')}</div>
        <div class="qs-two-col">${teams.map((t) => `<div class="qs-team" style="--c:${esc(t.color)}"><div class="qs-th">${logo(t, 26)}<b>${esc(t.name)}</b></div>${grid(t, 'OTHER')}</div>`).join('')}</div>
        <div class="qs-rows" data-rows="other">${others.map((e) => qsRow(db, g, e)).join('')}</div></details>

      <section class="card qs-card"><div class="card-h"><h2>Didn't play</h2><span class="muted sm" id="qsOut"></span></div>
        <div class="qs-two-col">${teams.map((t) => `<div><div class="qs-th">${logo(t, 22)}<b>${esc(t.abbr)}</b></div><div class="qs-outs">${t.roster.map((p) => `<label class="qs-o"><input type="checkbox" name="out" value="${esc(t.id + '|' + p.id)}" ${outNow.has(t.id + '|' + p.id) || (!g.out && p.ir) ? 'checked' : ''}><span>${esc(p.name)}</span></label>`).join('')}</div></div>`).join('')}</div>
        <p class="muted sm">Picks on a player who didn't play are refunded.</p></section>
      ${plays}
      ${tpl}
      <div class="qs-bar"><div class="qs-bar-s"><small>Final</small><b id="qsBarScore"></b></div>
        <button class="btn qs-post" form="qs" name="status" value="final">${icon('check')} ${g.lockAt ? 'Save final score' : 'Post final score'}</button>
        <button class="btn ghost sm qs-live" form="qs" name="status" value="live" title="Save it without posting a final">Still playing</button></div>
    </form>
    <script>(()=>{const bar=document.querySelector('.qs-bar');if(bar)document.body.appendChild(bar); // (fixed to the screen: out of the page's animated wrapper)
      const f=document.getElementById('qs'),$=(s,r=f)=>r.querySelector(s),$$=(s,r=f)=>[...r.querySelectorAll(s)],A=f.dataset.a,B=f.dataset.b;
      const ab={[A]:${JSON.stringify(A.abbr)},[B]:${JSON.stringify(B.abbr)}};let dirty=false,otype=${JSON.stringify(OTHER()[0][0])};
      const man=()=>$('.qs-man').open;
      const tds=()=>{const s={[A]:0,[B]:0},n={[A]:0,[B]:0};$$('.qs-row[data-type=TD]').forEach(r=>{const v=$('[name=ev_two]',r).value;s[r.dataset.team]+=v==='good'?8:v==='fail'?6:7;n[r.dataset.team]++;});return{s,n};};
      const upd=()=>{const {s,n}=tds();if(!man()){f.homeScore.value=s[A];f.awayScore.value=s[B];}
        const h=+f.homeScore.value||0,a=+f.awayScore.value||0;$('[data-score=a]').textContent=h;$('[data-score=b]').textContent=a;
        document.getElementById('qsBarScore').textContent=ab[A]+' '+h+' – '+a+' '+ab[B];
        const auto=h===s[A]&&a===s[B];f.boxStatus.value=auto?'complete':'incomplete';
        $('#qsHow').textContent=n[A]+n[B]?(auto?'Added up from '+(n[A]+n[B])+' touchdown'+(n[A]+n[B]===1?'':'s')+'.':'Typed in. The touchdowns add up to '+s[A]+'–'+s[B]+'.'):(h||a?'Typed in.':'Tap a player under Touchdowns to add his TD.');
        $$('[data-cnt]').forEach(el=>{const k=el.dataset.cnt,c=$$('[data-rows="'+k+'"] .qs-row').length;el.textContent=c?c:'';});
        const no=$$('input[name=out]:checked').length;$('#qsOut').textContent=no?no+' out':'';};
      const add=(team,type,name)=>{const t=document.getElementById('qt-'+team+'-'+type);const box=type==='TD'||type==='INT'?$('[data-rows="'+team+'-'+type+'"]'):$('[data-rows=other]');
        box.insertAdjacentHTML('beforeend',t.innerHTML);const r=box.lastElementChild;
        r.querySelector('[name=ev_player]').value=name;const b=r.querySelector('.qs-rh b');b.textContent=name||'Not sure who';
        const src=$('.qs-p[data-name="'+CSS.escape(name)+'"] .av',$('.qs-grid[data-team="'+team+'"]'));const ph=r.querySelector('.qs-rh .av');if(src&&ph)ph.replaceWith(src.cloneNode(true));
        if(!name){const nt=r.querySelector('input[name=ev_note][type=hidden]');if(nt)nt.value='Player not recorded';}
        const tb=r.querySelector('[name=ev_twoby]');if(tb)tb.value=name;
        if(name){const o=$('.qs-o input[value="'+CSS.escape(team)+'|'+CSS.escape(($('.qs-p[data-name="'+CSS.escape(name)+'"]',$('.qs-grid[data-team="'+team+'"]'))||{}).dataset?.pid||'')+'"]');if(o&&o.checked)o.checked=false;}
        r.classList.add('fresh');setTimeout(()=>r.classList.remove('fresh'),800);if(navigator.vibrate)navigator.vibrate(15);dirty=true;upd();};
      f.addEventListener('click',e=>{const p=e.target.closest('.qs-p');if(p){const gd=p.closest('.qs-grid');add(gd.dataset.team,gd.dataset.type==='OTHER'?otype:gd.dataset.type,p.dataset.name);return;}
        const x=e.target.closest('.qs-x');if(x){x.closest('.qs-row').remove();dirty=true;upd();return;}
        const tw=e.target.closest('.qs-two button');if(tw){const r=tw.closest('.qs-row');$$('.qs-two button',r).forEach(b=>b.classList.toggle('on',b===tw));$('[name=ev_two]',r).value=tw.dataset.two;$('.qs-2by',r).hidden=tw.dataset.two!=='good';dirty=true;upd();return;}
        const ot=e.target.closest('[data-otype]');if(ot){otype=ot.dataset.otype;$$('[data-otype]').forEach(b=>b.classList.toggle('on',b===ot));return;}});
      $('#qsAuto').onclick=()=>{$('.qs-man').open=false;upd();};
      $('.qs-man').addEventListener('toggle',upd);
      f.addEventListener('input',()=>{dirty=true;upd();});
      f.addEventListener('submit',e=>{const s=e.submitter;if(s&&s.value==='final'&&!(+f.homeScore.value)&&!(+f.awayScore.value)&&!confirm('Post a 0–0 final?')){e.preventDefault();return;}dirty=false;});
      addEventListener('beforeunload',e=>{if(dirty){e.preventDefault();e.returnValue='';}});upd();})();</script>`;
  }

  function scorePage(req, res, c, g, extra = '') {
    const { db } = c, st = scoreState(g), a = db.teams[g.home], b = db.teams[g.away];
    const canDispute = !!g.scoredAt && g.scoredBy && g.scoredBy.team && g.scoredBy.team !== c.team.id && !(g.dispute && g.dispute.open);
    const by = (g.scoreLog && g.scoreLog[0] && g.scoreLog[0].by) || g.scoredBy?.name || '?';
    const posted = req.query.msg === 'posted' && g.lockAt;
    const info = posted
      ? `<div class="card qs-done"><b>${icon('check')} ${g.status === 'final' ? 'Posted' : 'Saved'}: ${esc(a.abbr)} ${g.homeScore ?? 0} – ${g.awayScore ?? 0} ${esc(b.abbr)}${g.status === 'final' ? ' final' : ' (still playing)'}</b><span>${st.open ? `Both teams can fix it until ${esc(clock(g.lockAt))}. Picks and coins pay after that.` : ''}</span><a href="/games/${esc(g.id)}">See the box score ${icon('arrow')}</a></div>`
      : g.lockAt
        ? `<p class="qs-note">${st.open ? `${icon('clock')} Saved by @${esc(by)}${g.scoredBy && g.scoredBy.name !== by ? `, last by @${esc(g.scoredBy.name)}` : ''}. Either team can fix it for <b>${minutes(st.left)} more min</b> (until ${esc(clock(g.lockAt))}).` : esc(st.why)}</p>`
        : `<p class="qs-note">${st.open ? 'Posting starts a one-hour window: either team can fix the score until it ends, then picks and coins pay.' : esc(st.why)}</p>`;
    const dispute = g.dispute && g.dispute.open
      ? `<div class="card dispute"><p><b>Disputed</b> by @${esc(g.dispute.by)} ${esc(when(g.dispute.at))}. The commissioner will look at it.${g.dispute.note ? ` &ldquo;${esc(g.dispute.note)}&rdquo;` : ''}</p></div>`
      : canDispute ? `<details class="card qs-disp"><summary><h2>Think the other team got it wrong?</h2>${icon('chev')}</summary><form method="post" action="/team/score/${esc(g.id)}/dispute" class="form"><label class="wide">What is wrong (optional)<input name="note" maxlength="200" placeholder="e.g. we only scored 2 TDs"></label><div class="actions"><button class="btn ghost danger" onclick="return confirm('Flag this score as disputed? The commissioner will be told.')">Flag as disputed</button></div></form><p class="muted sm">Or just fix it above while the hour is open.</p></details>` : '';
    const unplayed = !st.open || g.lockAt || g.status === 'final' ? ''
      : g.unplayed && g.unplayed.open ? `<div class="card"><p class="muted sm">Reported as not played by @${esc(g.unplayed.by)} ${esc(when(g.unplayed.at))}. The commissioner will look at it. If it was played after all, just score it above.</p></div>`
      : `<details class="card qs-card qs-more"><summary><h2>Game wasn't played?</h2>${icon('chev')}</summary><form method="post" action="/team/score/${esc(g.id)}/unplayed" onsubmit="return confirm('Tell the commissioner this game was not played?')"><p class="muted sm">If the game was postponed or cancelled, tell the commissioner here instead of posting a score.</p><button class="btn ghost sm">This game wasn't played</button></form></details>`;
    const log = (g.scoreLog || []).length ? `<details class="card qs-card qs-more"><summary><h2>Save history</h2><span class="muted sm">${g.scoreLog.length}</span>${icon('chev')}</summary><ul class="score-log">${g.scoreLog.slice(-8).reverse().map((e) => `<li><b>${esc(e.after.score)}</b> · ${esc(e.after.status)} · ${e.after.plays} plays <small class="muted">@${esc(e.by)} ${esc(when(e.at))}</small></li>`).join('')}</ul></details>` : '';
    const result = `<div class="card"><div class="card-h"><h2>Result</h2></div><p><b>${esc(a.name)} ${g.homeScore ?? '–'}</b> · <b>${esc(b.name)} ${g.awayScore ?? '–'}</b> ${statusBadge(g)}</p><p><a href="/games/${esc(g.id)}">Box score ${icon('arrow')}</a></p></div>`;
    return page(req, c, `${a.abbr} vs ${b.abbr}`, `${esc(shortDate(g.date))} · ${esc(time12(g.time))} · ${esc(L.fieldName(g))} · <a href="/team/score?all=1">All games</a>`,
      `${extra}${info}${dispute.startsWith('<div') ? dispute : ''}${st.open ? quickForm(db, g, c) : result}${dispute.startsWith('<details') ? dispute : ''}${unplayed}${log}`, '/team/score');
  }
  app.get('/team/score/:id', safe((req, res) => {
    const c = ctx(req, res); if (!c) return;
    const g = myGame(c.db, c, req.params.id);
    if (!g) return back(res, '/team/score', 'err', 'That is not one of your games.');
    res.send(scorePage(req, res, c, g));
  }));
  app.post('/team/score/:id', safe(async (req, res) => {
    const c = ctx(req, res); if (!c) return;
    const g = myGame(c.db, c, req.params.id);
    if (!g) return back(res, '/team/score', 'err', 'That is not one of your games.');
    const st = scoreState(g);
    if (!st.open) return back(res, `/team/score/${g.id}`, 'err', st.why);
    const before = snap(c.db, g);
    if (!['scheduled', 'live', 'final'].includes(req.body.status)) req.body.status = 'scheduled';
    readGame(req.body, g, true);
    const at = nowIso();
    g.scoredBy = { name: c.name, team: c.team.id, at };
    if (!g.scoredAt) { g.scoredAt = at; g.lockAt = new Date(Date.now() + WINDOW_MS).toISOString(); } // the first save starts the hour
    g.scoreLog = [...(g.scoreLog || []), { by: c.name, team: c.team.id, at, before, after: snap(c.db, g) }].slice(-40);
    await save();
    res.redirect(`/team/score/${g.id}?msg=posted`);
  }));
  app.post('/team/score/:id/dispute', safe(async (req, res) => {
    const c = ctx(req, res); if (!c) return;
    const g = myGame(c.db, c, req.params.id);
    if (!g || !g.scoredAt || !g.scoredBy || g.scoredBy.team === c.team.id) return back(res, '/team/score', 'err', 'Only the other team can flag this score.');
    g.dispute = { open: true, by: c.name, team: c.team.id, at: nowIso(), note: String(req.body.note || '').trim().slice(0, 200) };
    await save();
    res.redirect(`/team/score/${g.id}?msg=disputed`);
  }));

  // A captain or rep tells the commissioner the game wasn't played (from the score page); lifts the popup for this game.
  app.post('/team/score/:id/unplayed', safe(async (req, res) => {
    const c = ctx(req, res); if (!c) return;
    const g = myGame(c.db, c, req.params.id);
    if (!g || g.lockAt || g.status === 'final') return back(res, '/team/score', 'err', 'That game has a score already.');
    g.unplayed = { open: true, by: c.name, team: c.team.id, at: nowIso() };
    await save();
    res.redirect('/team?msg=unplayed');
  }));

  // ---------- who's playing: the captain or rep marks who can't play, before picks lock ----------
  const ableOf = (g, t) => t.roster.filter((p) => !(g.out || []).includes(t.id + '|' + p.id) && !p.ir);
  app.get('/team/today', safe((req, res) => {
    const c = ctx(req, res); if (!c) return;
    const { db, team: t } = c, td = today();
    const g = db.games.filter((x) => x.era === 'four-team' && (x.home === t.id || x.away === t.id) && x.status === 'scheduled' && x.date && x.date >= td).sort((a, b) => a.date.localeCompare(b.date) || String(a.time).localeCompare(String(b.time)))[0];
    if (!g) return res.send(page(req, c, "Who's playing", 'Mark who can\'t play before each game.', '<div class="card"><p class="muted">No game coming up.</p></div>', '/team/today'));
    const o = db.teams[g.home === t.id ? g.away : g.home], lock = pk.lockAt(g, TZ), open = !lock || Date.now() < lock;
    const able = ableOf(g, t), oAble = ableOf(g, o), oOut = o.roster.filter((p) => (g.out || []).includes(o.id + '|' + p.id));
    const warn = (tm, n) => (n < MIN_ROSTER ? `<div class="toast bad">${esc(tm.name)} ${tm.id === t.id ? 'have' : 'has'} only ${n} player${n === 1 ? '' : 's'} able to play. A team needs at least ${MIN_ROSTER} to play a game: tell the commissioner.</div>` : '');
    res.send(page(req, c, "Who's playing", `${esc(shortDate(g.date))} · ${esc(time12(g.time))} · ${g.home === t.id ? 'vs' : 'at'} ${esc(o.name)} · ${esc(L.fieldName(g))}`, `
      ${warn(t, able.length)}${warn(o, oAble.length)}
      <form method="post" action="/team/today" class="card form"><input type="hidden" name="game" value="${esc(g.id)}">
        <div class="card-h"><h2>${logo(t, 26)} ${esc(t.name)}</h2><span class="muted sm">${able.length} of ${t.roster.length} playing</span></div>
        <p class="muted sm">${open ? `Tick anyone who <b>can't play</b> this game. Picks on a player who is out are cancelled and refunded, and he can't be picked.${lock ? ` You can change this until picks lock at ${esc(clock(new Date(lock).toISOString()))}.` : ''}` : 'Picks have locked for this game, so this list is closed. If someone else can\'t play, mark him as "did not play" when you score the game.'}</p>
        <div class="avail">${t.roster.map((p) => { const out = (g.out || []).includes(t.id + '|' + p.id); return `<label class="avail-p ${out ? 'out' : ''}"><input type="checkbox" name="out" value="${esc(p.id)}" ${out ? 'checked' : ''} ${open ? '' : 'disabled'} onchange="this.parentNode.classList.toggle('out',this.checked)">${avatar(t, p, 40)}<span><b>${esc(p.name)}</b><small>${esc(tagName(p.tag) || '')}${p.ir ? ' · injured reserve' : ''}</small></span><em></em></label>`; }).join('')}</div>
        ${open ? '<div class="actions"><button class="btn">Save who\'s playing</button></div>' : ''}</form>
      <div class="card"><div class="card-h"><h2>${logo(o, 26)} ${esc(o.name)}</h2><span class="muted sm">${oAble.length} of ${o.roster.length} playing</span></div>
        <p class="${oOut.length ? '' : 'muted'}">${oOut.length ? `Out: <b>${esc(oOut.map((p) => p.name).join(', '))}</b>` : 'Nobody marked out yet.'}</p></div>`, '/team/today'));
  }));
  app.post('/team/today', safe(async (req, res) => {
    const c = ctx(req, res); if (!c) return;
    const { db, team: t } = c;
    const g = myGame(db, c, String(req.body.game || ''));
    if (!g || g.era !== 'four-team' || g.status !== 'scheduled') return back(res, '/team/today', 'err', 'That game can\'t be changed.');
    const lock = pk.lockAt(g, TZ);
    if (lock && Date.now() >= lock) return back(res, '/team/today', 'err', 'Picks have locked for this game. Mark him as "did not play" when you score it.');
    const ok = new Set(t.roster.map((p) => p.id)), mine = [...new Set(arr(req.body.out).map(String))].filter((id) => ok.has(id)).map((id) => t.id + '|' + id);
    g.out = [...(g.out || []).filter((k) => !k.startsWith(t.id + '|')), ...mine]; // only this team's side changes
    g.outLog = [...(g.outLog || []), { by: c.name, team: t.id, at: nowIso(), out: mine.map((k) => k.split('|')[1]) }].slice(-20);
    await save();
    back(res, '/team/today', 'msg', 'saved');
  }));

  // ---------- how the team panel works ----------
  app.get('/team/help', (req, res) => {
    const step = (n, hd, body) => `<div class="how-step"><b>${n}</b><div><h3>${hd}</h3><p>${body}</p></div></div>`;
    res.send(layout(req, 'Captains and reps: how it works', pageHead('Team panel', 'How to run your team', 'For the captain and the rep of each team.') + `<div class="wrap">
      <div class="card"><div class="card-h"><h2>Game day</h2></div>
        ${step(1, 'Before the game: who\'s playing', 'Open <b>My team</b>, then <b>Who\'s playing</b>, and tick anyone who can\'t play. Do it before picks lock (a few minutes before kickoff) so picks on him are refunded. A team needs at least 3 players to play.')}
        ${step(2, 'After the game: score it', 'Open <b>Score games</b> and tap your game. Enter both scores, set it to Final, and add the plays: who scored each touchdown, who threw it, interceptions and the rest. The captain or rep of <b>either</b> team can do it.')}
        ${step(3, 'Touchdowns and going for two', 'A touchdown is 7 points on its own. If the team went for two, mark it on that touchdown: good makes it 8, no good makes it 6.')}
        ${step(4, 'You have one hour to fix mistakes', 'The first save starts a one-hour window. Until it ends, the captain and rep of both teams can edit the score and the plays. After that only the commissioner can change it. Picks and coins on the game are paid when the hour ends.')}
        ${step(5, 'If the other team scored it wrong', 'Open the game and tap <b>Flag as disputed</b>, and say what is wrong. The commissioner looks at it.')}
      </div>
      <div class="card"><div class="card-h"><h2>The rest of the panel</h2></div>
        ${step('·', 'Trades', 'Captains and reps can propose a trade with any team (even 3 or 4 teams at once) and chat on the offer. A captain of every team in the deal has to accept. Rosters stay between 3 and 6 players. <a href="/trade-rules">Trade rules</a>')}
        ${step('·', 'Depth chart', 'The captain or the rep sets who starts where. It shows on your team page.')}
        ${step('·', 'Manage team', 'The captain can change the team name, logo and colors, sign and release players, name the rep and post an announcement.')}
      </div>
      <div class="btn-row"><a class="btn" href="/team">Open my team ${icon('arrow')}</a></div></div>`, { ticker: false }));
  });

  // ---------- trades ----------
  const TRADE_STATUS = { open: 'Open', accepted: 'Done', rejected: 'Rejected', cancelled: 'Cancelled', countered: 'Countered', reversed: 'Reversed' };
  const offerById = (db, id) => (db.tradeOffers || []).find((o) => String(o.id) === String(id));
  const addChat = (o, by, text) => (o.chat = o.chat || []).push({ by, text, at: nowIso() });
  const movesOf = (o, from, kind) => o.moves.filter((m) => m.from === from && m.type === kind);
  const teamStaff = (db, o, name) => o.teams.some((id) => TR.isStaffOf(db.teams[id], name));
  const myOfferTeam = (db, o, name) => o.teams.find((id) => TR.isStaffOf(db.teams[id], name)) || null;

  // The deal in words: what each team sends and where it goes.
  function termsHtml(db, o) {
    return o.teams.map((tid) => {
      const t = db.teams[tid];
      const ps = movesOf(o, tid, 'player').map((m) => `${esc(m.name)} <small class="muted">to ${esc(db.teams[m.to].abbr)}</small>`);
      const pl = movesOf(o, tid, 'plays').map((m) => `${m.n} ${m.kind} play${m.n === 1 ? '' : 's'} <small class="muted">to ${esc(db.teams[m.to].abbr)}</small>`);
      const acc = o.accepts[tid];
      return `<p><b>${logo(t, 18)} ${esc(t.name)} send${t.name.endsWith('s') ? '' : 's'}:</b> ${[...ps, ...pl].join(', ') || 'nothing'}${o.status === 'open' ? ` <span class="tag ${acc ? 'tx-signing' : 'tx-release'}">${acc ? 'Agreed' + (acc.by ? ' by @' + esc(acc.by) : '') : 'Needs the captain'}</span>` : ''}</p>`;
    }).join('');
  }
  // What the deal does to each team's captain and rep (shown before anyone accepts).
  function roleNotes(db, o) {
    const out = [];
    for (const tid of o.teams) {
      const t = db.teams[tid], gone = new Set(movesOf(o, tid, 'player').map((m) => m.pid));
      const cap = gone.has(t.captainPid), rep = gone.has(t.repPid);
      if (cap) out.push(`${t.name}: captain ${nameOf(t, t.captainPid)} is traded, so ${nameOf(t, t.repPid) || 'the rep'} becomes captain and must name a new rep.`);
      else if (rep) out.push(`${t.name}: rep ${nameOf(t, t.repPid)} is traded, so the captain must name a new rep.`);
    }
    return out;
  }
  // The rules every trade has to meet when it is proposed, accepted and applied. Returns an error text, or '' when it is fine.
  function checkOffer(db, o) {
    if (today() > TRADE_DEADLINE) return `The trade deadline was ${shortDate(TRADE_DEADLINE)}. No more trades this season.`;
    if (!Array.isArray(o.teams) || o.teams.length < 2 || o.teams.length > MAX_TEAMS || new Set(o.teams).size !== o.teams.length) return `A trade has 2 to ${MAX_TEAMS} different teams.`;
    const teams = o.teams.map((id) => liveById(db, id));
    if (teams.some((t) => !t)) return 'A team in this trade is not in the league.';
    if (!o.moves.length) return 'Pick at least one player or play to trade.';
    const seen = new Set();
    for (const m of o.moves) {
      if (!o.teams.includes(m.from) || !o.teams.includes(m.to) || m.from === m.to) return 'A player or play is going to a team that is not in the trade.';
      if (m.type === 'player') {
        if (seen.has(m.pid)) return 'A player can only be traded once.';
        seen.add(m.pid);
        if (!db.teams[m.from].roster.some((p) => p.id === m.pid)) return `${m.name} is no longer on ${db.teams[m.from].name}.`;
      } else if (!(m.n > 0)) return 'Plays to trade must be 1 or more.';
    }
    for (const t of teams) {
      const left = playsLeft(db, t.id), sendF = movesOf(o, t.id, 'plays').filter((m) => m.kind === 'first').reduce((s, m) => s + m.n, 0), sendL = movesOf(o, t.id, 'plays').filter((m) => m.kind === 'last').reduce((s, m) => s + m.n, 0);
      if (sendF > left.first || sendL > left.last) return `${t.name} do not have that many first or last plays left (${Math.max(0, left.first)} first, ${Math.max(0, left.last)} last).`;
      const out = movesOf(o, t.id, 'player').length, inn = o.moves.filter((m) => m.type === 'player' && m.to === t.id).length, size = t.roster.length - out + inn;
      if (size < MIN_ROSTER) return `${t.name} would have ${size} players. A team needs at least ${MIN_ROSTER}.`;
      if (size > MAX_ROSTER) return `${t.name} would have ${size} players. A team can have at most ${MAX_ROSTER}.`;
      const gone = new Set(movesOf(o, t.id, 'player').map((m) => m.pid));
      if (gone.has(t.captainPid) && gone.has(t.repPid)) return `${t.name} can't trade away both its captain and its rep in one deal.`;
      if (gone.has(t.captainPid) && !t.repPid) return `${t.name} has no rep to take over as captain. Name a rep first.`;
    }
    return '';
  }
  // Reads the trade form: teams (from the hidden list) and, for every player on them, where he goes; the plays each team sends.
  function parseTerms(db, body, teamIds) {
    const moves = [];
    for (const tid of teamIds) {
      for (const p of db.teams[tid].roster) {
        const to = body['to_' + p.id];
        if (to && to !== tid && teamIds.includes(to)) moves.push({ type: 'player', pid: p.id, name: p.name, from: tid, to });
      }
      for (const [kind, f, d] of [['first', 'pf_', 'pfto_'], ['last', 'pl_', 'plto_']]) {
        const n = intIn(body[f + tid]), to = body[d + tid];
        if (n && to && to !== tid && teamIds.includes(to)) moves.push({ type: 'plays', kind, n, from: tid, to });
      }
    }
    return moves;
  }
  // The trade form for the chosen teams. `pre` pre-fills it (a counter-offer).
  function termsForm(db, c, teamIds, action, pre, extra = '') {
    const dest = (own, cur, name) => `<select name="${name}"><option value="">${name.startsWith('to_') ? 'Stays' : 'None'}</option>${teamIds.filter((x) => x !== own).map((x) => `<option value="${esc(x)}" ${cur === x ? 'selected' : ''}>to ${esc(db.teams[x].name)}</option>`).join('')}</select>`;
    const find = (tid, kind, type) => (pre ? pre.moves.find((m) => m.from === tid && m.type === type && (type === 'player' ? m.pid === kind : m.kind === kind)) : null);
    return `<form method="post" action="${action}" class="card form tr-new">
      ${teamIds.map((x) => `<input type="hidden" name="teams" value="${esc(x)}">`).join('')}
      <div class="tr-cols" style="grid-template-columns:repeat(${Math.min(teamIds.length, 2)},1fr)">${teamIds.map((tid) => {
        const t = db.teams[tid], l = playsLeft(db, tid);
        return `<div><h3 class="th">${logo(t, 22)} ${esc(t.name)} send</h3>
          ${t.roster.map((p) => { const m = find(tid, p.id, 'player'); return `<div class="tr-pick">${avatar(t, p, 28)}<span>${esc(p.name)} <small class="muted">${esc(tagName(p.tag))}</small></span>${dest(tid, m && m.to, 'to_' + p.id)}</div>`; }).join('')}
          <div class="tr-pick"><span>First plays <small class="muted">(${Math.max(0, l.first)} left)</small></span><input type="number" name="pf_${esc(tid)}" min="0" max="99" value="${find(tid, 'first', 'plays')?.n || 0}" inputmode="numeric" style="width:70px">${dest(tid, find(tid, 'first', 'plays')?.to, 'pfto_' + tid)}</div>
          <div class="tr-pick"><span>Last plays <small class="muted">(${Math.max(0, l.last)} left)</small></span><input type="number" name="pl_${esc(tid)}" min="0" max="99" value="${find(tid, 'last', 'plays')?.n || 0}" inputmode="numeric" style="width:70px">${dest(tid, find(tid, 'last', 'plays')?.to, 'plto_' + tid)}</div>
        </div>`; }).join('')}</div>
      <label class="wide">Message (optional)<input name="note" maxlength="200" value="${esc((pre && pre.note) || '')}" placeholder="e.g. you get my best receiver, I need a defender"></label>
      ${extra}<div class="actions"><button class="btn">Send the offer</button></div></form>`;
  }
  function offerCard(db, c, o, full = false) {
    const mine = teamStaff(db, o, c.name), myTeam = myOfferTeam(db, o, c.name);
    const canAccept = o.status === 'open' && TR.isCaptainOf(db.teams[myTeam], c.name) && !o.accepts[myTeam];
    const canCancel = o.status === 'open' && o.proposerTeam === myTeam && mine;
    const status = TRADE_STATUS[o.status] || o.status;
    const chat = `<div class="tr-chat">${(o.chat || []).map((m) => `<div class="tr-msg ${m.by === 'system' ? 'sys' : lc(m.by) === lc(c.name) ? 'me' : ''}"><b>${m.by === 'system' ? 'Note' : '@' + esc(m.by)}</b> ${esc(m.text)} <small>${esc(clock(m.at))}</small></div>`).join('') || '<p class="muted sm">No messages yet.</p>'}</div>
      ${mine ? `<form method="post" action="/team/trades/${o.id}/chat" class="tr-say"><input name="text" maxlength="400" placeholder="Message…" required autocomplete="off"><button class="btn sm">Send</button></form>` : ''}`;
    const notes = o.status === 'open' ? roleNotes(db, o) : [];
    return `<div class="card tr tr-${o.status}" id="t${o.id}"><div class="card-h"><h2><a href="/team/trades/${o.id}">Offer #${o.id}</a> ${o.teams.map((id) => logo(db.teams[id], 20)).join(' ')}</h2><span class="tag tx-trade">${esc(status)}</span></div>
      ${termsHtml(db, o)}
      ${o.note ? `<p class="muted sm">&ldquo;${esc(o.note)}&rdquo;</p>` : ''}
      ${notes.map((n) => `<p class="muted sm">${icon('clock')} ${esc(n)}</p>`).join('')}
      <p class="muted sm">By @${esc(o.by)} (${esc(db.teams[o.proposerTeam].abbr)}) · ${esc(when(o.at))}${o.parent ? ` · counter to <a href="/team/trades/${o.parent}">#${o.parent}</a>` : ''}${o.counter ? ` · countered by <a href="/team/trades/${o.counter}">#${o.counter}</a>` : ''}</p>
      ${o.status === 'open' && mine ? `<div class="tr-acts">
        ${canAccept ? `<form method="post" action="/team/trades/${o.id}/accept" onsubmit="return confirm('Accept this trade? ${o.teams.length > 2 ? 'It happens once every captain has accepted.' : 'The players move right away.'}')"><button class="btn">Accept</button></form>` : ''}
        ${TR.isCaptainOf(db.teams[myTeam], c.name) ? `<form method="post" action="/team/trades/${o.id}/reject"><button class="btn ghost">Reject</button></form>` : ''}
        ${canCancel ? `<form method="post" action="/team/trades/${o.id}/cancel"><button class="btn ghost danger">Cancel</button></form>` : ''}
        <a class="btn ghost" href="/team/trades/${o.id}/counter">Counter-offer</a>
      </div>` : ''}
      ${full || mine ? chat : ''}</div>`;
  }
  const offerAllowed = (db, c, o) => (o && teamStaff(db, o, c.name) ? o : null);

  app.get('/team/trades', safe((req, res) => {
    const c = ctx(req, res); if (!c) return;
    const { db, team: t } = c;
    const mine = (db.tradeOffers || []).filter((o) => o.teams.includes(t.id)).sort((a, b) => b.at.localeCompare(a.at));
    const decide = mine.filter((o) => o.status === 'open' && !o.accepts[t.id]), open = mine.filter((o) => o.status === 'open' && o.accepts[t.id]), past = mine.filter((o) => o.status !== 'open').slice(0, 20);
    const others = L.liveTeams(db).filter((x) => x.id !== t.id);
    res.send(page(req, c, 'Trades', `Trade with any team, or up to ${MAX_TEAMS} teams at once. ${c.role === 'captain' ? 'You can propose, accept and reject.' : 'You can propose and chat; the captains accept.'} Trades close after ${esc(shortDate(TRADE_DEADLINE))}.`, `
      <form method="get" action="/team/trades/new" class="card form"><div class="card-h"><h2>Propose a trade</h2><a href="/trade-rules">Trade rules ${icon('arrow')}</a></div>
        <p class="muted sm">Pick the other team or teams in the deal (you are in it already), then choose who goes where.</p>
        <div class="tr-teams">${others.map((x) => `<label class="tr-tile"><input type="checkbox" name="t" value="${esc(x.id)}">${logo(x, 34)}<span>${esc(x.name)}</span></label>`).join('')}</div>
        <div class="actions"><button class="btn">Next: choose players and plays</button></div></form>
      ${decide.length ? `<h2 class="sec">${c.role === 'captain' ? 'Needs your decision' : 'Waiting for your captain'}</h2>${decide.map((o) => offerCard(db, c, o)).join('')}` : ''}
      ${open.length ? `<h2 class="sec">Open offers</h2>${open.map((o) => offerCard(db, c, o)).join('')}` : ''}
      ${past.length ? `<h2 class="sec">History</h2>${past.map((o) => offerCard(db, c, o)).join('')}` : ''}
      ${!mine.length ? '<p class="muted">No offers yet.</p>' : ''}`, '/team/trades'));
  }));
  app.get('/team/trades/new', safe((req, res) => {
    const c = ctx(req, res); if (!c) return;
    const { db, team: t } = c;
    const ids = [t.id, ...[...new Set(arr(req.query.t))].filter((x) => x !== t.id && liveById(db, x))];
    if (ids.length < 2) return back(res, '/team/trades', 'err', 'Pick at least one other team.');
    if (ids.length > MAX_TEAMS) return back(res, '/team/trades', 'err', `A trade has at most ${MAX_TEAMS} teams.`);
    res.send(page(req, c, 'New trade', `${ids.map((id) => esc(db.teams[id].name)).join(', ')}. For each player pick where he goes (or leave him). The captain of every other team has to accept.`, termsForm(db, c, ids, '/team/trades/new'), '/team/trades'));
  }));
  // Makes a new offer from the form; `parent` when it is a counter-offer.
  function buildOffer(db, c, body, parent) {
    const ids = [...new Set(arr(body.teams))];
    if (!ids.includes(c.team.id)) return { err: 'Your team has to be in the trade.' };
    if (ids.length < 2 || ids.length > MAX_TEAMS || ids.some((id) => !liveById(db, id))) return { err: `A trade has 2 to ${MAX_TEAMS} teams in the league.` };
    if (c.team.needsRep) return { err: 'Name your new rep first.' };
    const o = { id: db.nextOffer || 1, teams: ids, moves: parseTerms(db, body, ids), by: c.name, proposerTeam: c.team.id, role: c.role, note: String(body.note || '').trim().slice(0, 200), status: 'open', at: nowIso(), accepts: { [c.team.id]: { by: c.name, at: nowIso() } }, chat: [], ...(parent ? { parent: parent.id } : {}) };
    const err = checkOffer(db, o);
    return err ? { err } : { o };
  }
  app.post('/team/trades/new', safe((req, res) => locked(async () => {
    const c = ctx(req, res); if (!c) return;
    const { db } = c, r = buildOffer(db, c, req.body, null);
    if (r.err) return back(res, '/team/trades', 'err', r.err);
    if ((db.tradeOffers || []).filter((x) => x.status === 'open' && x.proposerTeam === c.team.id).length >= 40) return back(res, '/team/trades', 'err', 'You have a lot of open offers. Cancel some first.');
    db.nextOffer = (db.nextOffer || 1) + 1; db.tradeOffers = db.tradeOffers || [];
    addChat(r.o, 'system', `Offer sent by @${c.name} (${c.role} of ${c.team.name}). ${c.team.name} has agreed. The other captains need to accept.`);
    db.tradeOffers.push(r.o);
    await save();
    res.redirect(`/team/trades/${r.o.id}?msg=sent`);
  })));
  app.get('/team/trades/:id', safe((req, res) => {
    const c = ctx(req, res); if (!c) return;
    const o = offerAllowed(c.db, c, offerById(c.db, req.params.id));
    if (!o) return back(res, '/team/trades', 'err', 'That offer is not yours to see.');
    res.send(page(req, c, `Offer #${o.id}`, 'Chat about it, accept it, or send a counter-offer.', offerCard(c.db, c, o, true), '/team/trades'));
  }));
  app.post('/team/trades/:id/chat', safe(async (req, res) => {
    const c = ctx(req, res); if (!c) return;
    const o = offerAllowed(c.db, c, offerById(c.db, req.params.id)), text = String(req.body.text || '').trim().slice(0, 400);
    if (o && text) { addChat(o, c.name, text); await save(); }
    res.redirect(`/team/trades/${req.params.id}#t${req.params.id}`);
  }));
  app.post('/team/trades/:id/cancel', safe(async (req, res) => {
    const c = ctx(req, res); if (!c) return;
    const o = offerAllowed(c.db, c, offerById(c.db, req.params.id));
    if (o && o.status === 'open' && o.proposerTeam === c.team.id) { o.status = 'cancelled'; o.decidedBy = c.name; o.decidedAt = nowIso(); addChat(o, 'system', `Cancelled by @${c.name}.`); await save(); }
    back(res, '/team/trades', 'msg', 'cancelled');
  }));
  app.post('/team/trades/:id/reject', safe(async (req, res) => {
    const c = ctx(req, res); if (!c) return;
    const o = offerAllowed(c.db, c, offerById(c.db, req.params.id));
    if (o && o.status === 'open' && c.role === 'captain' && o.teams.includes(c.team.id)) { o.status = 'rejected'; o.decidedBy = c.name; o.decidedAt = nowIso(); addChat(o, 'system', `Rejected by @${c.name} (${c.team.name}).`); await save(); }
    back(res, '/team/trades', 'msg', 'rejected');
  }));
  app.get('/team/trades/:id/counter', safe((req, res) => {
    const c = ctx(req, res); if (!c) return;
    const o = offerAllowed(c.db, c, offerById(c.db, req.params.id));
    if (!o || o.status !== 'open') return back(res, '/team/trades', 'err', 'Only an open offer can be countered.');
    res.send(page(req, c, `Counter offer #${o.id}`, 'Change the deal and send it back. Offer #' + o.id + ' is closed when you send it, and the other captains accept the new one.', termsForm(c.db, c, o.teams, `/team/trades/${o.id}/counter`, o), '/team/trades'));
  }));
  app.post('/team/trades/:id/counter', safe((req, res) => locked(async () => {
    const c = ctx(req, res); if (!c) return;
    const { db } = c, old = offerAllowed(db, c, offerById(db, req.params.id));
    if (!old || old.status !== 'open') return back(res, '/team/trades', 'err', 'Only an open offer can be countered.');
    const r = buildOffer(db, c, { ...req.body, teams: old.teams }, old);
    if (r.err) return back(res, `/team/trades/${old.id}/counter`, 'err', r.err);
    db.nextOffer = (db.nextOffer || 1) + 1;
    old.status = 'countered'; old.counter = r.o.id; old.decidedBy = c.name; old.decidedAt = nowIso();
    addChat(old, 'system', `Countered by @${c.name} with offer #${r.o.id}.`);
    addChat(r.o, 'system', `Counter-offer to #${old.id} by @${c.name} (${c.role} of ${c.team.name}). ${c.team.name} has agreed. The other captains need to accept.`);
    db.tradeOffers.push(r.o);
    await save();
    res.redirect(`/team/trades/${r.o.id}?msg=countered`);
  })));

  // Moves everything in an accepted offer. Returns the saved record of what moved (for the Transactions and a reversal).
  function applyOffer(db, o, by) {
    const involved = o.teams.map((id) => db.teams[id]);
    const snapshot = { teams: Object.fromEntries(involved.map((t) => [t.id, { captains: [...(t.captains || [])], reps: [...(t.reps || [])], captainPid: t.captainPid || null, repPid: t.repPid || null, captain: t.captain || '', needsRep: !!t.needsRep, firstPlays: t.firstPlays | 0, lastPlays: t.lastPlays | 0, tags: Object.fromEntries(t.roster.map((p) => [p.id, p.tag || ''])) }])) };
    const gone = Object.fromEntries(involved.map((t) => [t.id, new Set(movesOf(o, t.id, 'player').map((m) => m.pid))]));
    // Games already played keep the rosters they had (see settle.js rosterOf): coins and stats on them must not change.
    for (const g of db.games) {
      if (g.era !== 'four-team' || g.rosterSnap || !(o.teams.includes(g.home) || o.teams.includes(g.away)) || !(g.scoredAt || (g.date && g.date < today()))) continue;
      g.rosterSnap = { [g.home]: db.teams[g.home].roster.map((p) => ({ id: p.id, name: p.name })), [g.away]: db.teams[g.away].roster.map((p) => ({ id: p.id, name: p.name })) };
    }
    const moved = [];
    for (const m of o.moves.filter((x) => x.type === 'player')) {
      const from = db.teams[m.from], to = db.teams[m.to];
      const i = from.roster.findIndex((p) => p.id === m.pid), [p] = from.roster.splice(i, 1);
      let nid = p.id, n = 2;
      while (to.roster.some((x) => x.id === nid)) nid = `${p.id}-${n++}`;
      p.id = nid; to.roster.push(p);
      moved.push({ pid: m.pid, newPid: nid, name: p.name, from: m.from, to: m.to });
    }
    for (const m of o.moves.filter((x) => x.type === 'plays')) {
      const k = m.kind === 'first' ? 'firstPlays' : 'lastPlays';
      db.teams[m.from][k] = Math.max(0, (db.teams[m.from][k] | 0) - m.n); db.teams[m.to][k] = (db.teams[m.to][k] | 0) + m.n;
    }
    // Captain and rep: a traded captain hands the team to the rep, who must then name a new rep; a traded rep leaves the
    // captain to name a new one. Whoever is traded is a regular player on the new team.
    for (const t of involved) {
      const capOut = gone[t.id].has(t.captainPid), repOut = gone[t.id].has(t.repPid);
      if (capOut) { const rep = t.repPid; t.captainPid = rep; t.captain = nameOf(t, rep); t.captains = [...(t.reps || [])]; t.reps = []; t.repPid = null; t.needsRep = true; }
      else if (repOut) { t.reps = []; t.repPid = null; t.needsRep = true; }
    }
    for (const t of involved) retag(t);
    // Transactions: one line for every pair of teams that swapped anything.
    db.transactions = db.transactions || []; db.nextTx = db.nextTx || 1;
    const pairs = new Map(), key = (a, b) => [a, b].sort().join('|');
    for (const m of o.moves) { const k = key(m.from, m.to); if (!pairs.has(k)) pairs.set(k, [m.from < m.to ? m.from : m.to, m.from < m.to ? m.to : m.from]); }
    const txIds = [];
    for (const [A, B] of pairs.values()) {
      const side = (from, to) => ({ names: moved.filter((x) => x.from === from && x.to === to).map((x) => x.name), f: o.moves.filter((m) => m.type === 'plays' && m.kind === 'first' && m.from === from && m.to === to).reduce((s, m) => s + m.n, 0), l: o.moves.filter((m) => m.type === 'plays' && m.kind === 'last' && m.from === from && m.to === to).reduce((s, m) => s + m.n, 0) });
      let a = side(A, B), b = side(B, A), T1 = A, T2 = B;
      if (!a.names.length && !a.f && !a.l) { [a, b, T1, T2] = [b, a, B, A]; } // read it from the team that sends something
      const tx = { id: db.nextTx++, date: today(), type: 'trade', team: T1, team2: T2, out: a.names, in: b.names, note: `Team trade #${o.id}${o.teams.length > 2 ? ` (${o.teams.length} teams)` : ''}, agreed by ${o.teams.map((id) => '@' + (o.accepts[id] && o.accepts[id].by)).join(', ')}`, offer: o.id };
      if (a.f || a.l || b.f || b.l) { tx.firstOut = a.f; tx.lastOut = a.l; tx.firstIn = b.f; tx.lastIn = b.l; }
      db.transactions.push(tx); txIds.push(tx.id);
    }
    o.status = 'accepted'; o.decidedAt = nowIso(); o.decidedBy = by;
    o.applied = { moved, snapshot, txIds, at: o.decidedAt };
    return o.applied;
  }
  // Tags on a roster follow the captain and rep players; everyone else carries his draft round (or none).
  function retag(t) {
    for (const p of t.roster) {
      if (p.id === t.captainPid) p.tag = 'C';
      else if (p.id === t.repPid) p.tag = 'TR';
      else if (p.tag === 'C' || p.tag === 'TR') p.tag = draftTag(p.name);
    }
  }
  app.post('/team/trades/:id/accept', safe((req, res) => locked(async () => {
    const c = ctx(req, res); if (!c) return;
    const { db } = c, o = offerAllowed(db, c, offerById(db, req.params.id));
    const to = (m) => back(res, `/team/trades/${req.params.id}`, 'err', m);
    if (!o || o.status !== 'open') return back(res, '/team/trades', 'err', 'That offer is not open.');
    if (c.role !== 'captain' || !o.teams.includes(c.team.id)) return to('Only the captain of a team in the trade can accept.');
    if (o.accepts[c.team.id]) return to('Your team has already agreed.');
    if (c.team.needsRep) return to('Name your new rep first.');
    const bad = checkOffer(db, o);
    if (bad) return to(bad);
    o.accepts[c.team.id] = { by: c.name, at: nowIso() };
    addChat(o, 'system', `Accepted by @${c.name} (${c.team.name}).`);
    if (o.teams.every((id) => o.accepts[id])) {
      applyOffer(db, o, c.name);
      addChat(o, 'system', 'Every captain accepted. The players and plays have moved.');
      // Other open offers that used the same players are closed: the deal they described is gone.
      const pids = new Set(o.applied.moved.map((m) => m.pid));
      for (const x of db.tradeOffers) if (x !== o && x.status === 'open' && x.moves.some((m) => m.type === 'player' && pids.has(m.pid))) { x.status = 'cancelled'; x.decidedBy = 'system'; x.decidedAt = nowIso(); addChat(x, 'system', `A player in this offer was traded in offer #${o.id}, so it was cancelled.`); }
      await save();
      return res.redirect(`/team/trades/${o.id}?msg=done`);
    }
    await save();
    res.redirect(`/team/trades/${o.id}?msg=accepted`);
  })));

  // The commissioner reverses an accepted team trade: everything goes back and the captains and reps are put back as they were.
  app.post('/admin/transactions/:id/reverse', requireAdmin, safe((req, res) => locked(async () => {
    const db = load();
    const tx = (db.transactions || []).find((x) => String(x.id) === req.params.id);
    const o = tx && tx.offer && offerById(db, tx.offer);
    const fail = (m) => res.redirect('/admin/transactions?err=' + encodeURIComponent(m));
    if (!o || o.status !== 'accepted' || !o.applied) return fail('That trade can not be reversed (it is not a team-panel trade, or it was already reversed).');
    const { moved, snapshot } = o.applied;
    for (const m of moved) if (!db.teams[m.to].roster.some((p) => p.id === m.newPid)) return fail(`${m.name} is no longer on ${db.teams[m.to].name}, so this trade can not be reversed automatically.`);
    for (const m of o.moves.filter((x) => x.type === 'plays')) { const k = m.kind === 'first' ? 'firstPlays' : 'lastPlays'; if ((db.teams[m.to][k] | 0) < m.n) return fail(`${db.teams[m.to].name} no longer has the ${m.kind} plays it was given.`); }
    for (const m of moved) {
      const to = db.teams[m.to], from = db.teams[m.from], i = to.roster.findIndex((p) => p.id === m.newPid), [p] = to.roster.splice(i, 1);
      let nid = m.pid, n = 2;
      while (from.roster.some((x) => x.id === nid)) nid = `${m.pid}-${n++}`;
      p.id = nid; from.roster.push(p);
    }
    for (const m of o.moves.filter((x) => x.type === 'plays')) {
      const k = m.kind === 'first' ? 'firstPlays' : 'lastPlays';
      db.teams[m.to][k] = (db.teams[m.to][k] | 0) - m.n; db.teams[m.from][k] = (db.teams[m.from][k] | 0) + m.n;
    }
    for (const [tid, s] of Object.entries(snapshot.teams)) {
      const t = db.teams[tid];
      t.captains = [...s.captains]; t.reps = [...s.reps]; t.captainPid = s.captainPid; t.repPid = s.repPid; t.captain = s.captain;
      if (s.needsRep) t.needsRep = true; else delete t.needsRep;
      for (const p of t.roster) if (p.id in s.tags) p.tag = s.tags[p.id];
    }
    db.nextTx = db.nextTx || 1;
    for (const id of o.applied.txIds) {
      const t0 = db.transactions.find((x) => x.id === id);
      if (!t0) continue;
      t0.reversed = true;
      db.transactions.push({ id: db.nextTx++, date: today(), type: 'trade', team: t0.team2, team2: t0.team, out: t0.out || [], in: t0.in || [], firstOut: t0.firstOut || 0, lastOut: t0.lastOut || 0, firstIn: t0.firstIn || 0, lastIn: t0.lastIn || 0, note: `Reversal of team trade #${o.id} by the commissioner`, reversal: o.id });
    }
    o.status = 'reversed'; o.reversedAt = nowIso();
    addChat(o, 'system', 'The commissioner reversed this trade.');
    await save();
    res.redirect('/admin/transactions?saved=1');
  })));

  // ---------- trade rules (public) ----------
  app.get('/trade-rules', (req, res) => {
    res.send(layout(req, 'Trade rules', pageHead('Trades', 'Trade rules', 'How teams trade in the 4-team MFL.') + `<div class="wrap"><div class="card prose">
      <h2>Who can trade</h2>
      <p>Any team can trade with any other team, and a trade can have <b>3 or 4 teams</b>. A team's <b>captain or rep</b> can send an offer; no one else has to approve it for their own team. Every <b>other team's captain</b> has to accept. A deal with several teams happens only when every captain has accepted. The commissioner does not approve trades, but can reverse one.</p>
      <h2>What can be traded</h2>
      <p>Players, and first plays and last plays. Trading a player back to the team he came from is fine. You can have as many open offers as you like.</p>
      <h2>Offers and chat</h2>
      <p>Every offer has its own chat for the captains and reps in it. Anyone in the trade can send a <b>counter-offer</b>: it replaces the old offer, the team that countered has agreed to it, and the other captains accept the new one.</p>
      <h2>Roster limits</h2>
      <p>After a trade every team in it must have <b>at least ${MIN_ROSTER} and at most ${MAX_ROSTER} players</b> (a team can't play a game with fewer than ${MIN_ROSTER}). A trade that breaks that can't be sent or accepted.</p>
      <h2>Captains and reps</h2>
      <p>Every team always has exactly one captain and one rep. If a team's <b>captain is traded away</b>, the team's rep becomes the captain and must name a new rep. If a team's <b>rep is traded away</b>, the captain must name a new rep. A team can't trade away its captain and its rep in the same deal. A traded captain or rep is a regular player on his new team. Until a new rep is named, the team can't accept trades.</p>
      <h2>Deadline</h2>
      <p>The trade deadline is one week before the regular season ends: <b>${esc(shortDate(TRADE_DEADLINE))}, ${esc(TRADE_DEADLINE.slice(0, 4))}</b>. No trades after that day.</p>
      <h2>When a trade is accepted</h2>
      <p>The players and plays move at once, it is posted on the <a href="/transactions">Transactions</a> page, and the new roster counts from the next game. Stats stay with the player.</p>
      <p class="muted">Captains and reps start a trade on the <a href="/team/trades">team panel</a>.</p></div></div>`));
  });

  // ---------- manage the team (captain) ----------
  const needCaptain = (c, res, path) => { if (c.role !== 'captain') { back(res, path, 'err', 'Only the captain can do that.'); return false; } return true; };
  const hex = (v, d) => (/^#[0-9a-f]{6}$/i.test(v || '') ? v : d);
  // The site account linked to a player (the commissioner links accounts to players), for the rep seat: only when it is exactly one.
  async function accountsFor(db, t, pid) {
    let users = [];
    try { users = await listDocs('users/'); } catch { users = []; }
    const hit = users.filter((u) => u.player && u.player.pid === pid && !TR.staffOf(db, u.name)).map((u) => u.name);
    return hit.length === 1 ? hit : [];
  }
  app.get('/team/manage', safe((req, res) => {
    const c = ctx(req, res); if (!c) return;
    const { db, team: t } = c, isCap = c.role === 'captain', pool = db.freeAgents || [];
    const ro = isCap ? '' : 'disabled';
    const body = `${isCap ? '' : '<div class="card"><p>Only your captain can change these. You can still see the team here.</p></div>'}
      <form method="post" action="/team/manage/identity" class="card form"><div class="card-h"><h2>${logo(t, 34)} Name, logo and colors</h2></div>
        <div class="fgrid"><label>Team name<input name="name" value="${esc(t.name)}" maxlength="30" required ${ro}></label>
        <label>Abbreviation<input name="abbr" value="${esc(t.abbr)}" maxlength="4" required ${ro}></label>
        <label>Primary color<input type="color" name="color" value="${esc(t.color)}" ${ro}></label>
        <label>Secondary color<input type="color" name="color2" value="${esc(t.color2)}" ${ro}></label>
        <label class="wide">Logo (PNG, JPG or SVG; big images are shrunk)<input type="file" accept="image/*" onchange="mflLogo(this)" ${ro}></label>
        <input type="hidden" name="logo" value=""><label class="chk"><input type="checkbox" name="clearLogo" ${ro}> Remove the logo</label></div>
        ${isCap ? '<div class="actions"><button class="btn">Save</button></div>' : ''}</form>
      <form method="post" action="/team/rep" class="card form" id="rep"><div class="card-h"><h2>Team rep</h2></div>
        <p>Rep now: <b>${esc(nameOf(t, t.repPid) || 'nobody: pick one')}</b>. Your team always has one rep. The rep can score games and propose trades, and cannot accept them.</p>
        <label>${t.repPid ? 'Change the rep to' : 'Name the rep'}<select name="pid" ${ro}>${t.roster.filter((p) => p.id !== t.captainPid && p.id !== t.repPid).map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}</select></label>
        ${isCap ? '<div class="actions"><button class="btn">Set the rep</button></div>' : ''}</form>
      <form method="post" action="/team/manage/announcement" class="card form"><div class="card-h"><h2>Team announcement</h2></div>
        <label class="wide">Shown on your team page<textarea name="text" rows="3" maxlength="300" ${ro}>${esc((t.announcement && t.announcement.text) || '')}</textarea></label>
        ${isCap ? '<div class="actions"><button class="btn">Post it</button></div>' : ''}</form>
      <div class="card"><div class="card-h"><h2>Roster</h2><span class="muted sm">${t.roster.length} of ${MAX_ROSTER} (at least ${MIN_ROSTER})</span></div>
        ${t.roster.map((p) => `<div class="tr-pick">${avatar(t, p, 30)}<span>${esc(p.name)} <small class="muted">${esc(tagName(p.tag))}</small></span>${isCap && p.id !== t.captainPid && p.id !== t.repPid ? `<form method="post" action="/team/manage/release" onsubmit="return confirm('Release ${esc(p.name)}? He becomes a free agent.')"><input type="hidden" name="pid" value="${esc(p.id)}"><button class="btn sm ghost danger">Release</button></form>` : ''}</div>`).join('')}
        ${isCap ? `<form method="post" action="/team/manage/sign" class="form" style="margin-top:12px"><div class="fgrid">
          ${pool.length ? `<label>Free agent<select name="pid"><option value="">Pick…</option>${pool.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}</select></label>` : ''}
          <label>Or a new player's name<input name="name" maxlength="40" placeholder="First Last"></label></div>
          <div class="actions"><button class="btn" ${t.roster.length >= MAX_ROSTER ? 'disabled' : ''}>Sign</button></div>${t.roster.length >= MAX_ROSTER ? `<p class="muted sm">The roster is full (${MAX_ROSTER}). Release someone first.</p>` : ''}</form>` : ''}</div>
      ${LOGO_UPLOAD_SCRIPT}`;
    res.send(page(req, c, 'Manage team', 'Name, logo, colors, rep, signings and the announcement.', body, '/team/manage'));
  }));
  app.post('/team/manage/identity', safe(async (req, res) => {
    const c = ctx(req, res); if (!c || !needCaptain(c, res, '/team/manage')) return;
    const { db, team: t } = c, b = req.body;
    const name = String(b.name || '').trim().slice(0, 30), abbr = String(b.abbr || '').trim().slice(0, 4).toUpperCase();
    if (!name || !abbr) return back(res, '/team/manage', 'err', 'A team needs a name and an abbreviation.');
    if (L.liveTeams(db).some((x) => x.id !== t.id && (lc(x.name) === lc(name) || lc(x.abbr) === lc(abbr)))) return back(res, '/team/manage', 'err', 'Another team already has that name or abbreviation.');
    t.name = name; t.abbr = abbr; t.color = hex(b.color, t.color); t.color2 = hex(b.color2, t.color2);
    if (b.clearLogo) t.logo = null;
    else if (/^data:image\/(png|jpe?g|gif|webp|svg\+xml);base64,/.test(b.logo || '') && b.logo.length < 3000000) { t.logo = b.logo; shrinkLogos(db); }
    await save();
    back(res, '/team/manage', 'msg', 'saved');
  }));
  app.post('/team/manage/announcement', safe(async (req, res) => {
    const c = ctx(req, res); if (!c || !needCaptain(c, res, '/team/manage')) return;
    const text = String(req.body.text || '').trim().slice(0, 300);
    if (text) c.team.announcement = { text, by: c.name, at: nowIso() }; else delete c.team.announcement;
    await save();
    back(res, '/team/manage', 'msg', 'saved');
  }));
  app.post('/team/rep', safe((req, res) => locked(async () => {
    const c = ctx(req, res); if (!c || !needCaptain(c, res, '/team/manage')) return;
    const { db, team: t } = c, pid = String(req.body.pid || '');
    const p = t.roster.find((x) => x.id === pid);
    if (!p || pid === t.captainPid) return back(res, '/team/manage', 'err', 'Pick a player on your team who is not the captain.');
    t.repPid = pid; t.reps = await accountsFor(db, t, pid); delete t.needsRep; retag(t);
    await save();
    res.redirect('/team/manage?msg=rep' + (t.reps.length ? '' : '&err=' + encodeURIComponent(`${p.name} is the rep. He has no site account linked yet, so the commissioner has to add his account on Captains & reps.`)));
  })));
  const txLog = (db, tx) => { db.transactions = db.transactions || []; db.nextTx = db.nextTx || 1; db.transactions.push({ id: db.nextTx++, date: today(), ...tx }); };
  app.post('/team/manage/sign', safe((req, res) => locked(async () => {
    const c = ctx(req, res); if (!c || !needCaptain(c, res, '/team/manage')) return;
    const { db, team: t } = c, pid = String(req.body.pid || ''), name = String(req.body.name || '').trim().slice(0, 40);
    if (t.roster.length >= MAX_ROSTER) return back(res, '/team/manage', 'err', `A team can have at most ${MAX_ROSTER} players. Release someone first.`);
    let p = pid && (db.freeAgents || []).find((x) => x.id === pid), fromPool = !!p;
    if (!p) {
      if (name.length < 2) return back(res, '/team/manage', 'err', 'Pick a free agent or type a name.');
      if (L.liveTeams(db).some((x) => x.roster.some((q) => lc(q.name) === lc(name)))) return back(res, '/team/manage', 'err', `${name} is already on a team.`);
      const old = (db.freeAgents || []).find((x) => lc(x.name) === lc(name));
      if (old) { p = old; fromPool = true; } else { let id = slug(name), n = 2; while (L.liveTeams(db).some((x) => x.roster.some((q) => q.id === id)) || Object.values(db.teams).some((x) => x.roster.some((q) => q.id === id && lc(q.name) !== lc(name)))) id = `${slug(name)}-${n++}`; p = { id, name, tag: '' }; }
    }
    if (fromPool) db.freeAgents = db.freeAgents.filter((x) => x !== p);
    p.tag = 'FA'; t.roster.push(p);
    txLog(db, { type: 'signing', team: t.id, in: [p.name], note: `Signed by @${c.name}` });
    await save();
    back(res, '/team/manage', 'msg', 'signed');
  })));
  app.post('/team/manage/release', safe((req, res) => locked(async () => {
    const c = ctx(req, res); if (!c || !needCaptain(c, res, '/team/manage')) return;
    const { db, team: t } = c, i = t.roster.findIndex((p) => p.id === req.body.pid);
    if (i < 0) return back(res, '/team/manage', 'err', 'That player is not on your team.');
    const p = t.roster[i];
    if (p.id === t.captainPid || p.id === t.repPid) return back(res, '/team/manage', 'err', 'The captain and the rep can not be released.');
    if (t.roster.length <= MIN_ROSTER) return back(res, '/team/manage', 'err', `A team needs at least ${MIN_ROSTER} players.`);
    t.roster.splice(i, 1); p.tag = 'FA'; delete p.ir;
    db.freeAgents = [...(db.freeAgents || []), p];
    txLog(db, { type: 'release', team: t.id, out: [p.name], note: `Released by @${c.name}` });
    await save();
    back(res, '/team/manage', 'msg', 'released');
  })));

  // ---------- schedule ----------
  app.get('/team/schedule', safe((req, res) => {
    const c = ctx(req, res); if (!c) return;
    const { db, team: t } = c, td = today();
    const games = db.games.filter((g) => g.era === 'four-team' && (g.home === t.id || g.away === t.id)).sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`));
    const row = (g) => { const o = db.teams[g.home === t.id ? g.away : g.home], mineScore = g.home === t.id ? g.homeScore : g.awayScore, theirs = g.home === t.id ? g.awayScore : g.homeScore;
      return `<tr class="${g.date === td ? 'today' : ''}"><td class="l">${esc(shortDate(g.date))}</td><td>${esc(time12(g.time))}</td><td class="l">${g.home === t.id ? 'vs' : 'at'} <a href="/games/${esc(g.id)}">${esc(o.name)}</a></td><td class="l">${esc(L.fieldName(g))}</td><td>${S.isFinal(g) ? `${mineScore > theirs ? 'W' : mineScore < theirs ? 'L' : 'T'} ${mineScore}–${theirs}` : statusBadge(g)}</td></tr>`; };
    res.send(page(req, c, 'Schedule', `Every game for the ${esc(t.name)}. <a href="/calendar.ics">Add the league to your calendar</a>.`, `<div class="card"><div class="scroll"><table class="tbl"><thead><tr><th class="l">Date</th><th>Time</th><th class="l">Opponent</th><th class="l">Field</th><th>Result</th></tr></thead><tbody>${games.map(row).join('') || '<tr><td colspan="5" class="muted">No games yet.</td></tr>'}</tbody></table></div></div>`, '/team/schedule'));
  }));

  // ---------- depth chart ----------
  app.get('/team/depth', safe((req, res) => {
    const c = ctx(req, res); if (!c) return;
    const { team: t } = c, d = t.depth || {}, isCap = true; // captains, reps and helpers all set the depth chart
    const sel = (key, i) => `<select name="d_${key}_${i}" ${isCap ? '' : 'disabled'}><option value="">${i === 0 ? 'Starter' : 'Backup ' + i}</option>${t.roster.map((p) => `<option value="${esc(p.id)}" ${(d[key] || [])[i] === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>`;
    res.send(page(req, c, 'Depth chart', `Who plays where. ${isCap ? 'It shows on your team page.' : 'Only your captain can change it.'}`, `
      ${isCap ? `<form method="post" action="/team/depth" class="card form"><div class="depth-grid edit">${POS.map(([k, n]) => `<div class="depth-pos"><small>${esc(n)}</small>${[0, 1, 2].map((i) => sel(k, i)).join('')}</div>`).join('')}</div>
      <div class="actions"><button class="btn">Save the depth chart</button></div></form>`
      // Reps see it read-only, as names (disabled dropdowns looked like they were broken)
      : `<div class="card"><p class="note">Only your captain can change the depth chart. This is how it is set now.</p><div class="depth-grid">${POS.map(([k, n]) => { const ps = (d[k] || []).map((id) => t.roster.find((p) => p.id === id)).filter(Boolean); return `<div class="depth-pos"><small>${esc(n)}</small>${ps.length ? `<div class="depth-st">${esc(ps[0].name)}</div>${ps.length > 1 ? `<div class="depth-bk"><span>Backups</span> ${ps.slice(1).map((p) => esc(p.name)).join(', ')}</div>` : ''}` : '<div class="depth-bk">Not set</div>'}</div>`; }).join('')}</div></div>`}`, '/team/depth'));
  }));
  app.post('/team/depth', safe(async (req, res) => {
    const c = ctx(req, res); if (!c) return; // captain or rep (ctx only lets team staff in)
    const { team: t } = c, ok = new Set(t.roster.map((p) => p.id)), depth = {};
    for (const [k] of POS) {
      const list = [];
      for (let i = 0; i < 3; i++) { const v = req.body[`d_${k}_${i}`]; if (v && ok.has(v) && !list.includes(v)) list.push(v); }
      if (list.length) depth[k] = list;
    }
    if (Object.keys(depth).length) t.depth = depth; else delete t.depth;
    await save();
    back(res, '/team/depth', 'msg', 'saved');
  }));

  return { scoreState, checkOffer, applyOffer, TRADE_DEADLINE, MIN_ROSTER, MAX_ROSTER };
};
module.exports.TRADE_DEADLINE = TRADE_DEADLINE;
