// Reliable LinkedIn job pull via the guest "seeMoreJobPostings" endpoint.
// Paginates by start+=10 (page size is 10), stops on empty page or HTTP 400,
// sleeps between calls to avoid 429. No login. Public data.
//
// Usage:
//   node linkedin_pull.js '<configJson>'
//   config = { keywords, geoId?, f_WT?, f_TPR?, label?, maxStart?, sleepMs? }
// Prints JSON array of {title, company, location, url, id} to stdout (deduped by id).

const cfg = JSON.parse(process.argv[2] || "{}");
const KEYWORDS = cfg.keywords || "";
const GEO = cfg.geoId || "";
const FWT = cfg.f_WT || "";
const FSB2 = cfg.f_SB2 || "";   // salary band: 6 = $140k+, 7 = $160k+, etc. (only jobs WITH posted salary)
const FTPR = cfg.f_TPR || "r86400";
const MAXSTART = cfg.maxStart != null ? cfg.maxStart : 990;
const SLEEP = cfg.sleepMs != null ? cfg.sleepMs : 4000;
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

function buildUrl(start) {
  const p = new URLSearchParams();
  p.set("keywords", KEYWORDS);
  if (GEO) p.set("geoId", GEO);
  if (FWT) p.set("f_WT", FWT);
  if (FSB2) p.set("f_SB2", FSB2);
  if (FTPR) p.set("f_TPR", FTPR);
  p.set("start", String(start));
  return "https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search?" + p.toString();
}

function decode(s) {
  return (s || "").replace(/&amp;/g, "&").replace(/&#x27;/g, "'").replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").trim();
}

function parseCards(html) {
  const out = [];
  const blocks = html.split(/<li>/i).slice(1);
  for (const b of blocks) {
    const title = (b.match(/base-search-card__title"[^>]*>([\s\S]*?)<\//i) || [])[1];
    const company = (b.match(/base-search-card__subtitle"[^>]*>\s*(?:<a[^>]*>)?([\s\S]*?)<\//i) || [])[1];
    const loc = (b.match(/job-search-card__location"[^>]*>([\s\S]*?)<\//i) || [])[1];
    let url = (b.match(/base-card__full-link"[^>]*href="([^"]+)"/i) || [])[1]
           || (b.match(/href="(https:\/\/www\.linkedin\.com\/jobs\/view\/[^"]+)"/i) || [])[1] || "";
    url = url.split("?")[0];
    const id = (url.match(/(\d{6,})/) || [])[1] || "";
    if (title) out.push({ title: decode(title), company: decode(company), location: decode(loc), url, id });
  }
  return out;
}

(async () => {
  const seen = new Set();
  const results = [];
  let pages = 0, empties = 0;
  for (let start = 0; start <= MAXSTART; start += 10) {
    let res;
    try { res = await fetch(buildUrl(start), { headers: { "User-Agent": UA, "Accept": "text/html" } }); }
    catch (e) { process.stderr.write(`fetch error at start=${start}: ${e.message}\n`); break; }
    if (res.status === 400) { process.stderr.write(`HTTP 400 at start=${start} (end)\n`); break; }
    if (res.status === 429) { process.stderr.write(`HTTP 429 at start=${start}, backing off 30s\n`); await sleep(30000); continue; }
    if (!res.ok) { process.stderr.write(`HTTP ${res.status} at start=${start}\n`); break; }
    const html = await res.text();
    const cards = parseCards(html);
    pages++;
    if (cards.length === 0) { empties++; if (empties >= 2) { process.stderr.write(`empty at start=${start} (end)\n`); break; } }
    else empties = 0;
    for (const c of cards) { const k = c.id || (c.title + "|" + c.company); if (!seen.has(k)) { seen.add(k); results.push(c); } }
    if (start < MAXSTART) await sleep(SLEEP);
  }
  let filtered = results;
  if (cfg.titleIncludeRe || cfg.titleExcludeRe) {
    const inc = cfg.titleIncludeRe ? new RegExp(cfg.titleIncludeRe, "i") : null;
    const exc = cfg.titleExcludeRe ? new RegExp(cfg.titleExcludeRe, "i") : null;
    filtered = results.filter(j => (!inc || inc.test(j.title)) && (!exc || !exc.test(j.title)));
  }
  process.stderr.write(`[${cfg.label || "pull"}] pages=${pages} unique=${results.length} kept=${filtered.length}\n`);
  process.stdout.write(JSON.stringify(filtered, null, 2));
})();
