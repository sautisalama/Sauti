import {
	app,
	BrowserWindow,
	Menu,
	clipboard,
	desktopCapturer,
	dialog,
	ipcMain,
	session,
	shell,
	type IpcMainEvent,
	type IpcMainInvokeEvent,
	type MenuItemConstructorOptions,
	type Rectangle,
	type Session,
	type WebContents,
} from "electron";
import path from "node:path";
import { keepSessionCookies } from "./cookies";
import { readJson, writeJson } from "./store";
import { BrowserTabs, isWeb } from "./tabs";

/** The suite this app opens. SAUTI_URL (or --url=...) points it somewhere else, e.g. a local dev server. */
const SUITE_URL = (process.env.SAUTI_URL || process.argv.find((a) => a.startsWith("--url="))?.slice(6) || "https://www.sautisalama.org").replace(/\/$/, "");
const SUITE_ORIGIN = new URL(SUITE_URL).origin;
/** The suite answers on both sautisalama.org and www.sautisalama.org. */
const sameSite = (origin: string) => origin.replace("://www.", "://") === SUITE_ORIGIN.replace("://www.", "://");
const START = `${SUITE_URL}/dashboard/mjengo`;
/** One saved session for the suite and every browser tab: cookies, storage and logins live on disk. */
const PARTITION = "persist:sauti";
const PRELOAD = path.join(__dirname, "preload.js");

/** Sign-in pages the suite itself goes through; the suite window may visit these and come back. */
const SIGN_IN_HOSTS = [
	/(^|\.)accounts\.google\.com$/,
	/(^|\.)supabase\.co$/,
	/(^|\.)login\.microsoftonline\.com$/,
	/(^|\.)login\.live\.com$/,
	/(^|\.)appleid\.apple\.com$/,
	/^github\.com$/,
	/(^|\.)checkout\.stripe\.com$/,
	/(^|\.)paystack\.(co|com)$/,
];

let win: BrowserWindow | null = null;
let tabs: BrowserTabs | null = null;
const pendingUrls: string[] = [];

const isSuite = (url: string) => { try { return sameSite(new URL(url).origin); } catch { return false; } };
const isSignIn = (url: string) => { try { const h = new URL(url).hostname; return SIGN_IN_HOSTS.some((r) => r.test(h)); } catch { return false; } };

if (!app.requestSingleInstanceLock()) {
	app.quit();
} else {
	app.on("second-instance", (_e, argv) => {
		argv.filter(isWeb).forEach(openLink);
		if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
	});
	app.on("open-url", (e, url) => { e.preventDefault(); openLink(url); });
	process.argv.slice(1).filter(isWeb).forEach((u) => pendingUrls.push(u));
	app.whenReady().then(start);
}

/** Every outside link ends up here: a tab in the built-in browser. */
function openLink(url: string): void {
	if (!isWeb(url)) return;
	if (isSuite(url) && win) { void win.webContents.loadURL(url); return; }
	if (tabs) tabs.open(url);
	else pendingUrls.push(url);
}

let prepared = false;

function start(): void {
	if (!prepared) {
		prepared = true;
		prepareSession(session.fromPartition(PARTITION));
		registerIpc();
		buildMenu();
	}

	const saved = readJson<{ bounds?: Rectangle; maximized?: boolean }>("window.json", {});
	win = new BrowserWindow({
		...(saved.bounds ?? { width: 1400, height: 900 }),
		minWidth: 900,
		minHeight: 600,
		title: "Sauti Salama",
		icon: path.join(__dirname, "..", "build", "icon.png"),
		autoHideMenuBar: true,
		backgroundColor: "#f7f7f5",
		show: false,
		webPreferences: { partition: PARTITION, preload: PRELOAD, sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: true },
	});
	if (saved.maximized) win.maximize();
	win.once("ready-to-show", () => win?.show());
	const keepWindow = () => { if (win && !win.isDestroyed()) writeJson("window.json", { bounds: win.getNormalBounds(), maximized: win.isMaximized() }); };
	win.on("resize", keepWindow);
	win.on("move", keepWindow);
	win.on("close", () => { keepWindow(); tabs?.saveNow(); });
	win.on("closed", () => { win = null; tabs = null; });

	const suite = win.webContents;
	tabs = new BrowserTabs(win, PARTITION, prepareContents);
	prepareContents(suite);

	// An outside link followed inside the suite window opens in a tab, so the suite never leaves.
	// Sign-in pages are the exception: the suite goes there and comes back.
	suite.on("will-navigate", (e) => {
		const url = e.url;
		if (isSuite(url) || isSignIn(url) || !isSuite(suite.getURL())) return;
		if (isWeb(url)) { e.preventDefault(); openLink(url); }
	});
	// A full page load of the suite takes the panel away with it; hide the tab until the panel is back.
	suite.on("did-start-navigation", (details) => { if (details.isMainFrame && !details.isSameDocument) tabs?.setBounds(null); });

	tabs.restore();
	pendingUrls.splice(0).forEach(openLink);
	void suite.loadURL(START);
}

function prepareSession(ses: Session): void {
	keepSessionCookies(ses);
	// Look like plain Chrome: Google and others refuse to sign in browsers that name themselves Electron.
	const ua = ses.getUserAgent().replace(/\sElectron\/\S+/, "").replace(new RegExp(`\\s${app.getName().replace(/[^\w-]/g, "\\$&")}/\\S+`), "");
	ses.setUserAgent(ua);
	app.userAgentFallback = ua;

	// The suite gets what it asks for (camera and microphone for meetings, notifications, clipboard).
	// Other sites ask the person once and the answer is remembered.
	const remembered = readJson<Record<string, boolean>>("permissions.json", {});
	const quiet = new Set(["fullscreen", "clipboard-sanitized-write", "pointerLock", "window-management"]);
	ses.setPermissionRequestHandler((wc, permission, callback, details) => {
		const origin = (() => { try { return new URL(details.requestingUrl).origin; } catch { return ""; } })();
		if ((origin && sameSite(origin)) || quiet.has(permission)) return callback(true);
		const key = `${origin}|${permission}`;
		if (key in remembered) return callback(remembered[key]);
		const owner = BrowserWindow.fromWebContents(wc) ?? win;
		const ask = { type: "question" as const, buttons: ["Allow", "Block"], defaultId: 0, cancelId: 1, message: `${new URL(origin || "about:blank").host || "This site"} wants to use ${describe(permission)}.`, checkboxLabel: "Remember for this site", checkboxChecked: true };
		void (owner ? dialog.showMessageBox(owner, ask) : dialog.showMessageBox(ask)).then(({ response, checkboxChecked }) => {
			const ok = response === 0;
			if (checkboxChecked) { remembered[key] = ok; writeJson("permissions.json", remembered); }
			callback(ok);
		});
	});
	// Screen sharing in meetings: the system picker where the OS has one, otherwise the main screen.
	ses.setDisplayMediaRequestHandler(
		(_req, callback) => {
			desktopCapturer.getSources({ types: ["screen", "window"] }).then((sources) => {
				const screen = sources.find((s) => s.id.startsWith("screen:")) ?? sources[0];
				callback(screen ? { video: screen, ...(process.platform === "win32" ? { audio: "loopback" as const } : {}) } : {});
			}).catch(() => callback({}));
		},
		{ useSystemPicker: true },
	);
}

function describe(permission: string): string {
	return ({ media: "your camera or microphone", geolocation: "your location", notifications: "notifications", "clipboard-read": "your clipboard", midi: "MIDI devices", midiSysex: "MIDI devices" } as Record<string, string>)[permission] ?? permission;
}

/** Wiring every page gets: where its links open, its right-click menu and its keyboard shortcuts. */
function prepareContents(wc: WebContents): void {
	wc.setWindowOpenHandler(({ url, disposition }) => {
		// Real popups (sign in with Google, payment windows) stay popups: the page needs them to report back.
		if (disposition === "new-window" && (isWeb(url) || url === "about:blank")) {
			return { action: "allow", overrideBrowserWindowOptions: { autoHideMenuBar: true, webPreferences: { partition: PARTITION, sandbox: true, contextIsolation: true, ...(isSuite(url) ? { preload: PRELOAD } : {}) } } };
		}
		if (isWeb(url)) {
			if (isSuite(url) && wc === win?.webContents) {
				// The suite opening one of its own pages in a new tab: a second suite window.
				return { action: "allow", overrideBrowserWindowOptions: { autoHideMenuBar: true, webPreferences: { partition: PARTITION, preload: PRELOAD, sandbox: true, contextIsolation: true } } };
			}
			tabs?.open(url, { activate: disposition !== "background-tab" });
			return { action: "deny" };
		}
		if (/^(mailto|tel|sms):/i.test(url)) void shell.openExternal(url);
		return { action: "deny" };
	});
	wc.on("did-create-window", (child) => prepareContents(child.webContents));

	wc.on("context-menu", (_e, p) => {
		const items: MenuItemConstructorOptions[] = [];
		if (p.linkURL && isWeb(p.linkURL)) {
			items.push({ label: "Open link in new tab", click: () => tabs?.open(p.linkURL) });
			items.push({ label: "Open link in your usual browser", click: () => void shell.openExternal(p.linkURL) });
			items.push({ label: "Copy link address", click: () => clipboard.writeText(p.linkURL) });
			items.push({ type: "separator" });
		}
		if (p.mediaType === "image" && p.srcURL) {
			items.push({ label: "Copy image", click: () => wc.copyImageAt(p.x, p.y) });
			items.push({ label: "Save image as…", click: () => wc.downloadURL(p.srcURL) });
			items.push({ type: "separator" });
		}
		for (const s of p.dictionarySuggestions.slice(0, 4)) items.push({ label: s, click: () => wc.replaceMisspelling(s) });
		if (p.misspelledWord) items.push({ label: "Add to dictionary", click: () => wc.session.addWordToSpellCheckerDictionary(p.misspelledWord) }, { type: "separator" });
		if (p.isEditable) items.push({ role: "cut", enabled: p.editFlags.canCut }, { role: "copy", enabled: p.editFlags.canCopy }, { role: "paste", enabled: p.editFlags.canPaste }, { role: "selectAll" });
		else if (p.selectionText) items.push({ role: "copy" });
		if (tabs?.isOwnTab(wc)) {
			items.push({ type: "separator" }, { label: "Back", enabled: wc.navigationHistory.canGoBack(), click: () => wc.navigationHistory.goBack() }, { label: "Reload", click: () => wc.reload() });
		}
		if (!app.isPackaged) items.push({ type: "separator" }, { label: "Inspect", click: () => wc.inspectElement(p.x, p.y) });
		while (items.length && items[items.length - 1].type === "separator") items.pop();
		if (items.length) Menu.buildFromTemplate(items).popup();
	});

	// Shortcuts while a browser tab has focus (the suite handles its own in the page).
	wc.on("before-input-event", (e, input) => {
		if (!tabs?.isOwnTab(wc) || input.type !== "keyDown") return;
		const mod = process.platform === "darwin" ? input.meta : input.control;
		const key = input.key.toLowerCase();
		const id = tabs.state().active;
		if (mod && key === "t") { e.preventDefault(); tabs.open(); }
		else if (mod && key === "w" && id !== null) { e.preventDefault(); tabs.close(id); }
		else if (mod && key === "l") { e.preventDefault(); win?.webContents.focus(); win?.webContents.send("browser:focus-address"); }
		else if ((mod && key === "r") || input.key === "F5") { e.preventDefault(); wc.reload(); }
		else if (input.alt && input.key === "ArrowLeft") { e.preventDefault(); if (wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack(); }
		else if (input.alt && input.key === "ArrowRight") { e.preventDefault(); if (wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward(); }
	});
}

/** Only the suite's own page in the main window may drive the browser. */
function fromSuite(e: IpcMainEvent | IpcMainInvokeEvent): boolean {
	return !!win && e.sender === win.webContents && !!e.senderFrame && isSuite(e.senderFrame.url);
}

function registerIpc(): void {
	const handle = (channel: string, fn: (...args: never[]) => unknown) =>
		ipcMain.handle(channel, (e, ...args) => (fromSuite(e) && tabs ? (fn as (...a: unknown[]) => unknown)(...args) : null));
	handle("browser:state", () => tabs?.state());
	handle("browser:open", (url?: string) => tabs?.open(typeof url === "string" && url ? url : "about:blank", { show: false }));
	handle("browser:close", (id: number) => tabs?.close(Number(id)));
	handle("browser:activate", (id: number) => tabs?.activate(Number(id)));
	handle("browser:navigate", (id: number, input: string) => tabs?.navigate(Number(id), String(input)));
	handle("browser:back", (id: number) => tabs?.back(Number(id)));
	handle("browser:forward", (id: number) => tabs?.forward(Number(id)));
	handle("browser:reload", (id: number) => tabs?.reload(Number(id)));
	handle("browser:stop", (id: number) => tabs?.stop(Number(id)));
	handle("browser:outside", (id: number) => tabs?.openOutside(Number(id)));
	handle("browser:focus", () => tabs?.focus());
	ipcMain.on("browser:bounds", (e, rect: Rectangle | null) => {
		if (!fromSuite(e) || !tabs) return;
		const ok = rect && [rect.x, rect.y, rect.width, rect.height].every((n) => Number.isFinite(n));
		tabs.setBounds(ok ? { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) } : null);
	});
}

function buildMenu(): void {
	const toSuite = (channel: string) => () => win?.webContents.send(channel);
	const template: MenuItemConstructorOptions[] = [
		...(process.platform === "darwin" ? [{ role: "appMenu" as const }] : []),
		{
			label: "File",
			submenu: [
				{ label: "Open browser", accelerator: "CmdOrCtrl+Shift+B", click: toSuite("browser:toggle") },
				{ label: "New tab", accelerator: "CmdOrCtrl+T", click: () => { tabs?.open(); } },
				{ type: "separator" },
				{ label: "Go to the suite", click: () => void win?.webContents.loadURL(START) },
				{ type: "separator" },
				process.platform === "darwin" ? { role: "close" } : { role: "quit" },
			],
		},
		{ role: "editMenu" },
		{
			label: "View",
			submenu: [
				{ role: "reload" },
				{ role: "forceReload" },
				...(app.isPackaged ? [] : [{ role: "toggleDevTools" as const }]),
				{ type: "separator" },
				{ role: "resetZoom" },
				{ role: "zoomIn" },
				{ role: "zoomOut" },
				{ type: "separator" },
				{ role: "togglefullscreen" },
			],
		},
		{ role: "windowMenu" },
	];
	Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

app.on("before-quit", () => {
	tabs?.saveNow();
	void session.fromPartition(PARTITION).cookies.flushStore();
});
app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
app.on("activate", () => { if (!win && app.isReady()) start(); });
