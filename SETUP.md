# Setup

## Requirements
- **Node.js 18+.** `npm install` pulls `docx` and `nodemailer`, plus two optional extras that unlock features when present:
  - **`@xenova/transformers`**: the local embedding model for semantic fit. It downloads a small model on first run. Set `SEMANTIC=0` to stay keyword-only.
  - **`pdfjs-dist`**: the second, independent PDF parser for the delivered-PDF check.
- An **Anthropic API key** (optional), for AI-tailored summaries (draft plus reviewer pass) and auto-filling your profile from a resume. Everything else works without it.
- **LibreOffice** (optional) on your PATH (`soffice`), to export resumes to PDF. Without it you still get the `.docx`.
- **`pdftotext`** (poppler) and **`unzip`** (optional), for the delivered-PDF check and for auto-fill from a `.pdf` or `.docx`.

## Install and run
```bash
git clone https://github.com/mauve-house/jobsearch-engine
cd jobsearch-engine
npm install
npm start            # opens http://localhost:8787 (localhost only, your data never leaves your machine)
```

## First-time setup (in the app)
1. **Folders.** Pick where your materials, generated resumes, and tracker live, or keep the defaults.
2. **Profile.** Either auto-fill from your materials (drop your resume in the materials folder first) or enter it by hand. This is the only place your real experience lives, and resumes are built from it.
3. **Search preferences.** Add one or more tracks. A track is one saved search: keywords plus a few gates. The technical title filters are generated for you.
4. **API key** (optional). Set `ANTHROPIC_API_KEY` in `config/user/.env` (copy `.env.example` there), or export it in your shell before `npm start`. It is read from the environment and never typed into the app; the API-key card just shows whether one is detected (click *Re-check* after editing `.env`). **Without a key the engine runs fully offline** and does everything except the AI tuning: it still searches, reads every JD, scores fit, flags ghosts, tracks, and builds an untuned resume straight from your profile. The key only adds the tailored summary and the rephrased bullets.

> Auto-fill from a `.docx` or `.pdf` needs `unzip` and `pdftotext` on your PATH (not installed by default on Windows or macOS). If they are missing, drop a `.txt` resume into materials, or fill the profile by hand.

> **Review your base resume.** The first resume the engine builds from your profile is the base for every tailored draft. Read it end to end and fix anything that is wrong or does not sound like you before you rely on it.

## Use
- **Search** tab, *Run <track>*: pulls jobs, reads each JD, scores fit (local embeddings blended with keyword), flags likely ghost jobs, and fills the **Tracker**.
- **Search** tab, paste a job link, *Generate*: writes a tailored resume (draft plus reviewer pass) into your resumes folder and runs a 2-parser check that the PDF is ATS-readable.
- **Search** tab, *Send digest*: emails you the current ranked shortlist (set up the Email card first). For a schedule, run `node src/digest.js [track]` (and `node src/run.js [track]` to refresh first) from cron. If you have your own VPS or always-on box, put those two lines in its crontab so the search and digest run on their own while your laptop is off.
- **Tracker** tab: browse, star, mark applied or hidden. Status is saved to `tracker.csv` in your folder.

## Email digest (optional)
Fill the **Email** card in Setup (SMTP host, port, user, password, and where to send). For Gmail, create an app password at `myaccount.google.com/apppasswords` and use `smtp.gmail.com` port `465`. Values are written to `config/user/.env`, and email is sent from your own account, never through us. TLS is on automatically for port 465 (off otherwise); for a non-standard server set `SMTP_SECURE=true|false` in `config/user/.env`.

## Privacy
Runs entirely on your machine (bound to `localhost`). Your profile, resumes, keys, and tracker stay in your own folders. The app calls the Anthropic API directly with **your** key. It never submits an application for you. You do the applying.
