import { app } from "electron";
import fs from "node:fs";
import path from "node:path";

/** Small JSON files in the app's data folder (window size, open tabs, site permissions). */
const file = (name: string) => path.join(app.getPath("userData"), name);

export function readJson<T>(name: string, fallback: T): T {
	try {
		return { ...fallback, ...JSON.parse(fs.readFileSync(file(name), "utf8")) } as T;
	} catch {
		return fallback;
	}
}

export function writeJson(name: string, value: unknown): void {
	try {
		const target = file(name);
		fs.writeFileSync(`${target}.tmp`, JSON.stringify(value));
		fs.renameSync(`${target}.tmp`, target);
	} catch {
		/* a lost write only costs a restored tab or window size */
	}
}
