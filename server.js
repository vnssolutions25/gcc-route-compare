// GCC Route Compare - pilot app by VnS Solutions
// Step 2: accounts, 3-day trial, offline-invoiced subscriptions, admin console
const express = require('express');
const session = require('express-session');
const PgStore = require('connect-pg-simple')(session);
const { Pool } = require('pg');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const engine = require('./engine');
const DATA = require('./sample-data');

// ---------- settings (change these on Render, not in code) ----------
const TRIAL_DAYS = parseInt(process.env.TRIAL_DAYS || '3', 10);
const AUTO_TRIAL = (process.env.AUTO_TRIAL || 'no').toLowerCase() === 'yes'; // yes = trial starts at sign-up
const CONTACT_EMAIL = process.env.CONTACT_EMAIL || 'info@vnssolutions.example';
const IS_PROD = process.env.NODE_ENV === 'production';
const MAX_QUERIES_PER_DAY = parseInt(process.env.MAX_QUERIES_PER_DAY || '25', 10);
const HISTORY_DAYS = 15;

if (!process.env.DATABASE_URL) { console.error('DATABASE_URL is missing'); process.exit(1); }
if (IS_PROD && !process.env.SESSION_SECRET) { console.error('SESSION_SECRET is missing'); process.exit(1); }

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.PGSSL === 'off' ? false : { rejectUnauthorized: false }
});
const q = (text, params) => pool.query(text, params);

// ---------- database tables ----------
async function initDb() {
  await q(`CREATE TABLE IF NOT EXISTS users (
    id SERIAL PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    company TEXT NOT NULL,
    job_title TEXT NOT NULL,
    country TEXT,
    role TEXT NOT NULL DEFAULT 'user',
    status TEXT NOT NULL DEFAULT 'pending',
    access_type TEXT NOT NULL DEFAULT 'none',
    access_end TIMESTAMPTZ,
    notes TEXT DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_login_at TIMESTAMPTZ
  )`);
  await q(`CREATE UNIQUE INDEX IF NOT EXISTS users_email_idx ON users (lower(email))`);
  await q(`CREATE TABLE IF NOT EXISTS access_grants (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    grant_type TEXT NOT NULL,
    starts_at TIMESTAMPTZ NOT NULL,
    ends_at TIMESTAMPTZ NOT NULL,
    invoice_no TEXT,
    amount NUMERIC,
    currency TEXT,
    payment_received_on DATE,
    note TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
  await q(`CREATE TABLE IF NOT EXISTS queries (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    params JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
  await q(`CREATE INDEX IF NOT EXISTS queries_user_idx ON queries (user_id, created_at)`);
  // first admin account, created once from settings
  const ae = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  const ap = process.env.ADMIN_PASSWORD || '';
  if (ae && ap) {
    const ex = await q('SELECT id FROM users WHERE lower(email)=$1', [ae]);
    if (!ex.rows.length) {
      const hash = await bcrypt.hash(ap, 12);
      await q(`INSERT INTO users (name,email,password_hash,company,job_title,role,status)
               VALUES ('Administrator',$1,$2,'VnS Solutions','Admin','admin','active')`, [ae, hash]);
      console.log('Admin account created for ' + ae);
    }
  }
}

// ---------- small helpers ----------
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const DAY = 86400000;
const addDays = (d, n) => new Date(d.getTime() + n * DAY);
const addMonths = (d, n) => { const r = new Date(d.getTime()); r.setUTCMonth(r.getUTCMonth() + n); return r; };
const fmt = d => d ? new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }).format(new Date(d)) + ' UTC' : '-';
const fmtDay = d => d ? new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(d)) : '-';
const daysLeft = d => Math.ceil((new Date(d).getTime() - Date.now()) / DAY);

// The single rule that decides who gets full access
function accessState(u) {
  if (u.role === 'admin') return { ok: true, key: 'admin', label: 'Administrator' };
  if (u.status === 'suspended') return { ok: false, key: 'suspended', label: 'Suspended' };
  if (u.status === 'pending') return { ok: false, key: 'pending', label: 'Awaiting approval' };
  if (u.access_end && new Date(u.access_end) > new Date()) {
    const n = daysLeft(u.access_end);
    return { ok: true, key: u.access_type, label: (u.access_type === 'trial' ? 'Trial' : 'Subscription') + ' (' + n + (n === 1 ? ' day' : ' days') + ' left)' };
  }
  return { ok: false, key: 'expired', label: 'Expired' };
}

// ---------- page layout ----------
const CSS = `
*{box-sizing:border-box}body{margin:0;font-family:Segoe UI,Calibri,Arial,sans-serif;color:#1B2A3A;background:#EEF3F8}
header{background:#0B2545;color:#fff;padding:14px 24px;display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px}
header a,header button{color:#fff;text-decoration:none;margin-left:16px;background:none;border:0;font:inherit;cursor:pointer}
.brand{font-weight:700;letter-spacing:.5px}.brand span{color:#E8A33D}
main{max-width:1100px;margin:24px auto;padding:0 16px}
.card{background:#fff;border-radius:10px;padding:20px;margin-bottom:18px;box-shadow:0 1px 3px rgba(0,0,0,.08)}
h1{font-size:24px;margin:0 0 12px}h2{font-size:18px;margin:0 0 10px}
label{display:block;font-size:13px;margin:10px 0 4px;color:#44566a}
input,select,textarea{width:100%;padding:9px;border:1px solid #c5d1dc;border-radius:6px;font:inherit}
button.btn,a.btn{display:inline-block;background:#0B6E99;color:#fff;border:0;border-radius:6px;padding:9px 16px;font:inherit;cursor:pointer;text-decoration:none;margin-top:12px}
button.btn.alt{background:#6C7A89}button.btn.warn{background:#C8553D}
table{width:100%;border-collapse:collapse;font-size:14px}th{background:#0B2545;color:#fff;text-align:left;padding:8px}td{padding:8px;border-bottom:1px solid #e3eaf0;vertical-align:top}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin-bottom:18px}
.stat{background:#fff;border-radius:10px;padding:14px;box-shadow:0 1px 3px rgba(0,0,0,.08)}.stat b{display:block;font-size:26px;color:#0B6E99}
.two{display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:18px}
.msg{padding:10px 14px;border-radius:6px;margin-bottom:14px}.err{background:#fde8e4;color:#8a2a18}.ok{background:#e1f3ee;color:#16604f}
.tag{display:inline-block;padding:2px 8px;border-radius:10px;font-size:12px;background:#e3eaf0}
.tag.active,.tag.trial,.tag.subscription{background:#e1f3ee;color:#16604f}.tag.pending{background:#fff3d9;color:#8a5b00}.tag.expired,.tag.suspended{background:#fde8e4;color:#8a2a18}
.filters a{margin-right:10px;color:#0B6E99}small{color:#6C7A89}
.scroll{overflow-x:auto}.rt{min-width:980px}.rt td{font-size:14px}.rt td small{display:block;margin-top:2px}
.risk{display:inline-block;padding:3px 9px;border-radius:10px;font-weight:600;font-size:13px;color:#fff}
.r1{background:#2A9D8F}.r2{background:#8AB17D;color:#1B2A3A}.r3{background:#E8A33D;color:#1B2A3A}.r4{background:#D9622B}.r5{background:#8B1E1E}
.badge{display:inline-block;margin:3px 4px 0 0;padding:1px 8px;border-radius:10px;font-size:12px;background:#0B6E99;color:#fff}
.pick{border-left:4px solid #0B6E99}.row3{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:12px;margin-bottom:18px}
.base td{background:#fbf4ee}.warn{background:#fff8e6;border-left:4px solid #E8A33D;padding:10px 14px;margin:6px 0;border-radius:4px;font-size:14px}
.form2{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:0 18px}
`;
function csrfToken(req) { if (!req.session.csrf) req.session.csrf = crypto.randomBytes(16).toString('hex'); return req.session.csrf; }
const csrfField = req => `<input type="hidden" name="_csrf" value="${csrfToken(req)}">`;
function page(req, title, body) {
  const u = req.user;
  const nav = u
    ? `<a href="/app">Dashboard</a>${u.role === 'admin' ? '<a href="/admin">Admin</a>' : ''}
       <form method="post" action="/logout" style="display:inline">${csrfField(req)}<button>Sign out</button></form>`
    : `<a href="/login">Sign in</a><a href="/signup">Create account</a>`;
  const flash = req.session.flash ? `<div class="msg ${req.session.flash.type}">${esc(req.session.flash.text)}</div>` : '';
  delete req.session.flash;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} | GCC Route Compare</title><style>${CSS}</style></head><body>
<header><div class="brand">VnS Solutions <span>|</span> GCC Route Compare</div><nav>${nav}</nav></header>
<main>${flash}${body}</main></body></html>`;
}
const flash = (req, type, text) => { req.session.flash = { type, text }; };

// ---------- app setup ----------
const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin',
    'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:"
  });
  next();
});
app.use(express.urlencoded({ extended: false, limit: '50kb' }));
app.use(session({
  store: new PgStore({ pool, createTableIfMissing: true }),
  secret: process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex'),
  resave: false, saveUninitialized: false, name: 'vns.sid',
  cookie: { httpOnly: true, sameSite: 'lax', secure: IS_PROD, maxAge: 7 * DAY }
}));
// load the signed-in user on every request, and check the form token on every POST
app.use(async (req, res, next) => {
  try {
    if (req.session.uid) {
      const r = await q('SELECT * FROM users WHERE id=$1', [req.session.uid]);
      if (r.rows.length) req.user = r.rows[0]; else delete req.session.uid;
    }
    if (req.method === 'POST' && (!req.session.csrf || req.body._csrf !== req.session.csrf)) {
      return res.status(403).send('Session expired. Please go back, refresh the page and try again.');
    }
    next();
  } catch (e) { next(e); }
});
const requireLogin = (req, res, next) => req.user ? next() : res.redirect('/login');
const requireAdmin = (req, res, next) => req.user && req.user.role === 'admin' ? next() : res.status(404).send('Not found');
// use this on every page/API that must be hidden from people without access
const requireAccess = (req, res, next) => {
  if (!req.user) return res.redirect('/login');
  if (accessState(req.user).ok) return next();
  flash(req, 'err', 'Your access is not active. Please see the status below.');
  res.redirect('/app');
};

// ---------- public pages ----------
app.get('/health', async (req, res) => {
  try { await q('SELECT 1'); res.send('App is running. Database connected.'); }
  catch (e) { res.status(500).send('Database error: ' + e.message); }
});

app.get('/', (req, res) => res.send(page(req, 'Home', `
<div class="card"><h1>Compare import routes to the GCC that bypass the Strait of Hormuz</h1>
<p>Costs, transit times and security risk for each alternative route, in one ranked view.</p>
<p><small>Landing page with visuals and credentials comes in the next step.</small></p>
${req.user ? '<a class="btn" href="/app">Go to dashboard</a>' : '<a class="btn" href="/signup">Request access</a> <a class="btn alt" href="/login">Sign in</a>'}
</div>`)));

app.get('/signup', (req, res) => {
  if (req.user) return res.redirect('/app');
  res.send(page(req, 'Create account', `<div class="card" style="max-width:520px"><h1>Create your account</h1>
<form method="post" action="/signup">${csrfField(req)}
<label>Full name</label><input name="name" required maxlength="120">
<label>Work email</label><input name="email" type="email" required maxlength="160">
<label>Company</label><input name="company" required maxlength="160">
<label>Job title</label><input name="job_title" required maxlength="120">
<label>Country</label><input name="country" maxlength="80">
<label>Password (at least 8 characters)</label><input name="password" type="password" required minlength="8" maxlength="100">
<button class="btn">Create account</button></form>
<p><small>${AUTO_TRIAL ? 'Your ' + TRIAL_DAYS + '-day full-access trial starts immediately.' : 'We review each request and will start your ' + TRIAL_DAYS + '-day full-access trial after approval.'}</small></p></div>`));
});

app.post('/signup', async (req, res) => {
  const b = req.body;
  const name = (b.name || '').trim(), email = (b.email || '').trim().toLowerCase(), company = (b.company || '').trim(),
    title = (b.job_title || '').trim(), country = (b.country || '').trim(), pw = b.password || '';
  if (!name || !company || !title || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || pw.length < 8) {
    flash(req, 'err', 'Please fill all fields with a valid email and a password of at least 8 characters.');
    return res.redirect('/signup');
  }
  try {
    const hash = await bcrypt.hash(pw, 12);
    const r = await q(`INSERT INTO users (name,email,password_hash,company,job_title,country) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [name, email, hash, company, title, country]);
    const id = r.rows[0].id;
    if (AUTO_TRIAL) await grantTrial(id, TRIAL_DAYS, 'Automatic trial at sign-up');
    req.session.regenerate(err => {
      if (err) return res.redirect('/login');
      req.session.uid = id;
      flash(req, 'ok', AUTO_TRIAL ? 'Welcome! Your trial has started.' : 'Account created. We will approve it shortly.');
      req.session.save(() => res.redirect('/app'));
    });
  } catch (e) {
    if (e.code === '23505') { flash(req, 'err', 'An account with this email already exists. Please sign in.'); return res.redirect('/login'); }
    console.error(e); flash(req, 'err', 'Something went wrong. Please try again.'); res.redirect('/signup');
  }
});

// simple brake on password guessing: 8 tries per 15 minutes per email+IP
const attempts = new Map();
function tooMany(key) {
  const now = Date.now(); const list = (attempts.get(key) || []).filter(t => now - t < 15 * 60000);
  attempts.set(key, list); return list.length >= 8;
}
const noteFail = key => { const l = attempts.get(key) || []; l.push(Date.now()); attempts.set(key, l); };

app.get('/login', (req, res) => {
  if (req.user) return res.redirect('/app');
  res.send(page(req, 'Sign in', `<div class="card" style="max-width:420px"><h1>Sign in</h1>
<form method="post" action="/login">${csrfField(req)}
<label>Email</label><input name="email" type="email" required>
<label>Password</label><input name="password" type="password" required>
<button class="btn">Sign in</button></form>
<p><small>New here? <a href="/signup">Create an account</a></small></p></div>`));
});

app.post('/login', async (req, res) => {
  const email = (req.body.email || '').trim().toLowerCase(); const key = req.ip + '|' + email;
  if (tooMany(key)) { flash(req, 'err', 'Too many attempts. Please wait 15 minutes and try again.'); return res.redirect('/login'); }
  const r = await q('SELECT * FROM users WHERE lower(email)=$1', [email]);
  const ok = r.rows.length && await bcrypt.compare(req.body.password || '', r.rows[0].password_hash);
  if (!ok) { noteFail(key); flash(req, 'err', 'Incorrect email or password.'); return res.redirect('/login'); }
  const id = r.rows[0].id;
  await q('UPDATE users SET last_login_at=now() WHERE id=$1', [id]);
  req.session.regenerate(err => {
    if (err) return res.redirect('/login');
    req.session.uid = id; req.session.save(() => res.redirect('/app'));
  });
});

app.post('/logout', (req, res) => req.session.destroy(() => { res.clearCookie('vns.sid'); res.redirect('/'); }));

// ---------- signed-in pages ----------
app.get('/app', requireLogin, (req, res) => {
  const u = req.user, st = accessState(u);
  const msgs = {
    pending: 'Your account is awaiting approval. You will get access to a ' + TRIAL_DAYS + '-day trial once approved.',
    expired: 'Your access has ended. To continue, please contact us at ' + CONTACT_EMAIL + ' to arrange a subscription.',
    suspended: 'Your account is suspended. Please contact ' + CONTACT_EMAIL + '.'
  };
  const body = st.ok
    ? `<p>Full access is active.</p><a class="btn" href="/app/shipment">Compare routes</a> <a class="btn alt" href="/app/queries">My past queries (${HISTORY_DAYS} days)</a>`
    : `<p>${esc(msgs[st.key] || '')}</p>`;
  res.send(page(req, 'Dashboard', `<div class="card"><h1>Welcome, ${esc(u.name)}</h1>
<p>Status: <span class="tag ${esc(st.key)}">${esc(st.label)}</span>${u.access_end && st.ok && u.role !== 'admin' ? ' &nbsp; <small>Access until ' + esc(fmt(u.access_end)) + '</small>' : ''}</p>${body}</div>`));
});

// ---------- shipment form and route comparison ----------
const usd = n => '$' + Math.round(n).toLocaleString('en-US');
const dayTxt = n => (Math.round(n * 2) / 2) + (n === 1 ? ' day' : ' days');
const opt = (obj, sel, labelFn) => Object.keys(obj).map(k => `<option value="${esc(k)}"${k === sel ? ' selected' : ''}>${esc(labelFn ? labelFn(obj[k], k) : obj[k].name)}</option>`).join('');

app.get('/static/shipment.js', (req, res) => {
  res.type('application/javascript').send(`(function(){var s=document.getElementById('size');if(!s)return;
var c=document.getElementById('cbmRow'),n=document.getElementById('qtyRow');
function u(){var l=s.value==='lcl';c.style.display=l?'block':'none';n.style.display=l?'none':'block';}
s.addEventListener('change',u);u();})();`);
});

function shipmentForm(req, v, errors) {
  v = v || { origin: 'jnpt', dest: 'riyadh', size: 'fcl40', qty: 1, cbm: '', cargo: 'general', temp: 'dry', value: '', description: '' };
  const sizes = engine.SIZES;
  return page(req, 'Compare routes', `<h1>Shipment profile</h1>
${(errors || []).map(e => `<div class="msg err">${esc(e)}</div>`).join('')}
<div class="card"><form method="post" action="/app/shipment">${csrfField(req)}<div class="form2">
<div><label>Origin port</label><select name="origin">${opt(DATA.origins, v.origin)}</select><small>More origin ports will be added.</small></div>
<div><label>Destination</label><select name="dest">${opt(DATA.destinations, v.dest)}</select></div>
<div><label>Shipment size</label><select name="size" id="size">${opt(sizes, v.size, x => x)}</select></div>
<div id="qtyRow"><label>Number of containers</label><input name="qty" type="number" min="1" max="20" value="${esc(v.qty || 1)}"></div>
<div id="cbmRow" style="display:none"><label>Volume for LCL (CBM)</label><input name="cbm" type="number" min="1" max="60" step="0.5" value="${esc(v.cbm)}"></div>
<div><label>Cargo type</label><select name="cargo"><option value="general"${v.cargo === 'general' ? ' selected' : ''}>General cargo</option><option value="hazardous"${v.cargo === 'hazardous' ? ' selected' : ''}>Hazardous (dangerous goods)</option></select></div>
<div><label>Dry or reefer</label><select name="temp"><option value="dry"${v.temp === 'dry' ? ' selected' : ''}>Dry</option><option value="reefer"${v.temp === 'reefer' ? ' selected' : ''}>Reefer (temperature controlled)</option></select></div>
<div><label>Estimated cargo value (USD)</label><input name="value" type="number" min="1000" max="50000000" step="any" required value="${esc(v.value)}"></div>
<div><label>Cargo description (optional)</label><input name="description" maxlength="120" value="${esc(v.description)}"></div>
</div><button class="btn">Compare routes</button></form></div>
<p><small>Results use ${esc(DATA.label.toLowerCase())}. Daily limit: ${MAX_QUERIES_PER_DAY} comparisons per user.</small></p>
<script src="/static/shipment.js"></script>`);
}

app.get('/app/shipment', requireAccess, (req, res) => res.send(shipmentForm(req)));

app.post('/app/shipment', requireAccess, async (req, res) => {
  const v = engine.validate(req.body);
  if (v.errors.length) return res.send(shipmentForm(req, Object.assign({}, v.input, { value: req.body.value, cbm: req.body.cbm }), v.errors));
  if (req.user.role !== 'admin') {
    const n = (await q(`SELECT count(*)::int AS n FROM queries WHERE user_id=$1 AND created_at > now() - interval '24 hours'`, [req.user.id])).rows[0].n;
    if (n >= MAX_QUERIES_PER_DAY) return res.send(shipmentForm(req, Object.assign({}, v.input, { value: req.body.value, cbm: req.body.cbm }), ['Daily comparison limit reached. Please try again tomorrow or contact us at ' + CONTACT_EMAIL + '.']));
  }
  const r = await q('INSERT INTO queries (user_id, params) VALUES ($1,$2) RETURNING id', [req.user.id, v.input]);
  res.redirect('/app/queries/' + r.rows[0].id);
});

app.get('/app/queries', requireAccess, async (req, res) => {
  await q(`DELETE FROM queries WHERE created_at < now() - interval '${HISTORY_DAYS} days'`);
  const rows = (await q('SELECT * FROM queries WHERE user_id=$1 ORDER BY id DESC LIMIT 100', [req.user.id])).rows;
  const trs = rows.map(r => { const p = r.params; return `<tr><td>${esc(fmtDay(r.created_at))}</td>
<td>${esc(DATA.origins[p.origin] ? DATA.origins[p.origin].name : p.origin)} to ${esc(DATA.destinations[p.dest] ? DATA.destinations[p.dest].name : p.dest)}</td>
<td>${esc(engine.SIZES[p.size] || p.size)}${p.size === 'lcl' ? ' (' + esc(p.cbm) + ' CBM)' : p.qty > 1 ? ' x ' + esc(p.qty) : ''}</td><td>${esc(usd(p.value))}</td>
<td>${esc(fmtDay(addDays(new Date(r.created_at), HISTORY_DAYS)))}</td><td><a href="/app/queries/${r.id}">Open (refreshed)</a></td></tr>`; }).join('');
  res.send(page(req, 'My queries', `<h1>My past queries</h1><div class="card"><p><small>Queries are kept for ${HISTORY_DAYS} days. Opening one shows the latest data at no extra cost.</small></p>
<table><tr><th>Date</th><th>Lane</th><th>Shipment</th><th>Cargo value</th><th>Available until</th><th></th></tr>${trs || '<tr><td colspan="6">No queries yet. <a href="/app/shipment">Compare routes</a></td></tr>'}</table></div>`));
});

function resultsPage(req, row) {
  const p = row.params, out = engine.compute(p);
  const find = id => out.routes.find(r => r.id === id);
  const sum = (title, r, val) => `<div class="card pick"><small>${title}</small><br><b>${esc(r.name)}</b><br>${val}</div>`;
  const trs = out.routes.map(r => `<tr${r.baseline ? ' class="base"' : ''}>
<td><b>${esc(r.name)}</b><small>${esc(r.via)}${r.km > 100 ? ' &middot; ~' + r.km.toLocaleString('en-US') + ' km road' : ''}</small>${r.tags.map(t => `<span class="badge">${esc(t)}</span>`).join('')}</td>
<td><span class="risk r${r.level}">${esc(r.levelName)}</span><small>${esc(r.topCorridor)}, ~${r.exposureAtTop} days exposed</small></td>
<td>${usd(r.cost.ocean)}<small>base ${usd(r.cost.oceanBase)} + surcharges ${usd(r.cost.surcharge)}</small></td>
<td>${usd(r.cost.port)}<small>origin, destination port, clearance</small></td>
<td>${usd(r.cost.inland)}</td>
<td>${usd(r.cost.border)}<small>${r.crossings} border crossing${r.crossings === 1 ? '' : 's'}</small></td>
<td>${usd(r.cost.insurance)}<small>insurance ${usd(r.cost.insuranceOnly)} + contingency ${usd(r.cost.contingency)}</small></td>
<td><b>${usd(r.total)}</b></td>
<td><b>${dayTxt(r.totalDays)}</b><small>origin ${r.days.origin} &middot; sea ${r.days.sea} &middot; port ${r.days.port} &middot; road ${r.days.inland}</small></td></tr>`).join('');
  const profile = `${esc(DATA.origins[p.origin].name)} to ${esc(DATA.destinations[p.dest].name)} &middot; ${esc(engine.SIZES[p.size])}${p.size === 'lcl' ? ' (' + esc(p.cbm) + ' CBM)' : p.qty > 1 ? ' x ' + esc(p.qty) : ''} &middot; ${p.cargo === 'hazardous' ? 'Hazardous' : 'General'}, ${p.temp === 'reefer' ? 'reefer' : 'dry'} &middot; cargo value ${esc(usd(p.value))}${p.description ? ' &middot; ' + esc(p.description) : ''}`;
  return page(req, 'Route comparison', `<h1>Route comparison</h1>
<div class="card"><p>${profile}</p><p><small>Calculated ${esc(fmt(new Date()))}. ${esc(DATA.label)} (data as of ${esc(DATA.asOf)}). Costs and lead times are indicative.</small></p>
<a class="btn alt" href="/app/shipment">New comparison</a> <a class="btn alt" href="/app/queries">My past queries</a></div>
<div class="row3">${sum('Lowest risk', find(out.safest), usd(find(out.safest).total) + ' &middot; ' + dayTxt(find(out.safest).totalDays))}
${sum('Lowest cost', find(out.cheapest), usd(find(out.cheapest).total) + ' &middot; risk: ' + esc(find(out.cheapest).levelName))}
${sum('Fastest', find(out.fastest), dayTxt(find(out.fastest).totalDays) + ' &middot; ' + usd(find(out.fastest).total))}</div>
<div class="card"><h2>All routes, from most to least risk-intense</h2><div class="scroll"><table class="rt">
<tr><th>Route</th><th>Risk</th><th>Ocean freight and surcharges</th><th>Port and clearance</th><th>Inland haul</th><th>Border and permits</th><th>Insurance and contingency</th><th>Total (USD)</th><th>Lead time</th></tr>${trs}</table></div></div>
<div class="card"><h2>Notes</h2>${out.warnings.map(w => `<div class="warn">${esc(w)}</div>`).join('')}
<p><small>Risk levels follow the JMIC scale (Low, Moderate, Substantial, Severe, Critical) and are sample values in this pilot. The baseline route passes through the Strait of Hormuz and is shown for comparison.</small></p></div>`);
}

app.get('/app/queries/:id', requireAccess, async (req, res) => {
  const r = await q('SELECT * FROM queries WHERE id=$1', [parseInt(req.params.id, 10) || 0]);
  const row = r.rows[0];
  if (!row || (row.user_id !== req.user.id && req.user.role !== 'admin')) return res.status(404).send('Not found');
  if (req.user.role !== 'admin' && new Date(row.created_at) < addDays(new Date(), -HISTORY_DAYS)) return res.status(404).send('This query is older than ' + HISTORY_DAYS + ' days and is no longer available.');
  res.send(resultsPage(req, row));
});

// ---------- admin ----------
async function grantTrial(userId, days, note) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const start = new Date(), end = addDays(start, days);
    await client.query(`UPDATE users SET status='active', access_type='trial', access_end=$2 WHERE id=$1`, [userId, end]);
    await client.query(`INSERT INTO access_grants (user_id,grant_type,starts_at,ends_at,note) VALUES ($1,'trial',$2,$3,$4)`, [userId, start, end, note || null]);
    await client.query('COMMIT');
  } catch (e) { await client.query('ROLLBACK'); throw e; } finally { client.release(); }
}

app.get('/admin', requireAdmin, async (req, res) => {
  const all = (await q(`SELECT * FROM users WHERE role='user' ORDER BY created_at DESC`)).rows;
  all.forEach(u => u._st = accessState(u));
  const count = k => all.filter(u => u._st.key === k).length;
  const f = req.query.f || 'all';
  const filters = {
    all: () => true, pending: u => u._st.key === 'pending', trial: u => u._st.key === 'trial',
    subscription: u => u._st.key === 'subscription', expiring: u => u._st.ok && daysLeft(u.access_end) <= 3,
    expired: u => ['expired', 'suspended'].includes(u._st.key)
  };
  const list = all.filter(filters[f] || filters.all);
  const rows = list.map(u => `<tr><td><a href="/admin/users/${u.id}"><b>${esc(u.name)}</b></a><br><small>${esc(u.email)}</small></td>
<td>${esc(u.company)}<br><small>${esc(u.job_title)}${u.country ? ', ' + esc(u.country) : ''}</small></td>
<td><span class="tag ${esc(u._st.key)}">${esc(u._st.label)}</span></td><td>${esc(fmtDay(u.access_end))}</td><td>${esc(fmtDay(u.created_at))}</td></tr>`).join('');
  res.send(page(req, 'Admin', `<h1>Users</h1>
<div class="grid"><div class="stat"><b>${all.length}</b>Total users</div><div class="stat"><b>${count('pending')}</b>Awaiting approval</div>
<div class="stat"><b>${count('trial')}</b>In trial</div><div class="stat"><b>${count('subscription')}</b>Subscribed</div>
<div class="stat"><b>${count('expired') + count('suspended')}</b>Expired or suspended</div></div>
<div class="card"><p class="filters">Show: ${['all', 'pending', 'trial', 'subscription', 'expiring', 'expired'].map(k => f === k ? `<b>${k}</b>` : `<a href="/admin?f=${k}">${k}</a>`).join(' ')}
 &nbsp; | &nbsp; <a href="/admin/export.csv">Download all users (CSV)</a></p>
<table><tr><th>Name</th><th>Company</th><th>Status</th><th>Access until</th><th>Joined</th></tr>${rows || '<tr><td colspan="5">No users in this view.</td></tr>'}</table></div>`));
});

const csvCell = v => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };
app.get('/admin/export.csv', requireAdmin, async (req, res) => {
  const r = await q(`SELECT * FROM users WHERE role='user' ORDER BY id`);
  const head = ['id', 'name', 'email', 'company', 'job_title', 'country', 'status', 'access_type', 'access_end', 'created_at', 'last_login_at', 'notes'];
  const lines = [head.join(',')].concat(r.rows.map(u => head.map(h => csvCell(u[h] instanceof Date ? u[h].toISOString() : u[h])).join(',')));
  res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="users.csv"' }).send(lines.join('\n'));
});

async function loadTarget(req, res) {
  const r = await q(`SELECT * FROM users WHERE id=$1 AND role='user'`, [parseInt(req.params.id, 10) || 0]);
  if (!r.rows.length) { res.status(404).send('User not found'); return null; }
  return r.rows[0];
}

app.get('/admin/users/:id', requireAdmin, async (req, res) => {
  const u = await loadTarget(req, res); if (!u) return;
  const st = accessState(u);
  const grants = (await q('SELECT * FROM access_grants WHERE user_id=$1 ORDER BY id DESC', [u.id])).rows;
  const grows = grants.map(g => `<tr><td>${esc(g.grant_type)}</td><td>${esc(fmtDay(g.starts_at))} to ${esc(fmtDay(g.ends_at))}</td>
<td>${esc(g.invoice_no || '-')}</td><td>${g.amount != null ? esc(g.currency + ' ' + g.amount) : '-'}</td><td>${esc(fmtDay(g.payment_received_on))}</td><td>${esc(g.note || '')}</td></tr>`).join('');
  const base = `/admin/users/${u.id}`;
  const qs = (await q(`SELECT id, params, created_at FROM queries WHERE user_id=$1 ORDER BY id DESC LIMIT 10`, [u.id])).rows;
  const qrows = qs.map(x => `<tr><td>${esc(fmtDay(x.created_at))}</td><td>${esc(x.params.dest)} &middot; ${esc(x.params.size)} &middot; ${esc(usd(x.params.value))}</td><td><a href="/app/queries/${x.id}">Open</a></td></tr>`).join('');
  res.send(page(req, u.name, `<p><a href="/admin">&larr; All users</a></p>
<div class="card"><h1>${esc(u.name)}</h1>
<p>${esc(u.job_title)}, ${esc(u.company)}${u.country ? ' (' + esc(u.country) + ')' : ''}<br>${esc(u.email)}<br>
<small>Joined ${esc(fmt(u.created_at))} | Last sign-in ${esc(fmt(u.last_login_at))}</small></p>
<p>Status: <span class="tag ${esc(st.key)}">${esc(st.label)}</span> &nbsp; Access until: <b>${esc(fmt(u.access_end))}</b></p></div>
<div class="two">
<div class="card"><h2>Start a trial</h2><form method="post" action="${base}/trial">${csrfField(req)}
<label>Trial length (days)</label><input name="days" type="number" min="1" max="30" value="${TRIAL_DAYS}">
<button class="btn">Start full-access trial</button></form></div>
<div class="card"><h2>Activate subscription (after payment received)</h2><form method="post" action="${base}/subscription">${csrfField(req)}
<label>Duration</label><select name="months"><option value="1">1 month</option><option value="3" selected>3 months</option><option value="6">6 months</option><option value="12">12 months</option></select>
<label>Or exact end date (overrides duration)</label><input name="end_date" type="date">
<label>Invoice number</label><input name="invoice_no" required maxlength="60">
<label>Amount</label><input name="amount" type="number" step="0.01" min="0">
<label>Currency</label><select name="currency"><option>USD</option><option>INR</option><option>AED</option><option>SAR</option><option>EUR</option></select>
<label>Payment received on</label><input name="payment_received_on" type="date" required>
<label>Note</label><input name="note" maxlength="200">
<button class="btn">Activate subscription</button></form>
<p><small>If a subscription is already running, the new period is added after the current end date.</small></p></div></div>
<div class="two">
<div class="card"><h2>Suspend or reactivate</h2><form method="post" action="${base}/${u.status === 'suspended' ? 'reactivate' : 'suspend'}">${csrfField(req)}
<button class="btn ${u.status === 'suspended' ? '' : 'warn'}">${u.status === 'suspended' ? 'Reactivate account' : 'Suspend account'}</button></form></div>
<div class="card"><h2>Internal notes</h2><form method="post" action="${base}/notes">${csrfField(req)}
<textarea name="notes" rows="3" maxlength="2000">${esc(u.notes)}</textarea><button class="btn alt">Save notes</button></form></div></div>
<div class="card"><h2>Recent comparisons (last ${HISTORY_DAYS} days)</h2><table><tr><th>Date</th><th>Lane and shipment</th><th></th></tr>${qrows || '<tr><td colspan="3">None yet.</td></tr>'}</table></div>
<div class="card"><h2>Access history</h2><table><tr><th>Type</th><th>Period</th><th>Invoice</th><th>Amount</th><th>Payment received</th><th>Note</th></tr>${grows || '<tr><td colspan="6">No access granted yet.</td></tr>'}</table></div>`));
});

app.post('/admin/users/:id/trial', requireAdmin, async (req, res) => {
  const u = await loadTarget(req, res); if (!u) return;
  const days = Math.min(30, Math.max(1, parseInt(req.body.days, 10) || TRIAL_DAYS));
  await grantTrial(u.id, days, 'Trial started by admin');
  flash(req, 'ok', days + '-day trial started.'); res.redirect('/admin/users/' + u.id);
});

app.post('/admin/users/:id/subscription', requireAdmin, async (req, res) => {
  const u = await loadTarget(req, res); if (!u) return;
  const b = req.body, now = new Date();
  const runningSub = u.access_type === 'subscription' && u.access_end && new Date(u.access_end) > now && u.status === 'active';
  const start = runningSub ? new Date(u.access_end) : now;
  let end;
  if (b.end_date && /^\d{4}-\d{2}-\d{2}$/.test(b.end_date)) end = new Date(b.end_date + 'T23:59:59Z');
  else end = addMonths(start, [1, 3, 6, 12].includes(parseInt(b.months, 10)) ? parseInt(b.months, 10) : 3);
  if (!(end > now)) { flash(req, 'err', 'The end date must be in the future.'); return res.redirect('/admin/users/' + u.id); }
  const amount = b.amount !== '' && b.amount != null && !isNaN(parseFloat(b.amount)) ? parseFloat(b.amount) : null;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`UPDATE users SET status='active', access_type='subscription', access_end=$2 WHERE id=$1`, [u.id, end]);
    await client.query(`INSERT INTO access_grants (user_id,grant_type,starts_at,ends_at,invoice_no,amount,currency,payment_received_on,note)
      VALUES ($1,'subscription',$2,$3,$4,$5,$6,$7,$8)`,
      [u.id, start, end, (b.invoice_no || '').trim(), amount, b.currency || 'USD', b.payment_received_on || null, (b.note || '').trim() || null]);
    await client.query('COMMIT');
  } catch (e) { await client.query('ROLLBACK'); console.error(e); flash(req, 'err', 'Could not save. Please check the fields.'); return res.redirect('/admin/users/' + u.id); }
  finally { client.release(); }
  flash(req, 'ok', 'Subscription active until ' + fmtDay(end) + '.'); res.redirect('/admin/users/' + u.id);
});

app.post('/admin/users/:id/suspend', requireAdmin, async (req, res) => {
  const u = await loadTarget(req, res); if (!u) return;
  await q(`UPDATE users SET status='suspended' WHERE id=$1`, [u.id]); flash(req, 'ok', 'Account suspended.'); res.redirect('/admin/users/' + u.id);
});
app.post('/admin/users/:id/reactivate', requireAdmin, async (req, res) => {
  const u = await loadTarget(req, res); if (!u) return;
  await q(`UPDATE users SET status='active' WHERE id=$1`, [u.id]); flash(req, 'ok', 'Account reactivated.'); res.redirect('/admin/users/' + u.id);
});
app.post('/admin/users/:id/notes', requireAdmin, async (req, res) => {
  const u = await loadTarget(req, res); if (!u) return;
  await q('UPDATE users SET notes=$2 WHERE id=$1', [u.id, (req.body.notes || '').slice(0, 2000)]); flash(req, 'ok', 'Notes saved.'); res.redirect('/admin/users/' + u.id);
});

// ---------- errors and start ----------
app.use((err, req, res, next) => { console.error(err); res.status(500).send('Something went wrong. Please try again.'); });
const port = process.env.PORT || 3000;
setInterval(() => q(`DELETE FROM queries WHERE created_at < now() - interval '${HISTORY_DAYS} days'`).catch(() => {}), 6 * 3600 * 1000);
initDb().then(() => app.listen(port, () => console.log('Listening on ' + port)))
  .catch(e => { console.error('Startup failed:', e.message); process.exit(1); });
