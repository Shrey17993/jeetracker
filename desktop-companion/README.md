# JEE Tracker Companion (Windows)

A Windows system-tray companion for the JEE Tracker website.

## What it does

- Pairs to the existing Google-linked tracker account with a single-use, ten-minute code.
- Stores a revocable random device credential in Windows Credential Manager, not a Google password or Supabase session token.
- Enables launch at Windows sign-in on first launch by default; the startup checkbox can turn this off later.
- Starts checking the account immediately, then polls the server every 10 seconds while Windows and the companion are running. The browser does not need to be open.
- Reads the saved account backup for today's unfinished tasks and PYQ targets, and checks the server's active-Flow heartbeat.
- Plays a looping native Windows audio alarm when a 30-minute accountability reminder becomes due, including a reminder that elapsed while the PC was shut down or offline.
- Escalates unmet daily PYQ targets: every 15 minutes from 6 p.m., every 10 minutes from 8 p.m., and every 5 minutes from 10 p.m. local time, provided Flow is off.
- Opens an alarm window with Start Study, Snooze 5 min, and Skip This Reminder actions. Start Study and Open JEE Tracker launch the installed Brave browser directly, even if Windows' generic browser association points elsewhere.
- Hides to the system tray when its window is closed; the poller continues running until the user quits the companion.

The companion does not edit tasks, mark tasks complete, create Flow sessions, or change Flow timer state. Start Study opens the website; the user starts Flow there.

The connected window shows a read-only snapshot of the website’s current daily execution queue. Task order, priorities, and completion remain owned by the tracker. Repeated polling of an unresolved reminder does not repeatedly steal focus; Flow suppression resets the alarm guard so an unresolved reminder can surface again after Flow ends.

Current companion version: **0.3.2**.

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