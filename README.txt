JEE 2027 SOLO BLACK — ACCOUNT BACKUP + FLOW CLEANUP
===================================================

WEBSITE-ONLY PATCH
This release updates index.html, the two alarm assets, and adds a Supabase setup SQL file. It does not include or replace:
- question-bank.js or question images
- existing PDFs under resources/library/
- vercel.json or other project configuration

CHANGES
- Removed the independent 29-chapter tracking panel from Challenge. The existing Physics PYQ matrix and per-question Solved / Revisit / Incorrect statuses remain.
- Trimmed the Facility Alarm WAV to exactly 9.0 seconds with a short fade-out.
- Kept the Digital Warning Buzzer and Classic Tracker Chime options.
- Added Google-account cloud backup controls in Settings. The project URL and public publishable/anon key are configured per browser; the app uses Supabase Auth Google sign-in and a per-user cloud snapshot.
- Cloud backup includes the full tracker state, watched Physics lecture flags, and recent search history. It saves after edits (debounced) and every 3 minutes while signed in. Local storage remains active as the primary working copy.
- On a new browser, a found cloud snapshot is never silently overwritten: choose Restore Cloud Backup or Upload This Device.
- Cloud writes use a version check to avoid silently overwriting a newer backup from another device.

GOOGLE ACCOUNT BACKUP — ONE-TIME SETUP REQUIRED
1. Create or select a Supabase project.
2. In Supabase SQL Editor, run the included SUPABASE_SETUP.sql file once.
3. In Supabase Authentication > Providers, enable Google. Create a Google OAuth Web client in Google Cloud and enter its Client ID and Client Secret in the Supabase Google provider settings.
4. In Google Cloud, set the authorized redirect URI to https://<YOUR-PROJECT-REF>.supabase.co/auth/v1/callback. Add the production tracker origin as an authorized JavaScript origin.
5. In Supabase Authentication > URL Configuration, set the Site URL to the production tracker URL and add the exact Vercel production URL to the Redirect URLs allow list.
6. In the tracker, open Settings > Google account backup. Paste the Supabase Project URL and the publishable / anon key, then press SAVE CLOUD SETUP.
7. Press CONTINUE WITH GOOGLE and authorize the account.

Use only the Supabase publishable key (sb_publishable_...) or legacy anon key. NEVER paste the service_role / secret key into the website. SUPABASE_SETUP.sql enables row-level security so an authenticated account can read only its own backup. The app stores a cloud snapshot in Supabase, identified by the Google-authenticated Supabase user; it does not write files to Google Drive.

IMPORTANT LIMITATIONS
- This ZIP prepares the website integration and database SQL, but cloud sync is not live until a Supabase project is configured, the SQL is run, Google is enabled as an Auth provider, and the Project URL / public key are entered in Settings.
- The Project URL and public key are kept in this browser's local storage. Enter them once on each new browser/device (or provide them to be embedded as the public client configuration in a follow-up update).
- Local browser saving is always retained. If offline, changes stay local and cloud sync retries when the browser is online.
- A browser/device cannot guarantee a final cloud write after it is forcibly closed; autosave after changes and the 3-minute interval reduce this risk. Keep using the same Google account to restore.

DATA COMPATIBILITY
- Main local storage key remains: jee2027-tracker-v1
- Physics lecture progress key remains: jee2027-vinay-lecture-progress-v1
- Search history key remains: jee2027-search-history-v1
- The obsolete challengeChapterProgress field is removed; question-level Challenge statuses are preserved.

INSTALLATION
1) Extract this ZIP.
2) Copy JEE_2027_Solo_Black/index.html and README.txt over the existing project files.
3) Copy the two files in JEE_2027_Solo_Black/assets/sounds/ into the matching assets/sounds/ folder.
4) Keep SUPABASE_SETUP.sql somewhere convenient; run it once in the Supabase SQL Editor.
5) Copy the updated website files to the existing Git repository, commit and push to main. Vercel should deploy automatically.

Do not clear browser site data. Continue using the same production URL and browser profile. On another browser, configure the public Supabase URL/key and sign into the same Google account, then restore the cloud snapshot.
