<!-- badges (placeholders, wire up on publish) -->
![license](https://img.shields.io/badge/license-MIT-blue)
![node](https://img.shields.io/badge/node-%E2%89%A518-brightgreen)
![applies](https://img.shields.io/badge/never%20auto--applies-orange)

# jobsearch-engine

<p align="center">
  <img src="assets/pipeline.svg" alt="How it works: pull sources, read every JD, gates, fit score (local embeddings + keyword), ghost flags, ranked shortlist, tailor resume (draft then reviewer), 2-parser PDF check. You do the applying." width="100%">
</p>

**An AI job-search engine that reads every job description, ranks how well each one fits you, tailors a resume to the posting, and emails you a shortlist. It never applies for you.**

Most resume tools tune one resume against one job description you paste in. This one runs the whole search. It pulls openings from LinkedIn and from job boards that carry live vacancies: company career feeds on Greenhouse, Lever, Ashby, and Workday, plus aggregators like RemoteOK, Jobicy, Adzuna, and Careerjet. It opens every posting, reads what the job actually involves, and sorts by that. It scores how well you fit, writes a resume for that job, checks the PDF is machine-readable, flags the postings that smell like ghosts, and hands you a ranked shortlist. The one thing it leaves to you is deciding where to apply.

> **It never applies for you.** It prepares everything, the shortlist and the tailored resume, and you send the applications yourself. It never submits and never invents experience.

It all runs on your machine. You start a small control panel in your browser with `npm start`, point it at three folders, add your Anthropic key, and tell it what roles you want. No cloud service, no account.

**It runs fully offline without an Anthropic key.** The engine still pulls jobs, reads every posting, scores your fit, flags ghosts, and tracks everything. The key adds only the AI tuning, the tailored summary and the rephrased bullets. Without it you get an untuned resume built straight from your profile, and everything else works the same.

> **Review your base resume first.** The first resume the engine builds from your profile is the base for every tailored draft. Read it end to end and fix anything that is wrong or does not sound like you before you lean on it. Same when you auto-tune to a posting: skim the result and correct it.

## What it does

- **Reads the whole posting.** Every job description gets opened and read, and sorted by what the work really is. A "Full Stack Developer" post that turns out to be WordPress and Wix upkeep gets caught on its content, whatever the title promised.
- **Runs several searches at once.** Give it a few kinds of role to look for (say backend, platform, and data engineering) and each comes back as its own ranked list.
- **Scores your fit on your own machine.** A small local model reads each posting against your background and blends that with plain keyword matching. Your history stays on your computer.
- **Tailors the resume to the job.** It drafts a summary for that posting, then a reviewer pass tightens it and cuts filler. It also rephrases your top experience bullets toward what the job asks for, keeping every number, tool, and fact exactly. If a rephrase would change a fact, it puts your original line back. Nothing gets invented.
- **Checks the finished PDF is readable.** Two independent PDF parsers open the resume it made and confirm an applicant-tracking system can pull out your name, contact, and work history.
- **Flags the noise.** Aggregator reposts, staffing-agency language, and entry-level titles that quietly want ten years of experience all get called out. So do stale or expired postings, when the source gives a date.
- **Hands you the shortlist your way.** Browse it in the built-in tracker (star, mark applied, hide), email yourself a ranked digest, or drop in one job link and get a single tailored resume on the spot.

## How it works

```
 sources ─┐
 LinkedIn │
 GH/Lever │──▶ read every JD ──▶ gates ──▶ fit score ──▶ ghost ──▶ ranked ──▶ tracker
 Ashby    │    by content         (your     (local        flags     roster      + email
 Adzuna   │                        rules)    embeddings                          digest
 ...      ─┘                                  + keyword)
                     paste one link ──▶ tailored resume (draft, then reviewer) ──▶ 2-parser PDF check

                                  it prepares, you apply
```

Every stage is a small Node script under `src/`. The control panel (`server.js`) is a plain local web app with no dependencies of its own.

## Quickstart

```bash
git clone https://github.com/mauve-house/jobsearch-engine && cd jobsearch-engine
npm install
npm start
```

Open the `http://localhost:8787` it prints, and use the **Setup** tab:

1. **Folders.** Pick where you drop materials, where resumes get saved, and where the tracker lives.
2. **API key** (optional). Put `ANTHROPIC_API_KEY` in `config/user/.env`, or export it in your shell before `npm start`. It is read from the environment and never typed into the app. Everything but the AI-written summaries works without it.
3. **Email** (optional). Add SMTP details if you want the shortlist mailed to you.
4. **Your profile.** Auto-fill it from a resume in your materials folder, or type it in.
5. **Search preferences.** Describe your tracks: keywords, seniority ceiling, location rule, salary floor, industries to skip.

Then the **Search** tab runs a track, tailors a resume from a link, or mails you the digest, and the **Tracker** tab holds the results.

If you use **Claude Code**, you can skip the manual setup. Point it at this repo and adapt it to yourself in conversation: it will rewrite the profile, the tracks, and the copy for your situation, and tune the whole thing to how you search.

Everything about you lives in `config/user/`, created on first run. The code carries no personal data of its own. A fictional sample profile ships so you can click around before you write your own.

## Configuration

You rarely touch these by hand, the Setup tab writes them, but they are plain JSON:

- **`config/user/profile.json`**: your roles, tools, and skills. The resume writer only rephrases and emphasizes what is here. It never adds anything. If you apply to genuinely different role families, drop a `profile.<track>.json` next to it (for example `profile.em.json`) and that track builds from its own base.
- **`config/user/tracks.json`**: one entry per search, with keywords, seniority ceiling, location rule, salary floor, and industries to exclude. Each track can also carry a one-line `angle` that tells the writer what that track emphasizes. The gates live in config, not code.
- **`config/user/.env`**: your `ANTHROPIC_API_KEY`, optional source keys (Adzuna, Careerjet), and optional SMTP for the digest.

See [SETUP.md](SETUP.md) for the details and the optional dependencies.

## Requirements

- **Node 18+.** `npm install` brings `docx` and `nodemailer`, plus two optional extras that light up features when present:
  - **`@xenova/transformers`**: the local embedding model for semantic fit. It downloads a small model the first time it runs. Set `SEMANTIC=0` to stay keyword-only.
  - **`pdfjs-dist`**: the second, independent PDF parser for the delivered-PDF check.
- **An Anthropic API key** (optional), for the tailored summaries and the profile auto-fill. Without it, summaries fall back to your own written facts. Set `JS_REVIEW=0` to skip the reviewer pass and halve the API calls per resume.
- **LibreOffice** (optional), for PDF export. Without it you still get the `.docx`.
- **`pdftotext` and `unzip`** (optional), for the PDF check and for auto-fill from a `.pdf` or `.docx`. They are not on Windows or macOS by default, and you can always fill the profile by hand.

## Responsible use

- **You do the applying.** It never auto-submits, never solves CAPTCHAs, never pretends to be you.
- **No invented experience.** The draft and the reviewer pass both surface only what is already in your profile.
- **Read it in your own voice.** When it drafts your resume, or tunes one to a posting, read the result line by line and rewrite anything that does not sound like you. The AI drafts. The words you send are yours.
- **Local-first.** The control panel listens on `127.0.0.1` only, fit scoring runs on your machine, and your profile and tracker stay with you, apart from the job-board, Anthropic, and (if you turn it on) SMTP requests it makes on your behalf. The semantic-fit model downloads once, about 25MB, from the Hugging Face CDN, then runs offline.

## Credits, prior art, and what's ours

**Built on:**
- [Mozilla PDF.js](https://github.com/mozilla/pdf.js) (`pdfjs-dist`) and [poppler](https://poppler.freedesktop.org/)'s `pdftotext`: the two independent parsers behind the delivered-PDF check.
- [Transformers.js](https://github.com/xenova/transformers.js) running [`all-MiniLM-L6-v2`](https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2): the local embedding model for semantic fit.
- [`docx`](https://github.com/dolanmiu/docx) and [`nodemailer`](https://github.com/nodemailer/nodemailer): resume building and the email digest.

**Prior art that shaped it** (go star them too):
- [MadsLorentzen/ai-job-search](https://github.com/MadsLorentzen/ai-job-search): the popular pull-and-match engine we measured ourselves against.
- [open-resume](https://github.com/xitanggg/open-resume): the position-aware, deterministic PDF parsing that inspired the cross-parser check.
- Structured JD intake through ATS APIs and schema.org `JobPosting`, a pattern common to modern apply tools.
- Research on embedding-based resume/JD fit (ConFit, Resume2Vec), the case for a semantic signal alongside keyword matching.

**What's ours** (marked ⚙):
- ⚙ The whole loop in one pass: read and classify every JD, gate, dual-signal fit, ghost-flag, tailor, verify the PDF, and track. It prepares, you apply.
- ⚙ The **drafter-reviewer** summary, where a second model critiques and rewrites the first with nothing invented.
- ⚙ The **dual-signal fit**: local embeddings blended with keyword overlap.
- ⚙ The **profile-anchored ATS check**, where the parseability tests come from your own profile and the resume's own section layout.
- ⚙ The **ghost-job rubric**, the **dependency-free local control panel**, and the config-driven, no-personal-data setup that lets anyone run it on their own profile.

## License

MIT, see [LICENSE](LICENSE).

---

Built by **[Mauve House](https://mauve.house)**, a small product studio.
