// src/semantic_fit.mjs - semantic candidate<->JD fit via a LOCAL embedding model (no API, no spend),
// to COMPLEMENT the keyword-overlap score. A semantic signal ranks better than pure lexical matching,
// but keyword still matters (real ATS use it), so the pipeline blends BOTH. This is the semantic half.
//
// Embeds your profile text and the JD with a small local sentence-transformer (all-MiniLM-L6-v2) and
// returns cosine similarity + a 0-100 score. Inference runs on your machine; your profile and JD text
// never leave it. The model weights (~25MB) download once from the Hugging Face CDN on first use.
// Optional: needs `@xenova/transformers`. If it is not installed, the caller falls back to keyword-only.
// Usage (module): import { semanticFit } from "./semantic_fit.mjs"; await semanticFit(jdText, profileText)
import { pipeline } from "@xenova/transformers";

let _extractor = null;
async function extractor() { if (!_extractor) _extractor = await pipeline("feature-extraction", "Xenova/all-MiniLM-L6-v2"); return _extractor; }

// MiniLM truncates ~256 tokens; embed in ~180-word chunks and mean-pool so long JDs/profiles are represented.
async function embed(text) {
  const ex = await extractor();
  const words = String(text || "").replace(/\s+/g, " ").trim().split(" ");
  const chunks = [];
  for (let i = 0; i < words.length; i += 180) chunks.push(words.slice(i, i + 180).join(" "));
  if (!chunks.length) chunks.push("");
  const vecs = [];
  for (const c of chunks) { const o = await ex(c, { pooling: "mean", normalize: true }); vecs.push(Array.from(o.data)); }
  const dim = vecs[0].length, mean = new Array(dim).fill(0);
  for (const v of vecs) for (let i = 0; i < dim; i++) mean[i] += v[i] / vecs.length;
  const n = Math.sqrt(mean.reduce((s, x) => s + x * x, 0)) || 1;
  return mean.map((x) => x / n);
}
const cosine = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);
// map cosine (~0.10 unrelated .. ~0.75 strong) to a 0-100 score
const score100 = (cos) => Math.max(0, Math.min(100, Math.round(((cos - 0.10) / (0.75 - 0.10)) * 100)));

let _profileVec = null, _profileKey = null;
export async function semanticFit(jdText, profileText) {
  if (_profileKey !== profileText) { _profileVec = await embed(profileText || ""); _profileKey = profileText; }
  const jv = await embed(jdText || "");
  const cos = cosine(_profileVec, jv);
  return { cosine: Math.round(cos * 1000) / 1000, score: score100(cos) };
}
export { embed };
