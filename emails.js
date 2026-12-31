// Email templates
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = d => new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }).format(new Date(d)) + ' UTC';
const oneLine = s => String(s ?? '').replace(/[\r\n]+/g, ' ').trim();

function wrap(heading, paras, button, rows) {
  const p = paras.map(x => `<p style="margin:0 0 14px;font-size:15px;line-height:1.55;color:#1B2A3A">${x}</p>`).join('');
  const tbl = rows && rows.length ? `<table style="border-collapse:collapse;margin:6px 0 18px;font-size:14px;width:100%">${rows.map(r => `<tr><td style="padding:6px 10px;background:#EEF3F8;color:#44566a;width:38%;border-bottom:1px solid #fff">${esc(r[0])}</td><td style="padding:6px 10px;background:#F6F9FC;color:#1B2A3A;border-bottom:1px solid #fff">${esc(r[1])}</td></tr>`).join('')}</table>` : '';
  const btn = button ? `<p style="margin:18px 0"><a href="${esc(button[1])}" style="background:#0B6E99;color:#fff;text-decoration:none;padding:11px 20px;border-radius:6px;font-weight:600;display:inline-block">${esc(button[0])}</a></p>` : '';
  return `<!doctype html><html><body style="margin:0;background:#EEF3F8;font-family:Segoe UI,Calibri,Arial,sans-serif"><div style="max-width:600px;margin:0 auto;padding:20px">
<div style="background:#0B2545;color:#fff;padding:14px 20px;border-radius:8px 8px 0 0;font-weight:700">VnS Solutions <span style="color:#E8A33D">|</span> GCC Route Compare</div>
<div style="background:#fff;padding:24px 22px;border-radius:0 0 8px 8px"><h2 style="margin:0 0 14px;font-size:20px;color:#0B2545">${esc(heading)}</h2>${p}${tbl}${btn}
<p style="margin:22px 0 0;font-size:12px;color:#6C7A89">Results in GCC Route Compare are indicative estimates, not quotes.</p></div></div></body></html>`;
}
const dec = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
const plain = (heading, paras, button, rows) => [heading, '', ...paras.map(x => dec(x.replace(/<[^>]+>/g, ''))), ...(rows || []).map(r => r[0] + ': ' + r[1]), ...(button ? ['', button[0] + ': ' + button[1]] : [])].join('\n');

// returns { to: 'admin' | 'user', subject, text, html }
function build(kind, u, c) {
  const name = oneLine(u.name), company = oneLine(u.company), app = c.appUrl, contact = c.contact;
  const adminLink = ['Open in admin', app + '/admin/users/' + u.id];
  const userLink = ['Open GCC Route Compare', app + '/app'];
  const detail = [['Name', u.name], ['Job title', u.job_title], ['Company', u.company], ['Country', u.country || '-'], ['Email', u.email]];
  let to = 'user', subject, heading, paras, button = null, rows = null, essential = false;
  switch (kind) {
    case 'user_password_reset':
      essential = true; subject = 'Reset your password'; heading = 'Reset your password';
      paras = ['We received a request to reset the password for your GCC Route Compare account.', 'Use the button below to choose a new password. The link works once and expires in ' + c.minutes + ' minutes.', 'If you did not ask for this, you can ignore this email. Your password will stay the same.'];
      button = ['Choose a new password', c.link]; break;
    case 'admin_new_signup':
      to = 'admin'; subject = 'New sign-up: ' + name + ', ' + company; heading = 'New sign-up request';
      paras = [c.autoTrial ? 'This person has been given the full-access trial automatically.' : 'This person is waiting for your approval. Open the account to start their ' + c.trialDays + '-day trial.'];
      button = adminLink; rows = detail; break;
    case 'user_welcome':
      subject = 'We have received your request'; heading = 'Thank you, ' + oneLine(u.name).split(' ')[0];
      paras = c.autoTrial ? ['Your account is ready and your ' + c.trialDays + '-day full-access trial has started.'] : ['We have received your request for GCC Route Compare. We review each request and will email you when your ' + c.trialDays + '-day full-access trial starts.'];
      button = userLink; break;
    case 'user_trial_started':
      subject = 'Your ' + c.days + '-day full access has started'; heading = 'Your trial has started';
      paras = ['You now have full access to GCC Route Compare until <b>' + esc(fmt(c.end)) + '</b>.', 'Compare alternative import routes by cost, lead time and security risk, and download a PDF report of any comparison.'];
      button = userLink; break;
    case 'user_sub_active':
      subject = 'Your subscription is active'; heading = 'Subscription active';
      paras = ['Thank you. Your subscription is active until <b>' + esc(fmt(c.end)) + '</b>.' + (c.invoiceNo ? ' Reference: ' + esc(c.invoiceNo) + '.' : '')];
      button = userLink; break;
    case 'user_trial_ending':
      subject = 'Your trial ends within 24 hours'; heading = 'Your trial is ending soon';
      paras = ['Your full access ends on <b>' + esc(fmt(c.end)) + '</b>.', 'To continue after that, please write to <a href="mailto:' + esc(contact) + '">' + esc(contact) + '</a> and we will arrange a subscription.'];
      button = userLink; break;
    case 'user_sub_ending':
      subject = 'Your subscription ends in ' + c.daysLeft + ' days'; heading = 'Subscription ending soon';
      paras = ['Your subscription runs until <b>' + esc(fmt(c.end)) + '</b>.', 'To renew, please write to <a href="mailto:' + esc(contact) + '">' + esc(contact) + '</a>.'];
      button = userLink; break;
    case 'user_access_ended':
      subject = 'Your access has ended'; heading = 'Your access has ended';
      paras = ['Your access to GCC Route Compare ended on ' + esc(fmt(c.end)) + '.', 'To continue, please write to <a href="mailto:' + esc(contact) + '">' + esc(contact) + '</a> and we will arrange a subscription.']; break;
    case 'admin_access_ended':
      to = 'admin'; subject = (c.type === 'trial' ? 'Trial ended: ' : 'Subscription ended: ') + name + ', ' + company; heading = c.type === 'trial' ? 'Trial ended: time to follow up' : 'Subscription ended';
      paras = [esc(name) + ' from ' + esc(company) + ' lost access on ' + esc(fmt(c.end)) + '.', 'Comparisons run in the last 15 days: <b>' + esc(c.queryCount) + '</b>.', c.type === 'trial' ? 'Follow up to agree a subscription, raise the invoice, and activate access after payment.' : 'Follow up on renewal.'];
      button = adminLink; rows = detail; break;
    case 'admin_sub_ending':
      to = 'admin'; subject = 'Subscription ending in ' + c.daysLeft + ' days: ' + name + ', ' + company; heading = 'Renewal coming up';
      paras = [esc(name) + ' from ' + esc(company) + ' has access until <b>' + esc(fmt(c.end)) + '</b>.'];
      button = adminLink; rows = detail; break;
    default: throw new Error('Unknown email kind ' + kind);
  }
  return { to, subject, essential, text: plain(heading, paras, button, rows), html: wrap(heading, paras, button, rows) };
}

module.exports = { build };
