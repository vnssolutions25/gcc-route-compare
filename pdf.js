// PDF report builder (server side)
const PDFDocument = require('pdfkit');

const NAVY = '#0B2545', BLUE = '#0B6E99', AMBER = '#E8A33D', INK = '#1B2A3A', GREY = '#6C7A89', TINT = '#EEF3F8', LINE = '#D5DEE6';
const RISK = { 1: ['#2A9D8F', '#FFFFFF'], 2: ['#8AB17D', '#1B2A3A'], 3: ['#E8A33D', '#1B2A3A'], 4: ['#D9622B', '#FFFFFF'], 5: ['#8B1E1E', '#FFFFFF'] };
const L = 36, W = 770; // left margin, usable width (A4 landscape)

function build(res, ctx) {
  const { row, user, out, DATA, SIZES, filename } = ctx;
  const NT = ctx.notes || { rates: DATA.label, risk: 'Risk levels: sample values', ratesEdited: false, riskEdited: false };
  const p = row.params;
  const usd = n => 'USD ' + Math.round(n).toLocaleString('en-US');
  const num = n => Math.round(n).toLocaleString('en-US');
  const days = n => (Math.round(n * 2) / 2) + (n === 1 ? ' day' : ' days');
  const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margins: { top: 54, bottom: 50, left: L, right: L }, bufferPages: true,
    info: { Title: 'Route comparison report', Author: 'VnS Solutions', Subject: 'GCC alternative import routes' } });
  res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': 'attachment; filename="' + filename + '"' });
  doc.pipe(res);
  const TOP = 54, BOTTOM = doc.page.height - 50;

  const text = (t, x, y, o) => doc.text(String(t), x, y, o);
  function chip(label, x, y, w, level) {
    const c = RISK[level] || RISK[3];
    doc.roundedRect(x, y, w, 13, 6).fill(c[0]);
    doc.fillColor(c[1]).font('Helvetica-Bold').fontSize(8).text(label, x, y + 3, { width: w, align: 'center', lineBreak: false });
  }
  // generic table: cols [{w, align}], rows of cells (string or {t, bold, fill, color, indent, chip})
  function table(x, y, cols, header, rows, o) {
    o = Object.assign({ rh: 15, fs: 8.5, hfs: 8.5 }, o || {});
    const drawHead = yy => {
      let cx = x; doc.rect(x, yy, cols.reduce((a, c) => a + c.w, 0), o.rh).fill(NAVY);
      header.forEach((h, i) => { doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(o.hfs).text(h, cx + 4, yy + (o.rh - o.hfs) / 2 - 0.5, { width: cols[i].w - 8, align: cols[i].align || 'left', lineBreak: false, ellipsis: true }); cx += cols[i].w; });
      return yy + o.rh;
    };
    y = drawHead(y);
    rows.forEach((r, ri) => {
      if (o.paginate && y + o.rh > BOTTOM) { doc.addPage(); y = drawHead(TOP); }
      let cx = x; const total = cols.reduce((a, c) => a + c.w, 0);
      const base = r.fill || (ri % 2 ? '#FFFFFF' : TINT);
      doc.rect(x, y, total, o.rh).fill(base);
      r.cells.forEach((c, i) => {
        const cell = typeof c === 'object' ? c : { t: c };
        if (cell.chip) { chip(cell.t, cx + 4, y + (o.rh - 13) / 2, cols[i].w - 8, cell.chip); }
        else {
          doc.fillColor(cell.color || INK).font(cell.bold || r.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(o.fs)
            .text(cell.t, cx + 4 + (cell.indent || 0), y + (o.rh - o.fs) / 2 - 0.5, { width: cols[i].w - 8 - (cell.indent || 0), align: cols[i].align || 'left', lineBreak: false, ellipsis: true });
        }
        cx += cols[i].w;
      });
      doc.moveTo(x, y + o.rh).lineTo(x + total, y + o.rh).lineWidth(0.4).strokeColor(LINE).stroke();
      y += o.rh;
    });
    return y;
  }

  // ---------- page 1: summary ----------
  let y = TOP;
  doc.fillColor(NAVY).font('Helvetica-Bold').fontSize(22).text('Route comparison report', L, y, { width: W }); y = doc.y + 4;
  const profile = DATA.origins[p.origin].name + ' to ' + DATA.destinations[p.dest].name + '  |  ' + SIZES[p.size] +
    (p.size === 'lcl' ? ' (' + p.cbm + ' CBM)' : p.qty > 1 ? ' x ' + p.qty : '') + '  |  ' + (p.cargo === 'hazardous' ? 'Hazardous' : 'General') + ', ' + (p.temp === 'reefer' ? 'reefer' : 'dry') +
    '  |  Cargo value ' + usd(p.value) + (p.description ? '  |  ' + p.description : '');
  doc.fillColor(INK).font('Helvetica').fontSize(10).text(profile, L, y, { width: W }); y = doc.y + 3;
  doc.fillColor(GREY).fontSize(8.5).text('Calculated ' + new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC.  ' + NT.rates + '. ' + NT.risk + '. Costs and lead times are indicative.', L, y, { width: W }); y = doc.y + 12;

  // highlight boxes
  const find = id => out.routes.find(r => r.id === id);
  const hl = [['LOWEST RISK', find(out.safest), r => usd(r.total) + '  |  ' + days(r.totalDays)], ['LOWEST COST', find(out.cheapest), r => usd(r.total) + '  |  risk ' + r.levelName], ['FASTEST', find(out.fastest), r => days(r.totalDays) + '  |  ' + usd(r.total)]];
  const bw = (W - 24) / 3;
  hl.forEach((h, i) => {
    const bx = L + i * (bw + 12);
    doc.roundedRect(bx, y, bw, 52, 6).fill(TINT); doc.rect(bx, y, 4, 52).fill(BLUE);
    doc.fillColor(GREY).font('Helvetica-Bold').fontSize(7.5).text(h[0], bx + 12, y + 7, { width: bw - 20 });
    doc.fillColor(NAVY).font('Helvetica-Bold').fontSize(9.5).text(h[1].name, bx + 12, y + 19, { width: bw - 20, height: 12, ellipsis: true, lineBreak: false });
    doc.fillColor(INK).font('Helvetica').fontSize(9).text(h[2](h[1]), bx + 12, y + 35, { width: bw - 20, lineBreak: false });
  });
  y += 66;
  doc.fillColor(NAVY).font('Helvetica-Bold').fontSize(12).text('Summary: routes from most to least risk-intense', L, y); y += 20;
  const scols = [{ w: 285 }, { w: 90 }, { w: 105, align: 'right' }, { w: 95, align: 'right' }, { w: 195 }];
  const srows = out.routes.map(r => ({ cells: [{ t: r.name, bold: true }, { t: r.levelName, chip: r.level }, { t: num(r.total), align: 'right' }, days(r.totalDays), { t: r.baseline ? 'Reference route via Hormuz' : r.tags.join(', '), indent: 12 }] }));
  y = table(L, y, scols, ['Route', 'Risk', 'Total cost (USD)', 'Lead time', 'Notes'], srows, { rh: 19, fs: 9, hfs: 8.5 });
  y += 14;
  doc.fillColor(GREY).font('Helvetica').fontSize(8.5).text('Risk levels follow the JMIC scale (Low, Moderate, Substantial, Severe, Critical). ' + (NT.riskEdited ? 'Levels were set by VnS Solutions.' : 'In this pilot they are sample values.') + ' Detailed breakdowns follow on the next pages.', L, y, { width: W });

  // ---------- detailed pages ----------
  doc.addPage(); y = TOP;
  doc.fillColor(NAVY).font('Helvetica-Bold').fontSize(16).text('Detailed view by route', L, y); y += 26;
  const BLOCK = 222;
  out.routes.forEach(r => {
    if (y + BLOCK > BOTTOM) { doc.addPage(); y = TOP; }
    doc.rect(L, y, W, 22).fill(NAVY);
    doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(10.5).text(r.name, L + 8, y + 6, { width: 560, lineBreak: false, ellipsis: true });
    chip(r.levelName, L + W - 98, y + 4.5, 90, r.level);
    y += 26;
    doc.fillColor(GREY).font('Helvetica').fontSize(8.5).text('Road via ' + r.via + (r.km > 100 ? ', about ' + num(r.km) + ' km' : '') + (r.roadLive ? ' (live Google Routes data)' : ' (sample distance)') + ', ' + r.crossings + ' border crossing' + (r.crossings === 1 ? '' : 's') + '.   Highest risk exposure: ' + r.topCorridor + ' (about ' + r.exposureAtTop + ' days).', L, y, { width: W, lineBreak: false, ellipsis: true });
    y += 15;
    const c = r.cost, g = (t, v) => ({ bold: true, fill: '#DCE8F1', cells: [{ t }, { t: num(v), align: 'right' }, ''] });
    const s = (t, v, n) => ({ cells: [{ t, indent: 10 }, { t: num(v), align: 'right' }, { t: n || '', color: GREY }] });
    const crows = [
      g('Ocean freight and surcharges', c.ocean), s('Base ocean freight', c.oceanBase), s('Risk and congestion surcharges', c.surcharge, Math.round(c.surcharge / Math.max(1, c.oceanBase) * 100) + '% of base'),
      g('Port and clearance fees', c.port), s('Origin handling and export clearance', c.portOrigin), s('Destination port charges', c.portDest), s('Customs clearance', c.clearance),
      g('Inland haul', c.inland), g('Border and permits', c.border),
      g('Insurance and contingency', c.insurance), s('Cargo and war-risk insurance', c.insuranceOnly), s('Contingency allowance', c.contingency),
      { bold: true, fill: '#C9DDEC', cells: [{ t: 'Total' }, { t: num(r.total), align: 'right' }, ''] }
    ];
    const yEnd = table(L, y, [{ w: 220 }, { w: 80, align: 'right' }, { w: 120 }], ['Cost breakdown', 'USD', 'Note'], crows, { rh: 12.5, fs: 8, hfs: 8 });
    const tx = L + 450, d = r.days;
    const trows = [
      { cells: ['Origin handling and export clearance', { t: days(d.origin), align: 'right' }] }, { cells: ['Sea transit', { t: days(d.sea), align: 'right' }] },
      { cells: ['Destination port and clearance', { t: days(d.port), align: 'right' }] }, { cells: ['Inland road transit', { t: days(d.inland), align: 'right' }] },
      { bold: true, fill: '#C9DDEC', cells: ['Total lead time', { t: days(r.totalDays), align: 'right' }] }
    ];
    let ty = table(tx, y, [{ w: 240 }, { w: 80, align: 'right' }], ['Lead time by stage', 'Time'], trows, { rh: 14, fs: 8.5, hfs: 8 });
    ty += 10;
    const rrows = r.corridors.map(k => ({ cells: [k.name, { t: DATA.levels[k.level], chip: k.level }, { t: k.days + ' d', align: 'right' }] }));
    table(tx, ty, [{ w: 170 }, { w: 80 }, { w: 70, align: 'right' }], ['Sea corridor', 'Risk', 'Days'], rrows, { rh: 16, fs: 8.5, hfs: 8 });
    y = Math.max(yEnd, ty) + 14;
    y = Math.max(y, yEnd + 12);
  });

  // ---------- sources page ----------
  doc.addPage(); y = TOP;
  doc.fillColor(NAVY).font('Helvetica-Bold').fontSize(16).text('Data sources and assumptions', L, y); y += 26;
  const src = [
    ['Ocean freight and surcharges', NT.ratesEdited ? NT.rates : 'Pilot rate card (sample, illustrative)', 'Live freight rate feeds planned; surcharges scale with the sea risk level'],
    ['Sea transit time', NT.ratesEdited ? 'VnS Solutions rate card (typical transit times)' : 'Pilot schedule data (sample)', 'Live sailing schedule feeds planned'],
    ['Port and clearance fees', NT.ratesEdited ? 'VnS Solutions rate card' : 'Pilot rate card (sample)', 'Origin handling, destination port charges and customs clearance'],
    out.liveInfo && out.liveInfo.legs > 0
      ? ['Inland distance and driving time', 'Google Routes API (live), updated ' + String(out.liveInfo.fetchedAt).slice(0, 10) + ' for ' + out.liveInfo.legs + ' of ' + out.liveInfo.total + ' routes', 'Truck time = driving time x 1.2, 11 driving hours a day, plus border waits (sample assumptions)']
      : ['Inland distance and driving time', 'Distance x per-km rate (sample); border waits assumed', 'Live road routing feed planned'],
    ['Inland haul cost', 'Distance x per-km trucking rate (sample rate card)', 'Per-km rates are pilot assumptions, not live quotes'],
    ['Border and permits', 'Per-crossing allowance (sample)', 'Varies by cargo type; hazardous and out-of-gauge loads attract higher fees'],
    ['Insurance and contingency', 'Percentage of cargo value and of freight (sample)', 'War-risk premium and contingency rise with the route risk level'],
    ['Security risk level', NT.riskEdited ? NT.risk : 'Sample levels on the JMIC scale', 'Levels follow the JMIC scale; automatic scoring from advisories is planned']
  ];
  y = table(L, y, [{ w: 190 }, { w: 270 }, { w: 310 }], ['Element', 'Source in this pilot', 'Notes'], src.map(s => ({ cells: s })), { rh: 20, fs: 8.5, hfs: 8.5 });
  y += 8;
  doc.fillColor(GREY).font('Helvetica').fontSize(8.5).text('As live data feeds are connected, each feed will be listed here with its own extract and time stamp.', L, y, { width: W }); y = doc.y + 16;
  doc.fillColor(NAVY).font('Helvetica-Bold').fontSize(11).text('Notes for this shipment', L, y); y = doc.y + 6;
  out.warnings.forEach(w => { doc.fillColor(INK).font('Helvetica').fontSize(9).text('- ' + w, L + 6, y, { width: W - 12 }); y = doc.y + 4; });
  y += 10;
  doc.fillColor(GREY).fontSize(8).text('Disclaimer: this report provides indicative estimates for planning only. It is not a freight quote, insurance quote or security advice. Confirm all rates, routes and conditions with your forwarder, insurer and security advisers before booking. Report licensed to the named recipient; redistribution is not permitted.', L, y, { width: W });

  // ---------- header, footer, watermark on every page ----------
  const range = doc.bufferedPageRange();
  const prepared = 'Prepared for ' + user.name + ', ' + user.job_title + ', ' + user.company + ' (' + user.email + ')';
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    const pg = doc.page, ob = pg.margins.bottom, ot = pg.margins.top; pg.margins.bottom = 0; pg.margins.top = 0;
    doc.save(); doc.opacity(0.055).fillColor(NAVY).font('Helvetica-Bold').fontSize(46);
    doc.rotate(-28, { origin: [pg.width / 2, pg.height / 2] });
    doc.text('VnS Solutions  |  ' + user.company, 0, pg.height / 2 - 20, { width: pg.width, align: 'center', lineBreak: false });
    doc.restore();
    doc.rect(0, 0, pg.width, 32).fill(NAVY);
    doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(10).text('VnS Solutions', L, 11, { lineBreak: false });
    doc.fillColor(AMBER).text('  |  GCC Route Compare', L + 72, 11, { lineBreak: false });
    doc.fillColor('#C9D8E6').font('Helvetica').fontSize(8.5).text('Route comparison report', pg.width - L - 200, 12, { width: 200, align: 'right', lineBreak: false });
    doc.fillColor(GREY).font('Helvetica').fontSize(7.5).text(prepared, L, pg.height - 30, { width: 640, lineBreak: false, ellipsis: true });
    doc.text('Page ' + (i - range.start + 1) + ' of ' + range.count, pg.width - L - 100, pg.height - 30, { width: 100, align: 'right', lineBreak: false });
    doc.text('Indicative estimate, not a quote. Confidential to the named recipient.', L, pg.height - 20, { width: 640, lineBreak: false });
    pg.margins.bottom = ob; pg.margins.top = ot;
  }
  doc.end();
}

module.exports = { build };
