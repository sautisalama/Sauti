import { BrowserWindow, WebContentsView, shell, type Rectangle, type WebContents } from "electron";
import { readJson, writeJson } from "./store";

export interface TabState {
	id: number;
	url: string;
	title: string;
	favicon: string | null;
	loading: boolean;
	canBack: boolean;
	canForward: boolean;
}

export interface BrowserState {
	tabs: TabState[];
	active: number | null;
}

interface Tab {
	id: number;
	view: WebContentsView;
	favicon: string | null;
}

interface SavedTabs {
	urls: string[];
	active: number;
}

const SAVED = "tabs.json";

/** Turns what was typed in the address bar into a web address: a URL as it is, anything else a search. */
export function toUrl(input: string): string {
	const text = input.trim();
	if (!text) return "about:blank";
	if (/^(https?:|about:)/i.test(text)) return text;
	if (/^localhost(:\d+)?(\/|$)/i.test(text)) return `http://${text}`;
	if (!/\s/.test(text) && /^[^/]+\.[a-z]{2,}(:\d+)?(\/.*)?$/i.test(text)) return `https://${text}`;
	return `https://www.google.com/search?q=${encodeURIComponent(text)}`;
}

export const isWeb = (url: string) => /^https?:\/\//i.test(url);

/**
 * The browser tabs. Each tab is a native Chromium view laid over the window, in the rectangle the
 * suite's browser panel reports. All tabs share one saved session, so a site signed into once stays
 * signed in for every tab and after restarts.
 */
export class BrowserTabs {
	private tabs: Tab[] = [];
	private active: number | null = null;
	private bounds: Rectangle | null = null;
	private nextId = 1;
	private saveTimer: NodeJS.Timeout | null = null;

	constructor(
		private readonly win: BrowserWindow,
		private readonly partition: string,
		private readonly prepare: (wc: WebContents) => void,
	) {}

	/** Brings back the tabs that were open when the app last closed. */
	restore(): void {
		const saved = readJson<SavedTabs>(SAVED, { urls: [], active: 0 });
		saved.urls.filter(isWeb).forEach((url, i) => this.open(url, { activate: i === saved.active, show: false }));
		if (this.active === null && this.tabs[0]) this.active = this.tabs[0].id;
		this.emit();
	}

	open(url = "about:blank", { activate = true, show = true }: { activate?: boolean; show?: boolean } = {}): number {
		const view = new WebContentsView({
			webPreferences: { partition: this.partition, sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: true },
		});
		view.setBackgroundColor("#ffffff");
		const tab: Tab = { id: this.nextId++, view, favicon: null };
		this.tabs.push(tab);
		const wc = view.webContents;
		this.prepare(wc);
		const changed = () => this.emit();
		wc.on("did-start-loading", changed);
		wc.on("did-stop-loading", changed);
		wc.on("did-navigate", changed);
		wc.on("did-navigate-in-page", changed);
		wc.on("page-title-updated", changed);
		wc.on("page-favicon-updated", (_e, icons) => { tab.favicon = icons[0] ?? null; changed(); });
		wc.on("did-fail-load", changed);
		wc.on("render-process-gone", () => { if (!wc.isDestroyed()) wc.reload(); });
		wc.on("destroyed", () => this.forget(tab.id));
		void wc.loadURL(url === "about:blank" || isWeb(url) ? url : toUrl(url)).catch(() => undefined);
		if (activate) this.activate(tab.id);
		else this.emit();
		if (show) this.win.webContents.send("browser:show");
		return tab.id;
	}

	activate(id: number): void {
		const next = this.find(id);
		if (!next) return;
		const prev = this.find(this.active);
		if (prev && prev !== next) this.detach(prev);
		this.active = id;
		this.attach();
		this.emit();
	}

	close(id: number): void {
		const tab = this.find(id);
		if (!tab) return;
		const index = this.tabs.indexOf(tab);
		this.detach(tab);
		this.tabs.splice(index, 1);
		if (this.active === id) {
			const neighbour = this.tabs[index] ?? this.tabs[index - 1];
			this.active = neighbour?.id ?? null;
			this.attach();
		}
		if (!tab.view.webContents.isDestroyed()) tab.view.webContents.close();
		this.emit();
	}

	navigate(id: number, input: string): void {
		const wc = this.find(id)?.view.webContents;
		if (wc) void wc.loadURL(toUrl(input)).catch(() => undefined);
	}

	back(id: number): void { const h = this.find(id)?.view.webContents.navigationHistory; if (h?.canGoBack()) h.goBack(); }
	forward(id: number): void { const h = this.find(id)?.view.webContents.navigationHistory; if (h?.canGoForward()) h.goForward(); }
	reload(id: number): void { this.find(id)?.view.webContents.reload(); }
	stop(id: number): void { this.find(id)?.view.webContents.stop(); }
	focus(): void { this.find(this.active)?.view.webContents.focus(); }

	openOutside(id: number): void {
		const url = this.find(id)?.view.webContents.getURL();
		if (url && isWeb(url)) void shell.openExternal(url);
	}

	/** Where the panel's page area is, in window coordinates; null while the panel is closed or covered. */
	setBounds(rect: Rectangle | null): void {
		this.bounds = rect && rect.width > 0 && rect.height > 0 ? rect : null;
		this.attach();
	}

	isOwnTab(wc: WebContents): boolean {
		return this.tabs.some((t) => t.view.webContents === wc);
	}

	state(): BrowserState {
		return {
			active: this.active,
			tabs: this.tabs.map(({ id, view, favicon }) => {
				const wc = view.webContents;
				const dead = wc.isDestroyed();
				return {
					id,
					favicon,
					url: dead ? "" : wc.getURL(),
					title: dead ? "" : wc.getTitle(),
					loading: !dead && wc.isLoading(),
					canBack: !dead && wc.navigationHistory.canGoBack(),
					canForward: !dead && wc.navigationHistory.canGoForward(),
				};
			}),
		};
	}

	/** Saves the open tabs right away (on quit). */
	saveNow(): void {
		if (this.saveTimer) clearTimeout(this.saveTimer);
		this.saveTimer = null;
		const { tabs, active } = this.state();
		const kept = tabs.filter((t) => isWeb(t.url));
		writeJson(SAVED, { urls: kept.map((t) => t.url), active: Math.max(0, kept.findIndex((t) => t.id === active)) } satisfies SavedTabs);
	}

	private emit(): void {
		if (!this.win.isDestroyed()) this.win.webContents.send("browser:state", this.state());
		if (this.saveTimer) clearTimeout(this.saveTimer);
		this.saveTimer = setTimeout(() => this.saveNow(), 1500);
	}

	private attach(): void {
		const tab = this.find(this.active);
		if (!tab || this.win.isDestroyed()) return;
		if (!this.bounds) { this.detach(tab); return; }
		if (!this.win.contentView.children.includes(tab.view)) this.win.contentView.addChildView(tab.view);
		tab.view.setBounds(this.bounds);
	}

	private detach(tab: Tab): void {
		if (!this.win.isDestroyed() && this.win.contentView.children.includes(tab.view)) this.win.contentView.removeChildView(tab.view);
	}

	private forget(id: number): void {
		if (!this.find(id)) return;
		this.close(id);
	}

	private find(id: number | null): Tab | undefined {
		return id === null ? undefined : this.tabs.find((t) => t.id === id);
	}
}
