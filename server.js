#!/usr/bin/env node
// jobsearch-engine local control panel. Zero external deps (Node http). `npm start` -> open the URL.
// The user picks THREE folders (materials in / resumes out / tracker), saved in config/user/paths.json.
// App settings (profile.json, tracks.json, .env) live in config/user/. Draft-only.
const http = require("http"), fs = require("fs"), path = require("path"), { spawn } = require("child_process");

const ROOT = __dirname;
const CFG = path.join(ROOT, "config", "user");        // app settings
const PORT = Number(process.env.PORT || 8787);
const DEF = path.join(ROOT, "workspace");             // default base for the 3 folders
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".pdf": "application/pdf", ".svg": "image/svg+xml", ".png": "image/png", ".csv": "text/csv", ".txt": "text/plain", ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document" };

fs.mkdirSync(CFG, { recursive: true });
for (const n of ["profile", "tracks"]) { const d = path.join(CFG, n + ".json"); if (!fs.existsSync(d)) { try { fs.copyFileSync(path.join(ROOT, "config", n + ".sample.json"), d); } catch (e) {} } }

process.on("unhandledRejection", e => console.error("unhandledRejection:", (e && e.message) || e)); // never let one bad request kill the app
const jsend = (res, code, obj) => { res.writeHead(code, { "content-type": "application/json" }); res.end(typeof obj === "string" ? obj : JSON.stringify(obj)); };
const MAXBODY = 5 * 1024 * 1024;
const body = req => new Promise((resolve, reject) => { let b = ""; req.on("data", d => { b += d; if (b.length > MAXBODY) { reject(new Error("body too large")); req.destroy(); } }); req.on("end", () => resolve(b)); req.on("error", reject); });
const readCfg = n => { try { return fs.readFileSync(path.join(CFG, n + ".json"), "utf8"); } catch (e) { try { return fs.readFileSync(path.join(ROOT, "config", n + ".sample.json"), "utf8"); } catch (e2) { return "{}"; } } };
function readPaths() { let p = {}; try { p = JSON.parse(fs.readFileSync(path.join(CFG, "paths.json"), "utf8")); } catch (e) {} return { materials: p.materials || path.join(DEF, "materials"), resumes: p.resumes || path.join(DEF, "resumes"), tracker: p.tracker || path.join(DEF, "tracker") }; }
function writePaths(p) { fs.writeFileSync(path.join(CFG, "paths.json"), JSON.stringify(p, null, 2)); for (const d of Object.values(p)) { try { fs.mkdirSync(d, { recursive: true }); } catch (e) {} } }
writePaths(readPaths()); // ensure the folders exist

function envStatus() { let e = ""; try { e = fs.readFileSync(path.join(CFG, ".env"), "utf8"); } catch (x) {} const has = k => new RegExp("^\\s*" + k + "\\s*=\\s*\\S", "m").test(e); return { ANTHROPIC_API_KEY: !!process.env.ANTHROPIC_API_KEY || has("ANTHROPIC_API_KEY"), SMTP: has("SMTP_HOST") && has("SMTP_USER") && has("SMTP_PASS"), fileExists: !!e }; }
function setEnv(obj) { // update/add keys in <cfg>/.env without clobbering other lines
  const f = path.join(CFG, ".env"); let lines = []; try { lines = fs.readFileSync(f, "utf8").split(/\r?\n/); } catch (e) {}
  for (const k of ["SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASS", "SMTP_SECURE", "DIGEST_TO"]) { // only email settings are writable from the UI; the API key is read from the environment, never posted here
    if (obj[k] == null) continue; const v = String(obj[k]).replace(/[\r\n]/g, "").trim(); const i = lines.findIndex(l => new RegExp("^\\s*" + k + "\\s*=").test(l));
    if (i >= 0) lines[i] = k + "=" + v; else lines.push(k + "=" + v);
  }
  fs.writeFileSync(f, lines.join("\n"));
}
function writeAtomic(f, data) { const tmp = f + ".tmp"; fs.writeFileSync(tmp, data); fs.renameSync(tmp, f); } // never leave a half-written file if killed mid-write
function listDir(d, filt) { try { return fs.readdirSync(d).filter(f => !filt || filt.test(f)); } catch (e) { return []; } }
function roster() { const out = {}, dir = path.join(readPaths().tracker, "data"); for (const f of listDir(dir, /_roster\.json$/)) { try { out[f.replace(/_roster\.json$/, "")] = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")); } catch (e) {} } return out; }
const statusPath = () => path.join(readPaths().tracker, "status.json");
const readStatus = () => { try { return JSON.parse(fs.readFileSync(statusPath(), "utf8")); } catch (e) { return {}; } };
function writeStatus(s) { writeAtomic(statusPath(), JSON.stringify(s, null, 1)); writeTrackerCsv(); }
function writeTrackerCsv() { try { const st = readStatus(), r = roster(), rows = [["track", "fit", "title", "company", "location", "salaryMax", "status", "starred", "url"]]; for (const [t, src] of Object.entries(r)) for (const j of (src.roles || [])) { const s = st[j.key] || {}; rows.push([t.toUpperCase(), j.fit == null ? "" : j.fit, j.title, j.company, j.location, j.salaryMax || "", s.applied ? "applied" : "", s.starred ? "yes" : "", j.url || ""]); } const esc = v => { v = String(v == null ? "" : v); if (/^[=+\-@\t\r]/.test(v)) v = "'" + v; /* neutralize spreadsheet formula injection */ return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }; writeAtomic(path.join(readPaths().tracker, "tracker.csv"), rows.map(r => r.map(esc).join(",")).join("\n")); } catch (e) {} }

// native OS folder picker (local app) - dialog appears on the user's screen
function pickFolder(res) {
  let cmd, args;
  if (process.platform === "win32") { cmd = "powershell"; args = ["-NoProfile", "-STA", "-Command", "Add-Type -AssemblyName System.Windows.Forms|Out-Null;$f=New-Object System.Windows.Forms.FolderBrowserDialog;$f.ShowNewFolderButton=$true;if($f.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK){[Console]::Out.Write($f.SelectedPath)}"]; }
  else if (process.platform === "darwin") { cmd = "osascript"; args = ["-e", "POSIX path of (choose folder)"]; }
  else { cmd = "zenity"; args = ["--file-selection", "--directory"]; }
  let out = ""; try { const ch = spawn(cmd, args); ch.stdout.on("data", d => out += d); ch.on("close", () => jsend(res, 200, { path: out.trim() })); ch.on("error", e => jsend(res, 200, { path: "", error: e.message + " (no folder dialog on this OS - type the path instead)" })); } catch (e) { jsend(res, 200, { path: "", error: String(e.message) }); }
}

// ---- extract plain text from a resume/portfolio file (best effort, no hard deps) ----
function extractText(fp) {
  const ext = path.extname(fp).toLowerCase();
  try {
    if (ext === ".txt" || ext === ".md") return fs.readFileSync(fp, "utf8");
    if (ext === ".docx") { const r = require("child_process").spawnSync("unzip", ["-p", fp, "word/document.xml"], { encoding: "utf8", maxBuffer: 8e6 }); if (r.stdout) return r.stdout.replace(/<\/w:p>/g, "\n").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/\s+\n/g, "\n"); }
    if (ext === ".pdf") { const r = require("child_process").spawnSync("pdftotext", ["-layout", fp, "-"], { encoding: "utf8", maxBuffer: 8e6 }); if (r.stdout) return r.stdout; }
  } catch (e) {}
  return "";
}
async function parseProfile(res) {
  const mat = readPaths().materials, files = listDir(mat, /\.(pdf|docx|txt|md)$/i);
  if (!files.length) return jsend(res, 200, { error: "No resume found in your materials folder. Drop a .pdf / .docx / .txt there, or fill the form manually." });
  let text = ""; for (const f of files) { text += "\n\n=== " + f + " ===\n" + extractText(path.join(mat, f)); }
  text = text.replace(/\s+\n/g, "\n").trim();
  if (text.length < 60) return jsend(res, 200, { error: "Could not read text from your files (a scanned PDF, or pdftotext/unzip not installed). Paste your resume as a .txt into materials, or fill the form manually." });
  const KEY = process.env.ANTHROPIC_API_KEY || (() => { try { return (fs.readFileSync(path.join(CFG, ".env"), "utf8").match(/ANTHROPIC_API_KEY\s*=\s*(\S+)/) || [])[1]; } catch (e) { return null; } })();
  if (!KEY) return jsend(res, 200, { error: "Set ANTHROPIC_API_KEY in your environment or config/user/.env to auto-fill from your resume, or fill the form manually.", text: text.slice(0, 200) });
  const sys = `Extract a structured resume profile from the text. Output ONLY JSON: {"name","headline","location","phone","email","linkedin","workAuth","yearsExperience","summaryFacts","experience":[{"title","org","dates","bullets":[]}],"skills":{"Category":"terms"},"education":[],"certifications":[],"volunteer":[]}. Use only what is in the text; leave a field "" or [] if absent. Do not invent.`;
  try {
    const r = await fetch("https://api.anthropic.com/v1/messages", { method: "POST", headers: { "content-type": "application/json", "x-api-key": KEY, "anthropic-version": "2023-06-01" }, body: JSON.stringify({ model: process.env.AI_MODEL || "claude-sonnet-4-6", max_tokens: 2000, system: sys, messages: [{ role: "user", content: text.slice(0, 12000) }] }) });
    const data = await r.json(); const out = (data.content || []).map(c => c.text || "").join(""); const m = out.match(/\{[\s\S]*\}/);
    if (!m) return jsend(res, 200, { error: "Parse failed, fill manually." });
    return jsend(res, 200, { profile: JSON.parse(m[0]), source: files.join(", ") });
  } catch (e) { return jsend(res, 200, { error: "Parse error: " + e.message }); }
}

function runProcess(res, args) {
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
  const P = readPaths();
  const child = spawn("node", args, { cwd: ROOT, env: { ...process.env, MATERIALS_DIR: P.materials, RESUMES_DIR: P.resumes, TRACKER_DIR: P.tracker, CFG_DIR: CFG } });
  const pipe = b => String(b).split(/\r?\n/).forEach(l => { if (l) res.write(`data: ${JSON.stringify(l)}\n\n`); });
  child.stdout.on("data", pipe); child.stderr.on("data", pipe);
  child.on("close", c => { res.write(`event: done\ndata: {"code":${c}}\n\n`); res.end(); });
  child.on("error", e => { res.write(`data: ${JSON.stringify("ERROR: " + e.message)}\n\n`); res.end(); });
  res.on("close", () => { try { child.kill(); } catch (e) {} });
}

const UIDIR = path.join(ROOT, "ui");
http.createServer(async (req, res) => {
 try {
  // security: LOCAL single-user app. Block DNS-rebinding (Host must be localhost) and cross-origin
  // requests (a malicious website must not be able to POST to your localhost and read/change your data).
  const host = (req.headers.host || "").split(":")[0];
  if (host && host !== "localhost" && host !== "127.0.0.1") return jsend(res, 403, { error: "bad host" });
  const origin = req.headers.origin;
  if (origin && !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return jsend(res, 403, { error: "cross-origin blocked" });
  let p; try { p = decodeURIComponent(new URL(req.url, "http://x").pathname); } catch (e) { return jsend(res, 400, { error: "bad url" }); }
  if (p === "/api/profile" || p === "/api/tracks") { const n = p.slice(5); if (req.method === "GET") return jsend(res, 200, readCfg(n)); if (req.method === "POST") { const b = await body(req); try { JSON.parse(b); fs.writeFileSync(path.join(CFG, n + ".json"), b); return jsend(res, 200, { ok: true }); } catch (e) { return jsend(res, 400, { error: "invalid JSON" }); } } }
  if (p === "/api/env") { if (req.method === "POST") { const b = JSON.parse(await body(req) || "{}"); setEnv(b); return jsend(res, 200, { ok: true }); } return jsend(res, 200, envStatus()); }
  if (p === "/api/paths") { if (req.method === "GET") { const P = readPaths(); return jsend(res, 200, { paths: P, materials: listDir(P.materials), resumes: listDir(P.resumes, /\.pdf$/i) }); } if (req.method === "POST") { const b = JSON.parse(await body(req) || "{}"); const cur = readPaths(); writePaths({ materials: b.materials || cur.materials, resumes: b.resumes || cur.resumes, tracker: b.tracker || cur.tracker }); return jsend(res, 200, { ok: true }); } }
  if (p === "/api/pickfolder") return pickFolder(res);
  if (p === "/api/parse-profile") return parseProfile(res);
  if (p === "/api/results") return jsend(res, 200, { roster: roster(), status: readStatus() });
  if (p === "/api/status" && req.method === "POST") { const b = JSON.parse(await body(req) || "{}"); const key = String(b.key || ""); if (!key || ["__proto__", "constructor", "prototype"].includes(key)) return jsend(res, 400, { error: "bad key" }); const st = readStatus(); st[key] = Object.assign(st[key] || {}, b.set || {}); for (const k in st[key]) if (!st[key][k]) delete st[key][k]; if (!Object.keys(st[key] || {}).length) delete st[key]; writeStatus(st); return jsend(res, 200, { ok: true }); }
  if (p === "/api/run" && req.method === "POST") { const b = JSON.parse(await body(req) || "{}"); return runProcess(res, ["src/run.js", String(b.track || "").replace(/[^a-z0-9]/gi, "")]); }
  if (p === "/api/generate" && req.method === "POST") { const b = JSON.parse(await body(req) || "{}"); return runProcess(res, ["src/generate.js", String(b.track || "").replace(/[^a-z0-9]/gi, ""), String(b.url || "")]); }
  if (p === "/api/digest" && req.method === "POST") { const b = JSON.parse(await body(req) || "{}"); return runProcess(res, ["src/digest.js", String(b.track || "").replace(/[^a-z0-9]/gi, "")]); }
  if (p.startsWith("/resumes/")) { const R = readPaths().resumes; const fp = path.normalize(path.join(R, p.slice(9))); if ((fp === R || fp.startsWith(R + path.sep)) && fs.existsSync(fp) && fs.statSync(fp).isFile()) { res.writeHead(200, { "content-type": MIME[path.extname(fp)] || "application/octet-stream" }); return res.end(fs.readFileSync(fp)); } return jsend(res, 404, { error: "not found" }); }
  // static: serve ONLY the ui/ folder (never config/.env, src/, node_modules, or the workspace)
  const rel = p === "/" ? "index.html" : p.replace(/^\/+/, "");
  const fp = path.normalize(path.join(UIDIR, rel));
  if ((fp === UIDIR || fp.startsWith(UIDIR + path.sep)) && fs.existsSync(fp) && fs.statSync(fp).isFile()) { res.writeHead(200, { "content-type": MIME[path.extname(fp)] || "application/octet-stream" }); return res.end(fs.readFileSync(fp)); }
  jsend(res, 404, { error: "not found" });
 } catch (e) { try { jsend(res, 400, { error: "bad request" }); } catch (_) {} }
}).listen(PORT, "127.0.0.1", () => console.log(`\n  jobsearch-engine  ->  http://localhost:${PORT}\n`));
