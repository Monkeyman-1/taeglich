const CACHE = "taeglich-v22";
const FILES = ["./", "./index.html", "./vocab.json", "./manifest.webmanifest?v=3", "./icon-192.png?v=3", "./icon-512.png?v=3", "./icon-512-maskable.png?v=3", "./badge-96.png"];
self.addEventListener("install", (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).catch(() => {}));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET") return;
  const url = new URL(e.request.url);
  if (url.origin !== self.location.origin) return;
  // The app is one HTML file and one data file. Serving either cache-first pins
  // users to an old build — or an old word list — forever. Network-first keeps
  // them current and still falls back to cache when offline.
  const isShell = e.request.mode === "navigate" || url.pathname.endsWith("/") || url.pathname.endsWith("/index.html");
  const isVocab = url.pathname.endsWith("/vocab.json");
  if (isShell || isVocab) {
    const key = isVocab ? "./vocab.json" : "./index.html";
    e.respondWith(
      fetch(e.request).then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(key, copy)).catch(() => {});
        return res;
      }).catch(() => caches.match(key).then((hit) => hit || (isShell ? caches.match("./") : undefined)))
    );
    return;
  }
  // icons and the manifest are versioned by the cache name, so cache-first is fine
  e.respondWith(
    caches.match(e.request).then((hit) => hit || fetch(e.request).then((res) => {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(e.request, copy)).catch(() => {});
      return res;
    }))
  );
});

/* ---------- reminders ---------- */
function idbGetState() {
  return new Promise((resolve) => {
    const req = indexedDB.open("taeglich-notif", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("state");
    req.onsuccess = () => {
      const db = req.result;
      try {
        const tx = db.transaction("state", "readonly");
        const rq = tx.objectStore("state").get("current");
        rq.onsuccess = () => resolve(rq.result || null);
        rq.onerror = () => resolve(null);
      } catch (e) {
        resolve(null);
      }
    };
    req.onerror = () => resolve(null);
  });
}
function idbPutState(doc, key) {
  return new Promise((resolve) => {
    const req = indexedDB.open("taeglich-notif", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("state");
    req.onsuccess = () => {
      const db = req.result;
      try {
        const tx = db.transaction("state", "readwrite");
        tx.objectStore("state").put(doc, key || "current");
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch (e) {
        resolve();
      }
    };
    req.onerror = () => resolve();
  });
}
// Real push, sent by .github/workflows/reminders.yml while the app is closed. It
// has no payload; the wording is chosen here from what this phone knows. Chrome
// requires every push to show something, so a day already done gets a quiet line.
// A push can't say it is a test, so a push that would be silent asks GitHub whether
// someone just pressed "Run workflow". Without an answer it stays silent.
async function isTestPush() {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), 4000);
  try {
    const res = await fetch("https://api.github.com/repos/Monkeyman-1/taeglich/actions/workflows/reminders.yml/runs?event=workflow_dispatch&per_page=1", { signal: stop.signal, cache: "no-store" });
    const run = (await res.json()).workflow_runs[0];
    return !!run && (run.status !== "completed" || Date.now() - Date.parse(run.updated_at) < 10 * 60000);
  } catch (e) {
    return false;
  } finally {
    clearTimeout(timer);
  }
}
async function onPush() {
  const doc = (await idbGetState()) || {};
  const today = new Date().toISOString().slice(0, 10);
  const away = doc.lastDay ? Math.round((Date.parse(today) - Date.parse(doc.lastDay)) / 86400000) : 0;
  // the saved count only resets at the next session, so a missed day means 0 here
  const streak = away > 1 ? 0 : doc.streak || 0;
  const days = streak + (streak === 1 ? " Tag" : " Tage");
  let title = "Zeit für Deutsch · time for German";
  let body = streak > 0 ? days + " Streak. Keep it going, a few minutes is enough." : "A few minutes is enough. Los geht's!";
  const done = doc.lastDay === today;
  // after a lapse the evening push has nothing new to say, so it doesn't buzz again
  let quiet = done || (away > 1 && doc.lastNotified === today);
  if (done) {
    title = "Heute geschafft · done for today";
    body = days + " Streak. Bis morgen · see you tomorrow.";
  } else if (doc.streakOn && streak > 0 && new Date().getHours() >= 20) {
    title = "Dein Streak ist in Gefahr · streak at risk";
    body = days + " Streak ends tonight. One quick session saves it.";
  } else if (away >= 7) {
    title = "Lange nicht gesehen · long time no see";
    body = "It's been " + (away < 14 ? away + " days" : Math.floor(away / 7) + " weeks") + ". Your words need a refresh, so let's bring them back.";
  } else if (away > 1) {
    title = "Weißt du es noch? · still remember?";
    body = "It's been " + away + " days. Catch your last words before they slip.";
  }
  if (quiet && await isTestPush()) {
    quiet = false;
    title = "Test angekommen · test received";
    body = "Reminders reach this phone, even when it's asleep.";
  }
  await self.registration.showNotification(title, {
    body,
    icon: "icon-192.png?v=3",
    badge: "badge-96.png",
    tag: "taeglich-reminder",
    renotify: !quiet,
    silent: quiet
  });
  await idbPutState(Date.now(), "lastPush");
  if (doc.lastDay !== undefined) await idbPutState({ ...doc, lastNotified: today });
}
self.addEventListener("push", (e) => e.waitUntil(onPush()));

// Fallback without push: Chrome decides if and when this runs.
async function checkAndNotify() {
  const doc = await idbGetState();
  if (!doc) return;
  const today = new Date().toISOString().slice(0, 10);
  if (doc.lastDay === today) return;
  if (doc.lastNotified === today) return;
  const now = new Date();
  const hhmm = String(now.getHours()).padStart(2, "0") + ":" + String(now.getMinutes()).padStart(2, "0");
  const streakLate = doc.streakOn && now.getHours() >= 20;
  const dailyDue = doc.dailyOn && hhmm >= (doc.dailyTime || "18:00");
  if (!streakLate && !dailyDue) return;
  await self.registration.showNotification(streakLate ? "Dein Streak ist in Gefahr" : "Zeit für Täglich", {
    body: streakLate ? (doc.streak || 0) + " Tage Streak — heute noch nicht geübt." : "Ein paar Minuten Deutsch üben?",
    icon: "icon-192.png?v=3",
    badge: "badge-96.png",
    tag: "taeglich-reminder"
  });
  doc.lastNotified = today;
  await idbPutState(doc);
}
self.addEventListener("periodicsync", (e) => {
  if (e.tag === "daily-check") e.waitUntil(checkAndNotify());
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(
    self.clients.matchAll({ type: "window" }).then((list) => {
      for (const c of list) if ("focus" in c) return c.focus();
      if (self.clients.openWindow) return self.clients.openWindow("./index.html");
    })
  );
});
