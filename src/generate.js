// src/generate.js <trackId> <jobUrl> - read one posting and write a resume tailored to it, built from
// config/profile.json (no hardcoded person). jd extract -> AI summary (from your profile) -> docx -> PDF.
// Draft-only. Env: RESUMES_DIR, CFG_DIR. Needs the `docx` package; ANTHROPIC_API_KEY (in .env) for the
// tailored summary (without it, falls back to your summaryFacts). PDF needs LibreOffice (`soffice`) on PATH.
const fs = require("fs"), path = require("path"), { spawnSync } = require("child_process");
const { Document, Packer, Paragraph, TextRun, AlignmentType, LevelFormat, ExternalHyperlink } = require("docx");
const { ghostFlags } = require("./ghost.js");
const ROOT = path.join(__dirname, "..");
const CFGDIR = process.env.CFG_DIR || path.join(ROOT, "config", "user");
const pathsCfg = (() => { try { return JSON.parse(fs.readFileSync(path.join(CFGDIR, "paths.json"), "utf8")); } catch (e) { return {}; } })(); // so CLI/cron runs honor the folders you picked in Setup
const RESUMES = process.env.RESUMES_DIR || pathsCfg.resumes || path.join(ROOT, "workspace", "resumes");
const url = process.argv[3] || "";
const trackId = (process.argv[2] || "").replace(/[^a-z0-9]/gi, "");
const log = m => console.log(m);
const loadCfg = n => { for (const f of [path.join(CFGDIR, n + ".json"), path.join(ROOT, "config", n + ".sample.json")]) { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch (e) {} } return {}; };
// per-track base: config/user/profile.<track>.json overrides the default profile.json for that track's roles
const profile = (trackId && loadCfg("profile." + trackId).name) ? loadCfg("profile." + trackId) : loadCfg("profile");
// per-track angle (one line in tracks.json) tells the writer what this track emphasizes
const trackAngle = (() => { const t = (loadCfg("tracks").tracks || []).find(x => x.id === trackId); return (t && t.angle) ? t.angle : ""; })();
const KEY = process.env.ANTHROPIC_API_KEY || (() => { try { return (fs.readFileSync(path.join(CFGDIR, ".env"), "utf8").match(/ANTHROPIC_API_KEY\s*=\s*(\S+)/) || [])[1]; } catch (e) { return null; } })();
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36";
const strip = h => (h || "").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<li[^>]*>/gi, "\n- ").replace(/<\/(p|div|h\d|tr|ul|ol)>/gi, "\n").replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&#39;|&rsquo;/g, "'").replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();

const net = require("net"), dns = require("dns").promises;
function isPrivateIP(ip) { // block loopback/private/link-local/CGNAT/multicast for v4 and v6 (incl. v4-mapped)
  ip = String(ip || "").replace(/^::ffff:/i, "");
  if (net.isIPv4(ip)) { const [a, b] = ip.split(".").map(Number); return a === 127 || a === 10 || a === 0 || a >= 224 || (a === 169 && b === 254) || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 100 && b >= 64 && b <= 127); }
  if (net.isIPv6(ip)) { const l = ip.toLowerCase(); return l === "::1" || l === "::" || /^f[cd]/.test(l) || /^fe[89ab]/.test(l); }
  return true; // not a clean IP (e.g. hex v4-mapped remnant) -> block
}
async function safeHost(h) {
  h = String(h || "").replace(/^\[|\]$/g, "");
  if (!h || /^localhost$|\.localhost$/i.test(h)) return false;
  if (net.isIP(h)) return !isPrivateIP(h);
  try { const addrs = await dns.lookup(h, { all: true }); return addrs.length > 0 && addrs.every(a => !isPrivateIP(a.address)); } catch (e) { return false; }
}
async function publicHttpUrl(u) { try { const url = new URL(u); if (!/^https?:$/.test(url.protocol)) return false; return await safeHost(url.hostname); } catch (e) { return false; } }
async function extractJD(u) {
  if (!(await publicHttpUrl(u))) { log("Refusing non-public URL (only http(s) to public hosts)."); return null; }
  // follow redirects manually and re-validate every hop, so a public URL can't 302 us into localhost/metadata (SSRF)
  const get = async (x, json) => { let cur = x; for (let i = 0; i < 5; i++) { if (!(await publicHttpUrl(cur))) return { ok: false, status: 0, body: "" }; const r = await fetch(cur, { headers: { "User-Agent": UA, "Accept": json ? "application/json" : "text/html,*/*" }, redirect: "manual" }); if (r.status >= 300 && r.status < 400 && r.headers.get("location")) { cur = new URL(r.headers.get("location"), cur).href; continue; } return { ok: r.ok, status: r.status, body: await r.text() }; } return { ok: false, status: 0, body: "" }; };
  let m;
  try {
    if ((m = u.match(/apply\.workable\.com\/(?:[^/]+\/)?([\w-]+)\/j\/([A-Za-z0-9]+)/))) { const j = JSON.parse((await get(`https://apply.workable.com/api/v2/accounts/${m[1]}/jobs/${m[2]}`, 1)).body); return { title: j.title, company: m[1], description: [strip(j.description), strip(j.requirements)].join("\n\n"), location: (j.location && j.location.city) || "" }; }
    if ((m = u.match(/(?:boards|job-boards)\.greenhouse\.io\/(?:embed\/job_app\?for=)?([\w-]+).*?(?:jobs\/|gh_jid=)(\d+)/)) || (m = u.match(/([\w-]+)[^]*?gh_jid=(\d+)/))) { const j = JSON.parse((await get(`https://boards-api.greenhouse.io/v1/boards/${m[1]}/jobs/${m[2]}`, 1)).body); if (j && j.title) return { title: j.title, company: (j.company_name || m[1]), description: strip(j.content), location: (j.location && j.location.name) || "" }; }
    if ((m = u.match(/jobs\.lever\.co\/([\w-]+)\/([\w-]+)/))) { const j = JSON.parse((await get(`https://api.lever.co/v0/postings/${m[1]}/${m[2]}?mode=json`, 1)).body); return { title: j.text, company: m[1], description: strip(j.descriptionPlain || j.description), location: (j.categories && j.categories.location) || "" }; }
    if ((m = u.match(/jobs\.ashbyhq\.com\/([\w-]+)\/([\w-]+)/))) { const j = JSON.parse((await get(`https://api.ashbyhq.com/posting-api/job-board/${m[1]}`, 1)).body); const job = (j.jobs || []).find(x => (x.jobUrl || "").includes(m[2]) || x.id === m[2]); if (job) return { title: job.title, company: m[1], description: strip(job.descriptionHtml || job.descriptionPlain), location: job.location || "" }; }
  } catch (e) {}
  // generic: JSON-LD JobPosting, else og/meta
  try {
    const html = (await get(u)).body;
    for (const b of [...html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)].map(x => x[1])) {
      let j; try { j = JSON.parse(b.trim()); } catch (e) { continue; }
      const arr = Array.isArray(j) ? j : (j["@graph"] || [j]); const jp = arr.find(x => x && (x["@type"] === "JobPosting" || (Array.isArray(x["@type"]) && x["@type"].includes("JobPosting"))));
      if (jp) { const loc = jp.jobLocation && [].concat(jp.jobLocation)[0], addr = loc && loc.address; return { title: jp.title, company: (jp.hiringOrganization && jp.hiringOrganization.name) || "", description: strip(jp.description), location: addr ? [addr.addressLocality, addr.addressRegion].filter(Boolean).join(", ") : "", datePosted: jp.datePosted || null, validThrough: jp.validThrough || null }; }
    }
    const og = p => (html.match(new RegExp(`<meta[^>]+property=["']${p}["'][^>]+content=["']([^"']+)`, "i")) || [])[1];
    return { title: og("og:title") || (html.match(/<title>([^<]+)/i) || [])[1] || "Role", company: og("og:site_name") || "", description: strip(og("og:description") || ""), location: "" };
  } catch (e) { return null; }
}

async function callAnthropic(system, userMsg) {
  const r = await fetch("https://api.anthropic.com/v1/messages", { method: "POST", headers: { "content-type": "application/json", "x-api-key": KEY, "anthropic-version": "2023-06-01" }, body: JSON.stringify({ model: process.env.AI_MODEL || "claude-sonnet-4-6", max_tokens: 1200, temperature: 0.6, system, messages: [{ role: "user", content: userMsg }] }) });
  const data = await r.json();
  if (!r.ok) throw new Error("API " + r.status + " " + ((data.error && data.error.message) || "").slice(0, 100));
  return (data.content || []).map(c => c.text || "").join("");
}
const scrub = s => String(s).replace(/[–—]/g, ", ").replace(/,\s*not (just|only|merely|simply)\b[^.;]*(?=[.;])/gi, "").replace(/,?\s*\b(rather than|instead of)\b[^.;]*(?=[.;])/gi, "").replace(/\s+([.,;])/g, "$1").replace(/\s{2,}/g, " ").replace(/,\s*\./g, ".").trim();
// fact-survival verifier for bullet tailoring: every number and known tool in the original must survive
const TOOLVOCAB = /\b(Playwright|Selenium|Cypress|Cucumber|TestNG|JUnit|Pytest|Postman|JMeter|LoadRunner|Gatling|Grafana|Dynatrace|Splunk|Kibana|TestRail|Jenkins|GitHub Actions|GitHub|GitLab|Azure DevOps|Power BI|Tableau|Jira|Confluence|ServiceNow|SAP|Salesforce|Java|Python|JavaScript|TypeScript|SQL|MySQL|PostgreSQL|MongoDB|Supabase|Kafka|Spark|Airflow|Claude|Copilot|Cursor|ChatGPT|AWS|Azure|GCP|Vercel|Docker|Kubernetes|Terraform|React|Angular|Node|Agile|Scrum|SAFe|Kanban|Git)\b/gi;
const numTokens = s => (String(s).match(/\$?\d[\d,]*(?:\.\d+)?(?:%|\+|[bmk]|billion|million)?/gi) || []).map(t => t.replace(/[,\s]/g, "").toLowerCase());
const toolTokens = s => [...new Set((String(s).match(TOOLVOCAB) || []).map(t => t.toLowerCase()))];
const factsSurvive = (orig, rp) => { const flat = (rp || "").toLowerCase().replace(/[,\s]/g, ""), low = (rp || "").toLowerCase(); return numTokens(orig).every(t => flat.includes(t)) && toolTokens(orig).every(t => low.includes(t)); };
// rephrase the top-N roles' bullets toward the JD, preserving every fact; reverts any bullet that drifts.
async function tuneBullets(experience, jd, title, company) {
  const N = Number(process.env.BULLET_TAILOR_N || 3);
  const roles = (experience || []).slice(0, N).filter(e => (e.bullets || []).length);
  if (!roles.length) return experience;
  const sys = `You rephrase resume experience bullets to emphasize what ONE specific job values, WITHOUT changing any fact.
ABSOLUTE RULES: preserve EVERY number, percent, metric, dollar figure, count, year, tool name, employer, team size, and scope EXACTLY. Never invent tools, employers, metrics, or claims not already in the bullet. Only rephrase wording and shift emphasis toward the job. Keep the SAME number of bullets per role, same order. First person or no pronoun, never third person, never a name. No em-dashes or en-dashes, no "not just / rather than" negation. If a bullet gains nothing from this job, return it essentially unchanged.
OUTPUT: ONLY minified JSON mapping each role title to its rephrased bullets array, same counts/order.`;
  let got;
  try {
    const txt = await callAnthropic(sys, `${trackAngle ? `TRACK ANGLE (what this track emphasizes): ${trackAngle}\n\n` : ""}TARGET: ${title} at ${company}\n\nJOB DESCRIPTION:\n${(jd || "").slice(0, 5000)}\n\nROLES TO REPHRASE (JSON):\n${JSON.stringify(roles.map(e => ({ title: e.title, bullets: e.bullets })))}`);
    const m = txt.match(/\{[\s\S]*\}/); if (!m) throw new Error("no JSON in reply");
    got = JSON.parse(m[0]);
  } catch (e) { log("  (bullet tailoring skipped: " + e.message + " - using your bullets)"); return experience; }
  let kept = 0, total = 0;
  const out = (experience || []).map((e, idx) => {
    if (idx >= N) return e;
    const cand = got[e.title];
    if (!Array.isArray(cand) || cand.length !== (e.bullets || []).length) return e;
    const bullets = e.bullets.map((orig, i) => { total++; const rp = scrub(cand[i]); if (rp && factsSurvive(orig, rp)) { kept++; return rp; } return orig; });
    return { ...e, bullets };
  });
  if (total) log(`  Tailored ${kept}/${total} experience bullets to the posting (facts preserved).`);
  return out;
}
function parseSummary(txt) { const m = txt.match(/\{[\s\S]*\}/); if (!m) throw new Error("no JSON in reply"); const parsed = JSON.parse(m[0]); if (!Array.isArray(parsed.summary) || parsed.summary.length < 2) throw new Error("no usable summary in reply"); return parsed.summary.map(scrub); }
async function aiSummary(jd, title, company) {
  const facts = [profile.summaryFacts, ...(profile.experience || []).map(e => `${e.title} at ${e.org} (${e.dates}): ${(e.bullets || []).join(" ")}`), "Skills: " + Object.values(profile.skills || {}).join("; ")].filter(Boolean).join("\n").slice(0, 6000);
  const RULES = `Use ONLY these facts; never invent tools, employers, titles, metrics, or domains. Readability first: short, one-idea sentences, varied length, human storytelling. No em-dashes or en-dashes. No negation framing ("not just", "rather than", "X not Y"). First person or no pronoun; never third person, never the candidate's name. Exactly two paragraphs, 3-4 sentences each.`;
  const sys = `Write a resume Professional Summary for one specific job, tailored to it, for this candidate. ${RULES}
CANDIDATE FACTS:
${facts}
OUTPUT ONLY JSON: {"summary":["paragraph 1","paragraph 2"]}`;
  const user = `${trackAngle ? `TRACK ANGLE (what this track emphasizes): ${trackAngle}\n\n` : ""}TARGET: ${title} at ${company}\n\nJOB DESCRIPTION:\n${(jd || "").slice(0, 5000)}`;
  try {
    let summary = parseSummary(await callAnthropic(sys, user)); // drafter
    // Drafter-Reviewer: an independent second pass refines the summary toward the JD (content critique,
    // same hard rules, no fabrication). Set JS_REVIEW=0 to disable. Fail-soft: keep the draft on any error.
    if (process.env.JS_REVIEW !== "0") {
      try {
        const rsys = `You are a hiring-manager proxy improving a resume summary drafted for a specific job. Return a BETTER, harder-tailored version of the two-paragraph summary WITHOUT inventing anything. Improve readability (break long sentences, one idea each, vary length), cut keyword-stuffing and generic filler, keep the 2-3 threads most relevant to this job. ${RULES}
Judge the draft first: one short line per criterion scored 1-5 (readability, human-vs-AI tone, honesty, style), put them in a "critique" array, THEN write the improved version guided by the lowest scores.
CANDIDATE FACTS:
${facts}
OUTPUT ONLY JSON: {"critique":["readability: 3/5 ..."],"summary":["paragraph 1","paragraph 2"]}`;
        const ruser = `TARGET: ${title} at ${company}\n\nJOB DESCRIPTION:\n${(jd || "").slice(0, 5000)}\n\nDRAFT TO IMPROVE:\n${summary.join("\n\n")}`;
        summary = parseSummary(await callAnthropic(rsys, ruser));
        log("  (summary refined by a reviewer pass)");
      } catch (e) { log("  (reviewer pass skipped, kept draft: " + e.message + ")"); }
    }
    return summary;
  } catch (e) { log("  (AI summary unavailable: " + e.message + " - using summaryFacts)"); return null; }
}

// ---- build the docx from profile.json ----
const FONT = "Aptos", DARK = "1F1F1F", BLUE = "0563C1", B = 21, H1 = 32, H2 = 24, SUB = 22;
const run = (t, o = {}) => new TextRun({ text: t, font: FONT, size: B, color: DARK, ...o });
const H = t => new Paragraph({ spacing: { before: 160, after: 60 }, children: [new TextRun({ text: t.toUpperCase(), font: FONT, size: H2, bold: true, color: DARK })] });
const P = (t, o = {}) => new Paragraph({ spacing: { after: 60, ...(o.spacing || {}) }, indent: o.indent, alignment: o.align, children: Array.isArray(t) ? t : [run(t)] });
const BUL = t => new Paragraph({ numbering: { reference: "bul", level: 0 }, spacing: { after: 40 }, children: [run(t)] });
function buildDoc(p, cfg) {
  const link = (text, u) => new ExternalHyperlink({ link: u, children: [new TextRun({ text, font: FONT, size: B, color: BLUE })] });
  const contact = [p.location, p.phone].filter(Boolean).join(" | ");
  const c1 = [run(contact ? contact + " | " : "")]; if (p.email) c1.push(link(p.email, "mailto:" + p.email));
  const c2 = []; if (p.linkedin) c2.push(link(p.linkedin.replace(/^https?:\/\//, ""), p.linkedin.startsWith("http") ? p.linkedin : "https://" + p.linkedin)); if (p.workAuth) c2.push(run((p.linkedin ? " | " : "") + p.workAuth));
  const kids = [new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 40 }, children: [new TextRun({ text: p.name || "Your Name", font: FONT, size: H1, bold: true, color: DARK })] }),
    new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: c2.length ? 0 : 20 }, children: c1 })];
  if (c2.length) kids.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 20 }, children: c2 }));
  kids.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 80, after: 120 }, children: [new TextRun({ text: cfg.position || p.headline || "", font: FONT, size: SUB, bold: true, color: DARK })] }));
  kids.push(H("Professional Summary"));
  (cfg.summary && cfg.summary.length ? cfg.summary : [p.summaryFacts || ""]).forEach(par => kids.push(P(par, { spacing: { after: 180 }, indent: { firstLine: 480 } })));
  if ((p.experience || []).length) { kids.push(H("Professional Experience")); for (const e of p.experience) { kids.push(new Paragraph({ spacing: { before: 120, after: 0 }, children: [new TextRun({ text: e.title || "", font: FONT, size: SUB, bold: true, color: DARK })] })); kids.push(P([run([e.org, e.dates].filter(Boolean).join("  |  "))], { spacing: { after: 40 } })); (e.bullets || []).forEach(b => kids.push(BUL(b))); } }
  if (Object.keys(p.skills || {}).length) { kids.push(H("Skills")); for (const [c, terms] of Object.entries(p.skills)) kids.push(new Paragraph({ spacing: { after: 60 }, children: [run(c + ": ", { bold: true }), run(terms)] })); }
  for (const [head, key] of [["Education", "education"], ["Certifications", "certifications"], ["Volunteer Experience", "volunteer"]]) if ((p[key] || []).length) { kids.push(H(head)); p[key].forEach(x => kids.push(P(x))); }
  return new Document({ numbering: { config: [{ reference: "bul", levels: [{ level: 0, format: LevelFormat.BULLET, text: "•", alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 360, hanging: 180 } } } }] }] }, styles: { default: { document: { run: { font: FONT, size: B, color: DARK } } } }, sections: [{ properties: { page: { margin: { top: 720, bottom: 720, left: 1000, right: 1000 } } }, children: kids }] });
}

(async () => {
  if (!url) { log("No URL."); process.exit(1); }
  if (!p_ok()) { log("Fill your profile in Setup first (name + at least one role)."); process.exit(1); }
  function p_ok() { return profile && profile.name && (profile.experience || []).length; }
  log("Reading posting: " + url);
  const jd = await extractJD(url);
  if (!jd || !jd.title) { log("Could not read that posting. Try a direct LinkedIn/Greenhouse/Lever/Ashby/careers URL."); process.exit(2); }
  log(`Role: ${jd.title} @ ${jd.company || "?"}  (${(jd.description || "").length} chars)`);
  const gf = ghostFlags({ title: jd.title, description: jd.description, url, datePosted: jd.datePosted, validThrough: jd.validThrough }, new Date().toISOString().slice(0, 10));
  if (gf.length) log("  Heads-up (legitimacy signals): " + gf.map(f => f[0] + " - " + f[1]).join("; "));
  let summary = null;
  if (KEY && jd.description) { log("Writing a tailored summary from your profile…"); summary = await aiSummary(jd.description, jd.title, jd.company); }
  let experience = profile.experience;
  if (KEY && jd.description && process.env.BULLET_TAILOR !== "0") { log("Tailoring your experience bullets to the posting…"); experience = await tuneBullets(profile.experience, jd.description, jd.title, jd.company); }
  const doc = buildDoc({ ...profile, experience }, { company: jd.company || "Company", position: jd.title, summary });
  const buf = await Packer.toBuffer(doc);
  const clean = s => String(s || "").replace(/[\\/:*?"<>|]/g, " ").replace(/\s+/g, " ").trim();
  const name = `${clean(profile.name)} - ${clean(jd.company || "Company")} - ${clean(jd.title)}`;
  fs.mkdirSync(RESUMES, { recursive: true });
  const docxPath = path.join(RESUMES, name + ".docx");
  fs.writeFileSync(docxPath, buf);
  log("Wrote: " + name + ".docx");
  spawnSync("soffice", ["--headless", "--convert-to", "pdf", "--outdir", RESUMES, docxPath], { timeout: 90000 });
  const hasPdf = fs.existsSync(path.join(RESUMES, name + ".pdf"));
  log(hasPdf ? "Wrote: " + name + ".pdf" : "(PDF skipped — install LibreOffice for PDF export; the .docx is ready.)");
  // verify the delivered PDF is machine-readable (what an ATS actually extracts): two independent parsers
  if (hasPdf) {
    try {
      const { atsParseCheck } = require("./ats_parse_check.js");
      const r = await atsParseCheck(path.join(RESUMES, name + ".pdf"), jd.description || "", profile);
      if (r.skipped) log("  ATS parse check skipped (" + r.skipped + ")");
      else {
        const xp = r.crossParser.available ? (r.crossParser.sectionsAgree && r.crossParser.emailAgree ? ", cross-parser agree" : ", cross-parser DISAGREE (inspect layout)") : "";
        log(`  ATS parse check: ${r.parsePass ? "all pass" : r.parseFailed.length + " issue(s): " + r.parseFailed.join("; ")}${xp}${r.coverage ? ", JD keyword coverage " + r.coverage.score + "%" : ""}`);
      }
    } catch (e) { log("  (ATS parse check error: " + e.message + ")"); }
  }
  // add this hand-picked role to the tracker roster so it shows up there with its resume
  try {
    const TRACKER = process.env.TRACKER_DIR || path.join(ROOT, "workspace", "tracker");
    const firstTrack = (((loadCfg("tracks").tracks) || [])[0] || {}).id || "roles";
    const trk = ((process.argv[2] || "").replace(/[^a-z0-9]/gi, "")) || firstTrack;
    const rf = path.join(TRACKER, "data", trk + "_roster.json"); fs.mkdirSync(path.dirname(rf), { recursive: true });
    let d = { roles: [] }; try { d = JSON.parse(fs.readFileSync(rf, "utf8")); } catch (e) {}
    const key = (url.split("?")[0]) || (jd.company + "|" + jd.title), today = new Date().toISOString().slice(0, 10);
    const roles = (d.roles || []).filter(r => r.key !== key);
    roles.unshift({ key, firstSeen: today, lastSeen: today, isNew: true, fit: null, semantic: null, title: jd.title, company: jd.company || "Company", location: jd.location || "", url, salaryMax: null, src: "on-demand", worktype: "", staff: false, ghost: gf.map(f => f[0]), resumeFile: name + (hasPdf ? ".pdf" : ".docx") });
    fs.writeFileSync(rf, JSON.stringify({ generated: today, roles }, null, 1));
    log("Added to your Tracker (source: on-demand).");
  } catch (e) {}
  log("Done. Review it, then apply yourself.");
})();
