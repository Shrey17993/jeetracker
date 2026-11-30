# JEE 2027 Tracker — pre-deployment checklist

## Required before sharing the production URL

- [ ] Confirm you have permission to publish the four Eduniti packs and the 21 cropped illustration images. Static Vercel files are public by URL; Team Room authentication does not protect them.
- [ ] Decide whether the project should be public. The included robots/noindex headers only discourage search indexing; direct static URLs remain public. Use Vercel Deployment Protection or move source PDFs/images to authenticated private storage if access must be restricted.
- [ ] Create the Supabase project and enable Anonymous Sign-Ins.
- [ ] Enable invisible CAPTCHA / Cloudflare Turnstile for anonymous sign-in.
- [ ] Run the updated `supabase/schema.sql` in Supabase SQL Editor; it adds revision-based compare-and-update sync and drops the old two-argument sync RPC.
- [ ] Set `JEE_SUPABASE_CONFIG.url` and `publishableKey` in `supabase-config.js`. Never use a secret/service-role key in browser code.
- [ ] Disable Realtime **Allow public access to channels**. The client is configured to use private channels.
- [ ] Upload the contents of `jee_2027_tracker/` to the GitHub repository root, or set Vercel Root Directory to `jee_2027_tracker` if keeping the enclosing folder.
- [ ] Vercel settings: Framework Preset **Other**, Build Command blank, Output Directory `.` (relative to the selected Root Directory).
- [ ] Deploy a Preview first; test it on two devices using the smoke test in `README.txt`.
- [ ] Only then promote/share the Production URL.

## Implemented in this build

- [x] Email/password account linking for the existing anonymous identity, plus sign-in on another device.
- [x] Private notebook is local-only and excluded from shared room state; it is included in JSON backup.
- [x] Revision-based room sync detects concurrent writes and retries after merge.
- [x] Team focus sprint is persisted in shared room state and restored after reload.
- [x] Updated service worker fallback and versioned cache.

## Strongly recommended after launch


- [ ] Curate the Challenge Must-do questions manually before treating the selection as a definitive priority list. Current selection is representative sampling.
- [ ] Review all 21 Main-fit illustration candidates for syllabus fit; they are not an exhaustive audit of the source book.
- [ ] Confirm that mock records and question progress should remain shared with both room members. Notebook notes are private/local now.
- [ ] Keep periodic JSON backups. Automatic snapshots are browser-local, not cloud backups.

## Final visual pass (30 Nov 2026)
- [x] Unified visual tokens and surface contrast across pages.
- [x] Added consistent keyboard focus-visible states and reduced-motion support.
- [x] Improved hover/pressed feedback and mobile touch target sizing.
- [x] Refined task, calendar, syllabus, challenge and team surface styling.
- [x] CSS parsed with zero top-level syntax errors.
- [x] Project smoke checks and collaboration merge tests passed.
- [ ] Perform a final visual check on Chrome desktop and a real Android/iOS device after deploying a Vercel Preview.


## Academic feature checks added in the final build

- [ ] Confirm Mastery page shows 54 NTA Paper 1 units (20/20/14) and clearly labels chapters without timed practice as NOT TESTED.
- [ ] Import a completed 75-slot JSON mock (25 Physics, 25 Chemistry, 25 Maths); test exactly 20 MCQ + 5 integer numerical questions per subject, timer countdown, time-expiry auto-submit, palette, answer review, chapter stats and per-question time.
- [ ] Download the blank 75-slot question template; verify it cannot be imported until all required fields are filled.
- [ ] Add a Recall card and test Again/Hard/Good/Easy/Mastered intervals (1/3/7/14/30 days).
- [ ] In Challenge, check Must-do allocation per chapter: up to 4 (2025), 3 (2021), 2 (2020), 1 (2019); the matrix count should show selected questions, not all available questions.
- [ ] Test the Today page at 360px and 430px widths; confirm brand, tools and horizontally scrollable navigation occupy separate rows and no hero text overlaps navigation.

## Final academic logic verification
- [x] 75-slot mock template validates 25 questions per subject (20 MCQ + 5 integer numerical each).
- [x] MCQ importer rejects empty options; numerical answers are checked as exact integers.
- [x] Must-do starter allocation test passes (up to 4/3/2/1 questions from 2025/2021/2020/2019, respectively).
- [x] CSS parse, JavaScript syntax, 906 question records and all local question image paths pass `python scripts/smoke_check.py`.
- [ ] Browser screenshot / interaction pass on actual Vercel Preview; local browser navigation is blocked in this build environment.
