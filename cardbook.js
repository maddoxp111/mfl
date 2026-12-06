// The Card Book: every card in the game, which ones you have, and which packs can drop each one.
const cards = require('./cards');

module.exports = function cardbook(app, h) {
  const { esc, icon, layout, pickHead, pickNav } = h;

  // Can this pack drop this card? Mirrors cards.openPack: the pack's pool, rarity boosts and the starter rule.
  function canDrop(P, type, c) {
    if (cards.packInfo.canDrop) return cards.packInfo.canDrop(h.load(), type, c, P);
    if (type === 'starter') return c.variant === 'base';
    if (!!P.sets !== !!c.set) return false; // set cards only come from set packs
    if (P.pool && !P.pool(c)) return false;
    if (c.rarity !== 'doh' && P.boost && P.boost[c.rarity] === 0) return false;
    return true;
  }

  app.get('/pickem/cards/book', async (req, res, next) => {
    try {
      const db = h.load(), name = h.currentUser(req);
      const { user, acct } = await h.loadAccount(db, name);
      const own = user ? cards.collection(user) : {};
      // Hidden cards (Big Doh Mi) are not in the book until you pull one.
      const all = cards.catalog(db).filter((c) => !c.hidden || own[c.id]);
      const types = cards.packTypes(db).map((t) => ({ t, P: cards.packInfo(db, t) }));
      const teams = cards.cardTeams(db).filter((t) => t.roster.length);
      const q = req.query, show = ['owned', 'missing'].includes(q.show) ? q.show : 'all', team = db.teams[q.team] ? q.team : '';
      // The GTA Launch Set has its own tab (it is not in a series).
      const tab = q.tab === 'sets' ? 'sets' : q.tab === 'weekly' ? 'weekly' : q.tab === 'gta' ? 'gta' : 'classic', set = tab === 'gta' ? cards.SET_MAP.get('gta') : cards.SET_MAP.get(String(q.set || '')) || null;
      const taken = new Set((await h.listDocs('users/')).flatMap((u) => Object.keys(cards.collection(u))).filter((id) => cards.cardInfo(db, id)?.one));

      // Group cards by card type, in the game's variant order.
      // Classic tab: the original card types. Sets tab: one set at a time (its 5 parallels).
      const byVariant = new Map();
      for (const c of all) (byVariant.get(c.variant) || byVariant.set(c.variant, []).get(c.variant)).push(c);
      const groups = cards.VARIANTS.filter((v) => (tab === 'weekly' ? !!v.week : tab === 'classic' ? !v.set && !v.week : set && v.set === set.id)).map((v) => ({ v, list: byVariant.get(v.id) || [] })).filter((g) => g.list.length);
      const totalOwned = all.filter((c) => own[c.id]).length;
      const packName = ({ t, P }) => (P.free ? `${P.name} (free)` : P.name);
      const qs = (o) => '?' + new URLSearchParams(Object.entries({ tab: tab === 'classic' ? '' : tab, set: tab === 'gta' ? '' : set?.id || '', show, team, ...o }).filter(([, x]) => x && x !== 'all')).toString();
      // Set picker: every series with its sets and your progress in each.
      const setPicker = () => cards.SERIES.map(([sid, sname, list]) => `<section class="cb-series"><h3>${esc(sname)}</h3><div class="cb-sets">${list.map(([id]) => {
        const st = cards.SET_MAP.get(id), cs = all.filter((c) => c.set === id), got = cs.filter((c) => own[c.id]).length;
        return `<a class="cb-set" href="?tab=sets&set=${esc(id)}" style="--s1:${st.c1};--s2:${st.c2}"><span class="cb-set-e">${st.emoji}</span><b>${esc(st.name)}</b><small>${got}/${cs.length}</small>${cards.PERKS && cards.PERKS[id] ? `<small class="cb-set-perk">⚡ ${esc(cards.PERKS[id].name)}</small>` : ''}<span class="cb-prog"><i style="width:${cs.length ? Math.round((got / cs.length) * 100) : 0}%"></i></span></a>`;
      }).join('')}</div></section>`).join('');

      const body = tab === 'sets' && !set ? setPicker() : groups.map(({ v, list }) => {
        const got = list.filter((c) => own[c.id]).length;
        // Packs that can drop this type for every player, and packs that only drop some players' versions.
        const everyone = types.filter((x) => list.every((c) => canDrop(x.P, x.t, c)));
        const some = types.filter((x) => !everyone.includes(x) && list.some((c) => canDrop(x.P, x.t, c)));
        const shown = list.filter((c) => (!team || c.t.id === team) && (show === 'all' || (show === 'owned') === !!own[c.id]));
        if (!shown.length) return '';
        const c0 = list[0], R = cards.RARITIES[c0.rarity], P = cards.perkOf ? cards.perkOf(c0) : null, T = cards.tierOf ? cards.tierOf(c0.rarity) : null;
        // What every card of this type does, owned or not: perk, rating changes, rarity tier.
        const does = `<p class="cb-perk">${P ? `<b>⚡ ${esc(P.name)}</b>: ${esc(P.text)} <span class="muted">(${esc(P.when)})</span><br>` : ''}${cards.effectText ? `<span class="cb-fx">In game: ${esc(cards.effectText(c0))}</span>` : ''}${T ? `<br><span class="muted sm">${esc(R.name)} tier, ${esc(T.name)}: ${esc(T.text)}</span>` : ''}</p>`;
        return `<details class="card cb-group" ${got || set || q.type === v.id ? 'open' : ''} id="t-${esc(v.id)}">
          <summary><span class="rar-tag r-${c0.rarity}">${esc(R.name)}</span><b>${esc(v.spec === 'own' ? 'Signature' : v.label)}</b><span class="cb-mult">${c0.mult}×</span>${P ? `<span class="cb-sum-perk">⚡ ${esc(P.name)}</span>` : ''}
            <span class="cb-prog"><i style="width:${Math.round((got / list.length) * 100)}%"></i></span><span class="muted sm">${got}/${list.length}</span>${icon('chev')}</summary>
          ${does}
          <div class="cb-packs"><small>Found in</small>${everyone.map((x) => `<a class="cb-pk ${x.P.free ? 'free' : ''}" href="/pickem/packs">${esc(packName(x))}</a>`).join('') || '<span class="muted sm">No pack drops these right now.</span>'}
            ${some.length ? `<span class="muted sm cb-some">Some players also in: ${some.map((x) => esc(x.P.name)).join(', ')}</span>` : ''}
            ${v.one ? `<span class="muted sm cb-some">1 of 1: once someone pulls one, nobody else can.</span>` : ''}
            ${c0.hidden ? `<span class="muted sm cb-some">A hidden card. You found it.</span>` : ''}</div>
          <div class="mgrid">${shown.map((c) => {
            const extra = some.filter((x) => canDrop(x.P, x.t, c)).map((x) => x.P.name);
            const gone = c.one && taken.has(c.id) && !own[c.id];
            return `<div class="mcell ${own[c.id] ? 'owned' : 'missing'}">${h.cardArt(db, c, { small: true, count: own[c.id] })}
              <small class="cb-st ${own[c.id] ? 'have' : ''}">${own[c.id] ? `✓ You have ${own[c.id] > 1 ? own[c.id] : 'it'}` : gone ? 'Already pulled by someone' : extra.length ? `Also: ${esc(extra.join(', '))}` : 'Not yet'}</small></div>`;
          }).join('')}</div></details>`;
      }).join('');

      // The GTA Launch Set's header: the set logo over its painted backdrop, the perk and what each parallel does.
      const gtaHead = (st) => { const pk = cards.PERKS[st.id], cs = all.filter((c) => c.set === st.id), got = cs.filter((c) => own[c.id]).length;
        return `<div class="card cb-gtahead">${h.gtaLogo ? h.gtaLogo('gl-book', db) : ''}<div class="cb-gt-in"><p>${esc(st.full)}: every player on his own painted cover, in two designs: Cover and Vice City. ${got ? `You have <b>${got}</b> of ${cs.length}.` : `${cs.length} cards to collect.`} They only come from the Cover Pack and the Vice City Pack in the <a href="/pickem/packs#g-gta">shop</a>.</p>
          ${pk ? `<p class="cb-perk"><b>⚡ ${esc(pk.name)}</b>: ${esc(pk.text)} <span class="muted">(${esc(pk.when)})</span>. Rarer versions make it stronger.</p>` : ''}
          <ul class="perk-list">${[...Object.values(cards.GTA_DESIGNS || {}).flatMap((D) => D.pars.map((x) => ({ ...x, label: `${D.name} ${x.label}`, d: D })))].map((x) => { const T = cards.tierOf(x.rarity); return `<li><b>${esc(x.label || 'Base')}</b> <span class="muted sm">${[cards.RARITIES[x.rarity].name !== (x.label || 'Base') ? esc(cards.RARITIES[x.rarity].name) : '', `${esc(T.name)} tier`, `${x.mult}×`].filter(Boolean).join(' · ')}</span><small>${esc(cards.effectText(x.d ? `set-${st.id}-${Object.keys(cards.GTA_DESIGNS).find((k) => cards.GTA_DESIGNS[k] === x.d)}-${x.id}` : ''))}</small></li>`; }).join('')}</ul></div></div>`; };
      res.send(layout(req, 'Card Book', pickHead(user, acct, 'cards') + `<div class="wrap">${pickNav('/pickem/cards/book', name)}
        <div class="card cb-head"><div><div class="kicker">${icon('star')} Card Book</div><h2>Every card in the MFL</h2>
          <p class="muted">${all.length.toLocaleString('en-US')} cards: ${all.filter((c) => !c.set).length} classic cards and ${all.filter((c) => c.set).length.toLocaleString('en-US')} in ${cards.SETS.length + 1} card sets (counting the GTA Launch Set). ${user ? `You have <b>${totalOwned.toLocaleString('en-US')}</b> of them.` : '<a href="/pickem/login?next=/pickem/cards/book">Log in</a> to see which ones you have.'} Each section lists the packs that can drop it.</p>
          ${user ? `<div class="cb-prog big"><i style="width:${((totalOwned / all.length) * 100).toFixed(1)}%"></i></div>` : ''}</div></div>
        <div class="seg cb-tabs"><a class="${tab === 'classic' ? 'on' : ''}" href="?">Classic cards</a><a class="${tab === 'sets' ? 'on' : ''}" href="?tab=sets">Card sets (${cards.SETS.length})</a><a class="${tab === 'weekly' ? 'on' : ''}" href="?tab=weekly">Weekly cards</a><a class="cb-tab-gta ${tab === 'gta' ? 'on' : ''}" href="?tab=gta">GTA Launch Set <em>New</em></a></div>${tab === 'weekly' ? `<p class="muted sm cb-wknote">Each week's cards only come from that week's Weekly Packs. When the week ends they're never made again.</p>` : ''}
        ${tab === 'gta' && set ? gtaHead(set) : set ? `<div class="card cb-sethead" style="--s1:${set.c1};--s2:${set.c2}"><a class="muted sm" href="?tab=sets">${icon('arrow')} All sets</a><h2>${set.emoji} ${esc(set.name)}</h2><p class="muted">${esc(set.seriesName)} series · “${esc(set.quote)}” · 5 versions of every player: Base, Silver, Gold, Prism and Black.</p>
          ${cards.PERKS && cards.PERKS[set.id] ? `<p class="cb-perk"><b>⚡ ${esc(cards.PERKS[set.id].name)}</b>: ${esc(cards.PERKS[set.id].text)} <span class="muted">(${esc(cards.PERKS[set.id].when)})</span>. Rarer parallels make it stronger.</p>` : ''}
          ${cards.effectText ? `<ul class="perk-list">${cards.PARALLELS.map((x) => { const v = `set-${set.id}-${x.id}`; const T = cards.tierOf ? cards.tierOf(x.rarity) : null; return `<li><b>${esc(x.label || 'Base')}</b> <span class="muted sm">${[cards.RARITIES[x.rarity].name !== (x.label || 'Base') ? esc(cards.RARITIES[x.rarity].name) : '', T ? esc(T.name) + ' tier' : ''].filter(Boolean).join(' · ')}</span><small>${esc(cards.effectText(v))}</small></li>`; }).join('')}</ul>` : ''}</div>` : ''}
        ${tab === 'classic' || set ? `<div class="cb-filters">
          <div class="seg mini">${[['all', 'All'], ['owned', 'Have'], ['missing', 'Need']].map(([k, n]) => `<a class="${show === k ? 'on' : ''}" href="${qs({ show: k })}">${n}</a>`).join('')}</div>
          <div class="seg mini"><a class="${team ? '' : 'on'}" href="${qs({ team: '' })}">Both teams</a>${teams.map((t) => `<a class="${team === t.id ? 'on' : ''}" href="${qs({ team: t.id })}">${esc(t.name)}</a>`).join('')}</div>
          ${tab === 'classic' ? `<select onchange="location.hash=this.value;document.getElementById(this.value.slice(1)).open=true"><option value="">Jump to a card type…</option>${groups.map(({ v }) => `<option value="#t-${esc(v.id)}">${esc(v.spec === 'own' ? 'Signature' : v.label)}</option>`).join('')}</select>` : ''}
        </div>` : ''}
        ${body || '<p class="muted">Nothing matches those filters.</p>'}
      </div>`));
    } catch (e) { next(e); }
  });
};
