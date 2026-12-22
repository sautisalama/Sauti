"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, ExternalLink, Globe, Loader2, Maximize2, Minimize2, Plus, RotateCw, X } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * The built-in browser, in the desktop app only. The pages themselves are native Chromium views the
 * desktop app lays over the empty area of this panel; this component draws the tabs, the address bar
 * and tells the app where that area is. In a plain web browser `window.sautiDesktop` is absent and
 * nothing renders: links open in a new browser tab as they always have.
 */

interface Tab { id: number; url: string; title: string; favicon: string | null; loading: boolean; canBack: boolean; canForward: boolean }
interface State { tabs: Tab[]; active: number | null }
type Off = () => void;
interface Bridge {
	version: number;
	browser: {
		state(): Promise<State | null>;
		open(url?: string): Promise<number | null>;
		close(id: number): Promise<void>;
		activate(id: number): Promise<void>;
		navigate(id: number, input: string): Promise<void>;
		back(id: number): Promise<void>;
		forward(id: number): Promise<void>;
		reload(id: number): Promise<void>;
		stop(id: number): Promise<void>;
		openOutside(id: number): Promise<void>;
		focus(): Promise<void>;
		setBounds(rect: { x: number; y: number; width: number; height: number } | null): void;
		onState(cb: (s: State) => void): Off;
		onShow(cb: () => void): Off;
		onToggle(cb: () => void): Off;
		onFocusAddress(cb: () => void): Off;
	};
}

const OPEN_EVENT = "ss-browser-open";
const MIN_W = 380;

export function desktopBridge(): Bridge | null {
	if (typeof window === "undefined") return null;
	return ((window as unknown as { sautiDesktop?: Bridge }).sautiDesktop) ?? null;
}

/** Opens the browser panel (and a page, if given). Outside the desktop app, opens a normal new tab. */
export function openInBrowser(url?: string): void {
	if (!desktopBridge()) { if (url) window.open(url, "_blank", "noopener"); return; }
	window.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail: url }));
}

/** True inside the desktop app (after mount). */
export function useIsDesktop(): boolean {
	const [yes, setYes] = useState(false);
	useEffect(() => setYes(!!desktopBridge()), []);
	return yes;
}

const read = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* no storage */ } };
const shown = (url: string) => (url === "about:blank" ? "" : url);
const hostOf = (url: string) => { try { return new URL(url).host; } catch { return ""; } };

export function DesktopBrowser() {
	const [bridge, setBridge] = useState<Bridge | null>(null);
	useEffect(() => setBridge(desktopBridge()), []);
	return bridge ? <Panel bridge={bridge} /> : null;
}

function Panel({ bridge }: { bridge: Bridge }) {
	const b = bridge.browser;
	const [state, setState] = useState<State>({ tabs: [], active: null });
	const [open, setOpen] = useState(false);
	const [width, setWidth] = useState(720);
	const [full, setFull] = useState(false);
	const [covered, setCovered] = useState(false);
	const [dragging, setDragging] = useState(false);
	const [address, setAddress] = useState("");
	const [editing, setEditing] = useState(false);
	const rootRef = useRef<HTMLDivElement>(null);
	const pageRef = useRef<HTMLDivElement>(null);
	const addressRef = useRef<HTMLInputElement>(null);
	const tabCount = useRef(0);
	tabCount.current = state.tabs.length;

	const active = state.tabs.find((t) => t.id === state.active) ?? null;

	// Remembered between visits: whether it was open and how wide.
	useEffect(() => {
		setOpen(read("ss_browser_open") === "1");
		const w = Number(read("ss_browser_w"));
		if (w >= MIN_W) setWidth(w);
	}, []);
	useEffect(() => { write("ss_browser_open", open ? "1" : "0"); }, [open]);
	useEffect(() => { write("ss_browser_w", String(width)); }, [width]);

	const show = useCallback((url?: string) => {
		setOpen(true);
		if (url) void b.open(url);
		else if (tabCount.current === 0) void b.open();
	}, [b]);

	useEffect(() => {
		void b.state().then((s) => { if (s) setState(s); });
		const offs = [
			b.onState(setState),
			b.onShow(() => setOpen(true)),
			b.onToggle(() => setOpen((v) => { if (!v && tabCount.current === 0) void b.open(); return !v; })),
			b.onFocusAddress(() => { setOpen(true); requestAnimationFrame(() => addressRef.current?.select()); }),
		];
		const onOpen = (e: Event) => show((e as CustomEvent<string | undefined>).detail);
		window.addEventListener(OPEN_EVENT, onOpen);
		return () => { offs.forEach((off) => off()); window.removeEventListener(OPEN_EVENT, onOpen); };
	}, [b, show]);

	// Opened with nothing in it: start with an empty tab and put the cursor in the address bar.
	useEffect(() => {
		if (open && tabCount.current === 0) void b.open();
	}, [open, b]);

	useEffect(() => {
		if (!editing) setAddress(shown(active?.url ?? ""));
	}, [active?.url, active?.id, editing]);
	useEffect(() => {
		if (open && active && !active.url.startsWith("http")) requestAnimationFrame(() => addressRef.current?.focus());
	}, [open, active?.id]); // eslint-disable-line react-hooks/exhaustive-deps

	// The suite's own dialogs sit under the native page, so the page steps aside while one is open.
	useEffect(() => {
		let frame = 0;
		const check = () => {
			frame = 0;
			const dialogs = Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"], [role="alertdialog"], [data-radix-popper-content-wrapper]'));
			const page = pageRef.current?.getBoundingClientRect();
			setCovered(!!page && dialogs.some((d) => {
				if (rootRef.current?.contains(d)) return false;
				const r = d.getBoundingClientRect();
				// Only what reaches over the page matters (a tooltip elsewhere does not).
				return r.width > 0 && r.height > 0 && r.right > page.left && r.left < page.right && r.bottom > page.top && r.top < page.bottom;
			}));
		};
		const mo = new MutationObserver(() => { if (!frame) frame = requestAnimationFrame(check); });
		mo.observe(document.body, { childList: true, subtree: true });
		check();
		return () => { mo.disconnect(); if (frame) cancelAnimationFrame(frame); };
	}, []);

	// Tell the desktop app where to draw the page.
	useEffect(() => {
		const send = () => {
			const el = pageRef.current;
			if (!open || covered || dragging || !el || !active) { b.setBounds(null); return; }
			const r = el.getBoundingClientRect();
			b.setBounds({ x: r.left, y: r.top, width: r.width, height: r.height });
		};
		send();
		const ro = new ResizeObserver(send);
		if (pageRef.current) ro.observe(pageRef.current);
		window.addEventListener("resize", send);
		return () => { ro.disconnect(); window.removeEventListener("resize", send); };
	}, [b, open, covered, dragging, full, width, active]);
	useEffect(() => () => b.setBounds(null), [b]);

	// Beside the suite on a wide window rather than over it.
	useEffect(() => {
		const apply = () => { document.body.style.marginRight = open && !full && window.innerWidth >= 1100 ? `${width}px` : ""; };
		apply();
		window.addEventListener("resize", apply);
		return () => { window.removeEventListener("resize", apply); document.body.style.marginRight = ""; };
	}, [open, full, width]);

	const close = (id: number) => {
		if (state.tabs.length === 1) setOpen(false);
		void b.close(id);
	};

	const onDragStart = (e: React.PointerEvent<HTMLDivElement>) => {
		e.preventDefault();
		e.currentTarget.setPointerCapture(e.pointerId);
		setDragging(true);
	};
	const onDragMove = (e: React.PointerEvent<HTMLDivElement>) => {
		if (!dragging) return;
		setWidth(Math.round(Math.min(Math.max(window.innerWidth - e.clientX, MIN_W), window.innerWidth - 320)));
	};
	const onDragEnd = () => setDragging(false);

	if (!open) return null;
	const btn = "flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-serene-neutral-600 transition hover:bg-serene-neutral-100 disabled:opacity-35 disabled:hover:bg-transparent";

	return (
		<div
			ref={rootRef}
			data-chrome
			aria-label="Browser"
			style={{ width: full ? "100vw" : width }}
			className="fixed inset-y-0 right-0 z-[70] flex flex-col border-l border-serene-neutral-200 bg-white shadow-[-8px_0_30px_rgba(0,0,0,0.08)]"
		>
			{!full && (
				<div
					onPointerDown={onDragStart}
					onPointerMove={onDragMove}
					onPointerUp={onDragEnd}
					onPointerCancel={onDragEnd}
					aria-label="Drag to resize"
					className="absolute inset-y-0 -left-1 z-10 w-2 cursor-col-resize hover:bg-sauti-teal/20"
				/>
			)}

			{/* Tabs */}
			<div className="flex shrink-0 items-center gap-1 border-b border-serene-neutral-200 bg-serene-neutral-50 px-1.5 pt-1.5">
				<div role="tablist" className="flex min-w-0 flex-1 items-end gap-1 overflow-x-auto scrollbar-hide">
					{state.tabs.map((t) => {
						const on = t.id === state.active;
						return (
							<div
								key={t.id}
								role="tab"
								aria-selected={on}
								tabIndex={0}
								title={t.title || shown(t.url) || "New tab"}
								onClick={() => void b.activate(t.id)}
								onKeyDown={(e) => { if (e.key === "Enter") void b.activate(t.id); }}
								onAuxClick={(e) => { if (e.button === 1) close(t.id); }}
								className={cn(
									"group flex h-8 min-w-[110px] max-w-[200px] flex-1 cursor-default items-center gap-2 rounded-t-lg px-2.5 text-xs",
									on ? "bg-white text-sauti-dark shadow-[0_-1px_0_rgba(0,0,0,0.04)]" : "text-serene-neutral-600 hover:bg-white/60",
								)}
							>
								<Favicon tab={t} />
								<span className="min-w-0 flex-1 truncate">{t.title || hostOf(t.url) || "New tab"}</span>
								<button
									type="button"
									aria-label="Close tab"
									onClick={(e) => { e.stopPropagation(); close(t.id); }}
									className={cn("flex h-5 w-5 items-center justify-center rounded hover:bg-serene-neutral-200", on ? "opacity-100" : "opacity-0 group-hover:opacity-100")}
								>
									<X className="h-3 w-3" />
								</button>
							</div>
						);
					})}
					<button type="button" aria-label="New tab" title="New tab (Ctrl+T)" onClick={() => void b.open()} className={cn(btn, "mb-0.5 h-7 w-7")}>
						<Plus className="h-4 w-4" />
					</button>
				</div>
				<button type="button" aria-label={full ? "Show the suite beside it" : "Fill the window"} title={full ? "Show the suite beside it" : "Fill the window"} onClick={() => setFull((v) => !v)} className={btn}>
					{full ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
				</button>
				<button type="button" aria-label="Close the browser" title="Close the browser (Ctrl+Shift+B). Tabs stay open." onClick={() => setOpen(false)} className={btn}>
					<X className="h-4 w-4" />
				</button>
			</div>

			{/* Address bar */}
			<div className="flex shrink-0 items-center gap-1 border-b border-serene-neutral-200 px-2 py-1.5">
				<button type="button" aria-label="Back" disabled={!active?.canBack} onClick={() => active && void b.back(active.id)} className={btn}><ArrowLeft className="h-4 w-4" /></button>
				<button type="button" aria-label="Forward" disabled={!active?.canForward} onClick={() => active && void b.forward(active.id)} className={btn}><ArrowRight className="h-4 w-4" /></button>
				<button type="button" aria-label={active?.loading ? "Stop" : "Reload"} disabled={!active} onClick={() => active && void (active.loading ? b.stop(active.id) : b.reload(active.id))} className={btn}>
					{active?.loading ? <X className="h-4 w-4" /> : <RotateCw className="h-4 w-4" />}
				</button>
				<form
					className="min-w-0 flex-1"
					onSubmit={(e) => {
						e.preventDefault();
						if (!active || !address.trim()) return;
						void b.navigate(active.id, address);
						setEditing(false);
						addressRef.current?.blur();
						void b.focus();
					}}
				>
					<input
						ref={addressRef}
						value={address}
						onChange={(e) => { setEditing(true); setAddress(e.target.value); }}
						onFocus={(e) => { setEditing(true); e.currentTarget.select(); }}
						onBlur={() => setEditing(false)}
						onKeyDown={(e) => { if (e.key === "Escape") { setAddress(shown(active?.url ?? "")); e.currentTarget.blur(); } }}
						placeholder="Search Google or type a web address"
						spellCheck={false}
						autoComplete="off"
						aria-label="Address"
						className="h-8 w-full rounded-full border border-transparent bg-serene-neutral-100 px-3.5 text-sm text-sauti-dark outline-none placeholder:text-serene-neutral-400 focus:border-sauti-teal/40 focus:bg-white"
					/>
				</form>
				<button type="button" aria-label="Open in your usual browser" title="Open in your usual browser" disabled={!active?.url.startsWith("http")} onClick={() => active && void b.openOutside(active.id)} className={btn}>
					<ExternalLink className="h-4 w-4" />
				</button>
			</div>

			{/* The desktop app draws the page here. */}
			<div ref={pageRef} className="relative min-h-0 flex-1 bg-white">
				{active?.loading && <div className="absolute inset-x-0 top-0 h-0.5 animate-pulse bg-sauti-teal" />}
				{(covered || dragging) && (
					<div className="flex h-full items-center justify-center p-6 text-center text-sm text-serene-neutral-500">
						{dragging ? "Let go to place the browser." : "The page comes back when the window in the suite is closed."}
					</div>
				)}
			</div>
		</div>
	);
}

function Favicon({ tab }: { tab: Tab }) {
	const [broken, setBroken] = useState(false);
	useEffect(() => setBroken(false), [tab.favicon]);
	if (tab.loading) return <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-sauti-teal" />;
	if (!tab.favicon || broken) return <Globe className="h-3.5 w-3.5 shrink-0 text-serene-neutral-400" />;
	// eslint-disable-next-line @next/next/no-img-element
	return <img src={tab.favicon} alt="" className="h-3.5 w-3.5 shrink-0" onError={() => setBroken(true)} />;
}
