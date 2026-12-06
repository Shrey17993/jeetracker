# Exam Tracker Desktop — Windows QA Report

Report date: 6 December 2026  
Target: `godmode/exam-tracker-desktop-v1`  
Status: draft / not a production sign-off

## Automated coverage

| Area | Coverage in repository | Latest result |
|---|---|---|
| Session reducer invariants | start/pause/resume/stop, duplicate delivery, stale sequence, monotonic duration, interrupted recovery, manual correction | Pending latest Windows CI |
| Local-date accounting | paused-time exclusion, cross-midnight allocation, Asia/Kolkata UTC offset, clock discontinuity fallback | Pending latest Windows CI |
| Idle correction | subtracts idle time already checkpointed | Pending latest Windows CI |
| Task execution reducer | start, partial progress, complete, reopen, defer, duplicate event ID | Pending latest Windows CI |
| Website task adapter | preserves existing task ID, maps observed website fields, requires explicit exam-profile ID | Pending latest Windows CI |
| TypeScript build | `tsc --noEmit` then Vite production build | Pending latest Windows CI |
| Native packaging | Tauri Windows NSIS installer build | Pending latest Windows CI |

The current workflow is run by GitHub Actions on Windows and runs the test suite before generating the installer. Latest run: https://github.com/Shrey17993/jeetracker/actions/runs/47644560731

Do not mark automated tests as passing until that run completes successfully on the current branch head.

## Native Windows manual test matrix

These tests require a real Windows desktop and have **not** been executed from this repository-edit session. Record actual OS build, app version, result, evidence and tester before release.

| Test | Reproducible steps | Status |
|---|---|---|
| Fresh install | Install the generated NSIS artifact as a standard (non-admin) user; launch once; confirm no admin prompt | NOT RUN |
| Upgrade data preservation | Install over the current distributed companion with a test account and existing task/session data; confirm no user data is reset | NOT RUN |
| Tray menu | Launch; close dashboard with minimise-to-tray on; open tray menu; use Open, Today, Start, Pause, Resume, Stop, Quick Add, Study Rooms, Floating Timer, Today Glance and Quit | NOT RUN |
| Today Glance | Open from tray; start/pause/resume/stop; complete, partially complete and defer the next task; verify main window updates and hide preference persists | NOT RUN |
| Floating timer | Open; move/resize; toggle always-on-top; close floating window; confirm main companion and session remain active | NOT RUN |
| Default browser | Set Brave as Windows default; open website, task and chapter deep links from tray/notification; verify Brave opens and no Chrome path is hard-coded | NOT RUN |
| Startup consent | Fresh install with startup disabled; verify app does not start at sign-in; enable; restart Windows; verify it starts in tray; disable and repeat | NOT RUN |
| Lock/unlock | Start focus; lock Windows past configured pause policy; unlock; confirm session is interrupted and paused time is excluded | NOT RUN |
| Sleep/wake | Start focus; sleep/resume Windows; confirm the timer recovers as interrupted and does not count sleep time | NOT RUN |
| Idle pause | Start focus; leave keyboard/mouse idle past configured threshold; confirm local idle time is removed and resume is manual | NOT RUN |
| Multi-monitor | Move focus timer and Today Glance across monitors; disconnect/reconnect a monitor; confirm windows recover within visible bounds | NOT RUN |
| Notifications | Grant permission explicitly; test each category, quiet hours and deduplication; confirm no loud/looping alarms | NOT RUN |
| Offline restart | Disable network; create/edit tasks and notes; run/pause/stop sessions; close/reopen app; confirm pending event IDs and data survive | NOT RUN |
| Reconnect and conflicts | Requires the verified server bridge; reconnect after offline edits and make a concurrent website edit; verify no silent overwrite and exact acknowledgement | BLOCKED — cloud bridge |
| Study Rooms presence | Open Study Rooms; join/leave a room; verify presence/group timer remains authoritative on website after network interruption | BLOCKED — desktop account/session bridge |
| Uninstall retention | Uninstall; verify the expected user-data retention prompt/policy and reinstall behaviour | NOT RUN |
| Update/rollback | Install a signed update, interrupt update if possible, and verify rollback/data preservation | BLOCKED — signed updates |

## Verified in code (not a substitute for native QA)

- The Windows default browser is invoked through the Windows shell URL handler, not a Chrome executable path.
- The desktop does not include screenshot, keylogging, browser-history or running-application monitoring.
- Windows idle monitoring reads only the last-input timestamp locally.
- Local workspace snapshots are written to application data using atomic replacement with a five-snapshot recovery history.
- Pending operations are retained in the local workspace and are not labelled as cloud-synced.
- Session and task events have stable IDs and local idempotency checks.
- Focus event duration uses monotonic checkpoints, and daily allocations retain the device UTC offset.

## Release blockers

1. Production backend and device-pairing function must be verified.
2. Website/desktop task hydration and authoritative adaptive-plan refresh must be connected using the existing website contract.
3. Server acknowledgement, retry/backoff, deduplication and multi-device conflict tests must pass.
4. Native Windows manual QA must be completed, including Brave default-browser verification and upgrade data preservation.
5. Installer signing, staged updates and rollback must be implemented and tested.

This report is deliberately conservative: source-level implementation is not described as a successful Windows manual test.
