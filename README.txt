JEE 2027 SOLO BLACK — SHARED GOOGLE SIGN-IN UPDATE
==================================================

This is a website-only update. It adds a Vercel Function that provides shared public Supabase configuration to browser clients. Friends no longer need to paste a Supabase project URL or publishable/anon key into their own Settings.

WHAT CHANGED
- Removed Supabase Project URL and publishable/anon key inputs from Settings.
- Replaced per-browser setup with centrally managed Vercel environment variables.
- Added api/cloud-config.js. It returns only SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY (or legacy SUPABASE_ANON_KEY), both intended for public browser use.
- Existing localStorage cloud config is retained as a fallback for browsers that already configured this app.
- Google sign-in, per-user cloud backup, version-conflict protection, 12-second edit debounce, and 3-minute periodic sync remain in place.
- Current account-backup build keeps the independent Challenge chapter panel removed and the Facility Alarm trimmed to 9 seconds.

ONE-TIME OWNER SETUP
In Vercel > jeetracker > Settings > Environment Variables, add:
- SUPABASE_URL = https://YOUR-PROJECT-REF.supabase.co
- SUPABASE_PUBLISHABLE_KEY = sb_publishable_... (preferred), or SUPABASE_ANON_KEY for legacy projects.
Select Production and Preview as appropriate, then redeploy.

Friends only open the same tracker website and click CONTINUE WITH GOOGLE. If Google OAuth Audience remains in Testing mode, each friend must be added under Google Auth Platform > Audience > Test users. They never need the Supabase URL/key.

SECURITY
The /api/cloud-config endpoint is public by design and returns a Supabase publishable/anon key only. Supabase documents these keys as safe for browser clients when RLS is enabled. The included SQL enables RLS and scopes backups to auth.uid(). Never expose a Supabase secret/service_role key. Google OAuth Client Secret remains inside Supabase's provider settings.

SUPABASE SETUP
Run SUPABASE_SETUP.sql once in Supabase SQL Editor. Configure Google under Authentication > Sign In / Providers and set the correct Site URL / Redirect URLs. See INSTALL.txt for exact deployment steps.

FILES
- JEE_2027_Solo_Black/index.html
- JEE_2027_Solo_Black/api/cloud-config.js
- JEE_2027_Solo_Black/assets/sounds/facility-alarm.wav
- JEE_2027_Solo_Black/assets/sounds/digital-warning-buzzer.mp3
- SUPABASE_SETUP.sql
- INSTALL.txt

No question bank, question images, PDFs, or unrelated assets are included. Do not clear browser site data when installing.
