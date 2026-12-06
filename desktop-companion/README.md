# Exam Tracker Desktop (Windows)

**Your preparation, always within reach.**

The Windows desktop companion is being evolved from a reminder/alarm utility into an optional execution workspace for Exam Tracker. The website remains the preparation source of truth; the desktop app is intended to make the student's tasks and focus sessions accessible without keeping the browser open.

## Current branch

This branch is an in-progress product transformation, not a production-ready replacement for the existing installer.

Implemented in this branch:
- Premium black, charcoal and orange desktop workspace.
- Overview, task, focus, quick-note, study-history and settings views.
- Local task and note capture with visible local-only state.
- Timestamped focus-session event model with idempotent event IDs and sequence validation.
- Monotonic elapsed-time checkpoints; wall-clock timestamps are audit metadata only.
- Explicit recovery of an active session as interrupted after application restart.
- Tray command centre actions for dashboard, tasks, focus controls, quick capture, Study Rooms and quit.
- Opt-in Windows startup; startup is not silently enabled on first launch.
- Default Windows URL handler for website links, so Brave is respected when configured as the default browser.
- Pairing credential continues to use Windows Credential Manager.

Not yet complete and deliberately not represented as complete:
- Verified shared task/session synchronisation with the production website.
- Offline queue delivery and conflict resolution against the canonical cloud workspace.
- Floating focus window and position persistence.
- Native Windows notification scheduling and per-category preferences.
- Windows lock/sleep/idle detection and native timer continuity.
- SQLite-backed local event store (the current preview persists local workspace data in the WebView store).
- Multi-exam profile hydration from the website.
- Study-room state synchronisation.
- Signed auto-updates, staged rollout and complete installation/recovery QA.

The account pairing API and browser cloud backup schema must be verified against the actual production Supabase project before the desktop app is allowed to claim that it is synchronised. Do not deploy new schema or Edge Function changes into a database until the Vercel production SUPABASE_URL and the target Supabase project are confirmed to match.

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

## Session engine contract

See [src/session-engine.ts](src/session-engine.ts) and [tests/session-engine.test.mjs](tests/session-engine.test.mjs).

The native runtime must measure each active segment with a monotonic clock and persist a checkpoint before attempting a network request. Event IDs remain stable across retries. A restart must recover a running session as interrupted rather than silently crediting unknown offline time.

## Security and privacy

- No Firebase Admin credentials, Supabase service-role keys, or other privileged secrets belong in the desktop bundle.
- Device credentials are stored through Windows Credential Manager.
- The companion must not take screenshots, capture keystrokes, inspect browser history, or secretly monitor applications.
- Startup and background behaviour must be explicit and user-controllable.
- Local-only changes must remain visibly distinguished from successfully synchronised changes.
