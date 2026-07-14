// src/ghost.js - lightweight ghost-job / legitimacy signals for a posting. Generic rubric, no personal data.
// Flags: DEAD (url returned 404/410), STALE-AGE (posted long ago for the level), EXPIRED (validThrough passed),
// AGGREGATOR (reposter domain), STAFFING (body-shop language), TITLE-MISMATCH (entry title, senior years).
// ghostFlags(job, asof?) -> [[code, message], ...]. Draft-only signals; you decide, nothing is auto-dropped.
const AGG = /theladders|ladders\.com|ziprecruiter|glassdoor|talent\.com|jobs2careers|jobrapido|neuvoo|whatjobs|lensa|jooble|jobviewtrack|clickcast|appcast/i;
const STAFFING = /\b(our client|corp[\s-]?to[\s-]?corp|c2c|w2 only|1099|third[\s-]?party|staffing|bench sales|multiple positions|rate:\s*\$|submit (?:your )?(?:resume|profile) to|end client)\b/i;

function daysSince(iso, asof) { if (!iso || !asof) return null; const d = new Date(iso), now = new Date(asof); if (isNaN(d) || isNaN(now)) return null; return Math.round((now - d) / 86400000); }

function ghostFlags(job, asof) {
  const flags = [], title = job.title || "", desc = job.description || job.jd || "", url = job.url || "";
  if (job.status === 404 || job.status === 410 || job.status === 0) flags.push(["DEAD", `URL returned ${job.status || "no response"}`]);
  const senior = /(director|vp|vice president|head of|chief|principal|staff|distinguished)/i.test(title);
  const age = daysSince(job.datePosted, asof);
  if (age != null) { const cap = senior ? 120 : 90; if (age > cap) flags.push(["STALE-AGE", `posted ~${age}d ago (over ${cap}d for this level), possible ghost/backfill`]); }
  if (job.validThrough && asof && new Date(job.validThrough) < new Date(asof)) flags.push(["EXPIRED", `validThrough ${String(job.validThrough).slice(0, 10)} has passed`]);
  if (AGG.test(url)) flags.push(["AGGREGATOR", "reposter/aggregator domain, find the real employer posting"]);
  if (STAFFING.test(desc)) flags.push(["STAFFING", "body-shop / staffing-agency language in the posting"]);
  const entry = /(junior|entry[\s-]?level|associate|new grad|graduate)/i.test(title);
  if (entry && /\b(8|9|1[0-9]|20)\+?\s*years/i.test(desc)) flags.push(["TITLE-MISMATCH", "entry-level title but senior years-of-experience required"]);
  return flags;
}

module.exports = { ghostFlags };
