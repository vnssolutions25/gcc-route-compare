// Sends email through a provider's HTTPS API (works on Render's free plan; SMTP ports are blocked there)
const PROVIDER = (process.env.EMAIL_PROVIDER || '').trim().toLowerCase();   // 'brevo' or 'resend'
const API_KEY = (process.env.EMAIL_API_KEY || '').trim();
const FROM_EMAIL = (process.env.EMAIL_FROM_EMAIL || '').trim();
const FROM_NAME = (process.env.EMAIL_FROM_NAME || 'VnS Solutions').trim();
const BASES = { brevo: 'https://api.brevo.com', resend: 'https://api.resend.com' };
const BASE = (process.env.EMAIL_API_BASE || BASES[PROVIDER] || '').replace(/\/$/, ''); // EMAIL_API_BASE is for testing only

const configured = () => !!(BASES[PROVIDER] && API_KEY && FROM_EMAIL);
const status = () => ({ provider: PROVIDER || 'not set', fromEmail: FROM_EMAIL || 'not set', fromName: FROM_NAME, configured: configured() });
const clean = s => String(s || '').replace(/[\r\n]+/g, ' ').trim();

async function send({ to, subject, text, html, replyTo }) {
  if (!configured()) return { ok: false, skipped: true, error: 'Email is not configured' };
  const ctrl = new AbortController(); const timer = setTimeout(() => ctrl.abort(), 12000);
  try {
    let url, headers, body;
    if (PROVIDER === 'brevo') {
      url = BASE + '/v3/smtp/email';
      headers = { 'api-key': API_KEY, 'content-type': 'application/json', accept: 'application/json' };
      body = { sender: { name: FROM_NAME, email: FROM_EMAIL }, to: [{ email: to }], subject: clean(subject), htmlContent: html, textContent: text };
      if (replyTo) body.replyTo = { email: replyTo };
    } else {
      url = BASE + '/emails';
      headers = { authorization: 'Bearer ' + API_KEY, 'content-type': 'application/json' };
      body = { from: FROM_NAME + ' <' + FROM_EMAIL + '>', to: [to], subject: clean(subject), html, text };
      if (replyTo) body.reply_to = replyTo;
    }
    const r = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal: ctrl.signal });
    const raw = await r.text();
    if (!r.ok) return { ok: false, error: ('HTTP ' + r.status + ' ' + raw).replace(API_KEY, '***').slice(0, 300) };
    let id = ''; try { const j = JSON.parse(raw); id = j.messageId || j.id || ''; } catch (e) { /* ignore */ }
    return { ok: true, id };
  } catch (e) {
    return { ok: false, error: (e.name === 'AbortError' ? 'Timed out' : String(e.message || e)).replace(API_KEY, '***').slice(0, 300) };
  } finally { clearTimeout(timer); }
}

module.exports = { send, configured, status };
