# Deploy JEE Tracker to Vercel

## 1. Configure Supabase first (for team sync)
1. Create a Supabase project.
2. Enable Anonymous Sign-Ins (and email/password if you want account recovery).
3. Run `supabase/schema.sql` in the Supabase SQL Editor.
4. In `supabase-config.js`, set `url` and `publishableKey` using your Supabase Project URL and Publishable key. Never use a `service_role` or secret key in browser code.
5. Keep Realtime private-channel access enabled and confirm the room membership policies in the SQL.

The site can still run locally without Supabase, but cross-device team sync will not work until these values and policies are configured.

## 2. Deploy
1. Extract this ZIP. The `index.html` file is at the extracted project root.
2. Upload the extracted project to a new GitHub repository, preserving all folders.
3. In Vercel, choose **Add New → Project**, import that repository, and select **Other** as the framework if prompted.
4. Leave Build Command and Install Command empty. Set Output Directory to `.`.
5. Deploy a Preview first.
6. Open the Preview on desktop and phone. Test task creation, Flow timer, question loading, and (after Supabase setup) a two-device room.
7. Promote the verified Preview to Production.

## 3. Before sharing
- Confirm that you have permission to redistribute every uploaded PDF and question image. Static files in this project can be fetched by URL.
- Export a local backup from the app before replacing an older local copy.
- Test account recovery and room invite permissions with a second device.
