# Discord Activity URL Mappings

The embedded JEE Tracker workspace uses Supabase for authentication, the shared room, checklist synchronization, and realtime updates.

Discord Activities run behind a network proxy. Direct requests to external Supabase hosts are blocked unless the host is explicitly mapped in the Discord Developer Portal.

## Required mapping

In Discord Developer Portal:

1. Open the JEE Tracker application.
2. Open **Activities → URL Mappings**.
3. Add this mapping:

| Prefix | Target |
| --- | --- |
| `/supabase-api` | `jvdqndgupmgjktqqscdc.supabase.co` |

4. Save the mapping.
5. Keep the existing `/api` and `/supabase` mappings. Do not replace them: `/api` serves the JEE Tracker configuration endpoint, and `/supabase` is used to load the browser SDK from jsDelivr.
6. Close and relaunch the Activity.

The tracker patches fetch, XMLHttpRequest, and WebSocket requests inside the embedded iframe so requests to `https://jvdqndgupmgjktqqscdc.supabase.co` are sent through the same-origin `/supabase-api` path. The Discord proxy then forwards them to Supabase.

## Security notes

- The target is the Supabase project API host, not a service-role endpoint.
- The browser continues to use only the public publishable/anon key.
- Supabase RLS and RPC permission checks remain in force.
- The short-lived OAuth handoff token remains single-use; the handoff table is not directly readable by browser roles.
- The canonical website does not use the Discord proxy rewrite.
