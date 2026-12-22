import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";

/**
 * What the suite's page can ask of the desktop app: `window.sautiDesktop`. The page uses it to show
 * the browser panel; the main process checks that each call really comes from the suite.
 */
const listen = (channel: string) => (cb: (value: unknown) => void) => {
	const fn = (_e: IpcRendererEvent, value: unknown) => cb(value);
	ipcRenderer.on(channel, fn);
	return () => { ipcRenderer.removeListener(channel, fn); };
};
const call = (channel: string) => (...args: unknown[]) => ipcRenderer.invoke(channel, ...args);

contextBridge.exposeInMainWorld("sautiDesktop", {
	version: 1,
	platform: process.platform,
	browser: {
		state: call("browser:state"),
		open: call("browser:open"),
		close: call("browser:close"),
		activate: call("browser:activate"),
		navigate: call("browser:navigate"),
		back: call("browser:back"),
		forward: call("browser:forward"),
		reload: call("browser:reload"),
		stop: call("browser:stop"),
		openOutside: call("browser:outside"),
		focus: call("browser:focus"),
		setBounds: (rect: { x: number; y: number; width: number; height: number } | null) => ipcRenderer.send("browser:bounds", rect),
		onState: listen("browser:state"),
		onShow: listen("browser:show"),
		onToggle: listen("browser:toggle"),
		onFocusAddress: listen("browser:focus-address"),
	},
});
