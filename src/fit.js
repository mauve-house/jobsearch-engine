// fit.js - keyword-overlap fit score of a JD against the user's profile (config/profile.json).
// No external deps. (A semantic/embedding score can be layered on later via an optional dependency.)
const STOP = new Set((
 "a an and are as at be by for from has have had in into is it its of on or that the their them they this to was were will with you your we our us i my me he she his her not no but if then so than which who whom whose where when how what why all any can could should would may might must shall do does did done being been am more most other some such only own same too very just also each both few many much per via etc e g i e " +
 "ability able strong excellent proven demonstrated experience experienced years year plus preferred required qualifications responsibilities skills skill work working role position positions company companies team teams across using use used new help support drive driving lead leads leading build building create creating manage managing develop developing including include includes well good great looking seeking join us about who what day full time remote onsite hybrid salary range based equal opportunity benefits"
).split(/\s+/));

function grams(text) {
  const g = {};
  for (const chunk of (text || "").toLowerCase().split(/[^a-z0-9+#/-]+/)) {
    const w = chunk.split(/[\s-]+/).filter(x => x.length >= 2 && !STOP.has(x) && !/^[\d.]+$/.test(x));
    for (let i = 0; i < w.length; i++) { g[w[i]] = (g[w[i]] || 0) + 1; if (i + 1 < w.length) { const b = w[i] + " " + w[i + 1]; g[b] = (g[b] || 0) + 1; } }
  }
  return g;
}
function profileText(p) {
  const parts = [p.name, p.headline, p.summaryFacts];
  (p.experience || []).forEach(e => { parts.push(e.title, e.org); (e.bullets || []).forEach(b => parts.push(b)); });
  Object.values(p.skills || {}).forEach(t => parts.push(t));
  (p.education || []).forEach(e => parts.push(e));
  (p.certifications || []).forEach(e => parts.push(e));
  return parts.filter(Boolean).join(" ");
}
// returns a scorer(jdText) -> 0..100 = % of the JD's meaningful terms the profile covers
function makeScorer(profile) {
  const pg = grams(profileText(profile));
  return jd => { const jg = grams(jd || ""); const keys = Object.keys(jg); if (!keys.length) return 0; let hit = 0; for (const g of keys) if (pg[g]) hit++; return Math.round(100 * hit / keys.length); };
}
module.exports = { grams, profileText, makeScorer };
