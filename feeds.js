// Live data feeds. Feed 1: road distance and driving time from Google Routes API (cached, with a monthly call cap).
const D = require('./sample-data');
const KEY = (process.env.GOOGLE_ROUTES_API_KEY || '').trim().replace(/^["']+|["']+$/g, '').trim();   // tolerate quotes pasted by mistake
const BASE = (process.env.GOOGLE_ROUTES_API_BASE || 'https://routes.googleapis.com').replace(/\/$/, '');   // BASE override is for testing only
const CAP = parseInt(process.env.GOOGLE_ROUTES_MONTHLY_CAP || '300', 10);       // safety limit on calls per month
const REFRESH_DAYS = parseInt(process.env.ROAD_REFRESH_DAYS || '30', 10);
const configured = () => !!KEY;
const monthKey = () => new Date().toISOString().slice(0, 7);
let busy = false;

async function init(q) {
  await q(`CREATE TABLE IF NOT EXISTS road_legs (
    dest TEXT NOT NULL, port TEXT NOT NULL, km INTEGER, hours NUMERIC, status TEXT NOT NULL, note TEXT,
    accepted BOOLEAN NOT NULL DEFAULT false, fetched_at TIMESTAMPTZ, tried_at TIMESTAMPTZ, PRIMARY KEY (dest, port))`);
  await q(`CREATE TABLE IF NOT EXISTS feed_usage (feed TEXT NOT NULL, month TEXT NOT NULL, calls INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (feed, month))`);
}
const usage = async q => ((await q('SELECT calls FROM feed_usage WHERE feed=$1 AND month=$2', ['google_routes', monthKey()])).rows[0] || { calls: 0 }).calls;
const bump = q => q(`INSERT INTO feed_usage (feed,month,calls) VALUES ('google_routes',$1,1) ON CONFLICT (feed,month) DO UPDATE SET calls = feed_usage.calls + 1`, [monthKey()]);

// Turns a Google error response into a short readable message with a suggested fix
function diagnose(status, raw) {
  let j = null; try { j = JSON.parse(raw); } catch (e) { /* not JSON */ }
  const e = (j && j.error) || {}, msg = e.message || '', det = (e.details || []).find(d => d && d.reason) || {}, reason = det.reason || '';
  const all = (reason + ' ' + msg + ' ' + (e.status || '')).toLowerCase();
  let hint = '';
  if (/service_disabled|has not been used|is disabled|accessnotconfigured/.test(all)) hint = 'Enable "Routes API" in the same Google Cloud project that owns this key (APIs & Services > Library).';
  else if (/billing/.test(all)) hint = 'Billing is not enabled for this project. Link a billing account on the Billing page.';
  else if (/api_key_service_blocked|are blocked|api_target_blocked/.test(all)) hint = 'The key is restricted and does not allow Routes API. Edit the key, open API restrictions and tick "Routes API".';
  else if (/referrer|ip_address|ip address|android|ios_bundle|api_key_ip/.test(all)) hint = 'The key has an application restriction (websites, IP addresses or apps). Set Application restrictions to None and keep only the API restriction.';
  else if (/api_key_invalid|api key not valid|missing a valid api key|api key expired/.test(all)) hint = 'Google does not accept the key. Copy it again into GOOGLE_ROUTES_API_KEY on Render (no quotes or spaces).';
  else if (status === 429 || /quota|rate/.test(all)) hint = 'A Google quota was reached. Check Routes API > Quotas in Google Cloud.';
  else if (status === 403 || status === 401) hint = 'Google refused access. In the project that owns the key, check: 1) Routes API is enabled, 2) billing is linked, 3) the key allows Routes API and has no website or IP restriction. Changes can take a few minutes.';
  let s = 'HTTP ' + status + (e.status ? ' ' + e.status : '') + (reason ? ' [' + reason + ']' : '') + (msg ? ': ' + msg : (j ? '' : ': ' + String(raw).slice(0, 120)));
  if (det.metadata && det.metadata.consumer) s += ' (' + det.metadata.consumer + ')';
  if (hint) s += ' FIX: ' + hint;
  return s.split(KEY).join('***').slice(0, 700);
}

async function fetchRoute(from, to) {
  const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), 20000);
  const ll = p => ({ location: { latLng: { latitude: p[0], longitude: p[1] } } });
  try {
    const r = await fetch(BASE + '/directions/v2:computeRoutes', {
      method: 'POST', signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': KEY, 'X-Goog-FieldMask': 'routes.duration,routes.distanceMeters' },
      body: JSON.stringify({ origin: ll(from), destination: ll(to), travelMode: 'DRIVE', routingPreference: 'TRAFFIC_UNAWARE', units: 'METRIC' })
    });
    const raw = await r.text();
    if (!r.ok) return { ok: false, error: diagnose(r.status, raw) };
    const j = JSON.parse(raw), route = j.routes && j.routes[0];
    if (!route || !route.distanceMeters) return { ok: false, noRoute: true, error: 'No driving route found' };
    return { ok: true, km: Math.round(route.distanceMeters / 1000), hours: parseFloat(String(route.duration)) / 3600 };
  } catch (e) {
    return { ok: false, error: (e.name === 'AbortError' ? 'Timed out' : String(e.message || e)).split(KEY).join('***').slice(0, 240) };
  } finally { clearTimeout(timer); }
}

// Guard against bad coordinates: a result far from the sample distance is flagged and not used until you accept it
function check(sampleKm, km) {
  if (sampleKm < 100) return Math.abs(km - sampleKm) <= 60;
  const ratio = km / sampleKm; return ratio >= 0.5 && ratio <= 2.0;
}

async function refreshLeg(q, dest, port) {
  if (!configured()) return { skipped: 'not configured' };
  if ((await usage(q)) >= CAP) return { skipped: 'monthly cap reached' };
  const sample = D.inland[dest][port], from = D.ports[port].latlng, to = D.destinations[dest].latlng;
  await bump(q);
  const r = await fetchRoute(from, to);
  const existing = (await q('SELECT * FROM road_legs WHERE dest=$1 AND port=$2', [dest, port])).rows[0];
  if (r.ok) {
    const good = check(sample.km, r.km);
    const note = good ? 'Live result accepted' : 'Differs a lot from the sample distance (' + sample.km + ' km). Check the coordinates, then accept or ignore.';
    await q(`INSERT INTO road_legs (dest,port,km,hours,status,note,fetched_at,tried_at) VALUES ($1,$2,$3,$4,$5,$6,now(),now())
      ON CONFLICT (dest,port) DO UPDATE SET km=EXCLUDED.km, hours=EXCLUDED.hours, status=EXCLUDED.status, note=EXCLUDED.note, fetched_at=now(), tried_at=now()`,
      [dest, port, r.km, r.hours, good ? 'ok' : 'flagged', note]);
    return { ok: true, status: good ? 'ok' : 'flagged' };
  }
  if (existing && existing.km) await q('UPDATE road_legs SET tried_at=now(), note=$3 WHERE dest=$1 AND port=$2', [dest, port, 'Last refresh failed, keeping earlier value. ' + r.error]);
  else await q(`INSERT INTO road_legs (dest,port,status,note,tried_at) VALUES ($1,$2,'error',$3,now()) ON CONFLICT (dest,port) DO UPDATE SET status='error', note=EXCLUDED.note, tried_at=now()`, [dest, port, r.error]);
  return { ok: false, error: r.error };
}

async function refreshAll(q, opts) {
  const force = !!(opts && opts.force), out = { refreshed: 0, flagged: 0, failed: 0, skipped: 0, reason: '' };
  if (!configured()) { out.reason = 'not configured'; return out; }
  if (busy) { out.reason = 'already running'; return out; }
  busy = true;
  try {
    const rows = (await q('SELECT * FROM road_legs')).rows, have = {}; rows.forEach(r => { have[r.dest + ':' + r.port] = r; });
    const now = Date.now();
    for (const dest of Object.keys(D.inland)) for (const port of Object.keys(D.inland[dest])) {
      const r = have[dest + ':' + port];
      const stale = !r || (r.status === 'error' ? !r.tried_at || now - new Date(r.tried_at) > 864e5 : !r.fetched_at || now - new Date(r.fetched_at) > REFRESH_DAYS * 864e5);
      if (!force && !stale) { out.skipped++; continue; }
      const res = await refreshLeg(q, dest, port);
      if (res.skipped) { out.reason = res.skipped; break; }
      if (res.ok) { res.status === 'flagged' ? out.flagged++ : out.refreshed++; } else out.failed++;
      await new Promise(ok => setTimeout(ok, 250));
    }
  } finally { busy = false; }
  return out;
}

async function getRoad(q) {
  const r = await q(`SELECT * FROM road_legs WHERE km IS NOT NULL AND hours IS NOT NULL AND (status='ok' OR (status='flagged' AND accepted))`);
  const road = {}; r.rows.forEach(x => { road[x.dest + ':' + x.port] = { km: x.km, hours: Number(x.hours), fetchedAt: x.fetched_at }; });
  return { road };
}

async function status(q) {
  const rows = (await q('SELECT * FROM road_legs')).rows, have = {}; rows.forEach(r => { have[r.dest + ':' + r.port] = r; });
  const legs = [];
  Object.keys(D.inland).forEach(dest => Object.keys(D.inland[dest]).forEach(port => {
    const r = have[dest + ':' + port] || {};
    legs.push({ dest, port, destName: D.destinations[dest].name, portName: D.ports[port].name, sampleKm: D.inland[dest][port].km, km: r.km, hours: r.hours != null ? Number(r.hours) : null, status: r.status || 'not fetched', note: r.note || '', accepted: !!r.accepted, fetchedAt: r.fetched_at });
  }));
  return { configured: configured(), cap: CAP, used: await usage(q), refreshDays: REFRESH_DAYS, legs };
}
const setAccepted = (q, dest, port, v) => q('UPDATE road_legs SET accepted=$3 WHERE dest=$1 AND port=$2', [dest, port, v]);

// One test call (counts toward the monthly cap) so you can check the key without touching the stored legs
async function testConnection(q) {
  if (!configured()) return { ok: false, error: 'GOOGLE_ROUTES_API_KEY is not set on Render.' };
  if ((await usage(q)) >= CAP) return { ok: false, error: 'Monthly safety cap reached.' };
  await bump(q);
  return fetchRoute(D.ports.khorfakkan.latlng, D.destinations.riyadh.latlng);
}

module.exports = { diagnose, testConnection, init, configured, refreshAll, refreshLeg, getRoad, status, setAccepted };
