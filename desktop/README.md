# Sauti Salama desktop app

The suite in its own window, with a built-in browser like T3 Code's.

- **Stays signed in.** The suite and every browser tab share one saved session on disk. Session-only
  cookies are given a 400-day expiry as they are set, and cookies are written to disk two seconds after
  any change, so a crash does not lose a login. Open tabs, the window size and site permissions come
  back after a restart.
- **Links open inside the app.** A link that would open a new tab or window (or leave the suite) opens
  in the browser panel. Sign-in pages (Google, Supabase, Microsoft and the like) are allowed in the suite
  window so connecting accounts still works. Real popups, such as "Sign in with Google" on another site,
  stay popups because the page needs them. Right-click a link to open it in your usual browser instead.
- **The panel** is `components/desktop/DesktopBrowser.tsx` in the web app. It renders only when
  `window.sautiDesktop` exists (set by `src/preload.ts`), so the website is unchanged in a normal browser.
  Open it from the quick-actions dock, File > Open browser, or Ctrl+Shift+B.

## Run and build

```sh
cd desktop
npm install
node node_modules/electron/install.js   # npm's install-script guard skips Electron's own download
npm start                               # against https://www.sautisalama.org
npm run dev                             # against http://localhost:3000 (run `npm run dev` in the root first)
npm run dist:win                        # installer in desktop/release (dist:mac / dist:linux on those systems)
```

`SAUTI_URL` (or `--url=...`) points the app at another copy of the suite.

## Known limits

- The page is a native view drawn over the panel, so anything from the suite that would sit on top of it
  (dialogs, menus) makes the page step aside until it closes.
- Screen sharing picks the system picker where the OS has one, otherwise the main screen.
- No auto-update or code signing yet: Windows SmartScreen will warn on the first install.
