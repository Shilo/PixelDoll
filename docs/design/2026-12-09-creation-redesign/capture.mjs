// Captures mockup or app screens at exact window sizes with the repo's own Playwright Chromium.
// Design evidence only. One browser, one page at a time (this workstation is shared).
// Usage, from the repo root:  node docs/design/2026-12-09-creation-redesign/capture.mjs <jobs.json>
// A job: { "url": "...", "w": 1440, "h": 900, "out": "mockups/shots/name.png", "scheme": "dark" | "light",
//          "init": { "localStorageKey": "value" }, "steps": [ { "click": "selector" } | { "js": "code" } | { "wait": 300 } | { "key": "Tab" } ] }
// "out" is relative to this folder. A job may also carry "measure": "js expression" whose value is printed.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.resolve(here, '../../../app/package.json'));
const { chromium } = require('@playwright/test');

const jobs = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const browser = await chromium.launch();
let failed = 0;
try {
	for (const job of jobs) {
		const context = await browser.newContext({
			viewport: { width: job.w, height: job.h },
			deviceScaleFactor: 1,
			colorScheme: job.scheme || 'dark',
			hasTouch: Boolean(job.touch),
			reducedMotion: job.motion ? 'no-preference' : 'reduce'
		});
		const page = await context.newPage();
		const errors = [];
		page.on('pageerror', (error) => errors.push(String(error)));
		page.on('console', (message) => {
			if (message.type() === 'error') errors.push(message.text());
		});
		try {
			if (job.init) {
				await page.addInitScript((entries) => {
					for (const [key, value] of Object.entries(entries)) localStorage.setItem(key, value);
				}, job.init);
			}
			await page.goto(job.url, { waitUntil: 'networkidle' });
			await page.waitForTimeout(job.settle ?? 500);
			for (const step of job.steps || []) {
				if (step.click) await page.click(step.click, { timeout: 8000 });
				else if (step.js) await page.evaluate(step.js);
				else if (step.key) await page.keyboard.press(step.key);
				else if (step.type) await page.keyboard.type(step.type);
				else if (step.wait) await page.waitForTimeout(step.wait);
			}
			await page.waitForTimeout(job.after ?? 300);
			if (job.measure) console.log(job.out || job.url, '=>', JSON.stringify(await page.evaluate(job.measure)));
			if (job.out) {
				const file = path.resolve(here, job.out);
				fs.mkdirSync(path.dirname(file), { recursive: true });
				await page.screenshot({ path: file });
				console.log('saved', job.out, errors.length ? `(${errors.length} page errors: ${errors[0]})` : '');
			}
		} catch (error) {
			failed++;
			console.log('FAILED', job.out || job.url, String(error).split('\n')[0]);
		} finally {
			await context.close();
		}
	}
} finally {
	await browser.close();
}
process.exitCode = failed ? 1 : 0;
