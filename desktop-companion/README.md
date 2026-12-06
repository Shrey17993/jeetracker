# Exam Tracker Desktop

**Your preparation, always within reach.**

Exam Tracker Desktop is the optional Windows execution companion for the Exam Tracker preparation workspace. The website remains the student's preparation interface; the desktop app is intended to bring tasks, focus controls, notes and study history to the computer's system tray and floating focus window.

## Current development status

This is an in-progress feature branch and draft pull request, not a production release. Do not replace the currently distributed companion or merge this branch until the Windows build and the end-to-end acceptance suite pass.

### Implemented in this branch

- Tauri 2 + Rust desktop runtime retained; no framework rewrite.
- Product naming and dark charcoal / orange desktop UI.
- System tray command centre with dashboard, task, focus, Quick Capture, Study Rooms, Settings, floating timer, Today Glance and Quit actions.
- Separate Today Glance native window with live session state, next-on-plan task (preserving website task order), one-click start/complete/partial/defer, and saved visibility/always-on-top preferences.
- Single-instance enforcement.
- Opt-in Windows startup; upgrades clear the previous automatic-start default unless the student opts in again.
- Main dashboard, examination selector, independent exam and next-test countdowns, and user-created exam profiles.
- Task capture, edit, completion, deletion, filters, chapter and subject metadata.
- Idempotent local task-execution events for start, partial progress, completion, reopening and deferral; task-linked actual seconds are shown separately from planned minutes.
- Quick Notes linked to tasks or chapters.
- Focus sessions with unique event IDs, sequence validation, idempotent event application, monotonic elapsed-time accounting and crash/interruption recovery.
- Floating focus window using the same session state, with draggable/resizable geometry, always-on-top control and multi-monitor position recovery.
- Per-local-date duration allocation across midnight; paused time excluded. An explicit idle-threshold correction removes time already checkpointed during an inactive period.
- Local Windows idle, lock/unlock and sleep/resume signals. Only idle duration and system state are observed locally; no key content, screenshots, browser history or running-app names are collected.
- Optional native Windows notifications with explicit permission, per-category settings, quiet hours, deduplication and task deep-link click handling.
- Configurable global keyboard shortcuts with a key-capture UI, duplicate/reserved-combination checks and native action dispatch; defaults are Alt+Shift+E (dashboard), Alt+Shift+F (start focus), Alt+Shift+Q (Quick Capture), Alt+Shift+Space (pause/resume).
- Keyboard-first quick launcher (Ctrl+K) for navigation, task search, task start/edit, Quick Capture, notes, floating timer and website launch.
- Validated website deep links for tasks and chapters, opened through the Windows default browser.
- Durable app-data JSON snapshots with atomic writes, five-snapshot recovery history and explicit quit-time flush.
- Persistent local operation queue for task, note, session-event and task-execution changes, with stable operation IDs and a visible pending count.
- Website-task adapter preserving existing website task IDs and observed fields. It requires an explicit exam-profile ID and snapshot revision; it does not fabricate profile identity or create a local recommendation engine.
- Focus and task events include an origin (desktop or website) for a future unified analytics stream.
- Session-history correction events with a mandatory reason and audit history.
- Automated tests for session reducer invariants, interrupted recovery, idempotency, midnight allocation, paused-time exclusion, Asia/Kolkata UTC-offset handling, idle-time correction, task execution and website task mapping.
- NSIS build workflow runs tests before producing a Windows installer.
- Sanitised local diagnostic logs rotate at 1 MB; Settings offers a copyable report containing the last 100 technical event records only.

### Not yet complete — release blockers

- **Production cloud bridge:** the local task/note/session/task-event operation queue is durable, but changes are not yet being sent to the website's cloud account. The production Supabase project/Edge Function target must be positively verified first.
- **Authoritative shared sessions:** starting on the website and controlling the same session from desktop is not yet live. The website and desktop must converge on one server-authoritative event stream before this is enabled.
- **Task and exam hydration:** current desktop records and custom exam profiles are local-first; they are not yet hydrated from the student's account or reflected on the website. The website source currently has no explicit exam-profile ID on task records, and no formal recommended-task/reason object; the desktop will not invent either.
- Offline queue retries, server acknowledgement, server idempotency, conflict resolution, multi-device concurrency and sync-recovery tests. The queue is retained locally but has no verified cloud endpoint to retry against.
- Native reminders when the companion is fully quit; currently reminders run only while it is active in the tray.
- Full Windows QA for sleep/lock/idle edge cases, monitor changes, installer upgrades, uninstall data-retention prompts and non-admin permissions.
- Voluntary crash-report submission/consent flow, test coverage for diagnostics and user-facing diagnostic report QA. The report-copy action exists; automatic uploads do not.
- Signed installer, signed staged auto-updates, rollback and release-channel selection.
- Complete accessibility audit, Study Room presence/group timer integration, installer release signing/update rollback, and optional macOS/Linux packaging if those platforms are required.

The companion must not display a "synced" state for local-only changes. Pending records remain queued and visible until the verified cloud bridge acknowledges them.

See [WEBSITE_INTEGRATION_CONTRACT.md](WEBSITE_INTEGRATION_CONTRACT.md) for the current website contract, missing integration inputs and backend verification. See [WINDOWS_QA_REPORT.md](WINDOWS_QA_REPORT.md) for the reproducible native Windows QA matrix and release blockers.

## Important repository/backend note

The current website source uses **Supabase Auth and a per-user cloud backup**, not Firebase. Its source references the `jee_tracker_backups` table, `save_jee_tracker_backup` RPC and `jee-tracker-push` Edge Function. The connected Supabase project inspected during this work did not contain those resources. The Vercel production `SUPABASE_URL` target therefore still needs to be verified before creating or deploying any schema or Edge Function.

Do not point the desktop at a newly created project, do not add Firebase as a parallel identity store, and do not migrate existing student records without a verified production target and a tested migration plan.

## Local development (Windows)

Requirements:
- Node.js 22
- Rust stable with the MSVC target
- Windows build tools required by Tauri 2

Commands:

    cd desktop-companion
    npm install
    npm test
    npm run tauri dev

Build the Windows installer:

    npm run build
    npm run tauri build

The NSIS installer is generated under:

    src-tauri/target/release/bundle/nsis/

The GitHub Actions workflow builds the installer on Windows and uploads the artifact as `exam-tracker-desktop-windows`.

## Focus event contract

See [src/session-engine.ts](src/session-engine.ts) and [tests/session-engine.test.mjs](tests/session-engine.test.mjs).

- Focus duration comes from monotonic elapsed checkpoints, not a UI interval.
- Events carry a stable event ID, session ID, increasing sequence number, timestamp, local calendar date and UTC offset captured on the device.
- Paused periods never accrue.
- Idle-threshold correction is an explicit, auditable interruption; ordinary events cannot roll time backwards.
- Cross-midnight intervals are apportioned to the device's local calendar dates using the recorded UTC offset. If clock/timezone discontinuities make a split ambiguous, the ending event's captured date is used instead of rewriting history.
- Restart recovery marks an active session interrupted; it never silently assumes the student was studying while the app was unavailable.

## Security and privacy

- No Firebase Admin credentials, Supabase service-role keys or other privileged secrets belong in the desktop bundle.
- Existing device credentials are stored using Windows Credential Manager.
- Deep links are restricted to the official HTTPS Exam Tracker host.
- The companion does not capture screenshots, keystrokes, browser history, or names/content of running applications.
- Idle monitoring only reads Windows' last-input timestamp locally and emits a threshold signal; it does not record what was typed or which app was active.
- Startup, notifications, idle pausing, global shortcuts and tray behaviour remain user-controlled.
- Local changes are clearly distinguished from cloud-synchronised changes.
