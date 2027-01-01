// Public landing page content (HTML only, no scripts)
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const CSS = `
.lp section{padding:56px 24px}.lp .in{max-width:1100px;margin:0 auto}
.lp h2{font-size:28px;margin:0 0 8px;color:#0B2545}.lp .lead{color:#44566a;font-size:17px;max-width:720px;margin:0 0 28px}
.hero{background:linear-gradient(135deg,#0B2545 0%,#13406b 100%);color:#fff}
.hero .in{display:grid;grid-template-columns:1.05fr 1fr;gap:36px;align-items:center}
.hero h1{font-size:38px;line-height:1.15;margin:0 0 16px;font-family:Cambria,Georgia,serif}
.hero p{font-size:18px;color:#c9d8e6;margin:0 0 24px}
.hero .kick{color:#E8A33D;letter-spacing:2px;font-size:13px;font-weight:700;margin-bottom:12px}
.cta{display:inline-block;background:#E8A33D;color:#0B2545;font-weight:700;padding:13px 24px;border-radius:8px;text-decoration:none;margin:0 10px 10px 0}
.cta.ghost{background:transparent;color:#fff;border:2px solid #9DB4C0}
.hero small{color:#9DB4C0;display:block;margin-top:6px}
.lp .alt .cta.ghost{color:#0B2545;border-color:#0B2545}.fb{background:#0B6E99;color:#fff;padding:4px 11px;border-radius:6px;font-size:13px;white-space:nowrap}
.diagram{background:rgba(255,255,255,.06);border-radius:14px;padding:10px}
.lp .alt{background:#fff}.lp .tint{background:#EEF3F8}
.cards3{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:18px}
.lpcard{background:#fff;border-radius:12px;padding:22px;box-shadow:0 1px 4px rgba(11,37,69,.10)}
.lp .tint .lpcard{box-shadow:0 1px 4px rgba(11,37,69,.12)}
.lpcard h3{margin:10px 0 6px;font-size:18px;color:#0B2545}.lpcard p{margin:0;color:#44566a;line-height:1.5}
.num{width:38px;height:38px;border-radius:50%;background:#0B6E99;color:#fff;font-weight:700;display:flex;align-items:center;justify-content:center}
.steps{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:18px}
.step{border-top:4px solid #0B6E99;background:#fff;border-radius:8px;padding:18px;box-shadow:0 1px 4px rgba(11,37,69,.10)}
.step b{display:block;margin:6px 0;color:#0B2545}.step span{color:#44566a;font-size:15px}
.mini{width:100%;border-collapse:collapse;font-size:14px;background:#fff;border-radius:8px;overflow:hidden}
.mini th{background:#0B2545;color:#fff;padding:9px;text-align:left}.mini td{padding:9px;border-bottom:1px solid #e3eaf0}
.chips{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 18px}.chips span{background:#e3eef5;color:#0B2545;border-radius:14px;padding:5px 12px;font-size:14px}
.counters{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:16px;margin-bottom:26px}
.counter{background:#0B2545;color:#fff;border-radius:12px;padding:20px;text-align:center}.counter b{display:block;font-size:34px;color:#E8A33D}
.cred{display:grid;grid-template-columns:repeat(auto-fit,minmax(250px,1fr));gap:14px;margin-bottom:26px}
.cred div{background:#fff;border-left:4px solid #E8A33D;border-radius:8px;padding:14px 16px;box-shadow:0 1px 4px rgba(11,37,69,.10);color:#1B2A3A}
.quotes{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:16px}
.quote{background:#fff;border-radius:12px;padding:20px;box-shadow:0 1px 4px rgba(11,37,69,.10)}
.quote p{margin:0 0 12px;font-style:italic;color:#1B2A3A;line-height:1.5}.quote small{color:#6C7A89}
.final{background:#0B2545;color:#fff;text-align:center}.final h2{color:#fff}.final p{color:#c9d8e6}
.foot{background:#071a33;color:#9DB4C0;padding:22px 24px;font-size:13px}.foot .in{max-width:1100px;margin:0 auto}
@media(max-width:820px){.hero .in{grid-template-columns:1fr}.hero h1{font-size:30px}}
`;

const nodeColor = { 1: '#2A9D8F', 2: '#8AB17D', 3: '#E8A33D', 4: '#D9622B', 5: '#8B1E1E' };
function diagram(pr) {
  pr = pr || {};
  const ports = [['Khor Fakkan', pr.khorfakkan || 3], ['Sohar', pr.sohar || 2], ['Salalah', pr.salalah || 2], ['Jeddah', pr.jeddah || 3], ['Aqaba', pr.aqaba || 3]];
  let s = `<svg viewBox="0 0 600 380" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Diagram: sea routes from Nhava Sheva to alternative ports, then road to Riyadh, Kuwait and Doha, avoiding the Strait of Hormuz">
<rect x="14" y="170" width="120" height="50" rx="10" fill="#0B6E99"/><text x="74" y="192" text-anchor="middle" fill="#fff" font-size="14" font-weight="700" font-family="Segoe UI,Calibri,Arial">Nhava Sheva</text><text x="74" y="209" text-anchor="middle" fill="#cfe6f2" font-size="12" font-family="Segoe UI,Calibri,Arial">India</text>
<rect x="446" y="60" width="140" height="280" rx="14" fill="#EEF3F8"/><text x="516" y="92" text-anchor="middle" fill="#0B2545" font-size="14" font-weight="700" font-family="Segoe UI,Calibri,Arial">GCC destinations</text>
<text x="516" y="170" text-anchor="middle" fill="#0B2545" font-size="15" font-family="Segoe UI,Calibri,Arial">Riyadh</text><text x="516" y="200" text-anchor="middle" fill="#0B2545" font-size="15" font-family="Segoe UI,Calibri,Arial">Kuwait City</text><text x="516" y="230" text-anchor="middle" fill="#0B2545" font-size="15" font-family="Segoe UI,Calibri,Arial">Doha</text>
<path d="M134 185 C190 90, 200 40, 250 34" fill="none" stroke="#D9622B" stroke-width="3" stroke-dasharray="7 6"/>
<path d="M350 34 C400 34, 420 60, 446 78" fill="none" stroke="#D9622B" stroke-width="3" stroke-dasharray="7 6"/>
<rect x="250" y="14" width="100" height="40" rx="8" fill="#fde8e4" stroke="#D9622B" stroke-width="2"/><text x="300" y="31" text-anchor="middle" fill="#8a2a18" font-size="13" font-weight="700" font-family="Segoe UI,Calibri,Arial">Strait of Hormuz</text><text x="300" y="46" text-anchor="middle" fill="#8a2a18" font-size="11" font-family="Segoe UI,Calibri,Arial">disrupted</text>
<circle cx="402" cy="50" r="11" fill="#fff" stroke="#D9622B" stroke-width="2"/><line x1="397" y1="45" x2="407" y2="55" stroke="#D9622B" stroke-width="2.5"/><line x1="407" y1="45" x2="397" y2="55" stroke="#D9622B" stroke-width="2.5"/>`;
  ports.forEach((p, i) => {
    const y = 96 + i * 54;
    s += `<path d="M134 195 C190 195, 190 ${y + 18}, 250 ${y + 18}" fill="none" stroke="#5FB4DA" stroke-width="3"/>
<rect x="250" y="${y}" width="120" height="36" rx="8" fill="#fff"/><circle cx="268" cy="${y + 18}" r="7" fill="${nodeColor[p[1]] || '#E8A33D'}"/><text x="282" y="${y + 23}" fill="#0B2545" font-size="14" font-weight="600" font-family="Segoe UI,Calibri,Arial">${p[0]}</text>
<path d="M370 ${y + 18} L446 ${y + 18}" stroke="#E8A33D" stroke-width="3" stroke-dasharray="2 5" stroke-linecap="round"/>`;
  });
  s += `<g font-family="Segoe UI,Calibri,Arial" font-size="12" fill="#c9d8e6"><line x1="20" y1="352" x2="48" y2="352" stroke="#5FB4DA" stroke-width="3"/><text x="54" y="356">Sea</text>
<line x1="100" y1="352" x2="128" y2="352" stroke="#E8A33D" stroke-width="3" stroke-dasharray="2 5" stroke-linecap="round"/><text x="134" y="356">Road</text>
<line x1="190" y1="352" x2="218" y2="352" stroke="#D9622B" stroke-width="3" stroke-dasharray="7 6"/><text x="224" y="356">Via Hormuz (baseline)</text>
<circle cx="380" cy="352" r="6" fill="#8AB17D"/><text x="391" y="356">Lower risk</text><circle cx="470" cy="352" r="6" fill="#D9622B"/><text x="481" y="356">Higher risk</text></g></svg>`;
  return s;
}

function counterText(n) { return n >= 10 ? (Math.floor(n / 5) * 5) + '+' : String(n); }

// d = { loggedIn, counters:[{label,value}], credTitle, creds:[], testimonials:[], contact, trialDays }
function landingBody(d) {
  const cta = d.loggedIn
    ? `<a class="cta" href="/app">Go to your dashboard</a>`
    : `<a class="cta" href="/signup">Start your ${d.trialDays}-day full-access trial</a><a class="cta ghost" href="/login">Sign in</a>`;
  const counters = d.counters.length ? `<div class="counters">${d.counters.map(c => `<div class="counter"><b>${esc(counterText(c.value))}</b>${esc(c.label)}</div>`).join('')}</div>` : '';
  const creds = d.creds.length ? `<div class="cred">${d.creds.map(c => `<div>${esc(c)}</div>`).join('')}</div>` : '';
  const quotes = d.testimonials.length ? `<h3 style="margin:8px 0 14px;color:#0B2545">What customers say</h3><div class="quotes">${d.testimonials.map(t => `<div class="quote"><p>&ldquo;${esc(t.quote)}&rdquo;</p><small><b>${esc(t.name)}</b>${t.title ? ', ' + esc(t.title) : ''}${t.company ? ', ' + esc(t.company) : ''}</small></div>`).join('')}</div>` : '';
  return `<div class="lp">
<section class="hero"><div class="in"><div>
<div class="kick">VNS SOLUTIONS &nbsp;|&nbsp; GCC ROUTE COMPARE</div>
<h1>Choose the safest, fastest and most economical route to the GCC when Hormuz is disrupted</h1>
<p>Compare cost, lead time and security risk for alternative import routes from Asia to Riyadh, Kuwait and Doha, side by side, in minutes.</p>
${cta}<small>Full access for ${d.trialDays} days. Then continue with a subscription.</small></div>
<div class="diagram">${diagram(d.portRisk)}</div></div></section>

<section class="alt"><div class="in"><h2>Disrupted routes make every consignment a new decision</h2>
<p class="lead">When the usual Gulf ports are at risk, costs, timelines and security exposure change by route, shipment size and cargo type.</p>
<div class="cards3">
<div class="lpcard"><div class="num">1</div><h3>Security risk shifts</h3><p>Each route crosses different sea corridors and borders, each with its own threat level.</p></div>
<div class="lpcard"><div class="num">2</div><h3>Costs stack up</h3><p>Longer sea legs, war-risk insurance, surcharges, border permits and inland haul all add to the landed cost.</p></div>
<div class="lpcard"><div class="num">3</div><h3>Time is uncertain</h3><p>Port clearance, border waits and road transit can add days that are hard to estimate by hand.</p></div></div></div></section>

<section class="tint"><div class="in"><h2>How it works</h2><p class="lead">From shipment details to a ranked comparison you can act on.</p>
<div class="steps">
<div class="step"><div class="num">1</div><b>Describe the shipment</b><span>Origin, destination, size (FCL, LCL, out of gauge), cargo type, value, dry or reefer.</span></div>
<div class="step"><div class="num">2</div><b>See every route</b><span>A summary of cost, time and risk for each alternative, ranked from most to least risk-intense.</span></div>
<div class="step"><div class="num">3</div><b>Open the details</b><span>Expand any route for a full cost and lead-time breakdown, stage by stage.</span></div>
<div class="step"><div class="num">4</div><b>Download and decide</b><span>Get a PDF report to share with your team. Re-open it for 15 days to see refreshed data.</span></div></div></div></section>

<section class="alt"><div class="in"><h2>What you see for every route</h2>
<p class="lead">One consistent view, so alternatives can be compared on the same basis.</p>
<div class="chips"><span>Ocean freight and surcharges</span><span>Port and clearance fees</span><span>Inland haul</span><span>Border and permits</span><span>Insurance and contingency</span><span>Lead time by stage</span><span>Security risk level</span></div>
<table class="mini"><tr><th>Route</th><th>Risk</th><th>Total cost</th><th>Lead time</th><th></th></tr>
<tr><td>Route A (via Gulf of Oman port)</td><td><span class="risk r3">Substantial</span></td><td>Illustrative</td><td>Illustrative</td><td><span class="fb">Get Details</span></td></tr>
<tr><td>Route B (via Oman coast port)</td><td><span class="risk r2">Moderate</span></td><td>Illustrative</td><td>Illustrative</td><td><span class="fb">Get Details</span></td></tr>
<tr><td>Baseline (via Strait of Hormuz)</td><td><span class="risk r4">Severe</span></td><td>Illustrative</td><td>Illustrative</td><td><span class="fb">Get Details</span></td></tr></table>
<p style="color:#6C7A89;font-size:13px;margin-top:8px">Layout illustration only. Your results show figures for your own shipment.</p></div></section>

<section class="tint"><div class="in"><h2>Who is behind it</h2>
<p class="lead">${esc(d.credTitle)}</p>${counters}${creds}${quotes}</div></section>

<section class="alt"><div class="in"><h2>Try it on your own shipment</h2>
<p class="lead">Create an account and request access. Once approved, you get full access for ${d.trialDays} days. If it is useful, we agree a subscription and invoice you directly.</p>
${cta}</div></section>

<section class="final"><div class="in"><h2>Plan the next consignment with clearer numbers</h2><p>Questions or want a walkthrough? Write to ${esc(d.contact)}.</p></div></section>
<div class="foot"><div class="in">&copy; VnS Solutions. Results are indicative estimates for planning and are not freight quotes, insurance quotes or security advice. Confirm all rates, routes and conditions with your forwarder, insurer and security advisers before booking.</div></div>
</div>`;
}

module.exports = { landingBody, CSS };
