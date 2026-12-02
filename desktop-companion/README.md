# JEE Tracker Companion (Windows)

A Windows system-tray companion for the JEE Tracker website.

## What it does

- Pairs to the existing Google-linked tracker account with a single-use, ten-minute code.
- Stores a revocable random device credential in Windows Credential Manager, not a Google password or Supabase session token.
- Checks the server immediately when the companion starts, then polls every 10 seconds while it is running.
- Reconciles today's unfinished tasks and Flow heartbeat against the latest cloud backup; it does not need an open browser tab.
- Catches up a reminder that the server delivered while this PC was off, once the PC reconnects.
- Escalates unfinished daily PYQ targets to 15-minute evening reminders after 6:00 PM local time.
- Plays a looping native Windows audio alarm when the server records a new accountability reminder.
- Opens an alarm window with Start Study, Snooze 5 min, and Skip This Reminder actions.
- Hides to the system tray when its window is closed.
- Supports opt-in launch at Windows sign-in. Keep the startup toggle enabled for automatic PC-start checks.

The companion does not edit tasks, mark tasks complete, create Flow sessions, or change Flow timer state. Start Study opens the website; the user starts Flow there. The companion reads the latest cloud backup, so make sure the tracker has synced recent edits before closing the browser.

## Pairing

1. Sign in to the JEE Tracker website.
2. Open Settings -> Reminders -> Windows desktop accountability alarm.
3. Generate a pairing code.
4. Enter it in this companion within ten minutes.
5. The desktop appears in the website's connected desktop list and can be revoked there.

## Build locally (Windows)

Install Node.js 22 and Rust stable with the MSVC target. Then run:

    cd desktop-companion
    npm install
    npx tauri icon icons/tracker.svg --output src-tauri/icons
    npm run tauri dev

Build the installer with:

    npm run tauri build

## CI installer

The workflow .github/workflows/build-desktop-companion.yml builds a Windows NSIS installer when desktop files change, and can also be started manually from GitHub Actions. Download the jee-tracker-companion-windows artifact from the completed run.

The installer is currently unsigned; Windows SmartScreen may show an unknown-publisher warning. Only install a build obtained from this repository's Actions artifact.