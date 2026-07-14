// sources_lib.js - shared, track-agnostic source fetchers for the merged QE/SEM tracks.
// - fetchLinkedInJD(id): pull one LinkedIn JD's text via the guest endpoint (for content classification).
// - fetchNonLinkedIn(opts): hit ~150 ATS boards (Greenhouse/Lever/Ashby) + RemoteOK/Jobicy/Adzuna/
//   Careerjet/Workday and return RAW jobs {title, company, location, url, desc, src, salaryMax}.
//   No title filtering here - the caller (track_qe.js / track_sem.js) applies its own scope regex.
// Extracted verbatim from the battle-tested other_sources.js so behavior matches the old non-LinkedIn track.
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

const GREENHOUSE = ["stripe","coinbase","gitlab","robinhood","datadog","databricks","brex","plaid","airtable","asana","dropbox","instacart","doordash","affirm","chime","gusto","samsara","benchling","flexport","ramp","twilio","cloudflare","discord","reddit","pinterest","lyft","sofi","marqeta","nerdwallet","betterment","etsy","peloton","hims","cedar","toasttab","squarespace","wayfair","opendoor","circle","fireblocks","chainalysis","gemini","confluent","elastic","vercel","retool","figma","airbyte","huggingface","cohere","rippling","deel","lattice","checkr","persona","mercury","moderntreasury","faire","calendly","miro","grammarly","postman","hashicorp","snyk","sentry","launchdarkly","pagerduty","newrelic","amplitude","webflow","zapier","vimeo","eventbrite","thumbtack","turo","carta","addepar","unity","roblox","patreon","coursera","duolingo","chegg","remitly","wise","betterup","lyrahealth","devoted","clover","matterport","scaleai","weightsbiases","dbtlabs","temporal","cockroachlabs","starburst","imply"];
const GREENHOUSE2 = ["lemonade","oscarhealth","talkspace","hingehealth","includedhealth","transcarent","datavant","komodohealth","tempus","flatironhealth","coherehealth","cityblockhealth","commure","machinify","justworks","wealthsimple","alloy","socure","middesk","sardine","fanatics","stockx","whatnot","loop","project44","pilot","column","unit","puzzle","metropolis","cribl","grafanalabs","sumologic","tenable","rapid7","arcticwolf","abnormalsecurity","huntress","cyberark","veracode"];
const LEVER = ["voltus","brex","plaid","attentive","ro","gopuff","verkada","epam","globant","ust","mphasis"];
const ASHBY = ["ramp","vanta","watershed","linear","mintlify","baseten","modal","runwayml","clay","openstore","ashby","posthog","hightouch"];
const WORKDAY = [
  { h: "travelers.wd5.myworkdayjobs.com", t: "travelers", s: "External" },
  { h: "allstate.wd5.myworkdayjobs.com", t: "allstate", s: "allstate_Careers" },
  { h: "broadridge.wd5.myworkdayjobs.com", t: "broadridge", s: "Careers" },
  { h: "centene.wd5.myworkdayjobs.com", t: "centene", s: "centene_External" }
];

const strip = s => (s || "").replace(/<[^>]+>/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").replace(/&[a-z#0-9]+;/gi, " ").replace(/\s+/g, " ");
const parseSal = s => { if (s == null) return null; const nums = (String(s).replace(/,/g, "").match(/\d{2,7}(?:\.\d+)?/g) || []).map(Number); if (!nums.length) return null; let m = Math.max(...nums); if (/hour|\/\s*hr|hourly/i.test(String(s))) m = m * 2080; return m >= 1000 ? Math.round(m) : null; };
// pull the top salary out of a full JD body (matches jd_classify.js parseSalJD)
function parseSalJD(t) {
  const ms = ((t || "").match(/\$\s?\d[\d,]*(?:\.\d+)?\s*k?\b(?:\s*\/?\s*(?:hr|hour))?/gi) || []);
  let max = 0, hourly = false;
  for (const m of ms) { let n = parseFloat(m.replace(/[^0-9.]/g, "")); if (/\dk\b/i.test(m)) n *= 1000; if (n > max) { max = n; hourly = /\/?\s*(hr|hour)/i.test(m); } }
  if (hourly && max < 2000) max *= 2080;
  return max >= 40000 ? Math.round(max) : null;
}
function scoreList(text, list) { let s = 0; const hits = []; for (const [w, wt] of list) { if (new RegExp(w, "i").test(text)) { s += wt; hits.push(w.replace(/\\b/g, "").replace(/\\\./g, ".")); } } return { s, hits }; }

async function getJSON(url) { try { const r = await fetch(url, { headers: { "User-Agent": UA, "Accept": "application/json" } }); if (!r.ok) return null; return await r.json(); } catch (e) { return null; } }

// LinkedIn guest JD text (lowercased, stripped) - same as jd_classify.js fetchJD
async function fetchLinkedInJD(id) {
  for (let a = 0; a < 3; a++) {
    try {
      const r = await fetch("https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/" + id, { headers: { "User-Agent": UA, "Accept": "text/html" } });
      if (r.status === 429) { await new Promise(z => setTimeout(z, 4000)); continue; }
      if (!r.ok) return null;
      return strip(await r.text()).replace(/&[a-z#0-9]+;/gi, " ").toLowerCase();
    } catch (e) { await new Promise(z => setTimeout(z, 1500)); }
  }
  return null;
}

async function greenhouse(t) { const j = await getJSON(`https://boards-api.greenhouse.io/v1/boards/${t}/jobs?content=true`); if (!j || !j.jobs) return []; return j.jobs.map(x => ({ title: x.title, company: t, location: (x.location && x.location.name) || "", url: x.absolute_url, desc: strip(x.content), src: "GH:" + t })); }
async function lever(c) { const j = await getJSON(`https://api.lever.co/v0/postings/${c}?mode=json`); if (!Array.isArray(j)) return []; return j.map(x => ({ title: x.text, company: c, location: (x.categories && x.categories.location) || "", url: x.hostedUrl, desc: strip(x.descriptionPlain || x.description), src: "Lever:" + c })); }
async function ashby(o) { const j = await getJSON(`https://api.ashbyhq.com/posting-api/job-board/${o}`); if (!j || !j.jobs) return []; return j.jobs.map(x => ({ title: x.title, company: o, location: x.location || (x.address && x.address.postalAddress && x.address.postalAddress.addressLocality) || "", url: x.jobUrl || x.applyUrl, desc: strip(x.descriptionPlain || x.descriptionHtml), src: "Ashby:" + o })); }
async function remoteok() { const j = await getJSON("https://remoteok.com/api"); if (!Array.isArray(j)) return []; return j.filter(x => x && x.position).map(x => ({ title: x.position, company: x.company, location: x.location || "Remote", url: x.url, desc: strip(x.description) + " " + (x.tags || []).join(" "), src: "RemoteOK" })); }
async function jobicy() { const j = await getJSON("https://jobicy.com/api/v2/remote-jobs?count=100&industry=dev"); if (!j || !j.jobs) return []; return j.jobs.map(x => ({ title: x.jobTitle, company: x.companyName, location: (x.jobGeo || "Remote"), url: x.url, desc: strip(x.jobExcerpt) + " " + (x.jobIndustry || []).join(" "), src: "Jobicy" })); }
async function adzuna(terms) {
  const id = process.env.ADZUNA_ID, key = process.env.ADZUNA_KEY; if (!id || !key) return [];
  const out = [];
  for (const w of terms) {
    for (let p = 1; p <= 2; p++) {
      const j = await getJSON(`https://api.adzuna.com/v1/api/jobs/us/search/${p}?app_id=${id}&app_key=${key}&results_per_page=50&what=${encodeURIComponent(w)}&content-type=application/json`);
      if (!j || !j.results) break;
      for (const x of j.results) out.push({ title: x.title, company: x.company && x.company.display_name, location: x.location && x.location.display_name, url: x.redirect_url, desc: strip(x.description), salaryMax: x.salary_max || null, src: "Adzuna" });
      await new Promise(r => setTimeout(r, 300));
      if (j.results.length < 50) break;
    }
  }
  return out;
}
async function careerjet(terms) {
  const key = process.env.CAREERJET_KEY; if (!key) return [];
  const auth = "Basic " + Buffer.from(key + ":").toString("base64");
  const ref = process.env.CAREERJET_REFERER || "http://localhost";
  const out = [];
  for (const kw of terms) {
    const u = `https://search.api.careerjet.net/v4/query?locale_code=en_US&user_ip=${process.env.CAREERJET_IP || "203.0.113.1"}&user_agent=${encodeURIComponent(UA)}&keywords=${encodeURIComponent(kw)}&location=United%20States&pagesize=50&page=1&sort=date`;
    let j = null; try { const r = await fetch(u, { headers: { Authorization: auth, Referer: ref, "User-Agent": UA } }); if (r.ok) j = await r.json(); } catch (e) {}
    for (const x of (j && j.jobs) || []) out.push({ title: x.title, company: x.company, location: x.locations, url: x.url, desc: strip(x.description), salaryMax: x.salary_max || parseSal(x.salary), src: "Careerjet" });
    await new Promise(r => setTimeout(r, 400));
  }
  return out;
}
async function workdayOne(ep, searchText, titleRe) {
  const out = [];
  try {
    const r = await fetch(`https://${ep.h}/wday/cxs/${ep.t}/${ep.s}/jobs`, { method: "POST", headers: { "Content-Type": "application/json", "User-Agent": UA }, body: JSON.stringify({ appliedFacets: {}, limit: 20, offset: 0, searchText }) });
    if (!r.ok) return [];
    const j = await r.json();
    for (const p of (j.jobPostings || [])) {
      if (titleRe && !titleRe.test(p.title)) continue;          // pre-filter by title to limit detail fetches
      let desc = p.title + " " + ((p.bulletFields || []).join(" "));
      try { const d = await fetch(`https://${ep.h}/wday/cxs/${ep.t}/${ep.s}${p.externalPath}`, { headers: { "User-Agent": UA } }); if (d.ok) { const dj = await d.json(); desc += " " + strip(dj.jobPostingInfo && dj.jobPostingInfo.jobDescription); } } catch (e) {}
      out.push({ title: p.title, company: ep.t, location: p.locationsText || "", url: `https://${ep.h}/${ep.s}${p.externalPath}`, desc, src: "Workday:" + ep.t });
      await new Promise(z => setTimeout(z, 200));
    }
  } catch (e) {}
  return out;
}
async function workday(searchText, titleRe) { const out = []; for (const ep of WORKDAY) out.push(...await workdayOne(ep, searchText, titleRe)); return out; }

// staffing / body-shop detector (from other_sources.js) - not a drop, used to SEPARATE direct employers
// from recruiter/contract shops so the top-by-fit list surfaces real employers first.
const KNOWN_STAFF = /(insight global|cognizant|infosys|\btcs\b|wipro|\bhcl\b|capgemini|ltimindtree|mphasis|virtusa|sutherland|happiest minds|\bkbts\b|\bmenzo\b|pull skill|care it|cliff services|two95|photon|zolon|mastech|brooksource|kforce|teksystems|robert half|randstad|adecco|collabera|ntt data|genpact|diverse lynx|nityo|net2source|vdart|compunnel|mindlance|judge group|nesco|aditi|apidel|intellectt|sereno|smart it|stellent|cybertec|softpath|softhq|\bkani\b|sunplus|empower professionals|tanisha|suncap|w3global|sysmind|\bs3\b|international information technology|first soft|rivago|optima global|intone|hrize|universal technologies|tilted circle|\binfotech\b|global solutions|infotech inc)/i;
const STAFF_JD = /(corp to corp|\bc2c\b|\bw2\b|\b1099\b|right to represent|visa transfer|our client|end client|client is|\/\s*hr\b|per hour|hourly rate|contract (role|position|to hire|opportunity)|long term contract|client experience|implementation partner)/i;
const isStaff = (company, jd) => KNOWN_STAFF.test(company || "") || STAFF_JD.test(jd || "");

async function pool(items, fn, n = 8) { const out = []; let i = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const k = i++; try { out.push(...await fn(items[k])); } catch (e) {} } })); return out; }

// Fetch every non-LinkedIn source. opts: {adzunaTerms, careerjetTerms, workdaySearch, workdayTitleRe}
async function fetchNonLinkedIn(opts = {}) {
  const adzunaTerms = opts.adzunaTerms || [];
  const careerjetTerms = opts.careerjetTerms || [];
  const workdaySearch = opts.workdaySearch || "quality";
  // title filter applied EARLY (as each source returns) so we don't hold thousands of unrelated
  // full job descriptions in memory - big RAM saver on a broad pull.
  const tf = opts.titleFilter; const keep = a => tf ? a.filter(x => x && x.title && tf.test(x.title)) : a;
  let raw = [];
  raw = raw.concat(keep(await pool(GREENHOUSE.concat(GREENHOUSE2), greenhouse, 10)));
  raw = raw.concat(keep(await pool(LEVER, lever, 8)));
  raw = raw.concat(keep(await pool(ASHBY, ashby, 8)));
  for (const f of [remoteok, jobicy]) { try { raw = raw.concat(keep(await f())); } catch (e) {} }
  try { raw = raw.concat(keep(await adzuna(adzunaTerms))); } catch (e) {}
  try { raw = raw.concat(keep(await careerjet(careerjetTerms))); } catch (e) {}
  try { raw = raw.concat(keep(await workday(workdaySearch, opts.workdayTitleRe))); } catch (e) {}
  return raw;
}

module.exports = { UA, strip, parseSal, parseSalJD, scoreList, getJSON, fetchLinkedInJD, fetchNonLinkedIn, isStaff, KNOWN_STAFF, STAFF_JD };
