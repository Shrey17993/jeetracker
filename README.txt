JEE 2027 STUDY TRACKER
======================

A local-first JEE 2027 tracker with revision intelligence, test analytics, a
Main-fit Physics illustration gallery, a PWA offline shell, and an optional
shared Team Room. Supabase provides multi-device collaboration; Vercel hosts
the static website.

START LOCALLY
-------------
1. Extract the ZIP to a folder.
2. Keep the complete folder structure intact.
3. Open index.html in Chrome, Edge or Firefox.
4. Planner, syllabus, PYQ, roadmap, review desk, insights and notebook work locally.
5. Team rooms need a Supabase project and internet access.
6. For the installable/offline PWA, serve over HTTPS (Vercel) or localhost.
   Opening index.html directly still works, but service workers do not run on file://.

DEPLOY TO VERCEL
----------------
1. Create a GitHub repository for this project.
2. Upload the CONTENTS of the jee_2027_tracker folder to the repository root
   (index.html, assets/, resources/, supabase/, and the config files).
3. In Vercel, import the repository.
4. Choose Framework Preset: Other. Leave Build Command blank. Set Output
   Directory to . (the repository root).
5. Finish deployment. Complete the Supabase setup below before inviting your
   friend to use Team rooms.

ENABLE TEAM ROOMS (ONE-TIME SETUP)
----------------------------------
A. Create a project at https://supabase.com/.

B. In Supabase Dashboard → Authentication → Sign In / Providers, enable
   Anonymous Sign-Ins.

C. Open the Supabase SQL Editor. Paste and run the complete file:
      supabase/schema.sql
   This creates the room tables, membership-checked RPC functions, chat
   storage, and private Realtime authorization policies. It is safe to run
   again if you need to reapply the functions/policies.

D. Open supabase-config.js and replace the blank values with your project's
   Project URL and PUBLISHABLE key:

   window.JEE_SUPABASE_CONFIG = {
     url: "https://YOUR-PROJECT.supabase.co",
     publishableKey: "sb_publishable_..."
   };

   Use the publishable key (or the older anon public key if that is what your
   project dashboard provides). NEVER put a secret key or service_role key in
   this browser file.

E. Commit and push the edited supabase-config.js file. Redeploy on Vercel.
   The deployed site now carries the same backend configuration to both of
   you. You do not need to enter the key separately on your friend's device.

F. Open the deployed site → Team. Enter your display name and create a room.
   Copy the 8-character invite code or choose COPY INVITE LINK.

G. Send the invite link/code to your friend. They open the same deployed URL,
   go to Team, and join with the code. The invite link pre-fills the code.

REALTIME SECURITY SETTING
-------------------------
The app subscribes to private Realtime channels (room:<room-id>). The SQL
file grants presence/broadcast access only when the signed-in user is a member
of that exact room. In Supabase Dashboard → Realtime → Settings, disable
"Allow public access" so public channels are rejected and private-channel RLS
is enforced for all channels. Do this after running the SQL setup.

WHAT YOU CAN SEE / SHARE
------------------------
- Presence strip: shows online teammates on every page, their current page,
  and how many members are currently in Flow.
- Flow: shows each person's live subject, optional session label and elapsed
  focus time. Each person's stopwatch remains independent; stopping your
  friend's timer will never stop yours.
- Study totals: completed sessions and daily totals are shared and attributed
  to the teammate who logged them.
- Today: shared tasks, dates, planned minutes, completion and task metadata.
- Calendar: shared planner and selected date.
- Syllabus: chapter checkboxes, Chemistry NCERT checks and Inorganic Most
  Relevant checklist.
- Challenge: Physics must-do checklist, year/chapter ticks, PYQ question
  status and working notes.
- Roadmap: QPT / QFT checklists and custom items.
- Tests: shared mock history, optional correct/incorrect/skipped/guessed counts,
  weak chapters and post-test analysis notes.
- Review: due question queue, mistake categories and 1/3/7/14/30-day spaced
  reattempt scheduling. Mark Incorrect or Revisit in Challenge to add a question.
- Mastery: maps the 54 NTA Paper 1 units (20 Physics, 20 Chemistry, 14 Maths)
  to tracker chapters. Readiness is explicitly a tracker signal: 25% checklist
  completion and 75% logged timed accuracy when a checklist mapping exists;
  where no checklist mapping exists, the timed accuracy is shown on its own.
  No practice data means NOT TESTED.
- Exam: full JEE Main Paper 1 CBT shell (75 compulsory questions, 25 per
  subject, 180-minute timer, 20 MCQs + 5 integer numerical questions per
  subject, palette, review flags, +4/−1/0 marking, time-expiry auto-submit,
  per-opened-question time and chapter analysis). Import a paper you have
  permission to use; no fake sample paper is bundled. Download the 75-slot
  JSON template and fill all 75 entries with non-empty prompts, chapters,
  answer options and answer keys.
- Recall: private formula/reaction/concept cards with 1/3/7/14/30-day intervals.
- Insights: rolling 7-day and 30-day consistency, subject balance, recent mock
  subject averages, score trend and data-based next actions.
- Notebook: searchable, pinnable formulas, reactions, exceptions and shortcuts.
- Today: Daily Command Centre with next task, due review count and target progress.
- Team: live member presence, room activity, persistent chat, shared 50-minute
  focus sprint, combined daily target, weekly individual recap and shared PYQ goal.

HOW LIVE SYNC WORKS
-------------------
Each browser has its own running Flow timer. Presence broadcasts the current
page and focus status; completed sessions are written to the shared room log.
When a shared item changes, the app saves the room state to Supabase and sends
a small Realtime notification; other members fetch the latest room state and
merge updates. Independent checklist and question-note fields are merged
separately; if two people edit the same single field at virtually the same
moment, the most recent edit wins.

PRIVACY & ACCOUNT NOTES
-----------------------
- Room members can see the room's tasks, logs, syllabus progress, checklists,
  question statuses/notes, test records and chat. Only invite people you trust.
- Anyone with the 8-character invite code can join. Treat it like a private
  invitation and do not post it publicly.
- Team identity starts as a Supabase anonymous user. In the connected Team page,
  use Secure your account to link the existing identity to email/password before
  switching devices. Confirm the email, sign in on the second device, then join
  the room with its invite code. A room membership belongs to that user ID.
- Revision Notebook is private and local to each browser/device. It is included
  in JSON export and local snapshots, but does not sync to the team room.
- For a public-facing app with many unknown visitors, consider adding a CAPTCHA
  provider to the anonymous sign-in flow to reduce automated sign-up abuse.
- Keep exporting a JSON backup using BACKUP. Room sync is not a substitute for
  backups. The JSON backup contains tracker data; do not share it casually.
- Use LEAVE ROOM to disconnect this browser from a team. Leaving does not
  delete the room or its shared data. Shared state uses last-edit metadata; if
  both users edit the exact same field at once, the latest edit wins.

BACKUP & LOCAL MODE
-------------------
Use BACKUP to export a JSON copy of the tracker and IMPORT to restore it.
The app also keeps up to three automatic local snapshots (roughly every 8 hours)
that can be restored with RESTORE AUTO. The snapshots live in that browser only.
Without Supabase configuration, the tracker remains local to that browser.
Local browser data does not automatically travel with the deployed website.

PRE-DEPLOYMENT SECURITY & CONTENT NOTES
--------------------------------------
- The SQL SECURITY DEFINER RPCs use an empty search_path and schema-qualified
  table/function references. Keep this hardening if you edit the RPCs.
- All files under resources/ and assets/ are static Vercel files. They are
  directly reachable by anyone who has the deployed URL; Supabase Team Room
  membership does NOT protect PDFs or question images. Only deploy those files
  if you have permission to redistribute them. Otherwise remove the PDFs and/or
  move licensed source material behind authenticated private storage.
- The Challenge Must-do slice allocates up to 10 questions per chapter across
  source years: 4 from 2025 Top 200, 3 from 2021 Top 200, 2 from 2020 Top 100,
  and 1 from the 2019 all-PYQ archive (where that chapter exists). Within each
  pack it uses spaced source-order selection. This is a transparent starter
  sampler, not an expert difficulty ranking or a claim of highest-yield status.
- The 21 Illustrations entries are Main-fit candidates, not a complete audit of
  all 700+ examples. Keep the candidate label and check syllabus fit.
- The app uses Supabase anonymous accounts. Enable CAPTCHA/Cloudflare Turnstile
  for anonymous sign-ins before opening the deployed URL broadly. Supabase
  recommends CAPTCHA to reduce automated anonymous-account abuse.
- Room state writes now use a revision counter and compare-and-update. Re-run
  the updated schema SQL before deploying this version; it adds `revision` and
  replaces the old sync RPC signature. Concurrent updates retry after fetching
  and merging the latest room state. This is conflict detection, not a full
  transaction-based per-field database model.
- Team → Secure your account can link the current anonymous Supabase identity
  to email/password. Do this on the original device before switching devices;
  confirm the email, then sign in with the same credentials on the second device.
- Revision Notebook entries are now private and local to the device. They are
  included in JSON backups but intentionally excluded from room synchronization.
  Export a backup before changing browsers/devices.

POST-DEPLOYMENT SMOKE TEST (TWO DEVICES)
---------------------------------------
1. On device A, create a room and copy the invite link.
2. On device B, open the link, join, and verify both names appear online.
3. Start Flow on A; verify B sees the subject and elapsed presence. Start Flow
   on B too; verify stopping one person's timer does not stop the other.
4. Change a task, a syllabus checkbox, a Challenge question status/note, and a
   Roadmap checkbox on each device. Refresh both and confirm the final state.
5. Send a chat message in both directions. Leave and rejoin the room.
6. Export a backup, test restore in a separate browser profile, then verify
   mobile layout and PWA install/offline behavior after visiting assets online.
7. Open a resource PDF in a signed-out/incognito window. This demonstrates
   that static PDF URLs are public and not protected by Team Room authentication.

PYQ LIBRARY
-----------
Challenge contains the four supplied Eduniti Physics packs (2019, 2020, 2021
and 2025), chapter matrix and question workspace. The source packs provide
answer keys and source solution-video links; not every pack contains a
separately printed written solution for every question.

ILLUSTRATIONS
-------------
The gallery includes 21 selected early examples (one per Physics chapter)
from the uploaded book, cropped to the first illustration panel and screened
for direct concept/formula application. They are labelled Main-fit candidates,
not official Main PYQs. The source book is Advanced-labelled, so these are
bridge-practice selections; confirm syllabus fit and skip any that feel beyond
your current Main scope. The gallery is not an exhaustive page-by-page audit
of all 700+ illustrations.
- Joining a room loads its shared tracker into the current browser and replaces
  that browser's existing local tracker. Export a BACKUP before joining if you
  want to preserve local-only progress.

PWA / OFFLINE / SHORTCUTS
------------------------
- On Vercel, Chrome/Edge can offer INSTALL APP or use browser menu → Install app.
- The service worker caches the app shell and question-bank script. PYQ and
  illustration images cache on first visit and are then available offline. The
  large source PDFs are not pre-cached to avoid consuming excessive device space.
- Automatic local snapshots are browser-local and are not a cloud backup.
- Keyboard shortcuts: Ctrl/Cmd+1 Today, 2 Calendar, 3 Flow, 4 Syllabus,
  5 Challenge, 6 Roadmap, 7 Tests, 8 Review, 9 Insights. Press ? for the guide.
- The app was syntax-checked and static asset references were verified. A real
  two-device Supabase connection still requires your own project configuration.
- `robots.txt` and X-Robots-Tag discourage indexing of study materials, but do
  NOT make static files private. Anyone with a direct URL can still retrieve
  them. Use Vercel Deployment Protection or authenticated private storage if
  access must be limited to your team.

VISUAL UPDATE — AURORA GLASS
----------------------------
The latest interface uses a dark aurora background with translucent glass surfaces, soft blue/violet/teal ambient lighting, restrained amber actions, frosted sticky navigation, refined form controls, and glass modal layers. The mobile header uses separate brand, compact tools, and swipeable navigation rows to prevent overlap. The glass styling is local CSS (no external font or image dependency) and has a solid-surface fallback for browsers without backdrop-filter support. The service-worker shell cache is version 9 so an installed app fetches the refreshed interface after deployment.
