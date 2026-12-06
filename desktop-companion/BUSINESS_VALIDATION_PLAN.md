# Exam Tracker Desktop — Business Validation Plan

This plan validates the companion as an execution layer for the website, not as a separate productivity product. It does not authorise new shared database tables or telemetry without the website owner/AI's approval.

## Five risks and measurable signals

| Risk | What to validate | Primary signal | Guardrail |
|---|---|---|---|
| Activation friction | Does the desktop make it faster to start the next planned task? | Median time from opening Today Glance/quick launcher to a task-linked focus start | Do not count unplanned app opens as study |
| Product overlap | Does desktop add execution utility without becoming a second planning product? | Share of desktop sessions started from website-provided tasks vs unlinked sessions | Website retains roadmap, priority and mastery authority |
| Retention | Does the companion become a useful daily execution surface? | Desktop-originated focus days in D1/D7 cohorts | Measure study activity, not notification clicks or screen time |
| Trust/reliability | Can students trust study-time and offline records? | Lost events, duplicate event IDs, correction frequency, offline recovery success | Release blocker: zero silent data loss and no inflated idle/sleep time |
| Integration credibility | Does the desktop reflect the website's latest plan without stale overwrites? | Snapshot revision freshness and conflict-free update rate | Never upload a stale plan or silently replace remote state |

## Safe event vocabulary

The desktop currently writes fixed, non-content diagnostic markers locally:

- `quick-launcher-opened`
- `today-glance-opened`
- `task-started`
- `task-completed`
- `task-partial`
- `task-deferred`
- `session-started`
- `session-paused`
- `session-resumed`
- `session-stopped`
- `session-interrupted`
- `workspace-snapshot-failed`

The event log contains only a timestamp, level, fixed event code, app version and platform. It does not contain task titles, subject/chapter text, notes, auth tokens, visited URLs or general computer activity. It remains local; there is no automatic telemetry upload in this branch.

## Validation cohort

Use a small opt-in pilot after the cloud bridge and Windows release are verified. Recruit students already using Exam Tracker rather than asking them to adopt a second planning system.

Collect only the approved app events needed for the signals above, with explicit analytics consent. Compare the desktop-enabled cohort to their own pre-pilot baseline or a matched website-only cohort. Do not use mastery or exam outcomes as short-term proof of desktop value; those are affected by many other factors and remain website-owned.

## Decision gates

- **Activation:** the compact surface must shorten the time from selecting the next task to starting a focus session compared with opening the full website.
- **Retention:** desktop use must correlate with repeat focus sessions, not just app opens or notifications.
- **Trust:** queue recovery and idempotency tests plus the manual Windows offline/restart matrix must pass before the pilot.
- **Integration:** only the website's authoritative plan and user/task identifiers may be displayed as such; local tasks must remain labelled as local.
- **Privacy:** no screenshots, keylogging, browser history, running-app names or hidden usage monitoring. No analytics uploads before explicit consent and a website-approved event contract.
