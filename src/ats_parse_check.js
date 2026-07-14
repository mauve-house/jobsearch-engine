// src/ats_parse_check.js - verify what an ATS actually extracts from a DELIVERED resume PDF.
// Reads the PDF's embedded TEXT LAYER (what a parser sees) and runs:
//   A)  Parseability via `pdftotext -layout` - clean extraction; contact line, role-year anchors, and
//       section order survive. Anchors are derived from YOUR profile.json (no hardcoded person).
//   A2) Cross-parser check: a SECOND independent parser (open-resume style, PDF.js via openresume_parse.js)
//       reads the same PDF position-aware. If the two DISAGREE on section order or fields, that is a real
//       ATS-parse risk pdftotext alone can hide.
//   B)  Keyword coverage vs the JD, abbreviation-aware BOTH ways (so "SDET" matches its full form).
// pdftotext (poppler) required for A/B; pdfjs-dist optional (A2 degrades gracefully if missing).
// Usage (module): const { atsParseCheck } = require("./ats_parse_check.js"); await atsParseCheck(pdf, jdText, profile)
// Usage (CLI):    node src/ats_parse_check.js "<resume.pdf>" ["<jd.txt>"]
const fs = require("fs"), path = require("path"), os = require("os"), crypto = require("crypto"), { spawnSync } = require("child_process");

function findPdftotext() {
  const cand = [process.env.PDFTOTEXT, "pdftotext", "C:/Program Files/Git/mingw64/bin/pdftotext.exe"].filter(Boolean);
  for (const c of cand) { try { const r = spawnSync(c, ["-v"], { encoding: "utf8" }); if (r.status === 0 || (r.stderr || "").includes("pdftotext")) return c; } catch (e) {} }
  return null;
}
function extractText(bin, pdf) {
  const tmp = path.join(os.tmpdir(), `ats_extract_${process.pid}_${crypto.randomBytes(8).toString("hex")}.txt`);
  const r = spawnSync(bin, ["-layout", "-enc", "UTF-8", pdf, tmp], { encoding: "utf8" });
  if (r.status !== 0) throw new Error("pdftotext failed: " + (r.stderr || "").slice(0, 120));
  const t = fs.readFileSync(tmp, "utf8"); try { fs.unlinkSync(tmp); } catch (e) {}
  return t;
}

// section headings the generator emits, in the order it emits them (only those present in the profile)
function expectedSections(p) {
  const s = ["PROFESSIONAL SUMMARY"];
  if ((p.experience || []).length) s.push("PROFESSIONAL EXPERIENCE");
  if (Object.keys(p.skills || {}).length) s.push("SKILLS");
  if ((p.education || []).length) s.push("EDUCATION");
  if ((p.certifications || []).length) s.push("CERTIFICATIONS");
  if ((p.volunteer || []).length) s.push("VOLUNTEER EXPERIENCE");
  return s;
}

const ABBR = [
  ["ci/cd", "continuous integration and continuous delivery"], ["sdlc", "software development life cycle"],
  ["sdet", "software development engineer in test"], ["uat", "user acceptance testing"], ["tdd", "test driven development"],
  ["bdd", "behavior driven development"], ["qa", "quality assurance"], ["qe", "quality engineering"],
  ["ai", "artificial intelligence"], ["ml", "machine learning"], ["llm", "large language model"],
  ["nlp", "natural language processing"], ["rag", "retrieval augmented generation"], ["api", "application programming interface"],
  ["ui", "user interface"], ["saas", "software as a service"], ["kpi", "key performance indicator"],
  ["okr", "objectives and key results"], ["poc", "proof of concept"], ["sla", "service level agreement"],
  ["roi", "return on investment"], ["crm", "customer relationship management"], ["etl", "extract transform load"], ["e2e", "end to end"],
];
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
const hasAbbr = (t, ab) => new RegExp("(^|[^a-z0-9])" + escRe(ab) + "([^a-z0-9]|$)", "i").test(t);
function expandBoth(t) { let out = " " + t + " "; for (const [ab, full] of ABBR) { const a = hasAbbr(out, ab), f = out.includes(full); if (a && !f) out += " " + full; if (f && !a) out += " " + ab; } return out; }
const STOP = new Set(("a an and are as at be by for from has have had in into is it its of on or that the their them they this to was were will with you your we our us i my me not no but if then so than which who all any can could should would may must do does new help support drive lead build create manage develop including well good great looking seeking join about day full time remote onsite hybrid salary range based equal opportunity benefits skills experience years required preferred responsibilities qualifications ability able strong proven").split(/\s+/));
function grams(t) {
  const g = {};
  for (const chunk of (t || "").toLowerCase().split(/[^a-z0-9+#/-]+/)) {
    const w = chunk.split(/[\s-]+/).filter((x) => x.length >= 2 && !STOP.has(x) && !/^[\d.]+$/.test(x));
    for (let i = 0; i < w.length; i++) { g[w[i]] = (g[w[i]] || 0) + 1; if (i + 1 < w.length) { const b = w[i] + " " + w[i + 1]; g[b] = (g[b] || 0) + 1; } }
  }
  return g;
}

async function atsParseCheck(pdf, jdText, profile) {
  profile = profile || {};
  const bin = findPdftotext();
  if (!bin) return { skipped: "pdftotext not found (install poppler-utils, or Git for Windows on Windows)" };
  const text = extractText(bin, pdf), low = text.toLowerCase();

  // A) parseability, anchored to the profile
  const checks = [];
  checks.push(["text extracted (>800 chars)", text.length > 800, `${text.length} chars`]);
  checks.push(["no (cid:NNN) glyph markers", !/\(cid:\d+\)/i.test(text), (text.match(/\(cid:\d+\)/gi) || []).slice(0, 3).join(" ")]);
  checks.push(["no replacement-char runs", (text.match(/�/g) || []).length <= 3, ""]);
  if (profile.email) checks.push([`email present (${profile.email})`, low.includes(profile.email.toLowerCase()), ""]);
  else checks.push(["an email present as text", /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(text), ""]);
  if (profile.phone) { const digits = profile.phone.replace(/\D/g, ""); checks.push(["phone digits present", digits.length >= 7 && text.replace(/\D/g, "").includes(digits.slice(-7)), ""]); }
  if (profile.linkedin) checks.push(["LinkedIn URL text", low.includes(profile.linkedin.toLowerCase().replace(/^https?:\/\//, "").slice(0, 30)), ""]);
  const years = [...new Set((profile.experience || []).flatMap((e) => String(e.dates || "").match(/\b(?:19|20)\d{2}\b/g) || []))].sort();
  if (years.length) {
    const found = years.filter((y) => text.includes(y));
    checks.push([`earliest role year ${years[0]}`, text.includes(years[0]), ""]);
    checks.push([`most recent role year ${years[years.length - 1]}`, text.includes(years[years.length - 1]), ""]);
    checks.push([`role-year anchors present (${found.length}/${years.length})`, found.length >= Math.min(2, years.length), `found ${found.join(",")}`]);
  }
  const SECTIONS = expectedSections(profile);
  const posOf = (s) => { const m = text.match(new RegExp("^\\s*" + escRe(s) + "\\s*$", "m")); return m ? m.index : -1; };
  const present = SECTIONS.map((s) => ({ s, i: posOf(s) })).filter((p) => p.i >= 0);
  const missing = SECTIONS.filter((s) => posOf(s) < 0);
  const ordered = present.every((p, k) => k === 0 || p.i > present[k - 1].i);
  checks.push([`all ${SECTIONS.length} sections present`, missing.length === 0, missing.length ? "missing: " + missing.join(", ") : ""]);
  checks.push(["sections in reading order", ordered, ordered ? "" : "interleaved/scrambled"]);
  const parseFailed = checks.filter((c) => !c[1]).map((c) => c[0]);

  // A2) cross-parser
  let crossParser = { available: false };
  try {
    const { parsePdf } = require("./openresume_parse.js");
    const r = await parsePdf(pdf);
    const orSecs = r.sections.map((s) => s.toUpperCase());
    const ptSecs = present.map((p) => p.s.toUpperCase());
    const sectionsAgree = ptSecs.join(">") === orSecs.join(">");
    const emailAgree = profile.email ? (!!r.email && r.email.toLowerCase() === profile.email.toLowerCase()) : true;
    crossParser = { available: true, pages: r.pages, lines: r.lines.length, pdfjsSections: orSecs, sectionsAgree, emailAgree, phoneSurvives: !!r.phone };
  } catch (e) { crossParser = { available: false, note: (e.message || "").slice(0, 100) }; }

  // B) keyword coverage vs JD (abbreviation-aware)
  let coverage = null;
  if (jdText && jdText.trim()) {
    const jd = grams(jdText);
    const resume = expandBoth(low).replace(/[^a-z0-9+#/ -]/g, " ").replace(/\s+/g, " ");
    let total = 0, match = 0; const miss = [];
    for (const [term, freq] of Object.entries(jd)) {
      if (term.length < 3) continue;
      const w = Math.min(freq, 5) + (term.includes(" ") ? 2 : 0) + (term.length > 10 ? 1 : 0);
      total += w;
      if (resume.includes(" " + term) || resume.includes(term + " ")) match += w; else miss.push([term, w]);
    }
    miss.sort((a, b) => b[1] - a[1]);
    coverage = { score: total ? Math.round(100 * match / total) : 0, topMissing: miss.slice(0, 15).map((m) => m[0]) };
  }
  return { parsePass: parseFailed.length === 0, parseFailed, checks, crossParser, coverage };
}

module.exports = { atsParseCheck };

// CLI
if (require.main === module) {
  (async () => {
    const pdf = process.argv[2], jdFile = process.argv[3];
    if (!pdf || !fs.existsSync(pdf)) { console.error("usage: node src/ats_parse_check.js <resume.pdf> [jd.txt]"); process.exit(1); }
    const CFGDIR = process.env.CFG_DIR || path.join(__dirname, "..", "config", "user");
    let profile = {}; for (const f of [path.join(CFGDIR, "profile.json"), path.join(__dirname, "..", "config", "profile.sample.json")]) { try { profile = JSON.parse(fs.readFileSync(f, "utf8")); break; } catch (e) {} }
    const jdText = jdFile && fs.existsSync(jdFile) ? fs.readFileSync(jdFile, "utf8") : "";
    const r = await atsParseCheck(pdf, jdText, profile);
    if (r.skipped) { console.log("ATS parse check skipped: " + r.skipped); process.exit(3); }
    console.log(`ATS PARSE CHECK  |  ${path.basename(pdf)}`);
    console.log("=".repeat(64));
    for (const [name, ok, note] of r.checks) console.log(`  ${ok ? "PASS" : "FAIL"}  ${name}${note ? "   (" + note + ")" : ""}`);
    console.log(`  => ${r.parsePass ? "ALL PASS" : r.parseFailed.length + " FAILED"}`);
    if (r.crossParser.available) { console.log(`\n  cross-parser: ${r.crossParser.sectionsAgree ? "PASS" : "FAIL"} sections agree; ${r.crossParser.emailAgree ? "PASS" : "FAIL"} email survives both`); }
    else console.log(`\n  cross-parser: skipped (${r.crossParser.note || "pdfjs-dist not installed"})`);
    if (r.coverage) console.log(`\n  keyword coverage vs JD: ${r.coverage.score}%  |  top missing: ${r.coverage.topMissing.join(", ") || "(none)"}`);
  })();
}
