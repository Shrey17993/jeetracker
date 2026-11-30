# Header cleanup and performance pass

## Removed from the global header
- Install App button
- Restore Auto button
- Backup and Import buttons
- Saved Locally indicator
- Mastery navigation item and Mastery page/dialogs

Backups remain accessible from **Notebook → Data protection**. The browser's native install option remains available for the PWA; it is no longer promoted in the header.

## Performance changes
- The initial load and state refresh now render only the currently active page rather than rebuilding every study page.
- Inactive pages are excluded from layout/paint work.
- The team focus ticker updates visible Team-page UI only while that page is open.
- The Flow timer touches the timer display only while Flow is open; elapsed time is still calculated from the session start timestamp.
- Numerical CBT answer persistence is debounced while typing and flushed on page unload.
- Presence UI refresh is throttled to five-second intervals.
- Reduced-motion preferences are respected.
- Service-worker cache version is `jee-tracker-shell-v11` to force updated app-shell assets after deployment.

## Verification performed
- `python scripts/smoke_check.py`
- `node scripts/academic_logic_check.js`
- ZIP integrity check after packaging

The checks validate markup structure, application and question-bank JavaScript syntax, CSS parsing, question-bank image references, exam scoring/template rules, Vercel/manifest configuration and Supabase SQL markers. They do not replace a live cross-device Supabase test after you configure your project.
