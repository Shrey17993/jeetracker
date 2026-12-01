/* JEE Tracker background accountability notifications.
 * This worker only displays push notifications and opens the tracker.
 * It never reads or writes tracker tasks, Flow sessions, or local storage.
 */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("push", (event) => {
  let payload = {};
  try { payload = event.data ? event.data.json() : {}; }
  catch { payload = { body: event.data ? event.data.text() : "You have unfinished study tasks." }; }
  const title = String(payload.title || "JEE Tracker reminder");
  const options = {
    body: String(payload.body || "Your study tasks are waiting."),
    tag: String(payload.tag || "jee-accountability"),
    renotify: false,
    requireInteraction: true,
    timestamp: Number(payload.sentAt) || Date.now(),
    data: { url: "https://jeetracker-fawn.vercel.app/" }
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = "https://jeetracker-fawn.vercel.app/";
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const client of windows) {
      if (client.url.startsWith(target)) {
        await client.focus();
        return;
      }
    }
    await self.clients.openWindow(target);
  })());
});
