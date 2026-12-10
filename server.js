const express = require('express');
const crypto = require('crypto');
const path = require('path');
const { load, save, refresh, putMedia, getMedia, slug, putDoc, getDoc, listDocs, deleteDoc, exportAll, importAll } = require('./db');
const pk = require('./pickem');
const SCHOOL = require('./schoolcal');
const ai = require('./ai');
const tts = require('./tts');
const cards = require('./cards');
const sv = require('./survivor');
const badges = require('./badges');
const updates = require('./updates');
const PP = require('./playerpay');
const L = require('./league');
let LP = null; // leaguepages.js, mounted below
let EX = null; // extras.js, mounted below
const TR = require('./teamroles');
const lc = TR.lc;
const EMO = require('./emotes');

const app = express();
const PORT = process.env.PORT || 3000;
// Admin password: the ADMIN_PASSWORD variable if set; otherwise it's created on the
// first visit to /admin/login and kept (hashed) in the data folder with a random
// cookie-signing secret, so nothing secret has to live in this public repo.
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || null;
const AUTH_FILE = path.join(require('./db').DATA_DIR, 'admin.json');
const adminAuth = (() => {
  if (ADMIN_PASSWORD) return {};
  let a = {};
  try { a = JSON.parse(require('fs').readFileSync(AUTH_FILE, 'utf8')); } catch {}
  if (!a.secret) {
    a.secret = crypto.randomBytes(32).toString('hex');
    require('fs').mkdirSync(path.dirname(AUTH_FILE), { recursive: true });
    require('fs').writeFileSync(AUTH_FILE, JSON.stringify(a));
  }
  return a;
})();
const SECRET = process.env.SESSION_SECRET || (ADMIN_PASSWORD ? crypto.createHash('sha256').update('mfl:' + ADMIN_PASSWORD).digest('hex') : adminAuth.secret);
// Nov 7, 2026: the admin password was reset and every admin session signed out, after someone with admin access gave out
// billions of coins. Only a one-way hash of the new password lives here; it wins over the old password everywhere.
const ADMIN_RESET = { salt: '9c19352d57714248e6b67edd993fccf4', hash: '2ad74e995de6c7521b453e96173abcc194261e01bf300efb25d7e5e0c353d5fb' };
const ADMIN_GEN = 'a2.'; // part of every admin cookie's signature: cookies from before the reset no longer work
const adminPasswordSet = () => !!(ADMIN_RESET || ADMIN_PASSWORD || adminAuth.hash);
function adminPasswordOk(p) {
  if (ADMIN_RESET) return typeof p === 'string' && p.length > 0 && pk.checkPin(ADMIN_RESET, p);
  if (ADMIN_PASSWORD) return p.length === ADMIN_PASSWORD.length && crypto.timingSafeEqual(Buffer.from(p), Buffer.from(ADMIN_PASSWORD));
  return !!adminAuth.hash && pk.checkPin(adminAuth, p);
}
const TZ = process.env.TZ_LEAGUE || 'America/Chicago';
const VENUE = 'Wildcat Stadium';
// Where a game is played: the 4-team league's two fields, or the stadium for the old games.
const venueOf = (g) => (g && g.era === 'four-team' ? L.fieldName(g) : VENUE);

// The site's one address. Every page names it in <link rel="canonical">, and robots.txt / sitemap.xml use it.
const SITE_URL = (process.env.SITE_URL || 'https://www.metcalffootballleague.com').replace(/\/+$/, '');
// A way for school staff, parents and players to reach whoever runs the site, shown on /about (set it on the server).
const CONTACT_EMAIL = /^[^\s@<>"]+@[^\s@<>"]+\.[a-z]{2,}$/i.test(process.env.CONTACT_EMAIL || '') ? process.env.CONTACT_EMAIL : '';
app.disable('x-powered-by');
// The site lives at ONE address (SITE_URL). Every other address that reaches this server shows the same pages, and web
// filters read "the same site under several hosts" as a proxy, so each of them is sent to the real address with a 301:
// the hosting company's address (*.up.railway.app), its raw TCP address (*.proxy.rlwy.net:port), the front end's own
// address (*.vercel.app) and a bare IP. The front end (Vercel) passes the address the visitor used in X-Forwarded-Host;
// a forwarded request without it is served as usual, so this can never loop. /healthz always answers 200 (the host's
// health check). CANONICAL_REDIRECT=0 turns this off.
const SITE_HOST = new URL(SITE_URL).host.toLowerCase();
const hostOnly = (h) => String(h || '').split(',')[0].trim().toLowerCase();
const strayHost = (h) => { const x = hostOnly(h).replace(/:\d+$/, ''); return /\.(up\.railway\.app|rlwy\.net|vercel\.app)$/.test(x) || /^\d{1,3}(\.\d{1,3}){3}$/.test(x); };
app.get('/healthz', (req, res) => res.type('text').send('ok'));
// The "coming soon" screen used while the 4-team MFL was built: everyone but a logged-in admin sees it while this is true.
// The admin panel, static files and media always stay reachable. Off since the Dec 4, 2026 launch.
const COMING_SOON = false;
const SOON_OPEN = /^\/(admin|static|media|healthz|robots\.txt|favicon)/;
app.use((req, res, next) => {
  if (!COMING_SOON || SOON_OPEN.test(req.path) || adminSession(req)) return next();
  res.status(503).set({ 'Retry-After': '86400', 'Cache-Control': 'no-store' }).type('html').send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>The new MFL is coming soon</title><meta name="robots" content="noindex"><link rel="icon" href="/static/mfl-logo.webp">
<style>*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:radial-gradient(1200px 600px at 50% -10%,#1d2233,#07080c 60%);color:#f2f4f8;font:16px/1.5 -apple-system,BlinkMacSystemFont,"SF Pro Display","Inter",system-ui,sans-serif;text-align:center;padding:32px 16px}
.w{max-width:760px;width:100%}.mfl{width:96px;height:96px;object-fit:contain;filter:drop-shadow(0 8px 30px rgba(0,0,0,.6))}h1{font-size:clamp(30px,7vw,54px);line-height:1.05;margin:18px 0 10px;letter-spacing:-.02em;font-weight:800}
p{color:#a3a9b8;margin:0 auto 28px;max-width:520px}.t{display:grid;grid-template-columns:repeat(4,1fr);gap:14px;align-items:center}.t img{width:100%;height:auto;max-height:110px;object-fit:contain;filter:drop-shadow(0 6px 18px rgba(0,0,0,.55))}
@media(max-width:560px){.t{grid-template-columns:repeat(2,1fr);gap:18px}}.k{display:inline-block;font-size:12px;letter-spacing:.14em;text-transform:uppercase;color:#8b93a7;border:1px solid #2a3042;border-radius:99px;padding:5px 12px;margin-top:30px}</style></head>
<body><div class="w"><img class="mfl" src="/static/mfl-logo.webp" alt="MFL"><h1>The new MFL is coming soon</h1><p>Four teams. Every school day. A brand-new site. The Metcalf Football League is getting rebuilt from the ground up.</p>
<div class="t"><img src="/static/teams/nightmare.webp" alt="Nightmare Squad"><img src="/static/teams/bigboys.webp" alt="The Big Boys"><img src="/static/teams/footballers.webp" alt="The Footballers"><img src="/static/teams/mm.webp" alt="M&amp;M"></div>
<span class="k">Metcalf Football League</span></div></body></html>`);
});
app.use((req, res, next) => {
  if (process.env.CANONICAL_REDIRECT === '0' || (req.method !== 'GET' && req.method !== 'HEAD')) return next();
  const fwd = req.headers['x-forwarded-host'], seen = fwd ? hostOnly(fwd) : req.headers['x-vercel-id'] ? SITE_HOST : hostOnly(req.headers.host);
  if (seen === SITE_HOST || !strayHost(seen)) return next();
  res.redirect(301, SITE_URL + req.originalUrl);
});
// Gzip pages (they're mostly repeated markup, so they shrink ~10x).
app.use((req, res, next) => {
  if (!/\bgzip\b/.test(req.headers['accept-encoding'] || '')) return next();
  const send = res.send.bind(res);
  res.send = (body) => {
    if (typeof body !== 'string' || body.length < 2048 || res.get('Content-Encoding')) return send(body);
    if (!res.get('Content-Type')) res.type('html');
    res.set({ 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' });
    return send(require('zlib').gzipSync(body, { level: 6 }));
  };
  next();
});
app.use(express.urlencoded({ extended: true, limit: '8mb' }));
const smallJson = express.json({ limit: '100kb' });
const saveJson = express.json({ limit: '1.5mb' }); // 3D Blitz career saves
app.use((req, res, next) => (req.path === '/admin/restore' ? next() : req.path.startsWith('/api/bf/save/') ? saveJson(req, res, next) : smallJson(req, res, next)));
// Scripts and styles go out gzipped (the game scripts are megabytes; they shrink ~5x). Each file is compressed once and kept
// until it changes. A URL with ?v= (assetUrl below) names one version of the file, so browsers keep it for a year.
const PUBLIC_DIR = path.join(__dirname, 'public');
const gzMemo = new Map();
app.get(/^\/static\/.+\.(js|css|json)$/, (req, res, next) => {
  if (!/\bgzip\b/.test(req.headers['accept-encoding'] || '')) return next();
  let rel;
  try { rel = decodeURIComponent(req.path.slice('/static/'.length)); } catch { return next(); }
  if (/(^|[\\/])\./.test(rel)) return next(); // no dotfiles, same as express.static
  const file = path.join(PUBLIC_DIR, rel);
  if (!file.startsWith(PUBLIC_DIR + path.sep)) return next();
  let st;
  try { st = require('fs').statSync(file); } catch { return next(); }
  if (!st.isFile()) return next();
  let c = gzMemo.get(file);
  if (!c || c.mtime !== st.mtimeMs) {
    const raw = require('fs').readFileSync(file);
    c = { mtime: st.mtimeMs, gz: require('zlib').gzipSync(raw, { level: 9 }), etag: '"' + crypto.createHash('md5').update(raw).digest('hex').slice(0, 16) + '-gz"' };
    gzMemo.set(file, c);
  }
  res.type(path.extname(file)).set({ 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding', ETag: c.etag,
    'Cache-Control': req.query.v ? 'public, max-age=31536000, immutable' : 'public, max-age=3600' });
  if (req.fresh) return res.status(304).end();
  res.set('Content-Length', String(c.gz.length)).end(c.gz);
});
app.use('/static', express.static(PUBLIC_DIR, { maxAge: '1h' }));
// The /static address of a file in public/, tagged with its content: the tag changes only when the file does.
const assetMemo = new Map();
function assetUrl(rel) {
  const file = path.join(PUBLIC_DIR, rel);
  let mtime;
  try { mtime = require('fs').statSync(file).mtimeMs; } catch { return '/static/' + rel; }
  let c = assetMemo.get(rel);
  if (!c || c.mtime !== mtime) { c = { mtime, v: crypto.createHash('md5').update(require('fs').readFileSync(file)).digest('hex').slice(0, 10) }; assetMemo.set(rel, c); }
  return `/static/${rel}?v=${c.v}`;
}
// Player photos, served from storage (keys are unique per upload, so cache hard).
app.get('/media/logo/:file', (req, res) => {
  const m = /^([a-z0-9-]+)-([0-9a-f]{10})\.[a-z+]+$/.exec(req.params.file);
  const t = m && load()?.teams?.[m[1]];
  const L = t && logoFile(t);
  if (!L) return res.status(404).end();
  res.set({ 'Content-Type': L.type, 'Cache-Control': `public, max-age=${L.hash === m[2] ? 31536000 : 300}, immutable` }).send(L.buf);
});
// The owner's GTA logo (Admin > GTA logo): a transparent PNG in storage. Each upload has its own key, so cache hard.
app.get('/media/gta/:key', async (req, res, next) => {
  try {
    if (!/^gta-logo-[a-z0-9]+\.png$/.test(req.params.key)) return res.status(404).end();
    const buf = await getMedia(req.params.key);
    if (!buf) return res.status(404).end();
    res.set({ 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=31536000, immutable' }).send(buf);
  } catch (e) { next(e); }
});
app.get('/media/:key', async (req, res, next) => {
  try {
    if (!/^[a-z0-9-]+\.jpg$/.test(req.params.key)) return res.status(404).end();
    const buf = await getMedia(req.params.key);
    if (!buf) return res.status(404).end();
    res.set({ 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=31536000, s-maxage=31536000, immutable' }).send(buf);
  } catch (e) { next(e); }
});
app.use(async (req, res, next) => {
  try { await refresh({ fresh: req.method === 'POST' }); next(); } catch (e) { next(e); }
});
// Rolling sessions: anyone who keeps using the site stays signed in. Cookies are
// signed with SESSION_SECRET, so redeploys and password changes don't sign anyone out.
app.use((req, res, next) => {
  if (req.method === 'GET' && !req.path.startsWith('/static') && !req.path.startsWith('/media')) {
    const c = readCookies(req);
    const left = (v) => Number(String(v || '').split('.')[v && v.split('.').length === 3 ? 1 : 0]) - Date.now();
    const name = currentUser(req);
    if (name && left(c[USER_COOKIE]) < (SESSION_DAYS - 7) * DAY) setUserCookie(req, res, name);
    if (adminCookie(req) && left(c.mfl_admin) < (SESSION_DAYS - 7) * DAY) setAdminCookie(req, res);
  }
  next();
});
// "Your player" popups (playerpay.js): an account linked to a real player hears about each of
// his final games once, on its next page. Only page loads by a signed-in, linked account do any work.
app.use(async (req, res, next) => {
  try {
    if (req.method !== 'GET' || /\.[a-z0-9]+$/i.test(req.path) || /^\/(static|media|api|admin)(\/|$)/.test(req.path)) return next();
    const name = currentUser(req);
    const user = name ? await getDoc(userKey(name)) : null;
    if (user && user.player) {
      const pops = PP.popups(load(), user.player, '/pickem/player/seen');
      if (pops.length) req.popups = [...(req.popups || []), ...pops];
    }
  } catch (e) { console.error(e); }
  next();
});

// Any admin change can affect ratings and recaps: let the AI analyst catch up.
app.use('/admin', (req, res, next) => {
  if (req.method === 'POST' && !req.path.startsWith('/ai') && !req.path.startsWith('/tts')) res.on('finish', () => scheduleAI());
  next();
});

// ---------- helpers ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date());
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DOWL = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
function dp(ds) {
  if (!ds) return null;
  const d = new Date(ds + 'T12:00:00Z');
  return { dow: DOW[d.getUTCDay()], dowl: DOWL[d.getUTCDay()], mon: MONTHS[d.getUTCMonth()].slice(0, 3), month: MONTHS[d.getUTCMonth()], day: d.getUTCDate(), year: d.getUTCFullYear() };
}
const shortDate = (ds) => { const p = dp(ds); return p ? `${p.dow}, ${p.mon} ${p.day}` : 'TBD'; };
const longDate = (ds) => { const p = dp(ds); return p ? `${p.dowl}, ${p.month} ${p.day}, ${p.year}` : 'Date TBD'; };
const time12 = (t) => { if (!t) return 'TBD'; const [h, m] = t.split(':').map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`; };
function addDays(ds, n) { const d = new Date(ds + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }

const bowlName = (db, slug) => db.bowls.find((b) => b.slug === slug)?.name || '';
const teamFull = (t) => `${t.city} ${t.name}`.trim();
const ordinal = (n) => n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');
const initials = (n) => n.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
function readableOn(hex) {
  const n = parseInt((hex || '#000000').slice(1), 16);
  const l = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  return l > 0.6 ? '#0b0b0f' : '#ffffff';
}
// Logos are stored as data URLs but served as their own cached image files, so a
// page that shows a logo 40 times doesn't carry 40 copies of it.
const logoCache = new Map(); // team id -> { src, hash, type, buf }
function logoFile(t) {
  let L = logoCache.get(t.id);
  if (!L || L.src !== t.logo) {
    const m = /^data:(image\/[a-z+]+);base64,(.+)$/.exec(t.logo || '');
    if (!m) return null;
    const buf = Buffer.from(m[2], 'base64');
    L = { src: t.logo, type: m[1], ext: { 'image/jpeg': 'jpg', 'image/svg+xml': 'svg' }[m[1]] || m[1].slice(6), buf, hash: require('crypto').createHash('sha1').update(buf).digest('hex').slice(0, 10) };
    logoCache.set(t.id, L);
  }
  return L;
}
function logo(t, size = 40, cls = '') {
  const monoSt = `width:${size}px;height:${size}px;font-size:${Math.round(size * 0.32)}px;background:${esc(t.color)};color:${readableOn(t.color)}`;
  // a logo that fails to load turns into the team's abbreviation badge
  const fb = `data-c="${esc(cls)}" data-st="${monoSt}" data-ini="${esc(t.abbr)}" onerror="${IMG_FALLBACK('logo mono ')}"`;
  if (typeof t.logo === 'string' && t.logo.startsWith('/static/')) return `<img class="logo ${cls}" src="${esc(t.logo)}" alt="${esc(t.name)}" style="width:${size}px;height:${size}px;object-fit:contain" decoding="async" ${fb}>`;
  const L = t.logo && logoFile(t);
  if (L) return `<img class="logo ${cls}" src="/media/logo/${esc(t.id)}-${L.hash}.${L.ext}" alt="${esc(t.name)}" style="width:${size}px;height:${size}px" decoding="async" ${fb}>`;
  return `<span class="logo mono ${cls}" style="${monoSt}">${esc(t.abbr)}</span>`;
}
// onerror handler for photos and logos: swap the broken image for a coloured initials badge (data-c/data-st/data-ini on the img).
const IMG_FALLBACK = (base) => `var s=document.createElement('span');s.className='${base}'+(this.dataset.c||'');s.style.cssText=this.dataset.st;s.textContent=this.dataset.ini;this.replaceWith(s)`;
const TAG_NAMES = { C: 'Captain', TR: 'Team Rep', FA: 'Free Agent' };
// injured reserve (set in Admin > Players): a red IR badge and a line with the injury and expected return
const irBadge = (p) => (p && p.ir ? ' <span class="ir-b" title="Injured reserve">IR</span>' : '');
const irText = (p) => (p && p.ir ? ['Injured reserve', p.ir.note, p.ir.back ? 'back ' + new Date(p.ir.back + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : ''].filter(Boolean).join(' · ') : '');
const tagName = (tag) => TAG_NAMES[tag] || (tag?.startsWith('Rd') ? 'Draft · ' + tag.replace('Rd', 'Round') : tag || '');
const playerUrl = (tm, p) => `/players/${tm.id}/${p.id}`;
// Lineup groups a player likes to play (set in admin): p.pref = ['QB', 'WR'].
const PREF_POS = [['QB', 'Quarterback'], ['RB', 'Running back'], ['WR', 'Wide receiver'], ['TE', 'Tight end'], ['UTIL', 'Utility'], ['OL', 'Lineman']];
const prefList = (p) => (Array.isArray(p && p.pref) ? PREF_POS.map(([k]) => k).filter((k) => p.pref.includes(k)) : []);
const findPlayerByName = (tm, name) => tm?.roster.find((p) => p.name.toLowerCase() === String(name || '').toLowerCase());
function avatar(tm, p, size = 42, cls = '') {
  const st = `width:${size}px;height:${size}px`;
  const badge = `${st};font-size:${Math.round(size * 0.34)}px;background:${esc(tm.color)};color:${readableOn(tm.color)}`;
  if (p?.photo) return `<img class="av photo ${cls}" src="/media/${esc(p.photo)}" alt="${esc(p.name)}" style="${st}" loading="lazy" data-c="${esc(cls)}" data-st="${badge}" data-ini="${esc(initials(p?.name || '?'))}" onerror="${IMG_FALLBACK('av ')}">`;
  return `<span class="av ${cls}" style="${badge}">${initials(p?.name || '?')}</span>`;
}
// Player name as a link to their page when they're on the roster.
function playerLink(tm, name, withAvatar = false) {
  const p = findPlayerByName(tm, name);
  const inner = `${withAvatar ? avatar(tm, p || { name }, 30) : ''}${esc(name)}`;
  return p ? `<a class="plink" href="${playerUrl(tm, p)}">${inner}</a>` : `<span class="plink">${inner}</span>`;
}
// Box-score plays besides touchdowns and interceptions. `by` is an optional second
// player: on the same team (the thrower of a catch) or the other team (the QB sacked).
const STATS = {
  CATCH: { key: 'catch', label: 'Notable catch', short: 'Catches', tag: 'catch', who: 'Who caught it?', by: 'Thrown by (optional)', side: 'same', verb: 'makes a highlight catch', from: 'from' },
  SACK: { key: 'sack', label: 'Sack', short: 'Sacks', tag: 'sack', who: 'Who got the sack?', by: 'QB sacked (optional)', side: 'other', verb: 'sacks', from: '' },
  PBU: { key: 'pbu', label: 'Pass breakup', short: 'PBUs', tag: 'pbu', who: 'Who broke it up?', by: 'Thrown by (optional)', side: 'other', verb: 'breaks up a pass', from: 'from' },
  FLAG: { key: 'flag', label: 'Flag pull', short: 'Flag pulls', tag: 'flag', who: 'Who pulled the flag?', by: null, verb: 'pulls a flag' },
  PEN: { key: 'pen', label: 'Penalty', short: 'Penalties', tag: 'pen', who: 'Who got flagged?', by: null, verb: 'is flagged' },
  PLAY: { key: 'big', label: 'Notable play', short: 'Big plays', tag: 'play', who: 'Who made the play?', by: null, verb: 'makes a notable play' },
};
const EV_TYPES = ['TD', 'INT', ...Object.keys(STATS)];
// A touchdown is 7 points on its own. The team may go for two instead (no 1-point try): good = 8, failed = 6. A TD event carries
// e.two = 'good' | 'fail' (absent = a plain 7-point TD, which is every touchdown in every old game), with the player who
// scored or threw the conversion as e.twoBy / e.twoPasser (optional).
const TD_POINTS = 7, TWO_POINTS = { good: 8, fail: 6 };
const tdPoints = (e) => (e && Object.hasOwn(TWO_POINTS, e.two) ? TWO_POINTS[e.two] : TD_POINTS);
const twoGood = (e) => !!e && e.type === 'TD' && e.two === 'good';
// Penalty flags a play can carry (type PEN, kind in e.pen).
const PENALTIES = { PI: 'Pass interference', HOLD: 'Holding', GUARD: 'Flag guarding', CONTACT: 'Illegal contact', RUSH: 'Early rush (before 7 bananas)', OFF: 'Offsides', FS: 'False start', FWD: 'Illegal forward pass', DELAY: 'Delay of game', ROUGH: 'Roughing the passer', UNS: 'Unsportsmanlike conduct', OTHER: 'Other' };
const penName = (k) => PENALTIES[k] || 'a penalty';
const otherTeam = (g, id) => (g.home === id ? g.away : g.home);
// One play as a sentence: "Liam Bair catches a TD pass from Maddox Pedon · note".
function playLine(db, g, e) {
  const tm = db.teams[e.team], opp = db.teams[otherTeam(g, e.team)];
  const who = `<b>${e.player ? playerLink(tm, e.player) : 'Unknown'}</b>`;
  let txt;
  if (e.type === 'TD') {
    txt = e.passer ? ` catches a TD pass from <b>${playerLink(tm, e.passer)}</b>` : ' scores a touchdown';
    if (e.two === 'good') txt += `, then a <b>2-point conversion is good</b>${e.twoBy ? ` (<b>${playerLink(tm, e.twoBy)}</b>${e.twoPasser ? ` from <b>${playerLink(tm, e.twoPasser)}</b>` : ''})` : ''} for 8`;
    else if (e.two === 'fail') txt += ', but the 2-point try <b>fails</b> (6)';
  }
  else if (e.type === 'INT') txt = e.passer ? ` picks off <b>${playerLink(opp, e.passer)}</b>` : ' picks it off';
  else if (e.type === 'PLAY' && e.note) return `${who} <span class="play-what">${esc(e.note)}</span>`;
  else if (e.type === 'PEN') return `${e.player ? who : `<b>${esc(tm.name)}</b>`} flagged for <b>${esc(penName(e.pen))}</b>${e.note ? ` <span class="muted">· ${esc(e.note)}</span>` : ''}`;
  else {
    const st = STATS[e.type];
    const by = e.passer ? (st.side === 'same' ? tm : opp) : null;
    txt = ` ${st.verb}${by ? `${st.from ? ' ' + st.from : ''} <b>${playerLink(by, e.passer)}</b>` : ''}`;
  }
  return `${who}${txt}${e.note ? ` <span class="muted">· ${esc(e.note)}</span>` : ''}`;
}
const playTag = (e) => (e.type === 'TD' ? ['td', e.two === 'good' ? 'Touchdown + 2-pt' : e.two === 'fail' ? 'Touchdown, 2-pt failed' : 'Touchdown'] : e.type === 'INT' ? ['int', 'Interception'] : e.type === 'PEN' && PENALTIES[e.pen] ? ['pen', `Flag: ${e.pen === 'PI' ? 'PI' : PENALTIES[e.pen]}`] : [STATS[e.type].tag, STATS[e.type].label]);
function gameLabel(db, g) {
  if (g.type === 'playoff') return L.bracketLabel(g) || bowlName(db, g.bowl);
  if (g.type === 'exhibition') return 'Exhibition';
  return '';
}
const isFinal = (g) => g.status === 'final' && g.homeScore != null && g.awayScore != null;
// A score the commissioner set in words (g.scoreText, e.g. "a lot" to "a little"): the numbers behind it only decide the winner,
// so it shows the words and stays out of points, margins and records.
const wordScore = (g) => !!(g && g.scoreText);
const scoreOf = (g, side) => (g.scoreText && g.scoreText[side] != null ? g.scoreText[side] : side === 'home' ? g.homeScore : g.awayScore);
function winner(g) {
  if (!isFinal(g) || g.homeScore === g.awayScore) return null;
  return g.homeScore > g.awayScore ? g.home : g.away;
}
function statusBadge(g) {
  if (g.status === 'final') return '<span class="badge final">Final</span>';
  if (g.status === 'postponed') return `<span class="badge ppd">${g.reason === 'Cancelled' ? 'Cancelled' : 'Postponed'}</span>`;
  if (g.status === 'live') return '<span class="badge live"><i></i>Live</span>';
  return `<span class="badge sched">${g.date ? time12(g.time) : 'TBD'}</span>`;
}

function teamStats(db, id) {
  const s = { w: 0, l: 0, t: 0, pf: 0, pa: 0, td: 0, int: 0, tdAllowed: 0, intThrown: 0, gp: 0, pw: 0, pl: 0, exW: 0, exL: 0, streak: '', form: [] };
  const games = db.games.filter((g) => isFinal(g) && (g.home === id || g.away === id)).sort((a, b) => (a.date || '').localeCompare(b.date || ''));
  const results = [];
  for (const g of games) {
    const mine = g.home === id ? g.homeScore : g.awayScore;
    const theirs = g.home === id ? g.awayScore : g.homeScore;
    const r = mine > theirs ? 'W' : mine < theirs ? 'L' : 'T';
    if (g.type === 'exhibition') { if (r === 'W') s.exW++; if (r === 'L') s.exL++; continue; }
    // The 4-team Playoffs have their own record (pw-pl) and stay out of the regular-season record, like the standings.
    if (g.type === 'playoff' && g.era === 'four-team') { if (r === 'W') s.pw++; if (r === 'L') s.pl++; continue; }
    s.gp++; if (!wordScore(g)) { s.pf += mine; s.pa += theirs; }
    if (r === 'W') s.w++; else if (r === 'L') s.l++; else s.t++;
    if (g.type === 'playoff') { if (r === 'W') s.pw++; if (r === 'L') s.pl++; }
    for (const e of g.events || []) {
      if (e.type === 'TD') { if (e.team === id) s.td++; else s.tdAllowed++; }
      if (e.type === 'TD' && e.two && e.team === id) { s.twoTry = (s.twoTry || 0) + 1; if (e.two === 'good') s.twoGood = (s.twoGood || 0) + 1; }
      if (e.type === 'INT') { if (e.team === id) s.int++; else s.intThrown++; }
    }
    results.push({ r, g });
  }
  if (results.length) {
    const last = results[results.length - 1].r;
    let n = 0;
    for (let i = results.length - 1; i >= 0 && results[i].r === last; i--) n++;
    s.streak = last + n;
  }
  s.form = results.slice(-5);
  s.pct = s.gp ? ((s.w + s.t / 2) / s.gp).toFixed(3).replace(/^0/, '') : '.000';
  s.diff = s.pf - s.pa;
  return s;
}
const record = (s) => `${s.w}-${s.l}${s.t ? '-' + s.t : ''}`;

function playerLeaders(db) {
  const map = {};
  const bump = (team, name, k) => {
    if (!name) return;
    const key = team + '|' + name;
    map[key] = map[key] || { team, name, td: 0, ptd: 0, int: 0 };
    map[key][k] = (map[key][k] || 0) + 1; // (two: 2-point conversions, there only once someone has one)
  };
  for (const g of db.games) {
    if (g.status !== 'final') continue; // player stats count exhibitions too
    for (const e of g.events || []) {
      if (e.type === 'TD') { bump(e.team, e.player, 'td'); bump(e.team, e.passer, 'ptd'); if (twoGood(e)) bump(e.team, e.twoBy, 'two'); }
      else if (e.type === 'INT') bump(e.team, e.player, 'int');
    }
  }
  // 4-team league: a player's Pineapples/KTCS numbers count for the team he is on now (one season, combined stats)
  if (L.isFour(db)) {
    const now = new Map(L.liveTeams(db).flatMap((t) => t.roster.map((p) => [p.name.toLowerCase(), t.id])));
    for (const [key, x] of Object.entries(map)) {
      const to = db.teams[x.team]?.archived && now.get(x.name.toLowerCase());
      if (!to) continue;
      delete map[key];
      const k2 = to + '|' + x.name, y = map[k2] || (map[k2] = { team: to, name: x.name, td: 0, ptd: 0, int: 0 });
      for (const k of Object.keys(x)) if (typeof x[k] === 'number') y[k] = (y[k] || 0) + x[k];
    }
  }
  return Object.values(map);
}

// ---------- auth ----------
const sign = (v) => crypto.createHmac('sha256', SECRET).update(v).digest('hex');
const cookiesOf = (req) => Object.fromEntries((req.headers.cookie || '').split(/;\s*/).filter(Boolean).map((x) => { const i = x.indexOf('='); return [x.slice(0, i), decodeURIComponent(x.slice(i + 1))]; }));
const sigOk = (sig, good) => !!sig && sig.length === good.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(good));
// Logged in with the admin password (step 1 of 2): on this device (the mfl_admin cookie), or on any device signed in to a site
// account that logged in to the admin panel (or unlocked it) once. Every device still needs the PIN (step 2). Logging out of the
// admin panel ends it for that account on every device; an admin password reset (ADMIN_GEN) ends it everywhere.
function adminCookie(req) {
  const v = cookiesOf(req).mfl_admin;
  if (!v) return false;
  const [exp, sig] = v.split('.');
  if (!exp || !sig || Number(exp) < Date.now()) return false;
  return sigOk(sig, sign(ADMIN_GEN + exp));
}
function adminAccount(req) {
  const u = currentUser(req), a = u && (load().adminAccounts || {})[u];
  return !!a && a.gen === ADMIN_GEN;
}
const adminSession = (req) => adminCookie(req) || adminAccount(req);
async function linkAdminAccount(req) { // remember the signed-in account as an admin account (all its devices see the panel)
  const u = currentUser(req); if (!u) return;
  const db = load(); db.adminAccounts = db.adminAccounts || {};
  if (db.adminAccounts[u] && db.adminAccounts[u].gen === ADMIN_GEN) return;
  db.adminAccounts[u] = { gen: ADMIN_GEN, at: new Date().toISOString() };
  await save();
}
// Step 2: the admin PIN. It is set once, at the first admin login, and asked for again whenever the admin panel is opened
// after PIN_IDLE without using it. Saving a form gets a longer grace, so a long box score is never lost to the PIN.
// Only a hash of the PIN is kept; changing it locks every unlocked browser.
const PIN_IDLE = 30 * 60 * 1000, PIN_SAVE_GRACE = 12 * 3600 * 1000, PIN_TRIES = 5, PIN_LOCK = 3600 * 1000;
const adminPin = () => load().adminPin || null;
const pinTag = () => (adminPin() ? adminPin().hash.slice(0, 16) : '');
function pinUnlocked(req) {
  if (!adminPin()) return false;
  const v = cookiesOf(req).mfl_apin;
  if (!v) return false;
  const [exp, sig] = v.split('.');
  const left = Number(exp) - Date.now();
  if (!exp || !sig || !(left > (req.method === 'POST' ? -PIN_SAVE_GRACE : 0))) return false;
  return sigOk(sig, sign('apin.' + pinTag() + '.' + exp));
}
function setPinCookie(req, res) {
  const exp = String(Date.now() + PIN_IDLE);
  res.append('Set-Cookie', `mfl_apin=${exp}.${sign('apin.' + pinTag() + '.' + exp)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${(PIN_IDLE + PIN_SAVE_GRACE) / 1000}${secureFlag(req)}`);
}
const isAdmin = (req) => adminSession(req) && pinUnlocked(req);
const requireAdmin = (req, res, next) => {
  if (!adminSession(req)) return res.redirect('/admin/login');
  if (!pinUnlocked(req)) return res.redirect('/admin/pin' + (req.method === 'GET' && req.originalUrl !== '/admin' ? '?next=' + encodeURIComponent(req.originalUrl) : ''));
  if (req.method === 'GET') setPinCookie(req, res); // using the panel keeps it unlocked
  next();
};

// ---------- components ----------
function icon(name) {
  const p = {
    pin: '<path d="M12 21s-7-6.2-7-11a7 7 0 1 1 14 0c0 4.8-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/>',
    cal: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    trophy: '<path d="M8 4h8v5a4 4 0 0 1-8 0V4zM8 6H4v1a4 4 0 0 0 4 4M16 6h4v1a4 4 0 0 1-4 4M12 13v4M8 21h8M9 17h6"/>',
    arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
    chev: '<path d="M6 9l6 6 6-6"/>',
    check: '<path d="M5 12.5l4.5 4.5L19 7"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/>',
    swap: '<path d="M7 4L3 8l4 4M3 8h14M17 20l4-4-4-4M21 16H7"/>',
    chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
    star: '<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/>',
    coin: '<circle cx="12" cy="12" r="9"/><path d="M14.5 9.5c-.5-1-1.5-1.5-2.5-1.5-1.4 0-2.5.8-2.5 2s1.1 1.6 2.5 2 2.5.8 2.5 2-1.1 2-2.5 2c-1 0-2-.5-2.5-1.5M12 6.5v1.5M12 16v1.5"/>',
    fire: '<path d="M12 3c1 3 4 5 4 9a4 4 0 0 1-8 0c0-2 1-3 1-3s0 2 2 2c0-3-1-5 1-8z"/>',
    home: '<path d="M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
    scores: '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M3 10h18M12 10v10"/>',
    pick: '<circle cx="12" cy="12" r="9"/><path d="M8 12.5l3 3 5-6"/>',
    arc: '<path d="M7 8h10a4 4 0 0 1 4 4v1a3 3 0 0 1-5.2 2L14.5 14h-5l-1.3 1A3 3 0 0 1 3 13v-1a4 4 0 0 1 4-4z"/><path d="M8 10.5v3M6.5 12h3M16 11.5h.01M18 13h.01"/>',
    more: '<circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/>',
    users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.5-4 3-6 6.5-6s6 2 6.5 6M16 5a3.5 3.5 0 0 1 0 6.5M18 14c2 .6 3.3 2.5 3.5 6"/>',
    card: '<rect x="5" y="3" width="14" height="18" rx="2.5"/><path d="M9 8h6M9 12h6"/>',
    shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/>',
    list: '<path d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
    lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
  }[name];
  return `<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${p}</svg>`;
}

// Today's games as a slim strip under the top bar (every page except Home, which shows them big).
function liveBar(db, cur) {
  const t = today();
  const gs = L.currentGames(db).filter((g) => g.date === t && g.status !== 'postponed').sort((a, b) => String(a.time).localeCompare(String(b.time)));
  if (!gs.length || cur === '/') return '';
  return `<div class="livebar"><div class="livebar-in"><b class="lb-l">Today</b>${gs.map((g) => {
    const a = db.teams[g.home], b = db.teams[g.away], w = winner(g), show = isFinal(g) || g.status === 'live';
    const st = g.status === 'live' ? 'LIVE' : isFinal(g) ? 'FINAL' : time12(g.time);
    return `<a class="lb-g ${g.status}" href="/games/${g.id}">${logo(a, 18)}<span class="${w && w !== a.id ? 'dim' : ''}">${esc(a.abbr)}${show ? ' ' + esc(scoreOf(g, 'home') ?? 0) : ''}</span><span class="lb-s">${show ? '\u2013' : 'vs'}</span><span class="${w && w !== b.id ? 'dim' : ''}">${show ? esc(scoreOf(g, 'away') ?? 0) + ' ' : ''}${esc(b.abbr)}</span>${logo(b, 18)}<span class="lb-s">${st}</span></a>`;
  }).join('')}</div></div>`;
}

function gameCard(db, g, opts = {}) {
  const a = db.teams[g.home], b = db.teams[g.away], w = winner(g);
  const lbl = gameLabel(db, g) || (g.bowl && g.type !== 'playoff' && !opts.noBowl ? bowlName(db, g.bowl) : '');
  const live = g.status === 'live', show = isFinal(g) || live;
  const state = g.status === 'final' ? '<span class="gc-state final">Final</span>' : g.status === 'postponed' ? `<span class="gc-state ppd">${g.reason === 'Cancelled' ? 'Cancelled' : 'Postponed'}</span>` : live ? '<span class="gc-state live">Live</span>' : `<span class="gc-state">${g.date ? time12(g.time) : 'TBD'}</span>`;
  const side = (tm, sc) => `<div class="gc-t ${w && w !== tm.id ? 'dim' : ''}">${logo(tm, opts.big ? 48 : 40)}<div class="gc-name"><b>${esc(tm.name)}</b><small>${esc(opts.rec && opts.rec[tm.id] ? opts.rec[tm.id] : tm.city)}</small></div><span class="gc-score${typeof sc === 'string' ? ' gc-words' : ''}">${show ? esc(sc ?? 0) : ''}</span></div>`;
  return `<a class="gc ${g.status}${opts.big ? ' big' : ''}" href="/games/${g.id}" style="--a:${esc(a.color)};--b:${esc(b.color)}">
    <div class="gc-st">${state}${lbl ? `<span class="tag ${g.type === 'exhibition' ? 'exhibition' : 'bowl'}">${esc(lbl)}</span>` : ''}${opts.noDate ? '' : `<span class="gc-date">${esc(shortDate(g.date))}</span>`}</div>
    ${side(a, scoreOf(g, 'home'))}${side(b, scoreOf(g, 'away'))}
    <div class="gc-foot"><span class="gc-where">${icon('pin')} ${esc(venueOf(g))}</span>${isFinal(g) && boxStatus(g) !== 'complete' ? `<span class="gc-box">Box score ${boxStatus(g)}</span>` : ''}${g.reason && g.reason !== 'Cancelled' && (g.status === 'postponed' || g.type === 'exhibition') ? `<span class="gc-reason">${esc(g.reason)}</span>` : ''}</div>
  </a>`;
}

// Patch notes (updates.js): a bullet's lead-in ("Fair play: ...") is bolded; everything is escaped.
const updateItem = (s) => { const m = /^([^:]{1,24}): ([\s\S]*)$/.exec(String(s)); return m ? `<b>${esc(m[1])}:</b> ${esc(m[2])}` : esc(s); };
// The latest update pops up once per device on any page, through the shared popup queue.
const updatePop = (() => {
  const u = updates.latest();
  if (!u) return '';
  const html = `<p class="upd-t">${esc(u.title)}</p><ul>${(u.items || []).map((s) => `<li>${updateItem(s)}</li>`).join('')}</ul><p class="upd-all"><a href="/updates">All patch notes →</a></p>`;
  return `<script>window.mflPopup(${JSON.stringify({ id: 'update-' + u.n, title: 'UPDATE ' + u.n, html, button: 'Nice', cls: 'mpop-upd' }).replace(/</g, '\\u003c')})</script>`;
})();

// A notice everyone reads once (it waits 5 seconds before it can be closed), before any other popup: fixing plays for
// picks, and the Nov 6 admin hack and rollback.
const SITE_NOTICE = { id: 'notice-nov6-fairplay', first: true, wait: 5, button: 'I understand', cls: 'mpop-notice', title: "Please read: Pick'em and Nov 6",
  html: `<p><b>Fixing plays is not allowed.</b> Some players threw interceptions on purpose so the people who picked them would win their picks. That's cheating. Pick'em only uses fake coins, but fixing plays for picks breaks the rules here, and in real sports it's illegal (it's called match fixing).</p>
<ul><li>Every pick on the Nov 6 game was cancelled and refunded.</li><li>Interception picks are off.</li><li>Accounts that fix plays, or pick on plays they know are fixed, can be suspended from Pick'em.</li></ul>
<p><b>The admin hack.</b> On Nov 6, someone got into the admin panel and handed out fake coins, billions to some accounts. Every fake coin was removed, and the site was put back to how it was at 10:55 AM on Nov 6, before the first fake coins:</p>
<ul><li>Every pack opened after that is gone, with its cards, and the coins spent on it came back.</li><li>Every pick, card sale, card trade and Lineup change after that was undone.</li><li>The admin password was changed and everyone was signed out of admin.</li></ul>
<p>If your Lineup went back, set it again before the next game. The coin history on your profile shows exactly what changed.</p>` };
// What the site is, in one sentence: every page's description.
const SITE_DESC = 'Metcalf Football League (MFL): a student-made fan site for a middle school flag football league at Wildcat Stadium, with the schedule, scores, standings and player stats, plus a just-for-fun prediction game, player cards and football games played with free play coins.';
// Every page of the site, grouped: the "More" menu on wide screens and the /more page on phones.
function moreGroups(db, user, admin) {
  const four = L.isFour(db);
  return [
    { h: 'League', items: [['/scores', 'Scores', 'scores'], ['/schedule', 'Schedule', 'cal'], [four ? '/standings' : '/stats/team', 'Standings', 'list'], ...(four ? [['/playoffs', 'Playoff picture', 'trophy']] : []), ['/teams', 'Teams', 'users'], ['/transactions', 'Transactions', 'swap'], ['/history', 'Head-to-Head', 'swap'], ...(four ? [['/playoffs#odds', 'Playoff odds', 'chart']] : []), ...(four ? [['/archive', 'Archive (2-team era)', 'clock']] : [])] },
    { h: 'Stats and news', items: [['/stats/players', 'Player leaders', 'star'], ...(four ? [['/stats/mvp', 'MVP race', 'trophy'], ['/awards', 'Weekly awards', 'star']] : []), ['/stats/team', 'Team stats', 'chart'], ['/stats/rankings', 'Power rankings', 'fire'], ['/records', 'Records book', 'trophy'], ['/midweek', 'Midweek recap', 'cal'], ['/analyst', 'Ask the analyst', 'info']] },
    { h: 'Play', items: [['/pickem', "Pick'em", 'pick'], ['/pickem/survivor', 'Survivor', 'fire'], ['/pickem/cards', 'MFL Cards', 'card'], ['/cards', 'Player cards', 'star'], ['/arcade', 'Extras', 'arc'], ['/career', 'Career', 'trophy'], ['/coins', 'Earn coins', 'coin']] },
    { h: 'The site', items: [['/trade-rules', 'Trade rules', 'swap'], ['/calendar.ics', 'Add to calendar', 'cal'], ['/updates', 'Patch notes', 'list'], ['/about', 'About', 'info'], ...(admin ? [['/admin', 'Admin', 'lock']] : [])] },
  ];
}
function layout(req, title, body, opts = {}) {
  const db = load();
  const teams = L.liveTeams(db);
  const admin = adminSession(req);
  const user = currentUser(req);
  const cur = req.path;
  const four = L.isFour(db);
  const cardsPg = CARD_PAGES.test(cur) || cur === '/cards' || cur.startsWith('/cards/') || /^\/players\/[^/]+\/[^/]+\/card/.test(cur);
  const leaguePg = /^\/(scores|schedule|games|standings|playoffs|teams|players|stats|transactions|history|h2h|awards|records|archive|midweek)(\/|$)/.test(cur) && !cardsPg;
  // which top-bar link is lit
  const sec = cur === '/' ? 'home' : cardsPg ? 'cards' : /^\/(scores|schedule|games)(\/|$)/.test(cur) ? 'scores' : /^\/(standings|playoffs|history|archive)(\/|$)/.test(cur) || (cur === '/stats/team' && four) ? 'standings'
    : /^\/(teams|players)(\/|$)/.test(cur) ? 'teams' : /^\/pickem(\/|$)/.test(cur) ? 'pickem' : /^\/(arcade|career|dunk|versus)(\/|$)/.test(cur) ? 'arcade' : /^\/(more|coins|updates|about|trade-rules|stats|awards|h2h|records|transactions|midweek|analyst)(\/|$)/.test(cur) ? 'more' : '';
  const tab = sec === 'standings' || sec === 'teams' ? 'scores' : sec === 'cards' ? 'more' : sec || 'more';
  const st = user ? TR.staffOf(db, user) : null;
  const offersN = st ? TR.offersWaiting(db, user) : 0;
  const owed = st && !/^\/(team\/score|pickem\/log(in|out)|admin)(\/|$)/.test(cur) ? mustScore(db, st) : null;
  const NAV_P = { home: 1, arcade: 2, cards: 3, teams: 4, standings: 5, scores: 6, pickem: 7 }; // which links drop out first when the bar is too narrow
  const lk = (href, key, html) => `<a href="${href}" data-p="${NAV_P[key] || 9}" class="${sec === key ? 'on' : ''}${key === 'cards' ? ' nav-cards' : ''}">${html}</a>`;
  const groups = moreGroups(db, user, admin);
  const subnav = leaguePg && opts.ticker !== false ? [['/scores', 'Scores', 'scores'], ['/schedule', 'Schedule', 'schedule'], ...(four ? [['/standings', 'Standings', 'standings'], ['/playoffs', 'Playoffs', 'playoffs']] : []), ['/teams', 'Teams', 'teams'], ['/stats/players', 'Leaders', 'stats/players'], ...(four ? [['/stats/mvp', 'MVP race', 'stats/mvp'], ['/awards', 'Awards', 'awards'], ['/history', 'Head-to-head', 'history']] : []), ['/stats/team', 'Team stats', 'stats/team'], ['/transactions', 'Transactions', 'transactions']] : null;
  const subOn = (k) => (cur === '/' + k || cur.startsWith('/' + k + '/') || (k === 'scores' && /^\/games\//.test(cur)) || (k === 'teams' && /^\/players\//.test(cur)) || (k === 'history' && /^\/h2h\//.test(cur)));
  const tabs = [['/', 'home', 'Home', 'home'], ['/scores', 'scores', 'Scores', 'scores'], ['/pickem', 'pickem', "Pick'em", 'pick'], ['/arcade', 'arcade', 'Extras', 'arc'], ['/more', 'more', 'More', 'more']];
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} · MFL</title>
<meta name="theme-color" content="#05060a">
<meta name="description" content="${esc(SITE_DESC)}">
${req.res && req.res.statusCode >= 400 ? '<meta name="robots" content="noindex">' : `<link rel="canonical" href="${esc(SITE_URL + req.path)}">`}
<meta property="og:site_name" content="Metcalf Football League"><meta property="og:type" content="website"><meta property="og:title" content="${esc(title)} · MFL"><meta property="og:description" content="${esc(SITE_DESC)}"><meta property="og:url" content="${esc(SITE_URL + req.path)}">
<link rel="icon" href="/static/mfl-logo.webp">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=Barlow+Condensed:ital,wght@0,600;0,700;0,800;0,900;1,800;1,900&family=Press+Start+2P&family=Bungee&display=swap" rel="stylesheet">
<link rel="stylesheet" href="${assetUrl('legacy.css')}">
<link rel="stylesheet" href="${assetUrl('style.css')}">
</head><body>
<header class="top hdr"><div class="top-in">
  <a class="brand" href="/"><img src="/static/mfl-logo.webp" alt=""><span>MFL</span></a>
  <nav class="tnav" aria-label="Main">
    ${lk('/', 'home', 'Home')}${lk('/scores', 'scores', 'Scores')}${lk(four ? '/standings' : '/stats/team', 'standings', '<span>Standings<span class="xl"> &amp; Playoffs</span></span>')}${lk('/teams', 'teams', 'Teams')}${lk('/pickem', 'pickem', "Pick'em")}${lk('/pickem/cards', 'cards', 'Cards')}${lk('/arcade', 'arcade', 'Extras')}
    <div class="more ${sec === 'more' ? 'on' : ''}"><button type="button" aria-haspopup="true" aria-expanded="false">More ${icon('chev')}</button><div class="more-m">${groups.map((g) => `<div><h4>${esc(g.h)}</h4>${g.items.map(([h, n, ic]) => `<a href="${h}">${icon(ic)} ${esc(n)}</a>`).join('')}</div>`).join('')}</div></div>
  </nav>
  <div class="top-r">
    ${st ? `<a class="pill mine" href="/team">${icon('swap')} <span class="mine-t">My team</span>${offersN ? ` <span class="tr-badge">${offersN}</span>` : ''}</a>` : ''}
    ${user ? `<a class="pill coins" href="/pickem/me" aria-label="My coins">${icon('coin')}<span data-balance>…</span></a><a class="avatar-s" href="/pickem/me" title="@${esc(user)}" aria-label="My account">${esc(user.slice(0, 2).toUpperCase())}</a>`
      : `<a class="pill" href="/pickem/login?next=${encodeURIComponent(cur.startsWith('/pickem') ? cur : '/pickem')}">Log in</a><a class="pill solid" href="/pickem/signup">Sign up</a>`}
  </div>
</div></header>
<script>
// The top bar never overlaps: while its links don't fit (narrow screens, bigger text, a long coin count), drop the least-used
// ones (all of them are in More), never the page you are on.
(()=>{const n=document.querySelector('.tnav');if(!n)return;const L=[...n.querySelectorAll(':scope>a')].filter((a)=>!a.classList.contains('on')).sort((a,b)=>a.dataset.p-b.dataset.p);
const fit=()=>{L.forEach((a)=>{a.hidden=false});for(const a of L){if(n.scrollWidth<=n.clientWidth+1)break;a.hidden=true}};fit();addEventListener('resize',fit);if(document.fonts)document.fonts.ready.then(fit);const r=document.querySelector('.top-r');if(r&&window.ResizeObserver)new ResizeObserver(fit).observe(r)})();
</script>
${subnav ? `<nav class="subnav" aria-label="League">${subnav.map(([h, n, k]) => `<a href="${h}" class="${subOn(k) ? 'on' : ''}">${n}</a>`).join('')}</nav>` : ''}
${opts.ticker === false ? '' : liveBar(db, cur)}
<main>${body}</main>
<footer class="ftr"><div class="wrap ftr-in">
  <div class="ftr-brand"><img src="/static/mfl-logo.webp" alt=""><div><b>Metcalf Football League</b><small>All games at ${four ? 'the Wildcat Blacktop Fields' : VENUE} · a student-made fan site, not affiliated with the school</small></div></div>
  <div class="ftr-links"><a href="/schedule">Schedule</a><a href="/${four ? 'standings' : 'stats/team'}">Standings</a><a href="/teams">Teams</a><a href="/pickem">Pick'em</a><a href="/arcade">Extras</a><a href="/more">More</a><a href="/updates">Patch notes</a><a href="/about">About</a></div>
</div></footer>
<nav class="tabbar" aria-label="Tabs">${tabs.map(([h, k, n, ic]) => `<a href="${h}" class="${tab === k ? 'on' : ''}${k === 'more' ? '" data-offers="1' : ''}">${icon(ic)}<span>${n}</span></a>`).join('')}</nav>
<div class="disc" id="disc" hidden role="dialog" aria-modal="true" aria-labelledby="discT"><div class="disc-box">
  <img src="/static/mfl-logo.webp" alt="" width="56" height="56">
  <h2 id="discT">Heads up</h2>
  <p>The Metcalf Football League (MFL) website is <b>not affiliated with, run by, or endorsed by Thomas Metcalf School</b>. It's an independent, student-made fan site for our flag football games.</p>
  <button class="btn" id="discOk" disabled>Got it (5)</button>
</div></div>
<script>
// One-time notice: shows on a visitor's first page load, can be closed after 5 seconds.
(()=>{const K='mfl-notice-metcalf-1';let seen=false;try{seen=localStorage.getItem(K)==='1'}catch(e){}if(seen)return;
const d=document.getElementById('disc'),b=document.getElementById('discOk');d.hidden=false;document.documentElement.classList.add('disc-on');let n=5;
const t=setInterval(()=>{n--;if(n>0){b.textContent='Got it ('+n+')';return}clearInterval(t);b.disabled=false;b.textContent='Got it';b.focus()},1000);
b.onclick=()=>{try{localStorage.setItem(K,'1')}catch(e){}d.hidden=true;document.documentElement.classList.remove('disc-on')}})();
</script>
<div class="mpop" id="mpop" hidden role="dialog" aria-modal="true" aria-labelledby="mpopT"><div class="mpop-box"><h2 id="mpopT"></h2><div class="mpop-b" id="mpopB"></div><button class="btn" id="mpopOk">Got it</button></div></div>
${req.popups && req.popups.length ? `<script>window.MFL_POPS=${JSON.stringify(req.popups).replace(/</g, '\\u003c')}</script>` : ''}
<script>
// Popups (a player's game result, a site update...): one at a time, each shown once, after the first-visit notice.
// window.mflPopup({ id, title, html, button, cls, seen }): seen 'local' (default) remembers it on this device; a URL is POSTed
// { id } instead, for popups the server keeps track of per account.
(()=>{const Q=[];let open=false;const el=document.getElementById('mpop'),T=document.getElementById('mpopT'),B=document.getElementById('mpopB'),ok=document.getElementById('mpopOk'),disc=document.getElementById('disc');
const local=(p)=>!p.seen||p.seen==='local',done=(p)=>{try{return local(p)&&localStorage.getItem('mfl-pop-'+p.id)==='1'}catch(e){return false}};
function next(){if(open||!Q.length||document.getElementById('mustScore'))return;if(disc&&!disc.hidden){setTimeout(next,400);return}const p=Q.shift();open=true;el.className='mpop '+(p.cls||'');T.textContent=p.title||'';B.innerHTML=p.html||'';const lbl=p.button||'Got it';ok.textContent=lbl;el.hidden=false;document.documentElement.classList.add('disc-on');
let wait=Math.max(0,p.wait|0);ok.disabled=wait>0;if(wait){ok.textContent=lbl+' ('+wait+')';const t=setInterval(()=>{wait--;if(wait>0){ok.textContent=lbl+' ('+wait+')';return}clearInterval(t);ok.disabled=false;ok.textContent=lbl;ok.focus()},1000)}else ok.focus();
ok.onclick=()=>{if(ok.disabled)return;el.hidden=true;open=false;document.documentElement.classList.remove('disc-on');try{if(local(p))localStorage.setItem('mfl-pop-'+p.id,'1');else fetch(p.seen,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:p.id})}).catch(()=>{})}catch(e){}setTimeout(next,250)}}
window.mflPopup=(p)=>{if(!p||!p.id||done(p)||Q.some((q)=>q.id===p.id))return;if(p.first)Q.unshift(p);else Q.push(p);next()};
window.mflPopup(${JSON.stringify(SITE_NOTICE).replace(/</g, '\\u003c')});
(window.MFL_POPS||[]).forEach(window.mflPopup);})();
</script>
${updatePop}
${owed ? mustScorePop(db, owed) : ''}
<script>
document.querySelectorAll('.more>button').forEach(b=>b.addEventListener('click',e=>{e.stopPropagation();const p=b.parentElement,o=p.classList.contains('open');p.classList.toggle('open',!o);b.setAttribute('aria-expanded',String(!o))}));
document.addEventListener('click',e=>{if(!e.target.closest('.more-m'))document.querySelectorAll('.more.open').forEach(d=>{d.classList.remove('open');d.firstElementChild.setAttribute('aria-expanded','false')})});
document.addEventListener('keydown',e=>{if(e.key==='Escape')document.querySelectorAll('.more.open').forEach(d=>d.classList.remove('open'))});
// The header balance loads after the page so every page stays fast.
window.mflBal=(v,n)=>{const a=Math.abs(v);return n&&n.closest('.top')&&a>=1e6?(v<0?'-':'')+(a>=1e9?(a/1e9).toFixed(a>=1e11?0:1)+'B':(a/1e6).toFixed(a>=1e8?0:1)+'M'):v.toLocaleString('en-US')};
if(document.querySelector('.hdr [data-balance]'))fetch('/pickem/me.json').then(r=>r.json()).then(d=>{if(d.balance!=null)document.querySelectorAll('[data-balance]').forEach(n=>n.textContent=mflBal(d.balance,n));if(d.offers>0){const t=d.offers+' trade offer'+(d.offers>1?'s':'');document.querySelectorAll('.nav-cards,[data-offers]').forEach(n=>{const i=document.createElement('i');i.className='nbadge';i.textContent=d.offers;i.title=t;n.appendChild(i)});document.querySelectorAll('.sec-nav a[href="/pickem/trades"]').forEach(a=>a.insertAdjacentHTML('beforeend',' <i class="nbadge in">'+d.offers+'</i>'))}}).catch(()=>{});
// Start loading a page as soon as a finger or mouse lands on its link.
{const done=new Set();const pf=(e)=>{const a=e.target.closest&&e.target.closest('a[href^="/"]');if(!a||a.target||/^[/](admin|pickem[/]logout|calendar)/.test(a.getAttribute('href')))return;const u=a.href.split('#')[0];if(done.has(u)||u===location.href.split('#')[0])return;done.add(u);const l=document.createElement('link');l.rel='prefetch';l.href=u;document.head.appendChild(l);};
document.addEventListener('pointerover',pf,{passive:true});document.addEventListener('touchstart',pf,{passive:true});}
</script>
</body></html>`;
}

const pageHead = (kicker, title, sub = '') => `<section class="ph"><div class="wrap"><div class="kicker">${kicker}</div><h1>${esc(title)}</h1>${sub ? `<p>${sub}</p>` : ''}</div></section>`;

function monthTabs(base, months, cur) {
  return `<div class="seg">${months.map((m) => `<a class="${m === cur ? 'on' : ''}" href="${base}?month=${m}">${MONTHS[Number(m.slice(5)) - 1].slice(0, 3)} <small>'${m.slice(2, 4)}</small></a>`).join('')}</div>`;
}
function dayGroups(db, games) {
  const groups = {};
  for (const g of games) (groups[g.date || 'TBD'] = groups[g.date || 'TBD'] || []).push(g);
  const t = today();
  return Object.entries(groups).map(([d, gs]) => {
    const bowl = gs.find((g) => g.bowl && g.type !== 'playoff'), po = gs.find((g) => g.type === 'playoff');
    const chips = `${d === t ? '<span class="chip ok">Today</span>' : ''}${bowl ? `<a class="chip" href="/playoffs/${esc(bowl.bowl)}">${icon('trophy')} ${esc(bowlName(db, bowl.bowl))}</a>` : ''}${po ? '<span class="chip">The Playoffs</span>' : ''}`;
    return `<section class="day ${d === t ? 'today' : ''}"><h3>${d === 'TBD' ? 'Date TBD' : esc(longDate(d).replace(/, \d{4}$/, ''))} ${chips}</h3><div class="gc-pair">${gs.map((g) => gameCard(db, g, { noDate: true, noBowl: true })).join('')}</div></section>`;
  }).join('');
}

// Kickoff as a real timestamp (league time zone), for live countdowns.
function kickoffTs(g) {
  if (!g.date) return null;
  const local = pk.nowLocal(TZ).replace(' ', 'T') + ':00Z';
  const offset = Date.parse(local) - Math.floor(Date.now() / 60000) * 60000;
  return Date.parse(`${g.date}T${g.time || '12:35'}:00Z`) - offset;
}
// The game a captain or rep must score before using the site: their team's game from the last two days that kicked off at
// least 40 minutes ago and nobody has posted (no team-panel save, not final, not postponed, not reported as not played).
const MUST_SCORE_AFTER = 40 * 60e3;
function mustScore(db, st) {
  if (!st || (st.role !== 'captain' && st.role !== 'rep')) return null;
  const t = today(), from = addDays(t, -2), now = Date.now();
  return db.games.filter((g) => g.era === 'four-team' && (g.home === st.team.id || g.away === st.team.id) && g.date && g.date >= from && g.date <= t
    && g.status !== 'final' && g.status !== 'postponed' && !g.lockAt && !(g.unplayed && g.unplayed.open) && kickoffTs(g) + MUST_SCORE_AFTER <= now)
    .sort((a, b) => kickoffTs(a) - kickoffTs(b))[0] || null;
}
function mustScorePop(db, g) {
  const a = db.teams[g.home], b = db.teams[g.away];
  return `<div class="mpop must-score" id="mustScore" role="dialog" aria-modal="true" aria-labelledby="mustT"><div class="mpop-box">
  <h2 id="mustT">Score your game first</h2>
  <p><b>${logo(a, 20)} ${esc(a.name)} vs ${logo(b, 20)} ${esc(b.name)}</b><br><span class="muted">${esc(shortDate(g.date))} · ${esc(time12(g.time))}</span></p>
  <p>As a captain or rep you have to post the score before you can use the site. It takes a minute: tap who scored and post.</p>
  <a class="btn" href="/team/score/${esc(g.id)}">Score it now</a>
</div></div><script>document.documentElement.classList.add('disc-on')</script>`;
}
const countdown = (g) => (g.status === 'scheduled' && kickoffTs(g) > Date.now() ? `<div class="cd" data-ts="${kickoffTs(g)}"><div><b>–</b><small>days</small></div><div><b>–</b><small>hrs</small></div><div><b>–</b><small>min</small></div><div><b>–</b><small>sec</small></div></div>` : '');
const countdownScript = `<script>(()=>{const els=document.querySelectorAll('.cd');if(!els.length)return;const tick=()=>els.forEach(el=>{let s=Math.max(0,Math.floor((+el.dataset.ts-Date.now())/1000));const v=[Math.floor(s/86400),Math.floor(s%86400/3600),Math.floor(s%3600/60),s%60];el.querySelectorAll('b').forEach((b,i)=>b.textContent=String(v[i]).padStart(2,'0'));if(!s)el.classList.add('done')});tick();setInterval(tick,1000)})()</script>`;


// ---------- public routes ----------
app.get('/', async (req, res, next) => {
 try {
  const db = load();
  const t = today();
  const four = L.isFour(db);
  const name = currentUser(req);
  const lastW = weeklyWinners(await leaderboard(db)).at(-1);
  const mw = (db.midweek || []).at(-1);
  const dated = L.currentGames(db).filter((g) => g.date).sort((a, b) => a.date.localeCompare(b.date) || String(a.time).localeCompare(String(b.time)));
  const teams = L.liveTeams(db);
  const recs = Object.fromEntries(teams.map((tm) => [tm.id, record(teamStats(db, tm.id)) + (tm.city ? ' · ' + tm.city : '')]));
  const upcoming = dated.filter((g) => g.date >= t && g.status !== 'final' && g.status !== 'postponed');
  const todays = dated.filter((g) => g.date === t);
  const heroDate = todays.length ? t : upcoming[0] && upcoming[0].date;
  const heroGames = heroDate ? dated.filter((g) => g.date === heroDate) : [];
  const heroDay = heroDate ? dp(heroDate) : null;
  const doneDays = [...new Set(dated.filter((g) => isFinal(g) && g.date !== heroDate).map((g) => g.date))];
  const lastDay = doneDays.filter((d) => !heroDate || d < heroDate).pop() || doneDays.pop();
  const recent = lastDay ? dated.filter((g) => g.date === lastDay && isFinal(g)) : [];
  const nextKick = heroGames.find((g) => g.status === 'scheduled' && kickoffTs(g) > Date.now());
  const bowlG = heroGames.find((g) => g.bowl && g.type !== 'playoff');
  const allFinal = heroGames.length && heroGames.every(isFinal);
  const heroTitle = !heroGames.length ? 'Season complete' : heroDate === t ? (allFinal ? "Today's results" : 'Game day') : `${heroDay.dowl}, ${heroDay.mon} ${heroDay.day}`;
  const heroSmall = !heroGames.length ? '' : heroDate === t ? `${longDate(t)}` : 'Next game day';

  // standings snapshot + playoff race
  let standings, race = '';
  if (four) {
    standings = LP.standingsCard(db);
    const rows = L.standings(db), bv = L.bracketView(db), tags = L.clinchTags(db, rows);
    const over = L.regularSeasonOver(db, t), left = Math.round(rows.reduce((n, r) => n + r.rem, 0) / 2);
    const champ = bv.champion && db.teams[bv.champion];
    race = `<div class="card"><div class="card-h"><h2>${icon('trophy')} Playoff race</h2><a href="/playoffs">Full picture ${icon('arrow')}</a></div>
      ${champ ? `<div class="champ" style="--a:${esc(champ.color)}">${logo(champ, 56)}<div><div class="kicker">Super Bowl champions</div><h2>${esc(champ.name)}</h2></div></div>` : `<p class="muted sm" style="margin:0 0 6px">All four teams make the Playoffs (double elimination, May 18 to 20). ${over ? 'The regular season is over.' : `About ${left} regular-season game${left === 1 ? '' : 's'} left, so every game moves the seeds.`}</p>
      <ol class="plain">${bv.seeds.map((id, i) => { const tm = db.teams[id], tg = tags[id] && tags[id].tags[0]; return `<li><b>#${i + 1}</b>${logo(tm, 26)}<a href="/teams/${esc(id)}">${esc(tm.name)}</a>${tg ? `<span class="chip" style="margin-left:auto">${esc(tg.text.replace('Locked in as the ', '').replace('Clinched ', 'Clinched '))}</span>` : ''}</li>`; }).join('')}</ol>
      <p class="muted sm" style="margin:8px 0 0">${bv.projected ? 'Seeds if the season ended today.' : 'Seeds are set.'}</p>`}</div>`;
  } else {
    const [A, B] = teams;
    const sA = teamStats(db, A.id), sB = teamStats(db, B.id);
    const totalW = sA.w + sB.w;
    standings = `<div class="card"><div class="card-h"><h2>Standings</h2><a href="/stats/team">Team stats ${icon('arrow')}</a></div>
    ${[[A, sA], [B, sB]].sort((x, y) => y[1].w - x[1].w || x[1].l - y[1].l).map(([tm, s2], i) => `<a class="stand" href="/teams/${tm.id}"><span class="rank">${i + 1}</span>${logo(tm, 36)}<div class="stand-n"><b>${esc(tm.name)}</b><small>${esc(tm.city)}</small></div><b class="rec">${record(s2)}</b></a>`).join('')}
    <div class="race"><div style="width:${totalW ? (sA.w / totalW) * 100 : 50}%;background:${esc(A.color)}"></div><div style="flex:1;background:${esc(B.color)}"></div></div>
    <div class="race-l"><span>${esc(A.abbr)} ${sA.w}W</span><span>Season series</span><span>${sB.w}W ${esc(B.abbr)}</span></div></div>`;
    const bowls = db.bowls.map((b) => ({ b, g: L.currentGames(db).find((g) => g.bowl === b.slug) })).filter(({ g }) => g);
    race = `<div class="card"><div class="card-h"><h2>Road to the Super Bowl</h2></div><ol class="road">
      ${bowls.map(({ b, g }) => { const wn = winner(g); return `<li class="${isFinal(g) ? 'done' : ''}"><a href="/playoffs/${b.slug}"><span class="road-dot"></span><div><b>${esc(b.name)}</b><small>${esc(g.date ? shortDate(g.date) : 'Date TBD')}</small></div>${wn ? `<span class="road-w">${logo(db.teams[wn], 22)} ${esc(db.teams[wn].abbr)}</span>` : ''}</a></li>`; }).join('')}</ol></div>`;
  }

  // ---------- the 4-team Home: game day first, then you, then the league ----------
  if (four) {
    const now = Date.now();
    const board = await leaderboard(db).catch(() => []);
    const champW = weeklyWinners(board).at(-1);
    const winP = (g) => { // each side's chance to win, from the Pick'em moneylines
      try { const ms = pk.markets(db, g).list.filter((m) => m.group === 'Winner'); const a = ms.find((m) => m.key === 'ml:' + g.home), b = ms.find((m) => m.key === 'ml:' + g.away); if (!a || !b) return null; const s = a.p + b.p; return [a.p / s, b.p / s]; } catch (e) { return null; }
    };
    const pickable = new Set(pk.openGames(db, TZ).map((g) => g.id));
    const matchCard = (g) => {
      const A = db.teams[g.home], B = db.teams[g.away], wp = g.status === 'scheduled' ? winP(g) : null;
      return `<div class="h2-m">${gameCard(db, g, { big: true, noDate: true, noBowl: true, rec: recs })}
        ${wp || pickable.has(g.id) ? `<div class="h2-m-foot">${wp ? `<div class="h2-wp"><span style="color:${esc(A.color)}">${esc(A.abbr)} ${Math.round(wp[0] * 100)}%</span><div class="h2-wp-bar"><i style="width:${(wp[0] * 100).toFixed(1)}%;background:${esc(A.color)}"></i><i style="background:${esc(B.color)}"></i></div><span style="color:${esc(B.color)}">${Math.round(wp[1] * 100)}% ${esc(B.abbr)}</span></div>` : ''}
          ${pickable.has(g.id) ? `<a class="btn sm h2-pick" href="/pickem?game=${esc(g.id)}">${icon('pick')} Pick this game</a>` : ''}</div>` : ''}</div>`;
    };
    const kick = heroGames.filter((g) => g.status === 'scheduled').map(kickoffTs).filter((x) => x > now).sort()[0];
    const liveN = heroGames.filter((g) => g.status === 'live').length;
    const status = liveN ? `<span class="h2-chip live"><i></i>${liveN === 1 ? '1 game live' : 'Both games live'}</span>`
      : kick ? `<span class="h2-chip">${icon('clock')} Kickoff in <b class="h2-cd" data-ts="${kick}">…</b></span>`
      : allFinal ? `<span class="h2-chip">Final</span>` : '';
    const dayName = heroDate ? (heroDate === t ? 'Today' : heroDate === addDays(t, 1) ? 'Tomorrow' : `${heroDay.dowl}`) : '';
    const hero = `<section class="h2-hero">
      <div class="h2-head"><div><div class="kicker">${heroGames.length ? `${heroDate === t ? 'Game day' : 'Next game day'}${bowlG ? ` · <a href="/playoffs/${esc(bowlG.bowl)}">${esc(bowlName(db, bowlG.bowl))}</a>` : ''}` : 'Metcalf Football League'}</div>
        <h1>${heroGames.length ? `${esc(dayName)}<span>${esc(heroDay.mon)} ${heroDay.day}</span>` : 'Season complete'}</h1></div>${status}</div>
      <div class="h2-pair">${heroGames.map(matchCard).join('') || recent.map((g) => gameCard(db, g, { big: true, rec: recs })).join('') || '<div class="card"><p class="muted" style="margin:0">Nothing scheduled.</p></div>'}</div>
    </section>`;

    // you: coins, rank, picks, and anything waiting on you as a captain or rep
    let you = '';
    if (name) {
      const { acct } = await loadAccount(db, name);
      const rank = board.findIndex((x) => x.name === name) + 1;
      const st = TR.staffOf(db, name), offers = st ? TR.offersWaiting(db, name) : 0;
      const toScore = st ? dated.filter((g) => (g.home === st.team.id || g.away === st.team.id) && g.status !== 'final' && g.status !== 'postponed' && g.date <= t && kickoffTs(g) < now) : [];
      const todo = [
        ...(toScore.length ? [`<a class="h2-todo" href="/team/score">${icon('scores')}<span><b>Score your game</b><small>${esc(st.team.name)} played${toScore.length > 1 ? ` · ${toScore.length} games` : ''}</small></span></a>`] : []),
        ...(offers ? [`<a class="h2-todo" href="/team/trades">${icon('swap')}<span><b>${offers} trade offer${offers === 1 ? '' : 's'}</b><small>waiting for ${st.role === 'captain' ? 'you' : 'your captain'}</small></span></a>`] : []),
      ];
      you = acct ? `<section class="h2-you">
        <a class="h2-stat big" href="/pickem/me"><small>Your coins</small><b>${icon('coin')}${acct.balance.toLocaleString('en-US')}</b></a>
        <a class="h2-stat" href="/pickem/leaderboard"><small>Rank</small><b>${rank ? ordinal(rank) : '–'}</b><span>of ${board.length}</span></a>
        <a class="h2-stat" href="/pickem/me"><small>Open picks</small><b>${acct.pending}</b><span>${acct.won}-${acct.lost} record</span></a>
        <div class="h2-you-go"><a class="btn" href="/pickem">${icon('pick')} Make picks</a><a class="btn ghost" href="/pickem/cards">${icon('card')} Lineup</a></div>
        ${todo.length ? `<div class="h2-todos">${todo.join('')}</div>` : ''}
      </section>` : '';
    } else {
      you = `<section class="h2-join card"><div><h2>Play along with every game</h2><p class="muted">Free coins to pick winners, scores and touchdowns. Open packs of real MFL players, set a Lineup, and play 3D Blitz and Modern Bowl in Extras.</p></div><div class="h2-you-go"><a class="btn" href="/pickem/signup">Sign up free</a><a class="btn ghost" href="/pickem/login">Log in</a></div></section>`;
    }

    // standings with games back and streaks, and the road to the Playoffs
    const rows = L.standings(db), lead = rows[0];
    const gb = (r) => { const x = ((lead.w - r.w) + (r.l - lead.l)) / 2; return x <= 0 ? '–' : String(x); };
    const left = Math.round(rows.reduce((n, r) => n + r.rem, 0) / 2);
    const pDays = L.PLAYOFF_DAYS && L.PLAYOFF_DAYS[0] ? Math.max(0, Math.round((Date.parse(L.PLAYOFF_DAYS[0] + 'T12:00:00Z') - Date.parse(t + 'T12:00:00Z')) / 864e5)) : null;
    const stand = `<div class="card h2-stand"><div class="card-h"><h2>${icon('list')} Standings</h2><a href="/standings">Full table ${icon('arrow')}</a></div>
      <table class="tbl"><thead><tr><th class="l">Team</th><th>W-L</th><th>PCT</th><th>GB</th><th>Strk</th></tr></thead><tbody>
      ${rows.map((r) => { const s2 = teamStats(db, r.id); return `<tr><td class="l"><a class="h2-tm" href="/teams/${esc(r.id)}"><span class="h2-rk">${r.rank}</span>${logo(r.team, 26)}<b>${esc(r.team.name)}</b></a></td><td><b>${r.record}</b></td><td>${r.gp ? r.pct.toFixed(3).replace(/^0/, '') : '.000'}</td><td>${gb(r)}</td><td>${s2.streak || '–'}</td></tr>`; }).join('')}
      </tbody></table>
      <a class="h2-road" href="/playoffs">${icon('trophy')}<span><b>The Playoffs${pDays != null && pDays > 0 ? ` in ${pDays} days` : ''}</b><small>All four teams · double elimination · Super Bowl May 20${left ? ` · ${left} regular-season games left` : ''}</small></span>${icon('arrow')}</a></div>`;

    // league leaders
    const R = ratings(db).filter((x) => !x.t.archived);
    const top = (k) => R.filter((x) => x[k] > 0).sort((a, b) => b[k] - a[k] || b.r - a.r)[0];
    const leaders = [['td', 'Touchdowns'], ['pass', 'TD passes'], ['int', 'Interceptions'], ['mvp', 'Game MVPs']].map(([k, n]) => [n, top(k), k]).filter(([, x]) => x);
    const lead4 = leaders.length ? `<div class="card"><div class="card-h"><h2>${icon('star')} Leaders</h2><a href="/stats/mvp">MVP race ${icon('arrow')}</a></div><div class="h2-leaders">
      ${leaders.map(([n, x, k]) => `<a class="h2-ld" href="${playerUrl(x.t, x.p)}" style="--a:${esc(x.t.color)}">${avatar(x.t, x.p, 46)}<span><small>${esc(n)}</small><b>${esc(x.p.name)}</b><em>${esc(x.t.name)}</em></span><strong>${x[k]}</strong></a>`).join('')}</div></div>` : '';

    // the next few game days
    const nextDays = [...new Set(dated.filter((g) => g.date > (heroDate || t) && g.status === 'scheduled').map((g) => g.date))].slice(0, 4);
    const soon = nextDays.length ? `<div class="card"><div class="card-h"><h2>${icon('cal')} Coming up</h2><a href="/schedule">Schedule ${icon('arrow')}</a></div><div class="h2-soon">
      ${nextDays.map((d) => { const dd = dp(d), gs = dated.filter((g) => g.date === d); const bw = gs.find((g) => g.bowl && g.type !== 'playoff'); return `<div class="h2-day"><div class="h2-dd"><b>${esc(dd.dow)}</b><span>${esc(dd.mon)} ${dd.day}</span></div><div class="h2-dg">${bw ? `<span class="tag bowl">${esc(bowlName(db, bw.bowl))}</span>` : ''}${gs.map((g) => `<a href="/games/${esc(g.id)}">${logo(db.teams[g.home], 20)}<b>${esc(db.teams[g.home].abbr)}</b><i>vs</i><b>${esc(db.teams[g.away].abbr)}</b>${logo(db.teams[g.away], 20)}</a>`).join('')}</div></div>`; }).join('')}</div></div>` : '';

    // Pick'em top 5 and the champ of the week
    const top5 = board.slice(0, 5);
    const lb = top5.length ? `<div class="card"><div class="card-h"><h2>${icon('pick')} Pick'em leaders</h2><a href="/pickem/leaderboard">Leaderboard ${icon('arrow')}</a></div><ol class="h2-lb">
      ${top5.map((u, i) => `<li class="${u.name === name ? 'me' : ''}"><span>${i + 1}</span><a href="/pickem/u/${esc(u.name)}">@${esc(u.name)}</a><b>${icon('coin')}${u.balance >= 1e6 ? (u.balance / 1e6).toFixed(u.balance >= 1e8 ? 0 : 1) + 'M' : u.balance.toLocaleString('en-US')}</b></li>`).join('')}</ol>
      ${champW ? `<a class="h2-champ" href="/pickem/u/${esc(champW.name)}">${icon('star')}<span>Champion of the week: <b>@${esc(champW.name)}</b></span><em class="up">${signed(champW.profit)}</em></a>` : ''}</div>` : '';

    // news: the Midweek Recap and the latest move
    const tx = [...(db.transactions || [])].sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id)[0];
    const news = mw || tx ? `<div class="card"><div class="card-h"><h2>${icon('info')} News</h2></div>
      ${mw ? `<a class="h2-news" href="/midweek"><small>The Midweek Recap · ${esc(shortDate(mw.date))}</small><b>${esc(mw.headline)}</b><span class="muted sm">${esc(mw.intro.slice(0, 120))}${mw.intro.length > 120 ? '…' : ''}</span></a>` : ''}
      ${tx ? `<div class="h2-news"><small>Latest move · ${esc(shortDate(tx.date))}</small><div class="sm">${txLine(db, tx)}</div><a class="sm" href="/transactions">All transactions ${icon('arrow')}</a></div>` : ''}</div>` : '';

    const play = `<div class="h2-play">
      <a class="h2-tile t1" href="/arcade">${icon('arc')}<b>Extras</b><span>3D Blitz and Modern Bowl</span></a>
      <a class="h2-tile t2" data-offers href="/pickem/cards">${icon('card')}<b>MFL Cards</b><span>Packs, Lineup, trades</span></a>
      <a class="h2-tile t3" href="/pickem/survivor">${icon('fire')}<b>Survivor</b><span>Pick one team a day</span></a>
      <a class="h2-tile t4" href="/coins">${icon('coin')}<b>Earn coins</b><span>Every way to earn</span></a></div>`;

    const cdScript = `<script>(()=>{const el=document.querySelectorAll('.h2-cd');if(!el.length)return;const f=()=>el.forEach((e)=>{let s=Math.max(0,Math.floor((+e.dataset.ts-Date.now())/1000));const d=Math.floor(s/86400),h=Math.floor(s%86400/3600),m=Math.floor(s%3600/60),x=s%60;e.textContent=d?d+'d '+h+'h '+m+'m':h?h+'h '+m+'m':m+'m '+String(x).padStart(2,'0')+'s'});f();setInterval(f,1000)})()</script>`;
    return res.send(layout(req, 'Metcalf Football League', `<div class="wrap home h2">
      ${hero}${you}
      <div class="h2-grid">
        <div class="col">${stand}${EX.oddsCard(db, { link: true, note: false })}${soon}${news}</div>
        <div class="col">${lead4}${EX.awardsHome(db)}${lb}</div>
      </div>
      <h2 class="h2-sec">Play</h2>${play}
    </div>${cdScript}`));
  }

  // your picks (or an invitation to play)
  let mine;
  if (name) {
    const { acct } = await loadAccount(db, name);
    const openN = pk.openGames(db, TZ).length;
    mine = acct ? `<div class="card me-card"><div class="card-h"><h2>${icon('pick')} Your picks</h2><a href="/pickem/me">All picks ${icon('arrow')}</a></div>
      <div class="coins-big">${acct.balance.toLocaleString('en-US')}</div><small class="muted">play coins</small>
      <div class="trio"><div><b>${acct.pending}</b><span>Open</span></div><div><b>${acct.won}</b><span>Won</span></div><div><b>${acct.lost}</b><span>Lost</span></div></div>
      <div class="btn-row"><a class="btn" href="/pickem">${openN ? 'Make your picks' : "Open Pick'em"}</a><a class="btn ghost" href="/pickem/me">My picks</a></div></div>` : '';
  } else {
    mine = `<div class="card me-card"><div class="card-h"><h2>${icon('pick')} Pick'em</h2></div><p style="margin:0">Pick every game with free play coins: winners, margins, player touchdowns and combos. Climb the leaderboard.</p>
      <div class="btn-row"><a class="btn" href="/pickem/signup">Sign up free</a><a class="btn ghost" href="/pickem/login">Log in</a></div></div>`;
  }

  res.send(layout(req, 'Metcalf Football League', `
    <div class="wrap home">
      <section class="hm-hero">
        <div class="hm-top"><div><div class="kicker">${heroGames.length ? (heroDate === t ? 'Today' : 'Coming up') : 'Metcalf Football League'}${bowlG ? ` · <a href="/playoffs/${esc(bowlG.bowl)}">${esc(bowlName(db, bowlG.bowl))}</a>` : ''}</div>
          <h1>${heroSmall ? `<small>${esc(heroSmall)}</small>` : ''}${esc(heroTitle)}</h1></div>${nextKick ? countdown(nextKick) : ''}</div>
        <div class="gc-pair">${heroGames.map((g) => gameCard(db, g, { big: true, noDate: true, noBowl: true, rec: recs })).join('') || recent.map((g) => gameCard(db, g, { big: true, rec: recs })).join('') || '<div class="card"><p class="muted" style="margin:0">Nothing scheduled.</p></div>'}</div>
      </section>
      ${recent.length && heroGames.length ? `<div class="sec-h"><h2>Latest results · ${esc(shortDate(lastDay))}</h2><a href="/scores">All scores ${icon('arrow')}</a></div><div class="gc-pair">${recent.map((g) => gameCard(db, g, { noDate: true, rec: recs })).join('')}</div>` : ''}
      <div class="hm-grid">
        <div class="col"><div class="sec-h"><h2>The league</h2><a href="/${four ? 'standings' : 'stats/team'}">Standings ${icon('arrow')}</a></div>${standings}${race}</div>
        <div class="col"><div class="sec-h"><h2>Play</h2></div>${mine}
          <div class="tiles"><a class="tile hot" href="/arcade">${icon('arc')}<b>Extras</b><span>3D Blitz and Modern Bowl</span></a><a class="tile" data-offers href="/pickem/cards">${icon('card')}<b>MFL Cards</b><span>Packs, Lineup, trades</span></a><a class="tile" href="/stats/players">${icon('star')}<b>Leaders</b><span>Touchdowns and more</span></a><a class="tile" href="/coins">${icon('coin')}<b>Earn coins</b><span>Every way to earn</span></a></div>
          ${lastW ? `<a class="card botw" href="/pickem/u/${esc(lastW.name)}" style="display:flex;align-items:center;gap:14px"><span style="color:#ffd96a">${icon('star')}</span><div><small class="muted">Pick'em champion of the week</small><div><b>@${esc(lastW.name)}</b></div></div><span class="up" style="margin-left:auto;font-weight:700">${signed(lastW.profit)}</span></a>` : ''}
          ${mw ? `<a class="card mw-promo" href="/midweek" style="display:block"><small class="muted">${icon('cal')} The Midweek Recap · ${esc(shortDate(mw.date))}</small><b style="display:block;font-size:17px;margin:4px 0">${esc(mw.headline)}</b><span class="muted sm">${esc(mw.intro.slice(0, 130))}${mw.intro.length > 130 ? '…' : ''}</span></a>` : ''}
        </div>
      </div>
    </div>${countdownScript}`));
 } catch (e) { next(e); }
});

// All four teams in one place.
app.get('/teams', (req, res) => {
  const db = load();
  const rows = L.isFour(db) ? Object.fromEntries(L.standings(db).map((r) => [r.id, r])) : {};
  res.send(layout(req, 'Teams', pageHead('2026–27 Season', 'Teams', 'Tap a team for its roster, schedule, depth chart and stats.') + `<div class="wrap"><div class="team-tiles">
    ${L.liveTeams(db).map((tm) => { const sx = teamStats(db, tm.id); return `<a class="team-tile" href="/teams/${esc(tm.id)}" style="--a:${esc(tm.color)}">${logo(tm, 64)}<div><b>${esc(tm.name)}</b><small>${tm.city ? esc(tm.city) + ' · ' : ''}${tm.roster.length} players${rows[tm.id] && sx.gp ? ' · ' + ordinal(rows[tm.id].rank) + ' place' : ''}</small></div><b class="rec">${record(sx)}</b></a>`; }).join('')}
  </div></div>`));
});

// The whole site on one page (the phone's "More" tab).
app.get('/more', (req, res) => {
  const db = load(), user = currentUser(req), admin = adminSession(req);
  const st = user ? TR.staffOf(db, user) : null;
  const offersN = st ? TR.offersWaiting(db, user) : 0;
  const bowls = (db.bowls || []).filter((b) => b.era !== 'two-team');
  const me = `<div class="card"><div class="mlist">${user ? `<a href="/pickem/me">${icon('user')} @${esc(user)}<small>My account</small></a>` : `<a href="/pickem/login">${icon('user')} Log in</a><a href="/pickem/signup">${icon('plus')} Sign up free</a>`}${st ? `<a href="/team">${icon('swap')} My team${offersN ? `<small>${offersN} offer${offersN === 1 ? '' : 's'} waiting</small>` : ''}</a>` : ''}${user ? '<a href="/pickem/logout">' + icon('arrow') + ' Log out</a>' : ''}</div></div>`;
  res.send(layout(req, 'More', pageHead('Everything on the site', 'More') + `<div class="wrap"><div class="more-page">${me}
    ${moreGroups(db, user, admin).map((g) => `<div class="card"><h4>${esc(g.h)}</h4><div class="mlist">${g.items.map(([h, n, ic]) => `<a href="${h}">${icon(ic)} ${esc(n)}</a>`).join('')}</div></div>`).join('')}
    ${bowls.length ? `<div class="card" id="bowls"><h4>Bowl days and the Playoffs</h4><div class="mlist">${bowls.map((b) => `<a href="/playoffs/${esc(b.slug)}">${icon('trophy')} ${esc(b.name)}<small>${b.date ? esc(shortDate(b.date)) : ''}</small></a>`).join('')}</div></div>` : ''}
  </div></div>`));
});

app.get('/schedule', (req, res) => {
  const db = load();
  const months = [...new Set(L.currentGames(db).filter((g) => g.date).map((g) => g.date.slice(0, 7)))].sort();
  const t = today().slice(0, 7);
  const cur = months.includes(req.query.month) ? req.query.month : months.includes(t) ? t : months[0];
  const games = L.currentGames(db).filter((g) => g.date?.startsWith(cur)).sort((a, b) => a.date.localeCompare(b.date) || String(a.time).localeCompare(String(b.time)));
  const tbd = L.currentGames(db).filter((g) => !g.date);
  res.send(layout(req, 'Schedule', pageHead('2026–27 Season', 'Schedule', L.isFour(db) ? 'Every school day · 12:35 PM · two games, one on each field' : `Mon, Tue, Thu &amp; Fri · 12:35 PM · ${VENUE}`) +
    `<div class="wrap">${monthTabs('/schedule', months, cur)}${dayGroups(db, games)}${tbd.length ? `<section class="day"><h3>Date TBD</h3><div class="grid-cards">${tbd.map((g) => gameCard(db, g, { noDate: true })).join('')}</div></section>` : ''}</div>`));
});

// Before the first game of the 4-team season: the first game day, and the way to the old 2-team scores.
function scoresEmpty(db) {
  const first = L.currentGames(db).filter((g) => g.date && g.status === 'scheduled').sort((a, b) => a.date.localeCompare(b.date))[0];
  const day = first ? L.currentGames(db).filter((g) => g.date === first.date) : [];
  return `<div class="card empty-st"><h2>No scores yet</h2><p class="muted">${first ? `The first games are ${esc(longDate(first.date))} at ${time12(first.time)}. Scores show up here live.` : 'Scores show up here once games are played.'}</p>
    <div class="btn-row"><a class="btn" href="/schedule">${icon('cal')} Full schedule</a>${L.isFour(db) ? `<a class="btn ghost" href="/archive">Pineapples &amp; KTCS scores (Archive)</a>` : ''}</div></div>
    ${day.length ? `<div class="gc-pair" style="margin-top:16px">${day.map((g) => gameCard(db, g)).join('')}</div>` : ''}`;
}
app.get('/scores', (req, res) => {
  const db = load();
  const t = today();
  const played = L.currentGames(db).filter((g) => g.date && (g.date <= t || g.status !== 'scheduled'));
  const months = [...new Set(played.map((g) => g.date.slice(0, 7)))].sort();
  const cur = months.includes(req.query.month) ? req.query.month : months[months.length - 1];
  const games = played.filter((g) => g.date.startsWith(cur || '')).sort((a, b) => b.date.localeCompare(a.date) || String(a.time).localeCompare(String(b.time)));
  res.send(layout(req, 'Scores', pageHead('2026–27 Season', 'Scores') +
    `<div class="wrap">${months.length ? monthTabs('/scores', months, cur) : ''}${dayGroups(db, games) || scoresEmpty(db)}</div>`));
});

app.get('/games/:id', (req, res) => {
  const db = load();
  const g = db.games.find((x) => x.id === req.params.id);
  if (!g) return res.status(404).send(layout(req, 'Not Found', pageHead('404', 'Game not found')));
  const a = db.teams[g.home], b = db.teams[g.away], w = winner(g);
  const evs = g.events || [];
  const lbl = gameLabel(db, g);

  // the AI's coin review of the notes (playerpay.js pays from it): the rating of each notable catch/play, the bonuses it gave
  const AP = g.aiPay, apk = (n) => Math.round(n).toLocaleString('en-US');
  const apLine = (i, e) => {
    if (!AP) return '';
    const out = [];
    if ((e.type === 'CATCH' || e.type === 'PLAY') && AP.plays && AP.plays[i] != null) out.push(`Rated ${apk(AP.plays[i])} coins${AP.why && AP.why[i] ? ': ' + esc(AP.why[i]) : ''}`);
    for (const x of AP.bonus || []) if (x.i === i) out.push(`Bonus +${apk(x.coins)} to ${esc(x.player)}${x.why ? ': ' + esc(x.why) : ''}`);
    return out.length ? `<small class="ap-note">🪙 ${out.join(' · ')}</small>` : '';
  };
  const apLoose = AP ? (AP.bonus || []).filter((x) => x.i == null || !evs[x.i]) : [];
  const apFoot = isFinal(g) && evs.length ? `<p class="muted sm ap-foot">${AP ? `🪙 Coins from the play notes reviewed${AP.at ? ' ' + esc(longDate(AP.at.slice(0, 10))) : ''}.${apLoose.length ? ' Also: ' + apLoose.map((x) => `+${apk(x.coins)} to ${esc(x.player)}${x.why ? ' (' + esc(x.why) + ')' : ''}`).join(', ') + '.' : ''}` : '🪙 The play notes have not been reviewed for coins yet.'}</p>` : '';
  const plays = `<div class="card"><div class="card-h"><h2>Plays</h2><span class="muted sm">Not in game order</span></div>${evs.length ? `<ol class="plays">${evs.map((e, i) => {
    const tm = db.teams[e.team] || a;
    const [cls, label] = playTag(e);
    return `<li style="--c:${esc(tm.color)}">${logo(tm, 32)}<div><span class="tag ${cls}">${label}</span>
      <p>${playLine(db, g, e)}</p>${apLine(i, e)}</div></li>`;
  }).join('')}</ol>${apFoot}` : boxStatus(g) === 'unknown' ? '' : `<p class="muted">${isFinal(g) ? 'No plays were recorded for this game.' : 'Plays will show up here after the game.'}</p>`}${boxNote(g) ? `<p class="box-warn ${boxStatus(g)}">${icon('clock')} ${esc(boxNote(g))}</p>` : ''}</div>`;

  const box = (tm) => {
    const rows = {};
    const r = (n) => (rows[n] = rows[n] || { td: 0, ptd: 0, int: 0, two: 0, ...Object.fromEntries(Object.values(STATS).map((st) => [st.key, 0])) });
    for (const e of evs) {
      if (e.team !== tm.id) continue;
      if (twoGood(e) && e.twoBy) r(e.twoBy).two++;
      if (e.player) r(e.player)[e.type === 'TD' ? 'td' : e.type === 'INT' ? 'int' : STATS[e.type].key]++;
      if (e.type === 'TD' && e.passer) r(e.passer).ptd++;
    }
    const list = Object.entries(rows);
    // Only show the extra stat columns this game actually has.
    const cols = [['td', 'TD'], ['ptd', 'Pass TD'], ['int', 'INT'], ['two', '2-pt'], ...Object.values(STATS).map((st) => [st.key, st.short])].filter(([k], i) => i < 3 || list.some(([, x]) => x[k]));
    const outNames = tm.roster.filter((p) => pk.isOut(g, tm.id, p.id)).map((p) => p.name);
    const pens = evs.filter((e) => e.team === tm.id && e.type === 'PEN');
    const penLine = pens.length ? `<p class="muted sm out-line">Penalties: ${pens.length} (${esc(Object.entries(pens.reduce((o, e) => ((o[e.pen === 'PI' ? 'PI' : penName(e.pen)] = (o[e.pen === 'PI' ? 'PI' : penName(e.pen)] || 0) + 1), o), {})).map(([k, n]) => (n > 1 ? `${k} ×${n}` : k)).join(', '))})</p>` : '';
    const outLine = outNames.length ? `<p class="muted sm out-line">Did not play: ${esc(outNames.join(', '))}</p>` : '';
    const spF = usedInGame(g, 'first', tm.id), spL = usedInGame(g, 'last', tm.id);
    const spLine = (spF || spL) ? `<p class="muted sm out-line">Used: ${[spF ? playWord('first', spF) : '', spL ? playWord('last', spL) : ''].filter(Boolean).join(', ')}</p>` : '';
    return `<div class="card"><div class="card-h"><h2 class="th">${logo(tm, 26)} ${esc(tm.name)}</h2></div>${list.length ? `<div class="scroll"><table class="tbl"><thead><tr><th class="l">Player</th>${cols.map(([, n]) => `<th>${n}</th>`).join('')}</tr></thead><tbody>${list.map(([n, x]) => `<tr><td class="l">${playerLink(tm, n, true)}</td>${cols.map(([k]) => `<td>${x[k] || '–'}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : `<p class="muted">${boxStatus(g) === 'unknown' ? 'Box score unknown.' : 'No player stats recorded.'}</p>`}${penLine}${outLine}${spLine}</div>`;
  };

  const center = isFinal(g)
    ? `<div class="gh-score${wordScore(g) ? ' gh-words' : ''}"><span class="${w && w !== a.id ? 'dim' : ''}">${esc(scoreOf(g, 'home'))}</span><i>–</i><span class="${w && w !== b.id ? 'dim' : ''}">${esc(scoreOf(g, 'away'))}</span></div>${statusBadge(g)}`
    : `<div class="gh-score vs"><i>VS</i></div>${statusBadge(g)}`;

  res.send(layout(req, `${a.name} vs ${b.name}`, `
    <section class="gh" style="--a:${esc(a.color)};--b:${esc(b.color)}"><div class="wrap">
      <div class="gh-meta">${lbl ? `<span class="tag ${g.type}">${esc(lbl)}</span>` : ''}<span>${icon('cal')} ${esc(longDate(g.date))}${g.date ? ' · ' + time12(g.time) : ''}</span><span>${icon('pin')} ${esc(venueOf(g))}</span></div>
      <div class="gh-row">
        <a href="/teams/${a.id}" class="gh-team ${w && w !== a.id ? 'dim' : ''}">${logo(a, 96)}<b>${esc(a.name)}</b><small>${a.city ? esc(a.city) + ' · ' : ''}${record(teamStats(db, a.id))}</small></a>
        <div class="gh-mid">${center}</div>
        <a href="/teams/${b.id}" class="gh-team ${w && w !== b.id ? 'dim' : ''}">${logo(b, 96)}<b>${esc(b.name)}</b><small>${b.city ? esc(b.city) + ' · ' : ''}${record(teamStats(db, b.id))}</small></a>
      </div>
      ${g.betsVoid ? `<div class="gh-note"><b>Pick'em voided</b> · Every pick on this game was cancelled and refunded by the commissioner${g.voidReason ? ': ' + esc(g.voidReason) : ''}.</div>` : ''}
      ${g.reason ? `<div class="gh-note">${g.status === 'postponed' && g.reason === 'Cancelled' ? '<b>Cancelled</b>' : g.status === 'postponed' ? '<b>Postponed</b> · ' : g.type === 'exhibition' ? '<b>Exhibition</b> · ' : ''}${g.status === 'postponed' && g.reason === 'Cancelled' ? '' : esc(g.reason)}</div>` : ''}
    </div></section>
    <div class="wrap">${isFinal(g) || g.status === 'postponed' ? '' : preview(db, g)}${recapCard(db, g, req)}${g.status === 'postponed' ? '' : pollCard(db, g, req)}</div>
    <div class="wrap game-grid">${plays}<div class="col">${box(a)}${box(b)}</div></div>${countdownScript}`));
});

function recapCard(db, g, req) {
  if (!isFinal(g)) return '';
  const m = gameMvp(db, g);
  const wait = Math.max(0, RECAP_COOLDOWN - (Date.now() - Date.parse(g.aiRecap?.rewrittenAt || 0)));
  const msg = { off: 'AI recaps are not set up yet.', wait: 'This recap was just rewritten. Try again later.', err: "Couldn't rewrite the recap right now. Try again soon." }[req?.query?.ai];
  const fm = fanMvp(db, g);
  const story = freshRecap(db, g)?.story || [];
  const fanBox = fm ? `<a class="mvp fan" href="${playerUrl(fm.t, fm.p)}" style="--a:${esc(fm.t.color)}"><span class="mvp-tag">${icon('user')} Fan MVP</span>${avatar(fm.t, fm.p, 52)}<b>${esc(fm.p.name)}</b><small>${fm.votes} vote${fm.votes === 1 ? '' : 's'}</small></a>` : '';
  const btn = ai.apiKey() ? `<form method="post" action="/games/${g.id}/recap" class="recap-go"><button class="btn sm ghost" ${wait ? 'disabled' : ''} onclick="this.textContent='Writing…'">${icon('swap')} ${wait ? `Rewrite again in ${Math.ceil(wait / 60000)} min` : 'Rewrite with AI'}</button>${msg ? `<span class="muted sm">${msg}</span>` : ''}</form>` : '';
  return `<div class="card recap" id="recap"><div class="card-h"><h2>Recap</h2>${gameLabel(db, g) ? `<span class="tag ${g.type}">${esc(gameLabel(db, g))}</span>` : ''}</div>
    <div class="recap-body">${m ? `<a class="mvp" href="${m.player ? playerUrl(m.tm, m.player) : '#'}" style="--a:${esc(m.tm.color)}"><span class="mvp-tag">${icon('trophy')} Game MVP</span>${m.player ? avatar(m.tm, m.player, 64) : ''}<b>${esc(m.name)}</b><small>${esc(m.line)}</small></a>` : ''}${fanBox}
    <div class="recap-txt"><p class="recap-lead">${esc(recap(db, g))}</p>${story.length ? `<div class="recap-more" id="rm-${esc(g.id)}">${story.map((x) => `<p>${esc(x)}</p>`).join('')}</div><button type="button" class="btn sm ghost recap-toggle" aria-expanded="false" aria-controls="rm-${esc(g.id)}" onclick="const o=this.getAttribute('aria-expanded')==='true';this.setAttribute('aria-expanded',!o);this.previousElementSibling.classList.toggle('open',!o);this.textContent=o?'Read the full story':'Show less';if(o)this.closest('.recap').scrollIntoView({block:'start',behavior:'smooth'})">Read the full story</button>` : ''}</div></div>${freshRecap(db, g) ? '<p class="muted sm ai-note">Recap and MVP by our AI analyst.</p>' : ''}${btn}</div>`;
}

// Auto-generated preview for games that haven't been played yet.
function preview(db, g) {
  const a = db.teams[g.home], b = db.teams[g.away];
  const sA = teamStats(db, a.id), sB = teamStats(db, b.id);
  const prev = db.games.filter((x) => isFinal(x) && x.date < (g.date || '9999') && [x.home, x.away].includes(a.id) && [x.home, x.away].includes(b.id)).sort((x, y) => y.date.localeCompare(x.date));
  const last = prev[0];
  const lead = (t) => playerLeaders(db).filter((p) => p.team === t.id).sort((x, y) => y.td - x.td)[0];
  const open = pk.isOpen(db, g, TZ);
  const m = open ? pk.markets(db, g) : null;
  const wp = (t) => (m ? Math.round((m.byKey[`ml:${t.id}`]?.p || 0) * 100) : null);
  const per = (n, gp) => (gp ? (n / gp).toFixed(1) : '0.0');
  const line = (label, x, y) => `<div class="pv-row"><b>${x}</b><span>${label}</span><b>${y}</b></div>`;
  const ldr = (t) => { const p = lead(t); return p && p.td ? `${esc(p.name)} (${p.td})` : '–'; };
  const A = g.aiPreview, wk = A?.watch && !pk.isOut(g, ...A.watch.split('|')) ? A.watch : null, watch = wk && cards.findPlayer(db, wk.split('|')[1]);
  const aiBox = A ? `<div class="aipv"><p>${esc(A.text)}</p><div class="aipv-row"><div class="aipv-pred"><small>AI prediction</small><b>${esc(a.abbr)} ${A.ph} – ${A.pa} ${esc(b.abbr)}</b></div>${watch ? `<a class="aipv-watch" href="${playerUrl(watch.t, watch.p)}">${avatar(watch.t, watch.p, 40)}<div><small>Player to watch</small><b>${esc(watch.p.name)}</b><span>${esc(A.why)}</span></div></a>` : ''}</div></div>` : '';
  return `<div class="card preview" style="--a:${esc(a.color)};--b:${esc(b.color)}">
    <div class="card-h"><h2>Game Preview</h2>${countdown(g)}</div>${aiBox}
    <div class="pv-head"><span>${logo(a, 28)} ${esc(a.abbr)}</span><span>${esc(b.abbr)} ${logo(b, 28)}</span></div>
    ${line('Record', record(sA), record(sB))}
    ${line('Points / game', per(sA.pf, sA.gp), per(sB.pf, sB.gp))}
    ${line('Allowed / game', per(sA.pa, sA.gp), per(sB.pa, sB.gp))}
    ${line('Touchdowns', sA.td, sB.td)}
    ${line('Interceptions', sA.int, sB.int)}
    ${line('Streak', sA.streak || '–', sB.streak || '–')}
    ${line('TD leader', ldr(a), ldr(b))}
    <p class="pv-note">${last ? `Last meeting: <a href="/games/${last.id}">${esc(db.teams[winner(last) || last.home].name)} ${winner(last) ? 'won' : 'tied'} ${Math.max(last.homeScore, last.awayScore)}–${Math.min(last.homeScore, last.awayScore)}</a> on ${esc(shortDate(last.date))}.` : 'First meeting of the season.'}
      ${m ? ` Pick'em gives ${esc(theT(a.name))} a ${wp(a)}% chance to win and ${esc(theT(b.name))} ${wp(b)}%${wp(a) + wp(b) < 100 ? ` (a tie is ${100 - wp(a) - wp(b)}%)` : ''}. To beat the margin pick, ${esc(theT(db.teams[m.fav].name))} need to win by ${Math.ceil(m.line)} or more.` : ''}</p>
    ${g.era === 'four-team' && !a.archived && !b.archived ? `<p class="pv-note"><a href="/h2h/${esc(a.id)}/${esc(b.id)}">${esc(a.abbr)} vs ${esc(b.abbr)}: full head-to-head ${icon('arrow')}</a></p>` : ''}
    ${open ? `<a class="btn" href="/pickem">${icon('coin')} Make your picks: ${m.list.length} picks</a>` : ''}
  </div>`;
}

// Each bowl gets its own look. Decorations are emoji/CSS only.
const BOWL_THEMES = {
  'halloween-bowl': { cls: 'halloween', fx: ['🎃', '🦇', '👻', '🕸️'], tag: 'Spooky season showdown' },
  'turkey-bowl': { cls: 'turkey', fx: ['🍂', '🍁', '🦃', '🥧'], tag: 'The Thanksgiving classic' },
  'christmas-bowl': { cls: 'christmas', fx: ['❄️', '❄️', '🎄', '🎁'], tag: 'Holiday bragging rights' },
  'spring-bowl': { cls: 'spring', fx: ['🌸', '🌷', '🌼', '🦋'], tag: 'Fresh start, same rivalry' },
  'super-bowl': { cls: 'super', fx: ['🏆', '✨', '🎉', '⭐'], tag: 'Winner takes the season' },
};
// Bowl hype: from a week before a bowl until the day after it, the whole site promotes it.
// (For the Halloween Bowl on Oct 30 that's through Oct 31; it all disappears on Nov 1.)
function hypeBowl(db) {
  const d = pk.nowLocal(TZ).slice(0, 10);
  for (const b of db.bowls) {
    const g = L.currentGames(db).find((x) => x.bowl === b.slug);
    if (!g || !g.date || g.status === 'postponed' || (L.isFour(db) && !b.playoff)) continue;
    if (d >= addDays(g.date, -7) && d <= addDays(g.date, 1)) return { b, g, th: BOWL_THEMES[b.slug] || { cls: 'super', fx: ['⭐'], tag: 'MFL Postseason' } };
  }
  return null;
}
const hypeState = (g) => (isFinal(g) ? 'final' : g.date < today() ? 'wait' : kickoffTs(g) <= Date.now() ? 'live' : 'pre');
function hypeBanner(db, cur) {
  const h = hypeBowl(db);
  if (!h || cur === `/playoffs/${h.b.slug}`) return '';
  const { b, g, th } = h, A = db.teams[g.home], B = db.teams[g.away], st = hypeState(g), wn = winner(g);
  const msg = st === 'final'
    ? `${wn ? `<b>${esc(db.teams[wn].name)} win the ${esc(b.name)}!</b>` : `<b>${esc(b.name)} ends in a tie!</b>`}<span>${esc(A.abbr)} ${esc(scoreOf(g, 'home'))}–${esc(scoreOf(g, 'away'))} ${esc(B.abbr)}</span>`
    : st === 'wait' ? `<b>${esc(b.name)}</b><span>${esc(A.abbr)} vs ${esc(B.abbr)} · Final score coming soon</span>`
    : st === 'live'
      ? `<b><i class="hb-live"></i>${esc(b.name)} is ON</b><span>${esc(A.abbr)} vs ${esc(B.abbr)} · ${esc(venueOf(g))}</span>`
      : `<b>${esc(b.name)}</b><span>${esc(A.abbr)} vs ${esc(B.abbr)} · ${g.date === today() ? 'Today' : esc(shortDate(g.date))} ${time12(g.time)} · <span class="hb-cd" data-ts="${kickoffTs(g)}"></span></span>`;
  return `<a class="hype-bar ${th.cls}" href="/playoffs/${b.slug}"><span class="hb-fx" aria-hidden="true">${th.fx[0]}</span><span class="hb-msg">${msg}</span><span class="hb-go">${st === 'final' ? 'Recap' : st === 'wait' ? 'Matchup' : 'Pregame show'} ${icon('arrow')}</span></a>`;
}
const hypeBarScript = `<script>(()=>{const e=document.querySelector('.hb-cd');if(!e)return;const f=()=>{const s=Math.max(0,Math.floor((+e.dataset.ts-Date.now())/1000));const d=Math.floor(s/86400),h=Math.floor(s%86400/3600),m=Math.floor(s%3600/60);e.textContent=s?'kickoff in '+(d?d+'d ':'')+(d||h?h+'h ':'')+m+'m'+(d?'':' '+String(s%60).padStart(2,'0')+'s'):'kickoff!'};f();setInterval(f,1000)})()</script>`;


// Pregame show for a bowl: AI breakdown (if the analyst wrote one) plus numbers that are always there.
function bowlShow(db, b, g, req) {
  const A = db.teams[g.home], B = db.teams[g.away];
  const sA = teamStats(db, A.id), sB = teamStats(db, B.id);
  const R = ratings(db), top = (t) => R.filter((x) => x.t.id === t.id && !pk.isOut(g, t.id, x.p.id)).slice(0, 3);
  const open = pk.isOpen(db, g, TZ), m = open ? pk.markets(db, g) : null;
  const wp = (t) => (m ? Math.round((m.byKey[`ml:${t.id}`]?.p || 0) * 100) : null);
  const meets = db.games.filter((x) => isFinal(x) && ((x.home === A.id && x.away === B.id) || (x.home === B.id && x.away === A.id)));
  const winsOf = (t) => meets.filter((x) => winner(x) === t.id).length, ties = meets.filter((x) => !winner(x)).length;
  const pts = meets.reduce((s, x) => s + x.homeScore + x.awayScore, 0);
  const S = g.aiBowlShow;
  const ai = S ? `<div class="card show-ai"><div class="card-h"><h2>📺 ${esc(S.headline)}</h2><span class="muted sm">MFL AI Analyst</span></div>
      <p class="show-intro">${esc(S.intro)}</p>
      <div class="show-secs">${S.sections.map((s) => `<div class="show-sec"><h3>${esc(s.title)}</h3><p>${esc(s.body)}</p></div>`).join('')}</div>
      <div class="show-call"><small>The Analyst's call</small><b>${esc(A.abbr)} ${S.ph} – ${S.pa} ${esc(B.abbr)}</b><span>${esc(S.call)}</span></div></div>`
    : g.aiPreview ? `<div class="card show-ai"><div class="card-h"><h2>📺 The Analyst's Preview</h2><span class="muted sm">MFL AI Analyst</span></div><p class="show-intro">${esc(g.aiPreview.text)}</p>
      <div class="show-call"><small>The Analyst's call</small><b>${esc(A.abbr)} ${g.aiPreview.ph} – ${g.aiPreview.pa} ${esc(B.abbr)}</b>${g.aiPreview.why ? `<span>Player to watch: ${esc(g.aiPreview.why)}</span>` : ''}</div></div>` : '';
  const watch = (t) => `<div class="show-team" style="--a:${esc(t.color)}"><div class="show-th">${logo(t, 30)}<b>${esc(t.name)}: players to watch</b></div>
    ${top(t).map((x, i) => `<a class="show-pl" href="${playerUrl(t, x.p)}">${avatar(t, x.p, 42)}<div><b>${esc(x.p.name)}</b><small>${i === 0 ? 'Go-to player' : i === 1 ? 'Difference maker' : 'X-factor'}${x.td ? ` · ${x.td} TD` : ''}${x.ptd ? ` · ${x.ptd} pass TD` : ''}</small></div><span class="show-r">${x.r}</span></a>`).join('') || '<p class="muted">Roster TBD.</p>'}</div>`;
  const per = (n, gp) => (gp ? (n / gp).toFixed(1) : '0.0');
  const bar = (label, x, y, nx = parseFloat(x) || 0, ny = parseFloat(y) || 0) => { const t = nx + ny || 1; return `<div class="tape-row"><b>${x}</b><div class="tape-bar"><span style="width:${(nx / t) * 100}%;background:${esc(A.color)}"></span><span style="width:${(ny / t) * 100}%;background:${esc(B.color)}"></span><em>${label}</em></div><b>${y}</b></div>`; };
  return `<div class="show">
    <div class="show-head"><span class="show-live">● PREGAME SHOW</span><h2>Everything you need before kickoff</h2></div>
    ${ai}
    <div class="show-grid">
      <div class="card"><div class="card-h"><h2>Tale of the Tape</h2></div>
        <div class="pv-head"><span>${logo(A, 26)} ${esc(A.abbr)}</span><span>${esc(B.abbr)} ${logo(B, 26)}</span></div>
        ${bar('Wins', sA.w, sB.w)}${bar('Points / game', per(sA.pf, sA.gp), per(sB.pf, sB.gp))}${bar('Touchdowns', sA.td, sB.td)}${bar('Interceptions', sA.int, sB.int)}
        <div class="tape-row plain"><b>${record(sA)}</b><em>Record</em><b>${record(sB)}</b></div>
        <div class="tape-row plain"><b>${sA.streak || '–'}</b><em>Streak</em><b>${sB.streak || '–'}</b></div></div>
      <div class="card"><div class="card-h"><h2>By the Numbers</h2></div><div class="show-nums">
        <div><b>${meets.length}</b><small>Meetings this season</small></div>
        <div><b>${winsOf(A)}-${winsOf(B)}${ties ? `-${ties}` : ''}</b><small>Series (${esc(A.abbr)}-${esc(B.abbr)}${ties ? '-T' : ''})</small></div>
        <div><b>${meets.length ? (pts / meets.length).toFixed(1) : '–'}</b><small>Points per meeting</small></div>
        <div><b>${m ? `${wp(A)}%` : '–'}</b><small>Pick'em: ${esc(A.abbr)} win chance</small></div></div>
        ${m ? `<div class="winbar"><div style="width:${wp(A)}%;background:${esc(A.color)}"><span>${esc(A.abbr)} ${wp(A)}%</span></div><div style="width:${100 - wp(A)}%;background:${esc(B.color)}"><span>${esc(B.abbr)} ${100 - wp(A)}%</span></div></div>` : ''}</div>
    </div>
    <div class="show-grid">${watch(A)}${watch(B)}</div>
    ${pollCard(db, g, req)}
    ${open ? `<a class="card show-pick" href="/pickem">${icon('coin')}<div><b>Lock in your ${esc(b.name)} picks</b><span>Winner, player TDs and combos with your MFL coins. Picks lock at kickoff.</span></div>${icon('arrow')}</a>` : ''}
  </div>`;
}
app.get('/playoffs/:slug', (req, res, next) => {
  const db = load();
  if (L.isFour(db)) return next(); // leaguepages.js: bowl days and the Super Bowl
  const b = db.bowls.find((x) => x.slug === req.params.slug);
  if (!b) return res.status(404).send(layout(req, 'Not Found', pageHead('404', 'Bowl not found')));
  const g = db.games.find((x) => x.bowl === b.slug);
  const champ = g && winner(g) ? db.teams[winner(g)] : null;
  const th = BOWL_THEMES[b.slug] || { cls: 'super', fx: ['⭐'], tag: 'MFL Postseason' };
  const A = g && db.teams[g.home], B = g && db.teams[g.away];
  const fx = Array.from({ length: 18 }, (_, i) => `<i style="left:${(i * 53) % 100}%;animation-delay:-${(i * 1.7) % 9}s;animation-duration:${8 + (i % 5) * 2}s;font-size:${16 + (i % 4) * 8}px">${th.fx[i % th.fx.length]}</i>`).join('');
  const open = g && pk.isOpen(db, g, TZ);
  res.send(layout(req, b.name, `
    <section class="bowl-hero ${th.cls}"><div class="bowl-fx" aria-hidden="true">${fx}</div><div class="wrap">
      <div class="kicker">${icon('trophy')} MFL Postseason · ${esc(th.tag)}</div><h1>${esc(b.name)}</h1>
      ${A ? `<div class="bowl-match">${logo(A, 84)}<div class="bowl-mid">${g && isFinal(g) ? `<b>${esc(scoreOf(g, 'home'))}–${esc(scoreOf(g, 'away'))}</b><small>Final</small>` : '<b>VS</b>'}</div>${logo(B, 84)}</div>` : ''}
      <p>${icon('cal')} ${esc(longDate(g?.date || b.date))} &nbsp; ${icon('clock')} ${g?.date ? time12(g.time) : 'Time TBD'} &nbsp; ${icon('pin')} ${VENUE}</p>
      ${g ? countdown(g) : ''}
      ${open ? `<a class="btn bowl-cta" href="/pickem">${icon('coin')} Make picks for the ${esc(b.name)}</a>` : ''}
    </div></section>
    <div class="wrap">
      ${champ ? `<div class="champ" style="--a:${esc(champ.color)}">${logo(champ, 88)}<div><div class="kicker">${esc(b.name)} Champions</div><h2>${esc(teamFull(champ))}</h2></div></div>` : ''}
      ${g && isFinal(g) ? recapCard(db, g) : g && g.status !== 'postponed' ? bowlShow(db, b, g, req) : ''}
      <div class="bowl-grid">
        <div class="card"><div class="card-h"><h2>The Matchup</h2></div>${g ? gameCard(db, g) : ''}</div>
        <div class="card"><div class="card-h"><h2>All Bowls</h2></div><ol class="road">
        ${db.bowls.map((x) => { const gg = db.games.find((y) => y.bowl === x.slug); const wn = gg && winner(gg) ? db.teams[winner(gg)] : null;
          return `<li class="${gg && isFinal(gg) ? 'done' : ''} ${x.slug === b.slug ? 'cur' : ''}"><a href="/playoffs/${x.slug}"><span class="road-dot"></span><div><b>${(BOWL_THEMES[x.slug]?.fx[0] || '') + ' '}${esc(x.name)}</b><small>${esc(gg?.date ? shortDate(gg.date) : 'Date TBD')}${gg && isFinal(gg) ? ` · ${Math.max(gg.homeScore, gg.awayScore)}–${Math.min(gg.homeScore, gg.awayScore)}` : gg?.status === 'postponed' ? ' · Postponed' : ''}</small></div>${wn ? `<span class="road-w">${logo(wn, 22)} ${esc(wn.abbr)}</span>` : ''}</a></li>`; }).join('')}
        </ol></div>
      </div>
    </div>${countdownScript}`));
});

// Anyone can ask for a fresh team recap, at most once every 5 minutes per team.
app.post('/teams/:id/recap', async (req, res) => {
  const db = load();
  const tm = db.teams[req.params.id];
  if (!tm) return res.redirect('/');
  const back = (q) => res.redirect(`/teams/${tm.id}${q ? '?' + q : ''}#recap`);
  if (!ai.apiKey()) return back('ai=off');
  const last = Date.parse(db.teamRecaps?.[tm.id]?.at || 0);
  if (Date.now() - last < TEAM_COOLDOWN) return back('ai=wait');
  try { await genTeamRecap(tm.id); back(''); } catch (e) { console.error('Team recap:', e); back('ai=err'); }
});

// The captain's announcement and depth chart (set on the team panel, teampanel.js), shown on the team page.
function teamAnnouncement(tm) {
  const a = tm.announcement;
  if (!a || !a.text) return '';
  return `<div class="card team-ann" id="announcement"><div class="card-h"><h2>${icon('star')} Team announcement</h2><span class="muted sm">${a.at ? esc(shortDate(a.at.slice(0, 10))) : ''}</span></div><p>${esc(a.text)}</p></div>`;
}
function depthChart(tm) {
  const d = tm.depth;
  if (!d) return '';
  const rows = PREF_POS.map(([k, n]) => [n, (d[k] || []).map((pid) => tm.roster.find((p) => p.id === pid)).filter(Boolean)]).filter(([, ps]) => ps.length);
  if (!rows.length) return '';
  return `<div class="card team-depth"><div class="card-h"><h2>Depth chart</h2></div><div class="depth-grid">${rows.map(([n, ps]) => `<div class="depth-pos"><small>${esc(n)}</small><div class="depth-st">${playerLink(tm, ps[0].name, true)}</div>${ps.length > 1 ? `<div class="depth-bk"><span>Backups</span> ${ps.slice(1).map((p) => playerLink(tm, p.name)).join(', ')}</div>` : ''}</div>`).join('')}</div></div>`;
}
app.get('/teams/:id', (req, res) => {
  const db = load();
  const tm = db.teams[req.params.id];
  if (!tm) return res.status(404).send(layout(req, 'Not Found', pageHead('404', 'Team not found')));
  const s = teamStats(db, tm.id);
  const games = db.games.filter((g) => g.home === tm.id || g.away === tm.id);
  const done = games.filter(isFinal).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 4);
  const upcoming = games.filter((g) => g.date && g.date >= today() && g.status === 'scheduled').sort((a, b) => a.date.localeCompare(b.date)).slice(0, 4);
  const leaders = playerLeaders(db).filter((p) => p.team === tm.id);
  const lead = (k) => [...leaders].sort((x, y) => y[k] - x[k])[0];
  const TR = db.teamRecaps?.[tm.id];
  const wait = TR ? Math.max(0, TEAM_COOLDOWN - (Date.now() - Date.parse(TR.at))) : 0;
  const ago = TR ? Math.round((Date.now() - Date.parse(TR.at)) / 60000) : 0;
  const msg = { off: 'AI recaps are not set up yet.', wait: 'Hold on, this recap was just updated. Try again in a few minutes.', err: "Couldn't write a new recap right now. Try again soon." }[req.query.ai];
  const recapBox = TR || ai.apiKey() ? `<div class="card team-recap" id="recap"><div class="card-h"><h2>${icon('star')} Team Recap</h2>${TR ? `<span class="muted sm">AI · ${ago < 1 ? 'just now' : ago < 60 ? ago + ' min ago' : esc(shortDate(localDay(TR.at)))}</span>` : ''}</div>
    ${TR ? `<p>${esc(TR.text)}</p>` : '<p class="muted">No recap yet. Tap below to write one.</p>'}
    ${msg ? `<p class="muted sm">${msg}</p>` : ''}
    ${ai.apiKey() ? `<form method="post" action="/teams/${tm.id}/recap" class="recap-go"><button class="btn sm ghost" ${wait ? 'disabled' : ''} onclick="this.textContent='Writing…'">${icon('swap')} ${wait ? `Regenerate in ${Math.ceil(wait / 60000)} min` : 'Regenerate'}</button></form>` : ''}</div>` : '';
  res.send(layout(req, teamFull(tm), `${tm.archived ? `<div class="wrap"><p class="muted">${icon('clock')} <b>Archive.</b> This team played the first half of the season; its roster is shown as it was. <a href="/archive">Back to the Archive</a></p></div>` : ''}
    <section class="th-hero" style="--a:${esc(tm.color)};--b:${esc(tm.color2)}"><div class="wrap">${logo(tm, 132, 'big')}
      <div><div class="kicker">${esc(tm.city)}</div><h1>${esc(tm.name)}</h1>
      <div class="th-stats"><div><b>${record(s)}</b><small>Record</small></div><div><b>${s.pf}</b><small>Points</small></div><div><b>${s.td}</b><small>TDs</small></div><div><b>${s.int}</b><small>INTs</small></div><div><b>${s.streak || '–'}</b><small>Streak</small></div></div></div></div></section>
    <div class="wrap home-grid">
      <div class="col">
        ${teamAnnouncement(tm)}
        ${recapBox}
        <div class="card"><div class="card-h"><h2>Roster</h2><span class="muted sm">Captain: ${esc(tm.captain)}</span></div><div class="roster">
          ${tm.roster.map((p) => `<a class="pl" href="${playerUrl(tm, p)}">${avatar(tm, p, 46)}<div><b>${p.number ? `<span class="num">#${esc(p.number)}</span> ` : ''}${esc(p.name)}${irBadge(p)}</b><small>${esc([p.position, tagName(p.tag)].filter(Boolean).join(' · '))}</small></div></a>`).join('')}
        </div></div>
        ${depthChart(tm)}
        <div class="card"><div class="card-h"><h2>Recent Results</h2></div><div class="list">${done.map((g) => gameCard(db, g)).join('') || '<p class="muted">No games yet.</p>'}</div></div>
      </div>
      <div class="col">
        <div class="card"><div class="card-h"><h2>Team Leaders</h2></div>
          ${[['td', 'Touchdowns'], ['ptd', 'Passing TDs'], ['int', 'Interceptions']].map(([k, n]) => { const p = lead(k); return `<div class="leader"><span class="av" style="background:${esc(tm.color)};color:${readableOn(tm.color)}">${p && p[k] ? initials(p.name) : '–'}</span><div><small>${n}</small><b>${p && p[k] ? playerLink(tm, p.name) : 'No leader yet'}</b></div><span class="leader-n">${p && p[k] ? p[k] : ''}</span></div>`; }).join('')}</div>
        <div class="card"><div class="card-h"><h2>Upcoming</h2><a href="/schedule">Schedule ${icon('arrow')}</a></div><div class="list">${upcoming.map((g) => gameCard(db, g)).join('') || '<p class="muted">Nothing scheduled.</p>'}</div></div>
        ${(() => { const l = playsLeft(db, tm.id), gr = grantedPlays(tm); return (gr.first || gr.last) ? `<div class="card"><div class="card-h"><h2>First &amp; last plays</h2></div><p>This team has <b>${Math.max(0, l.first)}</b> first play${Math.max(0, l.first) === 1 ? '' : 's'} and <b>${Math.max(0, l.last)}</b> last play${Math.max(0, l.last) === 1 ? '' : 's'} left.</p></div>` : ''; })()}
        ${(db.transactions || []).some((t) => t.team === tm.id || t.team2 === tm.id) ? `<div class="card"><div class="card-h"><h2>Transactions</h2><a href="/transactions">All ${icon('arrow')}</a></div>${[...db.transactions].filter((t) => t.team === tm.id || t.team2 === tm.id).sort((x, y) => y.date.localeCompare(x.date)).slice(0, 5).map((t) => txLine(db, t)).join('')}</div>` : ''}
      </div>
    </div>`));
});

app.get('/stats/team', (req, res, next) => {
  const db = load();
  if (L.isFour(db)) return next(); // leaguepages.js: the four teams
  const [A, B] = Object.values(db.teams);
  const sA = teamStats(db, A.id), sB = teamStats(db, B.id);
  const per = (n, gp) => (gp ? +(n / gp).toFixed(1) : 0);
  const rows = [
    ['Wins', sA.w, sB.w], ['Points scored', sA.pf, sB.pf], ['Points / game', per(sA.pf, sA.gp), per(sB.pf, sB.gp)],
    ['Points allowed', sA.pa, sB.pa, true], ['Touchdowns', sA.td, sB.td], ['Interceptions', sA.int, sB.int],
    ['INTs thrown', sA.intThrown, sB.intThrown, true], ['Point differential', sA.diff, sB.diff], ['Bowl wins', sA.pw, sB.pw],
  ];
  const sgn = (label, v) => (v > 0 && label.includes('differential') ? '+' : '') + v;
  const bar = ([label, x, y, lowerBetter]) => {
    const tot = Math.abs(x) + Math.abs(y);
    const better = x === y ? 0 : (lowerBetter ? x < y : x > y) ? -1 : 1;
    const wa = tot ? (Math.abs(x) / tot) * 100 : 50;
    return `<div class="cmp"><b class="${better === -1 ? 'lead' : ''}">${sgn(label, x)}</b><div class="cmp-mid"><small>${label}</small><div class="cmp-bar"><div style="width:${wa}%;background:${esc(A.color)}"></div><div style="width:${100 - wa}%;background:${esc(B.color)}"></div></div></div><b class="${better === 1 ? 'lead' : ''}">${sgn(label, y)}</b></div>`;
  };
  res.send(layout(req, 'Team Stats', pageHead('2026–27 Season', 'Team Stats', 'Regular season + bowls. Exhibitions not counted.') + `<div class="wrap">
    <div class="card cmp-card">
      <div class="cmp-head"><a href="/teams/${A.id}">${logo(A, 56)}<b>${esc(A.name)}</b><small>${record(sA)}</small></a><span class="muted">Head to head</span><a href="/teams/${B.id}">${logo(B, 56)}<b>${esc(B.name)}</b><small>${record(sB)}</small></a></div>
      ${rows.map(bar).join('')}
    </div>
    <div class="card"><div class="card-h"><h2>Full Table</h2></div><div class="scroll"><table class="tbl"><thead><tr><th class="l">Team</th><th>GP</th><th>W</th><th>L</th><th>T</th><th>PCT</th><th>PF</th><th>PA</th><th>DIFF</th><th>TD</th><th>INT</th><th>Bowl</th><th>Exh</th><th>Strk</th></tr></thead><tbody>
    ${[[A, sA], [B, sB]].map(([tm, s]) => `<tr><td class="l"><a class="th" href="/teams/${tm.id}">${logo(tm, 24)} ${esc(tm.name)}</a></td><td>${s.gp}</td><td>${s.w}</td><td>${s.l}</td><td>${s.t}</td><td>${s.pct}</td><td>${s.pf}</td><td>${s.pa}</td><td>${s.diff > 0 ? '+' : ''}${s.diff}</td><td>${s.td}</td><td>${s.int}</td><td>${s.pw}-${s.pl}</td><td>${s.exW}-${s.exL}</td><td>${s.streak || '–'}</td></tr>`).join('')}
    </tbody></table></div></div>
  </div>`));
});

// ---------- players ----------
function playerStats(db, tm, p) {
  const extra = Object.values(STATS).map((st) => st.key);
  const s = { td: 0, ptd: 0, int: 0, picked: 0, two: 0, log: [], highlights: [] };
  for (const k of extra) s[k] = 0;
  const name = p.name.toLowerCase();
  const games = db.games.filter((g) => g.status === 'final').sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  for (const g of games) {
    const row = { g, td: 0, ptd: 0, int: 0, picked: 0, two: 0, team: null };
    for (const k of extra) row[k] = 0;
    for (const e of g.events || []) {
      // Threw an interception (the INT row's "thrown by" is on the other team).
      if (e.type === 'INT' && (e.passer || '').toLowerCase() === name) {
        const mine = e.team === g.home ? g.away : g.home;
        if (!row.team || row.team === mine) { row.team = mine; row.picked++; }
        continue;
      }
      if (twoGood(e) && (e.twoBy || '').toLowerCase() === name && (!row.team || row.team === e.team)) { row.team = e.team; row.two++; } // a 2-point conversion
      const hit = (e.player || '').toLowerCase() === name || (e.type === 'TD' && (e.passer || '').toLowerCase() === name);
      if (!hit || (row.team && row.team !== e.team)) continue;
      row.team = e.team;
      if ((e.player || '').toLowerCase() === name) {
        row[e.type === 'TD' ? 'td' : e.type === 'INT' ? 'int' : STATS[e.type].key]++;
        if (e.type === 'CATCH' || e.type === 'PLAY' || (e.note && e.type !== 'FLAG')) s.highlights.push({ g, e });
      }
      if (e.type === 'TD' && (e.passer || '').toLowerCase() === name) row.ptd++;
    }
    if (['td', 'ptd', 'int', 'picked', 'two', ...extra].some((k) => row[k])) {
      s.log.push(row);
      for (const k of ['td', 'ptd', 'int', 'picked', 'two', ...extra]) s[k] += row[k];
    }
  }
  return s;
}

// The player page's 3D avatar: what the engine needs to draw him (his uniform, look, size and move) and the page script.
// The light engine build is versioned by its content so a new build is fetched at once and otherwise stays cached.
const fileTag = (() => { const memo = {}; return (rel) => { if (!memo[rel]) { try { memo[rel] = crypto.createHash('md5').update(require('fs').readFileSync(path.join(__dirname, 'public', rel))).digest('hex').slice(0, 10); } catch { memo[rel] = 'x'; } } return memo[rel]; }; })();
let player3dJs = null;
function avatar3d(db, tm, p) {
  let a = {};
  try { a = require('./arcade').playerAttrs(db, tm, p) || {}; } catch { a = {}; }
  const emote = EMO.emoteFor(db, p);
  return { player: { id: p.id, name: p.name, num: p.number || '', pos: p.position || '', look: p.look || null, hgt: a.hgt || null, wgt: a.wgt || null },
    team: { name: tm.name, abbr: tm.abbr, color: tm.color, color2: tm.color2 }, emote, emoteName: EMO.EMOTES[emote] || '' };
}
const icon3d = '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M12 12l8-4.5M12 12v9M12 12L4 7.5"/></svg>';
app.get('/players/:team/:pid', (req, res) => {
  const db = load();
  const tm = db.teams[req.params.team];
  const p = tm?.roster.find((x) => x.id === req.params.pid);
  if (!p) {
    const moved = L.currentTeamOf(db, req.params.pid)?.t;
    if (moved) return res.redirect(`/players/${moved.id}/${req.params.pid}`);
    return res.status(404).send(layout(req, 'Not Found', pageHead('404', 'Player not found')));
  }
  const s = playerStats(db, tm, p);
  const rt = ratings(db).find((x) => x.t.id === tm.id && x.p.id === p.id);
  const opp = (g, t) => db.teams[g.home === t ? g.away : g.home];
  const mates = tm.roster.filter((x) => x.id !== p.id);
  const facts = [['Number', p.number && '#' + p.number], ['Position', p.position], ['Grade', p.grade], ['Status', tagName(p.tag)], ['Injury', irText(p)], ['Likes to play', prefList(p).join(' · ')]].filter(([, v]) => v);
  res.send(layout(req, p.name, `
    <section class="pp-hero" style="--a:${esc(tm.color)};--b:${esc(tm.color2)}"><div class="wrap">
      ${(() => { const av = avatar3d(db, tm, p); return `<div class="pp-stage" style="--a:${esc(tm.color)};--b:${esc(tm.color2)}" data-av="${esc(JSON.stringify(av))}" data-src="/static/arcade/blitz-avatar.js?v=${fileTag('arcade/blitz-avatar.js')}">
        <div class="pp-av" aria-hidden="true"></div>
        <div class="pp-photo">${avatar(tm, p, 220, 'xl')}${p.number ? `<span class="pp-num">${esc(p.number)}</span>` : ''}</div>
        <button class="pp-3d" type="button" aria-label="View ${esc(p.name)} in 3D">${icon3d}<span>View in 3D</span></button>
        ${av.emoteName ? `<span class="pp-move">${esc(av.emoteName)}</span>` : ''}
      </div>`; })()}
      <div class="pp-info">
        <a class="pp-team" href="/teams/${tm.id}">${logo(tm, 26)} ${esc(teamFull(tm))}</a>
        <h1>${esc(p.name)}</h1>
        <div class="pp-facts">${facts.map(([k, v]) => `<div><small>${k}</small><b>${esc(v)}</b></div>`).join('')}</div>
        <div class="th-stats">${rt ? `<a class="rt-big ${tier(rt.r)}" href="/players/${tm.id}/${p.id}/card" title="Power rating · see trading card"><b>${rt.r}</b><small>Rating</small></a>` : ''}<div><b>${s.td}</b><small>TDs</small></div><div><b>${s.ptd}</b><small>Pass TDs</small></div><div><b>${s.int}</b><small>INTs</small></div><div><b>${rt ? rt.mvp : 0}</b><small>MVPs</small></div>${s.two ? `<div><b>${s.two}</b><small>2-pt conv.</small></div>` : ''}${Object.values(STATS).filter((st) => s[st.key]).map((st) => `<div><b>${s[st.key]}</b><small>${st.short}</small></div>`).join('')}</div>${rt?.ai ? `<p class="ai-take">${icon('star')} ${esc(rt.ai)}</p>` : ''}
        <a class="card-link" href="/players/${tm.id}/${p.id}/card">${icon('star')} View trading card</a> <a class="card-link" href="/picks/${tm.id}/${p.id}">${icon('coin')} Picks for ${esc(p.name.split(' ')[0])}</a>
      </div>
    </div></section>
    <div class="wrap home-grid">
      <div class="col">
        <div class="card"><div class="card-h"><h2>Bio</h2></div>${p.bio ? `<div class="bio">${esc(p.bio).replace(/\n{2,}/g, '</p><p>').replace(/\n/g, '<br>').replace(/^/, '<p>')}</p></div>` : '<p class="muted">No bio yet.</p>'}</div>
        <div class="card"><div class="card-h"><h2>Game Log</h2></div>${s.log.length ? `<div class="scroll"><table class="tbl"><thead><tr><th class="l">Date</th><th class="l">Opponent</th><th>Result</th><th>TD</th><th>Pass TD</th><th>INT</th><th>Picked off</th><th class="l">Other</th></tr></thead><tbody>
          ${s.log.map(({ g, td, ptd, int, picked, team, ...row }) => { const other = [row.two ? `${row.two} 2-pt conv.` : '', ...Object.values(STATS).filter((st) => row[st.key]).map((st) => `${row[st.key]} ${st.short.toLowerCase()}`)].filter(Boolean).join(', '); const o = opp(g, team); const mine = g.home === team ? g.homeScore : g.awayScore; const theirs = g.home === team ? g.awayScore : g.homeScore; const r = mine > theirs ? 'W' : mine < theirs ? 'L' : 'T';
            return `<tr><td class="l"><a href="/games/${g.id}">${esc(shortDate(g.date))}</a>${gameLabel(db, g) ? ` <span class="tag ${g.type}">${esc(gameLabel(db, g))}</span>` : ''}</td><td class="l"><span class="th">${logo(o, 22)} ${esc(o.name)}</span></td><td><span class="res ${r}">${r}</span> ${mine}–${theirs}</td><td>${td || '–'}</td><td>${ptd || '–'}</td><td>${int || '–'}</td><td>${picked ? `<span class="down">${picked}</span>` : '–'}</td><td class="l">${esc(other) || '–'}</td></tr>`; }).join('')}
          </tbody></table></div><p class="muted sm">Totals include exhibition games.</p>` : '<p class="muted">No stats recorded yet.</p>'}</div>
        ${s.highlights.length ? `<div class="card"><div class="card-h"><h2>${icon('fire')} Highlights</h2></div><ol class="plays">${s.highlights.map(({ g, e }) => { const [cls, label] = playTag(e); return `<li style="--c:${esc(tm.color)}"><div><span class="tag ${cls}">${label}</span> <a class="muted sm" href="/games/${g.id}">${esc(shortDate(g.date))}</a><p>${playLine(db, g, e)}</p></div></li>`; }).join('')}</ol></div>` : ''}
      </div>
      <div class="col">
        ${p.aiScout ? `<div class="card scout"><div class="card-h"><h2>Scouting report</h2><span class="muted sm">AI</span></div><p>${esc(p.aiScout.report)}</p>
          <div class="scout-cols"><div><small>Strengths</small><ul>${p.aiScout.strengths.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>${p.aiScout.grow.length ? `<div><small>Areas to grow</small><ul>${p.aiScout.grow.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}</div>
          ${p.aiScout.comparison ? `<p class="scout-cmp">${icon('star')} ${esc(p.aiScout.comparison)}</p>` : ''}</div>` : ''}
        ${(() => { const bs = badges.playerBadges(db, tm, p, (g) => mvpKeyOf(db, g)); return `<div class="card"><div class="card-h"><h2>Achievements</h2><span class="muted sm">${bs.length} of ${badges.PLAYER_BADGES.length}</span></div>${bs.length ? `<div class="achv">${bs.map(([, e, n, d]) => `<div class="achv-b" title="${esc(d)}"><span>${e}</span><b>${esc(n)}</b><small>${esc(d)}</small></div>`).join('')}</div>` : '<p class="muted sm">No badges yet. Hat tricks, pick-sixes, MVPs and more unlock them.</p>'}</div>`; })()}
        <div class="card"><div class="card-h"><h2>Teammates</h2><a href="/teams/${tm.id}">Team ${icon('arrow')}</a></div><div class="mates">
          ${mates.map((m) => `<a class="mate" href="${playerUrl(tm, m)}">${avatar(tm, m, 36)}<div><b>${esc(m.name)}${irBadge(m)}</b><small>${esc([m.position, tagName(m.tag)].filter(Boolean).join(' · '))}</small></div></a>`).join('')}
        </div></div>
      </div>
    </div>
    <script>${player3dJs || (player3dJs = require('fs').readFileSync(path.join(__dirname, 'public', 'player3d.js'), 'utf8').replace(/<\/script/gi, '<\\/script'))}</script>`));
});

// ---------- pick'em ----------
const USER_COOKIE = 'mfl_user';
function readCookies(req) {
  return Object.fromEntries((req.headers.cookie || '').split(/;\s*/).filter(Boolean).map((x) => { const i = x.indexOf('='); return [x.slice(0, i), decodeURIComponent(x.slice(i + 1))]; }));
}
function currentUser(req) {
  const v = readCookies(req)[USER_COOKIE];
  if (!v) return null;
  const [name, exp, sig] = v.split('.');
  if (!name || !exp || !sig || Number(exp) < Date.now()) return null;
  const good = sign('u:' + name + ':' + exp);
  return sig.length === good.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(good)) ? name : null;
}
const DAY = 24 * 3600 * 1000;
const SESSION_DAYS = 365;
const secureFlag = (req) => (req.secure || req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '');
function setUserCookie(req, res, name) {
  const exp = String(Date.now() + SESSION_DAYS * DAY);
  res.append('Set-Cookie', `${USER_COOKIE}=${name}.${exp}.${sign('u:' + name + ':' + exp)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 24 * 3600}${secureFlag(req)}`);
}
function setAdminCookie(req, res) {
  const exp = String(Date.now() + SESSION_DAYS * DAY);
  res.append('Set-Cookie', `mfl_admin=${exp}.${sign(ADMIN_GEN + exp)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 24 * 3600}${secureFlag(req)}`);
}
const userKey = (name) => 'users/' + name;
const signed = (n) => `${n >= 0 ? '+' : ''}${n.toLocaleString('en-US')}`;
const coins = (n) => `<span class="coins${Number(n) < 0 ? ' debt' : ''}">${icon('coin')}${Number(n).toLocaleString('en-US')}</span>`;
const oddsTxt = (d) => pk.mult(d);
// Picks a "combo" button adds to the slip (the slip calls the reward multiplier m).
const legsAttr = (legs) => esc(JSON.stringify(legs.map((l) => ({ game: l.game, key: l.key, label: l.label, m: l.odds, match: l.match }))));
function matchName(db, g) { return `${db.teams[g.home].abbr} vs ${db.teams[g.away].abbr}`; }

function oddsBtn(db, g, m, cls = '') {
  return `<button type="button" class="ob ${cls}" data-game="${g.id}" data-key="${esc(m.key)}" data-label="${esc(m.label)}" data-m="${m.odds}" data-match="${esc(matchName(db, g))}"><span>${esc(m.label)}</span><b>${oddsTxt(m.odds)}</b></button>`;
}
function openGames(db) {
  return pk.openGames(db, TZ);
}
// Two games kick off together (4-team league): tabs to switch between their picks.
function slotTabs(db, open, cur) {
  if (open.length < 2) return '';
  return `<div class="seg">${open.map((x) => `<a class="${x.id === cur.id ? 'on' : ''}" href="/pickem?game=${esc(x.id)}">${esc(matchName(db, x))} · ${esc(L.fieldName(x))}</a>`).join('')}</div>`;
}

// Pick slip: lives in the browser until submitted; the server re-prices every pick.
function slip(user) {
  return `<div class="slip-bg" id="slipBg" onclick="mflSlip.fold(true)"></div>
  <aside class="slip min" id="slip" hidden>
    <button class="slip-head" type="button" onclick="mflSlip.fold()"><b>Pick slip</b><span id="slipCount">0</span><span id="slipKind" class="muted"></span><span class="slip-q" id="slipQuick"></span>${icon('chev')}</button>
    <div class="slip-body">
      <div id="slipLegs"></div>
      <label class="slip-amt">Coins<input type="number" id="slipAmt" min="${pk.MIN_STAKE}" step="10" value="50" inputmode="numeric"></label>
      <div class="slip-sum"><span>Reward <b id="slipMult">–</b></span><span>You'd get <b id="slipWin">–</b></span></div>
      ${user ? '<button class="btn slip-go" id="slipGo" type="button">Lock it in</button>' : '<a class="btn slip-go" href="/pickem/login?next=/pickem">Log in to play</a>'}
      <p class="slip-msg" id="slipMsg"></p>
      <button type="button" class="slip-clear" onclick="mflSlip.clear()">Clear slip</button>
    </div>
  </aside>
  <script>
  const mflSlip = (() => {
    const KEY = 'mfl_slip';
    let legs = []; try { legs = (JSON.parse(localStorage.getItem(KEY)) || []).map((l) => ({ ...l, m: l.m || l.odds })); } catch {}
    const el = (id) => document.getElementById(id);
    const mx = (d) => d >= 2 ? '+' + Math.round((d - 1) * 100) : '-' + Math.round(100 / (d - 1));
    const store = () => { try { localStorage.setItem(KEY, JSON.stringify(legs)); } catch {} };
    // Phones: the slip is a bar at the bottom that opens into a sheet. Desktop: a panel.
    const phone = () => matchMedia('(max-width: 760px)').matches;
    function fold(min = !el('slip').classList.contains('min')) {
      el('slip').classList.toggle('min', min);
      el('slipBg').classList.toggle('on', !min && phone() && legs.length > 0);
      document.body.classList.toggle('has-slip', legs.length > 0);
    }
    // Adding a pick: phones just bump the bar; desktop opens the panel.
    function opened() { if (phone()) { el('slip').classList.remove('bump'); void el('slip').offsetWidth; el('slip').classList.add('bump'); } else fold(false); }
    function render() {
      document.querySelectorAll('.ob').forEach((b) => b.classList.toggle('on', legs.some((l) => l.game === b.dataset.game && l.key === b.dataset.key)));
      document.querySelectorAll('.combo').forEach((c) => c.classList.toggle('on', JSON.parse(c.dataset.legs).every((x) => legs.some((l) => l.game === x.game && l.key === x.key))));
      el('slip').hidden = !legs.length;
      el('slipCount').textContent = legs.length;
      el('slipKind').textContent = legs.length > 1 ? legs.length + '-pick combo' : 'Single';
      el('slipLegs').innerHTML = legs.map((l, i) => '<div class="sl"><div><small>' + l.match + '</small><b>' + l.label + '</b></div><span>' + mx(l.m) + '</span><button type="button" onclick="mflSlip.remove(' + i + ')" aria-label="Remove">✕</button></div>').join('');
      const m = legs.reduce((x, l) => x * l.m, 1), amt = Math.floor(+el('slipAmt').value || 0);
      el('slipMult').textContent = legs.length ? mx(m) : '–';
      el('slipWin').textContent = legs.length && amt ? Math.floor(Math.min(amt * m, legs.length > 1 ? amt * ${pk.COMBO_MAX} : Infinity)).toLocaleString() : '–'; // (a combo pays at most ${pk.COMBO_MAX}x)
      el('slipQuick').textContent = legs.length ? mx(m) : '';
      fold(el('slip').classList.contains('min'));
    }
    document.addEventListener('click', (e) => {
      // Ready-made combos: add every pick (or take them all back out if already in the slip).
      const c = e.target.closest('.combo');
      if (c) {
        const cl = JSON.parse(c.dataset.legs);
        const has = (x) => legs.some((l) => l.game === x.game && l.key === x.key);
        if (cl.every(has)) legs = legs.filter((l) => !cl.some((x) => x.game === l.game && x.key === l.key));
        else if (legs.length + cl.filter((x) => !has(x)).length > ${pk.MAX_LEGS}) { el('slipMsg').textContent = 'That would go over ${pk.MAX_LEGS} picks.'; el('slip').hidden = false; return; }
        else cl.filter((x) => !has(x)).forEach((x) => legs.push(x));
        el('slipMsg').textContent = ''; opened(); store(); render();
        return;
      }
      const b = e.target.closest('.ob'); if (!b) return;
      const i = legs.findIndex((l) => l.game === b.dataset.game && l.key === b.dataset.key);
      if (i >= 0) legs.splice(i, 1);
      else if (legs.length >= ${pk.MAX_LEGS}) { el('slipMsg').textContent = 'Max ${pk.MAX_LEGS} picks per combo.'; }
      else legs.push({ game: b.dataset.game, key: b.dataset.key, label: b.dataset.label, m: +b.dataset.m, match: b.dataset.match });
      el('slipMsg').textContent = ''; opened(); store(); render();
    });
    el('slipAmt').addEventListener('input', render);
    const go = el('slipGo');
    if (go) go.addEventListener('click', async () => {
      go.disabled = true; el('slipMsg').textContent = 'Locking in…'; el('slipMsg').className = 'slip-msg';
      try {
        const r = await fetch('/pickem/play', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ picks: legs.map((l) => ({ game: l.game, key: l.key })), amount: +el('slipAmt').value }) });
        const d = await r.json();
        if (!d.ok) throw new Error(d.error);
        legs = []; store(); render();
        el('slip').hidden = false; el('slip').classList.remove('min'); el('slipMsg').className = 'slip-msg good';
        el('slipMsg').innerHTML = 'Locked in! You could get ' + d.toWin.toLocaleString() + ' coins. <a href="/pickem/me">My picks →</a><br><small>Changed your mind? Cash it out on My picks until picks lock: ${Math.round(pk.CASHOUT_MAX * 100)}% back ${pk.CASHOUT_HOURS}+ hours before, sliding to ${Math.round(pk.CASHOUT_MIN * 100)}% right before.</small>';
        document.querySelectorAll('[data-balance]').forEach((n) => n.textContent = window.mflBal ? mflBal(d.balance, n) : d.balance.toLocaleString());
      } catch (err) { el('slipMsg').className = 'slip-msg bad'; el('slipMsg').textContent = err.message || 'Something went wrong.'; }
      go.disabled = false;
    });
    render();
    return { remove(i) { legs.splice(i, 1); store(); render(); }, clear() { legs = []; store(); render(); }, fold };
  })();
  </script>`;
}

// The game MVP as "team|playerId" (for card scoring and badges).
// Cached for a few seconds: points for every user look up every game's MVP.
let mvpMemo = { at: 0, map: new Map() };
function mvpKeyOf(db, g) {
  if (Date.now() - mvpMemo.at > 3000) mvpMemo = { at: Date.now(), map: new Map() };
  const sig = g.id + '|' + g.homeScore + '-' + g.awayScore + '|' + (g.events || []).length + '|' + (g.aiRecap?.at || '');
  if (!mvpMemo.map.has(sig)) { const m = gameMvp(db, g); mvpMemo.map.set(sig, m?.player ? `${m.team}|${m.player.id}` : null); }
  return mvpMemo.map.get(sig);
}
async function survivorNow(db) {
  return sv.survivorState(db, await listDocs('users/'), TZ);
}
// Coins are the one currency. Besides picks, they come from the Lineup card
// game, Survivor wins and selling cards, and they buy packs. All worked out live.
// Packs bought before coins paid for them (the old Points) aren't charged.
const ACHIEVEMENT_COINS = 150;
// Paid packs on the shop today: how many, cheapest and dearest list price (Flash Sale excluded).
function packPrices() {
  const db = load(), paid = cards.packTypes(db).map((t) => cards.packInfo(db, t)).filter((P) => P && !P.free);
  const costs = paid.filter((P) => !P.flash).map((P) => P.cost);
  return { n: paid.length, lo: Math.min(...costs), hi: Math.max(...costs) };
}
function coinExtras(db, user, svState) {
  const fan = cards.fantasy(db, user, (g) => mvpKeyOf(db, g));
  // Lineup coins: every fantasy point pays cards.COINS_PER_POINT. `fan` keeps the points.
  const lineup = fan.total * cards.COINS_PER_POINT;
  const survivor = svState ? sv.survivorPoints(svState, user.name) : 0;
  const bonus = (user.pointBonuses || []).reduce((s, b) => s + b.amount, 0);
  const spent = (user.packs || []).filter((p) => p.currency === 'coins').reduce((s, p) => s + (p.cost || 0), 0);
  // Arcade games, daily challenges, game-day check-ins and achievements (arcade.js).
  const ar = arcadeApi ? arcadeApi.arcadeCoins(user) : { arcade: 0, challenges: 0, checkins: 0 };
  const badgesWon = badges.userBadges({ db, acct: pk.account(db, user), user, weeklyWins: 0, survivorWins: survivor / sv.PRIZE, fantasy: fan }).length;
  const achieve = badgesWon * ACHIEVEMENT_COINS;
  const extra = ar.arcade + ar.challenges + ar.checkins + achieve;
  // "Your player": coins from the real games of the player linked to this account (playerpay.js).
  const playerLink = user.player ? PP.findPlayer(db, user.player) : null;
  const playerGames = playerLink ? PP.playerGames(db, user.player) : [];
  const player = playerGames.reduce((s, x) => s + x.total, 0);
  return { fantasy: lineup, fan, survivor, bonus, spent, arcade: ar.arcade, arcadeWon: ar.arcadeWon || Math.max(0, ar.arcade), arcadeLost: ar.arcadeLost || Math.max(0, -ar.arcade), arcadePlayed: ar.arcadePlayed || 0, challenges: ar.challenges, checkins: ar.checkins, achieve, player, playerLink, playerGames, net: lineup + survivor + bonus - spent + extra + player };
}
let arcadeApi = null;
function accountOf(db, user, svState) {
  const x = coinExtras(db, user, svState);
  const acct = pk.account(db, user, x.net);
  acct.points = { ...x, picks: acct.profit, balance: acct.balance };
  return acct;
}
async function loadAccount(db, name) {
  const user = name ? await getDoc(userKey(name)) : null;
  if (!user) return { user: null, acct: null };
  return { user, acct: accountOf(db, user, await survivorNow(db)) };
}
// "Your player" card: the linked player's games (newest first), what each one paid, and the season total.
function playerCard(db, acct) {
  const P = acct && acct.points;
  if (!P || !P.playerLink) return '';
  const { team, p } = P.playerLink, games = [...(P.playerGames || [])].reverse(), pay = PP.payTable(db);
  const sg = (n) => (n > 0 ? '+' : n < 0 ? '−' : '') + Math.abs(n).toLocaleString('en-US');
  const one = (gp) => `<div class="pp-g${gp.voided ? ' void' : ''}"><div class="pp-gh"><span class="pp-res ${gp.result}">${gp.result}</span><a href="/games/${esc(gp.game.id)}">${gp.score} vs ${esc(db.teams[gp.opp]?.name || '')}</a><small>${esc(shortDate(gp.game.date))}</small><b class="${gp.total > 0 ? 'up' : 'zero'}">${sg(gp.total)}</b></div>${PP.linesHtml(gp)}</div>`;
  return `<div class="card pp-card" id="your-player"><div class="card-h"><h2>${icon('star')} Your player</h2><b class="big">${coins(P.player)}</b></div>
    ${team ? `<a class="pp-who" href="${playerUrl(team, p)}">${avatar(team, p, 48)}<div><b>${esc(p.name)}</b><small>${logo(team, 16)} ${esc(team.name)} · ${games.length} game${games.length === 1 ? '' : 's'}</small></div></a>` : `<div class="pp-who"><div><b>${esc(p.name)}</b><small>${games.length} game${games.length === 1 ? '' : 's'}</small></div></div>`}
    ${games.slice(0, 5).map(one).join('') || '<p class="muted sm">No final games yet. Your first game pays as soon as it is final.</p>'}
    ${games.length > 5 ? `<details class="pp-more"><summary>All ${games.length} games</summary>${games.slice(5).map(one).join('')}</details>` : ''}
    <div class="pb-rows"><div class="tot"><span>Season total</span><b>${P.player.toLocaleString('en-US')}</b></div></div>
    <p class="muted sm">Each game pays: ${PP.ORDER.filter((k) => pay[k]).map((k) => `${esc(PP.LABELS[k])} ${sg(pay[k])}`).join(' · ')}. A game never pays below 0, and voided games pay nothing.</p>
  </div>`;
}
// Pick'em and MFL Cards are separate sections, each with its own tab bar.
const CARD_PAGES = /^\/pickem\/(cards|packs|trades?|collectors|collection)(\/|$)/;
function pickNav(cur, name) {
  const items = CARD_PAGES.test(cur)
    ? [['/pickem/cards', 'My cards'], ['/pickem/cards/book', 'Card Book'], ['/pickem/packs', 'Packs'], ['/pickem/trades', 'Trades'], ['/pickem/collectors', 'Collectors']]
    : [['/pickem', 'Games'], ['/pickem/me', 'My picks'], ['/pickem/survivor', 'Survivor'], ['/pickem/leaderboard', 'Leaderboard'], ['/pickem/rules', 'How it works']];
  return `<div class="seg sec-nav">${items.map(([h, n]) => `<a class="${cur === h ? 'on' : ''}" href="${h}">${n}</a>`).join('')}</div>`;
}
const pts = (n) => `<span class="bpts">${icon('star')}${Number(n).toLocaleString('en-US')}</span>`;
function pickHead(user, acct, mode) {
  const cardsMode = mode === 'cards';
  return `<section class="ph pick-ph ${cardsMode ? 'cards-ph' : ''}"><div class="wrap pick-top">
    ${cardsMode ? `<div><div class="kicker">${icon('star')} Collect · trade · play</div><h1>MFL Cards</h1><p>Open packs, set your Lineup and trade cards with other collectors.</p></div>`
      : `<div><div class="kicker">${icon('coin')} Prediction game · MFL coins</div><h1>Pick'em</h1><p>Predict what happens in every MFL game with MFL coins: winners, player picks and combos.</p></div>`}
    ${user ? `<div class="wallet"><small>@${esc(user.name)}</small><b>${icon('coin')}<span data-balance>${acct.balance.toLocaleString('en-US')}</span></b><span>${cardsMode ? `${Object.keys(cards.collection(user)).length} different cards` : `${acct.won}W · ${acct.lost}L · ${acct.pending} open `}</span><span><a href="/coins">Ways to earn ${icon('arrow')}</a></span></div>`
      : `<div class="wallet cta"><b>Start with ${pk.START_COINS.toLocaleString()} coins</b><div><a class="btn" href="/pickem/signup">Sign up</a> <a class="btn ghost" href="/pickem/login">Log in</a></div><span><a href="/coins">Ways to earn ${icon('arrow')}</a></span></div>`}
  </div></section>`;
}
function betCard(db, b, opts = {}) {
  const st = { won: 'Won', lost: 'Lost', void: 'Refunded', pending: 'Open', cashed: 'Cashed out' }[b.status];
  // opts.cashout: the owner looking at their own ticket on My picks, so an open one shows what it gives back right now
  const q = opts.cashout && b.status === 'pending' && b.id ? pk.cashoutQuote(db, b, Date.now(), TZ) : null;
  return `<div class="tkt ${b.status}">
    <div class="tkt-h">${opts.who ? `<a href="/pickem/u/${esc(opts.who)}"><b>@${esc(opts.who)}</b></a>` : `<b>${b.legs.length > 1 ? b.legs.length + '-pick combo' : 'Single'}</b>`}<span class="tkt-st">${st}</span></div>
    ${b.legs.map((l, i) => { const g = db.games.find((x) => x.id === l.game); const r = b.res[i];
      const label = l.key.startsWith('spr:') ? pk.marginLabel(db.teams[l.key.split(':')[1]]?.name || '', Math.sign(Number(l.key.split(':')[2])) * pk.SPREAD) : l.label;
      const [lt, la, lb] = l.key.split(':'), out = lt.startsWith('p') && pk.isOut(g, la, lb);
      return `<div class="tkt-leg ${r}"><i></i><div><b>${esc(label)}</b><small>${g ? `${esc(matchName(db, g))} · ${esc(shortDate(g.date))}` : 'Game removed'}${out ? ' · <span class="out-note">Player out, pick removed</span>' : ''}${pk.isEarly(g) ? ' · <span class="out-note">Early dismissal: pays a third of the winnings</span>' : ''}${g && g.betsVoid ? ` · <span class="out-note">Game voided by the commissioner${g.voidReason ? ': ' + esc(g.voidReason) : ''}. Stake refunded</span>` : ''}</small></div><span>${oddsTxt(l.odds)}</span></div>`; }).join('')}
    <div class="tkt-f"><span>Played ${coins(b.stake)} at ${oddsTxt(b.odds)}</span><span>${b.status === 'won' ? `Won ${coins(b.payout)}` : b.status === 'cashed' ? `Cashed out ${coins(b.payout)} (${b.cashout.pct}%)` : b.status === 'void' ? `Refunded ${coins(b.payout)}` : b.status === 'lost' ? 'Lost' : `Could get ${coins(pk.potential(db, b))}`}</span></div>
    ${q ? cashoutForm(b, q) : ''}
    ${opts.owner && b.id ? `<div class="tkt-x"><a href="${betLink(opts.owner, b)}">View</a>${shareBtn(opts.owner, b)}</div>` : ''}
  </div>`;
}
// Cash-out on the owner's open ticket (pk.cashoutQuote). The page shows today's value and keeps it ticking down (cashScript);
// the server works the amount out again when it's pressed, so the page's number is only a preview.
const cashTime = (ms) => new Date(ms).toLocaleString('en-US', { timeZone: TZ, weekday: 'short', hour: 'numeric', minute: '2-digit' });
const cashoutForm = (b, q) => `<form method="post" action="/pickem/picks/${esc(b.id)}/cashout" class="tkt-co" data-played="${b.stake}" data-close="${q.closesAt}" onsubmit="return confirm('Cash out this pick for about ' + this.querySelector('b').textContent + ' coins now? It is then settled for good and can no longer win.')">
    <button class="btn sm">Cash out ${icon('coin')}<b>${q.amount.toLocaleString('en-US')}</b></button>
    <small><span>${q.pct}</span>% of your ${b.stake.toLocaleString('en-US')} back · drops to ${Math.round(pk.CASHOUT_MIN * 100)}% as the game gets closer · closes ${esc(cashTime(q.closesAt))}</small></form>`;
const cashScript = `<script>(()=>{const fs=[...document.querySelectorAll('.tkt-co[data-close]')];if(!fs.length)return;const tick=()=>fs.forEach(f=>{if(!f.isConnected)return;const left=+f.dataset.close-Date.now(),p=+f.dataset.played;if(left<=0){f.outerHTML='<p class="tkt-co muted sm">Cash-out closed: picks on this game are locked.</p>';return}const k=${pk.CASHOUT_MIN}+${pk.CASHOUT_MAX - pk.CASHOUT_MIN}*Math.min(1,left/36e5/${pk.CASHOUT_HOURS});f.querySelector('b').textContent=Math.min(p,Math.floor(p*k)).toLocaleString('en-US');f.querySelector('small span').textContent=Math.floor(k*100)});tick();setInterval(tick,15000)})()</script>`;
const CASH_MSG = { suspended: "Your Pick'em account is suspended by the commissioner.", gone: "That pick wasn't found.", done: 'That pick was already cashed out.', closed: "That pick can't be cashed out: picks on its game are locked, or it's already settled.", error: 'Could not cash out that pick. Try again.' };
const cashedMsg = (b) => `Cashed out: ${b.cashout.amount.toLocaleString('en-US')} coins back (${b.cashout.pct}%)`;
// the message after a cash-out on My picks: built from the ticket itself, never from text in the link
function cashToast(req, acct) {
  const b = req.query.cashed && acct.bets.find((x) => x.id === String(req.query.cashed) && x.status === 'cashed');
  if (b) return `<p class="toast">${esc(cashedMsg(b))} ✓</p>`;
  const why = String(req.query.cashout || '');
  return Object.hasOwn(CASH_MSG, why) ? `<p class="toast bad">${esc(CASH_MSG[why])}</p>` : '';
}
async function leaderboard(db) {
  const users = await listDocs('users/');
  const st = sv.survivorState(db, users, TZ);
  return users.map((u) => { const a = accountOf(db, u, st); return { name: u.name, ...a }; }).sort((a, b) => b.balance - a.balance || b.won - a.won);
}

// Compact odds button for player cards: short text on the button, full label in the slip.
function propBtn(db, g, m, short) {
  if (!m) return `<span class="pb off"><span>${short}</span><b>–</b></span>`;
  return `<button type="button" class="ob pb" data-game="${g.id}" data-key="${esc(m.key)}" data-label="${esc(m.label)}" data-m="${m.odds}" data-match="${esc(matchName(db, g))}"><span>${short}</span><b>${oddsTxt(m.odds)}</b></button>`;
}
const lockTs = (g) => pk.lockAt(g, TZ); // the same moment cash-outs close (pk.cashoutQuote)

// ---------- pick'em: featured star bets ----------
// Stars = captains, team reps and the 2 hottest other players per team (by tendency).
// Which bets and parlays get featured is reshuffled for every game.
const STAR_SHORT = { ptd: 'Scores a TD', p2td: '2+ TDs', p3td: 'Hat trick', pfirst: 'First TD', ppass: 'Throws a TD', p2pass: '2+ TD passes', pdual: 'Score + throw', pint: 'Gets an INT', pint_td: 'INT + TD' };
function seeded(seed) {
  let a = [...String(seed)].reduce((x, c) => (x * 31 + c.charCodeAt(0)) | 0, 9);
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), a | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const shuffle = (arr, r) => { const a = [...arr]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
// QB / defense / playmaker: the saved position wins; otherwise go by which of
// throwing, picks or scoring the player does most (stats + effective tendencies).
function playerRole(db, t, p, et = pk.effTend(db)) {
  const pos = String(p.position || '').toUpperCase();
  if (/\bQB\b|QUARTERBACK|PASSER/.test(pos)) return 'qb';
  if (/\b(DB|CB|S|LB|DL|DE)\b|SAFETY|CORNER|LINEBACK|DEF|RUSH/.test(pos)) return 'def';
  if (pos) return 'skill';
  const s = playerStats(db, t, p);
  const score = { qb: et.player(t, p, 'pass') + 8 * s.ptd, def: et.player(t, p, 'int') + 8 * s.int, skill: et.player(t, p, 'td') + 8 * s.td };
  const best = Object.entries(score).sort((a, b) => b[1] - a[1])[0];
  return best[1] > score.skill + 2 ? best[0] : 'skill';
}
function featured(db, g, m) {
  const k = m.byKey, et = pk.effTend(db), r = seeded('feat:' + g.id + ':' + g.date);
  const stars = [];
  for (const t of [db.teams[g.home], db.teams[g.away]]) {
    const named = t.roster.filter((p) => p.tag === 'C' || p.tag === 'TR');
    const heat = (p) => Math.max(et.player(t, p, 'td'), et.player(t, p, 'pass'), et.player(t, p, 'int'));
    const hot = t.roster.filter((p) => !named.includes(p)).sort((a, b) => heat(b) - heat(a)).slice(0, 2);
    for (const p of named) stars.push({ t, p, role: p.tag === 'C' ? 'Captain' : 'Team Rep' });
    for (const p of hot) stars.push({ t, p, role: 'Hot' });
  }
  const leg = (key) => (k[key] ? { game: g.id, key, label: k[key].label, odds: k[key].odds, match: matchName(db, g) } : null);
  const opp = (t) => db.teams[t.id === g.home ? g.away : g.home];
  const spr = (t) => m.list.find((x) => x.group === 'Margin' && x.team === t.id);

  // Star cards show bets that fit the player's role: QBs get throwing bets, defenders
  // get INT bets, everyone else gets scoring bets. Each role has a fixed headline bet
  // plus rotating picks from its pool, and a "<headline> + team wins" combo.
  for (const s of stars) s.role2 = playerRole(db, s.t, s.p, et);
  const ROLE_BETS = {
    qb: { main: 'ppass', pool: ['p2pass', 'pdual', 'ptd', 'pint'], combo: 'Throws a TD' },
    def: { main: 'pint', pool: ['pint_td', 'ptd', 'p2td'], combo: 'Gets an INT' },
    skill: { main: 'ptd', pool: ['p2td', 'p3td', 'pdual', 'pint_td'], combo: 'TD' },
  };
  const cards = stars.map((s) => {
    const pre = (mk) => `${mk}:${s.t.id}:${s.p.id}`;
    const rb = ROLE_BETS[s.role2];
    const rest = shuffle(rb.pool.filter((mk) => k[pre(mk)]), r).slice(0, 5);
    return { ...s, bets: [rb.main, ...rest].map((mk) => ({ m: k[pre(mk)], short: STAR_SHORT[mk] })), comboName: rb.combo, combo: [leg(pre(rb.main)), leg(`ml:${s.t.id}`)].filter(Boolean) };
  });

  // Ready-made star parlays. Rules that keep them good:
  //  - every player pick fits the player's role (QBs throw, defenders pick, playmakers score)
  //  - no near-locks or near-impossible player picks, and the whole ticket pays +200 to +4000
  //  - at most one "who wins" pick per ticket, and no player on more than 3 tickets
  const C = [];
  const add = (title, tag, keys) => {
    const legs = keys.map(leg);
    if (!legs.every(Boolean)) return;
    const playerOk = keys.every((key) => !/^p/.test(key) || (k[key].p >= 0.1 && k[key].p <= 0.75));
    const odds = legs.reduce((x, l) => x * l.odds, 1);
    const players = keys.filter((key) => /^p/.test(key)).map((key) => key.split(':').slice(1).join(':'));
    if (playerOk && odds >= 2.5 && odds <= 61) C.push({ title, tag, legs, players });
  };
  // First names on tickets, unless two stars share one (e.g. two Maddoxes).
  const firsts = stars.map((x) => x.p.name.split(' ')[0].toLowerCase());
  const first = (n) => (firsts.filter((f) => f === n.split(' ')[0].toLowerCase()).length > 1 ? n : n.split(' ')[0]);
  const byTeam = (t) => stars.filter((s) => s.t.id === t.id);
  const R = {
    qb: { main: 'ppass', big: 'p2pass', verb: 'throws a TD', both: 'both throw a TD', bigVerb: 'throws 2+ TDs' },
    def: { main: 'pint', big: 'pint_td', verb: 'gets a pick', both: 'both get a pick', bigVerb: 'gets a pick-six (INT + TD)' },
    skill: { main: 'ptd', big: 'p2td', verb: 'scores', both: 'both score', bigVerb: 'scores 2+ TDs' },
  };
  const key = (s, which = 'main') => `${R[s.role2][which]}:${s.t.id}:${s.p.id}`;
  const verb = (s) => R[s.role2].verb;
  for (const t of [db.teams[g.home], db.teams[g.away]]) {
    const ss = byTeam(t), o = opp(t);
    for (let i = 0; i < ss.length; i++) for (let j = i + 1; j < ss.length; j++) {
      const [a, b] = [ss[i], ss[j]];
      const qb = [a, b].find((x) => x.role2 === 'qb'), other = qb === a ? b : a;
      if (a.role2 === b.role2) add(`${first(a.p.name)} & ${first(b.p.name)} ${R[a.role2].both}`, { qb: 'Air raid', def: 'Lockdown', skill: 'Duo' }[a.role2], [key(a), key(b)]);
      else if (qb && other.role2 === 'skill') {
        add(`${first(qb.p.name)} throws, ${first(other.p.name)} scores`, 'Connection', [key(qb), key(other)]);
        add(`${first(qb.p.name)} to ${first(other.p.name)} & ${t.name} win`, 'Stack', [key(qb), key(other), `ml:${t.id}`]);
      }
      else add(`${first(a.p.name)} ${verb(a)} & ${first(b.p.name)} ${verb(b)}`, 'Two-way', [key(a), key(b)]);
    }
    // Three-pick team stacks: one per role where possible (QB throws, playmaker scores, defender picks).
    const pickRole = (role, skip = []) => ss.find((s) => s.role2 === role && !skip.includes(s));
    const q = pickRole('qb'), sk = pickRole('skill'), sk2 = pickRole('skill', [sk]), d = pickRole('def');
    if (q && sk && d) add(`${t.name} full team effort`, 'Trio', [key(q), key(sk), key(d)]);
    if (sk && sk2) add(`${first(sk.p.name)} & ${first(sk2.p.name)} both score, ${t.name} win`, 'Trio', [key(sk), key(sk2), `ml:${t.id}`]);
    if (sk && sk2 && q) add(`${first(q.p.name)} spreads it around to ${first(sk.p.name)} & ${first(sk2.p.name)}`, 'Trio', [key(q), key(sk), key(sk2)]);
    for (const s of ss) {
      const n = first(s.p.name);
      add(`${n} ${verb(s)}, ${t.name} win`, 'Statement', [key(s), `ml:${t.id}`]);
      add(`${n} ${R[s.role2].bigVerb}${s.role2 === 'def' ? `, ${t.name} win` : ` & ${t.name} 21+`}`, 'Big game', [key(s, 'big'), s.role2 === 'def' ? `ml:${t.id}` : `tt:${t.id}:21`]);
      if (spr(t)) add(`${n} ${verb(s)} & ${pk.marginLabel(t.name, spr(t).line)}`, 'Margin', [key(s), spr(t).key]);
      for (const x of byTeam(o)) add(`${n} ${verb(s)}, ${first(x.p.name)} answers back`, 'Rivalry', [key(s), key(x)]);
    }
  }
  const caps = stars.filter((s) => s.role === 'Captain');
  if (caps.length === 2) add(`Captain clash: ${first(caps[0].p.name)} ${verb(caps[0])}, ${first(caps[1].p.name)} ${verb(caps[1])}`, 'Captains', caps.map((s) => key(s)));
  // Pick 16 with variety: no player on more than 3 tickets, no type more than 4 times.
  const usedP = {}, usedT = {}, picked = [];
  for (const c of shuffle(C, r)) {
    if (picked.length >= 16) break;
    if (c.players.some((p) => (usedP[p] || 0) >= 3) || (usedT[c.tag] || 0) >= 4) continue;
    c.players.forEach((p) => (usedP[p] = (usedP[p] || 0) + 1));
    usedT[c.tag] = (usedT[c.tag] || 0) + 1;
    picked.push(c);
  }
  const combos = picked.map((c) => ({ ...c, odds: c.legs.reduce((x, l) => x * l.odds, 1) }));
  return { cards: shuffle(cards, r), combos };
}
function featuredHtml(db, g, m) {
  const { cards, combos } = featured(db, g, m);
  if (!cards.length) return '';
  const roleIcon = { Captain: 'C', 'Team Rep': 'TR', Hot: '🔥' };
  const comboBtn = (legs, inner, cls) => `<button type="button" class="combo ${cls}" data-legs="${legsAttr(legs)}">${inner}</button>`;
  return `<section class="feat">
    <div class="feat-h"><div><span class="kicker">${icon('star')} Featured</span><h2>Star Spotlight</h2></div><small>Captains, team reps and the hottest players. Featured picks change every game.</small></div>
    <div class="spot">${cards.map((c) => `<article class="star" style="--c:${esc(c.t.color)}">
      <div class="star-top"><span class="role r-${c.role === 'Hot' ? 'hot' : 'tag'}">${roleIcon[c.role]} ${c.role === 'Hot' ? 'On fire' : c.role}</span>${c.p.number ? `<span class="star-num">${esc(c.p.number)}</span>` : ''}
        <a href="${playerUrl(c.t, c.p)}" target="_blank" rel="noopener" class="star-photo">${avatar(c.t, c.p, 112, 'xl')}</a></div>
      <div class="star-name"><b>${esc(c.p.name)}</b><small>${logo(c.t, 16)} ${esc(c.t.name)} · ${esc(c.p.position || { qb: 'QB', def: 'Defense', skill: 'Playmaker' }[c.role2])}</small></div>
      <div class="star-picks">${c.bets.map((b) => propBtn(db, g, b.m, b.short)).join('')}</div>
      ${c.combo.length === 2 ? comboBtn(c.combo, `<span>${c.comboName} + ${esc(c.t.name)} win</span><b>${oddsTxt(c.combo[0].odds * c.combo[1].odds)}</b>`, 'star-combo') : ''}
    </article>`).join('')}</div>
    <div class="feat-h sub"><div><span class="kicker">${icon('coin')} One tap</span><h2>Star Combos</h2></div><small>Tap a ticket to drop every pick in your slip.</small></div>
    <div class="tickets">${combos.map((c) => comboBtn(c.legs, `<div class="tk-head"><span class="tk-tag">${esc(c.tag)}</span><span class="tk-n">${c.legs.length} picks</span></div>
      <b class="tk-title">${esc(c.title)}</b>
      <ul>${c.legs.map((l) => `<li>${esc(l.label)}<span>${oddsTxt(l.odds)}</span></li>`).join('')}</ul>
      <div class="tk-foot"><span class="tk-mult">${oddsTxt(c.odds)}</span><span class="tk-add">Add combo</span></div>`, 'ticket')).join('')}</div>
  </section>`;
}

// ---------- pick'em: one betting page per player (shareable links) ----------
const ROLE_KEYS = {
  qb: { main: 'ppass', big: 'p2pass', verb: 'throws a TD', bigVerb: 'throws 2+ TDs' },
  def: { main: 'pint', big: 'pint_td', verb: 'gets a pick', bigVerb: 'gets a pick-six (INT + TD)' },
  skill: { main: 'ptd', big: 'p2td', verb: 'scores', bigVerb: 'scores 2+ TDs' },
};
const PROP_ORDER = ['ptd', 'p2td', 'p3td', 'pfirst', 'ppass', 'p2pass', 'pdual', 'pint', 'pint_td'];
const betForUrl = (t, p) => `/picks/${t.id}/${p.id}`;

// Parlays built around one player: every pick fits each player's role.
function playerParlays(db, g, m, t, p) {
  const k = m.byKey, et = pk.effTend(db);
  const leg = (key) => (k[key] ? { game: g.id, key, label: k[key].label, odds: k[key].odds, match: matchName(db, g) } : null);
  const role = (tm, pl) => playerRole(db, tm, pl, et);
  const key = (tm, pl, which = 'main') => `${ROLE_KEYS[role(tm, pl)][which]}:${tm.id}:${pl.id}`;
  const verb = (tm, pl) => ROLE_KEYS[role(tm, pl)].verb;
  const first = (n) => n.split(' ')[0];
  const opp = db.teams[t.id === g.home ? g.away : g.home];
  const me = role(t, p), n = first(p.name);
  // Teammates/opponents most likely to come through at their own role's bet.
  const best = (tm, skip = []) => tm.roster.filter((x) => !skip.includes(x.id) && x.id !== p.id).map((x) => ({ x, pr: k[key(tm, x)]?.p || 0 })).sort((a, b) => b.pr - a.pr).slice(0, 3).map((o) => o.x);
  const mates = best(t), rivals = best(opp);
  const spr = m.list.find((x) => x.group === 'Margin' && x.team === t.id);
  const out = [];
  const add = (title, tag, keys) => {
    const legs = keys.map(leg);
    if (!legs.every(Boolean)) return;
    const odds = legs.reduce((x, l) => x * l.odds, 1);
    if (odds >= 2 && odds <= 120) out.push({ title, tag, legs, odds });
  };
  add(`${n} ${verb(t, p)}, ${t.name} win`, 'Statement', [key(t, p), `ml:${t.id}`]);
  if (spr) add(`${n} ${verb(t, p)} & ${pk.marginLabel(t.name, spr.line)}`, 'Margin', [key(t, p), spr.key]);
  add(`${n} ${ROLE_KEYS[me].bigVerb}${me === 'def' ? `, ${t.name} win` : ` & ${t.name} 21+`}`, 'Big game', [key(t, p, 'big'), me === 'def' ? `ml:${t.id}` : `tt:${t.id}:21`]);
  if (me === 'qb') add(`${n} does it all: throws & runs one in, ${t.name} win`, 'MVP', [`pdual:${t.id}:${p.id}`, `ml:${t.id}`]);
  for (const x of mates) {
    const rx = role(t, x);
    if (me === 'qb' && rx === 'skill') {
      add(`${n} throws, ${first(x.name)} scores`, 'Connection', [key(t, p), key(t, x)]);
      add(`${n} to ${first(x.name)} & ${t.name} win`, 'Stack', [key(t, p), key(t, x), `ml:${t.id}`]);
    } else if (rx === 'qb' && me === 'skill') {
      add(`${first(x.name)} throws, ${n} scores`, 'Connection', [key(t, x), key(t, p)]);
      add(`${first(x.name)} to ${n} & ${t.name} win`, 'Stack', [key(t, x), key(t, p), `ml:${t.id}`]);
    } else add(`${n} ${verb(t, p)} & ${first(x.name)} ${verb(t, x)}`, 'Teammates', [key(t, p), key(t, x)]);
  }
  if (mates.length >= 2) add(`${n}, ${first(mates[0].name)} & ${first(mates[1].name)} all deliver`, 'Trio', [key(t, p), key(t, mates[0]), key(t, mates[1])]);
  for (const x of rivals) add(`${n} ${verb(t, p)}, ${first(x.name)} answers back`, 'Rivalry', [key(t, p), key(opp, x)]);
  return out.sort((a, b) => a.odds - b.odds);
}

// Old /bet/... links (already shared) forward to the new /picks/... address.
app.get('/bet/:team/:pid', (req, res) => res.redirect(301, `/picks/${encodeURIComponent(req.params.team)}/${encodeURIComponent(req.params.pid)}`));
app.get('/bet-links', (req, res) => res.redirect(301, '/pick-links'));
app.get('/pickem/bet/:name/:id', (req, res) => res.redirect(301, `/pickem/ticket/${encodeURIComponent(req.params.name)}/${encodeURIComponent(req.params.id)}`));
app.get('/picks/:team/:pid', async (req, res, next) => {
  try {
    const db = load();
    const t = db.teams[req.params.team];
    const p = t?.roster.find((x) => x.id === req.params.pid);
    if (!p) {
      const moved = L.currentTeamOf(db, req.params.pid)?.t;
      return moved ? res.redirect(`/picks/${moved.id}/${req.params.pid}`) : res.status(404).send(layout(req, 'Not Found', pageHead("Pick'em", 'Player not found')));
    }
    const name = currentUser(req);
    const { user } = await loadAccount(db, name);
    const g = pk.openGames(db, TZ).find((x) => x.home === t.id || x.away === t.id) || null; // the game of the open slot he is in
    const plays = !!g;
    const role = playerRole(db, t, p);
    const r = ratings(db).find((x) => x.t.id === t.id && x.p.id === p.id);
    const hero = `<section class="bf-hero" style="--c:${esc(t.color)};--c2:${esc(t.color2)}"><div class="wrap">
      ${avatar(t, p, 150, 'xl')}
      <div><div class="kicker">${icon('coin')} Pick'em · ${logo(t, 18)} ${esc(teamFull(t))}${p.number ? ' · #' + esc(p.number) : ''}</div>
        <h1>Picks for ${esc(p.name)}</h1>
        <p>${esc(p.position || { qb: 'QB', def: 'Defense', skill: 'Playmaker' }[role])}${r ? ` · Rated ${r.r}` : ''} · <a href="${playerUrl(t, p)}">Player page</a> · <a href="/players/${t.id}/${p.id}/card">Trading card</a></p></div>
    </div></section>`;
    if (!plays) {
      return res.send(layout(req, `Picks for ${p.name}`, hero + `<div class="wrap"><div class="card empty-pick">${icon('clock')}<h2>No game open right now</h2><p class="muted">Picks on ${esc(p.name)} open for the next scheduled game. Check back soon.</p><a class="btn" href="/pickem">Go to Pick'em</a></div></div>`));
    }
    const m = pk.markets(db, g);
    const k = m.byKey;
    const A = db.teams[g.home], B = db.teams[g.away];
    const mine = PROP_ORDER.map((mk) => k[`${mk}:${t.id}:${p.id}`]).filter(Boolean);
    const rk = ROLE_KEYS[role];
    // Top picks: their headline role bet, their big-game bet, and their most likely other bet.
    const bestKeys = [rk.main, rk.big];
    const rest = mine.filter((x) => !bestKeys.some((b) => x.key.startsWith(b + ':'))).sort((a, b) => b.p - a.p)[0];
    const best = [...bestKeys.map((b) => k[`${b}:${t.id}:${p.id}`]), rest].filter(Boolean);
    const bestCard = (x, i) => `<button type="button" class="ob bb" data-game="${g.id}" data-key="${esc(x.key)}" data-label="${esc(x.label)}" data-m="${x.odds}" data-match="${esc(matchName(db, g))}">
      <small>${['Top pick', 'Big game', 'Sleeper pick'][i] || 'Pick'}</small><span>${esc(x.label.replace(p.name + ' ', ''))}</span><b>${oddsTxt(x.odds)}</b><em>${Math.round(x.p * 100)}% chance</em></button>`;
    const parlays = playerParlays(db, g, m, t, p);
    const ticket = (c) => `<button type="button" class="combo ticket" data-legs="${legsAttr(c.legs)}"><div class="tk-head"><span class="tk-tag">${esc(c.tag)}</span><span class="tk-n">${c.legs.length} picks</span></div>
      <b class="tk-title">${esc(c.title)}</b><ul>${c.legs.map((l) => `<li>${esc(l.label)}<span>${oddsTxt(l.odds)}</span></li>`).join('')}</ul>
      <div class="tk-foot"><span class="tk-mult">${oddsTxt(c.odds)}</span><span class="tk-add">Add combo</span></div></button>`;
    res.send(layout(req, `Picks for ${p.name}`, hero + `<div class="wrap">
      <div class="bf-game"><span>${logo(A, 26)} ${esc(A.name)} vs ${esc(B.name)} ${logo(B, 26)}</span><span>${esc(longDate(g.date))} · picks lock at ${time12(pk.lockTime(g))}</span>${countdown({ ...g, time: pk.lockTime(g) })}</div>
      <h2 class="sec-h">${icon('star')} Top picks</h2>
      <div class="bb-grid">${best.map(bestCard).join('')}</div>
      <h2 class="sec-h">Every ${esc(p.name.split(' ')[0])} pick</h2>
      <div class="card"><div class="obs">${mine.map((x) => oddsBtn(db, g, x)).join('')}</div></div>
      <h2 class="sec-h">${icon('coin')} ${esc(p.name.split(' ')[0])} combos</h2>
      <div class="tickets">${parlays.map(ticket).join('') || '<p class="muted">No combos right now.</p>'}</div>
      <p class="bf-more"><a class="btn ghost" href="/pickem">See every pick for this game</a></p>
    </div>${slip(user)}${countdownScript}`));
  } catch (e) { next(e); }
});

// Hidden page (not linked anywhere, not indexed): every player's betting link with a copy button.
app.get('/pick-links', (req, res) => {
  const db = load();
  res.set('X-Robots-Tag', 'noindex, nofollow');
  res.send(layout(req, 'Player Pick Links', pageHead("Pick'em", 'Player Pick Links', 'Hidden page. Copy any player\'s link and send it to them.') + `<div class="wrap">
    ${L.liveTeams(db).map((t) => `<div class="card"><div class="card-h"><h2 class="th">${logo(t, 28)} ${esc(t.name)}</h2></div><div class="links">
      ${t.roster.map((p) => `<div class="lk">${avatar(t, p, 40)}<div><b>${esc(p.name)}</b><a href="${betForUrl(t, p)}" class="lk-url" data-path="${betForUrl(t, p)}">${betForUrl(t, p)}</a></div><button type="button" class="btn sm" onclick="mflCopy(this)">Copy link</button></div>`).join('')}
    </div></div>`).join('')}
  </div>
  <script>
  document.querySelectorAll('.lk-url').forEach((a) => { a.textContent = location.origin + a.dataset.path; });
  function mflCopy(btn) {
    const url = location.origin + btn.parentElement.querySelector('.lk-url').dataset.path;
    const done = () => { btn.textContent = 'Copied!'; btn.classList.add('ok'); setTimeout(() => { btn.textContent = 'Copy link'; btn.classList.remove('ok'); }, 1600); };
    if (navigator.clipboard) navigator.clipboard.writeText(url).then(done).catch(() => prompt('Copy this link:', url));
    else prompt('Copy this link:', url);
  }
  </script>`, { ticker: false }));
});

app.get('/pickem', async (req, res, next) => {
  try {
    const db = load();
    const name = currentUser(req);
    const { user, acct } = await loadAccount(db, name);
    const board = (await leaderboard(db)).slice(0, 8);
    const slotGames = pk.openGames(db, TZ);
    const g = slotGames.find((x) => x.id === String(req.query.game)) || slotGames[0] || null;
    const side = `
      ${dailyCard(user)}
      ${user && acct.pending ? `<div class="card"><div class="card-h"><h2>Your open picks</h2><a href="/pickem/me">All ${icon('arrow')}</a></div>${acct.bets.filter((b) => b.status === 'pending').slice(-3).reverse().map((b) => betCard(db, b, { owner: name })).join('')}</div>` : ''}
      <div class="card"><div class="card-h"><h2>Leaderboard</h2><a href="/pickem/leaderboard">Full ${icon('arrow')}</a></div>${board.length ? `<ol class="lb">${board.map((u, i) => `<li class="${u.name === name ? 'me' : ''}"><span class="rank">${i + 1}</span><a href="/pickem/u/${esc(u.name)}"><b>@${esc(u.name)}</b></a><small>${u.won}W-${u.lost}L</small>${coins(u.balance)}</li>`).join('')}</ol>` : '<p class="muted">Nobody yet. Be first!</p>'}</div>
      <div class="card"><div class="card-h"><h2>How it works</h2></div><ul class="how"><li>Everyone starts with <b>${pk.START_COINS.toLocaleString()} coins</b>.</li><li>Only the <b>next game</b> is open (when two games kick off together, both are). Picks lock at <b>12:31</b>, and the next game opens right then.</li><li>Tap a pick to add it to your slip. Two or more picks make a <b>combo</b>.</li><li>No unders or "player does badly" picks, so nobody can win by throwing a game.</li></ul><a href="/pickem/rules">Full rules ${icon('arrow')}</a></div>`;

    if (!g) {
      return res.send(layout(req, "Pick'em", pickHead(user, acct) + `<div class="wrap">${pickNav('/pickem', name)}
        <div class="home-grid"><div class="col"><div class="card empty-pick">${icon('clock')}<h2>No game open right now</h2><p class="muted">Picks open for the next scheduled game. Check back soon.</p></div></div><div class="col">${side}</div></div></div>`));
    }

    const m = pk.markets(db, g), k = m.byKey;
    const A = db.teams[g.home], B = db.teams[g.away];
    const wp = (t) => Math.round((k[`ml:${t.id}`]?.p || 0) * 100);
    const sprOf = (t) => m.list.find((x) => x.group === 'Margin' && x.team === t.id);
    // Players with the best shot at a TD first.
    const tdP = (t, p) => k[`ptd:${t.id}:${p.id}`]?.p || 0;
    // One row per player: tap to open their picks (keeps the page short on phones).
    const playerCard = (t, p, i) => { const td = k[`ptd:${t.id}:${p.id}`];
      return `<details class="pc" style="--c:${esc(t.color)}" ${i < 1 ? 'open' : ''}>
      <summary>${avatar(t, p, 40)}<div class="pc-name"><b>${esc(p.name)}</b><small>${esc([p.number && '#' + p.number, p.position, tagName(p.tag)].filter(Boolean).join(' · ') || t.name)}</small></div>${td ? `<span class="pc-td"><small>TD</small>${oddsTxt(td.odds)}</span>` : ''}${icon('chev')}</summary>
      <div class="pc-picks">${[['ptd', 'Scores a TD'], ['p2td', '2+ TDs'], ['p3td', '3+ TDs'], ['ppass', 'TD pass'], ['p2pass', '2+ TD passes'], ['pdual', 'Score + throw'], ['pint', 'Interception']].map(([mk, n]) => propBtn(db, g, k[`${mk}:${t.id}:${p.id}`], n)).join('')}</div>
      <a class="pc-more" href="${playerUrl(t, p)}">${esc(p.name.split(' ')[0])}'s profile ${icon('arrow')}</a>
    </details>`; };
    const teamProps = (t) => `<div class="pteam" data-team="${t.id}"><h3>${logo(t, 26)} ${esc(t.name)}</h3>${[...t.roster].sort((x, y) => tdP(t, y) - tdP(t, x)).map((p, i) => playerCard(t, p, i)).join('')}</div>`;
    const groups = {};
    for (const x of m.list) (groups[x.group] = groups[x.group] || []).push(x);
    const gameBets = ['Margin', 'Total points', 'Team points', 'Winning margin', 'Exact margin', 'Specials', 'Turnovers'].filter((n) => groups[n]).map((n) => `<details class="card mk"><summary><h2>${n}</h2><span class="muted sm">${groups[n].length} picks</span>${icon('chev')}</summary><div class="obs">${groups[n].map((x) => oddsBtn(db, g, x)).join('')}</div></details>`).join('');

    res.send(layout(req, "Pick'em", pickHead(user, acct) + `<div class="wrap">${pickNav('/pickem', name)}${slotTabs(db, slotGames, g)}
      <section class="ng" style="--a:${esc(A.color)};--b:${esc(B.color)}">
        <div class="ng-top"><span class="kicker">${icon('fire')} Next game${gameLabel(db, g) ? ' · ' + esc(gameLabel(db, g)) : ''}</span><a class="ng-when" href="/games/${g.id}">${esc(shortDate(g.date))} · ${time12(g.time)} ${icon('arrow')}</a></div>
        <div class="ng-match">
          <div class="ng-side">${logo(A, 64)}<b>${esc(A.name)}</b><small>${record(teamStats(db, A.id))}</small></div>
          <div class="ng-mid"><small>Picks lock in</small><div class="cd" data-ts="${lockTs(g)}"><div><b>–</b><small>d</small></div><div><b>–</b><small>h</small></div><div><b>–</b><small>m</small></div><div><b>–</b><small>s</small></div></div></div>
          <div class="ng-side">${logo(B, 64)}<b>${esc(B.name)}</b><small>${record(teamStats(db, B.id))}</small></div>
        </div>
        <div class="winbar"><div style="width:${wp(A)}%;background:${esc(A.color)}"><span>${wp(A)}%</span></div><div style="flex:1"><span>Tie ${Math.max(0, 100 - wp(A) - wp(B))}%</span></div><div style="width:${wp(B)}%;background:${esc(B.color)}"><span>${wp(B)}%</span></div></div>
        <div class="ng-grid">
          ${propBtn(db, g, k[`ml:${A.id}`], `${esc(A.name)} win`)}${propBtn(db, g, k[`ml:${B.id}`], `${esc(B.name)} win`)}
          ${propBtn(db, g, sprOf(A), sprOf(A) ? esc(pk.marginLabel(A.name, sprOf(A).line)) : 'Margin')}${propBtn(db, g, sprOf(B), sprOf(B) ? esc(pk.marginLabel(B.name, sprOf(B).line)) : 'Margin')}
        </div>
      </section>
      ${featuredHtml(db, g, m)}
      <div class="home-grid">
        <div class="col">
          <section class="card props" id="all-props">
            <div class="card-h"><h2>${icon('star')} Every player</h2><div class="seg mini" id="ptabs"><a class="on" data-t="all">Both teams</a><a data-t="${A.id}">${esc(A.abbr)}</a><a data-t="${B.id}">${esc(B.abbr)}</a></div></div>
            <p class="muted sm">Most likely to score first. Tap a player to see their picks.</p>
            <div class="pteams">${teamProps(A)}${teamProps(B)}</div>
          </section>
          ${gameBets}
        </div>
        <div class="col">${side}</div>
      </div></div>${slip(user)}${countdownScript}${shareScript}
      <script>document.getElementById('ptabs').addEventListener('click',e=>{const a=e.target.closest('a');if(!a)return;document.querySelectorAll('#ptabs a').forEach(x=>x.classList.toggle('on',x===a));document.querySelectorAll('.pteam').forEach(p=>p.hidden=a.dataset.t!=='all'&&p.dataset.team!==a.dataset.t);document.querySelector('.pteams').classList.toggle('one',a.dataset.t!=='all')});
      document.querySelectorAll('.cd').forEach(el=>{const t=+el.dataset.ts;if(t>Date.now())setTimeout(()=>location.reload(),t-Date.now()+1500)});</script>`));
  } catch (e) { next(e); }
});

// Old per-game links all go to the single next-game page now.
app.get('/pickem/game/:id', (req, res) => res.redirect('/pickem'));

app.post(['/pickem/play', '/pickem/bet'], async (req, res) => {
  const db = load();
  const name = currentUser(req);
  if (!name) return res.json({ ok: false, error: 'Log in first.' });
  try {
    const user = await getDoc(userKey(name), { fresh: true });
    if (!user) return res.json({ ok: false, error: 'Account not found. Log in again.' });
    if (user.noPicks) return res.json({ ok: false, error: 'Your Pick\'em account is suspended by the commissioner.' });
    const built = pk.buildBet(db, req.body.picks, req.body.amount ?? req.body.stake, TZ);
    if (built.error) return res.json({ ok: false, error: built.error });
    const bal = accountOf(db, user, await survivorNow(db)).balance;
    if (built.bet.stake > bal) return res.json({ ok: false, error: `You only have ${bal.toLocaleString('en-US')} coins.` });
    user.bets = user.bets || [];
    user.bets.push(built.bet);
    await putDoc(userKey(name), user);
    res.json({ ok: true, balance: bal - built.bet.stake, toWin: pk.potential(load(), built.bet) });
  } catch (e) {
    console.error(e);
    res.json({ ok: false, error: 'Could not lock in that pick. Try again.' });
  }
});

// Cash out an open pick before its game locks (pk.cashoutQuote). The coins back are worked out here from the ticket and the
// clock; nothing the page sends changes them. The ticket keeps its picks and is settled at that amount (pk.betResult).
// /pickem/bets/... works too, but the site's own forms use /pickem/picks/... (no betting words in links, like /pickem/play).
app.post(['/pickem/picks/:id/cashout', '/pickem/bets/:id/cashout'], async (req, res) => {
  const db = load();
  const name = currentUser(req);
  const wantsJson = req.is('application/json') || /application\/json/.test(req.get('accept') || '');
  const fail = (code, error) => (wantsJson ? res.json({ ok: false, error }) : res.redirect(code === 'login' ? '/pickem/login?next=/pickem/me' : `/pickem/u/${name}?cashout=${code}`));
  if (!name) return fail('login', 'Log in first.');
  try {
    const user = await getDoc(userKey(name), { fresh: true });
    if (!user) return fail('login', 'Account not found. Log in again.');
    if (user.noPicks) return fail('suspended', CASH_MSG.suspended);
    const bet = (user.bets || []).find((b) => b.id === String(req.params.id));
    if (!bet) return fail('gone', CASH_MSG.gone);
    if (bet.cashout) return fail('done', CASH_MSG.done);
    const q = pk.cashoutQuote(db, bet, Date.now(), TZ);
    if (!q) return fail('closed', CASH_MSG.closed);
    bet.cashout = { at: new Date().toISOString(), amount: q.amount, pct: q.pct };
    await putDoc(userKey(name), user);
    if (!wantsJson) return res.redirect(`/pickem/u/${name}?cashed=${encodeURIComponent(bet.id)}`);
    res.json({ ok: true, amount: q.amount, pct: q.pct, message: cashedMsg(bet), balance: accountOf(db, user, await survivorNow(db)).balance });
  } catch (e) {
    console.error(e);
    fail('error', CASH_MSG.error);
  }
});

app.get('/pickem/me', (req, res) => {
  const name = currentUser(req);
  res.redirect(name ? `/pickem/u/${name}` : '/pickem/login?next=/pickem/me');
});

app.get('/pickem/me.json', async (req, res) => {
  const name = currentUser(req);
  const user = name ? await getDoc(userKey(name)) : null;
  if (!user) return res.set('Cache-Control', 'no-store').json({});
  const offers = (await listDocs('cardtrades/')).filter((t) => t.status === 'open' && t.to === name).length;
  res.set('Cache-Control', 'no-store').json({ name, balance: accountOf(load(), user, await survivorNow(load())).balance, offers });
});
// "Your player" popups are closed per account, not per device: remember which ones were seen.
app.post('/pickem/player/seen', async (req, res) => {
  const name = currentUser(req);
  const user = name ? await getDoc(userKey(name), { fresh: true }) : null;
  const id = String((req.body && req.body.id) || '');
  if (!user || !user.player) return res.json({ ok: false });
  const L = user.player;
  if (id === 'pp-welcome') L.welcomed = true;
  else if (/^pp-g[\w-]{1,40}$/.test(id) && load().games.some((g) => String(g.id) === id.slice(4))) {
    L.seen = L.seen || [];
    if (!L.seen.includes(id.slice(4))) L.seen.push(id.slice(4));
  } else return res.json({ ok: false });
  await putDoc(userKey(name), user);
  res.json({ ok: true });
});

// Out of coins: a top-up, but not right after spending them on packs.
const canBailout = (user, acct) => acct.balance < pk.BAILOUT_BELOW && !acct.pending && !(user.packs || []).some((p) => p.currency === 'coins' && p.cost && Date.now() - Date.parse(p.at) < 7 * DAY);
app.post('/pickem/bailout', async (req, res) => {
  const db = load();
  const name = currentUser(req);
  if (!name) return res.redirect('/pickem/login');
  const user = await getDoc(userKey(name), { fresh: true });
  const acct = user && accountOf(db, user, await survivorNow(db));
  if (acct && canBailout(user, acct)) {
    user.bonuses = user.bonuses || [];
    user.bonuses.push({ amount: pk.BAILOUT_COINS, reason: 'Bailout', at: new Date().toISOString() });
    await putDoc(userKey(name), user);
  }
  res.redirect('/pickem/me');
});

app.get('/pickem/leaderboard', async (req, res, next) => {
  try {
    const db = load();
    const name = currentUser(req);
    const { user, acct } = await loadAccount(db, name);
    const board = await leaderboard(db);
    const weekly = req.query.view !== 'season';
    const wk = weekOf(today());
    const wb = weekBoard(board, wk);
    const winners = weeklyWinners(board);
    const lastW = winners[winners.length - 1];
    const recent = board.flatMap((u) => u.bets.filter((b) => b.status === 'won').map((b) => ({ ...b, who: u.name }))).sort((x, y) => y.payout - x.payout).slice(0, 5);
    const who = (n) => `<a href="/pickem/u/${esc(n)}"><b>@${esc(n)}</b></a>${winners.some((w) => w.name === n) ? ` <span class="star-b" title="Picker of the Week">${icon('star')}${winners.filter((w) => w.name === n).length}</span>` : ''}`;
    const table = weekly
      ? `<table class="tbl"><thead><tr><th>#</th><th class="l">Player</th><th>Week profit</th><th>W</th><th>L</th></tr></thead><tbody>
        ${wb.map((u, i) => `<tr class="${u.name === name ? 'today' : ''}"><td>${i + 1}</td><td class="l">${who(u.name)}</td><td class="${u.profit >= 0 ? 'up' : 'down'}">${signed(u.profit)}</td><td>${u.won}</td><td>${u.lost}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">No picks settled this week yet.</td></tr>'}</tbody></table>`
      : `<table class="tbl"><thead><tr><th>#</th><th class="l">Player</th><th>Coins</th><th>Profit</th><th>W</th><th>L</th><th>Open</th></tr></thead><tbody>
        ${board.map((u, i) => `<tr class="${u.name === name ? 'today' : ''}"><td>${i + 1}</td><td class="l">${who(u.name)}</td><td>${coins(u.balance)}</td><td class="${u.profit >= 0 ? 'up' : 'down'}">${signed(u.profit)}</td><td>${u.won}</td><td>${u.lost}</td><td>${u.pending}</td></tr>`).join('') || '<tr><td colspan="7" class="muted">Nobody yet.</td></tr>'}</tbody></table>`;
    res.send(layout(req, "Pick'em Leaderboard", pickHead(user, acct) + `<div class="wrap">${pickNav('/pickem/leaderboard', name)}
      ${lastW ? `<a class="card botw" href="/pickem/u/${esc(lastW.name)}"><span class="botw-ic">${icon('star')}</span><div><small>Picker of the Week · week of ${esc(shortDate(lastW.week))}</small><b>@${esc(lastW.name)}</b></div><span class="up">${signed(lastW.profit)}</span></a>` : ''}
      <div class="home-grid"><div class="col"><div class="card"><div class="card-h"><h2>${weekly ? `This week <small class="muted">from ${esc(shortDate(wk))}</small>` : 'Season standings'}</h2>
        <div class="seg mini"><a class="${weekly ? 'on' : ''}" href="/pickem/leaderboard">This week</a><a class="${weekly ? '' : 'on'}" href="/pickem/leaderboard?view=season">Season</a></div></div>
        <div class="scroll">${table}</div>${weekly ? '<p class="muted sm">Weeks run Monday to Sunday. The top profit each week is crowned Picker of the Week.</p>' : ''}</div></div>
        <div class="col"><div class="card"><div class="card-h"><h2>${icon('fire')} Biggest wins</h2></div>${recent.map((b) => betCard(db, b, { who: b.who, owner: b.who })).join('') || '<p class="muted">No winning picks yet.</p>'}</div>
        ${winners.length ? `<div class="card"><div class="card-h"><h2>Past winners</h2></div><ol class="lb">${[...winners].reverse().map((w) => `<li><b>${esc(shortDate(w.week))}</b><small><a href="/pickem/u/${esc(w.name)}">@${esc(w.name)}</a></small><span class="up">${signed(w.profit)}</span></li>`).join('')}</ol></div>` : ''}</div>
      </div></div>${shareScript}`));
  } catch (e) { next(e); }
});

// Rules page: what every card does (perk, rating changes, rarity tier). Hidden cards stay out.
function cardEffectsHelp() {
  if (!cards.perkOf || !cards.tierOf) return '';
  const fxCell = (id) => esc(cards.effectText(id)).replace(/([+−]\d+ [A-Za-z]+)/g, (m) => `<span class="${m[0] === '+' ? 'up' : 'down'}">${m}</span>`);
  const perkCell = (P) => (P ? `<b>⚡ ${esc(P.name)}</b>: ${esc(P.text)}. <span class="muted">When: ${esc(P.when)}.</span>` : '');
  const tiers = cards.SHOWN_RARITIES.map((r) => { const T = cards.tierOf(r); return `<tr><td class="n"><span class="rar-tag r-${r}">${esc(cards.RARITIES[r].name)}</span></td><td class="n"><b>${esc(T.name)}</b></td><td>${esc(T.text)}</td></tr>`; }).join('');
  const classic = cards.VARIANTS.filter((v) => !v.set && !v.hidden).map((v) => `<tr><td class="n"><b>${esc(v.spec === 'own' ? 'Signature' : v.label)}</b><br><span class="rar-tag r-${v.rarity}">${esc(cards.RARITIES[v.rarity].name)}</span></td><td>${perkCell(cards.perkOf(v.id))}</td><td>${fxCell(v.id)}</td></tr>`).join('');
  const sets = [...cards.SETS, cards.SET_MAP.get('gta')].filter(Boolean).map((st) => `<tr><td class="n"><b>${st.emoji} ${esc(st.name)}</b><br><span class="muted">${esc(st.seriesName)}</span></td><td>${perkCell(cards.PERKS[st.id])}</td><td>${(st.pars || cards.PARALLELS).map((x) => `<div><b>${esc(x.label || 'Base')}</b> (${esc(cards.tierOf(x.rarity).name)}): ${fxCell(`set-${st.id}-${x.id}`)}</div>`).join('')}</td></tr>`).join('');
  return `<h3 id="card-overall">Card overall</h3><p>Every card has its own <b>overall</b> (OVR), the big number on the front: the better the card, the higher it is. Each rarity covers a range (${cards.SHOWN_RARITIES.filter((r) => cards.OVR_BAND[r]).map((r) => `${cards.RARITIES[r].name} ${cards.OVR_BAND[r][0]}–${cards.OVR_BAND[r][1]}`).join(', ')}). Better players are higher in it, the stronger versions of a rarity (a bigger multiplier) are up to 3 higher, and 1 of 1s 1 more. In 3D Blitz and Modern Bowl a card plays at its overall: on average the player's ratings move by the gap between the card's overall and the player's own rating, and the card's changes below decide which ratings end up higher or lower.</p>
    <h3 id="what-rarity-does">What each rarity does</h3><p>Every card has a <b>perk</b> (a quirk you see on the field in 3D Blitz and Modern Bowl) and changes its player's ratings: some go up, some go down. Its rarity adds a boost of its own on top and makes the perk stronger or happen more often (perk level). Only 1 of 1 cards are all upside.</p>
    <div class="fx-table-wrap"><table class="fx-table"><thead><tr><th>Rarity</th><th>Tier</th><th>What the tier adds</th></tr></thead><tbody>${tiers}</tbody></table></div>
    <h3 id="card-effects">Card effects</h3><p>Every classic card, then every card set with its five parallels (Base, Silver, Gold, Prism, Black). The numbers already include the rarity boost. Flip any card to see the same thing on its back.</p>
    <div class="fx-table-wrap"><table class="fx-table"><thead><tr><th>Card</th><th>Perk</th><th>Ratings in game</th></tr></thead><tbody>${classic}</tbody></table></div>
    <h3>Card sets</h3><div class="fx-table-wrap"><table class="fx-table"><thead><tr><th>Set</th><th>Perk (all five parallels)</th><th>Ratings by parallel</th></tr></thead><tbody>${sets}</tbody></table></div>`;
}

const cashEx = (hr) => Math.floor(1000 * pk.cashoutShare(hr * 3600e3)).toLocaleString('en-US'); // a 1,000 coin pick cashed out hr hours before the lock
app.get('/pickem/rules', async (req, res, next) => {
  try {
    const db = load();
    const name = currentUser(req);
    const { user, acct } = await loadAccount(db, name);
    const pp = packPrices();
    res.send(layout(req, "Pick'em Rules", pickHead(user, acct) + `<div class="wrap">${pickNav('/pickem/rules', name)}<div class="card prose">
      <h2>How Pick'em works</h2>
      <p><b>It's free and just for fun.</b> MFL Coins are fake. They can't be bought, sold or traded for anything.</p>
      <h3>Coins</h3><p>Everyone starts with ${pk.START_COINS.toLocaleString()} coins. If you drop under ${pk.BAILOUT_BELOW} with no open picks, you can claim a ${pk.BAILOUT_COINS} coin bailout from <a href="/pickem/me">My picks</a>. <a href="/coins">Every way to earn coins →</a></p>
      <h3>Making picks</h3><p>Tap any pick to add it to your pick slip, choose how many coins to play and hit <b>Lock it in</b>. One pick is a single. Two or more picks become a <b>combo</b>: every pick has to be right, but the rewards multiply. Combos can have up to ${pk.MAX_LEGS} picks and can mix games. Within one game you can only take one "who wins" style pick (winner, margin or shutout).</p>
      <h3>Reading the numbers</h3><p><b>+150</b> means a 100 coin pick gets 150 more if you're right. <b>−200</b> means you play 200 coins to get 100 more. Unlikely picks have bigger numbers. They come from each team's and player's real stats and update as the season goes.</p>
      <h3>When picks close and pay</h3><p>Only the next game is open for picks. Picks lock at ${time12('12:31')}, ${pk.LOCK_MINUTES} minutes before kickoff, and the following game opens right away. Rewards come in as soon as the final score is posted. If a score gets corrected, picks re-settle automatically. Postponed games are refunded (a combo just drops that pick). A tie counts as a loss for "win" picks.</p>
      <h3>Cashing out</h3><p>Changed your mind about an open pick? Until picks lock for its game, you can cash it out on <a href="/pickem/me">My picks</a> and get part of what you played back right away. ${pk.CASHOUT_HOURS} hours or more before the lock you get ${Math.round(pk.CASHOUT_MAX * 100)}% back. After that it slides down evenly to ${Math.round(pk.CASHOUT_MIN * 100)}% right before the lock, so the closer the game, the less you get back. Example: a 1,000 coin pick gives back ${cashEx(pk.CASHOUT_HOURS)} with ${pk.CASHOUT_HOURS} hours to go, ${cashEx(pk.CASHOUT_HOURS / 2)} with ${pk.CASHOUT_HOURS / 2} hours to go and ${cashEx(0)} right before the lock. You never get back more than you played. Cash-out closes when picks lock for its game, ${pk.LOCK_MINUTES} minutes before kickoff (the button shows the time). A cashed-out pick is settled: it isn't a win or a loss, whatever happens in the game. If every pick on it is called off later (the game postponed or voided, or the player you picked ruled out), you get everything you played back instead.</p>
      <h3>Why there are no unders</h3><p>Every pick is on something <i>happening</i>: a team winning, scoring a lot, a player scoring or getting a pick. There are no picks on a team scoring less or a player not scoring, so nobody gains anything by playing badly on purpose.</p>
      <h3>Margin picks</h3><p>The favorite's margin pick is <b>win by 14 or more</b>. The other team's is <b>within 13</b>: right if they win, or lose by 13 or less. Who's the favorite is based on every past game, exhibitions included.</p>
      <h3>Player props</h3><p>Player picks count what's in the box score. If a play isn't recorded, it doesn't count.</p>
      <h3>Fair play</h3><p>Picks are about predicting the game, not changing it. If players fix plays for picks (throwing an interception on purpose, letting someone score), the commissioner can void every pick on that game (stakes back, nothing paid, anything already paid taken back), switch whole kinds of picks off, and suspend the accounts involved from Pick'em. ${pk.offGroups(load()).size ? `Right now these picks are off: ${[...pk.offGroups(load())].join(', ')}.` : ''}</p>
      <h3>Players ruled out</h3><p>If the commissioner marks a player as out for a game (even after it's over), every pick on him is cancelled: singles are refunded, and combos drop that pick and count the rest. Results update by themselves.</p>
      <h3>Coins</h3><p>Coins are the only currency. You win them with picks, your Lineup earns them every game (1 fantasy point = ${cards.COINS_PER_POINT} coins), Survivor winners get ${sv.PRIZE}, and extra copies of cards sell for coins (${cards.SHOWN_RARITIES.map((r) => `${cards.RARITIES[r].name} ${cards.RARITIES[r].sell.toLocaleString('en-US')}`).join(', ')}). Spend them on picks or card packs.</p>
      <h3>MFL Cards &amp; the Lineup</h3><p>Collect cards of every player: ${cards.SHOWN_RARITIES.map((r) => `${cards.RARITIES[r].name} (${cards.RARITIES[r].mult}×)`).join(', ')}, and every player has ${cards.VARIANTS.filter((v) => !v.only && !v.set).length} classic cards (Base, Team Colors, Silver, Action Shot, five Specialists, Gold, Holo, Signature, Legend, All-Star, Clutch, Icon, and the 1-of-1 Mythic and Dark Matter). On top of that there are ${cards.SETS.length} card sets (${cards.SERIES.map((x) => x[1]).join(', ')}), with Base, Silver, Gold, Prism and Black versions of every player, for ${cards.catalog(load()).filter((c) => !c.hidden).length.toLocaleString('en-US')} cards in all. Set cards only come from Card Set packs. Specialist cards score ${cards.SPECIAL_BOOST}× on their specialty. There are free packs (daily, game day, weekly, collector rewards) and ${pp.n} packs to buy with coins, from ${pp.lo.toLocaleString('en-US')} to ${pp.hi.toLocaleString('en-US')} coins. Prices follow the odds: everyday packs cost a few hundred to a few thousand, packs with a Legend or better guaranteed cost over ten thousand, and Dark Matter, The Vault, 1 of 1 hunts and Prism or Black set packs cost the most, up to ${pp.hi.toLocaleString('en-US')}. Set a Lineup of 11 different players; every game they score fantasy points (TD catch or run ${cards.SCORING.td}, 2-point conversion ${cards.SCORING.two}, TD pass ${cards.SCORING.pass}, INT ${cards.SCORING.int}, sack ${cards.SCORING.sack}, notable catch or play ${cards.SCORING.catch}, breakup ${cards.SCORING.pbu}, flag pull ${cards.SCORING.flag}, MVP ${cards.SCORING.mvp}, win ${cards.SCORING.win}, thrown INT ${cards.SCORING.picked}) times the card's multiplier. Every point pays ${cards.COINS_PER_POINT} coins. Example: a QB who throws 10 TD passes on a Base card scores 10 × ${cards.SCORING.pass} = ${10 * cards.SCORING.pass} points, worth ${(10 * cards.SCORING.pass * cards.COINS_PER_POINT).toLocaleString('en-US')} coins (${Math.round(10 * cards.SCORING.pass * cards.RARITIES.legendary.mult)} points, ${Math.round(10 * cards.SCORING.pass * cards.RARITIES.legendary.mult * cards.COINS_PER_POINT).toLocaleString('en-US')} coins, on a ${cards.RARITIES.legendary.name} card), plus ${cards.SCORING.win} points (${(cards.SCORING.win * cards.COINS_PER_POINT).toLocaleString('en-US')} coins) if his team wins. Your lineup locks with Pick'em at ${time12('12:31')} and carries over until you change it. <a href="/pickem/cards">My cards →</a></p>
      ${cardEffectsHelp()}
      <h3>Survivor</h3><p>Each game, pick a player who has to score a touchdown. Miss and you're out, and you can't reuse a player in a round. Last one standing wins ${sv.PRIZE} coins. <a href="/pickem/survivor">Play Survivor →</a></p>
      ${arcadeApi && require('./arcade').EXTRAS_OFF ? `<h3>Extras</h3><p>3D Blitz and Modern Bowl, with the league's teams and your Lineup: 4 levels (6 in 3D Blitz). Winning pays coins; harder levels pay more and 3D Blitz pays the most (${arcadeApi.LEVEL_ORDER.map((i) => arcadeApi.GAMES.blitz3d.prizes[i].toLocaleString('en-US')).join(' / ')} a win by level). <b>Risk mode</b>: put up the whole prize first; a win pays the prize × ${arcadeApi.LEVEL_ORDER.map((i) => arcadeApi.RISK_MULT[i]).join(' / ')} (by level, Rookie to GOAT), a loss loses what you put up. Leaving or refreshing a match counts as a loss. Every win pays; Practice is always free. <a href="/arcade">Play →</a></p>` : `<h3>MFL Arcade</h3><p>11 games (3D Blitz, Modern Bowl, Chess, 8-Ball Pool, Trivia, Checkers, Connect Four, Field Goal Frenzy, QB Bullseye, Flag Pull and Card Memory), each with 4 levels, plus Hit or Stand (up to ${require('./blackjack').BJ.max.toLocaleString('en-US')} a hand, blackjack pays ${require('./blackjack').BJ.pays.join(':')}). Winning pays coins; harder levels pay more and 3D Blitz pays the most (${arcadeApi ? arcadeApi.LEVEL_ORDER.map((i) => arcadeApi.GAMES.blitz3d.prizes[i].toLocaleString('en-US')).join(' / ') : ''} a win by level). <b>Risk mode</b>: put up the whole prize first; a win pays the prize × ${arcadeApi ? arcadeApi.LEVEL_ORDER.map((i) => arcadeApi.RISK_MULT[i]).join(' / ') : ''} (by level, Rookie to GOAT), a loss loses what you put up. Leaving or refreshing mid-game counts as a loss. Every win pays; Practice is always free. Chess, Checkers and Connect Four games are replayed on the server to confirm a win, and Trivia is graded by the server. <a href="/arcade">Play →</a></p>`}
      <h3>More ways to earn coins</h3><p>Three daily challenges every day, a game-day check-in (+150 on game days, 11:30 to 2:30), +${ACHIEVEMENT_COINS} for every achievement, a free Extras Champ Pack for winning 3 times in Extras in a day, plus Pick'em, your Lineup, Survivor, the daily bonus and selling cards. <a href="/coins">See them all →</a></p>
      <h3>Lineup positions</h3><p>Your Lineup has 11 positions: QB, RB, WR1, WR2, WR3, TE, two UTIL and three OL. They don't change fantasy points; they decide who does what in the games. On the Cards page you can filter your players by the positions they like to play, tap one spot and then another to swap two players, and auto-pick puts players at the spots they like. Modern Bowl uses the first eight (QB throws, receivers catch, the first UTIL blocks and the second kicks and leads the defense). 3D Blitz uses all 11: WR3 lines up in the slot, and the two UTIL and three OL are your five linemen.</p>
      <h3>Picker of the Week</h3><p>The best Pick'em profit each week (Monday to Sunday) is crowned Picker of the Week, shown on the homepage, and wins a free Champion Pack.</p>
    </div></div>`));
  } catch (e) { next(e); }
});

// Where to go after logging in or signing up: a path on this site only ("/pickem/me"), never another site ("//x" or "/\\x").
const sitePath = (v, fallback = '/pickem') => (typeof v === 'string' && /^\/(?![/\\])[a-z0-9/_-]*$/i.test(v) ? v : fallback);
function authPage(req, mode, err = '') {
  const next = sitePath(req.query.next || req.body?.next);
  const signup = mode === 'signup';
  return layout(req, signup ? 'Sign up' : 'Log in', `<div class="wrap login"><form method="post" class="card form">
    <img src="/static/mfl-logo.webp" alt="" class="login-logo"><h2>${signup ? "Join Pick'em" : 'Log in'}</h2>
    ${signup ? `<p class="muted sm">Free. You get ${pk.START_COINS.toLocaleString()} coins to start.</p>` : ''}
    <p class="muted sm">The Metcalf Football League site: schedule, scores, stats and team pages are open to everyone. An account is for Pick'em, cards and Extras. <a href="/">League home</a> · <a href="/about">About this site</a></p>
    ${err ? `<p class="err">${esc(err)}</p>` : ''}
    <input type="hidden" name="next" value="${esc(next)}">
    <label>Username<input name="name" autocomplete="username" required minlength="3" maxlength="16" pattern="[A-Za-z0-9_]+" placeholder="letters, numbers, _" value="${esc(req.body?.name || '')}"></label>
    <label>Password<input name="pin" type="password" required maxlength="72" ${signup ? 'minlength="6"' : ''} autocomplete="${signup ? 'new-password' : 'current-password'}"></label>
    ${signup ? '<p class="muted sm">At least 6 characters.</p>' : '<p class="muted sm">Made your account with a 4-digit PIN? Just type your PIN here.</p>'}
    <button class="btn">${signup ? 'Create account' : 'Log in'}</button>
    <p class="muted sm">${signup ? 'Already have an account? <a href="/pickem/login">Log in</a>' : 'New here? <a href="/pickem/signup">Sign up</a>'}</p>
  </form></div>`, { ticker: false });
}
app.get('/pickem/login', (req, res) => res.send(authPage(req, 'login')));
app.get('/pickem/signup', (req, res) => res.send(authPage(req, 'signup')));
app.post('/pickem/signup', async (req, res) => {
  const name = String(req.body.name || '').trim().toLowerCase(), pin = String(req.body.pin || '');
  if (!pk.validName(name)) return res.send(authPage(req, 'signup', 'Usernames are 3-16 letters, numbers or _.'));
  if (pin.length < 6 || pin.length > 72) return res.send(authPage(req, 'signup', 'Your password needs at least 6 characters.'));
  if (await getDoc(userKey(name), { fresh: true })) return res.send(authPage(req, 'signup', 'That username is taken.'));
  await putDoc(userKey(name), { name, ...pk.hashPin(pin), created: new Date().toISOString(), bonuses: [], bets: [] });
  setUserCookie(req, res, name);
  res.redirect(sitePath(req.body.next));
});
// Slow down password guessing: a few tries per name, then a cooldown.
// Older accounts made with a 4-digit PIN log in by typing that PIN as their password.
const tries = new Map();
app.post('/pickem/login', async (req, res) => {
  const name = String(req.body.name || '').trim().toLowerCase(), pin = String(req.body.pin || '');
  const t = tries.get(name) || { n: 0, until: 0 };
  if (t.until > Date.now()) return res.send(authPage(req, 'login', 'Too many tries. Wait a minute and try again.'));
  const user = pk.validName(name) ? await getDoc(userKey(name), { fresh: true }) : null;
  if (!user || !pin || pin.length > 72 || !pk.checkPin(user, pin)) {
    t.n++; if (t.n >= 5) { t.n = 0; t.until = Date.now() + 60000; } tries.set(name, t);
    return res.send(authPage(req, 'login', 'Wrong username or password.'));
  }
  tries.delete(name);
  setUserCookie(req, res, name);
  res.redirect(sitePath(req.body.next));
});
// Change your own password (must know the current one, or the old 4-digit PIN).
app.post('/pickem/password', async (req, res) => {
  const name = currentUser(req);
  if (!name) return res.redirect('/pickem/login?next=/pickem/me');
  const back = (msg, ok) => res.redirect(`/pickem/u/${name}?pw=${ok ? 'ok' : encodeURIComponent(msg)}#password`);
  const cur = String(req.body.current || ''), nw = String(req.body.password || ''), again = String(req.body.again || '');
  const t = tries.get(name) || { n: 0, until: 0 };
  if (t.until > Date.now()) return back('Too many tries. Wait a minute and try again.');
  const user = await getDoc(userKey(name), { fresh: true });
  if (!user) return res.redirect('/pickem/logout');
  if (!cur || cur.length > 72 || !pk.checkPin(user, cur)) {
    t.n++; if (t.n >= 5) { t.n = 0; t.until = Date.now() + 60000; } tries.set(name, t);
    return back('Your current password is wrong.');
  }
  tries.delete(name);
  if (nw.length < 6 || nw.length > 72) return back('Your new password needs at least 6 characters.');
  if (nw !== again) return back("The new passwords don't match.");
  Object.assign(user, pk.hashPin(nw));
  await putDoc(userKey(name), user);
  back('', true);
});
app.get('/pickem/logout', (req, res) => { res.setHeader('Set-Cookie', `${USER_COOKIE}=; Path=/; Max-Age=0`); res.redirect('/pickem'); });

// ---------- player leaders ----------
app.get('/stats/players', (req, res) => {
  const db = load();
  const rows = [];
  const seenP = new Set();
  for (const tm of [...L.liveTeams(db), ...Object.values(db.teams).filter((t) => t.archived)]) for (const p of tm.roster) {
    if (seenP.has(p.id)) continue; seenP.add(p.id);
    const s = playerStats(db, tm, p);
    rows.push({ tm, p, ...s, total: s.td + s.ptd + s.int, gp: s.log.length });
  }
  const board = (k, title) => {
    const xs = rows.filter((r) => r[k] > 0).sort((a, b) => b[k] - a[k] || a.p.name.localeCompare(b.p.name)).slice(0, 10);
    const top = xs[0];
    return `<div class="card lead-card"><div class="card-h"><h2>${title}</h2></div>
      ${top ? `<a class="lead-top" href="${playerUrl(top.tm, top.p)}" style="--a:${esc(top.tm.color)}">${avatar(top.tm, top.p, 72)}<div><small>${logo(top.tm, 16)} ${esc(top.tm.name)}</small><b>${esc(top.p.name)}</b></div><span>${top[k]}</span></a>` : '<p class="muted">No stats yet.</p>'}
      ${xs.slice(1).map((r, i) => `<a class="lead-row" href="${playerUrl(r.tm, r.p)}"><span class="rank">${i + 2}</span>${avatar(r.tm, r.p, 30)}<b>${esc(r.p.name)}</b>${logo(r.tm, 18)}<span class="n">${r[k]}</span></a>`).join('')}</div>`;
  };
  const all = rows.sort((a, b) => b.total - a.total || a.p.name.localeCompare(b.p.name));
  res.send(layout(req, 'Player Leaders', pageHead('2026–27 Season', 'Player Leaders', 'Every game counts here: regular season, bowls and exhibitions.') + `<div class="wrap">
    <div class="lead-grid">${board('td', 'Touchdowns')}${board('ptd', 'Passing TDs')}${board('int', 'Interceptions')}${rows.some((r) => r.two) ? board('two', '2-point conversions') : ''}</div>
    <div class="card"><div class="card-h"><h2>All Players</h2></div><div class="scroll"><table class="tbl"><thead><tr><th class="l">Player</th><th class="l">Team</th><th>GP*</th><th>TD</th><th>Pass TD</th><th>INT</th><th>2-pt</th><th>Total</th></tr></thead><tbody>
    ${all.map((r) => `<tr><td class="l"><a class="plink" href="${playerUrl(r.tm, r.p)}">${avatar(r.tm, r.p, 28)}${esc(r.p.name)}</a></td><td class="l"><span class="th">${logo(r.tm, 20)} ${esc(r.tm.abbr)}</span></td><td>${r.gp}</td><td>${r.td || '–'}</td><td>${r.ptd || '–'}</td><td>${r.int || '–'}</td><td>${r.two || '–'}</td><td><b>${r.total || '–'}</b></td></tr>`).join('')}
    </tbody></table></div><p class="muted sm">*Games with a recorded stat, exhibitions included.</p></div>
  </div>`));
});

// ---------- head-to-head ----------
app.get('/history', (req, res, next) => {
  const db = load();
  if (L.isFour(db)) return next(); // leaguepages.js: head-to-head matrix
  const [A, B] = Object.values(db.teams);
  const games = db.games.filter(isFinal).sort((a, b) => a.date.localeCompare(b.date));
  const real = games.filter((g) => g.type !== 'exhibition');
  const pts = (g, t) => (g.home === t.id ? g.homeScore : g.awayScore);
  const rec = (gs, t) => gs.filter((g) => winner(g) === t.id).length;
  const ties = real.filter((g) => !winner(g)).length;
  let streak = { team: null, n: 0 }, best = { [A.id]: 0, [B.id]: 0 }, run = { team: null, n: 0 };
  for (const g of real) {
    const w = winner(g);
    run = w && w === run.team ? { team: w, n: run.n + 1 } : { team: w, n: w ? 1 : 0 };
    if (w) best[w] = Math.max(best[w], run.n);
  }
  streak = run;
  const margin = (g) => Math.abs(g.homeScore - g.awayScore);
  const by = (fn) => [...real].sort(fn)[0];
  const biggest = real.length ? by((x, y) => margin(y) - margin(x)) : null;
  const highest = real.length ? by((x, y) => (y.homeScore + y.awayScore) - (x.homeScore + x.awayScore)) : null;
  const lowest = real.length ? by((x, y) => (x.homeScore + x.awayScore) - (y.homeScore + y.awayScore)) : null;
  const shutouts = real.filter((g) => winner(g) && Math.min(g.homeScore, g.awayScore) === 0);
  const avg = real.length ? (real.reduce((s, g) => s + g.homeScore + g.awayScore, 0) / real.length).toFixed(1) : '–';
  const gline = (g) => g ? `<a href="/games/${g.id}">${esc(db.teams[winner(g) || g.home].abbr)} ${Math.max(g.homeScore, g.awayScore)}–${Math.min(g.homeScore, g.awayScore)} · ${esc(shortDate(g.date))}</a>` : '–';
  const wA = rec(real, A), wB = rec(real, B);
  res.send(layout(req, 'Head-to-Head', pageHead('All-time series', 'Head-to-Head') + `<div class="wrap">
    <div class="card h2h" style="--a:${esc(A.color)};--b:${esc(B.color)}">
      <a href="/teams/${A.id}" class="h2h-t">${logo(A, 72)}<b>${esc(A.name)}</b></a>
      <div class="h2h-mid"><div class="h2h-score"><span>${wA}</span><i>–</i><span>${wB}</span></div><small>${ties ? `${ties} tie${ties > 1 ? 's' : ''} · ` : ''}${real.length} game${real.length === 1 ? '' : 's'}</small>
        <div class="race"><div style="width:${wA + wB ? (wA / (wA + wB)) * 100 : 50}%;background:${esc(A.color)}"></div><div style="flex:1;background:${esc(B.color)}"></div></div>
        <small>${streak.team ? `${esc(db.teams[streak.team].name)} have won ${streak.n} straight` : 'No streak yet'}</small></div>
      <a href="/teams/${B.id}" class="h2h-t">${logo(B, 72)}<b>${esc(B.name)}</b></a>
    </div>
    <div class="rec-grid">
      <div class="card"><small>Biggest win</small><b>${gline(biggest)}</b></div>
      <div class="card"><small>Highest scoring</small><b>${gline(highest)}</b></div>
      <div class="card"><small>Lowest scoring</small><b>${gline(lowest)}</b></div>
      <div class="card"><small>Avg. total points</small><b>${avg}</b></div>
      <div class="card"><small>Longest win streak</small><b>${esc(A.abbr)} ${best[A.id]} · ${esc(B.abbr)} ${best[B.id]}</b></div>
      <div class="card"><small>Shutouts</small><b>${esc(A.abbr)} ${shutouts.filter((g) => winner(g) === A.id).length} · ${esc(B.abbr)} ${shutouts.filter((g) => winner(g) === B.id).length}</b></div>
      <div class="card"><small>Bowl wins</small><b>${esc(A.abbr)} ${rec(real.filter((g) => g.type === 'playoff'), A)} · ${esc(B.abbr)} ${rec(real.filter((g) => g.type === 'playoff'), B)}</b></div>
      <div class="card"><small>Exhibitions</small><b>${esc(A.abbr)} ${rec(games.filter((g) => g.type === 'exhibition'), A)} · ${esc(B.abbr)} ${rec(games.filter((g) => g.type === 'exhibition'), B)}</b></div>
    </div>
    <div class="card"><div class="card-h"><h2>Every result</h2></div><div class="scroll"><table class="tbl"><thead><tr><th class="l">Date</th><th class="l">Game</th><th>${esc(A.abbr)}</th><th>${esc(B.abbr)}</th><th class="l">Winner</th></tr></thead><tbody>
    ${[...games].reverse().map((g) => { const w = winner(g); return `<tr><td class="l"><a href="/games/${g.id}">${esc(shortDate(g.date))}</a></td><td class="l">${gameLabel(db, g) ? `<span class="tag ${g.type}">${esc(gameLabel(db, g))}</span>` : 'Regular season'}</td><td><b>${pts(g, A)}</b></td><td><b>${pts(g, B)}</b></td><td class="l">${w ? `<span class="th">${logo(db.teams[w], 20)} ${esc(db.teams[w].name)}</span>` : 'Tie'}</td></tr>`; }).join('') || '<tr><td colspan="5" class="muted">No games yet.</td></tr>'}
    </tbody></table></div></div>
  </div>`));
});

// ---------- transactions ----------
const TX_TYPES = { trade: 'Trade', signing: 'Signing', release: 'Release', grant: 'Plays', note: 'Note' };
// First & last plays: a team is given some (admin, on the Transactions page) and spends them in games. "Left" is worked out
// live — given (team.firstPlays / lastPlays) minus what the box scores mark as used — so fixing a box score fixes the count.
const intIn = (v) => Math.max(0, Math.min(99, Math.floor(Number(v) || 0)));
const grantedPlays = (tm) => ({ first: Math.max(0, tm?.firstPlays | 0), last: Math.max(0, tm?.lastPlays | 0) });
const usedInGame = (g, kind, teamId) => ((kind === 'first' ? g.firstUsed : g.lastUsed) || {})[teamId] | 0;
function usedPlays(db, teamId) {
  let first = 0, last = 0;
  for (const g of db.games) { first += usedInGame(g, 'first', teamId); last += usedInGame(g, 'last', teamId); }
  return { first, last };
}
const playsLeft = (db, teamId) => { const gr = grantedPlays(db.teams[teamId]), u = usedPlays(db, teamId); return { first: gr.first - u.first, last: gr.last - u.last }; };
const playWord = (kind, n) => `${n} ${kind} play${n === 1 ? '' : 's'}`;

// ---------- team staff & team-to-team trades ----------
function txLine(db, t) {
  const tm = db.teams[t.team], t2 = db.teams[t.team2];
  const names = (xs) => xs.map((n) => `<b>${esc(n)}</b>`).join(', ');
  let text = '';
  const bits = (f, l) => [f ? playWord('first', f) : '', l ? playWord('last', l) : ''].filter(Boolean);
  if (t.type === 'trade') {
    const give = [...(t.out || []).map((n) => `<b>${esc(n)}</b>`), ...bits(t.firstOut, t.lastOut)];
    const back = [...(t.in || []).map((n) => `<b>${esc(n)}</b>`), ...bits(t.firstIn, t.lastIn)];
    text = `${esc(tm?.name)} trade ${give.join(', ') || 'nothing'} to ${esc(t2?.name)}${back.length ? ` for ${back.join(', ')}` : ''}`;
  }
  else if (t.type === 'signing') text = `${esc(tm?.name)} sign ${names(t.in || [])}`;
  else if (t.type === 'release') text = `${esc(tm?.name)} release ${names(t.out || [])}`;
  else if (t.type === 'grant') { const parts = []; if (t.first) parts.push(playWord('first', t.first)); if (t.last) parts.push(playWord('last', t.last)); text = `${esc(tm?.name)} get ${parts.join(' and ') || 'nothing'}`; }
  else text = esc(t.note);
  if (t.reversed) text += ' <span class="muted">(reversed)</span>';
  return `<div class="tx"><span class="tag tx-${t.type}">${TX_TYPES[t.type]}</span><div><p>${text}</p>${t.note && t.type !== 'note' ? `<small class="muted">${esc(t.note)}</small>` : ''}</div><span class="tx-d">${esc(shortDate(t.date))}</span>
    <div class="tx-logos">${tm ? logo(tm, 26) : ''}${t2 ? logo(t2, 26) : ''}</div></div>`;
}
app.get('/transactions', (req, res) => {
  const db = load();
  const txs = [...(db.transactions || [])].sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);
  res.send(layout(req, 'Transactions', pageHead('2026–27 Season', 'Transactions', 'Trades, signings and releases. <a href="/trade-rules">Trade rules</a>') + `<div class="wrap">
    <div class="card">${txs.map((t) => txLine(db, t)).join('') || '<p class="muted">No transactions yet.</p>'}</div></div>`));
});

// ---------- patch notes (updates.js) ----------
app.get('/updates', (req, res) => {
  const list = [...updates.UPDATES].sort((a, b) => b.n - a.n);
  res.send(layout(req, 'Patch notes', pageHead('MFL website', 'Patch notes', 'Everything new on the site, newest first.') + `<div class="wrap">
    ${list.map((u, i) => `<article class="card prose upd" id="update-${esc(u.n)}">
      <h2>Update ${esc(u.n)}${i === 0 ? ' <span class="badge live">Latest</span>' : ''}</h2>
      <div class="upd-d">${esc(longDate(u.date))}</div>
      <h3>${esc(u.title)}</h3>
      <ul>${(u.items || []).map((s) => `<li>${updateItem(s)}</li>`).join('')}</ul>
    </article>`).join('') || '<p class="muted">No updates yet.</p>'}</div>`));
});

// ---------- about this site, and the files crawlers look for ----------
app.get('/about', (req, res) => {
  const host = new URL(SITE_URL).host;
  const contact = CONTACT_EMAIL
    ? `Questions about the site, from school staff, parents or players: email <a href="mailto:${esc(CONTACT_EMAIL)}">${esc(CONTACT_EMAIL)}</a>.`
    : 'Questions about the site, from school staff, parents or players, go to the league\'s commissioner.';
  res.send(layout(req, 'About this site', pageHead('MFL website', 'About this site', 'What the Metcalf Football League site is, and who runs it.') + `<div class="wrap"><article class="card prose">
    <h2>What it is</h2>
    <p>The Metcalf Football League (MFL) site is the home of our middle school flag football league. Every game is played at ${VENUE}. It's an independent, student-made fan site: it is <b>not affiliated with, run by, or endorsed by Thomas Metcalf School</b>.</p>
    <h2>What's on it</h2>
    <ul>
      <li><b>The league:</b> the schedule, scores and box scores, standings and playoffs, team pages and rosters, player stats, power rankings and the records book.</li>
      <li><b>Pick'em:</b> predict the games with free play coins.</li>
      <li><b>Cards:</b> collectible cards of the league's players, from packs you open with play coins.</li>
      <li><b>Extras and Career:</b> 3D Blitz (with live Head to Head against another player) and Modern Bowl, with the league's teams and players.</li>
    </ul>
    <h2>Play coins</h2>
    <p>Coins on this site are play coins. They're free, they have no money value, and they can't be bought, sold or cashed out. Nobody pays anything to use the site. <a href="/coins">Every way to earn coins</a>.</p>
    <h2>Where to find it</h2>
    <p>The league site lives at <b>${esc(host)}</b>.</p>
    <h2>Who runs it</h2>
    <p>The league's commissioner runs the site and keeps the scores, stats and rosters up to date. ${contact}</p>
  </article></div>`));
});
app.get('/robots.txt', (req, res) => {
  res.type('text').set('Cache-Control', 'public, max-age=3600').send(`User-agent: *\nAllow: /\nDisallow: /admin\n\nSitemap: ${SITE_URL}/sitemap.xml\n`);
});
// The main public pages (team pages included; player pages are reachable from them but not listed here).
app.get('/sitemap.xml', (req, res) => {
  const db = load();
  const paths = ['/', '/about', '/schedule', '/scores', '/history', '/stats/team', '/stats/players', '/stats/rankings', '/records', '/transactions', '/cards', '/midweek', '/analyst', '/updates', '/coins', '/pickem', '/pickem/rules', '/pickem/leaderboard', '/arcade', '/career',
    ...L.liveTeams(db).map((t) => `/teams/${t.id}`), ...(L.isFour(db) ? ['/playoffs', '/standings', '/archive'] : []), ...(db.bowls || []).map((b) => `/playoffs/${b.slug}`)];
  res.type('application/xml').set('Cache-Control', 'public, max-age=3600').send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${paths.map((p) => `<url><loc>${esc(SITE_URL + p)}</loc></url>`).join('\n')}\n</urlset>\n`);
});
app.get('/favicon.ico', (req, res) => res.redirect(301, '/static/mfl-logo.webp'));

// ---------- calendar ----------
app.get('/calendar.ics', (req, res) => {
  const db = load();
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//MFL//Schedule//EN', 'CALSCALE:GREGORIAN', 'X-WR-CALNAME:MFL Games', `X-WR-TIMEZONE:${TZ}`];
  for (const g of L.currentGames(db)) {
    if (!g.date) continue;
    const [h, mi] = (g.time || '12:35').split(':').map(Number);
    const start = `${g.date.replace(/-/g, '')}T${String(h).padStart(2, '0')}${String(mi).padStart(2, '0')}00`;
    const endM = h * 60 + mi + 30;
    const end = `${g.date.replace(/-/g, '')}T${String(Math.floor(endM / 60)).padStart(2, '0')}${String(endM % 60).padStart(2, '0')}00`;
    const a = db.teams[g.home], b = db.teams[g.away];
    const score = isFinal(g) ? ` (${a.abbr} ${scoreOf(g, 'home')}–${scoreOf(g, 'away')} ${b.abbr})` : g.status === 'postponed' ? ' (POSTPONED)' : '';
    lines.push('BEGIN:VEVENT', `UID:mfl-game-${g.id}@mfl`, `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, '').slice(0, 15)}Z`,
      `DTSTART;TZID=${TZ}:${start}`, `DTEND;TZID=${TZ}:${end}`,
      `SUMMARY:${gameLabel(db, g) ? gameLabel(db, g) + ': ' : ''}${a.name} vs ${b.name}${score}`, `LOCATION:${venueOf(g)}`, 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  res.set({ 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': 'inline; filename="mfl.ics"' }).send(lines.join('\r\n'));
});

// ---------- MVP, recaps, ratings, records, cards ----------
// Game MVP is decided automatically from the box score: TD 6, TD pass 4, INT 5, 2-point conversion 2, +3 for being on the winning team.
function gameMvp(db, g) {
  if (!isFinal(g)) return null;
  const A = freshRecap(db, g);
  if (A?.mvp) {
    const [team, pid] = A.mvp.split('|'), tm = db.teams[team], player = tm?.roster.find((x) => x.id === pid);
    if (player) return { team, name: player.name, tm, player, line: A.mvpWhy, ai: true };
  }
  if (!(g.events || []).length) return null;
  const pts = {};
  const bump = (team, name, k, v) => {
    if (!name) return;
    const id = team + '|' + name.toLowerCase();
    pts[id] = pts[id] || { team, name, score: 0, td: 0, pass: 0, int: 0, two: 0 };
    pts[id].score += v; pts[id][k]++;
  };
  for (const e of g.events) {
    if (e.type === 'TD') { bump(e.team, e.player, 'td', 6); bump(e.team, e.passer, 'pass', 4); if (twoGood(e)) bump(e.team, e.twoBy, 'two', 2); }
    else if (e.type === 'INT') bump(e.team, e.player, 'int', 5);
  }
  const w = winner(g);
  for (const p of Object.values(pts)) if (p.team === w) p.score += 3;
  const best = Object.values(pts).sort((a, b) => b.score - a.score || b.td - a.td)[0];
  if (!best) return null;
  const tm = db.teams[best.team];
  const line = [best.td && `${best.td} TD`, best.pass && `${best.pass} TD pass${best.pass > 1 ? 'es' : ''}`, best.int && `${best.int} INT`, best.two && `${best.two} 2-pt conversion${best.two > 1 ? 's' : ''}`].filter(Boolean).join(', ');
  return { ...best, tm, player: findPlayerByName(tm, best.name), line };
}
function mvpCounts(db) {
  const c = {};
  for (const g of db.games) {
    const m = gameMvp(db, g);
    if (m) c[m.team + '|' + m.name.toLowerCase()] = (c[m.team + '|' + m.name.toLowerCase()] || 0) + 1;
  }
  return c;
}

// A team name in a sentence: "the Pineapples", but "The Big Boys", "Nightmare Squad" and "M&M" as they are.
const theT = (n, cap) => (/^the /i.test(n) || !/s$/i.test(n) ? n : (cap ? "The " : "the ") + n);

// Plain-English recap written from the score and box score.
function recap(db, g) {
  if (!isFinal(g)) return '';
  const A = freshRecap(db, g);
  if (A) return A.text;
  const a = db.teams[g.home], b = db.teams[g.away], w = winner(g);
  const W = w ? db.teams[w] : null, L = w ? db.teams[w === a.id ? b.id : a.id] : null;
  if (wordScore(g) && W) { const bn = gameLabel(db, g) || (((db.archive && db.archive.bowls) || []).find((b) => b.slug === g.archBowl) || {}).name; return `${theT(W.name, 1)} beat ${theT(L.name)} ${scoreOf(g, w === a.id ? 'home' : 'away')} to ${scoreOf(g, w === a.id ? 'away' : 'home')}${bn ? ` in the ${bn}` : ''} at ${venueOf(g)}.`; }
  const hi = Math.max(g.homeScore, g.awayScore), lo = Math.min(g.homeScore, g.awayScore), margin = hi - lo;
  const lbl = gameLabel(db, g);
  const where = `${lbl ? `in the ${lbl === 'Exhibition' ? 'exhibition' : lbl}` : ''} at ${venueOf(g)}`.trim();
  const how = !W ? 'battled to a' : margin >= 21 ? 'rolled past' : margin >= 14 ? 'pulled away from' : lo === 0 ? 'shut out' : 'edged';
  const out = [];
  out.push(W ? `${theT(W.name, 1)} ${how} ${theT(L.name)} ${hi}–${lo} ${where}.` : `${theT(a.name, 1)} and ${theT(b.name)} ${how} ${hi}–${lo} tie ${where}.`);
  const evs = g.events || [];
  const tds = evs.filter((e) => e.type === 'TD'), ints = evs.filter((e) => e.type === 'INT');
  // Touchdowns, one sentence per team: "For the 12:35s, Liam Bair (2) and Bowen Ince scored, with Maddox Pedon throwing 2 TDs."
  const list = (xs) => (xs.length > 1 ? xs.slice(0, -1).join(', ') + ' and ' + xs.at(-1) : xs[0]);
  for (const tid of [w || g.home, w ? (w === g.home ? g.away : g.home) : g.away]) {
    const mine = tds.filter((e) => e.team === tid);
    if (!mine.length) continue;
    const sc = {}, th = {};
    for (const e of mine) { const k = e.player || 'Unknown'; sc[k] = (sc[k] || 0) + 1; if (e.passer) th[e.passer] = (th[e.passer] || 0) + 1; }
    const scorers = Object.entries(sc).sort((x, y) => y[1] - x[1]).map(([n, c]) => n + (c > 1 ? ` (${c})` : ''));
    const throwers = Object.entries(th).sort((x, y) => y[1] - x[1]).map(([n, c]) => `${n} throwing ${c > 1 ? c + ' TDs' : 'one'}`);
    out.push(`For ${theT(db.teams[tid]?.name || "")}, ${list(scorers)} found the end zone${throwers.length ? `, with ${list(throwers)}` : ''}.`);
  }
  const twos = tds.filter((e) => e.two);
  if (twos.length) { const good = twos.filter((e) => e.two === 'good').length; out.push(`Two-point tries: ${good} good${twos.length - good ? `, ${twos.length - good} failed` : ''}.`); }
  if (ints.length) out.push(`${ints.map((e) => (e.player || 'Someone') + (e.passer ? ` (picking off ${e.passer})` : '')).join(', ')} came up with ${ints.length > 1 ? `${ints.length} interceptions` : 'an interception'} on defense.`);
  const m = gameMvp(db, g);
  if (m) out.push(`${m.name} takes home MVP honors with ${m.line}.`);
  if (W && g.type !== 'exhibition') {
    const s = teamStats(db, W.id);
    out.push(`${theT(W.name, 1)} move to ${record(s)}${s.streak && +s.streak.slice(1) > 1 ? ` and have won ${s.streak.slice(1)} straight` : ''}.`);
  }
  return out.join(' ');
}

// Player power rating, 40-99 (used when the AI analyst isn't set up). It starts from
// the commissioner's scouting (tendencies, see scoutRating) and games nudge it: each team
// game gets a production score (TD 6, TD pass 4, INT 5, MVP 2, win 2; thrown INT -5,
// loss -2), averaged with recent games counting more (each older game 15% less). Box
// scores are incomplete, so the nudge is small and grows with games played.
// `until` lets us compare to the ratings before the last game.
const RECENT_DECAY = 0.85;
// The commissioner's starting rating for a player: their Overall slider (how good and
// impactful they are in a game, 40-99) when set; otherwise mostly their best skill
// tendency plus a little for their second-best.
const overallOf = (p) => (Number.isFinite(+p.tend?.ovr) ? Math.max(40, Math.min(99, Math.round(+p.tend.ovr))) : null);
function scoutRating(et, t, p) {
  if (overallOf(p) != null) return overallOf(p);
  const v = ['td', 'pass', 'int'].map((k) => et.player(t, p, k)).sort((a, b) => b - a);
  return Math.round(Math.max(40, Math.min(95, 40 + 0.45 * v[0] + 0.15 * v[1])));
}
function statRatings(db, until = null) {
  // Exhibitions count for player ratings.
  const games = db.games.filter((g) => isFinal(g) && (!until || g.date < until)).sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`));
  const mvpOf = new Map(games.map((g) => [g.id, gameMvp(db, g)]));
  const et = pk.effTend(db);
  const out = [];
  // In the 4-team league each player is listed once, on his current team, with his games for every team he played for
  // (the Pineapples/KTCS games too): stats are combined for the one season.
  const four = L.isFour(db);
  for (const t of four ? cards.cardTeams(db) : Object.values(db.teams)) {
    const teamGames = four ? games : games.filter((g) => g.home === t.id || g.away === t.id);
    for (const p of t.roster) {
      const sideOf = four ? new Map(teamGames.map((g) => [g.id, L.sideOf(db, g, p.id)])) : null;
      const side = (g) => (four ? sideOf.get(g.id) : t.id);
      const tg = teamGames.filter((g) => side(g) && !pk.isOut(g, side(g), p.id)); // games they actually played
      const gp = tg.length;
      const n = p.name.toLowerCase();
      const tot = { td: 0, pass: 0, int: 0, picked: 0, wins: 0, losses: 0, mvp: 0 };
      let wSum = 0, pSum = 0;
      tg.forEach((g, i) => {
        const me = side(g);
        const x = { td: 0, pass: 0, int: 0, picked: 0, mvp: 0 };
        for (const e of g.events || []) {
          if (e.team === me && (e.player || '').toLowerCase() === n) { if (e.type === 'TD') x.td++; else if (e.type === 'INT') x.int++; }
          if (e.type === 'TD' && e.team === me && (e.passer || '').toLowerCase() === n) x.pass++;
          if (e.type === 'INT' && e.team !== me && (e.passer || '').toLowerCase() === n) x.picked++; // threw the pick
        }
        const m = mvpOf.get(g.id);
        if (m && m.team === me && m.name.toLowerCase() === n) x.mvp = 1;
        const w = winner(g), win = w === me ? 1 : 0, loss = w && w !== me ? 1 : 0;
        const prod = 6 * x.td + 4 * x.pass + 5 * x.int + 2 * x.mvp + 2 * win - 5 * x.picked - 2 * loss;
        const weight = Math.pow(RECENT_DECAY, gp - 1 - i); // newest game = 1
        wSum += weight; pSum += weight * prod;
        for (const k in x) tot[k] += x[k];
        tot.wins += win; tot.losses += loss;
      });
      const perGame = wSum ? pSum / wSum : 0;
      const trust = gp / (gp + 4); // how much the stats count vs. the 60 starting point
      // Diminishing returns going up; going down is straight-line so bad games always hurt.
      const value = perGame >= 0 ? 55 * (1 - Math.exp(-perGame / 15)) - 10 : -10 + 1.5 * perGame;
      // Box scores are incomplete, so games only nudge the scouting rating.
      const base = scoutRating(et, t, p);
      const r = Math.round(Math.max(40, Math.min(99, base + 0.4 * trust * value)));
      out.push({ t, p, r, base, ...tot, gp });
    }
  }
  return out.sort((a, b) => b.r - a.r || b.td - a.td);
}
// When the AI analyst has run, its ratings (and one-line takes) replace the formula.
// `until` (the ratings before the last game) uses the AI's previous run.
function ratings(db, until = null) {
  const out = statRatings(db, until);
  const A = db.ai?.players;
  if (!A) return out;
  const src = until ? db.ai.prev : A;
  if (!src) return until ? ratings(db) : out;
  for (const x of out) {
    const a = src[x.t.id + '|' + x.p.id] || (L.isFour(db) ? Object.entries(src).find(([k]) => k.endsWith('|' + x.p.id))?.[1] : null);
    if (!a) continue;
    x.r = Math.max(40, Math.min(99, Math.round(a.r)));
    if (!until) x.ai = a.take;
  }
  return out.sort((a, b) => b.r - a.r || b.td - a.td);
}
const tier = (r) => (r >= 90 ? 'legend' : r >= 80 ? 'gold' : r >= 70 ? 'silver' : 'bronze');
const TIER_NAME = { legend: 'Legend', gold: 'Gold', silver: 'Silver', bronze: 'Bronze' };

function tradingCard(db, x, opts = {}) {
  const { t, p, r } = x;
  const tr = tier(r);
  const role = p.position || { qb: 'QB', def: 'DEF', skill: 'ATH' }[playerRole(db, t, p)];
  return `<a class="tcard ${tr}" href="${opts.link || `/players/${t.id}/${p.id}/card`}" style="--c:${esc(t.color)};--c2:${esc(t.color2)}">
    <div class="tc-shine"></div>
    <div class="tc-top"><div class="tc-r"><b>${r}</b><small>${esc(role)}</small></div>${logo(t, 30)}</div>
    <div class="tc-photo">${avatar(t, p, opts.big ? 200 : 140, 'xl')}</div>
    <div class="tc-name">${esc(p.name)}</div>
    <div class="tc-stats"><div><b>${x.td}</b><small>TD</small></div><div><b>${x.pass}</b><small>PASS</small></div><div><b>${x.int}</b><small>INT</small></div><div><b>${x.mvp}</b><small>MVP</small></div></div>
    <div class="tc-foot"><span>${TIER_NAME[tr]}</span><span>MFL 2026–27${p.number ? ' · #' + esc(p.number) : ''}</span></div>
  </a>`;
}

// ---------- AI analyst ----------
const hashOf = (x) => crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex').slice(0, 16);
const playLabel = (e) => (e.type === 'TD' ? 'touchdown' : e.type === 'INT' ? 'interception' : e.type === 'PEN' ? `penalty: ${penName(e.pen).toLowerCase()}` : STATS[e.type].label.toLowerCase());
const secondRole = (e) => (e.type === 'TD' ? 'thrown_by' : e.type === 'INT' ? 'thrown_by_opponent' : e.type === 'SACK' ? 'qb_sacked' : e.type === 'CATCH' ? 'thrown_by' : e.type === 'PBU' ? 'thrown_by_opponent' : 'other');
// How much of a game's box score was recorded: complete (default), incomplete or unknown.
const BOX_STATUS = { complete: 'Complete', incomplete: 'Incomplete', unknown: 'Unknown' };
const boxStatus = (g) => (BOX_STATUS[g.boxStatus] ? g.boxStatus : 'complete');
const boxNote = (g) => ({ incomplete: 'Box score is incomplete: some plays from this game were not recorded, so player stats may be missing.', unknown: 'Box score unknown: the plays from this game were not recorded, so no player stats count from it.' })[boxStatus(g)] || '';
function aiGame(db, g) {
  const w = winner(g);
  return {
    date: g.date, type: g.type === 'playoff' ? `playoff (${bowlName(db, g.bowl)})` : g.type,
    score: { [db.teams[g.home].name]: scoreOf(g, 'home'), [db.teams[g.away].name]: scoreOf(g, 'away') },
    winner: w ? db.teams[w].name : 'tie',
    plays_not_in_game_order: (g.events || []).map((e) => ({ team: db.teams[e.team]?.name, play: playLabel(e), player: e.player || 'unknown', ...(e.passer ? { [secondRole(e)]: e.passer } : {}), ...(e.type === 'TD' && e.two ? { two_point_try: e.two === 'good' ? `good${e.twoBy ? ' (' + e.twoBy + ')' : ''}, the TD was worth 8` : 'failed, the TD was worth 6' } : {}), ...(e.note ? { note: e.note } : {}) })),
    ...(g.notes ? { coach_notes: g.notes } : {}),
    ...(boxStatus(g) !== 'complete' ? { box_score: boxStatus(g) === 'unknown' ? 'unknown: plays were not recorded, do not read anything into missing stats' : 'incomplete: some plays are missing, stats undercount' } : {}),
    ...((g.out || []).length ? { did_not_play: g.out.map((k) => { const [tid, pid] = k.split('|'); return db.teams[tid]?.roster.find((p) => p.id === pid)?.name; }).filter(Boolean) } : {}),
  };
}
// Everything the rating depends on. previous_rating is added after hashing so a
// new run isn't triggered just because the last run changed it.
function aiRatingsInput(db) {
  const et = pk.effTend(db), base = statRatings(db);
  const games = db.games.filter(isFinal).sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`));
  return {
    teams: L.liveTeams(db).map((t) => { const s = teamStats(db, t.id); return { name: t.name, record: record(s), points_for: s.pf, points_against: s.pa, tendencies: { offense: et.team(t, 'off'), defense: et.team(t, 'def'), interceptions: et.team(t, 'int') } }; }),
    players: base.map((x) => {
      const s = playerStats(db, x.t, x.p);
      return {
        key: x.t.id + '|' + x.p.id, name: x.p.name, team: x.t.name, status: tagName(x.p.tag) || undefined, position: x.p.position || undefined,
        ...(x.p.bio ? { bio: x.p.bio.slice(0, 400) } : {}),
        tendencies: { scores_tds: et.player(x.t, x.p, 'td'), throws_tds: et.player(x.t, x.p, 'pass'), gets_ints: et.player(x.t, x.p, 'int') },
        totals: { games_played: x.gp, td: s.td, td_passes: s.ptd, ints: s.int, threw_ints: s.picked, ...(s.two ? { two_point_conversions: s.two } : {}), ...Object.fromEntries(Object.values(STATS).map((st) => [st.short.toLowerCase().replace(/ /g, '_'), s[st.key]])) },
        scouting_rating: x.base,
      };
    }),
    games: games.map((g) => aiGame(db, g)),
  };
}
function aiRecapInput(db, g) {
  return { game: aiGame(db, g), rosters: [g.home, g.away].map((id) => ({ team: db.teams[id].name, players: db.teams[id].roster.map((p) => ({ key: id + '|' + p.id, name: p.name })) })) };
}
function aiTeamInput(db, t) {
  const s = teamStats(db, t.id), rt = ratings(db).filter((x) => x.t.id === t.id);
  const next = db.games.filter((g) => (g.home === t.id || g.away === t.id) && g.status === 'scheduled' && g.date && g.date >= today()).sort((a, b) => a.date.localeCompare(b.date))[0];
  return {
    team: teamFull(t), record: record(s), points_for: s.pf, points_against: s.pa, streak: s.streak || null, captain: t.captain,
    roster: rt.map((x) => ({ name: x.p.name, status: tagName(x.p.tag) || undefined, position: x.p.position || undefined, rating: x.r, ...(x.ai ? { analyst_take: x.ai } : {}) })),
    games: db.games.filter((g) => isFinal(g) && (g.home === t.id || g.away === t.id)).sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`)).map((g) => aiGame(db, g)),
    next_game: next ? { date: next.date, opponent: db.teams[otherTeam(next, t.id)].name, type: next.type } : null,
  };
}
const RECAP_COOLDOWN = 30 * 60 * 1000;
const recapBusy = new Set();
// The play notes of one game for the coin review: every play with its index (the index playerpay.js looks up), the rosters.
function aiPayInput(db, g) {
  const team = (id) => db.teams[id] || { name: id, roster: [] };
  return { game: { date: g.date, home: team(g.home).name, away: team(g.away).name, score: `${team(g.home).name} ${g.homeScore}, ${team(g.away).name} ${g.awayScore}` },
    rosters: [g.home, g.away].map((id) => ({ team: team(id).name, players: team(id).roster.map((p) => p.name) })),
    plays: (g.events || []).map((e, i) => ({ i, type: e.type, team: team(e.team).name, player: e.player || '', passer: e.passer || '', note: String(e.note || '').slice(0, 300) })) };
}
async function genPayReview(id, inp, h) {
  const out = await ai.reviewPlays(inp);
  const db = load(), g = db.games.find((x) => x.id === id);
  if (!g) return;
  const ev = g.events || [], plays = {};
  for (const p of out.plays || []) {
    const e = ev[p.i];
    if (e && (e.type === 'CATCH' || e.type === 'PLAY') && Number.isFinite(p.coins)) plays[p.i] = Math.max(25000, Math.min(100000, Math.round(p.coins / 1000) * 1000));
  }
  // bonuses: only players really in this game (exact roster name), capped per bonus and per game
  const names = new Map();
  for (const tid of [g.home, g.away]) for (const p of (db.teams[tid] || { roster: [] }).roster) names.set(p.name.trim().toLowerCase(), { name: p.name, team: tid });
  const bonus = []; let total = 0;
  for (const b of out.bonus || []) {
    const who = names.get(String(b.player || '').trim().toLowerCase());
    if (!who || !Number.isFinite(b.coins) || b.coins <= 0) continue;
    const c = Math.min(50000, Math.round(b.coins / 1000) * 1000), room = 300000 - total;
    if (c <= 0 || room <= 0) continue;
    bonus.push({ player: who.name, team: who.team, coins: Math.min(c, room), why: String(b.why || '').slice(0, 90), i: Number.isInteger(b.i) ? b.i : null }); total += Math.min(c, room);
  }
  g.aiPay = { hash: h, at: new Date().toISOString(), plays, bonus, why: Object.fromEntries((out.plays || []).filter((p) => plays[p.i] > 25000).map((p) => [p.i, String(p.why || '').slice(0, 90)])) };
  await save();
  console.log(`pay review: game ${id}: ${Object.keys(plays).length} rated plays, ${bonus.length} bonuses (${total})`);
}
async function genGameRecap(id) {
  if (recapBusy.has(id)) return;
  recapBusy.add(id);
  try {
    const db = load(), g = db.games.find((x) => x.id === id);
    if (!g) return;
    const inp = aiRecapInput(db, g);
    const out = await ai.writeRecap(inp);
    const g2 = load().games.find((x) => x.id === id);
    if (!g2) return;
    const valid = inp.rosters.some((r) => r.players.some((p) => p.key === out.mvp_key));
    g2.aiRecap = { hash: recapHash(inp), text: String(out.recap || ''), story: (out.story || []).map(String).filter(Boolean).slice(0, 14), mvp: valid ? out.mvp_key : null, mvpWhy: String(out.mvp_reason || '').slice(0, 120), at: new Date().toISOString(), rewrittenAt: g2.aiRecap?.rewrittenAt };
    await save();
  } finally { recapBusy.delete(id); }
}
// Anyone can ask the AI for a fresh take on a game's recap, once every 30 minutes per game.
app.post('/games/:id/recap', async (req, res) => {
  const db = load();
  const g = db.games.find((x) => x.id === req.params.id);
  if (!g || !isFinal(g)) return res.redirect('/');
  const back = (q) => res.redirect(`/games/${g.id}${q ? '?' + q : ''}#recap`);
  if (!ai.apiKey()) return back('ai=off');
  if (Date.now() - Date.parse(g.aiRecap?.rewrittenAt || 0) < RECAP_COOLDOWN) return back('ai=wait');
  try {
    await genGameRecap(g.id);
    const g2 = load().games.find((x) => x.id === g.id);
    if (g2?.aiRecap) { g2.aiRecap.rewrittenAt = new Date().toISOString(); await save(); }
    back('');
  } catch (e) { console.error('Game recap:', e); back('ai=err'); }
});
const TEAM_COOLDOWN = 5 * 60 * 1000;
const teamBusy = new Set();
async function genTeamRecap(id) {
  if (teamBusy.has(id)) return;
  teamBusy.add(id);
  try {
    let db = load();
    const inp = aiTeamInput(db, db.teams[id]);
    const out = await ai.writeTeamRecap(inp);
    db = load();
    (db.teamRecaps = db.teamRecaps || {})[id] = { hash: hashOf(inp), text: String(out.recap || ''), at: new Date().toISOString() };
    await save();
  } finally { teamBusy.delete(id); }
}
const RECAP_FORMAT = 3; // bump to rewrite every recap
const recapHash = (inp) => hashOf({ ...inp, format: RECAP_FORMAT });
function freshRecap(db, g) {
  const A = g.aiRecap;
  return A && A.hash === recapHash(aiRecapInput(db, g)) ? A : null;
}

const aiState = { running: false, again: false, timer: null, lastRun: null, lastError: null };
function scheduleAI(delay = 4000) {
  if (!ai.apiKey()) return;
  clearTimeout(aiState.timer);
  aiState.timer = setTimeout(runAI, delay);
}
async function runAI() {
  if (aiState.running) { aiState.again = true; return; }
  aiState.running = true;
  try {
    await refresh({ fresh: true });
    let db = load();
    // 1. A recap and MVP for each final game whose plays changed.
    for (const id of db.games.filter(isFinal).map((g) => g.id)) {
      db = load();
      const g = db.games.find((x) => x.id === id);
      if (!g || freshRecap(db, g)) continue;
      await genGameRecap(id);
    }
    // 1b. The coin review of each final game's play notes (rated notable catches/plays, bonuses; playerpay.js pays from it), redone
    // only when that game's plays or notes change. A first run backfills every past game.
    for (const id of db.games.filter(isFinal).map((g) => g.id)) {
      db = load();
      const g = db.games.find((x) => x.id === id);
      if (!g || !(g.events || []).length) continue;
      const inp = aiPayInput(db, g), h = hashOf({ v: 1, inp });
      if (g.aiPay && g.aiPay.hash === h) continue;
      try { await genPayReview(id, inp, h); } catch (e) { console.error('pay review failed', id, e && e.message); }
    }
    // 2. Ratings for the whole league (after recaps, since the MVPs feed into them), only when something they depend on changed.
    db = load();
    const input = aiRatingsInput(db), h = hashOf(input);
    if (db.ai?.hash !== h) {
      const out = await ai.rateLeague(input);
      db = load();
      const keys = new Set(input.players.map((p) => p.key));
      const players = {};
      const scout = Object.fromEntries(input.players.map((p) => [p.key, p.scouting_rating]));
      for (const p of out.players || []) {
        if (!keys.has(p.key) || !Number.isFinite(p.rating)) continue;
        const b = scout[p.key], r = Math.max(b - 12, Math.min(b + 12, Math.round(p.rating))); // stay near the commissioner's scouting
        players[p.key] = { r: Math.max(40, Math.min(99, r)), take: String(p.take || '').slice(0, 200) };
      }
      const gamesKey = db.games.filter(isFinal).map((g) => g.id).sort().join(',');
      // "Previous" ratings (for the arrows) move forward only when a new game is in.
      // (v2 ratings are anchored to scouting; arrows don't compare against the old v1 ones.)
      const prev = db.ai?.v !== 2 ? null : db.ai.gamesKey !== gamesKey ? db.ai.players : db.ai.prev || null;
      db.ai = { v: 2, hash: h, at: new Date().toISOString(), model: ai.MODEL, summary: String(out.summary || ''), players, prev, gamesKey };
      await save();
    }
    // 3. Team summaries, when anything they cover changed.
    for (const id of Object.keys(load().teams)) {
      db = load();
      if (db.teamRecaps?.[id]?.hash !== hashOf(aiTeamInput(db, db.teams[id]))) await genTeamRecap(id);
    }
    // 4. Pre-game previews for the next few games.
    for (const g of upcomingForPreview(load())) {
      db = load();
      const inp = aiPreviewInput(db, g), hh = hashOf(inp);
      if (g.aiPreview?.hash === hh) continue;
      const out = await ai.writePreview(inp);
      const g2 = load().games.find((x) => x.id === g.id);
      if (!g2) continue;
      const keys = new Set(inp.teams.flatMap((t) => t.roster.filter((p) => !p.ruled_out).map((p) => p.key))); // never a player who's out
      g2.aiPreview = { hash: hh, text: String(out.preview || ''), ph: Math.max(0, out.predicted_home | 0), pa: Math.max(0, out.predicted_away | 0), watch: keys.has(out.watch_key) ? out.watch_key : null, why: String(out.watch_reason || '').slice(0, 160), at: new Date().toISOString() };
      await save();
    }
    // 4b. The pregame show for a bowl that's being hyped.
    { db = load(); const h = hypeBowl(db);
      if (h && h.g.status === 'scheduled') {
        const inp = { ...aiPreviewInput(db, h.g), bowl: { name: h.b.name, theme: h.th.tag } }, hh = hashOf(inp);
        if (h.g.aiBowlShow?.hash !== hh) {
          const out = await ai.writeBowlShow(inp);
          const g2 = load().games.find((x) => x.id === h.g.id);
          if (g2) {
            g2.aiBowlShow = { hash: hh, headline: String(out.headline || '').slice(0, 120), intro: String(out.intro || ''), sections: (out.sections || []).slice(0, 6).map((x) => ({ title: String(x.title || ''), body: String(x.body || '') })), ph: Math.max(0, out.predicted_home | 0), pa: Math.max(0, out.predicted_away | 0), call: String(out.call || '').slice(0, 240), at: new Date().toISOString() };
            await save();
          }
        }
      } }
    // 5. Scouting reports, for players whose numbers changed.
    for (const [tid, pid] of Object.values(load().teams).flatMap((t) => t.roster.map((p) => [t.id, p.id]))) {
      db = load();
      const t = db.teams[tid], p = t?.roster.find((x) => x.id === pid);
      if (!p) continue;
      const inp = aiScoutInput(db, t, p), hh = hashOf(inp);
      if (p.aiScout?.hash === hh) continue;
      const out = await ai.writeScouting(inp);
      const p2 = load().teams[tid]?.roster.find((x) => x.id === pid);
      if (!p2) continue;
      p2.aiScout = { hash: hh, report: String(out.report || ''), strengths: (out.strengths || []).slice(0, 4).map(String), grow: (out.grow || []).slice(0, 2).map(String), comparison: String(out.comparison || ''), at: new Date().toISOString() };
      await save();
    }
    // 6. The Midweek Recap, on Wednesdays.
    if (midweekDue(load())) await genMidweek(midweekDue(load()));
    aiState.lastError = null;
  } catch (e) {
    aiState.lastError = ai.describeError(e);
    console.error('AI analyst:', e);
  } finally {
    aiState.lastRun = new Date().toISOString();
    aiState.running = false;
    if (aiState.again) { aiState.again = false; scheduleAI(1000); }
  }
}

// ---------- more AI: previews, scouting, Midweek Recap, Ask the Analyst ----------
function rosterForAI(db, t, g) {
  const rt = Object.fromEntries(ratings(db).filter((x) => x.t.id === t.id).map((x) => [x.p.id, x]));
  return t.roster.map((p) => ({ key: t.id + '|' + p.id, name: p.name, rating: rt[p.id]?.r, ...(rt[p.id]?.ai ? { analyst_take: rt[p.id].ai } : {}), ...(p.position ? { position: p.position } : {}), ...(g && pk.isOut(g, t.id, p.id) ? { ruled_out: true } : {}) }));
}
function upcomingForPreview(db) {
  const t = today();
  return db.games.filter((g) => g.status === 'scheduled' && g.date && g.date >= t && g.date <= addDays(t, 7)).sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`)).slice(0, 3);
}
function aiPreviewInput(db, g) {
  const open = pk.isOpen(db, g, TZ), m = open ? pk.markets(db, g) : null;
  const finals = db.games.filter(isFinal).sort((a, b) => `${b.date} ${b.time}`.localeCompare(`${a.date} ${a.time}`)).slice(0, 4);
  return {
    game: { date: g.date, home_key: g.home, away_key: g.away, type: g.type === 'playoff' ? `playoff (${bowlName(db, g.bowl)})` : g.type },
    teams: [g.home, g.away].map((id) => { const t = db.teams[id], st = teamStats(db, id); return { key: id, name: t.name, record: record(st), points_for: st.pf, points_against: st.pa, streak: st.streak || null, roster: rosterForAI(db, t, g) }; }),
    recent_games: finals.map((x) => aiGame(db, x)),
    ...(m ? { pickem_odds: { [db.teams[g.home].name]: Math.round((m.byKey[`ml:${g.home}`]?.p || 0) * 100) + '% to win', [db.teams[g.away].name]: Math.round((m.byKey[`ml:${g.away}`]?.p || 0) * 100) + '% to win' } } : {}),
  };
}
function aiScoutInput(db, t, p) {
  const et = pk.effTend(db), x = ratings(db).find((y) => y.t.id === t.id && y.p.id === p.id), s = playerStats(db, t, p);
  return {
    name: p.name, team: teamFull(t), status: tagName(p.tag) || undefined, position: p.position || undefined, number: p.number || undefined, bio: p.bio || undefined,
    power_rating: x?.r, scouting_rating: x?.base, analyst_take: x?.ai,
    tendencies: { scores_tds: et.player(t, p, 'td'), throws_tds: et.player(t, p, 'pass'), gets_ints: et.player(t, p, 'int') },
    totals: { games: s.log.length, td: s.td, td_passes: s.ptd, ints: s.int, threw_ints: s.picked, ...(s.two ? { two_point_conversions: s.two } : {}), ...Object.fromEntries(Object.values(STATS).map((st) => [st.short.toLowerCase().replace(/ /g, '_'), s[st.key]])) },
    achievements: badges.playerBadges(db, t, p, (g) => mvpKeyOf(db, g)).map((b) => b[2]),
  };
}

// Midweek Recap: every Wednesday (from 7am league time), covering the week since last Wednesday.
function midweekDue(db) {
  const now = pk.nowLocal(TZ), d = now.slice(0, 10);
  if (new Date(d + 'T12:00:00Z').getUTCDay() !== 3 || now.slice(11) < '07:00') return null;
  return (db.midweek || []).some((x) => x.date === d) ? null : d;
}
async function genMidweek(date) {
  let db = load();
  const from = addDays(date, -7);
  const inWin = (ds) => ds > from && ds <= date;
  const now = ratings(db);
  const prevSnap = (db.midweek || []).at(-1)?.snapshot || null;
  const movers = prevSnap ? now.map((x) => ({ name: x.p.name, team: x.t.name, now: x.r, before: prevSnap[x.t.id + '|' + x.p.id] })).filter((x) => x.before != null && x.now !== x.before).sort((a, b) => Math.abs(b.now - b.before) - Math.abs(a.now - a.before)).slice(0, 6) : [];
  const users = await listDocs('users/');
  const board = await leaderboard(db);
  const pickem = board.map((u) => { const bets = u.bets.filter((b) => b.status !== 'pending' && inWin(localDay(b.placed))); return { user: '@' + u.name, won: bets.filter((b) => b.status === 'won').length, lost: bets.filter((b) => b.status === 'lost').length, profit: bets.reduce((s, b) => s + betProfit(b), 0) }; }).filter((u) => u.won + u.lost).sort((a, b) => b.profit - a.profit).slice(0, 5);
  const bigWins = board.flatMap((u) => u.bets.filter((b) => b.status === 'won' && inWin(localDay(b.placed))).map((b) => ({ user: '@' + u.name, payout: b.payout, picks: b.legs.map((l) => l.label) }))).sort((a, b) => b.payout - a.payout).slice(0, 3);
  const pulls = users.flatMap((u) => (u.packs || []).filter((p) => inWin(localDay(p.at))).flatMap((p) => p.cards.map((id) => ({ user: '@' + u.name, c: cards.cardInfo(db, id) })))).filter((x) => x.c && cards.RARITY_ORDER.indexOf(x.c.rarity) >= 2).map((x) => ({ user: x.user, card: `${x.c.p.name} ${x.c.label} (${x.c.rarityName})` })).slice(0, 8);
  const st = sv.survivorState(db, users, TZ);
  const input = {
    covering: { from_after: from, through: date },
    games: db.games.filter((g) => isFinal(g) && inWin(g.date)).sort((a, b) => a.date.localeCompare(b.date)).map((g) => aiGame(db, g)),
    standings: L.liveTeams(db).map((t) => ({ team: t.name, record: record(teamStats(db, t.id)) })),
    power_rankings_top10: now.slice(0, 10).map((x) => ({ name: x.p.name, team: x.t.name, rating: x.r })),
    rating_movers: movers,
    pickem_top: pickem, pickem_biggest_wins: bigWins, card_pulls: pulls,
    survivor: { round: st.round.n, alive: st.round.alive.length, champions: st.finished.map((f) => f.winner).filter(Boolean).map((n) => '@' + n) },
    upcoming: upcomingForPreview(db).map((g) => ({ date: g.date, matchup: matchName(db, g), ai_prediction: g.aiPreview ? `${g.aiPreview.ph}-${g.aiPreview.pa}` : null })),
  };
  const out = await ai.writeMidweek(input);
  db = load();
  db.midweek = (db.midweek || []).filter((x) => x.date !== date);
  db.midweek.push({ date, from, headline: String(out.headline || 'The Midweek Recap'), intro: String(out.intro || ''), sections: (out.sections || []).slice(0, 8).map((x) => ({ title: String(x.title), body: String(x.body) })), at: new Date().toISOString(), snapshot: Object.fromEntries(now.map((x) => [x.t.id + '|' + x.p.id, x.r])) });
  db.midweek.sort((a, b) => a.date.localeCompare(b.date));
  await save();
}
// Check for a due Midweek Recap every 15 minutes.
setInterval(() => { try { if (ai.apiKey() && midweekDue(load())) scheduleAI(1000); } catch {} }, 15 * 60 * 1000).unref();

const midweekBody = (x) => `<article class="mw">${x.sections.map((s) => `<section><h3>${esc(s.title)}</h3><p>${esc(s.body).replace(/\n{2,}/g, '</p><p>').replace(/\n/g, '<br>')}</p></section>`).join('')}</article>`;
app.get(['/midweek', '/midweek/:date'], (req, res) => {
  const db = load();
  const all = [...(db.midweek || [])].reverse();
  const x = req.params.date ? all.find((m) => m.date === req.params.date) : all[0];
  if (req.params.date && !x) return res.status(404).send(layout(req, 'Not Found', pageHead('Midweek Recap', 'Issue not found')));
  res.send(layout(req, 'Midweek Recap', pageHead(`The Midweek Recap${x ? ' · ' + esc(longDate(x.date)) : ''}`, x ? x.headline : 'The Midweek Recap', x ? esc(x.intro) : 'A new issue drops every Wednesday, covering everything since the Wednesday before.') + `<div class="wrap home-grid">
    <div class="col">${x ? `<div class="card">${midweekBody(x)}<p class="muted sm">Written by the MFL's AI analyst · covering ${esc(shortDate(addDays(x.from, 1)))} to ${esc(shortDate(x.date))}</p></div>` : `<div class="card empty-pick">${icon('cal')}<h2>First issue coming Wednesday</h2><p class="muted">Check back then.</p></div>`}</div>
    <div class="col"><div class="card"><div class="card-h"><h2>Past issues</h2></div>${all.length ? `<ol class="lb">${all.map((m) => `<li><a href="/midweek/${m.date}"><b>${esc(shortDate(m.date))}</b></a><small>${esc(m.headline)}</small></li>`).join('')}</ol>` : '<p class="muted">None yet.</p>'}</div>
      <a class="card promo" href="/analyst"><div>${icon('star')}</div><div><b>Ask the Analyst</b><span>Got a question about the league? Ask our AI.</span></div>${icon('arrow')}</a></div>
  </div>`));
});

// Ask the Analyst: rate-limited so nobody can run up the bill.
const askLog = new Map(); let askDay = '', askToday = 0;
const ASK_EXAMPLES = ['Who is the best QB in the league?', 'Who wins the next game, and why?', 'Who should I pick in Survivor?', 'Who has been the most underrated player?', 'What should I pick in Pick\'em today?'];
function analystInput(db) {
  const next = pk.nextGame(db, TZ), m = next ? pk.markets(db, next) : null;
  return {
    today: today(),
    standings: L.liveTeams(db).map((t) => { const s = teamStats(db, t.id); return { team: teamFull(t), record: record(s), points_for: s.pf, points_against: s.pa, streak: s.streak || null }; }),
    power_rankings: ratings(db).map((x) => ({ name: x.p.name, team: x.t.name, rating: x.r, ...(x.ai ? { take: x.ai } : {}), td: x.td, td_passes: x.pass, ints: x.int, threw_ints: x.picked, mvps: x.mvp })),
    games: db.games.filter(isFinal).sort((a, b) => `${b.date} ${b.time}`.localeCompare(`${a.date} ${a.time}`)).slice(0, 20).map((g) => aiGame(db, g)),
    next_game: next ? { date: next.date, matchup: matchName(db, next), ai_preview: next.aiPreview?.text, pickem_win_chance: m ? { [db.teams[next.home].name]: Math.round((m.byKey[`ml:${next.home}`]?.p || 0) * 100) + '%', [db.teams[next.away].name]: Math.round((m.byKey[`ml:${next.away}`]?.p || 0) * 100) + '%' } : null, top_player_picks: m ? m.list.filter((x) => x.key.startsWith('ptd:')).sort((a, b) => b.p - a.p).slice(0, 6).map((x) => ({ pick: x.label, chance: Math.round(x.p * 100) + '%' })) : [] } : null,
  };
}
const analystPage = (req, q = '', a = '', err = '') => layout(req, 'Ask the Analyst', pageHead('MFL AI Analyst', 'Ask the Analyst', 'Ask anything about the MFL: players, teams, matchups, Pick\'em, Survivor.') + `<div class="wrap" style="max-width:860px">
  <form method="post" action="/analyst" class="card form ask"><label>Your question<textarea name="q" rows="3" maxlength="300" required placeholder="e.g. Who's the best defender in the league?">${esc(q)}</textarea></label>
    <div class="ask-ex">${ASK_EXAMPLES.map((x) => `<button type="button" class="chip" onclick="this.form.q.value=this.textContent">${esc(x)}</button>`).join('')}</div>
    <button class="btn" onclick="this.textContent='Thinking…'">${icon('star')} Ask</button>${ai.apiKey() ? '' : ' <span class="muted sm">The Analyst is not set up yet.</span>'}</form>
  ${err ? `<div class="card"><p class="err">${esc(err)}</p></div>` : ''}
  ${a ? `<div class="card ans"><div class="card-h"><h2>The Analyst</h2></div><p class="ans-q">"${esc(q)}"</p><p class="ans-a">${esc(a).replace(/\n/g, '<br>')}</p></div>` : ''}
</div>`);
app.get('/analyst', (req, res) => res.send(analystPage(req)));
app.post('/analyst', async (req, res) => {
  const q = String(req.body.q || '').trim().slice(0, 300);
  if (!q) return res.send(analystPage(req));
  if (!ai.apiKey()) return res.send(analystPage(req, q, '', 'The Analyst is not set up yet.'));
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  const day = today();
  if (askDay !== day) { askDay = day; askToday = 0; askLog.clear(); }
  const mine = (askLog.get(ip) || []).filter((t) => Date.now() - t < 24 * 3600 * 1000);
  if (mine.length && Date.now() - mine[mine.length - 1] < 15000) return res.send(analystPage(req, q, '', 'One question every 15 seconds. Try again in a moment.'));
  if (mine.length >= 25 || askToday >= 400) return res.send(analystPage(req, q, '', "That's enough questions for today. Come back tomorrow!"));
  askLog.set(ip, [...mine, Date.now()]); askToday++;
  try {
    const out = await ai.answerQuestion({ question: q, league: analystInput(load()) });
    res.send(analystPage(req, q, String(out.answer || '')));
  } catch (e) { console.error('Analyst:', e); res.send(analystPage(req, q, '', "The Analyst couldn't answer right now. Try again soon.")); }
});

// ---------- fan poll: who wins (before the game). The fan MVP vote after the game was removed Nov 11, 2026. ----------
const MVP_POLL_DAYS = 3;
function pollState(db, g) {
  const lock = `${g.date} ${pk.lockTime(g)}`, now = pk.nowLocal(TZ);
  return { winOpen: g.status === 'scheduled' && !!g.date && now < lock, mvpOpen: isFinal(g) && !!g.date && today() <= addDays(g.date, MVP_POLL_DAYS) };
}
function tally(g, kind) {
  const c = {};
  for (const v of Object.values(g.votes?.[kind] || {})) c[v] = (c[v] || 0) + 1;
  return Object.entries(c).sort((a, b) => b[1] - a[1]);
}
function fanMvp(db, g) {
  return null; // (the fan MVP vote is gone, Nov 11 2026: no Fan MVP box on recaps)
  const top = tally(g, 'mvp')[0];
  if (!top) return null;
  const [tid, pid] = top[0].split('|'), t = db.teams[tid], p = t?.roster.find((x) => x.id === pid);
  return p ? { t, p, votes: top[1] } : null;
}
function pollCard(db, g, req) {
  const st = pollState(db, g), me = currentUser(req), A = db.teams[g.home], B = db.teams[g.away];
  if (st.winOpen || (!isFinal(g) && Object.keys(g.votes?.win || {}).length)) {
    const t = tally(g, 'win'), n = t.reduce((s, x) => s + x[1], 0), mine = me && g.votes?.win?.[me];
    const pct = (id) => (n ? Math.round(((t.find((x) => x[0] === id)?.[1] || 0) / n) * 100) : 50);
    return `<div class="card poll" id="poll"><div class="card-h"><h2>Fan poll: who wins?</h2><span class="muted sm">${n} vote${n === 1 ? '' : 's'}</span></div>
      ${st.winOpen ? `<form method="post" action="/games/${g.id}/vote" class="poll-opts"><input type="hidden" name="kind" value="win">${[A, B].map((t) => `<button name="choice" value="${t.id}" class="poll-btn ${mine === t.id ? 'on' : ''}" style="--c:${esc(t.color)}">${logo(t, 28)} ${esc(t.name)}</button>`).join('')}</form>` : ''}
      <div class="winbar"><div style="width:${pct(A.id)}%;background:${esc(A.color)}"><span>${esc(A.abbr)} ${pct(A.id)}%</span></div><div style="width:${pct(B.id)}%;background:${esc(B.color)}"><span>${esc(B.abbr)} ${pct(B.id)}%</span></div></div>
      <p class="muted sm">${me ? (mine ? 'Your vote is in. You can change it until picks lock.' : 'Tap a team to vote.') : '<a href="/pickem/login">Log in</a> to vote.'}</p></div>`;
  }
  if (false && isFinal(g)) { // (the fan MVP vote is gone, Nov 11 2026)
    const t = tally(g, 'mvp'), n = t.reduce((s, x) => s + x[1], 0), mine = me && g.votes?.mvp?.[me];
    if (!st.mvpOpen && !n) return '';
    const name = (k) => { const [tid, pid] = k.split('|'); return db.teams[tid]?.roster.find((p) => p.id === pid); };
    const players = [g.home, g.away].flatMap((tid) => db.teams[tid].roster.filter((p) => !pk.isOut(g, tid, p.id)).map((p) => ({ t: db.teams[tid], p })));
    return `<div class="card poll" id="poll"><div class="card-h"><h2>Fan MVP vote</h2><span class="muted sm">${n} vote${n === 1 ? '' : 's'}${st.mvpOpen ? ` · open ${MVP_POLL_DAYS} days` : ' · closed'}</span></div>
      ${t.length ? `<div class="poll-res">${t.slice(0, 5).map(([k, v]) => { const p = name(k), tm = db.teams[k.split('|')[0]]; return p ? `<div class="pr-row"><span class="th">${avatar(tm, p, 28)} ${esc(p.name)}</span><div class="pr-bar"><i style="width:${Math.round((v / n) * 100)}%;background:${esc(tm.color)}"></i></div><b>${v}</b></div>` : ''; }).join('')}</div>` : ''}
      ${st.mvpOpen ? (me ? `<form method="post" action="/games/${g.id}/vote" class="form poll-mvp"><input type="hidden" name="kind" value="mvp"><select name="choice" required><option value="">Pick your MVP…</option>${players.map(({ t, p }) => `<option value="${t.id}|${p.id}" ${mine === t.id + '|' + p.id ? 'selected' : ''}>${esc(p.name)} (${esc(t.abbr)})</option>`).join('')}</select><button class="btn sm">Vote</button></form>` : '<p class="muted sm"><a href="/pickem/login">Log in</a> to vote.</p>') : ''}</div>`;
  }
  return '';
}
app.post('/games/:id/vote', async (req, res) => {
  const me = currentUser(req);
  const db = load();
  const g = db.games.find((x) => x.id === req.params.id);
  if (!g) return res.redirect('/');
  if (!me) return res.redirect(`/pickem/login?next=/games/${g.id}`);
  const st = pollState(db, g), kind = String(req.body.kind), choice = String(req.body.choice || '');
  const ok = kind === 'win' ? st.winOpen && [g.home, g.away].includes(choice)
    : false && kind === 'mvp' ? st.mvpOpen && [g.home, g.away].some((tid) => choice.startsWith(tid + '|') && db.teams[tid].roster.some((p) => choice === tid + '|' + p.id && !pk.isOut(g, tid, p.id))) : false;
  if (ok) { ((g.votes = g.votes || {})[kind] = g.votes[kind] || {})[me] = choice; await save(); }
  res.redirect(`/games/${g.id}#poll`);
});

app.get('/stats/rankings', (req, res) => {
  const db = load();
  const now = ratings(db);
  const lastGame = db.games.filter((g) => isFinal(g)).sort((a, b) => b.date.localeCompare(a.date))[0];
  const before = lastGame ? ratings(db, lastGame.date) : now;
  const prevRank = Object.fromEntries(before.map((x, i) => [x.t.id + '|' + x.p.id, i]));
  const byAI = !!db.ai?.players;
  res.send(layout(req, 'Power Rankings', pageHead('2026–27 Season', 'Power Rankings', byAI ? 'Every player rated 40–99 by our AI analyst, starting from scouting tendencies and updated from every game: stats, wins and losses, and the notes on each play.' : 'Every player rated 40–99, starting from the commissioner\'s scouting and nudged by every game: TDs, TD passes, INTs, MVPs and wins push it up; losses and getting picked off pull it down.') + `<div class="wrap">
    ${byAI && db.ai.summary ? `<div class="card ai-sum"><div class="card-h"><h2>${icon('star')} Analyst's take</h2><span class="muted sm">AI · updated ${esc(shortDate(localDay(db.ai.at)))}</span></div><p>${esc(db.ai.summary)}</p></div>` : ''}
    <div class="pr-top">${now.slice(0, 3).map((x) => tradingCard(db, x)).join('')}</div>
    <div class="card"><div class="scroll"><table class="tbl pr"><thead><tr><th>#</th><th></th><th class="l">Player</th><th class="l">Team</th><th>Rating</th><th>TD</th><th>Pass TD</th><th>INT</th><th>Picked</th><th>W-L</th><th>MVP</th></tr></thead><tbody>
    ${now.map((x, i) => { const pr = prevRank[x.t.id + '|' + x.p.id]; const mv = pr == null ? 0 : pr - i;
      return `<tr><td><b>${i + 1}</b></td><td class="mv ${mv > 0 ? 'up' : mv < 0 ? 'down' : ''}">${mv > 0 ? '▲' + mv : mv < 0 ? '▼' + -mv : '–'}</td><td class="l"><a class="plink" href="${playerUrl(x.t, x.p)}">${avatar(x.t, x.p, 30)}${esc(x.p.name)}</a></td><td class="l"><span class="th">${logo(x.t, 20)} ${esc(x.t.abbr)}</span></td><td><span class="rt ${tier(x.r)}" ${x.ai ? `title="${esc(x.ai)}"` : ''}>${x.r}</span></td><td>${x.td}</td><td>${x.pass}</td><td>${x.int}</td><td>${x.picked ? `<span class="down">${x.picked}</span>` : 0}</td><td>${x.wins}-${x.losses}</td><td>${x.mvp}</td></tr>`; }).join('')}
    </tbody></table></div><p class="muted sm">${byAI ? 'Rated by the MFL AI. Tap a player to see why.' : 'Includes every game, exhibitions too. Wins, TDs, TD passes, INTs and MVPs raise a rating; losses and throwing picks lower it.'} Arrows show movement since the last game.</p></div>
    <p><a class="btn ghost" href="/cards">${icon('star')} See every trading card</a></p>
  </div>`));
});

app.get('/cards', (req, res) => {
  const db = load();
  const all = ratings(db);
  res.send(layout(req, 'Trading Cards', pageHead('2026–27 Season', 'Trading Cards', 'Every MFL player. Ratings and stats update after every game. Tap a card to share it.') + `<div class="wrap">
    ${L.liveTeams(db).map((t) => `<div class="cards-team"><h2 class="th">${logo(t, 30)} ${esc(t.name)}</h2><div class="cards-grid">${all.filter((x) => x.t.id === t.id).map((x) => tradingCard(db, x)).join('')}</div></div>`).join('')}
  </div>`));
});

app.get('/players/:team/:pid/card', (req, res) => {
  const db = load();
  const x = ratings(db).find((y) => y.t.id === req.params.team && y.p.id === req.params.pid);
  if (!x) return res.redirect('/cards');
  const url = `/players/${x.t.id}/${x.p.id}/card`;
  res.send(layout(req, `${x.p.name} Card`, `<div class="wrap card-page">
    ${tradingCard(db, x, { big: true, link: playerUrl(x.t, x.p) })}
    <div class="card-side"><div class="kicker">${icon('star')} Trading card</div><h1>${esc(x.p.name)}</h1>
      <p class="muted">${TIER_NAME[tier(x.r)]} card · rated ${x.r} · ${esc(teamFull(x.t))}</p>
      <div class="actions"><button class="btn" type="button" onclick="mflShare('${url}','${esc(x.p.name).replace(/'/g, '')} MFL card')">Share card</button><a class="btn ghost" href="${playerUrl(x.t, x.p)}">Player page</a><a class="btn ghost" href="/cards">All cards</a></div>
      <p class="muted sm" id="shareMsg">Tip: screenshot the card to save it.</p></div>
  </div>${shareScript}`, { ticker: false }));
});

app.get('/records', (req, res) => {
  const db = load();
  const games = db.games.filter((g) => isFinal(g) && g.type !== 'exhibition' && !wordScore(g)); // word scores have no points
  const single = { td: [], pass: [], int: [] };
  for (const g of db.games.filter(isFinal)) {
    const per = {};
    for (const e of g.events || []) {
      const add = (name, k) => { if (!name) return; const id = e.team + '|' + name; per[id] = per[id] || { team: e.team, name, td: 0, pass: 0, int: 0 }; per[id][k]++; };
      if (e.type === 'TD') { add(e.player, 'td'); add(e.passer, 'pass'); } else if (e.type === 'INT') add(e.player, 'int');
    }
    for (const p of Object.values(per)) for (const k of ['td', 'pass', 'int']) if (p[k]) single[k].push({ ...p, n: p[k], g });
  }
  const top = (arr) => arr.sort((a, b) => b.n - a.n || a.g.date.localeCompare(b.g.date))[0];
  const season = ratings(db);
  const best = (k) => [...season].sort((a, b) => b[k] - a[k])[0];
  const teamPts = games.flatMap((g) => [{ t: db.teams[g.home], n: g.homeScore, g }, { t: db.teams[g.away], n: g.awayScore, g }]).sort((a, b) => b.n - a.n)[0];
  const margin = [...games].sort((a, b) => Math.abs(b.homeScore - b.awayScore) - Math.abs(a.homeScore - a.awayScore))[0];
  const combined = [...games].sort((a, b) => (b.homeScore + b.awayScore) - (a.homeScore + a.awayScore))[0];
  let run = { team: null, n: 0 }, longest = { team: null, n: 0 };
  for (const g of [...games].sort((a, b) => a.date.localeCompare(b.date))) { const w = winner(g); run = w && w === run.team ? { team: w, n: run.n + 1 } : { team: w, n: w ? 1 : 0 }; if (run.n > longest.n) longest = { ...run }; }
  const rec = (title, value, who, sub) => `<div class="card rec"><small>${title}</small><b>${value ?? '–'}</b><span>${who || 'Not set yet'}</span>${sub ? `<em>${sub}</em>` : ''}</div>`;
  const pl = (x) => (x ? `${esc(x.name || x.p.name)} · ${esc(db.teams[x.team || x.t.id].abbr)}` : '');
  const gl = (g) => (g ? `<a href="/games/${g.id}">${esc(shortDate(g.date))}</a>` : '');
  const sTd = top(single.td), sPass = top(single.pass), sInt = top(single.int);
  const bTd = best('td'), bPass = best('pass'), bInt = best('int'), bMvp = best('mvp');
  res.send(layout(req, 'Records Book', pageHead('All-time', 'Records Book', 'The best single-game and season marks in MFL history. Player records include exhibitions; team records count official games only.') + `<div class="wrap">
    <h2 class="sec-h">Single game: players</h2><div class="rec-grid">
      ${rec('Most TDs', sTd?.n, pl(sTd), gl(sTd?.g))}${rec('Most TD passes', sPass?.n, pl(sPass), gl(sPass?.g))}${rec('Most INTs', sInt?.n, pl(sInt), gl(sInt?.g))}</div>
    <h2 class="sec-h">Single game: teams</h2><div class="rec-grid">
      ${rec('Most points', teamPts?.n, teamPts ? esc(teamPts.t.name) : '', gl(teamPts?.g))}${rec('Biggest win', margin ? Math.abs(margin.homeScore - margin.awayScore) : null, margin && winner(margin) ? esc(db.teams[winner(margin)].name) : '', gl(margin))}${rec('Most combined points', combined ? combined.homeScore + combined.awayScore : null, combined ? `${combined.homeScore}–${combined.awayScore}` : '', gl(combined))}</div>
    <h2 class="sec-h">Season leaders</h2><div class="rec-grid">
      ${rec('TDs', bTd?.td || null, bTd?.td ? pl(bTd) : '')}${rec('TD passes', bPass?.pass || null, bPass?.pass ? pl(bPass) : '')}${rec('INTs', bInt?.int || null, bInt?.int ? pl(bInt) : '')}${rec('Game MVPs', bMvp?.mvp || null, bMvp?.mvp ? pl(bMvp) : '')}${rec('Longest win streak', longest.n || null, longest.team ? esc(db.teams[longest.team].name) : '')}${rec('Top power rating', season[0]?.r, pl(season[0]))}</div>
  </div>`));
});

const shareScript = `<script>function mflShare(path,title){const url=location.origin+path;if(navigator.share){navigator.share({title,url}).catch(()=>{});return}navigator.clipboard.writeText(url).then(()=>{const m=document.getElementById('shareMsg');if(m)m.textContent='Link copied! Paste it anywhere.';else alert('Link copied!')}).catch(()=>prompt('Copy this link:',url))}</script>`;

// ---------- pick'em: profiles, weekly board, daily bonus, sharing ----------
// Weeks run Monday-Sunday in league time.
function weekOf(ds) {
  const d = new Date(ds + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}
const localDay = (iso) => { const d = new Date(iso); return isNaN(d) ? today() : new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(d); };
const betProfit = (b) => (b.status === 'won' || b.status === 'cashed' ? b.payout - b.stake : b.status === 'lost' ? -b.stake : 0); // a cash-out: what it gave back minus what was played
function weekBoard(board, wk) {
  return board.map((u) => {
    const bets = u.bets.filter((b) => b.status !== 'pending' && weekOf(localDay(b.placed)) === wk);
    return { name: u.name, profit: bets.reduce((s, b) => s + betProfit(b), 0), won: bets.filter((b) => b.status === 'won').length, lost: bets.filter((b) => b.status === 'lost').length, n: bets.length };
  }).filter((u) => u.n).sort((a, b) => b.profit - a.profit || b.won - a.won);
}
// Picker of the Week: best profit in each finished week (needs to be positive).
function weeklyWinners(board) {
  const thisWeek = weekOf(today());
  const weeks = new Set(board.flatMap((u) => u.bets.map((b) => weekOf(localDay(b.placed)))));
  const out = [];
  for (const wk of [...weeks].filter((w) => w < thisWeek).sort()) {
    const top = weekBoard(board, wk)[0];
    if (top && top.profit > 0) out.push({ week: wk, name: top.name, profit: top.profit });
  }
  return out;
}
function profileStats(db, acct) {
  const settled = acct.bets.filter((b) => b.status === 'won' || b.status === 'lost');
  const singles = settled.filter((b) => b.legs.length === 1), parlays = settled.filter((b) => b.legs.length > 1);
  const rate = (xs) => (xs.length ? Math.round((xs.filter((b) => b.status === 'won').length / xs.length) * 100) : 0);
  const best = acct.bets.filter((b) => b.status === 'won').sort((a, b) => b.payout - a.payout)[0];
  let streak = 0, kind = '';
  for (const b of [...settled].reverse()) { if (!kind) kind = b.status; if (b.status !== kind) break; streak++; }
  const favs = {};
  for (const b of acct.bets) for (const l of b.legs) { const m = /^p[a-z_0-9]*:([^:]+):(.+)$/.exec(l.key); if (m) { const k = m[1] + '|' + m[2]; favs[k] = (favs[k] || 0) + 1; } }
  const favKey = Object.entries(favs).sort((a, b) => b[1] - a[1])[0];
  let fav = null;
  if (favKey) { const [tid, pid] = favKey[0].split('|'); const t = db.teams[tid]; const p = t?.roster.find((x) => x.id === pid); if (p) fav = { t, p, n: favKey[1] }; }
  return { settled: settled.length, winRate: rate(settled), singles: { n: singles.length, rate: rate(singles) }, parlays: { n: parlays.length, rate: rate(parlays) }, best, streak: streak ? `${kind === 'won' ? 'W' : 'L'}${streak}` : '–', fav, staked: acct.bets.reduce((s, b) => s + b.stake, 0) };
}

// Daily bonus: 50 coins, +10 for each day in a row (up to +50), once per day.
const DAILY_BASE = 50;
function dailyInfo(user) {
  const days = new Set((user.bonuses || []).filter((b) => b.reason === 'Daily').map((b) => b.day));
  const t = today();
  let streak = 0;
  for (let d = addDays(t, -1); days.has(d); d = addDays(d, -1)) streak++;
  return { claimed: days.has(t), streak, amount: DAILY_BASE + 10 * Math.min(streak, 5) };
}
function dailyCard(user) {
  if (!user) return '';
  const d = dailyInfo(user);
  if (d.claimed) return `<div class="card daily done">${icon('coin')}<div><b>Daily bonus claimed</b><span>Come back tomorrow${d.streak + 1 > 1 ? ` to keep your ${d.streak + 1}-day streak` : ''}.</span></div></div>`;
  return `<form method="post" action="/pickem/daily" class="card daily">${icon('coin')}<div><b>Daily bonus: ${d.amount} coins</b><span>${d.streak ? `${d.streak}-day streak! ` : ''}Log in every day for up to ${DAILY_BASE + 50}.</span></div><button class="btn">Claim</button></form>`;
}
app.post('/pickem/daily', async (req, res) => {
  const name = currentUser(req);
  if (!name) return res.redirect('/pickem/login');
  const user = await getDoc(userKey(name), { fresh: true });
  if (user) {
    const d = dailyInfo(user);
    if (!d.claimed) {
      (user.bonuses = user.bonuses || []).push({ amount: d.amount, reason: 'Daily', day: today(), at: new Date().toISOString() });
      await putDoc(userKey(name), user);
    }
  }
  let back = '/pickem';
  try { const r = new URL(req.get('referer') || ''); if (r.pathname.startsWith('/pickem')) back = sitePath(r.pathname); } catch {} // the path only, on this site
  res.redirect(back);
});

const betLink = (owner, b) => `/pickem/ticket/${owner}/${b.id}`;
function shareBtn(owner, b) {
  return `<button type="button" class="tkt-share" onclick="mflShare('${betLink(owner, b)}','My MFL ${b.legs.length > 1 ? b.legs.length + '-pick combo' : 'pick'}')">${icon('arrow')} Share</button>`;
}

// The coins page module; it also builds the coin breakdown and history on every profile (earnH.coinProfile).
const earnH = {};
app.get('/pickem/u/:name', async (req, res, next) => {
  try {
    const db = load();
    const me = currentUser(req);
    const uname = String(req.params.name).toLowerCase();
    const user = pk.validName(uname) ? await getDoc(userKey(uname)) : null;
    if (!user) return res.status(404).send(layout(req, 'Not Found', pageHead("Pick'em", 'Player not found')));
    const board = await leaderboard(db);
    const acct = board.find((u) => u.name === uname);
    const st = profileStats(db, acct);
    const rank = board.findIndex((u) => u.name === uname) + 1;
    const botw = weeklyWinners(board).filter((w) => w.name === uname);
    const ubadges = badges.userBadges({ db, acct, user, weeklyWins: botw.length, survivorWins: acct.points.survivor / sv.PRIZE, fantasy: acct.points.fan });
    const mine = me === uname;
    const { user: viewer, acct: vAcct } = await loadAccount(db, me);
    const tile = (k, v, cls = '') => `<div class="card"><small>${k}</small><b class="${cls}">${v}</b></div>`;
    const canBail = mine && canBailout(user, acct);
    const coinSec = earnH.coinProfile ? await earnH.coinProfile(db, user, acct, mine) : '';
    res.send(layout(req, `@${uname}`, pickHead(viewer, vAcct) + `<div class="wrap">${pickNav(mine ? '/pickem/me' : '', me)}${mine ? cashToast(req, acct) : ''}
      <div class="prof card">
        <div class="prof-av">${esc(uname.slice(0, 2).toUpperCase())}</div>
        <div><h2>@${esc(uname)}</h2><p class="muted">#${rank} of ${board.length} · joined ${esc(shortDate(localDay(user.created)))}</p>
          <div class="badges">${botw.map((w) => `<span class="badge-b">${icon('star')} Picker of the Week · ${esc(shortDate(w.week))}</span>`).join('')}${st.winRate >= 60 && st.settled >= 5 ? '<span class="badge-b hot">🔥 Sharp</span>' : ''}${st.best && st.best.odds >= 10 ? '<span class="badge-b">💰 Long-shot hitter</span>' : ''}</div></div>
        <div class="prof-bal">${coins(acct.balance)}<small>coins</small></div>
        <div class="prof-acts"><a class="btn sm ghost" href="/pickem/collection/${esc(uname)}">${icon('star')} See their cards</a>${me && !mine ? `<a class="btn sm" href="/pickem/trade/${esc(uname)}">${icon('swap')} Offer a trade</a>` : ''}</div>
      </div>
      ${coinSec}
      ${ubadges.length ? `<div class="card"><div class="card-h"><h2>Achievements</h2><span class="muted sm">${ubadges.length} of ${badges.USER_BADGES.length}</span></div><div class="achv">${ubadges.map(([, e, n, d]) => `<div class="achv-b" title="${esc(d)}"><span>${e}</span><b>${esc(n)}</b><small>${esc(d)}</small></div>`).join('')}</div></div>` : ''}
      ${mine ? dailyCard(user) : ''}
      ${mine ? playerCard(db, acct) : ''}
      ${canBail ? `<form method="post" action="/pickem/bailout" class="card bail"><div><b>Out of coins?</b><p class="muted">Get a ${pk.BAILOUT_COINS} coin bailout and keep playing.</p></div><button class="btn">Claim ${pk.BAILOUT_COINS} coins</button></form>` : ''}
      <div class="stats-row six">${tile('Lineup', coins(acct.points.fantasy))}${tile('Profit', signed(acct.profit), acct.profit >= 0 ? 'up' : 'down')}${tile('Record', `${acct.won}-${acct.lost}`)}${tile('Win rate', st.winRate + '%')}${tile('Streak', st.streak)}${tile('Singles', `${st.singles.rate}% <small>of ${st.singles.n}</small>`)}${tile('Combos', `${st.parlays.rate}% <small>of ${st.parlays.n}</small>`)}</div>
      ${mine ? `<details class="card pw-card" id="password" ${req.query.pw ? 'open' : ''}><summary><h2>Change password</h2>${icon('chev')}</summary>
        ${req.query.pw === 'ok' ? '<p class="toast">Password changed ✓</p>' : req.query.pw ? `<p class="err">${esc(req.query.pw)}</p>` : ''}
        <form method="post" action="/pickem/password" class="form pw-form">
          <label>Current password <small class="muted">(or your old 4-digit PIN)</small><input type="password" name="current" required maxlength="72" autocomplete="current-password"></label>
          <label>New password <small class="muted">(at least 6 characters)</small><input type="password" name="password" required minlength="6" maxlength="72" autocomplete="new-password"></label>
          <label>New password again<input type="password" name="again" required minlength="6" maxlength="72" autocomplete="new-password"></label>
          <button class="btn">Change password</button>
          <p class="muted sm">Forgot your current password? Ask the league admin to reset it.</p>
        </form></details>` : ''}
      <p class="muted sm">Pick points are just for bragging rights: every winning pick earns 10, plus 5 for each extra combo pick and more for long shots.</p>
      <div class="home-grid"><div class="col">
        <div class="card-h"><h2>Pick history</h2><span class="muted sm">${acct.bets.length} picks · ${st.staked.toLocaleString('en-US')} coins played</span></div>
        <div class="tkts">${[...acct.bets].reverse().map((b) => betCard(db, b, { owner: uname, cashout: mine && !user.noPicks })).join('') || '<div class="card"><p class="muted">No picks yet.</p></div>'}</div>
      </div><div class="col">
        ${st.best ? `<div class="card"><div class="card-h"><h2>${icon('fire')} Best hit</h2></div>${betCard(db, st.best, { owner: uname })}</div>` : ''}
        ${st.fav ? `<div class="card"><div class="card-h"><h2>Favorite player to pick</h2></div><a class="lead-top" href="${playerUrl(st.fav.t, st.fav.p)}" style="--a:${esc(st.fav.t.color)}">${avatar(st.fav.t, st.fav.p, 56)}<div><small>${logo(st.fav.t, 16)} ${esc(st.fav.t.name)}</small><b>${esc(st.fav.p.name)}</b></div><span>${st.fav.n}</span></a><p class="muted sm">Picks on this player</p></div>` : ''}
      </div></div>
    </div>${shareScript}${mine ? cashScript : ''}`));
  } catch (e) { next(e); }
});

// Public page for one bet, so people can share their parlays and others can tail them.
app.get('/pickem/ticket/:name/:id', async (req, res, next) => {
  try {
    const db = load();
    const uname = String(req.params.name).toLowerCase();
    const user = pk.validName(uname) ? await getDoc(userKey(uname)) : null;
    const bet = user && pk.account(db, user).bets.find((b) => b.id === req.params.id);
    if (!bet) return res.status(404).send(layout(req, 'Not Found', pageHead("Pick'em", 'Pick not found')));
    const me = currentUser(req);
    const { user: viewer, acct } = await loadAccount(db, me);
    const open = bet.legs.every((l) => pk.isOpen(db, db.games.find((g) => g.id === l.game), TZ));
    const legs = bet.legs.map((l) => { const g = db.games.find((x) => x.id === l.game); const m = g && pk.markets(db, g).byKey[l.key]; return m ? { game: g.id, key: l.key, label: m.label, odds: m.odds, match: matchName(db, g) } : null; });
    const canTail = open && legs.every(Boolean);
    res.send(layout(req, `@${uname}'s ${bet.legs.length > 1 ? 'combo' : 'pick'}`, pickHead(viewer, acct) + `<div class="wrap share-tkt">
      <div class="kicker">${icon('coin')} Shared pick</div><h1>@${esc(uname)}'s ${bet.legs.length > 1 ? `${bet.legs.length}-pick combo` : 'pick'}</h1>
      ${betCard(db, bet, { owner: uname })}
      ${canTail ? `<button type="button" class="combo btn tail" data-legs="${legsAttr(legs)}">${icon('coin')} Copy these picks (${oddsTxt(legs.reduce((x, l) => x * l.odds, 1))} now)</button>` : `<p class="muted">${bet.status === 'pending' ? 'Picks are closed for this game.' : bet.status === 'cashed' ? 'This pick was cashed out.' : 'This pick is settled.'} <a href="/pickem">See the next game →</a></p>`}
      <p><a href="/pickem/u/${esc(uname)}">See @${esc(uname)}'s profile →</a></p>
    </div>${canTail ? slip(viewer) : ''}${shareScript}`));
  } catch (e) { next(e); }
});

// ---------- admin ----------
const adminNav = (cur) => `<div class="seg admin-seg">${[['/admin', 'Games'], ['/admin/game/new', '+ New game'], ['/admin/players', 'Players'], ['/admin/teams', 'Teams'], ['/admin/gta', 'GTA logo'], ['/admin/transactions', 'Transactions'], ['/admin/pickem', "Pick'em"], ['/admin/arcade', 'Arcade'], ['/admin/looks', 'Looks &amp; builds'], ['/admin/moves', 'Moves'], ['/admin/ratings', 'Ratings'], ['/admin/basketball', 'Basketball'], ['/admin/tendencies', 'Tendencies'], ['/admin/bowls', 'Bowls'], ['/admin/ai', 'AI'], ['/admin/roles', 'Captains & reps'], ['/admin/league', 'League &amp; schedule'], ['/admin/security', 'PIN'], ['/admin/logout', 'Log out']].map(([h, n]) => `<a class="${cur === h ? 'on' : ''}" href="${h}">${n}</a>`).join('')}</div>`;
const savedMsg = (req) => (req.query.saved ? '<div class="toast">Saved ✓</div>' : '');

app.get('/admin/login', (req, res) => {
  res.send(layout(req, 'Admin Login', `<div class="wrap login"><form method="post" class="card form">
    <img src="/static/mfl-logo.webp" alt="" class="login-logo"><h2>Admin</h2>
    ${adminPasswordSet() ? '' : '<p class="muted sm">No admin password yet. Choose one (at least 8 characters).</p>'}
    ${req.query.bad ? `<p class="err">${adminPasswordSet() ? 'Wrong password.' : 'Use at least 8 characters.'}</p>` : ''}<label>Password<input type="password" name="password" autofocus required></label><button class="btn">${adminPasswordSet() ? 'Log in' : 'Set password'}</button></form></div>`, { ticker: false }));
});
app.post('/admin/login', async (req, res) => {
  const p = String(req.body.password || '');
  if (!adminPasswordSet()) {
    if (p.length < 8 || p.length > 72) return res.redirect('/admin/login?bad=1');
    Object.assign(adminAuth, pk.hashPin(p));
    require('fs').writeFileSync(AUTH_FILE, JSON.stringify(adminAuth));
  } else if (!adminPasswordOk(p)) return res.redirect('/admin/login?bad=1');
  setAdminCookie(req, res);
  await linkAdminAccount(req);
  res.redirect('/admin');
});
app.get('/admin/logout', async (req, res) => {
  const u = currentUser(req), db = load();
  if (u && db.adminAccounts && db.adminAccounts[u]) { delete db.adminAccounts[u]; await save(); } // off on every device of this account
  res.setHeader('Set-Cookie', ['mfl_admin=; Path=/; Max-Age=0', 'mfl_apin=; Path=/; Max-Age=0']); res.redirect('/');
});

// ---------- admin PIN ----------
const pinNext = (v) => (/^\/admin(\/[a-z0-9/_?=&.-]*)?$/i.test(String(v || '')) && !/^\/admin\/(pin|login|logout)/.test(v) ? v : '/admin');
const pinLockedUntil = () => { const f = load().adminPinFails; return f && f.until && Date.parse(f.until) > Date.now() ? Date.parse(f.until) : 0; };
const pinField = (name, label) => `<label>${label}<input class="pin-in" type="password" name="${name}" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" minlength="4" autocomplete="off" required></label>`;
function pinPage(req, err = '') {
  const set = !!adminPin(), until = pinLockedUntil();
  const next = pinNext(req.query.next || req.body?.next);
  const body = until
    ? `<p class="err">Too many wrong PINs. The admin panel is locked until ${esc(new Date(until).toLocaleTimeString('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' }))}.</p><p><a class="btn ghost" href="/admin/logout">Log out</a></p>`
    : `${set ? '<p class="muted sm">Enter your 4-digit admin PIN.</p>' : '<p class="muted sm">First time here: choose a 4-digit PIN. You will need it, as well as the password, every time you open the admin panel.</p>'}
      ${err ? `<p class="err">${esc(err)}</p>` : ''}
      <input type="hidden" name="next" value="${esc(next)}">
      ${pinField('pin', set ? 'PIN' : 'New PIN')}${set ? '' : pinField('pin2', 'Type it again')}
      <button class="btn">${set ? 'Unlock' : 'Set PIN'}</button>
      <p class="muted sm"><a href="/admin/logout">Log out</a></p>`;
  return layout(req, 'Admin PIN', `<div class="wrap login"><form method="post" action="/admin/pin" class="card form">
    <img src="/static/mfl-logo.webp" alt="" class="login-logo"><h2>${set ? 'Admin PIN' : 'Set a PIN'}</h2>${body}</form></div>`, { ticker: false });
}
app.get('/admin/pin', (req, res) => {
  if (!adminSession(req)) return res.redirect('/admin/login');
  if (pinUnlocked(req)) return res.redirect(pinNext(req.query.next));
  res.send(pinPage(req));
});
app.post('/admin/pin', async (req, res) => {
  if (!adminSession(req)) return res.redirect('/admin/login');
  const db = load(), pin = String(req.body.pin || ''), next = pinNext(req.body.next);
  if (pinLockedUntil()) return res.send(pinPage(req));
  if (!db.adminPin) {
    if (!/^\d{4}$/.test(pin)) return res.send(pinPage(req, 'The PIN is 4 digits.'));
    if (pin !== String(req.body.pin2 || '')) return res.send(pinPage(req, "The two PINs didn't match. Try again."));
    db.adminPin = { ...pk.hashPin(pin), at: new Date().toISOString() };
    delete db.adminPinFails;
    await save();
  } else if (!/^\d{4}$/.test(pin) || !pk.checkPin(db.adminPin, pin)) {
    const f = db.adminPinFails = { n: ((db.adminPinFails || {}).n || 0) + 1, last: new Date().toISOString() };
    if (f.n % PIN_TRIES === 0) f.until = new Date(Date.now() + PIN_LOCK).toISOString();
    await save();
    return res.send(pinPage(req, `Wrong PIN. ${PIN_TRIES - (f.n % PIN_TRIES)} tr${PIN_TRIES - (f.n % PIN_TRIES) === 1 ? 'y' : 'ies'} left before the panel locks for an hour.`));
  } else if (db.adminPinFails) { delete db.adminPinFails; await save(); }
  setPinCookie(req, res);
  await linkAdminAccount(req);
  res.redirect(next);
});
// Change the PIN (needs the current one). Every other unlocked browser is locked again.
app.post('/admin/pin/change', requireAdmin, async (req, res) => {
  const db = load(), cur = String(req.body.current || ''), pin = String(req.body.pin || '');
  const back = (m) => res.redirect('/admin/security?msg=' + encodeURIComponent(m));
  if (!pk.checkPin(db.adminPin, cur)) return back('Your current PIN was wrong.');
  if (!/^\d{4}$/.test(pin) || pin !== String(req.body.pin2 || '')) return back("The new PIN has to be 4 digits, typed the same twice.");
  db.adminPin = { ...pk.hashPin(pin), at: new Date().toISOString() };
  await save();
  setPinCookie(req, res);
  back('PIN changed.');
});
app.get('/admin/security', requireAdmin, (req, res) => {
  const p = adminPin(), f = load().adminPinFails;
  res.send(layout(req, 'Admin PIN', pageHead('Admin', 'PIN') + `<div class="wrap">${adminNav('/admin/security')}
    ${req.query.msg ? `<div class="toast">${esc(req.query.msg)}</div>` : ''}
    <div class="card"><div class="card-h"><h2>Admin PIN</h2></div>
      <p class="muted sm">Log in with the password once while signed in to your account and the admin panel shows up on every device signed in to that account; each device asks for this PIN, and again whenever the panel is opened after ${PIN_IDLE / 60000} minutes away. Log out of the admin panel to take it off all of that account's devices. ${PIN_TRIES} wrong PINs in a row lock it for an hour. PIN set ${esc(longDate(p.at.slice(0, 10)))}.${f && f.n ? ` <b>${f.n} wrong PIN${f.n === 1 ? '' : 's'}</b> since the last right one (latest ${esc(new Date(f.last).toLocaleString('en-US', { timeZone: TZ }))}).` : ''}</p>
      <form method="post" action="/admin/pin/change" class="form fgrid">
        ${pinField('current', 'Current PIN')}${pinField('pin', 'New PIN')}${pinField('pin2', 'New PIN again')}
        <button class="btn">Change PIN</button>
      </form>
      ${(() => { const acc = Object.entries(load().adminAccounts || {}).filter(([, a]) => a.gen === ADMIN_GEN).map(([n]) => '@' + esc(n)); return `<p class="muted sm">Accounts that see the admin panel on all their devices: ${acc.length ? acc.join(', ') : 'none yet (log in while signed in to your account)'}.</p>`; })()}</div></div>`, { ticker: false }));
});

// Scores a team flagged as disputed from the team panel (g.dispute). The commissioner fixes the game (or doesn't) and resolves it.
const disputeWhen = (iso) => new Date(iso).toLocaleString('en-US', { timeZone: TZ, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
function disputeBox(db, g, withLink = true) {
  const d = g.dispute;
  if (!d || !d.open) return '';
  const a = db.teams[g.home], b = db.teams[g.away], by = db.teams[d.team];
  return `<div class="card dispute"><div class="card-h"><h2>${icon('clock')} Disputed score</h2><span class="muted sm">${esc(disputeWhen(d.at))}</span></div>
    <p><b>${esc(a?.abbr)} ${g.homeScore ?? '–'}–${g.awayScore ?? '–'} ${esc(b?.abbr)}</b> · ${esc(shortDate(g.date))} · flagged by @${esc(d.by)}${by ? ` (${esc(by.name)})` : ''}${g.scoredBy ? `, scored by @${esc(g.scoredBy.name)}` : ''}</p>
    ${d.note ? `<p class="muted">&ldquo;${esc(d.note)}&rdquo;</p>` : ''}
    <div class="row" style="gap:8px;flex-wrap:wrap">${withLink ? `<a class="btn sm" href="/admin/game/${esc(g.id)}">Open the game</a>` : ''}<form method="post" action="/admin/game/${esc(g.id)}/dispute/resolve"><button class="btn sm ghost">Mark resolved</button></form></div></div>`;
}
// A captain or rep said a game wasn't played (from the score page). The commissioner postpones it, scores it, or dismisses
// the report (then the teams have to score it again).
function unplayedBox(db, g) {
  const a = db.teams[g.home], b = db.teams[g.away], u = g.unplayed;
  return `<div class="card dispute"><div class="card-h"><h2>${icon('clock')} Reported as not played</h2><span class="muted sm">${esc(disputeWhen(u.at))}</span></div>
    <p><b>${esc(a?.abbr)} vs ${esc(b?.abbr)}</b> · ${esc(shortDate(g.date))} · reported by @${esc(u.by)}. Postpone it or enter the score on the game, or dismiss this if it was played (the teams then have to score it).</p>
    <div class="row" style="gap:8px;flex-wrap:wrap"><a class="btn sm" href="/admin/game/${esc(g.id)}">Open the game</a><form method="post" action="/admin/game/${esc(g.id)}/unplayed/dismiss"><button class="btn sm ghost">Dismiss</button></form></div></div>`;
}
app.post('/admin/game/:id/unplayed/dismiss', requireAdmin, async (req, res) => {
  const db = load(), g = db.games.find((x) => x.id === req.params.id);
  if (g && g.unplayed && g.unplayed.open) { g.unplayed.open = false; g.unplayed.dismissedAt = new Date().toISOString(); await save(); }
  res.redirect('/admin?saved=1');
});
app.post('/admin/game/:id/dispute/resolve', requireAdmin, async (req, res) => {
  const db = load(), g = db.games.find((x) => x.id === req.params.id);
  if (g && g.dispute && g.dispute.open) { g.dispute.open = false; g.dispute.resolvedAt = new Date().toISOString(); await save(); }
  res.redirect(req.get('referer') && /\/admin\/game\//.test(req.get('referer')) ? `/admin/game/${req.params.id}?saved=1` : '/admin?saved=1');
});
app.get('/admin', requireAdmin, (req, res) => {
  const db = load();
  const t = today();
  const all = req.query.show === 'all';
  let games = [...db.games].sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999'));
  if (!all) games = games.filter((g) => !g.date || (g.date >= addDays(t, -14) && g.date <= addDays(t, 14)));
  // The game to enter next: today's, else the most recent one still missing a result, else the next one.
  const sorted = [...db.games].filter((g) => g.date).sort((a, b) => a.date.localeCompare(b.date));
  const focus = sorted.find((g) => g.date === t && g.status !== 'postponed') || [...sorted].reverse().find((g) => g.date < t && g.status === 'scheduled') || sorted.find((g) => g.date > t && g.status === 'scheduled');
  const fa = focus && db.teams[focus.home], fb = focus && db.teams[focus.away];
  const focusCard = focus ? `<a class="card admin-focus" href="/admin/game/${focus.id}" style="--a:${esc(fa.color)};--b:${esc(fb.color)}">
      <div><span class="kicker">${focus.date === t ? 'Today' : focus.date < t ? 'Needs a result' : 'Up next'}</span><b>${logo(fa, 34)} ${esc(fa.name)} <i>vs</i> ${esc(fb.name)} ${logo(fb, 34)}</b><small>${esc(longDate(focus.date))} · ${time12(focus.time)}${gameLabel(db, focus) ? ' · ' + esc(gameLabel(db, focus)) : ''}</small></div>
      <span class="btn">${isFinal(focus) ? 'Edit box score' : 'Enter result'} ${icon('arrow')}</span></a>` : '';
  const disputes = db.games.filter((g) => g.dispute && g.dispute.open).map((g) => disputeBox(db, g)).join('') + db.games.filter((g) => g.unplayed && g.unplayed.open && g.status !== 'postponed' && g.status !== 'final').map((g) => unplayedBox(db, g)).join('');
  res.send(layout(req, 'Admin', pageHead('Admin', 'Manage Games') + `<div class="wrap">${adminNav('/admin')}${savedMsg(req)}${disputes}${focusCard}
    <p class="muted">${all ? '<a href="/admin">Show only ±2 weeks</a>' : 'Showing games within 2 weeks of today · <a href="/admin?show=all">Show all</a>'}</p>
    <div class="card"><div class="scroll"><table class="tbl admin"><thead><tr><th class="l">Date</th><th class="l">Matchup</th><th>Type</th><th>Status</th><th>Score</th><th></th></tr></thead><tbody>
    ${games.map((g) => `<tr class="${g.date === t ? 'today' : ''}" onclick="if(!event.target.closest('a'))this.querySelector('a').click()"><td class="l">${esc(shortDate(g.date))}</td><td class="l">${esc(db.teams[g.home].abbr)} vs ${esc(db.teams[g.away].abbr)}</td><td>${esc(gameLabel(db, g) || 'Regular')}</td><td>${statusBadge(g)}</td><td>${isFinal(g) ? `${g.homeScore}–${g.awayScore}` : ''}</td><td class="r"><a class="btn sm ${!isFinal(g) && g.status !== 'postponed' && g.date && g.date <= t ? 'go' : ''}" href="/admin/game/${g.id}">${isFinal(g) ? 'Edit' : g.date && g.date <= t && g.status !== 'postponed' ? 'Enter result' : 'Edit'}</a></td></tr>`).join('')}
    </tbody></table></div></div>
    <div class="card"><div class="card-h"><h2>Backup</h2></div>
      <p class="muted sm">One file with all league data, Pick'em accounts and photos. Restoring replaces everything with the file's contents.</p>
      <p><a class="btn sm" href="/admin/backup.json">Download backup</a></p>
      <form id="restore"><input type="file" accept="application/json,.json" required> <button class="btn sm">Restore from file</button> <span class="muted sm" id="restoreMsg"></span></form>
    </div></div>
    <script>document.getElementById('restore').addEventListener('submit',async(e)=>{e.preventDefault();const f=e.target.querySelector('input').files[0],m=document.getElementById('restoreMsg');if(!f||!confirm('Replace ALL site data with this backup?'))return;m.textContent='Restoring…';try{const r=await fetch('/admin/restore',{method:'POST',headers:{'Content-Type':'application/json'},body:await f.text()});const d=await r.json();m.textContent=d.ok?'Restored: '+d.docs+' accounts, '+d.media+' photos.':d.error}catch(err){m.textContent='Restore failed.'}});</script>`, { ticker: false }));
});
app.get('/admin/ai', requireAdmin, (req, res) => {
  const db = load();
  const src = ai.keySource(), key = ai.apiKey();
  const recaps = db.games.filter((g) => isFinal(g) && freshRecap(db, g)).length, finals = db.games.filter(isFinal).length;
  res.send(layout(req, 'AI', pageHead('Admin', 'AI Analyst') + `<div class="wrap">${adminNav('/admin/ai')}${savedMsg(req)}
    <div class="card"><div class="card-h"><h2>What it does</h2><span class="muted sm">${ai.MODEL}</span></div>
      <p class="muted">After you save a game, a player, a trade or tendencies, the AI re-rates every player for the power rankings and trading cards, and writes the recap and picks the MVP for any game whose plays changed. It starts from the tendencies, then uses the box scores and reads the notes (a note like "tipped by Pedon" gives Pedon partial credit). Without a key, the site uses the built-in formula.</p></div>
    <div class="card"><div class="card-h"><h2>Status</h2></div>
      <p>${key ? `Key: <b>set</b> (${src === 'variable' ? 'from the ANTHROPIC_API_KEY variable' : 'saved here'}, ends in <code>${esc(key.slice(-4))}</code>)` : 'Key: <b>not set</b>'}</p>
      <p>Ratings: ${db.ai?.at ? `updated ${esc(new Date(db.ai.at).toLocaleString('en-US', { timeZone: TZ }))}` : 'not run yet'} · Recaps: ${recaps} of ${finals} final games</p>
      <p>${aiState.running ? '<b>Running now…</b>' : aiState.lastRun ? `Last run ${esc(new Date(aiState.lastRun).toLocaleString('en-US', { timeZone: TZ }))}` : ''}${aiState.lastError ? ` · <span class="err">${esc(aiState.lastError)}</span>` : ''}</p>
      <form method="post" action="/admin/ai/run" style="display:inline"><button class="btn sm" ${key ? '' : 'disabled'}>Run now</button></form>
      <form method="post" action="/admin/ai/midweek" style="display:inline"><button class="btn sm ghost" ${key ? '' : 'disabled'}>Write this week's Midweek Recap now</button></form>
    </div>
    ${src === 'variable' ? '' : `<div class="card"><div class="card-h"><h2>API key</h2></div>
      <form method="post" action="/admin/ai/key" class="form"><label>Anthropic API key<input name="key" type="password" autocomplete="off" placeholder="sk-ant-…"></label>
      <p class="muted sm">Stored only on the server, never in backups. Leave it blank and save to remove it.</p><button class="btn">Save key</button></form></div>`}
    ${tts.adminBlock(esc, req, db)}
  </div>`, { ticker: false }));
});
app.post('/admin/ai/key', requireAdmin, (req, res) => {
  const key = String(req.body.key || '').trim();
  if (key && !/^sk-ant-[A-Za-z0-9_-]{20,}$/.test(key)) return res.redirect('/admin/ai?err=1');
  ai.setApiKey(key || null);
  res.redirect('/admin/ai?saved=1');
});
app.post('/admin/ai/midweek', requireAdmin, async (req, res) => {
  // The issue for the most recent Wednesday (today if it's Wednesday).
  let d = today();
  while (new Date(d + 'T12:00:00Z').getUTCDay() !== 3) d = addDays(d, -1);
  try { await genMidweek(d); res.redirect('/midweek'); } catch (e) { aiState.lastError = ai.describeError(e); res.redirect('/admin/ai'); }
});
app.post('/admin/ai/run', requireAdmin, (req, res) => {
  const db = load();
  delete db.ai?.hash; // force a fresh rating run
  scheduleAI(100);
  res.redirect('/admin/ai?saved=1');
});

app.get('/admin/backup.json', requireAdmin, async (req, res, next) => {
  try {
    res.set('Content-Disposition', `attachment; filename="mfl-backup-${today()}.json"`).json(await exportAll());
  } catch (e) { next(e); }
});
app.post('/admin/restore', requireAdmin, express.json({ limit: '60mb' }), async (req, res) => {
  try { res.json({ ok: true, ...(await importAll(req.body)) }); } catch (e) { res.status(400).json({ ok: false, error: e.message }); }
});

// Player picker for the box score: that team's roster. A saved name that isn't on the
// roster anymore (traded, renamed) stays selectable so editing doesn't lose it.
function rosterSelect(tm, name, cur, placeholder) {
  const names = tm.roster.map((p) => p.name);
  const extra = cur && !names.some((n) => n.toLowerCase() === cur.toLowerCase()) ? [cur] : [];
  return `<select name="${name}" class="ev-sel ${cur ? '' : 'empty'}" onchange="this.classList.toggle('empty',!this.value)">
    <option value="">${esc(placeholder)}</option>
    ${[...names, ...extra].map((n) => `<option value="${esc(n)}" ${cur && n.toLowerCase() === cur.toLowerCase() ? 'selected' : ''}>${esc(n)}${extra.includes(n) ? ' (not on roster)' : ''}</option>`).join('')}
  </select>`;
}
// Short names and hints for the play builder.
const PLAY_TYPES = [
  ['TD', 'Touchdown', 'td', 'Who scored?'],
  ['INT', 'Interception', 'int', 'Who intercepted it?'],
  ...Object.entries(STATS).map(([k, st]) => [k, st.label, st.tag, st.who]),
];
function gameForm(db, g, isNew, scorer = false, opts = {}) { // scorer: the team panel (result, plays and who didn't play only); opts.back: its Back link
  const teams = L.liveTeams(db).concat(Object.values(db.teams).filter((t) => t.archived && (t.id === g.home || t.id === g.away)));
  const opt = (v, cur, label) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(label)}</option>`;
  const t1 = db.teams[g.home] || teams[0], t2 = db.teams[g.away] || teams[1];
  // Every play row posts all five fields so the arrays stay aligned in readGame.
  const evRow = (e) => {
    const tm = db.teams[e.team] || t1, opp = tm.id === t1.id ? t2 : t1;
    const type = EV_TYPES.includes(e.type) ? e.type : 'TD', st = STATS[type];
    const tag = type === 'TD' ? ['td', 'Touchdown'] : type === 'INT' ? ['int', 'Interception'] : [st.tag, st.label];
    const second = type === 'TD' ? rosterSelect(tm, 'ev_passer', e.passer, 'Thrown by (or a run)')
      : type === 'INT' ? rosterSelect(opp, 'ev_passer', e.passer, 'Thrown by (who got picked?)')
      : st.by ? rosterSelect(st.side === 'same' ? tm : opp, 'ev_passer', e.passer, st.by) : '<input type="hidden" name="ev_passer" value="">';
    const twoOn = type === 'TD', twoBy = rosterSelect(tm, 'ev_twoby', e.twoBy, '2-pt scored by'), twoPass = rosterSelect(tm, 'ev_twopass', e.twoPasser, '2-pt thrown by (or a run)');
    const two = twoOn ? `<select name="ev_two" class="ev-two" title="A touchdown is 7. A team can go for two instead: good is 8, failed is 6."><option value="" ${e.two ? '' : 'selected'}>Touchdown: 7 points</option><option value="good" ${e.two === 'good' ? 'selected' : ''}>Went for 2: good (8)</option><option value="fail" ${e.two === 'fail' ? 'selected' : ''}>Went for 2: failed (6)</option></select><span class="ev-twoby" ${e.two === 'good' ? '' : 'hidden'}>${twoBy}${twoPass}</span>`
      : '<input type="hidden" name="ev_two" value=""><input type="hidden" name="ev_twoby" value=""><input type="hidden" name="ev_twopass" value="">';
    const pen = type === 'PEN' ? `<select name="ev_pen">${Object.entries(PENALTIES).map(([k, n]) => `<option value="${k}" ${(e.pen || 'PI') === k ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>` : '<input type="hidden" name="ev_pen" value="">';
    const ph = type === 'PEN' ? 'Note (optional), e.g. wiped out a TD' : type === 'PLAY' ? 'What happened? e.g. blocked the ball at the line' : type === 'CATCH' ? 'What happened? e.g. one-handed in traffic' : 'Note (optional), e.g. tipped by Pedon';
    return `<div class="ev ev-${tag[0]}" style="--c:${esc(tm.color)}">
      <input type="hidden" name="ev_type" value="${type}"><input type="hidden" name="ev_team" value="${esc(tm.id)}">
      <div class="ev-who"><span class="ev-n"></span>${logo(tm, 28)}<span class="tag ${tag[0]}">${tag[1]}</span></div>
      <div class="ev-fields">
        ${rosterSelect(tm, 'ev_player', e.player, type === 'TD' ? 'Who scored?' : type === 'INT' ? 'Who intercepted?' : st.who)}
        ${pen}${second}${two}
        <input name="ev_note" class="ev-note" placeholder="${ph}" value="${esc(e.note)}">
      </div>
      <div class="ev-act">
        <button type="button" onclick="mflMove(this,-1)" aria-label="Move up" title="Move up">↑</button>
        <button type="button" onclick="mflMove(this,1)" aria-label="Move down" title="Move down">↓</button>
        <button type="button" class="ev-x" onclick="mflRemove(this)" aria-label="Remove play" title="Remove">✕</button>
      </div>
    </div>`;
  };
  const tpl = [t1, t2].flatMap((t) => EV_TYPES.map((type) => `<template id="tpl-${t.id}-${type}">${evRow({ team: t.id, type })}</template>`)).join('');
  const statusPills = [['scheduled', 'Scheduled'], ['live', 'Live'], ['final', 'Final'], ['postponed', 'Postponed']]
    .map(([v, n]) => `<label class="pill-r"><input type="radio" name="status" value="${v}" ${g.status === v ? 'checked' : ''}><span>${n}</span></label>`).join('');
  // The play builder: pick a team, pick the play, tap the player.
  const builder = `<div class="bsb" id="pb">
    <div class="pb-step"><span>1</span>Team</div>
    <div class="pb-teams">${[t1, t2].map((t, i) => `<button type="button" class="pb-team ${i ? '' : 'on'}" data-team="${t.id}" style="--c:${esc(t.color)}">${logo(t, 30)}<b>${esc(t.name)}</b></button>`).join('')}</div>
    <div class="pb-step"><span>2</span>Play</div>
    <div class="pb-types">${PLAY_TYPES.map(([k, n, cls, hint], i) => `<button type="button" class="pb-type ${cls} ${i ? '' : 'on'}" data-type="${k}" data-hint="${esc(hint)}">${esc(n)}</button>`).join('')}</div>
    <div class="pb-step"><span>3</span><em id="pbHint">Who scored?</em> <small class="muted">Tap a player to add the play</small></div>
    ${[t1, t2].map((t, i) => `<div class="pb-roster" data-team="${t.id}" ${i ? 'hidden' : ''}>${t.roster.map((p) => `<button type="button" class="pb-p" data-name="${esc(p.name)}">${avatar(t, p, 34)}<span>${esc(p.name)}</span></button>`).join('')}<button type="button" class="pb-p pb-unk" data-name=""><span class="av" style="background:var(--card2)">?</span><span>Unknown</span></button></div>`).join('')}
  </div>`;
  const evs = g.events || [];
  return `<form method="post" class="form ge" id="gameForm">
    <input type="hidden" name="home" value="${esc(t1.id)}"><input type="hidden" name="away" value="${esc(t2.id)}">

    <section class="card">
      <div class="card-h"><h2>Result</h2></div>
      <div class="pills">${statusPills}</div>
      <div class="sb">
        <label class="sb-team">${logo(t1, 64)}<b>${esc(t1.name)}</b><input type="number" min="0" inputmode="numeric" name="homeScore" value="${esc(g.homeScore ?? '')}" placeholder="–"></label>
        <span class="sb-vs">VS</span>
        <label class="sb-team">${logo(t2, 64)}<b>${esc(t2.name)}</b><input type="number" min="0" inputmode="numeric" name="awayScore" value="${esc(g.awayScore ?? '')}" placeholder="–"></label>
      </div>
      <div class="tdsum" id="tdSum" hidden><span></span><button type="button" class="btn sm ghost" onclick="mflUseScore()">Use this score</button></div>
      <p class="muted sm center">Set the status to <b>Final</b> and enter both scores to post the result.</p>
    </section>

    <section class="card">
      <div class="card-h"><h2>Box Score</h2><span class="muted sm" id="evCount">${evs.length} play${evs.length === 1 ? '' : 's'}</span></div>
      <div class="box-st"><span class="muted sm">Box score is</span><div class="pills">${Object.entries(BOX_STATUS).map(([v, n]) => `<label class="pill-r"><input type="radio" name="boxStatus" value="${v}" ${boxStatus(g) === v ? 'checked' : ''}><span>${n}</span></label>`).join('')}</div></div>
      ${builder}
      <div id="evs">${evs.map(evRow).join('')}</div>
      <p id="evEmpty" class="empty" ${evs.length ? 'hidden' : ''}>No plays yet. Pick a team and a play above, then tap the player.</p>
      ${tpl}
    </section>

    <section class="card">
      <div class="card-h"><h2>First &amp; last plays</h2><span class="muted sm">Mark any used in this game</span></div>
      <p class="muted sm">Each team can use the first plays and last plays it was given. Marking one here counts it and lowers how many they have left.</p>
      ${[t1, t2].map((t) => { const gr = grantedPlays(t), u = usedPlays(db, t.id); const availF = gr.first - (u.first - usedInGame(g, 'first', t.id)), availL = gr.last - (u.last - usedInGame(g, 'last', t.id)); return `<div class="sp-team"><span class="th">${logo(t, 22)} ${esc(t.name)}</span>
        <label class="sp-f">First plays used <input type="number" name="first_${esc(t.id)}" min="0" max="99" value="${usedInGame(g, 'first', t.id)}" inputmode="numeric"> <small class="muted">${availF} available</small></label>
        <label class="sp-f">Last plays used <input type="number" name="last_${esc(t.id)}" min="0" max="99" value="${usedInGame(g, 'last', t.id)}" inputmode="numeric"> <small class="muted">${availL} available</small></label></div>`; }).join('')}
    </section>

    <section class="card">
      <div class="card-h"><h2>Did not play</h2><span class="muted sm" id="outCount"></span></div>
      <p class="muted sm">Tap anyone who was out. Every pick on them is cancelled: singles are refunded, and combos drop that pick and count the rest.</p>
      ${[t1, t2].map((t) => `<div class="out-team"><span class="th">${logo(t, 22)} ${esc(t.name)}</span><div class="out-chips">${t.roster.map((p) => `<label class="out-chip"><input type="checkbox" name="out" value="${esc(t.id + '|' + p.id)}" ${(g.out || []).includes(t.id + '|' + p.id) || (!g.out && p.ir) ? 'checked' : ''}><span>${avatar(t, p, 26)}${esc(p.name)}${irBadge(p)}</span></label>`).join('')}</div></div>`).join('')}
    </section>

    ${scorer ? '' : `<section class="card ${g.betsVoid ? 'void-on' : ''}">
      <div class="card-h"><h2>Void every pick on this game</h2></div>
      <p class="muted sm">For a game that can't be trusted (players fixing plays for picks). Every pick on it is cancelled: stakes go back, nothing is paid, and anything already paid is taken back. Combos drop this game's picks and count the rest. Untick it to put the picks back.</p>
      <label class="chk"><input type="checkbox" name="betsVoid" value="1" ${g.betsVoid ? 'checked' : ''}> Void all picks on this game</label>
      <label class="wide">Reason shown to players <input name="voidReason" maxlength="200" value="${esc(g.voidReason || '')}" placeholder="e.g. Interceptions thrown on purpose"></label>
    </section>

    <section class="card">
      <div class="card-h"><h2>Coach's notes</h2><span class="muted sm">Private · the AI reads these</span></div>
      <textarea name="notes" rows="4" maxlength="2000" placeholder="How did people play? e.g. dom blocked terribly, pedon pressured the ball well, chuck threw the ball in cover well">${esc(g.notes || '')}</textarea>
      <p class="muted sm">Used for the recap, MVP, power rankings and ratings. Never shown on the site.</p>
    </section>

    <details class="card details" ${isNew ? 'open' : ''}>
      <summary><h2>Game details</h2><span class="muted sm">${esc(longDate(g.date))} · ${time12(g.time || '12:35')} · ${esc(gameLabel(db, g) || 'Regular season')}</span>${icon('chev')}</summary>
      <div class="fgrid">
        <label>Date<input type="date" name="date" value="${esc(g.date || '')}"></label>
        <label>Time<input type="time" name="time" value="${esc(g.time || '12:35')}"></label>
        <label>Game type<select name="type" onchange="document.getElementById('bowlF').hidden=this.value!=='playoff'">${opt('regular', g.type, 'Regular season')}${opt('exhibition', g.type, 'Exhibition')}${opt('playoff', g.type, 'Playoff bowl')}</select></label>
        <label id="bowlF" ${g.type === 'playoff' ? '' : 'hidden'}>Bowl<select name="bowl"><option value="">—</option>${db.bowls.map((b) => opt(b.slug, g.bowl, b.name)).join('')}</select></label>
        <label class="wide chk"><input type="checkbox" name="early" value="1" ${pk.isEarly(g) ? 'checked' : ''}> Early dismissal <small class="muted">(three times the playing time: bets on this game pay a third of their winnings)</small></label>
        <label class="wide">Reason <small class="muted">(shown for postponed or exhibition games)</small><input name="reason" value="${esc(g.reason)}" placeholder="e.g. Rain, assembly, scrimmage"></label>
      </div>
    </details>`}

    <div class="savebar">
      ${scorer ? `<a class="btn ghost" href="${esc(opts.back || '/team')}">Back</a>` : isNew ? '<a class="btn ghost" href="/admin">Cancel</a>' : `<button class="btn ghost danger" formaction="/admin/game/${g.id}/delete" onclick="return confirm('Delete this game for good?')">Delete</button>`}
      <span class="savebar-msg" id="dirty"></span>
      <button class="btn">${isNew ? 'Create game' : scorer ? (opts.save || 'Save score') : 'Save changes'}</button>
    </div>
  </form>
  <script>
  (()=>{
  const $=(s,r=document)=>r.querySelector(s),$$=(s,r=document)=>[...r.querySelectorAll(s)];
  const form=$('#gameForm'),evs=$('#evs');
  let team=$('.pb-team.on').dataset.team,type=$('.pb-type.on').dataset.type,dirty=false;
  const mark=()=>{dirty=true;$('#dirty').textContent='Unsaved changes';};
  const refresh=()=>{
    const rows=$$('.ev',evs);$('#evEmpty').hidden=rows.length>0;
    $('#evCount').textContent=rows.length+' play'+(rows.length===1?'':'s');
    // A touchdown is worth 7 (8 with a good 2-point conversion, 6 when the try fails): offer the score the plays add up to.
    const td={};rows.forEach(r=>{if($('[name=ev_type]',r).value==='TD'){const t=$('[name=ev_team]',r).value,v=$('[name=ev_two]',r).value;td[t]=(td[t]||0)+(v==='good'?8:v==='fail'?6:7);const by=$('.ev-twoby',r);if(by)by.hidden=v!=='good';}});
    const nOut=$$('input[name=out]:checked').length;$('#outCount').textContent=nOut?nOut+' out':'';
    const h=td['${t1.id}']||0,a=td['${t2.id}']||0,box=$('#tdSum');
    const cur=[form.homeScore.value,form.awayScore.value].join('-');
    box.hidden=!(h||a)||cur===h+'-'+a;
    box.dataset.h=h;box.dataset.a=a;$('span',box).textContent='Touchdowns add up to ${esc(t1.abbr)} '+h+' – ${esc(t2.abbr)} '+a;
  };
  window.mflUseScore=()=>{const b=$('#tdSum');form.homeScore.value=b.dataset.h;form.awayScore.value=b.dataset.a;const f=$('input[name=status][value=final]');if(f)f.checked=true;mark();refresh();};
  window.mflRemove=(btn)=>{btn.closest('.ev').remove();mark();refresh();};
  window.mflMove=(btn,d)=>{const r=btn.closest('.ev'),o=d<0?r.previousElementSibling:r.nextElementSibling;if(!o)return;d<0?o.before(r):o.after(r);mark();};
  const add=(name)=>{
    evs.insertAdjacentHTML('beforeend',$('#tpl-'+team+'-'+type).innerHTML);
    const row=evs.lastElementChild,sel=$('[name=ev_player]',row);
    sel.value=name;sel.classList.toggle('empty',!name);
    row.classList.add('fresh');setTimeout(()=>row.classList.remove('fresh'),900);
    const next=$('select[name=ev_passer]',row)||(type==='PLAY'||type==='CATCH'?$('.ev-note',row):null);
    if(next)next.focus({preventScroll:true});
    row.scrollIntoView({block:'nearest',behavior:'smooth'});
    mark();refresh();
  };
  $$('.pb-team').forEach(b=>b.onclick=()=>{team=b.dataset.team;$$('.pb-team').forEach(x=>x.classList.toggle('on',x===b));$$('.pb-roster').forEach(r=>r.hidden=r.dataset.team!==team);});
  $$('.pb-type').forEach(b=>b.onclick=()=>{type=b.dataset.type;$$('.pb-type').forEach(x=>x.classList.toggle('on',x===b));$('#pbHint').textContent=b.dataset.hint;});
  $$('.pb-p').forEach(b=>b.onclick=()=>add(b.dataset.name));
  form.addEventListener('input',()=>{mark();refresh();});
  form.addEventListener('submit',()=>{dirty=false;});
  window.addEventListener('beforeunload',e=>{if(dirty){e.preventDefault();e.returnValue='';}});
  refresh();
  })();
  </script>`;
}

// scoreOnly (the team panel): only the result, the box score and who didn't play change; the matchup, date, notes and
// the void switch stay as the admin set them.
// No school, no game: a game still scheduled on a weekday the school calendar has off (schoolcal.js) is postponed once, its
// picks refunded. The admin can set it back afterwards (offAuto keeps it from being postponed again).
function noSchool(g) {
  const why = SCHOOL.offReason(g.date);
  if (!why || g.offAuto || g.status !== 'scheduled') return false;
  g.status = 'postponed'; g.reason = g.reason || (why === 'No school' ? 'No school' : `No school (${why})`); g.offAuto = true;
  return true;
}
function schoolDays(db) { let n = 0; for (const g of db.games || []) if (noSchool(g)) n++; return n > 0; }
function readGame(body, g, scoreOnly = false) {
  const arr = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);
  const num = (v) => (v === '' || v == null || isNaN(Number(v)) ? null : Number(v));
  if (!scoreOnly) {
    g.date = body.date || null;
    g.time = body.time || '12:35';
    g.home = body.home; g.away = body.away;
    g.type = ['regular', 'exhibition', 'playoff'].includes(body.type) ? body.type : 'regular';
    g.bowl = g.type === 'playoff' ? body.bowl || null : null;
    g.early = body.early === '1'; // early dismissal: bets pay a third of their winnings (pickem.js isEarly)
  }
  g.status = ['scheduled', 'live', 'final', 'postponed'].includes(body.status) ? body.status : 'scheduled';
  if (!scoreOnly) {
    g.reason = String(body.reason || '').slice(0, 300);
    g.notes = String(body.notes || '').trim().slice(0, 2000);
  }
  if (BOX_STATUS[body.boxStatus] && body.boxStatus !== 'complete') g.boxStatus = body.boxStatus; else delete g.boxStatus;
  const valid = new Set([g.home, g.away].flatMap((id) => (load().teams[id]?.roster || []).map((p) => id + '|' + p.id)));
  g.out = [...new Set(arr(body.out))].filter((k) => valid.has(k));
  if (!scoreOnly) {
    if (body.betsVoid === '1') { if (!g.betsVoid) g.voidAt = new Date().toISOString(); g.betsVoid = true; } else { delete g.betsVoid; delete g.voidAt; }
    g.voidReason = String(body.voidReason || '').trim().slice(0, 200) || (g.betsVoid ? 'Voided by the commissioner' : '');
    if (!g.voidReason) delete g.voidReason;
  }
  g.homeScore = num(body.homeScore); g.awayScore = num(body.awayScore);
  delete g.quarters;
  const types = arr(body.ev_type);
  g.events = types.map((t, i) => ({
    type: EV_TYPES.includes(t) ? t : 'TD', team: arr(body.ev_team)[i], player: (arr(body.ev_player)[i] || '').trim(),
    passer: (arr(body.ev_passer)[i] || '').trim(), note: (arr(body.ev_note)[i] || '').trim(),
    ...(t === 'PEN' ? { pen: PENALTIES[arr(body.ev_pen)[i]] ? arr(body.ev_pen)[i] : 'OTHER' } : {}),
    ...(t === 'TD' && Object.hasOwn(TWO_POINTS, arr(body.ev_two)[i]) ? { two: arr(body.ev_two)[i], ...(arr(body.ev_two)[i] === 'good' ? { twoBy: (arr(body.ev_twoby)[i] || '').trim(), twoPasser: (arr(body.ev_twopass)[i] || '').trim() } : {}) } : {}),
  })).filter((e) => (e.player || e.passer || e.note || e.pen) && (e.team === g.home || e.team === g.away));
  const fu = {}, lu = {};
  for (const id of [g.home, g.away]) { const f = intIn(body['first_' + id]), l = intIn(body['last_' + id]); if (f) fu[id] = f; if (l) lu[id] = l; }
  if (Object.keys(fu).length) g.firstUsed = fu; else delete g.firstUsed;
  if (Object.keys(lu).length) g.lastUsed = lu; else delete g.lastUsed;
  return g;
}

app.get('/admin/game/new', requireAdmin, (req, res) => {
  const db = load();
  const live = L.liveTeams(db), ids = live.map((t) => t.id);
  const home = ids.includes(req.query.home) ? req.query.home : ids[0], away = ids.includes(req.query.away) && req.query.away !== home ? req.query.away : ids.find((i) => i !== home);
  const pickTeams = `<form method="get" class="card form row" style="gap:8px;align-items:end"><label>Home<select name="home">${live.map((t) => `<option value="${esc(t.id)}" ${t.id === home ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select></label><label>Away<select name="away">${live.map((t) => `<option value="${esc(t.id)}" ${t.id === away ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select></label><button class="btn sm ghost">Change teams</button></form>`;
  res.send(layout(req, 'New Game', pageHead('Admin', 'New Game') + `<div class="wrap">${adminNav('/admin/game/new')}${pickTeams}${gameForm(db, { home, away, type: 'regular', status: 'scheduled', time: '12:35', events: [] }, true)}</div>`, { ticker: false }));
});
app.post('/admin/game/new', requireAdmin, async (req, res) => {
  const db = load();
  const g = readGame(req.body, { id: String(db.nextId++), ...(L.isFour(db) ? { era: 'four-team' } : {}) }); noSchool(g); // (a game set on a day off: postponed)
  db.games.push(g);
  await save();
  res.redirect('/admin?saved=1');
});
app.get('/admin/game/:id', requireAdmin, (req, res) => {
  const db = load();
  const g = db.games.find((x) => x.id === req.params.id);
  if (!g) return res.redirect('/admin');
  res.send(layout(req, 'Edit Game', pageHead('Admin', `Edit · ${shortDate(g.date)}`, `<a href="/games/${g.id}">View public page →</a>`) + `<div class="wrap">${adminNav('')}${savedMsg(req)}${disputeBox(db, g, false)}${g.lockAt ? `<p class="muted sm">Scored from the team panel by @${esc(g.scoredBy?.name || '?')} (first save ${esc(disputeWhen(g.scoredAt || g.lockAt))}). Edits by the teams ${Date.now() < Date.parse(g.lockAt) ? `end ${esc(disputeWhen(g.lockAt))}; coins and picks wait until then.` : 'ended ' + esc(disputeWhen(g.lockAt)) + '.'}</p>` : ''}${gameForm(db, g, false)}</div>`, { ticker: false }));
});
app.post('/admin/game/:id', requireAdmin, async (req, res) => {
  const db = load();
  const g = db.games.find((x) => x.id === req.params.id);
  if (!g) return res.redirect('/admin');
  readGame(req.body, g); noSchool(g); // (moved onto a day off: postponed, once)
  await save();
  res.redirect(`/admin/game/${g.id}?saved=1`);
});
// ---------- admin: each player's avatar move (the 3D avatar on his player page) ----------
// Saved in db.avatarMoves (player id -> move id), so it rides along with the league data through deploys and backups; Auto
// (no entry) is his default from emotes.js. The page previews a player's avatar doing the picked move.
app.get('/admin/moves', requireAdmin, (req, res) => {
  const db = load(), moves = Object.entries(EMO.EMOTES), picked = db.avatarMoves || {};
  const rows = L.liveTeams(db).map((tm) => `<div class="card"><div class="card-h"><h2 class="th">${logo(tm, 26)} ${esc(teamFull(tm))}</h2></div><div class="mv-list">
    ${tm.roster.map((p) => { const def = EMO.defaultFor(db, p), cur = Object.prototype.hasOwnProperty.call(picked, p.id) && EMO.isMove(picked[p.id]) ? picked[p.id] : '', av = avatar3d(db, tm, p); delete av.emote; delete av.emoteName;
      return `<div class="mv-row" data-pid="${esc(p.id)}" data-av="${esc(JSON.stringify(av))}">${avatar(tm, p, 38)}<div class="mv-name"><b>${esc(p.name)}</b><small>${cur ? 'Picked' : 'Auto'}</small></div>
        <select name="m:${esc(p.id)}" aria-label="Move for ${esc(p.name)}"><option value="" data-move="${esc(def)}">Auto: ${esc(EMO.EMOTES[def])}</option>${moves.map(([id, n]) => `<option value="${esc(id)}" ${id === cur ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>
        <button type="button" class="btn sm ghost mv-see" aria-label="Preview ${esc(p.name)}'s move">Preview</button><small class="mv-dup"></small></div>`; }).join('')}
  </div></div>`).join('');
  res.send(layout(req, 'Avatar moves', pageHead('Admin', 'Avatar moves', 'The move each player\'s 3D avatar does on his player page. Auto is his default (every player gets a different one). Pick a move to give him that one instead; it shows the next time his page loads.') + `<div class="wrap">${adminNav('/admin/moves')}${savedMsg(req)}
    <form method="post" class="mv-form"><div class="mv-grid"><div class="mv-rows">${rows}</div>
      <aside class="mv-side"><div class="card mv-prev"><div class="mv-stage" aria-live="polite"><p class="muted sm mv-hint">Press <b>Preview</b> or pick a move to see it here.</p></div><div class="mv-cap"><b class="mv-who"></b><small class="mv-what"></small></div></div>
      <button class="btn mv-save">Save moves</button></aside></div></form></div>
    <style>.mv-grid{display:grid;grid-template-columns:1fr 300px;gap:16px;align-items:start}.mv-side{position:sticky;top:12px;display:flex;flex-direction:column;gap:10px}
    .mv-list{display:flex;flex-direction:column;gap:6px}.mv-row{display:grid;grid-template-columns:38px minmax(0,1fr) minmax(0,190px) auto;gap:6px 10px;align-items:center;padding:8px 10px;border-radius:12px;background:var(--card2)}
    .mv-row.on{outline:2px solid var(--a,#ffc21a)}.mv-name{min-width:0}.mv-name b{display:block;font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.mv-name small{color:var(--muted);font-size:11px}
    .mv-row select{width:100%;background:var(--card);color:var(--ink);border:1px solid var(--line2);border-radius:8px;padding:6px}.mv-dup{grid-column:2/-1;color:var(--muted);font-size:11px}.mv-dup:empty{display:none}
    .mv-prev{padding:0;overflow:hidden}.mv-stage{position:relative;height:340px;background:radial-gradient(120% 90% at 50% 85%,#3d465c,#141720);display:flex;align-items:center;justify-content:center}.mv-stage .mv-hint{padding:0 20px;text-align:center;color:#aab}
    .mv-cap{display:flex;flex-direction:column;padding:10px 12px}.mv-cap small{color:var(--muted)}.mv-save{width:100%}
    @media (max-width:760px){.mv-grid{grid-template-columns:1fr}.mv-form{padding-bottom:calc(178px + env(safe-area-inset-bottom))}
      .mv-side{position:fixed;top:auto;left:0;right:0;bottom:0;z-index:30;max-height:45vh;flex-direction:row;align-items:stretch;gap:10px;background:var(--bg);border-top:1px solid var(--line2);box-shadow:0 -10px 28px rgba(0,0,0,.45);padding:8px 12px calc(8px + env(safe-area-inset-bottom))}
      .mv-prev{flex:1;display:flex;min-width:0}.mv-stage{height:150px;width:112px;flex:none}.mv-stage .mv-hint{padding:0 8px;font-size:12px}.mv-cap{justify-content:center;min-width:0}.mv-cap b{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.mv-save{width:auto;align-self:center;flex:none}
      .mv-row{grid-template-columns:34px minmax(0,1fr) auto}.mv-row select{grid-column:2/3;grid-row:2}.mv-row .mv-see{grid-row:span 2}}</style>
    <script>(function(){
      const SRC='/static/arcade/blitz-avatar.js?v=${fileTag('arcade/blitz-avatar.js')}', st=document.querySelector('.mv-stage'), who=document.querySelector('.mv-who'), what=document.querySelector('.mv-what');
      let loading=null, view=null, viewPid=null;
      const load=()=>{ if(window.MFLBlitz&&window.MFLBlitz.avatar) return Promise.resolve(); if(loading) return loading;
        loading=new Promise((res,rej)=>{ const s=document.createElement('script'); s.src=SRC; s.onload=()=>{ if(window.MFLBlitz&&window.MFLBlitz.avatar) res(); else rej(new Error('no avatar')); }; s.onerror=rej; document.head.appendChild(s); });
        loading.catch(()=>{ loading=null; }); return loading; };
      const moveOf=(row)=>{ const sel=row.querySelector('select'); return sel.value||sel.options[0].dataset.move; };
      const nameOf=(row)=>{ const sel=row.querySelector('select'); return sel.value? sel.options[sel.selectedIndex].text : sel.options[0].text; };
      function show(row){
        document.querySelectorAll('.mv-row.on').forEach((r)=>r.classList.remove('on')); row.classList.add('on');
        const cfg=JSON.parse(row.dataset.av), mv=moveOf(row); row.style.setProperty('--a', cfg.team.color||'#ffc21a');
        who.textContent=cfg.player.name; what.textContent=nameOf(row);
        load().then(()=>{
          if(view && viewPid===row.dataset.pid){ view.setEmote(mv); return; }
          if(view){ view.destroy(); view=null; } st.innerHTML='';
          view=window.MFLBlitz.avatar(st, { player: cfg.player, team: cfg.team, emote: mv, place: 0.5, interactive: true, onError: ()=>{ st.innerHTML='<p class="muted sm mv-hint">3D isn\\'t working on this device.</p>'; } });
          viewPid=row.dataset.pid;
          if(!view||!view.ok){ st.innerHTML='<p class="muted sm mv-hint">3D isn\\'t working on this device.</p>'; view=null; }
        }).catch(()=>{ st.innerHTML='<p class="muted sm mv-hint">The 3D preview couldn\\'t load.</p>'; });
      }
      // a note under a player whose move another player is also doing
      function dups(){
        const rows=[...document.querySelectorAll('.mv-row')], by={};
        rows.forEach((r)=>{ const m=moveOf(r); (by[m]=by[m]||[]).push(r); });
        rows.forEach((r)=>{ const others=by[moveOf(r)].filter((x)=>x!==r).map((x)=>x.querySelector('.mv-name b').textContent); r.querySelector('.mv-dup').textContent=others.length? 'Same move as '+others.join(', ') : '';
          r.querySelector('.mv-name small').textContent=r.querySelector('select').value? 'Picked' : 'Auto'; });
      }
      document.querySelectorAll('.mv-row').forEach((r)=>{ r.querySelector('select').addEventListener('change',()=>{ dups(); show(r); }); r.querySelector('.mv-see').addEventListener('click',()=>show(r)); });
      dups();
    })();</script>`, { ticker: false }));
});
app.post('/admin/moves', requireAdmin, async (req, res) => {
  const db = load(), ids = new Set(Object.values(db.teams).flatMap((t) => t.roster.map((p) => p.id))), next = Object.assign({}, db.avatarMoves || {});
  for (const [k, v] of Object.entries(req.body || {})) {
    if (!k.startsWith('m:')) continue;
    const pid = k.slice(2), mv = String(v || '');
    if (!ids.has(pid)) continue;
    if (EMO.isMove(mv)) next[pid] = mv; else delete next[pid];
  }
  db.avatarMoves = next;
  await save();
  res.redirect('/admin/moves?saved=1');
});

app.post('/admin/game/:id/delete', requireAdmin, async (req, res) => {
  const db = load();
  db.games = db.games.filter((x) => x.id !== req.params.id);
  await save();
  res.redirect('/admin?saved=1');
});

// ---------- admin: the GTA logo ----------
// The owner's own GTA logo: a PNG with a transparent background. It goes in the middle of every Cover card, on top of Vice City
// cards, in the GTA shop section and on the GTA pack wrappers. Without one, those spots show the "GTA" lettering.
app.get('/admin/gta', requireAdmin, (req, res) => {
  const db = load(), cur = db.gtaLogo && db.gtaLogo.key ? `/media/gta/${db.gtaLogo.key}` : null;
  res.send(layout(req, 'GTA logo', pageHead('Admin', 'GTA logo') + `<div class="wrap">${adminNav('/admin/gta')}${savedMsg(req)}${req.query.err ? `<div class="toast bad">${esc(req.query.err)}</div>` : ''}
    <form method="post" action="/admin/gta" class="card form gta-admin">
      <p class="muted">Upload your own GTA logo as a <b>PNG with a transparent background</b>. It shows in the middle of every Cover card, at the top of every Vice City card, in the GTA section of the shop and on the GTA packs. Empty edges are trimmed and big images are shrunk to 1024px.</p>
      <div class="gta-admin-prev">${cur ? `<img src="${esc(cur)}" alt="Current GTA logo">` : '<span class="muted">No logo yet: those spots show the GTA lettering.</span>'}</div>
      <label class="wide">Logo (PNG)<input type="file" accept="image/png" onchange="mflGtaLogo(this)"></label>
      <input type="hidden" name="logo" value=""><input type="hidden" name="split" value=""><input type="hidden" name="ar" value=""><p class="muted sm" id="gtaLogoNote"></p>
      ${cur ? '<label class="chk"><input type="checkbox" name="clear"> Remove the logo</label>' : ''}
      <div class="actions"><button class="btn">Save GTA logo</button></div></form>
    <script>
    function mflGtaLogo(inp){const f=inp.files[0];if(!f)return;const r=new FileReader();r.onload=()=>{const im=new Image();im.onload=()=>{
      const W=im.width,H=im.height,t=document.createElement('canvas');t.width=W;t.height=H;const g=t.getContext('2d');g.drawImage(im,0,0);
      let x0=W,y0=H,x1=-1,y1=-1,see=false;try{const d=g.getImageData(0,0,W,H).data;for(let y=0;y<H;y++)for(let x=0;x<W;x++){const a=d[(y*W+x)*4+3];if(a<250)see=true;if(a>8){if(x<x0)x0=x;if(x>x1)x1=x;if(y<y0)y0=y;if(y>y1)y1=y;}}}catch(e){}
      if(x1<0){x0=0;y0=0;x1=W-1;y1=H-1;}
      const cw=x1-x0+1,ch=y1-y0+1,k=Math.min(1,1024/Math.max(cw,ch)),c=document.createElement('canvas');c.width=Math.round(cw*k);c.height=Math.round(ch*k);
      c.getContext('2d').drawImage(t,x0,y0,cw,ch,0,0,c.width,c.height);inp.form.logo.value=c.toDataURL('image/png');
      let sx=0;try{const w=c.width,h=c.height,d=c.getContext('2d').getImageData(0,0,w,h).data,full=(x)=>{let n=0;for(let y=0;y<h;y++)if(d[(y*w+x)*4+3]>128)n++;return n>=0.9*h;};let x=w-1;while(x>0&&full(x-1))x--;sx=x/w;}catch(e){}
      inp.form.split.value=sx>0.2&&sx<0.95?sx.toFixed(4):'';inp.form.ar.value=(c.width/c.height).toFixed(4);
      document.getElementById('gtaLogoNote').textContent=see?'Ready: '+c.width+' x '+c.height+'. Press Save.':'Heads up: this image has no transparent background, so it will show as a solid box. Press Save to use it anyway.';};im.src=r.result;};r.readAsDataURL(f);}
    </script></div>`, { ticker: false }));
});
app.post('/admin/gta', requireAdmin, async (req, res) => {
  const db = load(), b = req.body;
  if (b.clear) { db.gtaLogo = null; await save(); return res.redirect('/admin/gta?saved=1'); }
  const m = /^data:image\/png;base64,(.+)$/.exec(b.logo || '');
  if (!m) return res.redirect('/admin/gta?err=' + encodeURIComponent('Pick a PNG file first.'));
  const buf = Buffer.from(m[1], 'base64');
  if (buf.length > 4 * 1024 * 1024 || buf.slice(1, 4).toString() !== 'PNG') return res.redirect('/admin/gta?err=' + encodeURIComponent('That PNG is too big or not a PNG.'));
  const key = `gta-logo-${Date.now().toString(36)}.png`;
  await putMedia(key, buf, 'image/png');
  // split: where the last solid letter (the I) starts, so card names sit on the logo the way the real cover's title does.
  const num = (v, lo, hi) => (+v > lo && +v < hi ? +(+v).toFixed(4) : undefined);
  db.gtaLogo = { key, at: new Date().toISOString(), split: num(b.split, 0.2, 0.95), ar: num(b.ar, 0.2, 6) };
  await save();
  res.redirect('/admin/gta?saved=1');
});

const LOGO_UPLOAD_SCRIPT = `<script>
    // Logos: trim empty transparent margins, center on a square (logos show in square spots), shrink to 256px so pages stay fast.
    function mflLogo(inp){const f=inp.files[0];if(!f)return;const r=new FileReader();r.onload=()=>{
      if(/svg/.test(f.type)){inp.form.logo.value=r.result;return;}
      const im=new Image();im.onload=()=>{const W=im.width,H=im.height,t=document.createElement('canvas');t.width=W;t.height=H;const g=t.getContext('2d');g.drawImage(im,0,0);
        let x0=W,y0=H,x1=-1,y1=-1;try{const d=g.getImageData(0,0,W,H).data;for(let y=0;y<H;y++)for(let x=0;x<W;x++)if(d[(y*W+x)*4+3]>8){if(x<x0)x0=x;if(x>x1)x1=x;if(y<y0)y0=y;if(y>y1)y1=y;}}catch(e){}
        if(x1<0){x0=0;y0=0;x1=W-1;y1=H-1;}
        const cw=x1-x0+1,ch=y1-y0+1,s=Math.round(Math.max(cw,ch)*1.06),k=Math.min(1,256/s),c=document.createElement('canvas');c.width=c.height=Math.round(s*k);
        c.getContext('2d').drawImage(t,x0,y0,cw,ch,Math.round((s-cw)/2*k),Math.round((s-ch)/2*k),Math.round(cw*k),Math.round(ch*k));
        inp.form.logo.value=c.toDataURL('image/webp',0.86);};im.src=r.result;};r.readAsDataURL(f);}
    </script>`; // the logo picker used on Admin > Teams and the team panel
app.get('/admin/teams', requireAdmin, (req, res) => {
  const db = load();
  res.send(layout(req, 'Teams', pageHead('Admin', 'Edit Teams') + `<div class="wrap">${adminNav('/admin/teams')}${savedMsg(req)}
    ${L.liveTeams(db).map((t) => `<form method="post" action="/admin/teams/${t.id}" class="card form">
      <h3 class="th">${logo(t, 44)} ${esc(teamFull(t))}</h3>
      <div class="fgrid">
        <label>Prefix<input name="city" value="${esc(t.city)}"></label>
        <label>Team name<input name="name" value="${esc(t.name)}" required></label>
        <label>Abbreviation<input name="abbr" value="${esc(t.abbr)}" maxlength="4" required></label>
        <label>Captain<input name="captain" value="${esc(t.captain)}"></label>
        <label>Primary color<input type="color" name="color" value="${esc(t.color)}"></label>
        <label>Secondary color<input type="color" name="color2" value="${esc(t.color2)}"></label>
        <label class="wide">Logo (PNG/JPG/SVG; big images are shrunk automatically)<input type="file" accept="image/*" onchange="mflLogo(this)"></label>
        <input type="hidden" name="logo" value="">
        <label class="chk"><input type="checkbox" name="clearLogo"> Remove current logo</label>
        <label class="wide">Roster: one per line as "Name | Tag" (tags: C, TR, Rd 1, FA…). Edit bios &amp; photos under Players.<textarea name="roster" rows="10">${esc(t.roster.map((p) => (p.tag ? `${p.name} | ${p.tag}` : p.name)).join('\n'))}</textarea></label>
      </div><div class="actions"><button class="btn">Save ${esc(t.name)}</button></div></form>`).join('')}</div>
    ${LOGO_UPLOAD_SCRIPT}`, { ticker: false }));
});
app.post('/admin/teams/:id', requireAdmin, async (req, res) => {
  const db = load();
  const t = db.teams[req.params.id];
  if (!t || t.archived) return res.redirect('/admin/teams'); // (an archived team's roster is frozen: old games read it)
  const b = req.body;
  const hex = (v, d) => (/^#[0-9a-f]{6}$/i.test(v || '') ? v : d);
  t.city = String(b.city || '').slice(0, 60); t.name = String(b.name || t.name).slice(0, 60);
  t.abbr = String(b.abbr || t.abbr).slice(0, 4).toUpperCase(); t.captain = String(b.captain || '').slice(0, 60);
  t.color = hex(b.color, t.color); t.color2 = hex(b.color2, t.color2);
  if (b.clearLogo) t.logo = null;
  else if (/^data:image\/(png|jpe?g|gif|webp|svg\+xml);base64,/.test(b.logo || '')) { t.logo = b.logo; shrinkLogos(db); }
  const old = t.roster;
  const used = new Set();
  t.roster = String(b.roster || '').split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
    const [name, tag] = l.split('|').map((x) => x.trim());
    const prev = old.find((p) => p.name.toLowerCase() === name.toLowerCase() && !used.has(p.id));
    let id = prev?.id || slug(name), i = 2;
    while (!prev && (used.has(id) || old.some((p) => p.id === id))) id = `${slug(name)}-${i++}`;
    used.add(id);
    return { ...(prev || {}), id, name, tag: tag || '' };
  });
  await save();
  res.redirect('/admin/teams?saved=1');
});

app.get('/admin/players', requireAdmin, (req, res) => {
  const db = load();
  res.send(layout(req, 'Players', pageHead('Admin', 'Players', 'Click a player to edit their bio, photo, number, position and the Lineup positions he likes to play. Add or remove players under Teams.') + `<div class="wrap">${adminNav('/admin/players')}${savedMsg(req)}
    ${L.liveTeams(db).map((tm) => `<div class="card"><div class="card-h"><h2 class="th">${logo(tm, 28)} ${esc(teamFull(tm))}</h2></div><div class="roster">
      ${tm.roster.map((p) => `<a class="pl" href="/admin/players/${tm.id}/${p.id}">${avatar(tm, p, 46)}<div><b>${esc(p.name)}${irBadge(p)}</b><small>${p.photo ? '' : 'No photo · '}${p.bio ? 'Has bio' : 'No bio'}</small>${prefList(p).length ? `<span class="pref-tags">${prefList(p).map((x) => `<i>${x}</i>`).join('')}</span>` : '<small class="pref-none">No positions set</small>'}</div></a>`).join('')}
    </div></div>`).join('')}</div>`, { ticker: false }));
});

app.get('/admin/players/:team/:pid', requireAdmin, (req, res) => {
  const db = load();
  const tm = db.teams[req.params.team];
  const p = tm?.roster.find((x) => x.id === req.params.pid);
  if (!p) return res.redirect('/admin/players');
  res.send(layout(req, 'Edit Player', pageHead('Admin', p.name, `<a href="${playerUrl(tm, p)}">View player page →</a>`) + `<div class="wrap">${adminNav('')}${savedMsg(req)}
    ${req.query.err ? `<p class="err">${esc(req.query.err)}</p>` : ''}
    <form method="post" class="card form">
      <h3>Photo</h3>
      <div class="photo-edit">
        <div class="crop" id="crop" ${p.photo ? `data-src="/media/${esc(p.photoOrig || p.photo)}"` : ''}>
          <img id="cropImg" alt="" draggable="false" hidden>
          <div class="crop-empty" id="cropEmpty" ${p.photo ? 'hidden' : ''}>${avatar(tm, p, 120, 'xl')}<span>No photo yet</span></div>
        </div>
        <div class="crop-side">
          <label class="btn ghost file-btn">${p.photo ? 'Upload a different photo' : 'Upload a photo'}<input type="file" accept="image/*" id="photoIn" hidden></label>
          <div id="cropTools" hidden>
            <p class="sm"><b>Drag the photo</b> to choose what shows in the square. Use the slider to zoom.</p>
            <label class="zoom">Zoom<input type="range" id="zoom" min="1" max="4" step="0.01" value="1"></label>
            <button type="button" class="btn sm ghost" id="cropReset">Reset</button>
          </div>
          <input type="hidden" name="photo" id="photoData"><input type="hidden" name="photoOrig" id="photoOrig">
          ${p.photo ? '<label class="chk"><input type="checkbox" name="clearPhoto"> Remove photo</label>' : ''}
          ${p.photo && !p.photoOrig ? '<p class="muted sm">This photo was uploaded before cropping existed, so you can only zoom in on it. Upload the original again to choose a different area.</p>' : ''}
        </div>
      </div>
      <h3>Details</h3>
      <div class="fgrid">
        <label>Name<input name="name" value="${esc(p.name)}" required></label>
        <label>Number<input name="number" value="${esc(p.number || '')}" maxlength="3" placeholder="e.g. 12"></label>
        <label>Position<input name="position" value="${esc(p.position || '')}" placeholder="e.g. QB, WR, Rusher"></label>
        <label>Grade<input name="grade" value="${esc(p.grade || '')}" placeholder="e.g. 8th"></label>
        <label>Status tag<input name="tag" value="${esc(p.tag || '')}" placeholder="C, TR, Rd 1, FA"></label>
        <label class="wide">Bio<textarea name="bio" rows="8" placeholder="Write something about this player…">${esc(p.bio || '')}</textarea></label>
      </div>
      <h3 id="ir">Injured reserve</h3>
      <p class="muted sm">A player on IR shows an IR badge on his team and player pages, gets no Pick'em props and is marked as not playing when you score a game. Take him off when he's back.</p>
      <div class="fgrid">
        <label class="chk wide"><input type="checkbox" name="ir" value="1" ${p.ir ? 'checked' : ''}> On injured reserve (IR)</label>
        <label>Injury<input name="irNote" value="${esc(p.ir?.note || '')}" maxlength="60" placeholder="e.g. Ankle"></label>
        <label>Expected back<input name="irBack" type="date" value="${esc(p.ir?.back || '')}"></label>
      </div>
      <h3 id="prefs">Positions he likes to play</h3>
      <p class="muted sm">Tap the Lineup spots he likes. Fans can filter their cards by these when they pick a Lineup, and auto-pick puts him there first. Leave them all off to let his ratings decide.</p>
      <input type="hidden" name="prefSet" value="1">
      <div class="pref-chips" role="group" aria-label="Positions he likes to play">${PREF_POS.map(([k, n]) => `<label class="pref-chip"><input type="checkbox" name="pref" value="${k}" ${prefList(p).includes(k) ? 'checked' : ''}><b>${k}</b><small>${n}</small></label>`).join('')}</div>
      ${bbAdminFields(db, tm, p)}
      <div class="actions"><button class="btn">Save player</button><a class="btn ghost" href="/admin/players">Back</a></div>
    </form></div>
    <script>
    (() => {
      const box = document.getElementById('crop'), img = document.getElementById('cropImg'), zoom = document.getElementById('zoom');
      const out = document.getElementById('photoData'), orig = document.getElementById('photoOrig');
      let iw = 0, ih = 0, base = 1, z = 1, x = 0, y = 0, dirty = false;
      const V = () => box.clientWidth;
      const clamp = () => {
        const s = base * z, v = V();
        x = Math.min(0, Math.max(v - iw * s, x));
        y = Math.min(0, Math.max(v - ih * s, y));
      };
      const draw = () => {
        clamp();
        const s = base * z;
        img.style.width = iw * s + 'px'; img.style.height = ih * s + 'px';
        img.style.transform = 'translate(' + x + 'px,' + y + 'px)';
      };
      const load = (src, isNew) => {
        const im = new Image();
        im.onload = () => {
          iw = im.naturalWidth; ih = im.naturalHeight;
          img.src = src; img.hidden = false;
          document.getElementById('cropEmpty').hidden = true;
          document.getElementById('cropTools').hidden = false;
          base = V() / Math.min(iw, ih); z = 1; zoom.value = 1;
          x = (V() - iw * base) / 2; y = (V() - ih * base) / 2;
          dirty = isNew; draw();
        };
        im.src = src;
      };
      if (box.dataset.src) load(box.dataset.src, false);

      document.getElementById('photoIn').addEventListener('change', (e) => {
        const f = e.target.files[0]; if (!f) return;
        const im = new Image();
        im.onload = () => {
          // Keep a resized original so the crop can be changed later.
          const m = Math.min(1, 1600 / Math.max(im.width, im.height));
          const c = document.createElement('canvas');
          c.width = Math.round(im.width * m); c.height = Math.round(im.height * m);
          c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
          const url = c.toDataURL('image/jpeg', 0.85);
          orig.value = url;
          load(url, true);
        };
        im.src = URL.createObjectURL(f);
      });

      let drag = null;
      box.addEventListener('pointerdown', (e) => { if (!iw) return; drag = { px: e.clientX, py: e.clientY, x, y }; box.setPointerCapture(e.pointerId); box.classList.add('dragging'); });
      box.addEventListener('pointermove', (e) => { if (!drag) return; x = drag.x + e.clientX - drag.px; y = drag.y + e.clientY - drag.py; dirty = true; draw(); });
      const end = () => { drag = null; box.classList.remove('dragging'); };
      box.addEventListener('pointerup', end); box.addEventListener('pointercancel', end);
      const setZoom = (nz) => {
        const v = V(), cx = (v / 2 - x) / (base * z), cy = (v / 2 - y) / (base * z);
        z = Math.min(4, Math.max(1, nz)); zoom.value = z;
        x = v / 2 - cx * base * z; y = v / 2 - cy * base * z; dirty = true; draw();
      };
      zoom.addEventListener('input', () => setZoom(+zoom.value));
      box.addEventListener('wheel', (e) => { if (!iw) return; e.preventDefault(); setZoom(z * (e.deltaY < 0 ? 1.08 : 1 / 1.08)); }, { passive: false });
      document.getElementById('cropReset').addEventListener('click', () => { z = 1; zoom.value = 1; x = (V() - iw * base) / 2; y = (V() - ih * base) / 2; dirty = true; draw(); });

      box.closest('form').addEventListener('submit', () => {
        if (!iw || !dirty) return;
        const s = base * z, c = document.createElement('canvas'); c.width = c.height = 640;
        c.getContext('2d').drawImage(img, -x / s, -y / s, V() / s, V() / s, 0, 0, 640, 640);
        out.value = c.toDataURL('image/jpeg', 0.88);
      });
    })();
    </script>`, { ticker: false }));
});

// ---------- admin: basketball ratings (3D Dunk) ----------
// One page for everyone's basketball overall and 15 ratings (p.bb), with sliders. Dragging the overall presets every rating from
// the overall and his height and weight (cards.bbPreset: 6'0" and up is a definite big); dragging a rating moves the overall,
// which is always cards.bbOvrOf of the 15. Height and weight are his real ones (p.attr.hgt / p.attr.wgt).
const BB_GROUPS = [['Athleticism', ['spd', 'vert', 'str', 'sta']], ['Offense', ['hand', 'pass', 'fin', 'mid', 'three', 'ft']], ['Defense', ['perD', 'intD', 'stl', 'blk', 'reb']]];
function bbAdminRow(db, tm, p) {
  const A = require('./arcade'), fb = A.playerAttrs(db, tm, p);
  if (!fb) return null;
  const b = cards.bbBase(p, fb), r = {};
  for (const k of cards.BB_KEYS) r[k] = b[k];
  return { id: p.id, team: tm.id, name: p.name, abbr: tm.abbr, color: tm.color, hgt: b.hgt, wgt: b.wgt, ovr: cards.bbOvrOf(r), r, set: !!(p.bb && Object.keys(p.bb).length), lean: cards.bbLean(fb), pos: cards.bbBestPos(r) };
}
app.get('/admin/basketball', requireAdmin, (req, res) => {
  const db = load(), list = [];
  for (const tm of Object.values(db.teams)) for (const p of tm.roster) { const row = bbAdminRow(db, tm, p); if (row) list.push({ row, tm, p }); }
  list.sort((a, b) => b.row.ovr - a.row.ovr || a.row.name.localeCompare(b.row.name));
  const slider = (k, label, min, max, cls = '') => `<label class="bb-s ${cls}" data-k="${k}"><span class="bb-l">${esc(label)}</span><input type="range" min="${min}" max="${max}" step="1" data-k="${k}" aria-label="${esc(label)}"><b class="bb-v"></b></label>`;
  const editor = `<div class="bb-body"><div class="bb-s2">${slider('hgt', 'Height', 54, 78, 'bb-hw')}${slider('wgt', 'Weight', 70, 250, 'bb-hw')}</div>
      ${slider('ovr', 'Overall', 25, 99, 'bb-ovr')}<p class="muted sm bb-tip">Drag Overall to preset every rating for his size. Drag any rating and the overall follows.</p>
      ${BB_GROUPS.map(([g, ks]) => `<h4>${g}</h4><div class="bb-s2">${ks.map((k) => slider(k, cards.BB_LABELS[k], 25, 99)).join('')}</div>`).join('')}
      <div class="bb-acts"><button type="button" class="btn sm bb-save">Save</button><button type="button" class="btn sm ghost bb-auto">Back to automatic</button><small class="bb-msg" aria-live="polite"></small></div></div>`;
  const rows = list.map(({ row, tm, p }) => `<details class="bb-row" data-p="${esc(JSON.stringify(row))}" data-n="${esc((row.name + ' ' + teamFull(tm) + ' ' + row.abbr).toLowerCase())}">
      <summary>${avatar(tm, p, 36)}<span class="bb-name"><b>${esc(row.name)}</b><small><span class="bb-meta"></span> · ${esc(row.abbr)}</small></span><span class="bb-tag"></span><span class="bb-o"></span></summary></details>`).join('');
  res.send(layout(req, 'Basketball ratings', pageHead('Admin', 'Basketball ratings', 'Everyone\'s 3D Dunk overall. Tap a player to open his sliders.') + `<div class="wrap">${adminNav('/admin/basketball')}
    <div class="bb-bar"><input type="search" class="bb-q" placeholder="Search a player or team" aria-label="Search"><select class="bb-sort" aria-label="Sort"><option value="ovr">Highest overall</option><option value="hgt">Tallest</option><option value="name">Name</option><option value="team">Team</option></select></div>
    <p class="muted sm">6'0" and taller presets as a big. <span class="bb-count"></span></p>
    <div class="bb-list">${rows}</div><template id="bb-ed">${editor}</template>
    <div class="bb-all" hidden><span></span><button type="button" class="btn sm">Save all</button></div></div>
    <style>.bb-bar{display:flex;gap:8px;margin:10px 0}.bb-q{flex:1;min-width:0;background:var(--card);color:var(--ink);border:1px solid var(--line2);border-radius:10px;padding:10px 12px;font-size:16px}.bb-sort{background:var(--card);color:var(--ink);border:1px solid var(--line2);border-radius:10px;padding:0 8px}
    .bb-list{display:flex;flex-direction:column;gap:6px;padding-bottom:80px}.bb-row{background:var(--card2);border-radius:12px;overflow:hidden}.bb-row[open]{outline:2px solid var(--a,#ffc21a)}
    .bb-row summary{display:grid;grid-template-columns:36px minmax(0,1fr) auto auto;gap:10px;align-items:center;padding:8px 10px;cursor:pointer;list-style:none}.bb-row summary::-webkit-details-marker{display:none}
    .bb-name{min-width:0}.bb-name b{display:block;font-size:15px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.bb-name small{color:var(--muted);font-size:12px}
    .bb-tag{font-size:11px;font-weight:700;padding:3px 7px;border-radius:999px;background:var(--card);color:var(--muted);white-space:nowrap}.bb-tag.big{background:#b3261e;color:#fff}.bb-tag.dirty{background:#ffc21a;color:#111}
    .bb-o{font-size:22px;font-weight:800;min-width:38px;text-align:right;font-variant-numeric:tabular-nums}
    .bb-body{padding:4px 12px 14px}.bb-body h4{margin:12px 0 4px;font-size:12px;letter-spacing:.06em;text-transform:uppercase;color:var(--muted)}
    .bb-s2{display:grid;grid-template-columns:1fr 1fr;gap:2px 18px}.bb-s{display:grid;grid-template-columns:104px minmax(0,1fr) 44px;gap:8px;align-items:center;min-height:40px}
    .bb-l{font-size:13px}.bb-hw{grid-template-columns:104px minmax(0,1fr) 62px}.bb-v{white-space:nowrap;text-align:right;font-variant-numeric:tabular-nums;font-size:15px}.bb-s input[type=range]{width:100%;height:28px;accent-color:var(--a,#ffc21a);touch-action:pan-y}
    .bb-ovr{margin-top:8px;padding:8px 10px;border-radius:10px;background:var(--card);grid-template-columns:70px minmax(0,1fr) 48px}.bb-ovr .bb-l{font-weight:800}.bb-ovr .bb-v{font-size:24px;font-weight:800}
    .bb-tip{margin:6px 0 0}.bb-acts{display:flex;gap:8px;align-items:center;margin-top:14px;flex-wrap:wrap}.bb-msg{color:var(--muted)}
    .bb-all{position:fixed;left:0;right:0;bottom:0;z-index:30;display:flex;gap:12px;align-items:center;justify-content:center;background:var(--bg);border-top:1px solid var(--line2);padding:10px 12px calc(10px + env(safe-area-inset-bottom))}.bb-all[hidden]{display:none}
    @media (max-width:640px){.bb-s2{grid-template-columns:1fr}.bb-s{grid-template-columns:96px minmax(0,1fr) 40px}.bb-hw{grid-template-columns:96px minmax(0,1fr) 62px}}</style>
    <script>(function(){
      const KEYS=${JSON.stringify(cards.BB_KEYS)}, W=${JSON.stringify(cards.BB_W)}, preset=${cards.bbPresetCore.toString()};
      const cl=(v,a,b)=>Math.max(a,Math.min(b,v)), ftIn=(h)=>Math.floor(h/12)+"'"+(h%12)+'"';
      const LIFT=${cards.BB_LIFT}, AT=${cards.BB_LIFT_AT}, ovrOf=(r)=>{let s=0,w=0;for(const k of KEYS){s+=r[k]*W[k];w+=W[k];}const m=s/w;return cl(Math.round(m+Math.max(0,m-AT)*LIFT),25,99);};
      const list=document.querySelector('.bb-list'), tpl=document.getElementById('bb-ed'), all=document.querySelector('.bb-all'), rows=[...list.children];
      const S=new Map();
      const head=(el)=>{const s=S.get(el),d=s.cur;el.querySelector('.bb-o').textContent=ovrOf(d.r);el.querySelector('.bb-meta').textContent=ftIn(d.hgt)+' · '+d.wgt+' lb';
        const t=el.querySelector('.bb-tag');t.className='bb-tag'+(s.dirty?' dirty':d.hgt>=72?' big':'');t.textContent=s.dirty?'Not saved':d.hgt>=72?'BIG':s.set?'Set':'Auto';};
      const paint=(el)=>{const d=S.get(el).cur;el.querySelectorAll('.bb-s').forEach((lab)=>{const k=lab.dataset.k,i=lab.querySelector('input'),v=k==='ovr'?ovrOf(d.r):k==='hgt'||k==='wgt'?d[k]:d.r[k];
        if(document.activeElement!==i||k==='ovr')i.value=v;lab.querySelector('.bb-v').textContent=k==='hgt'?ftIn(v):k==='wgt'?v+' lb':v;});head(el);};
      const bar=()=>{const n=rows.filter((el)=>S.get(el).dirty).length;all.hidden=!n;all.firstElementChild.textContent=n+(n===1?' player':' players')+' not saved';};
      const touch=(el)=>{S.get(el).dirty=true;paint(el);bar();};
      const save=async(el,auto)=>{const s=S.get(el),d=s.cur,msg=el.querySelector('.bb-msg');if(msg)msg.textContent='Saving…';
        try{const r=await fetch('/admin/basketball/'+encodeURIComponent(d.team)+'/'+encodeURIComponent(d.id),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(auto?{auto:1,hgt:d.hgt,wgt:d.wgt}:{hgt:d.hgt,wgt:d.wgt,r:d.r})});
          const j=await r.json();if(!j.ok)throw new Error(j.error||'failed');s.cur=j.row;s.set=j.row.set;s.dirty=false;paint(el);if(msg)msg.textContent=auto?'Back to automatic.':'Saved.';}
        catch(e){if(msg)msg.textContent='Could not save. Try again.';}bar();};
      rows.forEach((el)=>{const d=JSON.parse(el.dataset.p);S.set(el,{cur:d,set:d.set,dirty:false});head(el);
        el.addEventListener('toggle',()=>{if(!el.open||el.querySelector('.bb-body'))return;el.appendChild(tpl.content.cloneNode(true));paint(el);
          el.querySelector('.bb-body').addEventListener('input',(e)=>{const i=e.target,k=i.dataset.k,c=S.get(el).cur,v=+i.value;if(!k)return;
            if(k==='ovr')c.r=preset(v,c.hgt,c.wgt,c.lean,KEYS,W,LIFT,AT);
            else if(k==='hgt'||k==='wgt'){const o=ovrOf(c.r);c[k]=v;c.r=preset(o,c.hgt,c.wgt,c.lean,KEYS,W,LIFT,AT);}
            else c.r[k]=cl(v,25,99);
            touch(el);});
          el.querySelector('.bb-save').addEventListener('click',()=>save(el,false));
          el.querySelector('.bb-auto').addEventListener('click',()=>save(el,true));});});
      all.querySelector('button').addEventListener('click',async()=>{for(const el of rows)if(S.get(el).dirty)await save(el,false);});
      const q=document.querySelector('.bb-q'), so=document.querySelector('.bb-sort'), cnt=document.querySelector('.bb-count');
      const view=()=>{const t=q.value.trim().toLowerCase();let n=0;rows.forEach((el)=>{const on=!t||el.dataset.n.includes(t);el.hidden=!on;if(on)n++;});cnt.textContent=n+' players.';
        const key=so.value,val=(el)=>{const c=S.get(el).cur;return key==='ovr'?-ovrOf(c.r):key==='hgt'?-c.hgt:key==='team'?c.abbr:c.name;};
        [...rows].sort((a,b)=>{const x=val(a),y=val(b);return x<y?-1:x>y?1:S.get(a).cur.name.localeCompare(S.get(b).cur.name);}).forEach((el)=>list.appendChild(el));};
      q.addEventListener('input',view);so.addEventListener('change',view);view();
      window.addEventListener('beforeunload',(e)=>{if(rows.some((el)=>S.get(el).dirty)){e.preventDefault();e.returnValue='';}});
    })();</script>`, { ticker: false }));
});
app.post('/admin/basketball/:team/:pid', requireAdmin, smallJson, async (req, res) => {
  const db = load(), tm = db.teams[req.params.team], p = tm?.roster.find((x) => x.id === req.params.pid);
  if (!p) return res.status(404).json({ ok: false, error: 'No such player' });
  const A = require('./arcade'), b = req.body || {}, cur = A.playerAttrs(db, tm, p);
  const num = (v, lo, hi) => (Number.isFinite(+v) ? Math.max(lo, Math.min(hi, Math.round(+v))) : null);
  const hgt = num(b.hgt, 54, 78), wgt = num(b.wgt, 70, 250);
  if (cur && ((hgt != null && hgt !== cur.hgt) || (wgt != null && wgt !== cur.wgt))) {
    p.attr = p.attr && typeof p.attr === 'object' ? p.attr : {};
    if (hgt != null && hgt !== cur.hgt) p.attr.hgt = hgt;
    if (wgt != null && wgt !== cur.wgt) p.attr.wgt = wgt;
  }
  if (b.auto) delete p.bb;
  else {
    const out = {};
    for (const k of cards.BB_KEYS) { const v = num(b.r && b.r[k], 25, 99); if (v == null) return res.status(400).json({ ok: false, error: 'Missing ' + k }); out[k] = v; }
    out.ovr = cards.bbOvrOf(out);
    p.bb = out;
  }
  await save();
  res.json({ ok: true, row: bbAdminRow(db, tm, p) });
});

// Basketball ratings (3D Dunk and the card back's Basketball tab): the Basketball overall and the 15 ratings, stored as p.bb.
// Blank = derived from his football ratings and height/weight (cards.bbBase); the placeholders show what blank gives.
function bbAdminFields(db, tm, p) {
  let fb = null;
  try { fb = require('./arcade').playerAttrs(db, tm, p); } catch { fb = null; }
  if (!fb) return '';
  const B = p.bb && typeof p.bb === 'object' ? p.bb : {};
  const autoOvr = cards.bbBase({}, fb).ovr, der = cards.bbBase({ bb: B.ovr != null && B.ovr !== '' ? { ovr: B.ovr } : {} }, fb);
  const val = (k) => (B[k] != null && B[k] !== '' && Number.isFinite(+B[k]) ? Math.round(+B[k]) : '');
  const inp = (k, label, ph) => `<label>${esc(label)}<input type="number" name="bb_${k}" min="25" max="99" step="1" inputmode="numeric" value="${val(k)}" placeholder="${ph}" data-bbk="${k}" data-bbd="${ph}"></label>`;
  return `<h3 id="bb">Basketball (3D Dunk)</h3>
      <p class="sm"><a href="/admin/basketball">Open the Basketball ratings page</a> to set these with sliders.</p>
      <p class="muted sm">Basketball overall and ratings, 25-99. Leave a box blank to use the derived value (shown in grey, from his football ratings, height and weight, levelled to the overall). His cards play at their own overall from this one, and the card back's Basketball tab shows the result.</p>
      <div class="fgrid bb-adm">${inp('ovr', 'Basketball overall', autoOvr)}</div>
      <div class="fgrid bb-adm">${cards.BB_KEYS.map((k) => inp(k, cards.BB_LABELS[k], der[k])).join('')}</div>
      <script>(()=>{const o=document.querySelector('input[name=bb_ovr]');if(!o)return;const base=${der.ovr};
        const upd=()=>{const v=o.value===''?${autoOvr}:Math.max(25,Math.min(99,+o.value||0)),d=v-base;document.querySelectorAll('input[data-bbk]:not([name=bb_ovr])').forEach((i)=>{i.placeholder=Math.max(25,Math.min(99,+i.dataset.bbd+d));});};o.addEventListener('input',upd);})();</script>`;
}
function bbAdminSave(p, b) {
  const out = {};
  for (const k of ['ovr', ...cards.BB_KEYS]) {
    const v = String(b['bb_' + k] ?? '').trim();
    if (v !== '' && Number.isFinite(+v)) out[k] = Math.max(25, Math.min(99, Math.round(+v)));
  }
  if (Object.keys(out).length) p.bb = out; else delete p.bb;
}

app.post('/admin/players/:team/:pid', requireAdmin, async (req, res) => {
  const db = load();
  const tm = db.teams[req.params.team];
  const p = tm?.roster.find((x) => x.id === req.params.pid);
  if (!p) return res.redirect('/admin/players');
  const b = req.body;
  const back = `/admin/players/${tm.id}/${p.id}`;
  const name = String(b.name || '').trim().slice(0, 60) || p.name;
  if (name !== p.name) {
    // Keep box-score stats attached to the renamed player.
    const oldName = p.name.toLowerCase();
    for (const g of db.games) for (const e of g.events || []) {
      if (e.team !== tm.id) continue;
      if ((e.player || '').toLowerCase() === oldName) e.player = name;
      if ((e.passer || '').toLowerCase() === oldName) e.passer = name;
    }
    if (tm.captain.toLowerCase() === oldName) tm.captain = name;
    p.name = name;
  }
  p.number = String(b.number || '').replace(/[^0-9]/g, '').slice(0, 3);
  p.position = String(b.position || '').slice(0, 30);
  p.grade = String(b.grade || '').slice(0, 20);
  p.tag = String(b.tag || '').slice(0, 10);
  p.bio = String(b.bio || '').slice(0, 4000);
  if (b.ir) p.ir = { note: String(b.irNote || '').trim().slice(0, 60), back: /^\d{4}-\d{2}-\d{2}$/.test(String(b.irBack || '')) ? String(b.irBack) : '', since: p.ir?.since || new Date().toISOString().slice(0, 10) };
  else delete p.ir;
  if (b.prefSet) { const got = [].concat(b.pref || []).map(String); p.pref = PREF_POS.map(([k]) => k).filter((k) => got.includes(k)); }
  if ('bb_ovr' in b) bbAdminSave(p, b);
  const jpeg = (v) => {
    const m = /^data:image\/jpeg;base64,(.+)$/.exec(v || '');
    return m ? Buffer.from(m[1], 'base64') : null;
  };
  const crop = jpeg(b.photo), original = jpeg(b.photoOrig);
  if ((crop?.length || 0) > 3 * 1024 * 1024 || (original?.length || 0) > 3 * 1024 * 1024) return res.redirect(back + '?err=' + encodeURIComponent('That photo is too big.'));
  const stamp = Date.now().toString(36);
  if (b.clearPhoto) { p.photo = null; p.photoOrig = null; }
  else if (crop) {
    await putMedia(`${tm.id}-${p.id}-${stamp}.jpg`, crop, 'image/jpeg');
    p.photo = `${tm.id}-${p.id}-${stamp}.jpg`;
    if (original) {
      await putMedia(`${tm.id}-${p.id}-${stamp}-orig.jpg`, original, 'image/jpeg');
      p.photoOrig = `${tm.id}-${p.id}-${stamp}-orig.jpg`;
    }
  }
  await save();
  res.redirect(back + '?saved=1');
});

// ---------- admin: transactions ----------
app.get('/admin/transactions', requireAdmin, (req, res) => {
  const db = load();
  const teams = L.liveTeams(db);
  const A = teams.find((t) => t.id === req.query.a) || teams[0], B = teams.find((t) => t.id === req.query.b && t.id !== A.id) || teams.find((t) => t.id !== A.id);
  const pick = (t, name) => `<div class="pickp"><h4>${logo(t, 22)} ${esc(t.name)}</h4>${t.roster.map((p) => `<label class="chk"><input type="checkbox" name="${name}" value="${esc(p.id)}"> ${esc(p.name)} <small class="muted">${esc(tagName(p.tag))}</small></label>`).join('')}</div>`;
  const txs = [...(db.transactions || [])].sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);
  res.send(layout(req, 'Transactions', pageHead('Admin', 'Transactions', 'Trades move players between rosters (photos, bios and stats go with them).') + `<div class="wrap">${adminNav('/admin/transactions')}${savedMsg(req)}
    ${req.query.err ? `<p class="err">${esc(req.query.err)}</p>` : ''}
    <form method="post" class="card form">
      <div class="card-h"><h2>Log a trade</h2></div><input type="hidden" name="type" value="trade">
      <div class="fgrid"><label>Team A<select name="teamA">${teams.map((t) => `<option value="${esc(t.id)}" ${t.id === A.id ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select></label><label>Team B<select name="teamB">${teams.map((t) => `<option value="${esc(t.id)}" ${t.id === B.id ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select></label></div>
      <p class="muted sm">Tick the players each of the two chosen teams sends (only the ticks under Team A and Team B count). Teams may also trade on their own at <a href="/team/trades">/team/trades</a>, with up to four teams in one deal.</p>
      <div class="trade-grid">${teams.map((t) => pick(t, 'out_' + t.id)).join('')}</div>
      <div class="fgrid trade-plays">
        <label>Team A first plays sent<input type="number" name="firstA" min="0" max="99" value="0" inputmode="numeric"></label>
        <label>Team A last plays sent<input type="number" name="lastA" min="0" max="99" value="0" inputmode="numeric"></label>
        <label>Team B first plays sent<input type="number" name="firstB" min="0" max="99" value="0" inputmode="numeric"></label>
        <label>Team B last plays sent<input type="number" name="lastB" min="0" max="99" value="0" inputmode="numeric"></label>
      </div>
      <p class="muted sm">Left to trade: ${teams.map((t) => { const l = playsLeft(db, t.id); return `${esc(t.abbr)} ${Math.max(0, l.first)} first, ${Math.max(0, l.last)} last`; }).join(' · ')}</p>
      <div class="fgrid"><label>Date<input type="date" name="date" value="${today()}"></label><label class="wide">Note (optional)<input name="note" placeholder="e.g. Team reps agreed at lunch"></label></div>
      <div class="actions"><button class="btn">Make trade</button></div>
    </form>
    <div class="fgrid2">
      <form method="post" class="card form"><div class="card-h"><h2>Sign a player</h2></div><input type="hidden" name="type" value="signing">
        <label>Team<select name="team">${teams.map((t) => `<option value="${t.id}">${esc(t.name)}</option>`).join('')}</select></label>
        <label>Player name<input name="name" required></label><label>Tag<input name="tag" value="FA" placeholder="FA, Rd 1…"></label>
        <label>Date<input type="date" name="date" value="${today()}"></label><label>Note<input name="note"></label>
        <div class="actions"><button class="btn">Sign</button></div></form>
      <form method="post" class="card form"><div class="card-h"><h2>Release a player</h2></div><input type="hidden" name="type" value="release">
        <label>Player<select name="player">${teams.map((t) => `<optgroup label="${esc(t.name)}">${t.roster.map((p) => `<option value="${t.id}|${esc(p.id)}">${esc(p.name)}</option>`).join('')}</optgroup>`).join('')}</select></label>
        <label>Date<input type="date" name="date" value="${today()}"></label><label>Note<input name="note"></label>
        <div class="actions"><button class="btn ghost danger" onclick="return confirm('Remove this player from the roster?')">Release</button></div></form>
      <form method="post" class="card form"><div class="card-h"><h2>Fix a roster mistake</h2></div><input type="hidden" name="type" value="fix">
        <p class="muted sm">Moves a player to the other team without posting a transaction. Use it when someone was put on the wrong team.</p>
        <label>Player<select name="player">${teams.map((t) => `<optgroup label="${esc(t.name)}">${t.roster.map((p) => `<option value="${t.id}|${esc(p.id)}">${esc(p.name)}</option>`).join('')}</optgroup>`).join('')}</select></label>
        <label>Move to<select name="to">${teams.map((t) => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join('')}</select></label>
        <div class="actions"><button class="btn">Move to that team</button></div></form>
      <form method="post" class="card form"><div class="card-h"><h2>Other news</h2></div><input type="hidden" name="type" value="note">
        <label>Team (optional)<select name="team"><option value="">—</option>${teams.map((t) => `<option value="${t.id}">${esc(t.name)}</option>`).join('')}</select></label>
        <label>What happened<input name="note" required></label><label>Date<input type="date" name="date" value="${today()}"></label>
        <div class="actions"><button class="btn">Post</button></div></form>
    </div>
    <form method="post" class="card form"><div class="card-h"><h2>Give first &amp; last plays</h2></div><input type="hidden" name="type" value="grant">
      <p class="muted sm">Give a team first plays and last plays to use in games. You can give them even if no one is giving any up.</p>
      <div class="fgrid">
        <label>Team<select name="team">${teams.map((t) => { const l = playsLeft(db, t.id); return `<option value="${t.id}">${esc(t.name)} — ${l.first} first, ${l.last} last left</option>`; }).join('')}</select></label>
        <label>First plays to give<input type="number" name="first" min="0" max="99" value="0" inputmode="numeric"></label>
        <label>Last plays to give<input type="number" name="last" min="0" max="99" value="0" inputmode="numeric"></label>
        <label class="wide">Note (optional)<input name="note" placeholder="e.g. Prize for winning the week"></label>
      </div>
      <div class="actions"><button class="btn">Give plays</button></div>
    </form>
    <div class="card"><div class="card-h"><h2>History</h2></div>${txs.map((t) => `<div class="tx-admin">${txLine(db, t)}${t.offer && !t.reversed && !t.reversal ? `<form method="post" action="/admin/transactions/${t.id}/reverse" onsubmit="return confirm('Reverse this whole team trade? Every player and play goes back, and the captains and reps are put back as they were.')"><button class="btn sm ghost danger">Reverse</button></form>` : ''}<form method="post" action="/admin/transactions/${t.id}/delete"><button class="btn sm ghost" onclick="return confirm('Delete this entry? (It does not undo roster changes.)')">Delete</button></form></div>`).join('') || '<p class="muted">Nothing yet.</p>'}</div>
  </div>`, { ticker: false }));
});
app.post('/admin/transactions', requireAdmin, async (req, res) => {
  const db = load();
  const b = req.body;
  const arr = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(b.date || '') ? b.date : today();
  const note = String(b.note || '').slice(0, 300);
  db.transactions = db.transactions || [];
  db.nextTx = db.nextTx || 1;
  const tx = { id: db.nextTx++, date, type: b.type, note };
  const fail = (m) => res.redirect('/admin/transactions?err=' + encodeURIComponent(m));
  const move = (from, to, ids) => ids.map((id) => {
    const i = from.roster.findIndex((p) => p.id === id);
    if (i < 0) return null;
    const [p] = from.roster.splice(i, 1);
    let nid = p.id, n = 2;
    while (to.roster.some((x) => x.id === nid)) nid = `${p.id}-${n++}`;
    p.id = nid;
    to.roster.push(p);
    return p.name;
  }).filter(Boolean);
  if (b.type === 'trade') {
    const A = db.teams[b.teamA], B = db.teams[b.teamB];
    if (!A || !B || A.archived || B.archived || A.id === B.id) return fail('Pick two different teams.');
    const outA = arr(b['out_' + A.id]), outB = arr(b['out_' + B.id]);
    // first/last plays each side sends, never more than the team has left
    const la = playsLeft(db, A.id), lb = playsLeft(db, B.id);
    const fA = Math.min(intIn(b.firstA), Math.max(0, la.first)), lA = Math.min(intIn(b.lastA), Math.max(0, la.last));
    const fB = Math.min(intIn(b.firstB), Math.max(0, lb.first)), lB = Math.min(intIn(b.lastB), Math.max(0, lb.last));
    if (!outA.length && !outB.length && !fA && !lA && !fB && !lB) return fail('Pick at least one player or play to trade.');
    tx.team = A.id; tx.team2 = B.id;
    tx.out = move(A, B, outA); tx.in = move(B, A, outB);
    // move the given totals between the two teams (A sends fA/lA, B sends fB/lB)
    A.firstPlays = Math.max(0, (A.firstPlays | 0) - fA + fB); B.firstPlays = Math.max(0, (B.firstPlays | 0) - fB + fA);
    A.lastPlays = Math.max(0, (A.lastPlays | 0) - lA + lB); B.lastPlays = Math.max(0, (B.lastPlays | 0) - lB + lA);
    tx.firstOut = fA; tx.lastOut = lA; tx.firstIn = fB; tx.lastIn = lB;
    if (!tx.out.length && !fA && !lA) { tx.team = B.id; tx.team2 = A.id; tx.out = tx.in; tx.in = []; tx.firstOut = fB; tx.lastOut = lB; tx.firstIn = 0; tx.lastIn = 0; }
  } else if (b.type === 'signing') {
    const t = db.teams[b.team]; const name = String(b.name || '').trim().slice(0, 60);
    if (!t || !name) return fail('Pick a team and enter a name.');
    let id = slug(name), n = 2;
    while (t.roster.some((p) => p.id === id)) id = `${slug(name)}-${n++}`;
    t.roster.push({ id, name, tag: String(b.tag || '').slice(0, 10) });
    tx.team = t.id; tx.in = [name];
  } else if (b.type === 'release') {
    const [tid, pid] = String(b.player || '').split('|');
    const t = db.teams[tid]; const i = t ? t.roster.findIndex((p) => p.id === pid) : -1;
    if (i < 0) return fail('Player not found.');
    tx.team = t.id; tx.out = [t.roster[i].name];
    t.roster.splice(i, 1);
  } else if (b.type === 'fix') {
    const [tid, pid] = String(b.player || '').split('|');
    const from = db.teams[tid], to = db.teams[b.to];
    if (!from || !to || from.archived || to.archived || from === to || !move(from, to, [pid]).length) return fail('Player not found.');
    await save();
    return res.redirect('/admin/transactions?saved=1');
  } else if (b.type === 'grant') {
    const t = db.teams[b.team]; const first = intIn(b.first), last = intIn(b.last);
    if (!t) return fail('Pick a team.');
    if (!first && !last) return fail('Enter how many first or last plays to give.');
    t.firstPlays = Math.max(0, (t.firstPlays | 0) + first);
    t.lastPlays = Math.max(0, (t.lastPlays | 0) + last);
    tx.team = t.id; tx.first = first; tx.last = last;
  } else if (b.type === 'note') {
    if (!note) return fail('Write what happened.');
    tx.team = db.teams[b.team] ? b.team : null;
  } else return fail('Unknown type.');
  db.transactions.push(tx);
  await save();
  res.redirect('/admin/transactions?saved=1');
});
app.post('/admin/transactions/:id/delete', requireAdmin, async (req, res) => {
  const db = load();
  db.transactions = (db.transactions || []).filter((t) => String(t.id) !== req.params.id);
  await save();
  res.redirect('/admin/transactions?saved=1');
});

// ---------- admin: team captains & reps ----------
// The commissioner links site accounts to a team: exactly one captain and one rep per live team (team.captains / team.reps,
// usernames). Captains and reps run the team panel (/team): both can score games and propose trades; only a captain accepts.
// From then on the captain can name a new rep there, and a trade can change who the captain and rep are (teampanel.js).
app.get('/admin/roles', requireAdmin, (req, res) => {
  const db = load();
  const teams = L.liveTeams(db);
  const full = (t, key) => (t[key] || []).length >= 1;
  const roleCol = (t, key, label, who) => `<h3 class="muted sm">${label}${who ? ` <small>(${esc(who)})</small>` : ''}</h3>${(t[key] || []).length ? `<div class="scorer-list">${(t[key] || []).map((n) => `<form method="post" action="/admin/roles/remove" class="scorer"><span>@${esc(n)}</span><input type="hidden" name="team" value="${esc(t.id)}"><input type="hidden" name="name" value="${esc(n)}"><button class="btn sm ghost">Remove</button></form>`).join('')}</div>` : '<p class="muted sm">None yet.</p>'}`;
  const nameOf = (t, pid) => (t.roster.find((p) => p.id === pid) || {}).name || '';
  res.send(layout(req, 'Captains & reps', pageHead('Admin', 'Captains & reps', 'Link accounts to a team: one captain and one rep each. Both can score games and propose trades; only a captain accepts a trade and runs the team (name, logo, colors, signings).') + `<div class="wrap">${adminNav('/admin/roles')}${savedMsg(req)}
    ${req.query.err ? `<p class="err">${esc(req.query.err)}</p>` : ''}
    <div class="fgrid2">${teams.map((t) => `<div class="card"><div class="card-h"><h2>${logo(t, 24)} ${esc(t.name)}</h2></div>
      ${roleCol(t, 'captains', 'Captain', nameOf(t, t.captainPid))}${roleCol(t, 'reps', 'Rep', nameOf(t, t.repPid))}${(t.helpers || []).length ? roleCol(t, 'helpers', 'Helpers', 'rep access, no seat') : ''}
      ${`<form method="post" action="/admin/roles/add" class="row" style="gap:8px;margin-top:10px;flex-wrap:wrap"><input type="hidden" name="team" value="${esc(t.id)}"><input name="name" placeholder="username" required pattern="[A-Za-z0-9_]+"><select name="role">${full(t, 'captains') ? '' : '<option value="captain">Captain</option>'}${full(t, 'reps') ? '' : '<option value="rep">Rep</option>'}<option value="helper">Helper (rep access, no seat)</option></select><button class="btn sm">Add</button></form>`}
    </div>`).join('')}</div>
    <p class="muted sm">The account must already exist (the person signs up first). Usernames are case-insensitive. An account helps run one team only, and a team has one captain and one rep. A helper gets the same team panel access as the rep (scoring, who's playing, trade offers, depth chart) without taking the rep seat; a team can have any number.</p>
  </div>`, { ticker: false }));
});
app.post('/admin/roles/add', requireAdmin, async (req, res) => {
  const db = load();
  const t = L.liveTeams(db).find((x) => x.id === req.body.team);
  const name = lc(req.body.name);
  const role = { rep: 'reps', helper: 'helpers' }[req.body.role] || 'captains';
  const err = (m) => res.redirect('/admin/roles?err=' + encodeURIComponent(m));
  if (!t || !name) return err('Pick a team and a username.');
  if (!(await getDoc(userKey(name), { fresh: true }))) return err(`No account @${name}. They need to sign up first.`);
  const other = TR.staffOf(db, name);
  if (other && other.team.id !== t.id) return err(`@${name} already helps run ${other.team.name}. Remove that first.`);
  if (TR.isStaffOf(t, name)) return err(`@${name} already helps run ${t.name}.`);
  if (role === 'helpers') t.helpers = [...(t.helpers || []), name];
  else if ((t[role] || []).length >= 1) return err(`${t.name} already has a ${role === 'reps' ? 'rep' : 'captain'}. Remove them first.`);
  else t[role] = [name];
  await save();
  res.redirect('/admin/roles?saved=1');
});
app.post('/admin/roles/remove', requireAdmin, async (req, res) => {
  const db = load();
  const t = db.teams[req.body.team];
  const name = lc(req.body.name);
  if (t) { t.captains = (t.captains || []).filter((n) => lc(n) !== name); t.reps = (t.reps || []).filter((n) => lc(n) !== name); t.helpers = (t.helpers || []).filter((n) => lc(n) !== name); await save(); }
  res.redirect('/admin/roles?saved=1');
});

// ---------- admin: pick'em ----------
// ---------- admin: pick'em integrity ----------
// Which kinds of picks are on, which games are voided, and who has been picking what on each player: the same player
// prop backed by several accounts, or big money on an interception, is what fixing looks like.
function integrityCard(db, docs) {
  const off = pk.offGroups(db), t0 = today();
  const voided = db.games.filter((g) => g.betsVoid);
  const games = db.games.filter((g) => g.date && g.date <= t0 && g.status !== 'postponed').sort((a, b) => `${b.date} ${b.time}`.localeCompare(`${a.date} ${a.time}`)).slice(0, 4);
  const next = pk.nextGame(db, TZ); if (next && !games.includes(next)) games.unshift(next);
  const watch = games.map((g) => {
    const by = new Map();
    for (const u of docs) for (const b of u.bets || []) for (const l of b.legs) {
      if (l.game !== g.id || b.cashout) continue; // a cashed-out pick was settled before the game: nothing rides on it any more
      const t = l.key.split(':')[0];
      if (!(t.startsWith('p') || /^int|^bothint/.test(t))) continue; // player picks and interception picks
      const e = by.get(l.key) || { label: l.label, int: /int/.test(t), users: new Map(), stake: 0, bets: 0 };
      e.users.set(u.name, (e.users.get(u.name) || 0) + b.stake); e.stake += b.stake; e.bets++;
      by.set(l.key, e);
    }
    const rows = [...by.values()].sort((a, b) => b.stake - a.stake).slice(0, 12);
    return { g, rows };
  });
  const flag = (e) => e.users.size >= 3 || e.stake >= 2000 || (e.int && (e.users.size >= 2 || e.stake >= 500));
  return `<div class="card"><div class="card-h"><h2>Fair play</h2></div>
    <form method="post" action="/admin/pickem-markets" class="inline-wrap"><p class="muted sm">Kinds of picks people can make. Switching one off takes it off the board for new picks; picks already made still settle.</p>
      ${pk.MARKET_GROUPS.map((k) => `<label class="chk"><input type="checkbox" name="on" value="${esc(k)}" ${off.has(k) ? '' : 'checked'}> ${esc(k)}${k === 'Interceptions' ? ' <small class="muted">(player gets an INT)</small>' : k === 'Turnovers' ? ' <small class="muted">(team INTs)</small>' : ''}</label>`).join(' ')}
      <button class="btn sm">Save</button></form>
    <p class="sm"><b>Voided games:</b> ${voided.length ? voided.map((g) => `<a href="/admin/game/${g.id}">${esc(matchName(db, g))} · ${esc(shortDate(g.date))}</a>${g.voidReason ? ` <small class="muted">(${esc(g.voidReason)})</small>` : ''}`).join(', ') : 'none'}. To void a game, open it in Admin and tick <i>Void all picks on this game</i>.</p>
    <h3>Betting watch</h3><p class="muted sm">Player and interception picks on recent games, biggest first (cashed-out picks left out). <span class="badge ppd">Check</span> = three or more accounts on one player pick, 2,000+ coins on it, or two or more accounts (or 500+ coins) on an interception.</p>
    ${watch.map(({ g, rows }) => `<h4>${esc(matchName(db, g))} · ${esc(shortDate(g.date))}${g.betsVoid ? ' · <span class="badge ppd">Voided</span>' : ''}</h4>${rows.length ? `<div class="scroll"><table class="tbl admin"><thead><tr><th class="l">Pick</th><th>Accounts</th><th>Picks</th><th>Coins</th><th class="l">Who (coins)</th></tr></thead><tbody>
      ${rows.map((e) => `<tr><td class="l">${flag(e) ? '<span class="badge ppd">Check</span> ' : ''}${esc(e.label)}</td><td>${e.users.size}</td><td>${e.bets}</td><td>${coins(e.stake)}</td><td class="l sm">${[...e.users].sort((a, b) => b[1] - a[1]).map(([n, c]) => `<a href="/pickem/u/${esc(n)}">@${esc(n)}</a> ${c.toLocaleString('en-US')}`).join(', ')}</td></tr>`).join('')}
      </tbody></table></div>` : '<p class="muted sm">No player picks.</p>'}`).join('')}
  </div>`;
}
app.post('/admin/pickem-markets', requireAdmin, async (req, res) => {
  const db = load();
  const on = new Set((Array.isArray(req.body.on) ? req.body.on : req.body.on ? [req.body.on] : []).map(String));
  db.pickemOff = pk.MARKET_GROUPS.filter((k) => !on.has(k));
  await save();
  res.redirect('/admin/pickem?saved=1');
});
// "Your player" on /admin/pickem: who is linked to which real player, what each has earned, and the pay table.
function playerPayCard(db, board) {
  const pay = PP.payTable(db), linked = board.filter((u) => u.points.playerLink);
  return `<div class="card" id="player-pay"><div class="card-h"><h2>Your player</h2></div>
    <p class="muted sm">Link an account to the real player who owns it (the Player column below) and it earns coins from his real games, worked out live: linking pays every game he has played, unlinking takes it back. Deductions come off that game, but a game never pays below 0. Voided games and games he was ruled out of pay nothing.</p>
    ${linked.length ? `<div class="scroll"><table class="tbl admin"><thead><tr><th class="l">Account</th><th class="l">Player</th><th>Games</th><th>Earned</th></tr></thead><tbody>
      ${linked.map((u) => { const { team, p } = u.points.playerLink; return `<tr><td class="l"><a href="/pickem/u/${esc(u.name)}">@${esc(u.name)}</a></td><td class="l">${team ? `${logo(team, 18)} <a href="${playerUrl(team, p)}">${esc(p.name)}</a>` : `${esc(p.name)} <small class="muted">(not on a roster)</small>`}</td><td>${u.points.playerGames.length}</td><td>${coins(u.points.player)}</td></tr>`; }).join('')}
      </tbody></table></div>` : '<p class="muted sm">No accounts are linked yet.</p>'}
    <form method="post" action="/admin/player-pay" class="form"><h3>Coins per game</h3><p class="muted sm">Changes apply to every game, past ones too. Leave a box empty for the default.</p>
      <div class="fgrid">${PP.ORDER.map((k) => `<label>${esc(PP.LABELS[k])} <small class="muted">(${esc(PP.RULES[k])}; default ${PP.PAYOUTS[k].toLocaleString('en-US')})</small><input type="number" step="1" name="${k}" value="${pay[k]}" placeholder="${PP.PAYOUTS[k]}"></label>`).join('')}</div>
      <div class="actions"><button class="btn sm">Save amounts</button></div></form>
  </div>`;
}
// Every roster player, grouped by team, for linking an account.
function playerOptions(db, link) {
  const cur = link && PP.findPlayer(db, link);
  return `<option value="">None</option>${Object.values(db.teams).map((t) => `<optgroup label="${esc(t.name)}">${t.roster.map((p) => `<option value="${esc(t.id)}|${esc(p.id)}" ${cur && cur.p === p ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</optgroup>`).join('')}`;
}
app.post('/admin/player-pay', requireAdmin, async (req, res) => {
  const db = load();
  const pay = {};
  for (const k of PP.ORDER) {
    const v = String(req.body[k] ?? '').trim();
    if (v !== '' && Number.isFinite(+v) && Math.trunc(+v) !== PP.PAYOUTS[k]) pay[k] = Math.trunc(+v);
  }
  db.playerPay = pay; db.playerPayV = PP.PAY_V;
  await save();
  res.redirect('/admin/pickem?saved=1#player-pay');
});
app.get('/admin/pickem', requireAdmin, async (req, res, next) => {
  try {
    const db = load();
    const board = await leaderboard(db);
    const docs = await listDocs('users/'), byName = Object.fromEntries(docs.map((u) => [u.name, u]));
    res.send(layout(req, "Pick'em Admin", pageHead('Admin', "Pick'em Accounts", 'Reset a forgotten password, give coins, suspend or remove an account, link an account to its real player, and keep the picks honest.') + `<div class="wrap">${adminNav('/admin/pickem')}${savedMsg(req)}
      ${integrityCard(db, docs)}
      ${playerPayCard(db, board)}
      <div class="card"><div class="scroll"><table class="tbl admin"><thead><tr><th class="l">User</th><th>Coins</th><th>W-L</th><th>Open</th><th class="l">Player</th><th class="l">Reset password</th><th class="l">Give coins</th><th></th><th></th></tr></thead><tbody>
      ${board.map((u) => `<tr><td class="l"><b>@${esc(u.name)}</b>${byName[u.name]?.noPicks ? ' <span class="badge ppd">Suspended</span>' : ''}</td><td class="nw">${coins(u.balance)}</td><td class="nw">${u.won}-${u.lost}</td><td>${u.pending}</td>
        <td class="l"><form method="post" action="/admin/pickem/${esc(u.name)}/player" class="inline pp-pick"><select name="player" aria-label="Real player for @${esc(u.name)}">${playerOptions(db, byName[u.name]?.player)}</select><button class="btn sm ghost">Save</button></form></td>
        <td class="l"><form method="post" action="/admin/pickem/${esc(u.name)}/pin" class="inline"><input name="pin" minlength="4" maxlength="72" placeholder="New password" required><button class="btn sm ghost">Set</button></form></td>
        <td class="l"><form method="post" action="/admin/pickem/${esc(u.name)}/coins" class="inline"><input name="amount" type="number" placeholder="+500" required><button class="btn sm ghost">Give</button></form></td>
        <td><form method="post" action="/admin/pickem/${esc(u.name)}/${byName[u.name]?.noPicks ? 'unsuspend' : 'suspend'}"><button class="btn sm ghost">${byName[u.name]?.noPicks ? 'Unsuspend' : 'Suspend'}</button></form></td>
        <td><form method="post" action="/admin/pickem/${esc(u.name)}/delete"><button class="btn sm ghost danger" onclick="return confirm('Delete @${esc(u.name)} and all their picks?')">Delete</button></form></td></tr>`).join('') || '<tr><td colspan="9" class="muted">No accounts yet.</td></tr>'}
      </tbody></table></div></div></div>`, { ticker: false }));
  } catch (e) { next(e); }
});
// One-time fix after spreads became 13.5: move old spread picks on unplayed games to
// the 13.5 line at today's 13.5 price, and re-total each affected parlay. Safe to run again.
app.post('/admin/pickem/reprice-spreads', requireAdmin, async (req, res) => {
  const db = load();
  const changed = [];
  for (const user of await listDocs('users/')) {
    let touched = false;
    for (const bet of user.bets || []) {
      let betTouched = false;
      for (const l of bet.legs) {
        if (!l.key.startsWith('spr:')) continue;
        const [, team, line] = l.key.split(':');
        const g = db.games.find((x) => x.id === l.game);
        if (!g || isFinal(g) || g.status === 'postponed') continue;
        const side = Math.sign(Number(line)) * pk.SPREAD;
        const now = pk.markets(db, g).byKey[`spr:${team}:${side}`];
        if (!now || (l.key === now.key && l.odds === now.odds)) continue;
        changed.push(`@${user.name}: ${l.label} ${pk.mult(l.odds)} → ${now.label} ${pk.mult(now.odds)}`);
        Object.assign(l, { key: now.key, label: now.label, odds: now.odds });
        betTouched = true;
      }
      if (betTouched) { bet.odds = Math.round(bet.legs.reduce((x, l) => x * l.odds, 1) * 100) / 100; touched = true; }
    }
    if (touched) await putDoc(userKey(user.name), user);
  }
  res.type('text/plain').send(changed.length ? changed.join('\n') : 'No spread picks needed changing.');
});

app.post('/admin/pickem/:name/:action', requireAdmin, async (req, res) => {
  const name = String(req.params.name).toLowerCase();
  const user = pk.validName(name) ? await getDoc(userKey(name), { fresh: true }) : null;
  if (!user) return res.redirect('/admin/pickem');
  if (req.params.action === 'pin' && String(req.body.pin || '').length >= 4 && String(req.body.pin).length <= 72) Object.assign(user, pk.hashPin(String(req.body.pin)));
  else if (req.params.action === 'coins' && Number.isFinite(+req.body.amount) && Math.abs(+req.body.amount) <= 10000000) (user.bonuses = user.bonuses || []).push({ amount: Math.trunc(+req.body.amount), reason: 'Admin', at: new Date().toISOString() });
  else if (req.params.action === 'delete') { await deleteDoc(userKey(name)); return res.redirect('/admin/pickem?saved=1'); }
  else if (req.params.action === 'suspend') { user.noPicks = true; user.noPicksAt = new Date().toISOString(); }
  else if (req.params.action === 'unsuspend') { delete user.noPicks; delete user.noPicksAt; }
  else if (req.params.action === 'player') {
    // Link (or unlink) the account's real player. Games he has already played are paid as back
    // pay in one welcome popup, so they're marked seen instead of popping one by one.
    const db = load();
    const [team, pid] = String(req.body.player || '').split('|');
    const p = db.teams[team]?.roster.find((x) => x.id === pid);
    const now = user.player && PP.findPlayer(db, user.player);
    if (!req.body.player) delete user.player;
    else if (p && !(now && now.p === p)) {
      const link = { team, pid, name: p.name, at: new Date().toISOString() };
      user.player = { ...link, seen: PP.playerGames(db, link).map((x) => String(x.game.id)), welcomed: false };
    }
  }
  await putDoc(userKey(name), user);
  res.redirect('/admin/pickem?saved=1');
});

// ---------- admin: pick'em tendencies ----------
// 0-100 sliders that nudge Pick'em odds (50 = go by stats only). They never change real stats.
const TEND_TEAM = [['off', 'Offense', 'Scores a lot'], ['def', 'Defense', 'Holds the other team down'], ['int', 'Picks', 'Gets interceptions']];
const TEND_PLAYER = [['td', 'Scores TDs'], ['pass', 'Throws TDs'], ['int', 'Gets INTs']];
const tval = (o, k) => (o && Number.isFinite(+o[k]) ? +o[k] : 50);
function slider(name, v, label, drift = 0, o = {}) {
  const eff = Math.max(0, Math.min(100, v + drift));
  const autoTxt = (d) => (d ? `auto ${d > 0 ? '+' : ''}${d}` : 'auto 0');
  if (o.overall) return `<div class="tslider ovr" data-label="${esc(label)}"><input type="range" name="${name}" min="40" max="99" step="1" value="${v}" oninput="this.nextElementSibling.textContent=this.value"><output>${v}</output></div>`;
  return `<div class="tslider" data-v="${v}" data-label="${esc(label)}"><input type="range" name="${name}" min="0" max="100" step="5" value="${v}" data-drift="${drift}" oninput="const d=+this.dataset.drift,e=Math.max(0,Math.min(100,+this.value+d));this.nextElementSibling.textContent=this.value;this.parentElement.dataset.v=this.value;this.parentElement.querySelector('.eff b').textContent=e"><output>${v}</output>
    <small class="eff ${drift > 0 ? 'up' : drift < 0 ? 'down' : ''}" title="Automatic change from game results">${autoTxt(drift)} → <b>${eff}</b></small></div>`;
}
app.get('/admin/tendencies', requireAdmin, (req, res) => {
  const db = load();
  const teams = L.liveTeams(db);
  const drift = pk.tendDrift(db);
  const dT = (t, k) => drift.teams[t.id]?.[k] || 0, dP = (t, p, k) => drift.players[t.id + '|' + p.id]?.[k] || 0;
  res.send(layout(req, 'Tendencies', pageHead('Admin', "Pick'em Tendencies", "Slider = your starting point (0 very unlikely, 50 stats only, 100 very likely). After every game it adjusts automatically: up when a player or team produces, down a bit when they don't. The odds use the number after the arrow.") + `<div class="wrap">${adminNav('/admin/tendencies')}${savedMsg(req)}
    <form method="post" class="form tend">
      <div class="card"><div class="card-h"><h2>Teams</h2></div>
        <div class="tgrid tgrid-team"><span></span>${TEND_TEAM.map(([, n, d]) => `<span class="th-l"><b>${n}</b><small>${d}</small></span>`).join('')}
        ${teams.map((t) => `<span class="th">${logo(t, 28)} ${esc(t.name)}</span>${TEND_TEAM.map(([k, n]) => slider(`team.${t.id}.${k}`, tval(t.tend, k), n, dT(t, k))).join('')}`).join('')}</div>
      </div>
      ${teams.map((t) => `<div class="card"><div class="card-h"><h2 class="th">${logo(t, 28)} ${esc(t.name)} players</h2></div>
        <div class="tgrid tgrid-p"><span></span><span class="th-l"><b>Overall</b><small>How good &amp; impactful in a game (sets the rating)</small></span>${TEND_PLAYER.map(([, n]) => `<span class="th-l"><b>${n}</b></span>`).join('')}
        ${t.roster.map((p) => `<span class="plink">${avatar(t, p, 30)}${esc(p.name)}</span>${slider(`player.${t.id}.${p.id}.ovr`, overallOf(p) ?? scoutRating(pk.effTend(db), t, p), 'Overall', 0, { overall: true })}${TEND_PLAYER.map(([k, n]) => slider(`player.${t.id}.${p.id}.${k}`, tval(p.tend, k), n, dP(t, p, k))).join('')}`).join('')}</div>
      </div>`).join('')}
      <div class="savebar"><button type="button" class="btn ghost" onclick="this.form.querySelectorAll('.tslider:not(.ovr) input[type=range]').forEach(r=>{r.value=50;r.oninput()})">Reset skills to 50</button><button class="btn">Save tendencies</button></div>
    </form></div>`, { ticker: false }));
});
app.post('/admin/tendencies', requireAdmin, async (req, res) => {
  const db = load();
  const num = (v) => Math.max(0, Math.min(100, Math.round(+v)));
  for (const [key, v] of Object.entries(req.body)) {
    if (!Number.isFinite(+v)) continue;
    const parts = key.split('.');
    if (parts[0] === 'team' && parts.length === 3) {
      const t = db.teams[parts[1]];
      if (t && TEND_TEAM.some(([k]) => k === parts[2])) (t.tend = t.tend || {})[parts[2]] = num(v);
    } else if (parts[0] === 'player' && parts.length === 4) {
      const p = db.teams[parts[1]]?.roster.find((x) => x.id === parts[2]);
      if (p && parts[3] === 'ovr') (p.tend = p.tend || {}).ovr = Math.max(40, Math.min(99, Math.round(+v)));
      else if (p && TEND_PLAYER.some(([k]) => k === parts[3])) (p.tend = p.tend || {})[parts[3]] = num(v);
    }
  }
  await save();
  res.redirect('/admin/tendencies?saved=1');
});

app.get('/admin/bowls', requireAdmin, (req, res) => {
  const db = load();
  res.send(layout(req, 'Bowls', pageHead('Admin', 'Edit Bowls') + `<div class="wrap">${adminNav('/admin/bowls')}${savedMsg(req)}
    <form method="post" class="card form"><p class="muted">Rename bowls here. To change a bowl's date (like the Christmas Bowl), edit its game in the Games list.</p>
    <div class="fgrid">${db.bowls.map((b, i) => `<label>Bowl ${i + 1}<input name="name_${b.slug}" value="${esc(b.name)}"></label>`).join('')}</div>
    <div class="actions"><button class="btn">Save</button></div></form></div>`, { ticker: false }));
});
app.post('/admin/bowls', requireAdmin, async (req, res) => {
  const db = load();
  for (const b of db.bowls) if (req.body['name_' + b.slug]) b.name = String(req.body['name_' + b.slug]).slice(0, 60);
  await save();
  res.redirect('/admin/bowls?saved=1');
});

// ---------- MFL Cards & Survivor (fun.js) ----------
let ratingMemo = { at: 0, map: null };
function ratingOf(db, t, p) {
  if (!ratingMemo.map || Date.now() - ratingMemo.at > 3000) ratingMemo = { at: Date.now(), map: Object.fromEntries(ratings(db).map((x) => [x.p.id, x.r])) };
  return ratingMemo.map[p.id] ?? 60;
}
{ const funH = { esc, icon, logo, avatar, pts, coins, layout, pickHead, pickNav, pageHead, pk, TZ, load, save, getDoc, putDoc, listDocs, userKey, currentUser, loadAccount, accountOf, survivorNow, leaderboard, weeklyWinners, matchName, shortDate, time12, ratingOf, playerCard };
  require('./fun')(app, funH);
  require('./trading')(app, funH);
  require('./season')(app, funH);
  require('./cardbook')(app, funH); }

// The 4-team league pages (standings, Playoff picture, Archive, admin schedule tools); the old 2-team pages above step aside.
EX = require('./extras')(app, { esc, icon, logo, layout, pageHead, load, today, shortDate, avatar, playerUrl, ratings, gameMvp, isFinal, winner, gameCard, gameLabel });
LP = require('./leaguepages')(app, { extras: EX,  esc, icon, logo, layout, pageHead, gameCard, record, teamFull, shortDate, longDate, time12, load, save, today, requireAdmin, adminNav, TZ, pk, teamStats, gameLabel, scoreOf, wordScore });

tts.register(app, { currentUser, requireAdmin, load }); // before /arcade/:game
// Extras: Hit or Stand and 3D Dunk (and its Head to Head) are switched off with the other hidden games (arcade.js EXTRAS_OFF).
// Their code and records stay; a page goes back to Extras, anything else gets a 404.
app.use(['/arcade/hitorstand', '/arcade/blackjack', '/arcade/dunk3d'], (req, res, next) => {
  if (!require('./arcade').EXTRAS_OFF) return next();
  if (req.method === 'GET') return res.redirect(302, '/arcade');
  res.status(404).json({ ok: false, error: 'This is switched off for now.' });
});
arcadeApi = require('./arcade')(app, { assetUrl, esc, icon, layout, pk, TZ, load, getDoc, putDoc, listDocs, userKey, currentUser, loadAccount, accountOf, survivorNow, ratingOf, coins, shortDate, requireAdmin, adminNav, pageHead, save, sign });
// Head to Head (3D Blitz, live): its WebSocket is attached to each server app.listen() starts, below.
const versusApi = require('./versus')(app, { assetUrl, esc, icon, coins, layout, pageHead, pk, TZ, load, refresh, getDoc, putDoc, listDocs, userKey, currentUser, accountOf, survivorNow, sign, blitzData: arcadeApi.blitzData, dunkTeamFor: arcadeApi.dunkTeamFor, dunkPreview: arcadeApi.dunkPreview });
// The 3D Dunk Head to Head lobby page (/arcade/dunk3d/versus); it talks to the same connection versus.js serves, tagged for 3D Dunk.
try { require('./dunkpage')(app, { esc, icon, coins, layout, load, refresh, getDoc, userKey, currentUser, accountOf, survivorNow, assetUrl, results: versusApi.results }); } catch (e) { if (e.code !== 'MODULE_NOT_FOUND') throw e; }
// Every way to earn coins (/coins).
Object.assign(earnH, { esc, icon, layout, pageHead, load, currentUser, loadAccount, ACHIEVEMENT_COINS, dailyInfo, addDays, today, packPrices, arcade: () => arcadeApi, TZ, getDoc });
require('./earn')(app, earnH);
// The team panel for captains and reps: scoring, trades, team management (/team, /trade-rules).
require('./teampanel')(app, { load, save, esc, icon, layout, pageHead, currentUser, logo, avatar, today, TZ, requireAdmin, shortDate, time12, gameForm, readGame, statusBadge, gameLabel, slug, playsLeft, grantedPlays, intIn, tagName, playerUrl, shrinkLogos, LOGO_UPLOAD_SCRIPT, listDocs, pk, STATS, PENALTIES });

app.use((req, res) => res.status(404).send(layout(req, 'Not Found', pageHead('404', 'Page not found', '<a href="/">Back home →</a>'))));
// A server error shows a normal page (plain text made phones save it as a file), with no error details in it.
app.use((err, req, res, next) => {
  console.error(err);
  if (res.headersSent) return next(err);
  let page;
  try { page = layout(req, 'Something went wrong', pageHead('Oops', 'Something went wrong', 'Try again in a moment. <a href="javascript:history.back()">Go back</a> · <a href="/">Home →</a>')); }
  catch { page = '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>MFL</title><p style="font:16px system-ui,sans-serif;padding:24px">Something went wrong. Try again in a moment. <a href="/">Home</a></p>'; }
  res.status(500).type('html').send(page);
});

// AI text written before the no-betting-words rule: clean it once on startup.
function degambleAI(db) {
  const before = JSON.stringify([db.games, db.midweek, db.teamRecaps, db.teams]);
  for (const g of db.games) for (const k of ['aiRecap', 'aiPreview', 'aiBowlShow']) if (g[k]) g[k] = ai.degamble(g[k]);
  if (db.midweek) db.midweek = ai.degamble(db.midweek);
  if (db.teamRecaps) db.teamRecaps = ai.degamble(db.teamRecaps);
  for (const t of Object.values(db.teams)) for (const p of t.roster) if (p.aiScout) p.aiScout = ai.degamble(p.aiScout);
  return before !== JSON.stringify([db.games, db.midweek, db.teamRecaps, db.teams]);
}
// Name spelling fixes, applied once on startup everywhere a name appears (rosters, plays,
// transactions, AI text). Player ids and links stay the same.
const NAME_FIXES = [['Barrickman', 'Barickman']];
function fixNames(db) {
  let json = JSON.stringify(db), changed = false;
  for (const [from, to] of NAME_FIXES) if (json.includes(from)) { json = json.split(from).join(to); changed = true; }
  if (changed) { const fixed = JSON.parse(json); for (const k of Object.keys(fixed)) db[k] = fixed[k]; }
  return changed;
}
// Nov 6, 2026: players threw interceptions on purpose to the players people had picked, so the commissioner voided every pick
// on that day's game. Runs once: the marker is written before anything else, and the admin can untick it on the game.
function voidNov6(db) {
  db.fixes = db.fixes || {};
  if (db.fixes.void20261106) return false;
  const hit = db.games.filter((g) => g.date === '2026-11-06');
  db.fixes.void20261106 = { at: new Date().toISOString(), games: hit.map((g) => g.id) };
  for (const g of hit) { g.betsVoid = true; g.voidAt = g.voidAt || new Date().toISOString(); g.voidReason = g.voidReason || 'Interceptions thrown on purpose for picks'; }
  console.log(`voided every pick on ${hit.length} game(s) dated 2026-11-06: ${hit.map((g) => g.id).join(', ')}`);
  return true;
}
// Nov 7, 2026: someone with admin access gave out coins from the admin panel all through Nov 6 (billions to a few
// accounts). The commissioner had every account put back the way it was before the first gift: every admin gift is
// removed, and every pack, pick, card sale, accepted trade and Lineup change made from the first gift on is undone,
// site wide. Each account's undone records are kept in reverts/20261106/<name> so nothing is lost for good. Runs once:
// the marker is saved before anything changes.
// Nov 13, 2026: right after the pack prices went up, the commissioner had every pack opened in the five minutes before
// 20:16 UTC undone: the pack and its cards come off (a paid pack is refunded by that, a free one can be claimed again), and so do
// card sales of those cards and Lineups saved with them in the same minutes. What came off is kept in reverts/20261113/<name>.
// Runs once: the marker is saved before anything changes.
const UNDO_PACKS = { from: '2026-11-13T20:10:45.000Z', to: '2026-11-13T20:16:00.000Z' };
async function undoPacksOnce(db) {
  db.fixes = db.fixes || {};
  if (db.fixes.undoPacks20261113) return;
  db.fixes.undoPacks20261113 = { at: new Date().toISOString(), started: true };
  await save();
  const inWin = (x) => (x || '') >= UNDO_PACKS.from && (x || '') < UNDO_PACKS.to, report = { window: UNDO_PACKS, accounts: {} };
  try {
    for (const u0 of await listDocs('users/')) {
      const user = await getDoc(userKey(u0.name), { fresh: true }); if (!user) continue;
      const packs = (user.packs || []).filter((p) => inWin(p.at));
      if (!packs.length) continue;
      const gone = new Set(packs.flatMap((p) => p.cards || []));
      const sales = (user.pointBonuses || []).filter((b) => /^Sold /.test(b.reason || '') && inWin(b.at) && gone.has(String(b.reason).slice(5)));
      const lineups = (user.lineups || []).filter((l) => inWin(l.at) && (l.cards || []).some((id) => gone.has(id)));
      await putDoc(`reverts/20261113/${user.name}`, { name: user.name, window: UNDO_PACKS, at: new Date().toISOString(), packs, sales, lineups });
      user.packs = (user.packs || []).filter((p) => !packs.includes(p));
      user.pointBonuses = (user.pointBonuses || []).filter((b) => !sales.includes(b));
      const soldIds = sales.map((b) => String(b.reason).slice(5));
      user.sold = (() => { const a = [...(user.sold || [])]; for (const id of soldIds) { const i = a.lastIndexOf(id); if (i >= 0) a.splice(i, 1); } return a; })();
      user.lineups = (user.lineups || []).filter((l) => !lineups.includes(l));
      // a card traded away that came from an undone pack comes off the trade list too
      const own = {};
      for (const p of user.packs) for (const id of p.cards || []) own[id] = (own[id] || 0) + 1;
      for (const id of user.tradeIn || []) own[id] = (own[id] || 0) + 1;
      user.tradeOut = (user.tradeOut || []).filter((id) => { if (own[id] > 0) { own[id]--; return true; } return false; });
      await putDoc(userKey(user.name), user);
      report.accounts[user.name] = { packs: packs.length, refund: packs.reduce((t, p) => t + (Number(p.cost) || 0), 0), types: packs.map((p) => p.type), sales: sales.length, lineups: lineups.length };
    }
    db.fixes.undoPacks20261113 = { at: new Date().toISOString(), done: true, accounts: Object.keys(report.accounts).length };
    await putDoc('reverts/20261113/_report', report);
    console.log('undo of the packs opened 20:10:45-20:16 UTC on Nov 13:', JSON.stringify(report.accounts));
  } catch (e) { console.error('undoPacksOnce', e); }
  await save();
}
// Nov 14, 2026: the Week 1 packs were reworked (their own cards, new contents and prices), so every Week 1 pack opened so far
// is reversed: the pack and its cards come off (paid packs are refunded by that), and so do sales of those cards made since
// the packs went on sale, any Week 1 card in a trade or a Lineup, and open trade offers that hold cards no longer owned.
// The CT Film Session (added to Season 1 with Week 1, also reworked) is included. What came off is kept in reverts/week1/<name>.
// Runs once: the marker is saved before anything changes.
const WEEK1_UNDO = { types: new Set(['w1-rivalry', 'w1-potw', 'w1-vault', 'w1-chirp', 'w1-beef', 'w1-trash', 'w1-grudge', 'w1-bragging', 'w1-trophy', 's1p-film']), since: '2026-11-14T06:00:00.000Z' };
async function undoWeek1Once(db) {
  db.fixes = db.fixes || {};
  if (db.fixes.undoWeek1) return;
  db.fixes.undoWeek1 = { at: new Date().toISOString(), started: true };
  await save();
  const isW1Card = (id) => /:w1-/.test(String(id || '')), report = { accounts: {} };
  try {
    const users = await listDocs('users/');
    for (const u0 of users) {
      const user = await getDoc(userKey(u0.name), { fresh: true }); if (!user) continue;
      const packs = (user.packs || []).filter((p) => WEEK1_UNDO.types.has(p.type));
      const hasW1 = [...(user.tradeIn || []), ...(user.tradeOut || []), ...(user.sold || [])].some(isW1Card);
      if (!packs.length && !hasW1) continue;
      const gone = {};
      for (const p of packs) for (const id of p.cards || []) gone[id] = (gone[id] || 0) + 1;
      const left = { ...gone };
      const sales = (user.pointBonuses || []).filter((b) => { const m = /^Sold (.+)$/.exec(b.reason || ''); if (!m || (b.at || '') < WEEK1_UNDO.since || !(left[m[1]] > 0 || isW1Card(m[1]))) return false; if (left[m[1]] > 0) left[m[1]]--; return true; });
      await putDoc(`reverts/week1/${user.name}`, { name: user.name, at: new Date().toISOString(), packs, sales, tradeIn: (user.tradeIn || []).filter(isW1Card), tradeOut: (user.tradeOut || []).filter(isW1Card) });
      user.packs = (user.packs || []).filter((p) => !packs.includes(p));
      user.pointBonuses = (user.pointBonuses || []).filter((b) => !sales.includes(b));
      const soldIds = sales.map((b) => String(b.reason).slice(5));
      user.sold = (() => { const a = [...(user.sold || [])]; for (const id of soldIds) { const i = a.lastIndexOf(id); if (i >= 0) a.splice(i, 1); } return a.filter((id) => !isW1Card(id)); })();
      user.tradeIn = (user.tradeIn || []).filter((id) => !isW1Card(id));
      user.tradeOut = (user.tradeOut || []).filter((id) => !isW1Card(id));
      const own = cards.collection(user);
      user.tradeOut = (() => { const have = {}; for (const p of user.packs) for (const id of p.cards || []) have[id] = (have[id] || 0) + 1; for (const id of user.tradeIn) have[id] = (have[id] || 0) + 1; return user.tradeOut.filter((id) => { if (have[id] > 0) { have[id]--; return true; } return false; }); })();
      let lineups = 0;
      for (const l of user.lineups || []) if ((l.at || '') >= WEEK1_UNDO.since && (l.cards || []).some((id) => id && !own[id])) { l.cards = l.cards.map((id) => (id && own[id] ? id : '')); lineups++; }
      await putDoc(userKey(user.name), user);
      report.accounts[user.name] = { packs: packs.length, refund: packs.reduce((t, p) => t + (p.currency === 'coins' ? Number(p.cost) || 0 : 0), 0), types: packs.map((p) => p.type), sales: sales.length, lineups };
    }
    // open trade offers that hold a Week 1 card can't go through any more
    for (const t of await listDocs('cardtrades/')) if (t && t.status === 'open' && [...(t.give || []), ...(t.get || [])].some(isW1Card)) { t.status = 'cancelled'; t.note = (t.note ? t.note + ' · ' : '') + 'Cancelled: Week 1 cards were reset'; await putDoc('cardtrades/' + t.id, t); }
    db.fixes.undoWeek1 = { at: new Date().toISOString(), done: true, accounts: Object.keys(report.accounts).length };
    await putDoc('reverts/week1/_report', report);
    console.log('Week 1 packs reversed:', JSON.stringify(report.accounts));
  } catch (e) { console.error('undoWeek1Once', e); }
  await save();
}
// Nov 14, 2026 (later): Bragging Rights and the Rivalry Trophy Case were reworked again (cheaper, plus a Season 1 card), so
// every one opened before that is reversed the same way: refunded, its cards off, and its cards' sales, trades, open trade
// offers and Lineup slots reset (a 1/1 from one that was traded away comes back off the other account too). Kept in
// reverts/week1b/<name>. Runs once: the marker is saved before anything changes.
const WEEK1B_UNDO = { types: new Set(['w1-bragging', 'w1-trophy']), since: '2026-11-14T06:00:00.000Z' };
async function undoWeek1bOnce(db) {
  db.fixes = db.fixes || {};
  if (db.fixes.undoWeek1b) return;
  db.fixes.undoWeek1b = { at: new Date().toISOString(), started: true };
  await save();
  const report = { accounts: {} };
  try {
    const users = (await listDocs('users/')).map((u) => u.name);
    const goneOnes = new Set();
    // pass 1: the packs themselves
    for (const name of users) {
      const user = await getDoc(userKey(name), { fresh: true }); if (!user) continue;
      const packs = (user.packs || []).filter((p) => WEEK1B_UNDO.types.has(p.type));
      if (!packs.length) continue;
      const gone = {};
      for (const p of packs) for (const id of p.cards || []) { gone[id] = (gone[id] || 0) + 1; if (cards.cardInfo(db, id)?.one) goneOnes.add(id); }
      const left = { ...gone };
      const sales = (user.pointBonuses || []).filter((b) => { const m = /^Sold (.+)$/.exec(b.reason || ''); if (!m || (b.at || '') < WEEK1B_UNDO.since || !(left[m[1]] > 0)) return false; left[m[1]]--; return true; });
      await putDoc(`reverts/week1b/${user.name}`, { name: user.name, at: new Date().toISOString(), packs, sales });
      user.packs = (user.packs || []).filter((p) => !packs.includes(p));
      user.pointBonuses = (user.pointBonuses || []).filter((b) => !sales.includes(b));
      for (const b of sales) { const id = String(b.reason).slice(5), a = user.sold || [], i = a.lastIndexOf(id); if (i >= 0) a.splice(i, 1); }
      await putDoc(userKey(user.name), user);
      report.accounts[user.name] = { packs: packs.length, refund: packs.reduce((t, p) => t + (p.currency === 'coins' ? Number(p.cost) || 0 : 0), 0), sales: sales.length };
    }
    // pass 2: every account: a 1/1 from those packs comes off trades; nobody keeps a card they no longer own in a trade or Lineup
    for (const name of users) {
      const user = await getDoc(userKey(name), { fresh: true }); if (!user) continue;
      const tin = (user.tradeIn || []).filter((id) => !goneOnes.has(id)), tout = (user.tradeOut || []).filter((id) => !goneOnes.has(id));
      let changed = tin.length !== (user.tradeIn || []).length || tout.length !== (user.tradeOut || []).length;
      user.tradeIn = tin; user.tradeOut = tout;
      const have = {}; for (const p of user.packs || []) for (const id of p.cards || []) have[id] = (have[id] || 0) + 1; for (const id of user.tradeIn) have[id] = (have[id] || 0) + 1;
      const t2 = user.tradeOut.filter((id) => { if (have[id] > 0) { have[id]--; return true; } return false; });
      if (t2.length !== user.tradeOut.length) { user.tradeOut = t2; changed = true; }
      const own = cards.collection(user);
      for (const l of user.lineups || []) if ((l.at || '') >= WEEK1B_UNDO.since && (l.cards || []).some((id) => id && !own[id])) { l.cards = l.cards.map((id) => (id && own[id] ? id : '')); changed = true; }
      if (changed) { await putDoc(userKey(user.name), user); (report.accounts[user.name] = report.accounts[user.name] || {}).cleaned = true; }
    }
    for (const t of await listDocs('cardtrades/')) if (t && t.status === 'open' && [...(t.give || []), ...(t.get || [])].some((id) => goneOnes.has(id))) { t.status = 'cancelled'; t.note = (t.note ? t.note + ' · ' : '') + 'Cancelled: the pack these cards came from was reset'; await putDoc('cardtrades/' + t.id, t); }
    db.fixes.undoWeek1b = { at: new Date().toISOString(), done: true, accounts: Object.keys(report.accounts).length };
    await putDoc('reverts/week1b/_report', report);
    console.log('Bragging Rights / Trophy Case packs reversed:', JSON.stringify(report.accounts));
  } catch (e) { console.error('undoWeek1bOnce', e); }
  await save();
}
// Nov 15, 2026: the first GTA cards (the five launch packs) were replaced by the Cover and Vice City cards and taken out for good:
// every launch pack opened is refunded and its cards come off, with their sales, trades, open trade offers and Lineup slots.
// Kept in reverts/gta1/<name>. Runs once: the marker is saved before anything changes.
const GTA1_UNDO = { types: new Set(['gta-strip', 'gta-marina', 'gta-helipad', 'gta-supercar', 'gta-boxart']), since: '2026-11-15T00:00:00.000Z', card: /:set-gta-(base|silver|gold|prism|black|one)$/ };
// Dec 7, 2026: the commissioner gave Liam Bair (M&M) team panel access at the rep's level, as a helper (not the rep).
// Finds his account by the player it is linked to (else @liamb). Runs once.
async function liamHelperOnce(db) {
  db.fixes = db.fixes || {};
  if (db.fixes.liamHelper) return;
  try {
    const t = db.teams.mm, users = await listDocs('users/');
    const linked = users.filter((u) => u && u.name && u.player && u.player.pid === 'liam-bair');
    const u = linked.length === 1 ? linked[0] : users.find((x) => x && lc(x.name) === 'liamb');
    const name = u ? lc(u.name) : null;
    if (t && name && !TR.staffOf(db, name)) t.helpers = [...(t.helpers || []), name];
    db.fixes.liamHelper = { at: new Date().toISOString(), user: name, linked: linked.map((x) => lc(x.name)) };
    await save();
    console.log('liam helper', JSON.stringify(db.fixes.liamHelper));
  } catch (e) { console.error('liamHelperOnce', e); }
}
// Dec 7, 2026: @maddox is Maddox Marsaglia's second account; the commissioner gave it the captain's access on M&M too (a team's
// captains list can hold more than one account). Runs once.
// Dec 8, 2026: the commissioner cancelled the day's 4-team games and the 2-team Super Bowl was played as a make-up instead:
// No Fly Zone won "a lot" to "a little" (the words are the score; 1-0 behind them only decides the winner). Runs once.
function dec8Once(db) {
  db.fixes = db.fixes || {};
  if (db.fixes.dec8) return false;
  const day = '2026-12-08', at = new Date().toISOString();
  // Every 4-team game that day is off, even one a team already posted a score for (the game was never played).
  const off = db.games.filter((g) => g.era === 'four-team' && g.date === day && g.status !== 'postponed');
  for (const g of off) { g.status = 'postponed'; g.reason = 'Cancelled'; if (g.unplayed) g.unplayed.open = false; }
  const sb = db.games.find((g) => g.era === 'two-team' && g.archBowl === 'super-bowl');
  const nfz = sb && [sb.home, sb.away].find((id) => { const t = db.teams[id]; return t && (/no fly zone/i.test(t.name) || t.abbr === 'NFZ'); }) || (sb && [sb.home, sb.away].includes('xavier') ? 'xavier' : null);
  if (sb && nfz) {
    const home = sb.home === nfz;
    Object.assign(sb, { date: day, status: 'final', cancelled: false, reason: 'Make-up Super Bowl', homeScore: home ? 1 : 0, awayScore: home ? 0 : 1,
      scoreText: { home: home ? 'a lot' : 'a little', away: home ? 'a little' : 'a lot' } });
    const ab = ((db.archive && db.archive.bowls) || []).find((b) => b.slug === 'super-bowl'); if (ab) ab.date = day;
  }
  db.fixes.dec8 = { at, cancelled: off.map((g) => g.id), superBowl: sb ? sb.id : null, winner: nfz || null };
  console.log('dec 8', JSON.stringify(db.fixes.dec8));
  return true;
}
async function maddoxCaptainOnce(db) {
  db.fixes = db.fixes || {};
  if (db.fixes.maddoxCaptain) return;
  try {
    const t = db.teams.mm, name = 'maddox', u = await getDoc(userKey(name), { fresh: true });
    const other = TR.staffOf(db, name);
    const add = !!(t && u && (!other || other.team.id === 'mm') && !TR.isCaptainOf(t, name));
    if (add) { t.reps = (t.reps || []).filter((n) => lc(n) !== name); t.helpers = (t.helpers || []).filter((n) => lc(n) !== name); t.captains = [...(t.captains || []), name]; }
    db.fixes.maddoxCaptain = { at: new Date().toISOString(), added: add, account: !!u, other: other ? other.team.id : null };
    await save();
    console.log('maddox captain', JSON.stringify(db.fixes.maddoxCaptain));
  } catch (e) { console.error('maddoxCaptainOnce', e); }
}
async function undoGta1Once(db) {
  db.fixes = db.fixes || {};
  if (db.fixes.undoGta1) return;
  db.fixes.undoGta1 = { at: new Date().toISOString(), started: true };
  await save();
  const old = (id) => GTA1_UNDO.card.test(String(id || '')), report = { accounts: {} };
  try {
    for (const u0 of await listDocs('users/')) {
      const user = await getDoc(userKey(u0.name), { fresh: true }); if (!user) continue;
      const packs = (user.packs || []).filter((p) => GTA1_UNDO.types.has(p.type));
      const sales = (user.pointBonuses || []).filter((b) => { const m = /^Sold (.+)$/.exec(b.reason || ''); return m && old(m[1]); });
      const touched = packs.length || sales.length || [...(user.tradeIn || []), ...(user.tradeOut || []), ...(user.sold || [])].some(old);
      if (!touched) continue;
      await putDoc(`reverts/gta1/${user.name}`, { name: user.name, at: new Date().toISOString(), packs, sales, tradeIn: (user.tradeIn || []).filter(old), tradeOut: (user.tradeOut || []).filter(old) });
      user.packs = (user.packs || []).filter((p) => !packs.includes(p));
      user.pointBonuses = (user.pointBonuses || []).filter((b) => !sales.includes(b));
      user.sold = (user.sold || []).filter((id) => !old(id));
      user.tradeIn = (user.tradeIn || []).filter((id) => !old(id));
      user.tradeOut = (user.tradeOut || []).filter((id) => !old(id));
      const own = cards.collection(user);
      let lineups = 0;
      for (const l of user.lineups || []) if ((l.at || '') >= GTA1_UNDO.since && (l.cards || []).some((id) => id && !own[id])) { l.cards = l.cards.map((id) => (id && own[id] ? id : '')); lineups++; }
      await putDoc(userKey(user.name), user);
      report.accounts[user.name] = { packs: packs.length, refund: packs.reduce((t, p) => t + (p.currency === 'coins' ? Number(p.cost) || 0 : 0), 0), sales: sales.length, lineups };
    }
    for (const t of await listDocs('cardtrades/')) if (t && t.status === 'open' && [...(t.give || []), ...(t.get || [])].some(old)) { t.status = 'cancelled'; t.note = (t.note ? t.note + ' · ' : '') + 'Cancelled: the first GTA cards were taken out'; await putDoc('cardtrades/' + t.id, t); }
    db.fixes.undoGta1 = { at: new Date().toISOString(), done: true, accounts: Object.keys(report.accounts).length };
    await putDoc('reverts/gta1/_report', report);
    console.log('GTA launch packs reversed:', JSON.stringify(report.accounts));
  } catch (e) { console.error('undoGta1Once', e); }
  await save();
}
const REVERT_FROM = '2026-11-06T16:55:28.000Z'; // just before the first admin gift (finnhop, 16:55:28.998)
async function revertGiftsOnce(db) {
  db.fixes = db.fixes || {};
  if (db.fixes.revertGifts20261106) return;
  db.fixes.revertGifts20261106 = { at: new Date().toISOString(), started: true };
  await save();
  const report = { cutoff: REVERT_FROM, accounts: {}, trades: 0 };
  try {
    const users = await listDocs('users/');
    // the cutoff: the earliest admin gift on Nov 6 (no later than REVERT_FROM)
    let T = REVERT_FROM;
    for (const u of users) for (const b of u.bonuses || []) if (b.reason === 'Admin' && b.at >= '2026-11-06T00:00:00Z' && b.at < T) T = b.at;
    report.cutoff = T;
    const docs = {};
    const fresh = async (n) => docs[n] || (docs[n] = await getDoc(userKey(n), { fresh: true }));
    // trades accepted from the cutoff on: take the cards back to where they were
    const trades = (await listDocs('cardtrades/')).filter((t) => t.status === 'accepted' && (t.doneAt || '') >= T);
    const drop = (arr, ids) => { arr = [...(arr || [])]; for (const id of ids) { const i = arr.lastIndexOf(id); if (i >= 0) arr.splice(i, 1); } return arr; };
    for (const t of trades) {
      const from = await fresh(t.from), to = await fresh(t.to);
      if (from) { from.tradeOut = drop(from.tradeOut, t.give); from.tradeIn = drop(from.tradeIn, t.get); }
      if (to) { to.tradeIn = drop(to.tradeIn, t.give); to.tradeOut = drop(to.tradeOut, t.get); }
      t.status = 'reverted'; t.revertedAt = new Date().toISOString();
      await putDoc('cardtrades/' + String(t.id || '').replace(/[^a-z0-9]/gi, ''), t);
      report.trades++;
    }
    for (const u0 of users) {
      const user = await fresh(u0.name); if (!user) continue;
      const late = (x) => (x || '') >= T;
      const gifts = (user.bonuses || []).filter((b) => b.reason === 'Admin' && late(b.at));
      const packs = (user.packs || []).filter((p) => late(p.at));
      const bets = (user.bets || []).filter((b) => late(b.placed));
      const sales = (user.pointBonuses || []).filter((b) => /^Sold /.test(b.reason || '') && late(b.at));
      const lineups = (user.lineups || []).filter((l) => late(l.at));
      const touched = trades.some((t) => t.from === user.name || t.to === user.name);
      if (!gifts.length && !packs.length && !bets.length && !sales.length && !lineups.length && !touched) continue;
      await putDoc(`reverts/20261106/${user.name}`, { name: user.name, cutoff: T, at: new Date().toISOString(), gifts, packs, bets, sales, lineups });
      user.bonuses = (user.bonuses || []).filter((b) => !gifts.includes(b));
      user.packs = (user.packs || []).filter((p) => !packs.includes(p));
      user.bets = (user.bets || []).filter((b) => !bets.includes(b));
      user.pointBonuses = (user.pointBonuses || []).filter((b) => !sales.includes(b));
      user.sold = drop(user.sold, sales.map((b) => String(b.reason).slice(5)));
      user.lineups = (user.lineups || []).filter((l) => !lineups.includes(l));
      // a card sold or traded away that the account no longer has (it came from an undone pack) comes off too
      const own = {};
      for (const p of user.packs) for (const id of p.cards || []) own[id] = (own[id] || 0) + 1;
      for (const id of user.tradeIn || []) own[id] = (own[id] || 0) + 1;
      const keep = (list) => (list || []).filter((id) => { if (own[id] > 0) { own[id]--; return true; } return false; });
      user.tradeOut = keep(user.tradeOut);
      const soldBefore = user.sold.length; user.sold = keep(user.sold);
      if (user.sold.length < soldBefore) { const gone = soldBefore - user.sold.length; let n = 0; user.pointBonuses = [...user.pointBonuses].reverse().filter((b) => !(/^Sold /.test(b.reason || '') && n < gone && ++n)).reverse(); }
      await putDoc(userKey(user.name), user);
      report.accounts[user.name] = { gifts: gifts.length, giftCoins: gifts.reduce((t, b) => t + (Number(b.amount) || 0), 0), packs: packs.length, bets: bets.length, sales: sales.length, lineups: lineups.length };
    }
    db.fixes.revertGifts20261106 = { at: new Date().toISOString(), done: true, cutoff: T, accounts: Object.keys(report.accounts).length, trades: report.trades };
    await putDoc('reverts/20261106/_report', report);
    console.log('revert of the Nov 6 admin gifts:', JSON.stringify(db.fixes.revertGifts20261106));
  } catch (e) {
    db.fixes.revertGifts20261106 = { ...db.fixes.revertGifts20261106, error: String(e && e.message || e) };
    console.error('revert of the Nov 6 admin gifts failed', e);
  }
  await save();
}
// Nov 7, 2026, part 2: the commissioner also had the Arcade put back for every account that got admin-panel coins: every
// Arcade game they played from the cutoff on is removed. A Double or Nothing / Double or Double run that started before
// the cutoff goes back to how it stood then (a won step they had played on from gets its cash-out choice back). A Head to
// Head game is removed for both players. Removed records are kept in reverts/20261106-arcade/<name>. Runs once.
async function revertArcadeOnce(db) {
  db.fixes = db.fixes || {};
  if (db.fixes.revertArcade20261106) return;
  const g0 = db.fixes.revertGifts20261106;
  if (!g0 || !g0.done) return; // only after the gift rollback has finished
  db.fixes.revertArcade20261106 = { at: new Date().toISOString(), started: true };
  await save();
  const T = g0.cutoff || REVERT_FROM, report = { cutoff: T, accounts: {} };
  try {
    const gifted = new Set((await listDocs('reverts/20261106/')).filter((d) => d && d.name && (d.gifts || []).length).map((d) => d.name));
    const users = await listDocs('users/');
    // Head to Head games from the cutoff on that a gifted account played: gone for both players
    const vsIds = new Set();
    for (const u of users) if (gifted.has(u.name)) for (const m of u.arcade || []) if (m.versus && (m.at || '') >= T) vsIds.add(m.versus.id);
    for (const u0 of users) {
      const mine = gifted.has(u0.name), arc = u0.arcade || [];
      const hit = arc.filter((m) => (m.at || '') >= T && (mine || (m.versus && vsIds.has(m.versus.id))));
      if (!hit.length) continue;
      const user = await getDoc(userKey(u0.name), { fresh: true });
      const ids = new Set(hit.map((m) => m.id));
      const removed = (user.arcade || []).filter((m) => ids.has(m.id));
      user.arcade = (user.arcade || []).filter((m) => !ids.has(m.id));
      // runs that started before the cutoff: the last step left goes back to how it stood
      const runs = new Set(removed.filter((m) => m.run).map((m) => m.run.id)), restored = [];
      for (const rid of runs) {
        const left = user.arcade.filter((m) => m.run && m.run.id === rid).sort((a, b) => a.run.step - b.run.step);
        const last = left[left.length - 1];
        if (last && last.status === 'won' && last.run.rolled && !last.run.cashedOut) { delete last.run.rolled; last.run.pending = true; last.payout = 0; restored.push(`${rid} step ${last.run.step}`); }
      }
      await putDoc(`reverts/20261106-arcade/${user.name}`, { name: user.name, cutoff: T, at: new Date().toISOString(), removed, restored });
      await putDoc(userKey(user.name), user);
      report.accounts[user.name] = { removed: removed.length, net: removed.reduce((t, m) => t + require('./arcade').EARN.matchNet(m), 0), restored, gifted: mine };
    }
    db.fixes.revertArcade20261106 = { at: new Date().toISOString(), done: true, cutoff: T, accounts: Object.keys(report.accounts).length };
    await putDoc('reverts/20261106-arcade/_report', report);
    console.log('arcade rollback for gifted accounts:', JSON.stringify(report));
  } catch (e) {
    db.fixes.revertArcade20261106 = { ...db.fixes.revertArcade20261106, error: String(e && e.message || e) };
    console.error('arcade rollback failed', e);
  }
  await save();
}
// Part 3: an account that got admin-panel coins and is below 0 once its Arcade games were taken back had spent coins that
// came from the hack after the first rollback ran (packs bought with Arcade winnings the gifts paid for). Its packs and
// picks from the cutoff on are undone too. Runs once, after the Arcade rollback; kept in reverts/20261106-late/<name>.
async function revertLateOnce(db) {
  db.fixes = db.fixes || {};
  if (db.fixes.revertLate20261106) return;
  const a0 = db.fixes.revertArcade20261106, T = (db.fixes.revertGifts20261106 || {}).cutoff || REVERT_FROM;
  if (!a0 || !a0.done) return;
  db.fixes.revertLate20261106 = { at: new Date().toISOString(), started: true };
  await save();
  const done = [];
  try {
    const gifted = new Set((await listDocs('reverts/20261106/')).filter((d) => d && d.name && (d.gifts || []).length).map((d) => d.name));
    const sv0 = await survivorNow(db);
    for (const name of gifted) {
      const user = await getDoc(userKey(name), { fresh: true });
      if (!user || accountOf(db, user, sv0).balance >= 0) continue;
      const packs = (user.packs || []).filter((p) => (p.at || '') >= T), bets = (user.bets || []).filter((b) => (b.placed || '') >= T);
      if (!packs.length && !bets.length) continue;
      await putDoc(`reverts/20261106-late/${name}`, { name, cutoff: T, at: new Date().toISOString(), packs, bets });
      user.packs = (user.packs || []).filter((p) => !packs.includes(p));
      user.bets = (user.bets || []).filter((b) => !bets.includes(b));
      await putDoc(userKey(name), user);
      done.push({ name, packs: packs.length, bets: bets.length });
    }
    db.fixes.revertLate20261106 = { at: new Date().toISOString(), done: true, accounts: done };
    console.log('late rollback:', JSON.stringify(done));
  } catch (e) {
    db.fixes.revertLate20261106 = { ...db.fixes.revertLate20261106, error: String(e && e.message || e) };
    console.error('late rollback failed', e);
  }
  await save();
}
// Nov 11, 2026: the new 12:35s logo was uploaded as a round badge in the middle of a wide transparent canvas, so it showed at half
// size in every square logo spot. Swap that exact upload (matched by its bytes) for the same badge trimmed to a square; a newer
// upload is left alone (the admin upload trims empty margins itself now).
function squarePedonLogo(db) {
  const t = db.teams && db.teams.pedon, m = t && /^data:image\/png;base64,(.+)$/.exec(t.logo || '');
  if (!m) return false;
  const h = require('crypto').createHash('sha256').update(Buffer.from(m[1], 'base64')).digest('hex');
  if (h !== '744b2ce12112252155eb353f5baffc70b731756658348493a973d12dba6a424e') return false;
  try { t.logo = 'data:image/png;base64,' + require('fs').readFileSync(path.join(__dirname, 'fixes/pedon-logo-1235s.png')).toString('base64'); console.log('pedon logo squared'); return true; }
  catch (e) { console.error('pedon logo fix failed', e.message); return false; }
}
// Team logos uploaded as huge PNGs get shrunk to 256px (pages and caches stay small).
function shrinkLogos(db) {
  let changed = false;
  for (const t of Object.values(db.teams)) {
    const m = /^data:image\/png;base64,(.+)$/.exec(t.logo || '');
    if (!m || m[1].length < 400 * 1024) continue;
    try {
      const small = require('./shrinkpng').shrinkPng(Buffer.from(m[1], 'base64'));
      if (small) { t.logo = 'data:image/png;base64,' + small.toString('base64'); changed = true; console.log(`Shrunk ${t.id} logo: ${m[1].length} -> ${t.logo.length}`); }
    } catch (e) { console.error('logo shrink failed', t.id, e.message); }
  }
  return changed;
}

// ---------- the switch to the 4-team league (admin) ----------
// Every account's coins worked out on a db: total and the parts, for the before/after check.
function coinTable(db, users) {
  const st = sv.survivorState(db, users, TZ), out = {};
  for (const u of users) {
    const a = accountOf(db, u, st), P = a.points || {};
    out[u.name] = { balance: a.balance, picks: P.picks || 0, lineup: P.fantasy || 0, survivor: P.survivor || 0, player: P.player || 0, extra: (P.arcade || 0) + (P.challenges || 0) + (P.checkins || 0) + (P.achieve || 0) };
  }
  return out;
}
// Run the switch on a copy and compare every account's coins. Nothing is saved.
async function fourTeamDryRun(db0, cutover) {
  const users = await listDocs('users/');
  const before = coinTable(db0, users);
  const db1 = JSON.parse(JSON.stringify(db0));
  const report = L.migrateToFour(db1, { cutover });
  const after = report.ok ? coinTable(db1, users) : before;
  const diffs = [];
  for (const u of users) {
    const b = before[u.name], x = after[u.name], parts = {};
    for (const k of Object.keys(b)) if (b[k] !== x[k]) parts[k] = [b[k], x[k]];
    if (Object.keys(parts).length) diffs.push({ name: u.name, parts });
  }
  return { report, users: users.length, diffs, db1 };
}
app.get('/admin/four', requireAdmin, async (req, res, next) => {
  try {
    const db = load(), cutover = /^\d{4}-\d{2}-\d{2}$/.test(req.query.cutover || '') ? req.query.cutover : L.CUTOVER;
    let body = '';
    if (L.isFour(db)) body = `<div class="card"><p><b>Done.</b> The league switched to 4 teams on ${esc(db.league.migratedAt || '')} (first game day ${esc(db.league.cutover)}).</p></div>`;
    else {
      const r = await fourTeamDryRun(db, cutover), rep = r.report;
      const row = (d) => `<tr><td class="l">@${esc(d.name)}</td><td class="l">${Object.entries(d.parts).map(([k, [b, a]]) => `${esc(k)}: ${b.toLocaleString('en-US')} → ${a.toLocaleString('en-US')}`).join('<br>')}</td></tr>`;
      body = `<div class="card"><div class="card-h"><h2>Dry run</h2><span class="muted sm">nothing saved</span></div>
        <p>First game day: <b>${esc(cutover)}</b>. Old 2-team games from then on that were still scheduled: <b>${rep.cancelled}</b> (they become postponed, so their picks are refunded). New games: <b>${rep.created}</b>.</p>
        <p>Players placed: ${rep.moved.length}. ${rep.missing.length ? `<b class="err">Not found: ${esc(rep.missing.join(', '))}</b>` : 'Everyone on the sheet was found.'} ${rep.unplaced.length ? `<b class="err">On the old rosters but not on the sheet: ${esc(rep.unplaced.join(', '))}</b>` : ''}</p>
        <p>Accounts checked: <b>${r.users}</b>. Accounts whose coins change: <b>${r.diffs.length}</b>${r.diffs.length ? ' (a change only in <b>picks</b> is a refund of an open pick on a replaced game; anything else needs a look before switching)' : ' — nobody\'s coins change.'}</p>
        ${r.diffs.length ? `<div class="scroll"><table class="tbl"><thead><tr><th class="l">Account</th><th class="l">Before → after</th></tr></thead><tbody>${r.diffs.map(row).join('')}</tbody></table></div>` : ''}
        <form method="post" action="/admin/four" onsubmit="return confirm('Switch the league to 4 teams now? A full backup is saved first.')"><input type="hidden" name="cutover" value="${esc(cutover)}"><div class="actions"><button class="btn">Switch to the 4-team league</button></div></form></div>`;
    }
    res.send(layout(req, '4-team switch', pageHead('Admin', 'Switch to 4 teams', 'Archive the 2-team games, create Nightmare Squad, The Big Boys, The Footballers and M&M, and build the schedule.') + `<div class="wrap">${adminNav('/admin/four')}${savedMsg(req)}${body}</div>`, { ticker: false }));
  } catch (e) { next(e); }
});
// Launch, once, on the first start of this version (the owner asked for it to be done for him rather than from /admin/four):
// switch to the 4-team league (full backup in reverts/pre-four first, like the admin button), then give each team's
// captain and rep seat to the account linked to that real player, when there is one. Seats with no linked account stay
// empty for /admin/roles. Never runs again (db.league.autoLaunch), so later changes on /admin/roles stick.
async function launchFourOnce() {
  let db = load();
  if (!L.isFour(db)) {
    await putDoc('reverts/pre-four', { at: new Date().toISOString(), db: JSON.parse(JSON.stringify(db)) });
    const rep = L.migrateToFour(db, { cutover: L.CUTOVER });
    if (!rep.ok) { console.error('4-team switch did not run', rep); return; }
    await save();
    console.log('4-team switch done');
  }
  db = load();
  if (db.league.autoLaunch) return;
  const users = await listDocs('users/'), seats = [];
  for (const t of L.liveTeams(db)) {
    for (const [role, pid] of [['captains', t.captainPid], ['reps', t.repPid]]) {
      if (!pid || (t[role] || []).length) continue;
      const linked = users.filter((x) => x && x.name && x.player && x.player.pid === pid), u = linked.length === 1 ? linked[0] : null; // two accounts on one player: leave it to the owner
      if (!u || TR.staffOf(db, lc(u.name))) { seats.push({ team: t.id, role, pid, user: null, linked: linked.map((x) => lc(x.name)) }); continue; }
      t[role] = [lc(u.name)];
      seats.push({ team: t.id, role, pid, user: lc(u.name) });
    }
  }
  db.league.autoLaunch = { at: new Date().toISOString(), seats };
  await save();
  console.log('captain and rep seats', JSON.stringify(seats));
}
app.post('/admin/four', requireAdmin, async (req, res, next) => {
  try {
    const db = load();
    if (L.isFour(db)) return res.redirect('/admin/four');
    const cutover = /^\d{4}-\d{2}-\d{2}$/.test(req.body.cutover || '') ? req.body.cutover : L.CUTOVER;
    await putDoc('reverts/pre-four', { at: new Date().toISOString(), db: JSON.parse(JSON.stringify(db)) });
    const rep = L.migrateToFour(db, { cutover });
    if (!rep.ok) return res.redirect('/admin/four');
    await save();
    res.redirect('/admin/four?saved=1');
  } catch (e) { next(e); }
});
// Local check (never on the server): MFL_FOURTEST=1 node server.js prints the dry run and exits.
if (process.env.MFL_FOURTEST) {
  refresh().then(async (db) => {
    const r = await fourTeamDryRun(db, process.env.MFL_FOURTEST_CUTOVER || L.CUTOVER);
    console.log(JSON.stringify({ report: { ...r.report, moved: r.report.moved.length }, users: r.users, diffs: r.diffs }, null, 1));
    process.exit(0);
  });
}

if (require.main === module && !process.env.MFL_FOURTEST) {
  refresh().then(async (db) => { const sq = squarePedonLogo(db), a = shrinkLogos(db) || sq, b = degambleAI(db), c = fixNames(db), d = voidNov6(db), e = schoolDays(db), f = dec8Once(db); if (a || b || c || d || e || f) await save(); await revertGiftsOnce(db); await revertArcadeOnce(db); await revertLateOnce(db); await undoPacksOnce(db); await undoWeek1Once(db); await undoWeek1bOnce(db); await undoGta1Once(db); await launchFourOnce(); await liamHelperOnce(db); await maddoxCaptainOnce(db); }).catch((e) => console.error(e));
  versusApi.attach(app.listen(PORT, () => console.log(`MFL running on :${PORT}`)));
  scheduleAI(15000); // catch up on anything that changed while the server was down
  tts.startAuto(load); // make any missing voice clips now and every 6 hours
  // On Railway also listen on a fixed port, for the TCP proxy Vercel forwards to.
  if (process.env.RAILWAY_ENVIRONMENT && String(PORT) !== '8080') versusApi.attach(app.listen(8080, () => console.log('MFL also on :8080')));
}
module.exports = app;
