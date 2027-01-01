// SAMPLE DATA - illustrative only. Replace with live feeds and your own rate cards later.
// All money is in USD. Risk levels follow the JMIC-style scale: 1 Low, 2 Moderate, 3 Substantial, 4 Severe, 5 Critical.
module.exports = {
  asOf: 'December 2026',
  label: 'Sample data - illustrative, not a quote',
  levels: { 1: 'Low', 2: 'Moderate', 3: 'Substantial', 4: 'Severe', 5: 'Critical' },

  origins: { jnpt: { name: 'Nhava Sheva (JNPT), India' } },
  destinations: {
    riyadh: { name: 'Riyadh, Saudi Arabia' },
    kuwait: { name: 'Kuwait City, Kuwait' },
    doha: { name: 'Doha, Qatar' }
  },

  // Sea corridors and their (sample) security level
  corridors: {
    hormuz: { name: 'Strait of Hormuz', level: 4 },
    gulf: { name: 'Arabian Gulf', level: 3 },
    gulfOman: { name: 'Gulf of Oman', level: 3 },
    omanCoast: { name: 'Oman coast (Sohar)', level: 2 },
    arabianSea: { name: 'Arabian Sea (Salalah)', level: 2 },
    redSea: { name: 'Red Sea and Bab el-Mandeb', level: 3 },
    gulfAqaba: { name: 'Gulf of Aqaba', level: 2 }
  },

  // Discharge ports. ocean = base freight per container from JNPT; port = destination port charges per container
  ports: {
    dammam:     { name: 'Dammam, Saudi Arabia', baseline: true, seaDays: 8, portDays: 4, ocean: { c20: 900, c40: 1500 }, port: { c20: 350, c40: 520 }, exposure: [{ c: 'hormuz', days: 2 }, { c: 'gulf', days: 3 }] },
    shuwaikh:   { name: 'Shuwaikh, Kuwait', baseline: true, seaDays: 10, portDays: 5, ocean: { c20: 1000, c40: 1700 }, port: { c20: 360, c40: 540 }, exposure: [{ c: 'hormuz', days: 2 }, { c: 'gulf', days: 4 }] },
    hamad:      { name: 'Hamad Port, Qatar', baseline: true, seaDays: 8, portDays: 4, ocean: { c20: 950, c40: 1600 }, port: { c20: 340, c40: 510 }, exposure: [{ c: 'hormuz', days: 2 }, { c: 'gulf', days: 3 }] },
    khorfakkan: { name: 'Khor Fakkan, UAE (east coast)', seaDays: 5, portDays: 3, ocean: { c20: 650, c40: 1050 }, port: { c20: 320, c40: 480 }, exposure: [{ c: 'gulfOman', days: 2 }] },
    sohar:      { name: 'Sohar, Oman', seaDays: 5, portDays: 4, ocean: { c20: 700, c40: 1150 }, port: { c20: 280, c40: 420 }, exposure: [{ c: 'omanCoast', days: 2 }] },
    salalah:    { name: 'Salalah, Oman', seaDays: 5, portDays: 4, ocean: { c20: 750, c40: 1200 }, port: { c20: 300, c40: 450 }, exposure: [{ c: 'arabianSea', days: 2 }] },
    jeddah:     { name: 'Jeddah, Saudi Arabia (Red Sea)', seaDays: 10, portDays: 4, ocean: { c20: 1100, c40: 1800 }, port: { c20: 380, c40: 560 }, exposure: [{ c: 'redSea', days: 4 }] },
    aqaba:      { name: 'Aqaba, Jordan (Red Sea)', seaDays: 15, portDays: 5, ocean: { c20: 1500, c40: 2500 }, port: { c20: 330, c40: 500 }, exposure: [{ c: 'redSea', days: 4 }, { c: 'gulfAqaba', days: 1 }] }
  },
  // Baseline ports use the Hormuz / Gulf corridors; sea risk is the highest level among a port's corridors.

  // Road legs from each discharge port to the final destination (km, border crossings, days, countries crossed)
  inland: {
    riyadh: {
      dammam:     { km: 400,  crossings: 0, days: 2,   via: 'Saudi Arabia' },
      khorfakkan: { km: 1350, crossings: 1, days: 3,   via: 'UAE, Saudi Arabia' },
      sohar:      { km: 1500, crossings: 2, days: 4,   via: 'Oman, UAE, Saudi Arabia' },
      salalah:    { km: 1750, crossings: 1, days: 4,   via: 'Oman, Saudi Arabia' },
      jeddah:     { km: 950,  crossings: 0, days: 2,   via: 'Saudi Arabia' },
      aqaba:      { km: 1600, crossings: 1, days: 3.5, via: 'Jordan, Saudi Arabia' }
    },
    kuwait: {
      shuwaikh:   { km: 30,   crossings: 0, days: 1,   via: 'Kuwait' },
      khorfakkan: { km: 1650, crossings: 2, days: 4,   via: 'UAE, Saudi Arabia, Kuwait' },
      sohar:      { km: 1950, crossings: 3, days: 5,   via: 'Oman, UAE, Saudi Arabia, Kuwait' },
      salalah:    { km: 2050, crossings: 2, days: 5,   via: 'Oman, Saudi Arabia, Kuwait' },
      jeddah:     { km: 1950, crossings: 1, days: 4,   via: 'Saudi Arabia, Kuwait' },
      aqaba:      { km: 1900, crossings: 2, days: 4.5, via: 'Jordan, Saudi Arabia, Kuwait' }
    },
    doha: {
      hamad:      { km: 30,   crossings: 0, days: 1,   via: 'Qatar' },
      khorfakkan: { km: 950,  crossings: 2, days: 3,   via: 'UAE, Saudi Arabia, Qatar' },
      sohar:      { km: 1100, crossings: 3, days: 4,   via: 'Oman, UAE, Saudi Arabia, Qatar' },
      salalah:    { km: 1900, crossings: 2, days: 5,   via: 'Oman, Saudi Arabia, Qatar' },
      jeddah:     { km: 1650, crossings: 1, days: 3.5, via: 'Saudi Arabia, Qatar' }
    }
  },

  rates: {
    origin: { c20: 180, c40: 280, days: 3 },       // JNPT handling, export clearance, documents
    clearance: 120,                                 // destination customs clearance per consignment
    roadPerKm: { c20: 1.6, c40: 2.0 },              // trucking, USD per km per truck
    minInland: 150,
    borderPerCrossing: 250,                         // border handling, transit documents, permits per truck
    surchargePct: { 1: 0.05, 2: 0.10, 3: 0.20, 4: 0.35, 5: 0.50 },   // risk / congestion surcharges on ocean base
    insuranceBase: 0.0020,                          // 0.20% of cargo value
    warRiskPct: { 1: 0, 2: 0.0003, 3: 0.0010, 4: 0.0040, 5: 0.0080 },
    contingencyBase: 0.03, contingencyPerLevel: 0.015
  }
};

// Approximate coordinates, used to ask Google Routes for road distance and driving time. Please verify.
const PORT_LL = { dammam: [26.4993, 50.2021], shuwaikh: [29.3550, 47.9400], hamad: [25.0000, 51.6000], khorfakkan: [25.3586, 56.3637], sohar: [24.4700, 56.6300], salalah: [16.9400, 54.0000], jeddah: [21.4800, 39.1600], aqaba: [29.5200, 35.0000] };
const DEST_LL = { riyadh: [24.7136, 46.6753], kuwait: [29.3759, 47.9774], doha: [25.2854, 51.5310] };
Object.keys(PORT_LL).forEach(k => { module.exports.ports[k].latlng = PORT_LL[k]; });
Object.keys(DEST_LL).forEach(k => { module.exports.destinations[k].latlng = DEST_LL[k]; });
// How road time is worked out when live driving time is available
module.exports.rates.inlandTime = { truckFactor: 1.2, hoursPerDay: 11, borderWaitDays: 0.75, bufferDays: 0.5, minDays: 1 };

// Further settings that used to be fixed inside the calculation
Object.assign(module.exports.rates, {
  hcFactor: 1.05,                                   // 40 ft high cube price factor
  clearanceExtraPerContainer: 40,
  lcl: { premium: 1.35, basisCbm: 28 },             // LCL price premium; CBM treated as one 20 ft container
  insuranceAddOn: { hazardous: 0.0005, reefer: 0.0005 },
  multipliers: {
    reefer: { ocean: 1.6, port: 1.3, inland: 1.5 },
    hazardous: { ocean: 1.3, port: 1.25, inland: 1.35, border: 1.5 },
    oog: { ocean: 1.8, port: 1.8, inland: 2.2, border: 2 }
  }
});
module.exports.meta = { rates: { updatedAt: null, source: '' }, risk: { updatedAt: null, source: '' } };
