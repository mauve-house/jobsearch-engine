// src/openresume_parse.js - a SECOND, deterministic PDF parser (open-resume style, via PDF.js/pdfjs-dist).
// Reconstructs text POSITION-AWARE (lines by y, reading order by x) so we can cross-check pdftotext:
// if the two disagree on section order or field survival, that is a real ATS-parse risk one tool can hide.
// Exports parsePdf(pdfPath) -> { text, lines, sections:[headingsInOrder], email, phone, ok, pages } (async).
// Optional dep: pdfjs-dist. The parse check degrades gracefully if it is not installed.
const fs = require("fs");

// The section headings the resume generator emits (uppercased), in canonical reading order.
const SECTION_NAMES = [
  "PROFESSIONAL SUMMARY", "PROFESSIONAL EXPERIENCE", "SKILLS",
  "EDUCATION", "CERTIFICATIONS", "VOLUNTEER EXPERIENCE",
];

async function parsePdf(pdfPath) {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const data = new Uint8Array(fs.readFileSync(pdfPath));
  const doc = await pdfjs.getDocument({ data, useSystemFonts: true, isEvalSupported: false, verbosity: 0 }).promise;
  const allLines = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const tc = await page.getTextContent();
    // bucket items into lines by rounded y (transform[5]); PDF y grows upward
    const rows = new Map();
    for (const it of tc.items) {
      if (!it.str) continue;
      const y = Math.round(it.transform[5]);
      const x = it.transform[4];
      let placed = null;
      for (const key of rows.keys()) if (Math.abs(key - y) <= 2) { placed = key; break; }
      const k = placed == null ? y : placed;
      if (!rows.has(k)) rows.set(k, []);
      rows.get(k).push({ x, str: it.str, font: it.fontName });
    }
    const ys = [...rows.keys()].sort((a, b) => b - a); // top to bottom
    for (const y of ys) {
      const items = rows.get(y).sort((a, b) => a.x - b.x);
      const text = items.map((i) => i.str).join("").replace(/\s+/g, " ").trim();
      if (text) allLines.push({ page: p, y, text });
    }
  }
  const text = allLines.map((l) => l.text).join("\n");
  const sections = [];
  for (const l of allLines) { const up = l.text.toUpperCase(); if (SECTION_NAMES.includes(up) && up === l.text) sections.push(l.text); }
  const email = (text.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/) || [null])[0];
  const phone = (text.match(/\(?\d{3}\)?[\s.-]*\d{2,3}[\s.-]*\d{2}[\s.-]*\d{2,4}/) || [null])[0];
  return { text, lines: allLines, sections, email, phone, ok: true, pages: doc.numPages };
}

module.exports = { parsePdf, SECTION_NAMES };
