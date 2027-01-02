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
const landing = require('./landing');
const pdf = require('./pdf');
const mailer = require('./mailer');
const emails = require('./emails');
const feeds = require('./feeds');
const rc = require('./ratecards');
const dash = require('./dashboard');

// ---------- settings (change these on Render, not in code) ----------
const TRIAL_DAYS = parseInt(process.env.TRIAL_DAYS || '3', 10);
const AUTO_TRIAL = (process.env.AUTO_TRIAL || 'no').toLowerCase() === 'yes'; // yes = trial starts at sign-up
const CONTACT_EMAIL = process.env.CONTACT_EMAIL || 'info@vnssolutions.example';
const IS_PROD = process.env.NODE_ENV === 'production';
const MAX_QUERIES_PER_DAY = parseInt(process.env.MAX_QUERIES_PER_DAY || '25', 10);
const HISTORY_DAYS = 15;
const ADMIN_ALERT = (process.env.ADMIN_ALERT_EMAIL || process.env.ADMIN_EMAIL || '').trim();
const SEND_USER_EMAILS = (process.env.SEND_USER_EMAILS || 'no').toLowerCase() === 'yes';
const APP_URL = (process.env.APP_URL || process.env.RENDER_EXTERNAL_URL || '').replace(/\/$/, '');
const CRON_KEY = process.env.CRON_KEY || '';

if (!process.env.DATABASE_URL) { console.error('DATABASE_URL is missing'); process.exit(1); }
if (IS_PROD && !process.env.SESSION_SECRET) { console.error('SESSION_SECRET is missing'); process.exit(1); }

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.PGSSL === 'off' ? false : { rejectUnauthorized: false }
});
// A dropped database connection must never crash the app
pool.on('error', e => console.error('Database connection problem:', e.message));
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
  await q(`CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)`);
  await q(`CREATE TABLE IF NOT EXISTS testimonials (
    id SERIAL PRIMARY KEY, name TEXT NOT NULL, title TEXT, company TEXT, quote TEXT NOT NULL,
    visible BOOLEAN NOT NULL DEFAULT false, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
  await q(`CREATE TABLE IF NOT EXISTS email_log (
    id SERIAL PRIMARY KEY, user_id INTEGER, kind TEXT NOT NULL, ref TEXT, to_email TEXT, subject TEXT,
    status TEXT NOT NULL, error TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
  await q(`CREATE INDEX IF NOT EXISTS email_log_idx ON email_log (user_id, kind, ref)`);
  await q(`CREATE TABLE IF NOT EXISTS password_resets (
    id SERIAL PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL, expires_at TIMESTAMPTZ NOT NULL, used_at TIMESTAMPTZ, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
  await q(`CREATE INDEX IF NOT EXISTS password_resets_hash_idx ON password_resets (token_hash)`);
  await feeds.init(q);
  await rc.init(q);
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
  // Emergency recovery: sets the admin password from a Render setting. Remove the setting afterwards.
  const rp = process.env.ADMIN_RESET_PASSWORD || '';
  if (ae && rp) {
    if (rp.length < 8) console.error('ADMIN_RESET_PASSWORD must have at least 8 characters, so it was ignored.');
    else {
      const hash = await bcrypt.hash(rp, 12);
      const ex = await q('SELECT id FROM users WHERE lower(email)=$1', [ae]);
      let uid;
      if (ex.rows.length) { uid = ex.rows[0].id; await q(`UPDATE users SET password_hash=$2, role='admin', status='active' WHERE id=$1`, [uid, hash]); }
      else uid = (await q(`INSERT INTO users (name,email,password_hash,company,job_title,role,status) VALUES ('Administrator',$1,$2,'VnS Solutions','Admin','admin','active') RETURNING id`, [ae, hash])).rows[0].id;
      try { await q(`DELETE FROM session WHERE (sess->>'uid')::int=$1`, [uid]); } catch (e) { /* session table may not exist yet */ }
      console.log('Admin password reset for ' + ae + '. Remove ADMIN_RESET_PASSWORD from the settings now.');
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
header nav{display:flex;align-items:center;flex-wrap:wrap;row-gap:6px}header nav a:hover,header nav button:hover{color:#E8A33D}header{position:sticky;top:0;z-index:20;box-shadow:0 2px 8px rgba(0,0,0,.18)}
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
.scroll{overflow-x:auto}.rt{min-width:640px}.rt td{font-size:14px}.rt td small{display:block;margin-top:2px}
.risk{display:inline-block;padding:3px 9px;border-radius:10px;font-weight:600;font-size:13px;color:#fff}
.r1{background:#2A9D8F}.r2{background:#8AB17D;color:#1B2A3A}.r3{background:#E8A33D;color:#1B2A3A}.r4{background:#D9622B}.r5{background:#8B1E1E}
.badge{display:inline-block;margin:3px 4px 0 0;padding:1px 8px;border-radius:10px;font-size:12px;background:#0B6E99;color:#fff}
.pick{border-left:4px solid #0B6E99}.row3{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:12px;margin-bottom:18px}
.base td{background:#fbf4ee}.warn{background:#fff8e6;border-left:4px solid #E8A33D;padding:10px 14px;margin:6px 0;border-radius:4px;font-size:14px}
.sm{padding:6px 12px;margin:0}tr[hidden]{display:none}.drow>td{background:#f6f9fc;padding:16px}
.dgrid{display:grid;grid-template-columns:1.6fr 1.1fr 1.1fr;gap:18px}.dt{width:100%;border-collapse:collapse}.dt th{background:#0B2545;color:#fff;padding:6px 8px;font-size:13px;text-align:left}
.dt td{padding:5px 8px;border-bottom:1px solid #e3eaf0;font-size:13px}.dt td.n{text-align:right}.dt .g td{background:#e3eef5;font-weight:600}.dt .s td:first-child{padding-left:22px;color:#44566a}.dt .t td{background:#c9ddec;font-weight:700}
@media(max-width:900px){.dgrid{grid-template-columns:1fr}}
.rc td,.rc th{padding:6px}.rc td:first-child{min-width:170px;font-weight:600}.rc input[type=number],.rc input[type=text],.rc input[type=date],.rc select{width:100%;min-width:92px;padding:6px}
.tabs{margin:0 0 16px}.tabs a{display:inline-block;padding:8px 16px;margin-right:6px;background:#fff;border-radius:6px;color:#0B2545;text-decoration:none;box-shadow:0 1px 3px rgba(0,0,0,.08)}.tabs a.on{background:#0B2545;color:#fff}
.form2{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:0 18px}
`;
function csrfToken(req) { if (!req.session.csrf) req.session.csrf = crypto.randomBytes(16).toString('hex'); return req.session.csrf; }
const csrfField = req => `<input type="hidden" name="_csrf" value="${csrfToken(req)}">`;
function page(req, title, body, opts) {
  opts = opts || {};
  const u = req.user;
  const nav = u
    ? `<a href="/app">Dashboard</a>${u.role === 'admin' ? '<a href="/admin">Admin</a><a href="/admin/site">Site content</a><a href="/admin/emails">Emails</a><a href="/admin/feeds">Data feeds</a><a href="/admin/rates">Rates &amp; risk</a>' : ''}
       <form method="post" action="/logout" style="display:inline">${csrfField(req)}<button>Sign out</button></form>`
    : `<a href="/login">Sign in</a><a href="/signup">Create account</a>`;
  const warn = (u && u.role === 'admin' && process.env.ADMIN_RESET_PASSWORD) ? '<div class="msg err"><b>Security warning:</b> the setting ADMIN_RESET_PASSWORD is still on Render. Delete it now, otherwise your admin password is reset at every restart.</div>' : '';
  const fl = warn + (req.session.flash ? `<div class="msg ${req.session.flash.type}">${esc(req.session.flash.text)}</div>` : '');
  delete req.session.flash;
  const content = opts.wide ? (fl ? `<main>${fl}</main>` : '') + body : `<main>${fl}${body}</main>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} | GCC Route Compare</title><style>${CSS}${opts.css || ''}</style></head><body>
<header><a class="brand" href="/" style="margin-left:0">VnS Solutions <span>|</span> GCC Route Compare</a><nav>${nav}</nav></header>
${content}${u && u.role === 'admin' ? '<script src="/static/admin.js"></script>' : ''}</body></html>`;
}
const flash = (req, type, text) => { req.session.flash = { type, text }; };

// ---------- editable site content ----------
const SITE_DEFAULTS = {
  cred_title: 'Built by supply chain and procurement practitioners, for people who need to decide quickly.',
  cred_lines: ['20+ years in strategic procurement and supply chain risk', 'Client experience across India, GCC, North America and Europe', 'Deep domain knowledge in oil and gas, lubricants and sustainability'].join('\n'),
  thr_users: '25', thr_customers: '5', thr_comparisons: '100', thr_orgs: '10', queries_total: '0'
};
async function getSettings() {
  const r = await q('SELECT key, value FROM settings'); const s = Object.assign({}, SITE_DEFAULTS);
  r.rows.forEach(x => { s[x.key] = x.value; }); return s;
}
const setSetting = (k, v) => q('INSERT INTO settings (key,value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value', [k, String(v)]);
async function counterValues(S) {
  const users = (await q(`SELECT count(*)::int AS n FROM users WHERE role='user'`)).rows[0].n;
  const orgs = (await q(`SELECT count(DISTINCT lower(company))::int AS n FROM users WHERE role='user'`)).rows[0].n;
  const cust = (await q(`SELECT count(DISTINCT user_id)::int AS n FROM access_grants WHERE grant_type='subscription'`)).rows[0].n;
  const comps = parseInt(S.queries_total, 10) || 0;
  return [['Registered users', users, 'thr_users'], ['Subscribed customers', cust, 'thr_customers'], ['Route comparisons run', comps, 'thr_comparisons'], ['Organisations', orgs, 'thr_orgs']]
    .map(c => ({ label: c[0], value: c[1], key: c[2], thr: parseInt(S[c[2]], 10) }));
}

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

app.get('/', async (req, res, next) => {
  try {
    const S = await getSettings();
    const counters = (await counterValues(S)).filter(c => c.value > 0 && c.value >= (isNaN(c.thr) ? 1e9 : c.thr));
    const testimonials = (await q('SELECT * FROM testimonials WHERE visible=true ORDER BY id DESC LIMIT 6')).rows;
    const creds = S.cred_lines.split('\n').map(x => x.trim()).filter(Boolean).slice(0, 6);
    const cfgH = await rc.getConfig(q);
    res.send(page(req, 'Home', landing.landingBody({ portRisk: rc.portRisk(cfgH), loggedIn: !!req.user, counters, credTitle: S.cred_title, creds, testimonials, contact: CONTACT_EMAIL, trialDays: TRIAL_DAYS }), { wide: true, css: landing.CSS }));
  } catch (e) { next(e); }
});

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
    const nu = { id, name, email, company, job_title: title, country };
    notify('admin_new_signup', nu, { autoTrial: AUTO_TRIAL });
    notify('user_welcome', nu, { autoTrial: AUTO_TRIAL });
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
<p><small><a href="/forgot">Forgot your password?</a> &nbsp;|&nbsp; New here? <a href="/signup">Create an account</a></small></p></div>`));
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
app.get('/app', requireLogin, async (req, res, next) => {
  try {
    const u = req.user, st = accessState(u), admin = u.role === 'admin';
    const [c15, c24, recent, grant, cfg, road] = await Promise.all([
      q('SELECT count(*)::int AS n FROM queries WHERE user_id=$1', [u.id]),
      q(`SELECT count(*)::int AS n FROM queries WHERE user_id=$1 AND created_at > now() - interval '24 hours'`, [u.id]),
      st.ok ? q('SELECT id, params, created_at FROM queries WHERE user_id=$1 ORDER BY id DESC LIMIT 6', [u.id]) : { rows: [] },
      u.access_end ? q('SELECT starts_at, ends_at FROM access_grants WHERE user_id=$1 AND ends_at=$2 ORDER BY id DESC LIMIT 1', [u.id, u.access_end]) : { rows: [] },
      rc.getConfig(q), feeds.getRoad(q)
    ]);
    let adminCounts = null;
    if (admin) {
      const a = await q(`SELECT count(*) FILTER (WHERE status='pending')::int AS pending,
        count(*) FILTER (WHERE status='active' AND access_type='trial' AND access_end > now())::int AS trial,
        count(*) FILTER (WHERE status='active' AND access_type='subscription' AND access_end > now())::int AS subs FROM users WHERE role='user'`);
      adminCounts = a.rows[0];
    }
    const daysLeftN = st.ok && u.access_end && !admin ? Math.max(1, daysLeft(u.access_end)) : 0;
    let period = null;
    if (st.ok && !admin && u.access_end) {
      const g = grant.rows[0], end = new Date(u.access_end).getTime(), start = g ? new Date(g.starts_at).getTime() : end - TRIAL_DAYS * DAY;
      const total = Math.max(1, Math.round((end - start) / DAY)), remain = Math.max(0, Math.min(1, (end - Date.now()) / Math.max(1, end - start)));
      period = { pct: Math.round(remain * 100), note: daysLeftN + ' of ' + total + ' days remaining' };
    }
    const html = dash.render({
      user: u, st, daysLeft: daysLeftN, period, count15: c15.rows[0].n, todayLeft: Math.max(0, MAX_QUERIES_PER_DAY - c24.rows[0].n), cap: MAX_QUERIES_PER_DAY,
      recent: recent.rows, historyDays: HISTORY_DAYS, notes: rc.describe(cfg), roadLive: Object.keys(road.road).length, adminCounts,
      h: { fmt, fmtDay, usd }, contact: CONTACT_EMAIL, trialDays: TRIAL_DAYS, SIZES: engine.SIZES, DATA
    });
    res.send(page(req, 'Dashboard', html, { wide: true, css: dash.CSS }));
  } catch (e) { next(e); }
});

// ---------- password reset and change ----------
const RESET_MINUTES = 60;
const limiter = new Map();
function limited(key, max, windowMs) {
  const now = Date.now(), l = (limiter.get(key) || []).filter(x => now - x < windowMs);
  if (l.length >= max) { limiter.set(key, l); return true; }
  l.push(now); limiter.set(key, l); return false;
}
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const baseUrl = req => APP_URL || (req.protocol + '://' + req.get('host'));
async function createResetToken(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  await q(`UPDATE password_resets SET used_at=now() WHERE user_id=$1 AND used_at IS NULL`, [userId]);
  await q(`INSERT INTO password_resets (user_id, token_hash, expires_at) VALUES ($1,$2, now() + interval '${RESET_MINUTES} minutes')`, [userId, sha(token)]);
  return token;
}
async function findResetToken(token) {
  if (!/^[a-f0-9]{64}$/.test(token || '')) return null;
  const r = await q(`SELECT * FROM password_resets WHERE token_hash=$1 AND used_at IS NULL AND expires_at > now()`, [sha(token)]);
  return r.rows[0] || null;
}
const dropSessions = async (userId, exceptSid) => { try { await q(`DELETE FROM session WHERE (sess->>'uid')::int=$1 AND sid <> $2`, [userId, exceptSid || '']); } catch (e) { /* ignore */ } };
const pwOk = (a, b) => { if (!a || a.length < 8) return 'The password must have at least 8 characters.'; if (a.length > 100) return 'The password is too long.'; if (a !== b) return 'The two passwords do not match.'; return null; };

app.get('/forgot', (req, res) => res.send(page(req, 'Forgot password', `<div class="card" style="max-width:460px"><h1>Forgot your password?</h1>
<p>Enter your email and we will send you a link to choose a new one.</p>
<form method="post" action="/forgot">${csrfField(req)}<label>Email</label><input name="email" type="email" required maxlength="160"><button class="btn">Send reset link</button></form>
<p><small><a href="/login">Back to sign in</a></small></p></div>`)));

app.post('/forgot', async (req, res) => {
  const email = (req.body.email || '').trim().toLowerCase();
  const blocked = limited('ip:' + req.ip, 10, 3600000) || limited('em:' + email, 3, 3600000);
  if (!blocked && email) {
    const r = await q('SELECT * FROM users WHERE lower(email)=$1', [email]);
    if (r.rows.length) {
      const token = await createResetToken(r.rows[0].id);
      notify('user_password_reset', r.rows[0], { link: baseUrl(req) + '/reset?token=' + token, minutes: RESET_MINUTES });
    }
  }
  res.send(page(req, 'Check your email', `<div class="card" style="max-width:520px"><h1>Check your email</h1>
<p>If an account exists for that address, we have sent a link to reset the password. It works once and expires in ${RESET_MINUTES} minutes.</p>
<p><small>Nothing arrived? Check your spam folder, or contact ${esc(CONTACT_EMAIL)}.</small></p><p><a href="/login">Back to sign in</a></p></div>`));
});

const badLink = req => page(req, 'Link not valid', `<div class="card" style="max-width:520px"><h1>This link is not valid</h1><p>It may have expired or already been used.</p><a class="btn" href="/forgot">Request a new link</a></div>`);
app.get('/reset', async (req, res) => {
  const t = String(req.query.token || ''); const row = await findResetToken(t);
  if (!row) return res.status(400).send(badLink(req));
  res.send(page(req, 'Choose a new password', `<div class="card" style="max-width:460px"><h1>Choose a new password</h1>
<form method="post" action="/reset">${csrfField(req)}<input type="hidden" name="token" value="${esc(t)}">
<label>New password (at least 8 characters)</label><input name="password" type="password" required minlength="8" maxlength="100">
<label>Repeat the new password</label><input name="password2" type="password" required minlength="8" maxlength="100">
<button class="btn">Save new password</button></form></div>`));
});
app.post('/reset', async (req, res) => {
  const t = String(req.body.token || ''); const row = await findResetToken(t);
  if (!row) return res.status(400).send(badLink(req));
  const err = pwOk(req.body.password, req.body.password2);
  if (err) { flash(req, 'err', err); return res.redirect('/reset?token=' + encodeURIComponent(t)); }
  const hash = await bcrypt.hash(req.body.password, 12);
  await q('UPDATE users SET password_hash=$2 WHERE id=$1', [row.user_id, hash]);
  await q('UPDATE password_resets SET used_at=now() WHERE user_id=$1 AND used_at IS NULL', [row.user_id]);
  await dropSessions(row.user_id);
  flash(req, 'ok', 'Your password has been updated. Please sign in.'); res.redirect('/login');
});

app.get('/app/password', requireLogin, (req, res) => res.send(page(req, 'Change password', `<div class="card" style="max-width:460px"><h1>Change password</h1>
<form method="post" action="/app/password">${csrfField(req)}<label>Current password</label><input name="current" type="password" required>
<label>New password (at least 8 characters)</label><input name="password" type="password" required minlength="8" maxlength="100">
<label>Repeat the new password</label><input name="password2" type="password" required minlength="8" maxlength="100">
<button class="btn">Save new password</button></form></div>`)));
app.post('/app/password', requireLogin, async (req, res) => {
  if (!(await bcrypt.compare(req.body.current || '', req.user.password_hash))) { flash(req, 'err', 'Your current password is not correct.'); return res.redirect('/app/password'); }
  const err = pwOk(req.body.password, req.body.password2);
  if (err) { flash(req, 'err', err); return res.redirect('/app/password'); }
  await q('UPDATE users SET password_hash=$2 WHERE id=$1', [req.user.id, await bcrypt.hash(req.body.password, 12)]);
  await dropSessions(req.user.id, req.sessionID);
  flash(req, 'ok', 'Password changed.'); res.redirect('/app');
});

// ---------- email alerts ----------
async function notify(kind, u, extra) {
  try {
    if (!mailer.configured()) return;
    extra = extra || {};
    const mail = emails.build(kind, u, Object.assign({ appUrl: APP_URL || ('http://localhost:' + (process.env.PORT || 3000)), contact: CONTACT_EMAIL, trialDays: TRIAL_DAYS }, extra));
    if (mail.to === 'user' && !SEND_USER_EMAILS && !mail.essential) return;
    const to = mail.to === 'admin' ? ADMIN_ALERT : u.email;
    if (!to) return;
    const ref = extra.ref ? String(extra.ref) : null;
    if (ref) {
      const dup = await q(`SELECT 1 FROM email_log WHERE user_id=$1 AND kind=$2 AND ref=$3 AND status='sent' LIMIT 1`, [u.id, kind, ref]);
      if (dup.rows.length) return;
    }
    const r = await mailer.send({ to, subject: mail.subject, text: mail.text, html: mail.html, replyTo: CONTACT_EMAIL.includes('@') ? CONTACT_EMAIL : undefined });
    await q(`INSERT INTO email_log (user_id,kind,ref,to_email,subject,status,error) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [u.id, kind, ref, to, mail.subject, r.ok ? 'sent' : 'failed', r.ok ? null : r.error]);
  } catch (e) { console.error('notify failed:', kind, e.message); }
}

// Looks for trials and subscriptions that are ending or have ended. Safe to run often: each email is sent once.
async function runNotifications() {
  const out = { trial_ending: 0, sub_ending: 0, ended: 0 };
  if (!mailer.configured()) return out;
  const iso = d => new Date(d).toISOString();
  const te = await q(`SELECT u.* FROM users u WHERE u.role='user' AND u.status='active' AND u.access_type='trial'
    AND u.access_end > now() AND u.access_end < now() + interval '24 hours'
    AND EXISTS (SELECT 1 FROM access_grants g WHERE g.user_id=u.id AND g.grant_type='trial' AND g.ends_at=u.access_end AND g.starts_at < now() - interval '6 hours')`);
  for (const u of te.rows) { await notify('user_trial_ending', u, { end: u.access_end, ref: iso(u.access_end) }); out.trial_ending++; }
  const se = await q(`SELECT * FROM users WHERE role='user' AND status='active' AND access_type='subscription'
    AND access_end > now() AND access_end < now() + interval '7 days'`);
  for (const u of se.rows) {
    const dl = Math.max(1, daysLeft(u.access_end));
    await notify('user_sub_ending', u, { end: u.access_end, daysLeft: dl, ref: iso(u.access_end) });
    await notify('admin_sub_ending', u, { end: u.access_end, daysLeft: dl, ref: iso(u.access_end) }); out.sub_ending++;
  }
  const en = await q(`SELECT * FROM users WHERE role='user' AND status='active' AND access_type IN ('trial','subscription')
    AND access_end < now() AND access_end > now() - interval '3 days'`);
  for (const u of en.rows) {
    const qc = (await q('SELECT count(*)::int AS n FROM queries WHERE user_id=$1', [u.id])).rows[0].n;
    await notify('user_access_ended', u, { end: u.access_end, ref: iso(u.access_end) });
    await notify('admin_access_ended', u, { end: u.access_end, type: u.access_type, queryCount: qc, ref: iso(u.access_end) }); out.ended++;
  }
  return out;
}

app.get('/cron/notify', async (req, res) => {
  const key = String(req.query.key || '');
  if (!CRON_KEY || !key) return res.status(404).send('Not found');
  const a = crypto.createHash('sha256').update(key).digest(), b = crypto.createHash('sha256').update(CRON_KEY).digest();
  if (!crypto.timingSafeEqual(a, b)) return res.status(404).send('Not found');
  try { res.json({ ok: true, checked: await runNotifications(), roads: await feeds.refreshAll(q) }); } catch (e) { console.error(e); res.status(500).json({ ok: false }); }
});

// ---------- shipment form and route comparison ----------
const usd = n => '$' + Math.round(n).toLocaleString('en-US');
const dayTxt = n => (Math.round(n * 2) / 2) + (n === 1 ? ' day' : ' days');
const opt = (obj, sel, labelFn) => Object.keys(obj).map(k => `<option value="${esc(k)}"${k === sel ? ' selected' : ''}>${esc(labelFn ? labelFn(obj[k], k) : obj[k].name)}</option>`).join('');

app.get('/static/admin.js', (req, res) => {
  res.type('application/javascript').send(`document.addEventListener('submit',function(e){var m=e.target.getAttribute&&e.target.getAttribute('data-confirm');if(m&&!window.confirm(m))e.preventDefault();});`);
});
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
<p><small>Results are indicative estimates, not quotes. Daily limit: ${MAX_QUERIES_PER_DAY} comparisons per user.</small></p>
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
  if (req.user.role !== 'admin') await q(`INSERT INTO settings (key,value) VALUES ('queries_total','1') ON CONFLICT (key) DO UPDATE SET value=(settings.value::int+1)::text`);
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

function detailHtml(r) {
  const c = r.cost, d = r.days;
  const g = (a, v) => `<tr class="g"><td>${a}</td><td class="n">${usd(v)}</td></tr>`;
  const s = (a, v, n) => `<tr class="s"><td>${a}${n ? ' <small>' + n + '</small>' : ''}</td><td class="n">${usd(v)}</td></tr>`;
  const cost = `<table class="dt"><tr><th>Cost breakdown</th><th style="text-align:right">USD</th></tr>
${g('Ocean freight and surcharges', c.ocean)}${s('Base ocean freight', c.oceanBase)}${s('Risk and congestion surcharges', c.surcharge, Math.round(c.surcharge / Math.max(1, c.oceanBase) * 100) + '% of base')}
${g('Port and clearance fees', c.port)}${s('Origin handling and export clearance', c.portOrigin)}${s('Destination port charges', c.portDest)}${s('Customs clearance', c.clearance)}
${g('Inland haul', c.inland)}${g('Border and permits', c.border)}
${g('Insurance and contingency', c.insurance)}${s('Cargo and war-risk insurance', c.insuranceOnly)}${s('Contingency allowance', c.contingency)}
<tr class="t"><td>Total</td><td class="n">${usd(r.total)}</td></tr></table>`;
  const time = `<table class="dt"><tr><th>Lead time by stage</th><th style="text-align:right">Time</th></tr>
<tr><td>Origin handling and export clearance</td><td class="n">${dayTxt(d.origin)}</td></tr><tr><td>Sea transit</td><td class="n">${dayTxt(d.sea)}</td></tr>
<tr><td>Destination port and clearance</td><td class="n">${dayTxt(d.port)}</td></tr><tr><td>Inland road transit</td><td class="n">${dayTxt(d.inland)}</td></tr>
<tr class="t"><td>Total lead time</td><td class="n">${dayTxt(r.totalDays)}</td></tr></table>`;
  const risk = `<table class="dt"><tr><th>Route and risk</th><th style="text-align:right">Level</th></tr>
${r.corridors.map(k => `<tr><td>${esc(k.name)} <small>${k.days} days at sea</small></td><td class="n"><span class="risk r${k.level}">${esc(DATA.levels[k.level])}</span></td></tr>`).join('')}
<tr><td>Road via ${esc(r.via)}<br><small>${r.km > 100 ? '~' + r.km.toLocaleString('en-US') + ' km, ' : ''}${r.crossings} border crossing${r.crossings === 1 ? '' : 's'}</small><br><small>${r.roadLive ? 'Distance and driving time: live (Google Routes)' : 'Distance and driving time: sample values'}</small></td><td class="n"></td></tr></table>`;
  return `<div class="dgrid"><div>${cost}</div><div>${time}</div><div>${risk}</div></div>`;
}

function resultsPage(req, row, live, cfg) {
  const p = row.params, out = engine.compute(p, live, cfg), notes = rc.describe(cfg);
  const find = id => out.routes.find(r => r.id === id);
  const sum = (title, r, val) => `<div class="card pick"><small>${title}</small><br><b>${esc(r.name)}</b><br>${val}</div>`;
  const trs = out.routes.map(r => `<tr${r.baseline ? ' class="base"' : ''}>
<td><b>${esc(r.name)}</b><small>${esc(r.via)}</small>${r.tags.map(t => `<span class="badge">${esc(t)}</span>`).join('')}</td>
<td><span class="risk r${r.level}">${esc(r.levelName)}</span><small>${esc(r.topCorridor)}</small></td>
<td><b>${usd(r.total)}</b></td><td><b>${dayTxt(r.totalDays)}</b></td>
<td><button type="button" class="btn sm" data-target="d-${esc(r.id)}" aria-expanded="false">Get Details</button></td></tr>
<tr class="drow" id="d-${esc(r.id)}" hidden><td colspan="5">${detailHtml(r)}</td></tr>`).join('');
  const profile = `${esc(DATA.origins[p.origin].name)} to ${esc(DATA.destinations[p.dest].name)} &middot; ${esc(engine.SIZES[p.size])}${p.size === 'lcl' ? ' (' + esc(p.cbm) + ' CBM)' : p.qty > 1 ? ' x ' + esc(p.qty) : ''} &middot; ${p.cargo === 'hazardous' ? 'Hazardous' : 'General'}, ${p.temp === 'reefer' ? 'reefer' : 'dry'} &middot; cargo value ${esc(usd(p.value))}${p.description ? ' &middot; ' + esc(p.description) : ''}`;
  return page(req, 'Route comparison', `<h1>Route comparison</h1>
<div class="card"><p>${profile}</p><p><small>Calculated ${esc(fmt(new Date()))}. ${esc(notes.rates)}. ${esc(notes.risk)}. Costs and lead times are indicative, not a quote.<br>Road distance and driving time: ${out.liveInfo.legs ? 'live from Google Routes for ' + out.liveInfo.legs + ' of ' + out.liveInfo.total + ' routes (updated ' + esc(fmtDay(out.liveInfo.fetchedAt)) + ')' : 'sample values'}.</small></p>
<a class="btn" href="/app/queries/${row.id}/pdf">Download PDF report</a> <a class="btn alt" href="/app/shipment">New comparison</a> <a class="btn alt" href="/app/queries">My past queries</a></div>
<div class="row3">${sum('Lowest risk', find(out.safest), usd(find(out.safest).total) + ' &middot; ' + dayTxt(find(out.safest).totalDays))}
${sum('Lowest cost', find(out.cheapest), usd(find(out.cheapest).total) + ' &middot; risk: ' + esc(find(out.cheapest).levelName))}
${sum('Fastest', find(out.fastest), dayTxt(find(out.fastest).totalDays) + ' &middot; ' + usd(find(out.fastest).total))}</div>
<div class="card"><h2>Summary: routes from most to least risk-intense</h2>
<p><button type="button" class="btn alt sm" data-all="1">Expand all details</button></p>
<div class="scroll"><table class="rt"><tr><th>Route</th><th>Risk</th><th>Total cost (USD)</th><th>Lead time</th><th></th></tr>${trs}</table></div></div>
<div class="card"><h2>Notes</h2>${out.warnings.map(w => `<div class="warn">${esc(w)}</div>`).join('')}
<p><small>Risk levels follow the JMIC scale (Low, Moderate, Substantial, Severe, Critical)${notes.riskEdited ? ' and are set by VnS Solutions' : ' and are sample values in this pilot'}. The baseline route passes through the Strait of Hormuz and is shown for comparison.</small></p></div>
<script src="/static/results.js"></script>`);
}

app.get('/static/results.js', (req, res) => {
  res.type('application/javascript').send(`document.addEventListener('click',function(e){
var all=e.target.closest('button[data-all]');
if(all){var open=all.getAttribute('data-open')!=='1';document.querySelectorAll('tr.drow').forEach(function(r){r.hidden=!open;});
document.querySelectorAll('button[data-target]').forEach(function(b){b.textContent=open?'Hide Details':'Get Details';b.setAttribute('aria-expanded',open?'true':'false');});
all.setAttribute('data-open',open?'1':'0');all.textContent=open?'Collapse all details':'Expand all details';return;}
var b=e.target.closest('button[data-target]');if(!b)return;var r=document.getElementById(b.getAttribute('data-target'));if(!r)return;
var o=r.hidden;r.hidden=!o;b.textContent=o?'Hide Details':'Get Details';b.setAttribute('aria-expanded',o?'true':'false');});`);
});

async function loadQueryFor(req, res) {
  const r = await q('SELECT * FROM queries WHERE id=$1', [parseInt(req.params.id, 10) || 0]);
  const row = r.rows[0];
  if (!row || (row.user_id !== req.user.id && req.user.role !== 'admin')) { res.status(404).send('Not found'); return null; }
  if (req.user.role !== 'admin' && new Date(row.created_at) < addDays(new Date(), -HISTORY_DAYS)) { res.status(404).send('This query is older than ' + HISTORY_DAYS + ' days and is no longer available.'); return null; }
  return row;
}

app.get('/app/queries/:id', requireAccess, async (req, res) => {
  const row = await loadQueryFor(req, res); if (!row) return;
  res.send(resultsPage(req, row, await feeds.getRoad(q), await rc.getConfig(q)));
});

app.get('/app/queries/:id/pdf', requireAccess, async (req, res) => {
  const row = await loadQueryFor(req, res); if (!row) return;
  const owner = (await q('SELECT name, job_title, company, email FROM users WHERE id=$1', [row.user_id])).rows[0];
  const cfgP = await rc.getConfig(q);
  pdf.build(res, { row, user: owner, out: engine.compute(row.params, await feeds.getRoad(q), cfgP), notes: rc.describe(cfgP), DATA, SIZES: engine.SIZES, filename: 'GCC-route-comparison-' + row.id + '.pdf' });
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
    const ur = await q('SELECT * FROM users WHERE id=$1', [userId]);
    notify('user_trial_started', ur.rows[0], { end, days, ref: end.toISOString() });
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
<div class="card"><h2>Password</h2><p><small>Creates a one-time link you can send to the user yourself, for example by WhatsApp or email.</small></p><form method="post" action="${base}/reset-link">${csrfField(req)}<button class="btn alt">Create password reset link</button></form></div>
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
  notify('user_sub_active', u, { end, invoiceNo: (b.invoice_no || '').trim(), ref: end.toISOString() });
  flash(req, 'ok', 'Subscription active until ' + fmtDay(end) + '.'); res.redirect('/admin/users/' + u.id);
});

app.post('/admin/users/:id/reset-link', requireAdmin, async (req, res) => {
  const u = await loadTarget(req, res); if (!u) return;
  const token = await createResetToken(u.id);
  flash(req, 'ok', 'Password reset link for ' + u.email + ' (works once, valid ' + RESET_MINUTES + ' minutes): ' + baseUrl(req) + '/reset?token=' + token);
  res.redirect('/admin/users/' + u.id);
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

// ---------- admin: site content (credentials, counters, testimonials) ----------
app.get('/admin/site', requireAdmin, async (req, res) => {
  const S = await getSettings(), cv = await counterValues(S);
  const ts = (await q('SELECT * FROM testimonials ORDER BY id DESC')).rows;
  const trs = ts.map(x => `<tr><td><b>${esc(x.name)}</b><br><small>${esc(x.title || '')} ${esc(x.company || '')}</small></td><td>${esc(x.quote)}</td>
<td>${x.visible ? '<span class="tag active">Shown</span>' : '<span class="tag">Hidden</span>'}</td>
<td><form method="post" action="/admin/site/testimonials/${x.id}/toggle" style="display:inline">${csrfField(req)}<button class="btn alt sm">${x.visible ? 'Hide' : 'Show on home page'}</button></form>
<form method="post" action="/admin/site/testimonials/${x.id}/delete" style="display:inline">${csrfField(req)}<button class="btn warn sm">Delete</button></form></td></tr>`).join('');
  res.send(page(req, 'Site content', `<h1>Home page content</h1>
<p><a href="/" target="_blank">View home page</a></p>
<div class="two"><div class="card"><h2>Credentials section</h2><form method="post" action="/admin/site/text">${csrfField(req)}
<label>Intro sentence</label><input name="cred_title" maxlength="200" value="${esc(S.cred_title)}">
<label>Credentials, one per line (up to 6)</label><textarea name="cred_lines" rows="6" maxlength="800">${esc(S.cred_lines)}</textarea>
<button class="btn">Save</button></form></div>
<div class="card"><h2>Counters</h2><p><small>A counter appears on the home page only when its value reaches the number you set. Use a large number to hide it.</small></p>
<form method="post" action="/admin/site/thresholds">${csrfField(req)}
${cv.map(c => `<label>${esc(c.label)} (now ${c.value}) - show from</label><input name="${c.key}" type="number" min="0" max="1000000" value="${esc(S[c.key])}">`).join('')}
<button class="btn">Save</button></form></div></div>
<div class="card"><h2>Testimonials</h2><p><small>Only publish quotes you have permission to use. New ones start hidden.</small></p>
<table><tr><th>Person</th><th>Quote</th><th>Status</th><th></th></tr>${trs || '<tr><td colspan="4">None yet.</td></tr>'}</table>
<h2 style="margin-top:18px">Add a testimonial</h2><form method="post" action="/admin/site/testimonials">${csrfField(req)}<div class="form2">
<div><label>Name</label><input name="name" required maxlength="100"></div><div><label>Job title</label><input name="title" maxlength="100"></div>
<div><label>Company</label><input name="company" maxlength="100"></div></div>
<label>Quote</label><textarea name="quote" rows="3" required maxlength="500"></textarea><button class="btn">Add (hidden)</button></form></div>`));
});
app.post('/admin/site/text', requireAdmin, async (req, res) => {
  await setSetting('cred_title', (req.body.cred_title || '').slice(0, 200));
  await setSetting('cred_lines', (req.body.cred_lines || '').split('\n').map(x => x.trim()).filter(Boolean).slice(0, 6).map(x => x.slice(0, 160)).join('\n'));
  flash(req, 'ok', 'Saved.'); res.redirect('/admin/site');
});
app.post('/admin/site/thresholds', requireAdmin, async (req, res) => {
  for (const k of ['thr_users', 'thr_customers', 'thr_comparisons', 'thr_orgs']) {
    const n = parseInt(req.body[k], 10); if (!isNaN(n) && n >= 0 && n <= 1000000) await setSetting(k, n);
  }
  flash(req, 'ok', 'Saved.'); res.redirect('/admin/site');
});
app.post('/admin/site/testimonials', requireAdmin, async (req, res) => {
  const b = req.body; if (!(b.name || '').trim() || !(b.quote || '').trim()) { flash(req, 'err', 'Name and quote are required.'); return res.redirect('/admin/site'); }
  await q('INSERT INTO testimonials (name,title,company,quote) VALUES ($1,$2,$3,$4)', [b.name.trim().slice(0, 100), (b.title || '').trim().slice(0, 100), (b.company || '').trim().slice(0, 100), b.quote.trim().slice(0, 500)]);
  flash(req, 'ok', 'Added (hidden until you show it).'); res.redirect('/admin/site');
});
app.post('/admin/site/testimonials/:id/toggle', requireAdmin, async (req, res) => {
  await q('UPDATE testimonials SET visible = NOT visible WHERE id=$1', [parseInt(req.params.id, 10) || 0]); res.redirect('/admin/site');
});
app.post('/admin/site/testimonials/:id/delete', requireAdmin, async (req, res) => {
  await q('DELETE FROM testimonials WHERE id=$1', [parseInt(req.params.id, 10) || 0]); flash(req, 'ok', 'Deleted.'); res.redirect('/admin/site');
});

// ---------- admin: live data feeds ----------
app.get('/admin/feeds', requireAdmin, async (req, res) => {
  const st = await feeds.status(q);
  const tag = s => `<span class="tag ${s === 'ok' ? 'active' : s === 'flagged' ? 'pending' : 'expired'}">${esc(s)}</span>`;
  const trs = st.legs.map(l => `<tr><td>${esc(l.portName)}<br><small>to ${esc(l.destName)}</small></td><td>${l.sampleKm.toLocaleString('en-US')}</td>
<td>${l.km != null ? l.km.toLocaleString('en-US') : '-'}</td><td>${l.hours != null ? l.hours.toFixed(1) : '-'}</td><td>${tag(l.status)}${l.accepted && l.status === 'flagged' ? ' <small>accepted</small>' : ''}</td>
<td>${esc(fmtDay(l.fetchedAt))}</td><td><small>${esc(l.note)}</small></td>
<td>${l.status === 'flagged' ? `<form method="post" action="/admin/feeds/accept" style="display:inline">${csrfField(req)}<input type="hidden" name="dest" value="${esc(l.dest)}"><input type="hidden" name="port" value="${esc(l.port)}"><input type="hidden" name="value" value="${l.accepted ? '0' : '1'}"><button class="btn alt sm">${l.accepted ? 'Ignore live value' : 'Accept live value'}</button></form>` : ''}</td></tr>`).join('');
  res.send(page(req, 'Data feeds', `<h1>Data feeds</h1>
<div class="card"><h2>Road distance and driving time (Google Routes API)</h2><table>
<tr><td>Status</td><td>${st.configured ? '<span class="tag active">Connected</span>' : '<span class="tag expired">Not configured</span> &nbsp; <small>Add GOOGLE_ROUTES_API_KEY on Render. Until then, sample distances are used.</small>'}</td></tr>
<tr><td>Calls this month</td><td>${st.used} of ${st.cap} (safety limit set by you; Google's free allowance is much higher)</td></tr>
<tr><td>Refresh</td><td>Each road leg is refreshed every ${st.refreshDays} days. Your users' searches never call Google, so usage does not grow with traffic.</td></tr></table>
<form method="post" action="/admin/feeds/test" style="display:inline">${csrfField(req)}<button class="btn alt"${st.configured ? '' : ' disabled'}>Test Google connection</button></form>
<form method="post" action="/admin/feeds/refresh" style="display:inline">${csrfField(req)}<button class="btn"${st.configured ? '' : ' disabled'}>Refresh all road legs now</button></form></div>
<div class="card"><h2>Road legs</h2><div class="scroll"><table><tr><th>Route leg</th><th>Sample km</th><th>Live km</th><th>Driving hours</th><th>Status</th><th>Updated</th><th>Note</th><th></th></tr>${trs}</table></div>
<p><small>Flagged legs differ a lot from the sample distance (for example because of a wrong coordinate) and are not used until you accept them. Border crossings and per-km rates are still your own assumptions.</small></p></div>
<div class="card"><h2>Other data</h2><table>
<tr><td>Ocean freight, sea transit, port, border, permits, insurance</td><td>Your rate card (edit under Rates &amp; risk)</td></tr>
<tr><td>Security risk level</td><td>Levels you set under Rates &amp; risk</td></tr></table></div>`));
});
app.post('/admin/feeds/test', requireAdmin, async (req, res) => {
  const r = await feeds.testConnection(q);
  flash(req, r.ok ? 'ok' : 'err', r.ok ? 'Google connection works. Test route Khor Fakkan to Riyadh: ' + r.km + ' km, about ' + r.hours.toFixed(1) + ' driving hours.' : 'Google test failed. ' + r.error);
  res.redirect('/admin/feeds');
});
app.post('/admin/feeds/refresh', requireAdmin, async (req, res) => {
  const r = await feeds.refreshAll(q, { force: true });
  flash(req, r.reason && !r.refreshed && !r.flagged ? 'err' : 'ok', r.reason && !r.refreshed && !r.flagged ? 'Nothing refreshed: ' + r.reason + '.' :
    'Refreshed ' + r.refreshed + ' legs' + (r.flagged ? ', ' + r.flagged + ' flagged for your review' : '') + (r.failed ? ', ' + r.failed + ' failed (see notes below)' : '') + (r.reason ? '. Stopped early: ' + r.reason : '') + '.');
  res.redirect('/admin/feeds');
});
app.post('/admin/feeds/accept', requireAdmin, async (req, res) => {
  const d = String(req.body.dest || ''), p = String(req.body.port || '');
  if (DATA.inland[d] && DATA.inland[d][p]) await feeds.setAccepted(q, d, p, req.body.value === '1');
  res.redirect('/admin/feeds');
});

// ---------- admin: rate cards and risk levels ----------
const rcHelpers = req => ({ csrf: () => csrfField(req) });
const tabs = (on) => `<div class="tabs"><a href="/admin/rates"${on === 'rates' ? ' class="on"' : ''}>Rate card</a><a href="/admin/risk"${on === 'risk' ? ' class="on"' : ''}>Risk levels</a><a href="/admin/rates/history"${on === 'history' ? ' class="on"' : ''}>Change history</a></div>`;
async function ratesPage(req, res, which, errors, posted) {
  const cfg = await rc.getConfig(q), notes = rc.describe(cfg);
  const secs = rc.sections(cfg).filter(s => s.page === which);
  const errHtml = (errors || []).length ? `<div class="msg err"><b>Nothing was saved.</b> Please fix:<br>${errors.slice(0, 8).map(e => esc(e)).join('<br>')}</div>` : '';
  const info = which === 'rates'
    ? `<div class="card"><p><b>${esc(notes.rates)}</b></p><p><small>Users see this line on every result and PDF. All amounts are in USD. Changes apply to new and reopened comparisons immediately.</small></p>
<form method="post" action="/admin/rates/reset-all" style="display:inline" data-confirm="Restore ALL sample values, for both rates and risk levels? Everything you edited will be replaced.">${csrfField(req)}<button class="btn warn sm">Restore ALL sample values (rates and risk)</button></form></div>`
    : `<div class="card"><p><b>${esc(notes.risk)}</b></p><p><small>Check the latest JMIC advisory (published on the UKMTO website) and set each corridor. Routes are re-ranked at once. Ports currently shown on the home page diagram follow these levels.</small></p></div>`;
  const body = secs.map(s => rc.renderSection(s, cfg, rcHelpers(req), posted && posted.id === s.id ? posted.body : null)).join('');
  const preview = which === 'risk' ? `<div class="card"><h2>Resulting port risk</h2><table>${Object.entries(rc.portRisk(cfg)).map(([p, l]) => `<tr><td>${esc(cfg.ports[p].name)}</td><td><span class="risk r${l}">${esc(DATA.levels[l])}</span></td></tr>`).join('')}</table></div>` : '';
  res.send(page(req, which === 'rates' ? 'Rate card' : 'Risk levels', `<h1>Rates &amp; risk</h1>${tabs(which)}${errHtml}${info}${body}${preview}`));
}
app.get('/admin/rates', requireAdmin, (req, res) => ratesPage(req, res, 'rates'));
app.get('/admin/risk', requireAdmin, (req, res) => ratesPage(req, res, 'risk'));
app.get('/admin/rates/history', requireAdmin, async (req, res) => {
  const rows = (await q('SELECT * FROM config_history ORDER BY id DESC LIMIT 100')).rows;
  const trs = rows.map(r => `<tr><td>${esc(fmt(r.created_at))}</td><td>${esc(r.user_email || '')}</td><td>${esc(r.section)}<br><small>${esc(r.action === 'save' ? 'Saved' : r.action === 'reset' ? 'Restored sample values' : 'Restored everything')}</small></td>
<td>${(r.changes || []).map(c => esc(c.label) + (c.old !== '' || c.new !== '' ? ': <b>' + esc(c.old) + '</b> &rarr; <b>' + esc(c.new) + '</b>' : '')).join('<br>')}</td></tr>`).join('');
  res.send(page(req, 'Change history', `<h1>Rates &amp; risk</h1>${tabs('history')}<div class="card"><h2>Change history</h2><table><tr><th>When</th><th>Who</th><th>Section</th><th>What changed</th></tr>${trs || '<tr><td colspan="4">No changes yet.</td></tr>'}</table></div>`));
});
app.post('/admin/rates/reset-all', requireAdmin, async (req, res) => {
  await rc.resetAll(q, req.user.email); flash(req, 'ok', 'All values restored to the built-in sample values.'); res.redirect('/admin/rates');
});
app.post('/admin/rates/:section', requireAdmin, async (req, res) => {
  const cfg = await rc.getConfig(q), sec = rc.find(cfg, req.params.section);
  if (!sec) return res.status(404).send('Not found');
  const r = rc.parse(sec, cfg, req.body);
  if (r.errors.length) return ratesPage(req, res, sec.page, r.errors, { id: sec.id, body: req.body });
  if (!r.changes.length) { flash(req, 'ok', 'No changes to save.'); return res.redirect('/admin/' + sec.page); }
  await rc.saveChanges(q, sec, req.user.email, r.changes, r.patch);
  flash(req, 'ok', 'Saved ' + r.changes.length + ' change' + (r.changes.length === 1 ? '' : 's') + ' in "' + sec.title + '".'); res.redirect('/admin/' + sec.page + '#' + sec.id);
});
app.post('/admin/rates/:section/reset', requireAdmin, async (req, res) => {
  const cfg = await rc.getConfig(q), sec = rc.find(cfg, req.params.section);
  if (!sec) return res.status(404).send('Not found');
  await rc.resetSection(q, sec, req.user.email); flash(req, 'ok', 'Restored the sample values for "' + sec.title + '".'); res.redirect('/admin/' + sec.page + '#' + sec.id);
});

// ---------- admin: email status and log ----------
app.get('/admin/emails', requireAdmin, async (req, res) => {
  const st = mailer.status();
  const log = (await q('SELECT * FROM email_log ORDER BY id DESC LIMIT 100')).rows;
  const trs = log.map(x => `<tr><td>${esc(fmt(x.created_at))}</td><td>${esc(x.kind)}</td><td>${esc(x.to_email)}</td><td>${esc(x.subject)}</td>
<td><span class="tag ${x.status === 'sent' ? 'active' : 'expired'}">${esc(x.status)}</span>${x.error ? '<br><small>' + esc(x.error) + '</small>' : ''}</td></tr>`).join('');
  res.send(page(req, 'Emails', `<h1>Email alerts</h1>
<div class="card"><table>
<tr><td>Status</td><td>${st.configured ? '<span class="tag active">Connected</span>' : '<span class="tag expired">Not configured</span> &nbsp; <small>Add the email settings on Render (see the setup guide).</small>'}</td></tr>
<tr><td>Provider</td><td>${esc(st.provider)}</td></tr><tr><td>Sending from</td><td>${esc(st.fromName)} &lt;${esc(st.fromEmail)}&gt;</td></tr>
<tr><td>Admin alerts go to</td><td>${esc(ADMIN_ALERT || 'not set')}</td></tr>
<tr><td>Emails to customers</td><td>${SEND_USER_EMAILS ? 'On' : 'Off (set SEND_USER_EMAILS to yes once your own domain is verified)'}</td></tr>
<tr><td>Trial and renewal checks</td><td>Every 30 minutes while the app is running${CRON_KEY ? ', and when /cron/notify is called' : ''}</td></tr></table>
<form method="post" action="/admin/emails/test">${csrfField(req)}<button class="btn"${st.configured ? '' : ' disabled'}>Send a test email to me</button></form></div>
<div class="card"><h2>Recent emails</h2><table><tr><th>When</th><th>Type</th><th>To</th><th>Subject</th><th>Result</th></tr>${trs || '<tr><td colspan="5">Nothing sent yet.</td></tr>'}</table></div>`));
});
app.post('/admin/emails/test', requireAdmin, async (req, res) => {
  if (!mailer.configured() || !ADMIN_ALERT) { flash(req, 'err', 'Email is not configured yet.'); return res.redirect('/admin/emails'); }
  const r = await mailer.send({ to: ADMIN_ALERT, subject: 'Test email from GCC Route Compare', text: 'This is a test. Your email alerts are working.', html: '<p>This is a test. Your email alerts are working.</p>' });
  await q(`INSERT INTO email_log (user_id,kind,to_email,subject,status,error) VALUES (NULL,'test',$1,$2,$3,$4)`, [ADMIN_ALERT, 'Test email from GCC Route Compare', r.ok ? 'sent' : 'failed', r.ok ? null : r.error]);
  flash(req, r.ok ? 'ok' : 'err', r.ok ? 'Test email sent to ' + ADMIN_ALERT + '. Check your inbox and spam folder.' : 'Sending failed: ' + r.error);
  res.redirect('/admin/emails');
});

// ---------- errors and start ----------
app.use((err, req, res, next) => { console.error(err); res.status(500).send('Something went wrong. Please try again.'); });
const port = process.env.PORT || 3000;
setInterval(() => q(`DELETE FROM queries WHERE created_at < now() - interval '${HISTORY_DAYS} days'`).catch(() => {}), 6 * 3600 * 1000);
setInterval(() => feeds.refreshAll(q).catch(e => console.error('feed refresh failed:', e.message)), 6 * 3600 * 1000);
setInterval(() => runNotifications().catch(e => console.error('notify run failed:', e.message)), 30 * 60 * 1000);
initDb().then(() => { app.listen(port, () => console.log('Listening on ' + port)); setTimeout(() => runNotifications().catch(() => {}), 20000); setTimeout(() => feeds.refreshAll(q).catch(() => {}), 40000); })
  .catch(e => { console.error('Startup failed:', e.message); process.exit(1); });
