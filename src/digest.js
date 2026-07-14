// src/digest.js - email yourself a ranked shortlist from the tracker (draft-only; you still apply).
// Reads <tracker>/data/*_roster.json + <tracker>/status.json, drops applied/hidden, ranks by fit, emails
// the top N as an HTML table via SMTP. Needs `nodemailer` and SMTP_* + DIGEST_TO in config/user/.env.
// Usage (CLI, e.g. from cron): node src/digest.js [trackId]     (no track = all tracks combined)
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..");
const CFGDIR = process.env.CFG_DIR || path.join(ROOT, "config", "user");
const pathsCfg = (() => { try { return JSON.parse(fs.readFileSync(path.join(CFGDIR, "paths.json"), "utf8")); } catch (e) { return {}; } })(); // so CLI/cron runs honor the folders you picked in Setup
const TRACKER = process.env.TRACKER_DIR || pathsCfg.tracker || path.join(ROOT, "workspace", "tracker");
const log = m => console.log(m);

function env() { const e = {}; try { fs.readFileSync(path.join(CFGDIR, ".env"), "utf8").split(/\r?\n/).forEach(l => { const m = l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)$/); if (m) e[m[1]] = m[2].trim(); }); } catch (x) {} return e; }
function roster() { const out = {}, dir = path.join(TRACKER, "data"); try { for (const f of fs.readdirSync(dir).filter(f => /_roster\.json$/.test(f))) { try { out[f.replace(/_roster\.json$/, "")] = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")); } catch (e) {} } } catch (e) {} return out; }
function readStatus() { try { return JSON.parse(fs.readFileSync(path.join(TRACKER, "status.json"), "utf8")); } catch (e) { return {}; } }
const esc = s => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const safeHref = u => /^https?:\/\//i.test(u || "") ? esc(u) : "";

function buildHtml(trackFilter) {
  const r = roster(), st = readStatus(); let rows = [];
  for (const [t, src] of Object.entries(r)) { if (trackFilter && t !== trackFilter) continue; for (const j of (src.roles || [])) { const s = st[j.key] || {}; if (s.hidden || s.applied) continue; rows.push({ ...j, track: t.toUpperCase() }); } }
  rows.sort((a, b) => (b.fit || 0) - (a.fit || 0));
  const N = Number(process.env.DIGEST_TOP || 25); rows = rows.slice(0, N);
  const tr = rows.map(j => { const href = safeHref(j.url); return `<tr><td align="center"><b>${j.fit != null ? esc(String(j.fit)) + "%" : "-"}</b></td><td>${esc(j.title)}</td><td>${esc(j.company)}</td><td>${esc(j.location)}</td><td>${j.salaryMax ? "$" + Math.round(j.salaryMax / 1000) + "k" : ""}</td><td>${(j.ghost || []).map(esc).join(", ")}</td><td>${href ? `<a href="${href}">apply</a>` : ""}</td></tr>`; }).join("");
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;color:#1f2328"><h2 style="margin:0 0 6px">Your ranked shortlist${trackFilter ? ` (${esc(trackFilter)})` : ""}</h2><p style="color:#5b636e;margin:0 0 12px">${rows.length} roles, ranked by fit. You apply; nothing is submitted.</p><table cellpadding="7" style="border-collapse:collapse;font-size:13px" border="1"><tr style="background:#f2f4f7"><th>Fit</th><th>Title</th><th>Company</th><th>Location</th><th>$max</th><th>Flags</th><th></th></tr>${tr}</table></div>`;
  return { html, count: rows.length };
}

async function sendDigest(trackFilter) {
  const nodemailer = require("nodemailer");
  const e = env();
  const host = e.SMTP_HOST, user = e.SMTP_USER, pass = e.SMTP_PASS, to = e.DIGEST_TO || e.SMTP_USER;
  if (!host || !user || !pass) throw new Error("SMTP not configured. Set SMTP_HOST, SMTP_USER, SMTP_PASS (and DIGEST_TO) in the Email card, or in config/user/.env.");
  const port = Number(e.SMTP_PORT || 465);
  const secure = e.SMTP_SECURE != null ? e.SMTP_SECURE !== "false" : port === 465;
  const { html, count } = buildHtml(trackFilter);
  if (!count) return { sent: false, count: 0, note: "no roles to send (roster empty, or every role is applied/hidden)" };
  const tx = nodemailer.createTransport({ host, port, secure, auth: { user, pass } });
  try {
    await tx.sendMail({ from: user, to, subject: `Job shortlist: ${count} role(s)${trackFilter ? " (" + trackFilter + ")" : ""}`, html });
  } catch (e) {
    const c = e.code || "", m = e.message || String(e);
    if (c === "ENOTFOUND" || c === "EDNS") throw new Error(`Could not reach the mail server "${host}". Check SMTP_HOST for a typo.`);
    if (c === "ECONNREFUSED" || c === "ETIMEDOUT" || c === "ESOCKET") throw new Error(`The mail server "${host}:${port}" refused the connection. Check the port (Gmail: 465) and SMTP_SECURE.`);
    if (c === "EAUTH" || /invalid login|username and password|authentication/i.test(m)) throw new Error("The mail server rejected your login. For Gmail, use an app password (not your normal password).");
    throw new Error("Could not send the email: " + m);
  }
  return { sent: true, count, to };
}

module.exports = { sendDigest, buildHtml };

if (require.main === module) {
  const track = (process.argv[2] || "").replace(/[^a-z0-9]/gi, "") || null;
  sendDigest(track).then(r => log(r.sent ? `Sent ${r.count} role(s) to ${r.to}.` : "Not sent: " + (r.note || ""))).catch(e => { log("Digest error: " + e.message); process.exit(1); });
}
