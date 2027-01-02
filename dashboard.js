// Signed-in home page (dashboard)
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const CSS = `
.dash{max-width:1120px;margin:26px auto 40px;padding:0 18px}
.dhero{border-radius:18px;padding:30px 34px;color:#fff;display:grid;grid-template-columns:1fr auto;gap:26px;align-items:center;background:linear-gradient(135deg,#0B2545 0%,#13406b 100%);box-shadow:0 8px 24px rgba(11,37,69,.18);position:relative;overflow:hidden}
.dhero:after{content:"";position:absolute;right:-60px;top:-60px;width:260px;height:260px;border-radius:50%;background:rgba(255,255,255,.05)}
.dhero.amber{background:linear-gradient(135deg,#6b4a12 0%,#a8741c 100%)}.dhero.red{background:linear-gradient(135deg,#5a1d12 0%,#9a3a22 100%)}
.dhero>*{position:relative;z-index:1}
.kick{color:#E8A33D;font-size:12px;font-weight:700;letter-spacing:2px;margin-bottom:8px}.dhero.amber .kick,.dhero.red .kick{color:#ffe2a8}
.dhero h1{font-family:Cambria,Georgia,serif;font-size:32px;line-height:1.15;margin:0 0 6px;color:#fff}
.dsub{color:#c9d8e6;font-size:15px;margin:0 0 16px}.dhero.amber .dsub,.dhero.red .dsub{color:#f6e6cc}
.spill{display:inline-flex;align-items:center;gap:8px;background:rgba(255,255,255,.12);border:1px solid rgba(255,255,255,.22);padding:6px 14px;border-radius:20px;font-size:14px;font-weight:600}
.spill i{width:9px;height:9px;border-radius:50%;background:#5fd1a3;display:inline-block}.spill.warn i{background:#E8A33D}.spill.bad i{background:#ff8a6b}
.until{color:#c9d8e6;font-size:14px;margin-left:12px}.dhero.amber .until,.dhero.red .until{color:#f6e6cc}
.bar{height:8px;border-radius:5px;background:rgba(255,255,255,.18);margin-top:18px;max-width:460px;overflow:hidden}.bar i{display:block;height:100%;background:#E8A33D;border-radius:5px}
.barnote{font-size:13px;color:#c9d8e6;margin-top:7px}
.dcta{display:flex;flex-direction:column;gap:10px;min-width:210px}
.dcta a{display:block;text-align:center;text-decoration:none;font-weight:700;padding:13px 22px;border-radius:10px;background:#E8A33D;color:#0B2545}
.dcta a.g{background:rgba(255,255,255,.1);color:#fff;border:1px solid rgba(255,255,255,.35);font-weight:600}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:16px;margin:20px 0}
.kpi{background:#fff;border-radius:14px;padding:18px 20px;border:1px solid #e3eaf0;box-shadow:0 1px 3px rgba(11,37,69,.06);display:flex;gap:14px;align-items:flex-start}
.ic{flex:none;width:42px;height:42px;border-radius:12px;background:#e6f1f7;color:#0B6E99;display:flex;align-items:center;justify-content:center}
.ic.a{background:#fdf1dc;color:#b87a12}.ic.g{background:#e3f4ee;color:#1f8a6e}.ic.p{background:#ebe8f8;color:#5a4bb0}
.kpi small{display:block;color:#6C7A89;font-size:12px;letter-spacing:.6px;text-transform:uppercase;font-weight:600}
.kpi b{display:block;font-size:22px;color:#0B2545;margin:3px 0 1px;line-height:1.2}.kpi span{color:#6C7A89;font-size:13px}
.dcols{display:grid;grid-template-columns:1.7fr 1fr;gap:18px;align-items:start}.dcols>div{min-width:0}.tw{overflow-x:auto}
.dcard{background:#fff;border-radius:14px;padding:22px 24px;border:1px solid #e3eaf0;box-shadow:0 1px 3px rgba(11,37,69,.06);margin-bottom:18px}
.dcard h2{font-size:17px;color:#0B2545;margin:0 0 4px}.dcard .hint{color:#6C7A89;font-size:13px;margin:0 0 14px}
.dt2{width:100%;border-collapse:collapse;font-size:14px}.dt2 th{text-align:left;color:#6C7A89;font-size:12px;letter-spacing:.5px;text-transform:uppercase;padding:8px 6px;border-bottom:2px solid #eef2f6;background:none}
.dt2 td{padding:12px 6px;border-bottom:1px solid #eef2f6;vertical-align:middle;color:#1B2A3A}.dt2 tr:last-child td{border-bottom:0}.dt2 td small{display:block;color:#6C7A89;margin-top:2px}
.dt2 a.open{display:inline-block;padding:6px 14px;border-radius:8px;background:#eaf3f8;color:#0B6E99;text-decoration:none;font-weight:600;font-size:13px}
.empty{text-align:center;padding:26px 10px;color:#6C7A89}.empty b{display:block;color:#0B2545;font-size:16px;margin-bottom:6px}
.empty a{display:inline-block;margin-top:12px;background:#0B6E99;color:#fff;text-decoration:none;padding:10px 20px;border-radius:8px;font-weight:600}
.qs{display:grid;gap:12px}.qs div{display:flex;gap:14px;align-items:flex-start}
.qs .qn{color:#fff;font-size:14px}.qn{flex:none;width:30px;height:30px;border-radius:50%;background:#0B6E99;color:#fff;font-weight:700;display:flex;align-items:center;justify-content:center;font-size:14px}
.qs b{display:block;color:#0B2545}.qs span{color:#6C7A89;font-size:14px}
.acct{display:flex;gap:14px;align-items:center;margin-bottom:14px}
.av{flex:none;width:52px;height:52px;border-radius:50%;background:linear-gradient(135deg,#0B6E99,#13406b);color:#fff;font-weight:700;font-size:19px;display:flex;align-items:center;justify-content:center}
.acct b{display:block;color:#0B2545;font-size:16px}.acct span{color:#6C7A89;font-size:13px;word-break:break-word}
.lnk{display:flex;justify-content:space-between;align-items:center;padding:11px 0;border-top:1px solid #eef2f6;color:#0B6E99;text-decoration:none;font-weight:600;font-size:14px}
.rows{display:grid;gap:10px;font-size:14px}.rows div{display:flex;gap:10px}.rows i{flex:none;width:8px;height:8px;border-radius:50%;background:#2A9D8F;margin-top:6px}.rows i.s{background:#E8A33D}
.rows span{color:#44566a}.rows b{color:#0B2545;display:block;font-size:13px}
.steps3{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-top:22px;max-width:620px}
.steps3 div{background:rgba(255,255,255,.1);border:1px solid rgba(255,255,255,.2);border-radius:12px;padding:12px 14px;font-size:14px}.steps3 div b{display:block;margin-bottom:2px}
.steps3 div.on{background:rgba(232,163,61,.22);border-color:#E8A33D}.steps3 small{color:#c9d8e6}
.agrid{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px}
.agrid a{display:block;background:#f4f8fb;border:1px solid #e3eaf0;border-radius:12px;padding:14px 16px;text-decoration:none;color:#0B2545;font-weight:600}.agrid a small{display:block;color:#6C7A89;font-weight:400;margin-top:3px}
.agrid a b{color:#C8553D}
@media(max-width:600px){.dt2 th:nth-child(4),.dt2 td:nth-child(4){display:none}.dt2 th,.dt2 td{padding:10px 4px}.dcard{padding:18px 16px}.dhero{padding:22px 18px}}
@media(max-width:900px){.dcols{grid-template-columns:1fr}.dhero{grid-template-columns:1fr;padding:24px 22px}.dhero h1{font-size:26px}.dcta{flex-direction:row;flex-wrap:wrap;min-width:0}.dcta a{flex:1 1 150px}.steps3{grid-template-columns:1fr}}
`;

const I = {
  clock: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  bars: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 20V11M12 20V4M19 20v-6"/></svg>',
  route: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="6" r="2.5"/><path d="M8.5 18H15a3 3 0 0 0 0-6H9a3 3 0 0 1 0-6h6.5"/></svg>',
  bolt: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M13 2 4 14h7l-1 8 9-12h-7z"/></svg>'
};
const cap = s => { s = String(s || '').trim(); return s ? s.charAt(0).toUpperCase() + s.slice(1) : s; };
const initials = n => (String(n || '?').trim().split(/\s+/).slice(0, 2).map(x => x.charAt(0).toUpperCase()).join('') || '?');

// d: user, st, daysLeft, period, count15, todayLeft, cap, recent, historyDays, notes, roadLive, adminCounts, h { fmt, fmtDay, usd }, contact, trialDays, SIZES, DATA
function render(d) {
  const { user: u, st, h } = d, first = cap(String(u.name || '').trim().split(/\s+/)[0]) || 'there', admin = u.role === 'admin';
  const mail = 'mailto:' + d.contact + '?subject=' + encodeURIComponent('GCC Route Compare access');
  let variant = '', kick = 'DASHBOARD', title = 'Welcome back, ' + esc(first), sub = esc([u.job_title, u.company].filter(Boolean).join('  |  ')), status = '', cta = '';

  if (st.ok && !admin) {
    const left = d.daysLeft, label = (u.access_type === 'trial' ? 'Trial' : 'Subscription') + ' active';
    status = `<div><span class="spill${left <= 1 ? ' warn' : ''}"><i></i>${label} &middot; ${left} ${left === 1 ? 'day' : 'days'} left</span><span class="until">Access until ${esc(h.fmt(u.access_end))}</span></div>`;
    if (d.period) status += `<div class="bar"><i style="width:${d.period.pct}%"></i></div><div class="barnote">${esc(d.period.note)}</div>`;
    cta = `<a href="/app/shipment">New comparison</a><a class="g" href="/app/queries">Past queries (${d.historyDays} days)</a>`;
  } else if (admin) {
    kick = 'ADMINISTRATOR';
    status = `<div><span class="spill"><i></i>Administrator</span><span class="until">Full access, no daily limit</span></div>`;
    cta = `<a href="/app/shipment">New comparison</a><a class="g" href="/admin">Open admin</a>`;
  } else if (st.key === 'pending') {
    kick = 'REQUEST RECEIVED'; title = 'Thank you, ' + esc(first);
    sub = 'Your request is being reviewed. You will get full access to GCC Route Compare for ' + d.trialDays + ' days as soon as it is approved.';
    status = `<div><span class="spill warn"><i></i>Awaiting approval</span></div>
<div class="steps3"><div><b>1. Request received</b><small>Done</small></div><div class="on"><b>2. Approval</b><small>In progress</small></div><div><b>3. ${d.trialDays}-day trial</b><small>Starts after approval</small></div></div>`;
    cta = `<a href="${mail}">Contact us</a>`;
  } else if (st.key === 'expired') {
    variant = ' amber'; kick = 'ACCESS ENDED'; title = 'Your access has ended';
    sub = 'Your access ended on ' + h.fmt(u.access_end) + '. To keep comparing routes, we can arrange a subscription for your team.';
    status = `<div><span class="spill bad"><i></i>Expired</span></div>`;
    cta = `<a href="${mail}">Request a subscription</a>`;
  } else {
    variant = ' red'; kick = 'ACCOUNT SUSPENDED'; title = 'Your account is suspended';
    sub = 'Please contact us to resolve this and restore access.';
    status = `<div><span class="spill bad"><i></i>Suspended</span></div>`;
    cta = `<a href="${mail}">Contact us</a>`;
  }

  const hero = `<section class="dhero${variant}"><div><div class="kick">${kick}</div><h1>${title}</h1><p class="dsub">${sub}</p>${status}</div><div class="dcta">${cta}</div></section>`;

  let kpis = '';
  if (st.ok) {
    const last = d.recent[0];
    const lane = last ? esc((d.DATA.destinations[last.params.dest] || { name: last.params.dest }).name) : 'None yet';
    kpis = `<div class="kpis">
<div class="kpi"><div class="ic">${I.clock}</div><div><small>Access</small><b>${admin ? 'Administrator' : esc(u.access_type === 'trial' ? 'Trial' : 'Subscription')}</b><span>${admin ? 'No expiry' : d.daysLeft + (d.daysLeft === 1 ? ' day' : ' days') + ' remaining'}</span></div></div>
<div class="kpi"><div class="ic g">${I.bars}</div><div><small>Comparisons, ${d.historyDays} days</small><b>${d.count15}</b><span>${d.count15 ? 'Saved in your history' : 'Run your first one below'}</span></div></div>
<div class="kpi"><div class="ic a">${I.bolt}</div><div><small>Left today</small><b>${admin ? 'Unlimited' : d.todayLeft + ' of ' + d.cap}</b><span>Daily allowance, rolling 24 hours</span></div></div>
<div class="kpi"><div class="ic p">${I.route}</div><div><small>Latest lane</small><b style="font-size:18px">${lane}</b><span>${last ? 'Run on ' + esc(h.fmtDay(last.created_at)) : 'No comparisons yet'}</span></div></div></div>`;
  }

  let main = '';
  if (st.ok) {
    const rows = d.recent.map(r => { const p = r.params; return `<tr><td>${esc(h.fmtDay(r.created_at))}</td>
<td><b>${esc((d.DATA.destinations[p.dest] || { name: p.dest }).name)}</b><small>from ${esc((d.DATA.origins[p.origin] || { name: p.origin }).name)}</small></td>
<td>${esc(d.SIZES[p.size] || p.size)}${p.size === 'lcl' ? ' (' + esc(p.cbm) + ' CBM)' : p.qty > 1 ? ' x ' + esc(p.qty) : ''}<small>${p.cargo === 'hazardous' ? 'Hazardous' : 'General'}, ${p.temp === 'reefer' ? 'reefer' : 'dry'}</small></td>
<td>${esc(h.usd(p.value))}</td><td><a class="open" href="/app/queries/${r.id}">Open</a></td></tr>`; }).join('');
    main += `<div class="dcard"><h2>Recent comparisons</h2><p class="hint">Reopening a comparison shows the latest data, at no extra cost. Kept for ${d.historyDays} days.</p>` +
      (rows ? `<div class="tw"><table class="dt2"><tr><th>Date</th><th>Destination</th><th>Shipment</th><th>Cargo value</th><th></th></tr>${rows}</table></div>`
        : `<div class="empty"><b>No comparisons yet</b>Describe a shipment and see every route ranked by risk, cost and time.<br><a href="/app/shipment">Start your first comparison</a></div>`) + `</div>`;
  }
  main += `<div class="dcard"><h2>How it works</h2><p class="hint">Three steps from shipment details to a decision.</p><div class="qs">
<div><span class="qn">1</span><p style="margin:0"><b>Describe the shipment</b><span>Destination, size, cargo type, value, dry or reefer.</span></p></div>
<div><span class="qn">2</span><p style="margin:0"><b>Compare the routes</b><span>See cost, lead time and security risk for each option, then expand any route for the full breakdown.</span></p></div>
<div><span class="qn">3</span><p style="margin:0"><b>Download the PDF</b><span>Share a report with your team, and reopen it later for refreshed data.</span></p></div></div></div>`;
  if (admin && d.adminCounts) {
    const a = d.adminCounts;
    main = `<div class="dcard"><h2>Admin shortcuts</h2><p class="hint">Manage users, content and data.</p><div class="agrid">
<a href="/admin?f=pending">Users<small>${a.pending ? '<b>' + a.pending + ' awaiting approval</b>' : 'No pending requests'}</small></a>
<a href="/admin/rates">Rates &amp; risk<small>Edit rate card and JMIC levels</small></a>
<a href="/admin/feeds">Data feeds<small>Road data and connections</small></a>
<a href="/admin/emails">Emails<small>Alerts and delivery log</small></a>
<a href="/admin/site">Site content<small>Credentials and testimonials</small></a></div>
<p class="hint" style="margin-top:14px">${a.trial} in trial &middot; ${a.subs} subscribed</p></div>` + main;
  }

  const side = `<div class="dcard"><h2>Your account</h2><div class="acct" style="margin-top:12px"><div class="av">${esc(initials(u.name))}</div><div><b>${esc(u.name)}</b><span>${esc(u.job_title)}<br>${esc(u.company)}<br>${esc(u.email)}</span></div></div>
<a class="lnk" href="/app/password">Change password <span>&rsaquo;</span></a><a class="lnk" href="${mail}">Contact VnS Solutions <span>&rsaquo;</span></a></div>` +
    (st.ok ? `<div class="dcard"><h2>Data behind your results</h2><p class="hint">What your comparisons are based on.</p><div class="rows">
<div><i${d.notes.ratesEdited ? '' : ' class="s"'}></i><p style="margin:0"><b>Rates</b><span>${esc(d.notes.rates)}</span></p></div>
<div><i${d.notes.riskEdited ? '' : ' class="s"'}></i><p style="margin:0"><b>Security risk</b><span>${esc(d.notes.risk)}</span></p></div>
<div><i${d.roadLive ? '' : ' class="s"'}></i><p style="margin:0"><b>Road distance and time</b><span>${d.roadLive ? 'Live from Google Routes (' + d.roadLive + ' road legs)' : 'Sample values'}</span></p></div></div>
<p class="hint" style="margin:12px 0 0">Results are indicative estimates, not quotes.</p></div>` : '');

  return `<div class="dash">${hero}${kpis}<div class="dcols"><div>${main}</div><div>${side}</div></div></div>`;
}

module.exports = { render, CSS };
