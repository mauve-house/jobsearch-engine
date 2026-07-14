// minimal smoke test — `npm test`. No network. Exits non-zero on failure.
const assert = require("assert"), fs = require("fs"), path = require("path");
const { makeScorer, profileText } = require("../src/fit.js");
let fails = 0;
const t = (n, fn) => { try { fn(); console.log("ok   " + n); } catch (e) { console.log("FAIL " + n + ": " + e.message); fails++; } };

t("fit ranks a relevant JD higher than an irrelevant one", () => {
  const s = makeScorer({ headline: "Software Engineer", skills: { x: "javascript node react api sql" } });
  assert(s("javascript node react api backend developer") > s("registered nurse clinical patient bedside care"));
});
t("profileText includes skills terms", () => assert(profileText({ skills: { Lang: "Python" } }).includes("Python")));
t("config samples are valid JSON with expected shape", () => {
  const pr = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "config", "profile.sample.json"), "utf8"));
  const tr = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "config", "tracks.sample.json"), "utf8"));
  assert(pr.name && Array.isArray(pr.experience), "profile shape");
  assert(Array.isArray(tr.tracks) && tr.tracks[0].keywords, "tracks shape");
});
t("sources exports its fetchers", () => { const s = require("../src/sources.js"); assert(typeof s.fetchNonLinkedIn === "function" && typeof s.fetchLinkedInJD === "function" && typeof s.isStaff === "function"); });
t("all pipeline files present", () => { for (const f of ["run.js", "generate.js", "linkedin.js", "sources.js", "fit.js", "ghost.js", "digest.js", "ats_parse_check.js", "openresume_parse.js", "semantic_fit.mjs"]) assert(fs.existsSync(path.join(__dirname, "..", "src", f)), f + " missing"); });
t("ghost rubric flags aggregator/staffing/title-mismatch and clears clean roles", () => {
  const { ghostFlags } = require("../src/ghost.js");
  const codes = j => ghostFlags(j).map(f => f[0]);
  assert(codes({ title: "QA Engineer", url: "https://ziprecruiter.com/x", description: "our client, c2c only" }).includes("AGGREGATOR"));
  assert(codes({ title: "Junior Developer", description: "requires 12+ years experience" }).includes("TITLE-MISMATCH"));
  assert(codes({ title: "Software Engineer", url: "https://boards.greenhouse.io/x", description: "build things" }).length === 0);
});
t("digest builds an HTML table", () => { const { buildHtml } = require("../src/digest.js"); assert(/<table/.test(buildHtml(null).html)); });

console.log(fails ? ("\n" + fails + " test(s) FAILED") : "\nall smoke tests passed");
process.exit(fails ? 1 : 0);
