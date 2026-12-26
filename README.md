# Täglich — Deutsch

A German app that starts from hello: short lessons that teach before they ask, spaced repetition, mini games, and a night city where every word learned lights a window. Built as a single-page, installable PWA. No build step — `index.html` is the whole app, and `vocab.json` is the word list.

> Changing the code or adding words? Read **[CLAUDE.md](CLAUDE.md)** first — it documents the data schema, how cards are generated, and the caching rules that decide whether your change ever reaches a phone.

## Adding words

Words live in `vocab.json`, not in the HTML. Append to `items`, then:

```bash
node tools/validate-vocab.mjs
```

No code change is needed. A new CEFR level or topic creates its own filter tab
and progress row automatically. Word-order (`t: "o"`) and case (`t: "c"`)
drills live in the same file. The schema and card-generation rules are in
[CLAUDE.md](CLAUDE.md#item-schema).

## One-time setup: enable GitHub Pages

1. In this repo on GitHub: **Settings → Pages**.
2. Under **Build and deployment → Source**, choose **GitHub Actions**.
3. Push to `main` (or this branch) — the `Deploy to GitHub Pages` workflow (`.github/workflows/deploy.yml`) will publish the site automatically.
4. Your live URL will be `https://<username>.github.io/<repo>/` (shown in the Actions run and in Settings → Pages).

## Installing on your phone

1. Open the GitHub Pages URL in Chrome on Android.
2. Tap the menu (⋮) → **Add to Home screen** / **Install app**.
3. It now runs full-screen from your home screen like a native app.

## How updates reach your phone

The app registers a service worker (`sw.js`) that caches its files for offline use. Every time you (or Claude) push a change to `main`:

1. GitHub Actions redeploys the site.
2. Next time your phone opens the app (or Chrome does its periodic background check), it fetches the updated `sw.js`, installs it, and swaps in the new files.

**To force an immediate update** after pushing a change, fully close the app and reopen it (or pull to refresh) — twice if the change doesn't appear the first time, since the first load activates the new service worker and the second load serves the new content.

`index.html` and `vocab.json` are served **network-first**, so new releases and
new words reach installed copies on their own. If you add another file that
changes between releases, put it on that same path in `sw.js` — anything left
cache-first will pin users to a stale copy indefinitely.

### If a push doesn't appear at all

Check that the deploy actually ran: **Actions → Deploy to GitHub Pages**. The
workflow only fires for the branches listed in `.github/workflows/deploy.yml`,
and GitHub Pages will only publish from the repository's **default** branch —
a push to any other branch builds nothing, however healthy the commit looks.

## Reminders on your phone

A web app cannot wake itself up, so reminders are sent from outside: the
`Reminders` workflow pushes to the phone through Chrome, even with the app closed.

1. In the app, open **Einstellungen → Erinnerungen**, tap **Handy verbinden**,
   choose your times, then **Code kopieren**.
2. On GitHub, **Settings → Secrets and variables → Actions → New repository
   secret**. Name it `PUSH_CODE` and paste the code.
3. **Actions → Reminders → Run workflow** sends a test push. Pick how many minutes
   it should wait, then close the app and lock the phone. A test always buzzes,
   even if you have already practised today.

Changed a time, switched a reminder on or off, or reinstalled the app? Copy the
code again and update the secret. To stop all pushes, delete the secret.

GitHub may start scheduled runs late, so a reminder can occasionally be delayed
or missed. It also switches schedules off after 60 days without repository
activity; re-enable it on the Actions page. If the phone loses its subscription,
the workflow run fails with a message saying to reconnect.

### If notifications show a browser's logo

Android labels a notification with the app that posts it. The app supplies its own
icon and badge, but a browser can still put its logo beside them. To change browser
without losing progress: **Me → Settings → Fortschritt** saves a progress file in the
old browser and loads it in the new one. Then connect the phone there and replace the
`PUSH_CODE` secret, because each browser has its own.

## Sound

Every cue the app plays is defined in one place: the `CUES` table in the
`sound effects` section of `index.html`, played through the single `useSound`
hook that lessons and games share. To retune a sound, change its entry in
`CUES` — don't schedule oscillators at the call site, or modes will drift apart.

Cues are mixed for a phone speaker rather than headphones: everything sits above
~590Hz (a small speaker can barely move air below that), layers are summed hot
and driven into a soft-clip curve to raise average level, and a rumble filter
plus a waveshaper output ceiling keep the result bounded to 0.98 with no
clipping. The comments in that section record what was measured and why.

## Local development

Just open `index.html` in a browser, or serve the folder locally (`python3 -m http.server`) since service workers require `http(s)://`, not `file://`.
