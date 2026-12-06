# Exam Tracker Desktop ↔ Website Integration Contract

Status: implementation brief for coordination with the website owner/AI. This document does **not** create or migrate a database schema.

## Product boundary

- The website is authoritative for adaptive planning, task order, backlog recovery, revision planning, mastery estimates, test analysis and upcoming priorities.
- Desktop is responsible for executing the chosen work: native session controls, task actions, local session/task event persistence, notification delivery, tray/quick panel and offline recovery.
- Desktop must not rank chapters, invent recommendation reasons, calculate mastery, or modify the adaptive plan independently.
- The desktop quick panel preserves the order supplied by the website. Until the website supplies an explicit recommendation object, it labels the first scheduled item as “Next on your plan”, not “AI recommended”.

## Existing website contract observed in `index.html`

The website currently creates a whole-workspace backup payload with:

```js
{
  format: "jee2027-tracker-cloud-backup",
  version: 1,
  exportedAt: "<ISO timestamp>",
  state: <existing website state>,
  lectureProgress: <existing local progress>,
  searchHistory: <existing local search history>
}
```

Existing backup access in the website source uses:

- Table: `public.jee_tracker_backups`
- Read: `select('payload,updated_at,revision').eq('user_id', cloudUser.id).maybeSingle()`
- Write RPC: `save_jee_tracker_backup({ p_payload, p_expected_updated_at })`
- Realtime: `postgres_changes` on `public.jee_tracker_backups`, filtered by the signed-in user's `user_id`
- Conflict handling: compare `updated_at` with the revision last observed by this device; never overwrite a newer remote copy silently.

The current website task objects observed in source use the existing task identifier and fields including:

- `id` (stable task identifier)
- `date` (scheduled date, YYYY-MM-DD)
- `subject`
- `kind`
- `title`
- `minutes`
- `priority` (where present)
- `done`
- `notes`
- `actualSeconds` (where present in execution/summary logic)

The desktop adapter preserves `id` and maps `date` to the desktop's due-date display. It does not generate a replacement task ID.

### Inputs the website must explicitly provide before full adaptive integration

The current task record/state inspected does not expose all of the following as a stable contract:

1. A stable active `examProfileId` on each task or its containing profile. The current website source is JEE-specific and has no explicit exam-profile identity on the task record.
2. An explicit `recommendedTaskId` (or equivalent canonical next-action reference), plus the website-generated `recommendationReason`.
3. A `plannerRevision` or equivalent monotonic plan revision to distinguish a fresh adaptive replan from an older cached task list.
4. A canonical upcoming test/deadline record, with stable ID, date and the website-computed reminder policy.
5. The authoritative semantics for partial completion and deferral, including whether/how these should update the existing `notes`, `date`, `done` and `actualSeconds` fields.

Desktop must not infer these fields or write a competing representation. The desktop-side task adapter accepts a verified exam-profile ID and an authoritative snapshot revision as required inputs; it rejects the import if the profile identity is missing.

## Desktop event contract (currently local)

### Focus session events

The session reducer records events with stable `eventId`, `sessionId`, strictly increasing per-session `sequence`, event `kind`, `occurredAt`, device-local `localDate`, `utcOffsetMinutes`, optional monotonic `elapsedMs`, task/exam/subject context and an `origin` of `desktop` or `website`.

Event kinds: `START`, `PAUSE`, `RESUME`, `CHECKPOINT`, `STOP`, `INTERRUPT`, `ADJUST`.

- Elapsed duration is accumulated from monotonic checkpoints, never from wall-clock subtraction.
- Checkpoints are local; do not write a cloud record every second.
- Paused and locked/sleep/idle intervals are excluded according to the user's settings.
- Every local retry retains the same event ID.
- A duplicate event ID is a no-op.
- A recovered running session is marked interrupted; time during application downtime is not guessed.

### Task execution events

Desktop locally records `TASK_STARTED`, `TASK_PARTIAL`, `TASK_COMPLETED`, `TASK_REOPENED` and `TASK_DEFERRED`, each with stable `eventId`, the existing `taskId`, timestamp, `origin`, and optional `sessionId`, progress note or old/new schedule date.

- Repeated delivery of the same event ID is a no-op.
- Completing a task is idempotent; starting/stopping a session does not automatically imply completion or mastery.
- Partial progress stays incomplete and retains a short progress note.
- Deferral records the old and new date locally.
- Starting or recording partial progress after a deferral clears the obsolete deferred-state marker; the task's scheduled date remains separately represented.
- Task-linked focused seconds are accumulated separately from estimated/planned minutes.

These task events and session events are currently durable in the desktop app-data snapshot and pending-operation queue. They are **not yet being transmitted to the website**.

## Offline and conflict rules

- Local snapshots are atomic and maintain a rolling recovery history.
- Pending operations have stable operation IDs and are retained until a future verified server acknowledgement.
- Desktop must never show “Synced” for locally saved work.
- The current branch has durable queuing but does not yet have a verified cloud endpoint to retry against. No retry worker or automatic conflict merge is claimed as complete.
- When the website bridge is agreed and available, sync must use the existing backup revision/optimistic-lock path or a website-approved endpoint. The desktop may only remove a pending operation after the server acknowledges that exact operation ID.
- If the website revision advances while desktop has unsynced local activity, preserve both sides and require an explicit conflict resolution; never replace the website plan with stale desktop cache.
- No new shared table, RPC, Edge Function, Firebase project or parallel identity system is authorised by this document.

## Current backend verification and blocker

During this work, the connected Supabase project named `jeetracker` was inspected. Its visible public schema contained `profiles`, `rooms`, `room_members` and `focus_sessions`; the inspected project had no `jee_tracker_backups` table or listed Edge Functions. A second project named `exam-tracker-platform` was empty. The desktop's existing pairing code also expects a `jee-tracker-push` Edge Function for device claim/revocation, but that function was not present in the inspected project.

The production Vercel `SUPABASE_URL` is stored as a secret, so this work did not reveal or guess its value. Neither project was altered. The empty project is not used as a substitute.

Before implementing server-side sync, the website owner/AI must confirm the actual production Supabase project, deploy/verify the website's existing backup resources there, and approve the device-pairing and event-delivery contract. No credentials or service-role keys belong in the desktop binary.

## Study Rooms

The desktop currently opens the website's existing Flow/Study Rooms page. It does not create a parallel room system. Presence, authoritative room timer, join/leave and reconnection remain website-owned and are not yet available inside the desktop because there is no verified desktop account/session bridge.

No PC screen sharing, screenshots, keystrokes, app-usage tracking or hidden monitoring is part of this product.

## Integration acceptance tests required before release

| Scenario | Current state |
|---|---|
| Website task appears in desktop with same task ID | Adapter exists; live hydration blocked |
| Desktop starts website task | Local session/task events implemented; website write not connected |
| Desktop completion updates website | Local idempotent event implemented; website write not connected |
| Resuming deferred work clears stale deferral state | Reducer regression tests added; latest Windows CI pending |
| Future-dated work does not displace tasks already due | Source-order-preserving selector and unit tests added; latest Windows CI pending |
| Website adaptive replan refreshes desktop | Blocked on authoritative snapshot/bridge and plan revision |
| Session continues after browser closes | Desktop session runs independently; native Windows QA still required |
| Pause/resume preserves elapsed time | Reducer and unit tests; Windows manual QA still required |
| Offline activity survives restart | Local durable queue/snapshots implemented; restart QA still required |
| Reconnect delivers each event once | Blocked on verified endpoint and server idempotency |
| Cross-device changes do not overwrite newer state | Website already has optimistic backup conflict logic; desktop integration not connected |
| Default browser opens task/page | Windows Shell default-handler implementation; Brave must be manually verified on Windows |
| Shared room presence/group timer | Website deep-link only; desktop room-state bridge not connected |

## Release policy

Do not replace the currently distributed companion or merge this feature branch until the latest Windows CI run passes, a signed installer is produced, and the release acceptance report records the Windows manual tests as pass/fail. This branch is a draft, not a production release.
