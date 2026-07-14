// src/run.js <trackId> - REAL config-driven search for one track.
// Pull (LinkedIn guest + ~150 ATS boards) -> title-filter from tracks.json -> read each JD ->
// score fit vs config/profile.json -> location/salary gates -> ranked roster to <tracker>/data/<id>_roster.json.
// Draft-only. Env from the app: TRACKER_DIR, CFG_DIR. Window override: WINDOW=rSECONDS.
const fs = require("fs"), path = require("path"), { spawnSync } = require("child_process");
const ROOT = path.join(__dirname, "..");
const CFGDIR = process.env.CFG_DIR || path.join(ROOT, "config", "user");
const pathsCfg = (() => { try { return JSON.parse(fs.readFileSync(path.join(CFGDIR, "paths.json"), "utf8")); } catch (e) { return {}; } })(); // so CLI/cron runs honor the folders you picked in Setup
const TRACKER = process.env.TRACKER_DIR || pathsCfg.tracker || path.join(ROOT, "workspace", "tracker");
const LIB = require("./sources.js");
const { makeScorer, profileText } = require("./fit.js");
const { ghostFlags } = require("./ghost.js");
const log = m => console.log(m);
const trackId = (process.argv[2] || "").replace(/[^a-z0-9]/gi, "");
const loadCfg = n => { for (const f of [path.join(CFGDIR, n + ".json"), path.join(ROOT, "config", n + ".sample.json")]) { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch (e) {} } return {}; };

// per-track base: config/user/profile.<track>.json overrides the default profile.json for this track's fit scoring
const profile = (trackId && loadCfg("profile." + trackId).name) ? loadCfg("profile." + trackId) : loadCfg("profile");
const tracks = loadCfg("tracks");
const t = (tracks.tracks || []).find(x => x.id === trackId);
if (!t) { log("Track not found: " + trackId + ". Add it in Setup."); process.exit(1); }
const loc = tracks.location || {};
const scorer = makeScorer(profile);
const incRe = t.titleInclude ? new RegExp(t.titleInclude, "i") : null;
const excRe = t.titleExclude ? new RegExp(t.titleExclude, "i") : null;
// seniority ceiling: drop titles ABOVE the level the user selected (any=no cap)
const CEIL = { lead: /\b(manager|director|vp|vice president|head of|chief|principal)\b/i, manager: /\b(senior manager|sr\.? manager|director|vp|vice president|head of|chief|svp|evp)\b/i, "senior manager": /\b(director|vp|vice president|head of|chief|svp|evp)\b/i, director: /\b(vp|vice president|svp|evp|chief|cto|ceo|coo)\b/i };
const ceilRe = CEIL[String(t.levelCeiling || "").toLowerCase()] || null;
const metroRe = (loc.metroKeywords && loc.metroKeywords.length) ? new RegExp(loc.metroKeywords.join("|"), "i") : null;
const FOREIGN = /(india|united kingdom|\buk\b|canada|ontario|toronto|europe|german|poland|krak|warsaw|brazil|s[aã]o paulo|mexic|philippines|manila|singapore|australia|ireland|dublin|spain|portugal|romania|ukrain|argentin|colombia|\beu\b|emea|apac|latam)/i;
const isRemote = j => /\bremote\b|work from home|\bwfh\b|telecommut|fully remote|work from anywhere|100% remote|anywhere in the us|us.based remote/i.test(j.location || "") || /^\s*(united states|usa?|u\.?s\.?|remote)\s*$/i.test((j.location || "").trim());
const inGeo = j => { if (loc.excludeForeign !== false && FOREIGN.test(j.location || "")) return false; if (metroRe && metroRe.test(j.location || "")) return true; if (loc.remoteOk !== false && isRemote(j)) return true; return !metroRe && loc.remoteOk === false ? true : false; };
const worktype = j => { const s = (j.location || "") + " " + (j.jd || ""); return /hybrid/i.test(s) ? "Hybrid" : (isRemote(j) ? "Remote" : "Onsite"); };

(async () => {
  log(`Track "${t.label || trackId}" — keywords: ${(t.keywords || []).join(", ") || "(none set)"}`);
  // optional local semantic fit (embeddings) to complement keyword fit; needs @xenova/transformers.
  // On = default when installed; SEMANTIC=0 forces keyword-only. First run downloads a small local model.
  let semanticFit = null; const pText = profileText(profile);
  if (process.env.SEMANTIC !== "0") { try { ({ semanticFit } = await import("./semantic_fit.mjs")); log("Semantic fit on (local embeddings blend with keyword)."); } catch (e) { log("Semantic fit off (install @xenova/transformers to enable); using keyword fit."); } }
  // 1) LinkedIn
  const kw = '(' + (t.keywords || []).map(k => '"' + k + '"').join(" OR ") + ')';
  const cfg = { keywords: kw, geoId: "103644278", f_TPR: process.env.WINDOW || "r86400", sleepMs: 2400, label: t.id, titleIncludeRe: t.titleInclude || undefined, titleExcludeRe: t.titleExclude || undefined };
  let li = [];
  try { const r = spawnSync("node", [path.join(__dirname, "linkedin.js"), JSON.stringify(cfg)], { encoding: "utf8", maxBuffer: 128 * 1024 * 1024, timeout: 360000 }); li = JSON.parse(r.stdout || "[]"); if (r.error) log("LinkedIn pull: " + r.error.message); } catch (e) { log("LinkedIn pull failed: " + e.message); }
  log(`Found ${li.length} on LinkedIn`);
  // 2) non-LinkedIn boards (Greenhouse/Lever/Ashby/RemoteOK/Jobicy free; Adzuna/Careerjet if keys set)
  let boards = [];
  try { boards = await LIB.fetchNonLinkedIn({ adzunaTerms: t.keywords || [], careerjetTerms: t.keywords || [], workdaySearch: (t.keywords || [""])[0] || "", workdayTitleRe: incRe, titleFilter: incRe }); } catch (e) {}
  log(`Found ${boards.length} on job boards`);
  // 3) merge + title filter + dedup
  const seen = new Set(), pool = [];
  for (const j of li.map(x => ({ ...x, src: "LinkedIn" })).concat(boards)) {
    if (!j.title) continue;
    if (incRe && !incRe.test(j.title)) continue;
    if (excRe && excRe.test(j.title)) continue;
    if (ceilRe && ceilRe.test(j.title)) continue;
    const k = (j.company + "|" + j.title).toLowerCase().replace(/[^a-z0-9|]/g, "");
    if (seen.has(k)) continue; seen.add(k); pool.push(j);
  }
  log(`${pool.length} match your titles — reading each posting…`);
  // 4) read JDs in parallel (capped) so a broad track is not painfully slow, then gate + fit
  async function mapPool(items, fn, conc = 6) { const out = new Array(items.length); let i = 0; await Promise.all(Array.from({ length: conc }, async () => { while (i < items.length) { const k = i++; try { out[k] = await fn(items[k]); } catch (e) { out[k] = null; } } })); return out; }
  let done = 0;
  const withText = await mapPool(pool, async j => { let text = j.desc || ""; if (!text && j.id && j.src === "LinkedIn") text = (await LIB.fetchLinkedInJD(j.id)) || ""; if (++done % 50 === 0) log(`  reading… ${done} of ${pool.length}`); return { j, text }; }, 6);
  const kept = [];
  for (const r of withText) {
    if (!r || !r.text) continue;
    const lc = r.text.toLowerCase();
    const salaryMax = LIB.parseSalJD(lc);
    if (t.salaryFloor && salaryMax && salaryMax < t.salaryFloor) continue;
    const jj = { ...r.j, jd: lc.slice(0, 6000), salaryMax, staff: LIB.isStaff(r.j.company, lc) };
    if (!inGeo(jj)) continue;
    const kfit = scorer(lc);
    jj.fit = kfit;
    if (semanticFit) { try { const s = await semanticFit(r.text.slice(0, 8000), pText); jj.semantic = s.score; jj.fit = Math.round(0.6 * s.score + 0.4 * kfit); } catch (e) { semanticFit = null; log("Semantic fit disabled mid-run (" + (e.message || e) + "); keyword only from here."); } }
    jj.ghost = ghostFlags(jj).map(f => f[0]);
    kept.push(jj);
  }
  log(`${kept.length} pass your location and salary filters`);
  // 5) rank + MERGE into an accumulating roster (history across runs: firstSeen/lastSeen, new-badge)
  kept.sort((a, b) => (b.fit || 0) - (a.fit || 0));
  const today = new Date().toISOString().slice(0, 10);
  const N = t.topN || 20;
  const direct = kept.filter(j => !j.staff), staffing = kept.filter(j => j.staff);
  const chosen = direct.slice(0, N).concat(staffing.slice(0, N));
  const keyOf = j => (j.url ? String(j.url).split("?")[0] : "") || (j.company + "|" + j.title);
  const rosterFile = path.join(TRACKER, "data", trackId + "_roster.json");
  const prev = {}; try { (JSON.parse(fs.readFileSync(rosterFile, "utf8")).roles || []).forEach(r => { prev[r.key] = r; prev[r.key].isNew = false; }); } catch (e) {}
  for (const j of chosen) { const k = keyOf(j), existed = k in prev, was = prev[k] || {}; prev[k] = { ...was, key: k, firstSeen: was.firstSeen || today, lastSeen: today, isNew: !existed, fit: j.fit, semantic: j.semantic != null ? j.semantic : null, title: j.title, company: j.company, location: j.location, url: j.url, salaryMax: j.salaryMax || null, src: (j.src || "").split(":")[0], worktype: worktype(j), staff: !!j.staff, ghost: j.ghost || [] }; }
  // drop stale roles not seen in 45 days, but KEEP anything you acted on (starred/applied/hidden) or generated a resume for
  let status = {}; try { status = JSON.parse(fs.readFileSync(path.join(TRACKER, "status.json"), "utf8")); } catch (e) {}
  const cutoff = new Date(Date.now() - 45 * 86400000).toISOString().slice(0, 10);
  for (const k in prev) if (prev[k].lastSeen && prev[k].lastSeen < cutoff && !status[k] && !prev[k].resumeFile) delete prev[k];
  const roles = Object.values(prev).sort((a, b) => (b.fit || 0) - (a.fit || 0));
  fs.mkdirSync(path.join(TRACKER, "data"), { recursive: true });
  fs.writeFileSync(rosterFile, JSON.stringify({ generated: today, roles }, null, 1));
  log(`This run: ${chosen.length} roles (${direct.length} direct, ${staffing.length} staffing). Roster now ${roles.length} total (history kept). Open the Tracker tab.`);
})();
