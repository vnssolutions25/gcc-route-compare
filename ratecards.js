// Admin-editable rate cards and risk levels: storage, merge with the built-in defaults, form definitions and validation
const DEFAULT = require('./sample-data');
const clone = o => JSON.parse(JSON.stringify(o));
const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
function merge(base, patch) { Object.keys(patch).forEach(k => { if (isObj(patch[k])) { if (!isObj(base[k])) base[k] = {}; merge(base[k], patch[k]); } else base[k] = patch[k]; }); return base; }
const getPath = (o, p) => p.split('.').reduce((a, k) => (a == null ? undefined : a[k]), o);
function setPath(o, p, v) { const ks = p.split('.'); let c = o; ks.slice(0, -1).forEach(k => { if (!isObj(c[k])) c[k] = {}; c = c[k]; }); c[ks[ks.length - 1]] = v; }
function unsetPath(o, p) { const ks = p.split('.'); let c = o; for (let i = 0; i < ks.length - 1; i++) { c = c && c[ks[i]]; if (!c) return; } delete c[ks[ks.length - 1]]; }

// ---------- storage ----------
let cache = null, cacheAt = 0;
async function init(q) {
  await q(`CREATE TABLE IF NOT EXISTS config_overrides (id INTEGER PRIMARY KEY, data JSONB NOT NULL DEFAULT '{}', updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
  await q(`CREATE TABLE IF NOT EXISTS config_history (id SERIAL PRIMARY KEY, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), user_email TEXT, section TEXT NOT NULL, action TEXT NOT NULL, changes JSONB NOT NULL DEFAULT '[]')`);
}
async function getOverrides(q) { const r = await q('SELECT data FROM config_overrides WHERE id=1'); return r.rows[0] ? r.rows[0].data : {}; }
async function getConfig(q) {
  if (cache && Date.now() - cacheAt < 30000) return cache;
  const cfg = merge(clone(DEFAULT), await getOverrides(q));
  cfg.meta = merge({ rates: { updatedAt: null, source: '' }, risk: { updatedAt: null, source: '' } }, cfg.meta || {});
  cache = cfg; cacheAt = Date.now(); return cfg;
}
const invalidate = () => { cache = null; };
async function write(q, data) { await q(`INSERT INTO config_overrides (id,data,updated_at) VALUES (1,$1,now()) ON CONFLICT (id) DO UPDATE SET data=EXCLUDED.data, updated_at=now()`, [data]); invalidate(); }
async function history(q, email, section, action, changes) { await q('INSERT INTO config_history (user_email,section,action,changes) VALUES ($1,$2,$3,$4)', [email, section, action, JSON.stringify(changes)]); }
async function saveChanges(q, sec, email, changes, patch) {
  const data = await getOverrides(q); merge(data, patch);
  setPath(data, sec.page === 'risk' ? 'meta.risk.updatedAt' : 'meta.rates.updatedAt', new Date().toISOString());
  await write(q, data); await history(q, email, sec.title, 'save', changes);
}
async function resetSection(q, sec, email) {
  const data = await getOverrides(q); sec.resetPaths.forEach(p => unsetPath(data, p));
  setPath(data, sec.page === 'risk' ? 'meta.risk.updatedAt' : 'meta.rates.updatedAt', new Date().toISOString());
  await write(q, data); await history(q, email, sec.title, 'reset', [{ label: 'Restored the built-in sample values', old: '', new: '' }]);
}
async function resetAll(q, email) { await write(q, {}); await history(q, email, 'Everything', 'reset_all', [{ label: 'Restored all built-in sample values', old: '', new: '' }]); }

// ---------- field kinds ----------
const LEVELS = DEFAULT.levels;
const KIND = {
  usd: { step: '0.01', unit: 'USD' }, pct: { step: '0.001', unit: '%', scale: 100 }, days: { step: '0.5', unit: 'days' }, hrs: { step: '0.5', unit: 'hours' },
  km: { step: '1', unit: 'km', whole: true }, int: { step: '1', unit: '', whole: true }, x: { step: '0.01', unit: 'x' }, cbm: { step: '1', unit: 'CBM' },
  level: {}, date: {}, text: {}
};
const F = (path, label, kind, min, max) => ({ path, label, kind, min, max });
const trim = n => String(Math.round(n * 1e6) / 1e6);
const toInput = (f, v) => (v == null ? '' : f.kind === 'pct' ? trim(v * 100) : String(v));
function fmtVal(f, v) {
  if (v == null || v === '') return '(blank)';
  switch (f.kind) {
    case 'pct': return trim(v * 100) + '%'; case 'usd': return 'USD ' + v; case 'days': return v + ' days'; case 'hrs': return v + ' hours';
    case 'km': return v + ' km'; case 'x': return v + 'x'; case 'cbm': return v + ' CBM'; case 'level': return v + ' (' + (LEVELS[v] || '?') + ')';
    default: return String(v);
  }
}

// ---------- form definitions ----------
function sections(cfg) {
  const pids = Object.keys(cfg.ports), dests = Object.keys(cfg.inland), lv = [1, 2, 3, 4, 5];
  const list = rows => ({ cols: ['Item', 'Value'], rows });
  const lrow = (label, f) => ({ label, fields: [f] });
  return [
    { id: 'ocean', page: 'rates', title: 'Ocean freight and destination port charges', resetPaths: ['ports'],
      help: 'Base ocean freight per container from Nhava Sheva and charges at each discharge port. The risk surcharge is added on top (see Risk-linked costs).',
      tables: [{ cols: ['Discharge port', 'Ocean freight 20 ft (USD)', 'Ocean freight 40 ft (USD)', 'Sea transit (days)', 'Port charges 20 ft (USD)', 'Port charges 40 ft (USD)', 'Port and clearance time (days)'],
        rows: pids.map(p => { const n = cfg.ports[p].name; return { label: n, fields: [
          F(`ports.${p}.ocean.c20`, n + ': ocean freight 20 ft', 'usd', 0, 50000), F(`ports.${p}.ocean.c40`, n + ': ocean freight 40 ft', 'usd', 0, 50000),
          F(`ports.${p}.seaDays`, n + ': sea transit', 'days', 0, 120),
          F(`ports.${p}.port.c20`, n + ': port charges 20 ft', 'usd', 0, 20000), F(`ports.${p}.port.c40`, n + ': port charges 40 ft', 'usd', 0, 20000),
          F(`ports.${p}.portDays`, n + ': port and clearance time', 'days', 0, 60)]}; }) }] },
    { id: 'origin', page: 'rates', title: 'Origin handling, clearance and container factors', resetPaths: ['rates.origin', 'rates.clearance', 'rates.clearanceExtraPerContainer', 'rates.hcFactor'],
      help: 'Charges at Nhava Sheva and the customs clearance fee at destination.',
      tables: [list([
        lrow('Origin handling and export clearance, 20 ft (USD)', F('rates.origin.c20', 'Origin handling 20 ft', 'usd', 0, 20000)),
        lrow('Origin handling and export clearance, 40 ft (USD)', F('rates.origin.c40', 'Origin handling 40 ft', 'usd', 0, 20000)),
        lrow('Origin handling time (days)', F('rates.origin.days', 'Origin handling time', 'days', 0, 30)),
        lrow('Customs clearance at destination, per consignment (USD)', F('rates.clearance', 'Customs clearance', 'usd', 0, 20000)),
        lrow('Extra clearance for each additional container (USD)', F('rates.clearanceExtraPerContainer', 'Extra clearance per additional container', 'usd', 0, 5000)),
        lrow('Price factor for a 40 ft high cube (x a 40 ft container)', F('rates.hcFactor', '40 ft high cube factor', 'x', 0.5, 3))])] },
    { id: 'road', page: 'rates', title: 'Trucking, borders and road time', resetPaths: ['rates.roadPerKm', 'rates.minInland', 'rates.borderPerCrossing', 'rates.inlandTime'],
      help: 'Trucking cost is distance x the per-km rate. Road time is driving time x the truck factor, divided by driving hours per day, plus border waits.',
      tables: [list([
        lrow('Trucking rate, 20 ft (USD per km)', F('rates.roadPerKm.c20', 'Trucking rate 20 ft', 'usd', 0, 50)),
        lrow('Trucking rate, 40 ft (USD per km)', F('rates.roadPerKm.c40', 'Trucking rate 40 ft', 'usd', 0, 50)),
        lrow('Minimum trucking charge per truck (USD)', F('rates.minInland', 'Minimum trucking charge', 'usd', 0, 10000)),
        lrow('Border handling, transit documents and permits per crossing (USD)', F('rates.borderPerCrossing', 'Border cost per crossing', 'usd', 0, 10000)),
        lrow('Truck time as a multiple of car driving time', F('rates.inlandTime.truckFactor', 'Truck time factor', 'x', 0.5, 5)),
        lrow('Driving hours per day', F('rates.inlandTime.hoursPerDay', 'Driving hours per day', 'hrs', 4, 24)),
        lrow('Waiting time per border crossing (days)', F('rates.inlandTime.borderWaitDays', 'Border waiting time', 'days', 0, 10)),
        lrow('Buffer added to every road leg (days)', F('rates.inlandTime.bufferDays', 'Road buffer', 'days', 0, 10)),
        lrow('Shortest road time shown (days)', F('rates.inlandTime.minDays', 'Shortest road time', 'days', 0, 10))])] },
    { id: 'legs', page: 'rates', title: 'Road legs: border crossings and fallback distance', resetPaths: ['inland'],
      help: 'Border crossings always come from here. Distance and time are used only when live Google data is not available.',
      tables: [{ cols: ['Road leg', 'Border crossings', 'Fallback distance (km)', 'Fallback road time (days)'],
        rows: dests.reduce((a, d) => a.concat(Object.keys(cfg.inland[d]).map(p => { const n = cfg.ports[p].name + ' to ' + cfg.destinations[d].name; return { label: n, fields: [
          F(`inland.${d}.${p}.crossings`, n + ': border crossings', 'int', 0, 10), F(`inland.${d}.${p}.km`, n + ': fallback distance', 'km', 0, 10000), F(`inland.${d}.${p}.days`, n + ': fallback road time', 'days', 0, 30)]}; })), []) }] },
    { id: 'riskcost', page: 'rates', title: 'Risk-linked costs: surcharges, insurance and contingency',
      resetPaths: ['rates.surchargePct', 'rates.warRiskPct', 'rates.insuranceBase', 'rates.contingencyBase', 'rates.contingencyPerLevel', 'rates.insuranceAddOn'],
      help: 'Costs that rise with the route risk level (1 Low to 5 Critical). Enter percentages, for example 20 for 20%.',
      tables: [{ cols: ['Route risk level', 'Risk and congestion surcharge (% of ocean freight)', 'War-risk insurance premium (% of cargo value)'],
        rows: lv.map(L => ({ label: L + ' - ' + LEVELS[L], fields: [F(`rates.surchargePct.${L}`, `Level ${L} surcharge`, 'pct', 0, 200), F(`rates.warRiskPct.${L}`, `Level ${L} war-risk premium`, 'pct', 0, 20)] })) },
        list([
          lrow('Cargo insurance, base rate (% of cargo value)', F('rates.insuranceBase', 'Base cargo insurance', 'pct', 0, 10)),
          lrow('Extra insurance for hazardous cargo (% of cargo value)', F('rates.insuranceAddOn.hazardous', 'Hazardous insurance add-on', 'pct', 0, 5)),
          lrow('Extra insurance for reefer cargo (% of cargo value)', F('rates.insuranceAddOn.reefer', 'Reefer insurance add-on', 'pct', 0, 5)),
          lrow('Contingency allowance at level 1 (% of freight costs)', F('rates.contingencyBase', 'Base contingency', 'pct', 0, 50)),
          lrow('Extra contingency for each higher risk level (% of freight costs)', F('rates.contingencyPerLevel', 'Contingency per risk level', 'pct', 0, 50))])] },
    { id: 'multipliers', page: 'rates', title: 'Cargo type multipliers and LCL', resetPaths: ['rates.multipliers', 'rates.lcl'],
      help: 'A value of 1.6 means 60% more than the standard dry general-cargo price. Several multipliers combine (for example hazardous reefer).',
      tables: [{ cols: ['Cargo type', 'Ocean freight (x)', 'Port charges (x)', 'Inland haul (x)', 'Border and permits (x)'], rows: [
        { label: 'Reefer', fields: [F('rates.multipliers.reefer.ocean', 'Reefer: ocean', 'x', 0.1, 20), F('rates.multipliers.reefer.port', 'Reefer: port', 'x', 0.1, 20), F('rates.multipliers.reefer.inland', 'Reefer: inland', 'x', 0.1, 20), null] },
        { label: 'Hazardous', fields: ['ocean', 'port', 'inland', 'border'].map(k => F('rates.multipliers.hazardous.' + k, 'Hazardous: ' + k, 'x', 0.1, 20)) },
        { label: 'Out of gauge / project cargo', fields: ['ocean', 'port', 'inland', 'border'].map(k => F('rates.multipliers.oog.' + k, 'Out of gauge: ' + k, 'x', 0.1, 20)) }] },
        list([lrow('LCL price premium (x the equivalent share of a 20 ft container)', F('rates.lcl.premium', 'LCL premium', 'x', 0.5, 5)),
          lrow('CBM treated as one full 20 ft container', F('rates.lcl.basisCbm', 'LCL basis', 'cbm', 5, 67))])] },
    { id: 'source', page: 'rates', title: 'Rate card source note', resetPaths: ['meta.rates.source'],
      help: 'A short note shown to users next to the rate card date, for example "GoComet Freight Index and forwarder quotes, week 3".',
      tables: [list([lrow('Where these rates come from', F('meta.rates.source', 'Rate card source note', 'text', 0, 200))])] },
    { id: 'risk', page: 'risk', title: 'Sea corridor risk levels', resetPaths: ['corridors', 'meta.risk'],
      help: 'Set each corridor to the latest JMIC threat level (1 Low, 2 Moderate, 3 Substantial, 4 Severe, 5 Critical) and note the advisory used. A route takes the highest level among its corridors, and routes are ranked by it.',
      tables: [{ cols: ['Sea corridor', 'Risk level', 'As of', 'Source or note (for example JMIC advisory update number)'],
        rows: Object.keys(cfg.corridors).map(c => { const n = cfg.corridors[c].name; return { label: n, fields: [F(`corridors.${c}.level`, n + ': risk level', 'level', 1, 5), F(`corridors.${c}.asOf`, n + ': as of', 'date'), F(`corridors.${c}.note`, n + ': note', 'text', 0, 200)] }; }) },
        list([lrow('Overall risk source note (shown to users)', F('meta.risk.source', 'Risk source note', 'text', 0, 200))])] }
  ];
}
const flat = sec => sec.tables.reduce((a, t) => a.concat(t.rows.reduce((b, r) => b.concat(r.fields.filter(Boolean)), [])), []);
const find = (cfg, id) => sections(cfg).find(s => s.id === id);

// ---------- reading a submitted form ----------
function parse(sec, cfg, body) {
  const errors = [], changes = [], patch = {};
  flat(sec).forEach((f, i) => {
    const raw = body['f' + i]; if (raw === undefined) return;
    const old = getPath(cfg, f.path); let val;
    if (f.kind === 'text') { val = String(raw).trim().slice(0, 200); if (val === String(old == null ? '' : old)) return; }
    else if (f.kind === 'date') { val = String(raw).trim(); if (val && !/^\d{4}-\d{2}-\d{2}$/.test(val)) { errors.push(f.label + ': enter a valid date.'); return; } if (val === String(old == null ? '' : old)) return; }
    else if (f.kind === 'level') { val = parseInt(raw, 10); if (!(val >= 1 && val <= 5)) { errors.push(f.label + ': choose a level from 1 to 5.'); return; } if (val === old) return; }
    else {
      const s = String(raw).trim().replace(/,/g, ''); const K = KIND[f.kind];
      if (s === '') { errors.push(f.label + ': a value is required.'); return; }
      let n = Number(s);
      if (!isFinite(n)) { errors.push(f.label + ': "' + String(raw).slice(0, 20) + '" is not a number.'); return; }
      if (n < f.min || n > f.max) { errors.push(f.label + ': enter a value between ' + f.min + ' and ' + f.max + (K.unit ? ' ' + K.unit : '') + '.'); return; }
      n = n / (K.scale || 1); n = K.whole ? Math.round(n) : Math.round(n * 1e6) / 1e6;
      if (Math.abs(n - Number(old)) < 1e-9) return; val = n;
    }
    changes.push({ path: f.path, label: f.label, old: fmtVal(f, old), new: fmtVal(f, val) }); setPath(patch, f.path, val);
  });
  if (sec.id === 'risk') {   // a changed level stamps today's date unless you typed a date
    const today = new Date().toISOString().slice(0, 10);
    changes.filter(c => /\.level$/.test(c.path)).slice().forEach(c => {
      const dp = c.path.replace(/\.level$/, '.asOf');
      if (!changes.some(x => x.path === dp)) { changes.push({ path: dp, label: c.label.replace(': risk level', ': as of'), old: getPath(cfg, dp) || '(blank)', new: today }); setPath(patch, dp, today); }
    });
  }
  return { errors, changes, patch };
}

// ---------- drawing a section ----------
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function inputHtml(f, i, cfg, posted) {
  const name = 'f' + i, cur = posted && posted[name] !== undefined ? posted[name] : toInput(f, getPath(cfg, f.path)), K = KIND[f.kind] || {};
  if (f.kind === 'level') return `<select name="${name}">${[1, 2, 3, 4, 5].map(L => `<option value="${L}"${String(cur) === String(L) ? ' selected' : ''}>${L} - ${esc(LEVELS[L])}</option>`).join('')}</select>`;
  if (f.kind === 'date') return `<input type="date" name="${name}" value="${esc(cur)}">`;
  if (f.kind === 'text') return `<input type="text" name="${name}" maxlength="200" value="${esc(cur)}">`;
  return `<input type="number" name="${name}" step="${K.step}" min="${f.min}" max="${f.max}" value="${esc(cur)}" required>`;
}
function renderSection(sec, cfg, h, posted) {
  let idx = 0;
  const tables = sec.tables.map(t => `<div class="scroll"><table class="rc"><tr>${t.cols.map(c => `<th>${esc(c)}</th>`).join('')}</tr>${t.rows.map(r =>
    `<tr><td>${esc(r.label)}</td>${r.fields.map(f => f ? `<td>${inputHtml(f, idx++, cfg, posted)}</td>` : '<td></td>').join('')}</tr>`).join('')}</table></div>`).join('');
  return `<div class="card" id="${sec.id}"><h2>${esc(sec.title)}</h2><p><small>${esc(sec.help)}</small></p>
<form method="post" action="/admin/rates/${sec.id}">${h.csrf()}${tables}<button class="btn">Save</button></form>
<form method="post" action="/admin/rates/${sec.id}/reset" style="display:inline" data-confirm="Restore the sample values for this section? The numbers you typed here will be replaced.">${h.csrf()}<button class="btn alt sm" style="margin-top:8px">Restore sample values for this section</button></form></div>`;
}

// ---------- notes shown to users ----------
const dayFmt = d => new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(d));
function describe(cfg) {
  const mr = cfg.meta.rates, mk = cfg.meta.risk;
  return {
    ratesEdited: !!mr.updatedAt, riskEdited: !!mk.updatedAt,
    rates: mr.updatedAt ? 'Rate card maintained by VnS Solutions, updated ' + dayFmt(mr.updatedAt) + (mr.source ? ' (' + mr.source + ')' : '') : 'Rate card: sample data (illustrative)',
    risk: mk.updatedAt ? 'Risk levels set by VnS Solutions, updated ' + dayFmt(mk.updatedAt) + (mk.source ? ' (' + mk.source + ')' : '') : 'Risk levels: sample values'
  };
}
function portRisk(cfg) {
  const out = {}; Object.keys(cfg.ports).forEach(p => { out[p] = Math.max.apply(null, cfg.ports[p].exposure.map(e => cfg.corridors[e.c].level)); }); return out;
}

module.exports = { init, getConfig, invalidate, sections, find, flat, parse, renderSection, saveChanges, resetSection, resetAll, describe, portRisk, merge, clone, getPath };
