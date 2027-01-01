// Route comparison engine (runs only on the server)
const DEFAULT = require('./sample-data');
const D0 = DEFAULT;

const SIZES = {
  fcl20: 'FCL 20 ft container', fcl40: 'FCL 40 ft container', fcl40hc: 'FCL 40 ft high cube',
  lcl: 'LCL (part container)', oog: 'Out of gauge / project cargo'
};

function validate(b) {
  const errors = [];
  const inp = {
    origin: String(b.origin || ''), dest: String(b.dest || ''), size: String(b.size || ''),
    cargo: b.cargo === 'hazardous' ? 'hazardous' : 'general',
    temp: b.temp === 'reefer' ? 'reefer' : 'dry',
    value: parseFloat(String(b.value || '').replace(/,/g, '')),
    qty: parseInt(b.qty, 10) || 1, cbm: parseFloat(b.cbm) || 0,
    description: String(b.description || '').trim().slice(0, 120)
  };
  if (!D0.origins[inp.origin]) errors.push('Please choose an origin port.');
  if (!D0.destinations[inp.dest]) errors.push('Please choose a destination.');
  if (!SIZES[inp.size]) errors.push('Please choose a shipment size.');
  if (!(inp.value >= 1000 && inp.value <= 50000000)) errors.push('Cargo value must be between USD 1,000 and 50,000,000.');
  if (inp.size === 'lcl') {
    if (!(inp.cbm >= 1 && inp.cbm <= 60)) errors.push('For LCL, enter the volume in CBM (1 to 60).');
    inp.qty = 1;
  } else if (!(inp.qty >= 1 && inp.qty <= 20)) errors.push('Number of containers must be between 1 and 20.');
  if (inp.temp === 'reefer' && (inp.size === 'lcl' || inp.size === 'oog')) errors.push('Reefer is available for full containers only (not LCL or out of gauge).');
  return { errors, input: inp };
}

function multipliers(inp, R) {
  const m = { ocean: 1, port: 1, inland: 1, border: 1 }, X = R.multipliers;
  const apply = o => { Object.keys(o).forEach(k => { m[k] *= o[k]; }); };
  if (inp.temp === 'reefer') apply(X.reefer);
  if (inp.cargo === 'hazardous') apply(X.hazardous);
  if (inp.size === 'oog') apply(X.oog);
  return m;
}

function roadDays(hours, crossings, R) {
  const T = R.inlandTime;
  return Math.max(T.minDays, Math.round((hours * T.truckFactor / T.hoursPerDay + crossings * T.borderWaitDays + T.bufferDays) * 2) / 2);
}

// live (optional): { road: { 'dest:port': { km, hours, fetchedAt } } } from the live feeds
function compute(inp, live, cfg) {
  const D = cfg || DEFAULT, R = D.rates;
  const isLcl = inp.size === 'lcl', k = inp.size === 'fcl20' || isLcl ? 'c20' : 'c40';
  const hc = inp.size === 'fcl40hc' ? R.hcFactor : 1;
  const share = isLcl ? Math.max(inp.cbm, 2) / R.lcl.basisCbm : 1;        // share of a 20 ft container used
  const lclF = isLcl ? share * R.lcl.premium : 1;                       // LCL premium
  const qty = isLcl ? 1 : inp.qty, m = multipliers(inp, R), haz = inp.cargo === 'hazardous';
  const legs = D.inland[inp.dest] || {};
  const routes = [];

  Object.keys(legs).forEach(pid => {
    const p = D.ports[pid], leg = legs[pid];
    const lv = live && live.road && live.road[inp.dest + ':' + pid];
    const km = lv ? lv.km : leg.km, inlandDays = lv ? roadDays(lv.hours, leg.crossings, R) : leg.days;
    const corr = p.exposure.map(e => ({ name: D.corridors[e.c].name, level: D.corridors[e.c].level, days: e.days }));
    const seaLevel = Math.max.apply(null, corr.map(c => c.level));
    const level = Math.max(seaLevel, leg.roadRisk || 1);
    const top = corr.filter(c => c.level === seaLevel);

    const oceanBase = p.ocean[k] * hc * lclF * m.ocean * qty;
    const surcharge = oceanBase * R.surchargePct[seaLevel];
    const originC = R.origin[k] * lclF * m.port * qty;
    const destPort = p.port[k] * hc * lclF * m.port * qty;
    const clearance = (R.clearance + R.clearanceExtraPerContainer * (qty - 1)) * (isLcl ? 0.6 : 1) * (haz ? 1.5 : 1);
    const inlandRaw = km * R.roadPerKm[k] * m.inland * (isLcl ? Math.min(1, share) * 1.4 : 1);
    const inland = Math.max(R.minInland, inlandRaw) * qty;
    const border = leg.crossings * R.borderPerCrossing * m.border * (isLcl ? Math.max(0.3, Math.min(1, share)) : 1) * qty;

    const subtotal = oceanBase + surcharge + originC + destPort + clearance + inland + border;
    const insRate = R.insuranceBase + R.warRiskPct[level] + (haz ? R.insuranceAddOn.hazardous : 0) + (inp.temp === 'reefer' ? R.insuranceAddOn.reefer : 0);
    const insurance = inp.value * insRate;
    const contingency = subtotal * (R.contingencyBase + R.contingencyPerLevel * (level - 1));

    const days = {
      origin: R.origin.days + (isLcl ? 5 : 0),
      sea: p.seaDays,
      port: p.portDays + (isLcl ? 3 : 0) + (haz ? 1 : 0),
      inland: inlandDays
    };
    const totalDays = days.origin + days.sea + days.port + days.inland;
    const r = Math.round;
    routes.push({
      id: pid, baseline: !!p.baseline, name: p.baseline ? 'Baseline: ' + p.name + ' via Hormuz' : p.name + ' + road',
      via: leg.via, km: km, crossings: leg.crossings, roadLive: !!lv, roadFetched: lv ? lv.fetchedAt : null,
      level, levelName: D.levels[level], corridors: corr, topCorridor: top.map(c => c.name).join(', '),
      exposureAtTop: top.reduce((a, c) => a + c.days, 0),
      cost: {
        ocean: r(oceanBase + surcharge), oceanBase: r(oceanBase), surcharge: r(surcharge),
        port: r(originC + destPort + clearance), portOrigin: r(originC), portDest: r(destPort), clearance: r(clearance), inland: r(inland), border: r(border),
        insurance: r(insurance + contingency), insuranceOnly: r(insurance), contingency: r(contingency)
      },
      days, totalDays
    });
    const c = routes[routes.length - 1].cost;
    routes[routes.length - 1].total = c.ocean + c.port + c.inland + c.border + c.insurance;
  });

  // most risk-intense first; ties: longer exposure first, then cheaper first
  routes.sort((a, b) => b.level - a.level || b.exposureAtTop - a.exposureAtTop || a.total - b.total);
  const pick = (fn) => routes.reduce((best, r) => (best === null || fn(r, best) ? r : best), null);
  const cheapest = pick((r, b) => r.total < b.total).id;
  const fastest = pick((r, b) => r.totalDays < b.totalDays).id;
  const safest = pick((r, b) => r.level < b.level || (r.level === b.level && r.total < b.total)).id;
  routes.forEach(r => { r.tags = []; if (r.id === safest) r.tags.push('Lowest risk'); if (r.id === cheapest) r.tags.push('Lowest cost'); if (r.id === fastest) r.tags.push('Fastest'); });

  const warnings = [];
  if (inp.size === 'oog') warnings.push('Out-of-gauge cargo needs a specialist quote. Figures use indicative multipliers only.');
  if (haz) warnings.push('Hazardous cargo: carrier, port and road-transit acceptance must be confirmed route by route.');
  if (isLcl) warnings.push('LCL to inland destinations depends on consolidator availability; timings include consolidation and deconsolidation.');
  if (inp.temp === 'reefer') warnings.push('Reefer: confirm plug capacity at the port and reefer trucking availability.');
  warnings.push('Excludes import duties and taxes, demurrage and detention, and haulage to the origin port.');
  const liveRoutes = routes.filter(r => r.roadLive);
  const liveInfo = { legs: liveRoutes.length, total: routes.length, fetchedAt: liveRoutes.reduce((m, r) => (!m || new Date(r.roadFetched) > new Date(m) ? r.roadFetched : m), null) };
  return { routes, warnings, cheapest, fastest, safest, liveInfo };
}

module.exports = { validate, compute, SIZES };
