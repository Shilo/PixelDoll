import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { copyFile, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { createServer as createHttpServer } from 'node:http';
import { extname, isAbsolute, join, relative } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { getDefaultEnvironment } from '@modelcontextprotocol/sdk/client/stdio.js';
import { ElicitRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import {
	accessOff, answerBudget, answering, approvalQuestion, budgetDialog, characterUrl, childTimeout, clickBudget, data, errorMatching,
	exec, fixture, jobUrl, listen, origin, png, processingPolls, question, readZipInventory, resolveBudget, runTool,
	storageUrls, until, windows
} from './fixture.mjs';

async function holdRender(cdp, { width, height }) {
	await cdp.evaluate(`(() => {
		const canvas = typeof OffscreenCanvas === 'undefined' ? HTMLCanvasElement : OffscreenCanvas;
		const method = canvas === HTMLCanvasElement ? 'toBlob' : 'convertToBlob';
		const original = canvas.prototype[method];
		const control = { held: false };
		window.__desktopTestRender = control;
		canvas.prototype[method] = function (...args) {
			const type = method === 'toBlob' ? args[1] : args[0]?.type;
			if (type === 'image/png' && this.width === ${width} && this.height === ${height}) {
				control.held = true;
				return method === 'toBlob' ? undefined : new Promise(() => {});
			}
			return original.apply(this, args);
		};
	})()`);
}

async function expectInterruption(call) {
	const outcome = await call;
	if (outcome.error) assert.match(outcome.error.message, /disconnected during the call/i);
	else errorMatching(outcome.result, /disconnected during the call/i);
}
/** A second hosted release derived from the build in `dist`, `step` patch versions later. `patch(path, source)`
 *  rewrites a text file of the release before its hash is taken, to stand in for a site change. */
async function nextHostedRelease(dist, { step = 1, patch } = {}) {
	const [metadata, worker] = await Promise.all([
		readFile(join(dist, 'release.json'), 'utf8'),
		readFile(join(dist, 'sw.js'), 'utf8')
	]);
	const current = JSON.parse(metadata);
	assert.match(current.version, /^\d+\.\d+\.\d+$/);
	const [major, minor, patchVersion] = current.version.split('.').map(Number);
	const next = { ...current, build: randomUUID(), version: `${major}.${minor}.${patchVersion + step}` };
	const filesLine = /^const FILES = (.*);$/m;
	const desktopLine = /^const DESKTOP_FILES = (.*);$/m;
	const precache = JSON.parse(worker.match(filesLine)?.[1] ?? 'null');
	const desktop = JSON.parse(worker.match(desktopLine)?.[1] ?? 'null');
	assert(Array.isArray(precache), 'The hosted production worker must have an offline inventory.');
	assert(Array.isArray(desktop) && desktop.length, 'Desktop must have an optional offline inventory.');
	const inventory = [...precache, ...desktop];
	// Derive a second release from the hosted build while preserving its worker and optional file metadata.
	const renamed = new Map(inventory.filter(({ path }) => path.startsWith('assets/')).map(({ path }) => {
		const name = path.slice('assets/'.length);
		return [name, `${next.build}-${name}`];
	}));
	const assetNames = new RegExp([...renamed.keys()].map((name) => RegExp.escape(name)).join('|'), 'g');
	const files = new Map();
	const updated = await Promise.all(inventory.map(async (entry) => {
		const [path] = entry.path.split('?');
		const asset = path.startsWith('assets/') && renamed.get(path.slice('assets/'.length));
		const target = asset ? `assets/${asset}` : path;
		let bytes = await readFile(join(dist, path));
		if (/\.(?:html|js|css|json|webmanifest|svg)$/.test(path)) {
			const source = bytes.toString()
				.replaceAll(current.build, next.build)
				.replaceAll(JSON.stringify(current.version), JSON.stringify(next.version))
				.replace(assetNames, (name) => renamed.get(name));
			bytes = Buffer.from(patch?.(path, source) ?? source);
		}
		files.set(target, bytes);
		return {
			...entry,
			path: asset ? target : entry.path.replaceAll(current.build, next.build),
			hash: createHash('sha256').update(bytes).digest('hex')
		};
	}));
	files.set('release.json', JSON.stringify(next));
	files.set('sw.js', worker
		.replace(/^const RELEASE = .*;$/m, () => `const RELEASE = ${JSON.stringify(next)};`)
		.replace(filesLine, () => `const FILES = ${JSON.stringify(updated.slice(0, precache.length))};`)
		.replace(desktopLine, () => `const DESKTOP_FILES = ${JSON.stringify(updated.slice(precache.length))};`));
	return { ...next, files, desktopPaths: updated.slice(precache.length).map(({ path }) => path),
		previousDesktopPaths: desktop.map(({ path }) => path), previousBuild: current.build };
}

/** Submits `key` on the shell's one-time key page as its form would: same-origin, with the page's one-use token. */
async function submitKeyPage(url, key) {
	const page = await fetch(url, { redirect: 'error' });
	assert.equal(page.status, 200);
	assert.equal(page.headers.get('cache-control'), 'no-store');
	const token = (await page.text()).match(/name="token" value="([0-9a-f]{64})"/)?.[1];
	assert(token, 'The key page carries a form token.');
	const posted = await fetch(url, {
		method: 'POST',
		redirect: 'manual',
		headers: { Origin: new URL(url).origin, 'Content-Type': 'application/x-www-form-urlencoded' },
		body: new URLSearchParams({ token, key, remember: '1' })
	});
	assert.equal(posted.status, 303, 'The page accepted the key.');
}

/** Clicks Approve or Cancel in the window prompt whose text includes `text`. */
function answerInWindow(cdp, text, approve) {
	const selector = approve ? 'button[data-variant]:not([data-trail])' : 'button[data-trail="confirm.cancel"]';
	return until(`the PixelDoll prompt for ${text}`, () => cdp.evaluate(`(() => {
		const button = (${budgetDialog(text)})?.querySelector(${JSON.stringify(selector)});
		if (!button || button.disabled) return false;
		button.click();
		return true;
	})()`));
}

/** A 2026-07-28 client that declares URL mode connects PixelLab through the shell's one-time key page. The shell hands
 *  a key only to the hosted Studio origin, so this runs against hosted Studio. Expects AI access on and no key. */
async function connectThroughKeyPage(t, f, studio) {
	const modern = await f.connectModern('Key page fixture app', { elicitation: { form: {}, url: {} } });
	try {
		assert.equal(data(await modern.callTool('pixeldoll_overview')).connection.connected, false);
		// A synthetic key: the mocked balance accepts any token, and nothing reaches PixelLab.
		const key = `fixture-${randomUUID()}`;
		studio.mocks.plan = 'Tier 2';
		const connect = { reason: 'Connect the fixture account' };
		const asked = question(await modern.callTool('connect_pixellab', connect));
		assert.equal(asked.params.mode, 'url');
		assert.match(asked.params.url, /^http:\/\/127\.0\.0\.1:[1-9]\d*\/k\/[0-9a-f]{64}$/);
		assert.match(asked.params.message, /Key page fixture app[^]*Connect the fixture account/);
		const connecting = modern.callTool('connect_pixellab', connect, answering(asked, 'accept'));
		await submitKeyPage(asked.params.url, key);
		const { connected, tier, remembered } = data(await connecting);
		assert.deepEqual({ connected, tier, remembered }, { connected: true, tier: 2, remembered: true });
		assert(studio.mocks.balance > 0, 'Studio checked the key with GET /balance before installing it.');
		assert.deepEqual(studio.mocks.unexpected, []);
		assert.equal(await studio.evaluate(`localStorage.getItem('pixellabApiKey')`), key, 'The remembered key is the one typed.');
		assert(!modern.lines.some((line) => line.includes(key)), 'The key never crossed MCP.');
		const page = await (await fetch(asked.params.url)).text();
		assert(!page.includes(key) && !page.includes('name="token"'), 'The finished page shows no key and takes no other.');
	} finally {
		await modern.close();
	}
	t.diagnostic('A URL-mode client connected PixelLab through the one-time page without the key crossing MCP.');
}

/** Questions answered outside PixelDoll's window: in the AI app on 2026-07-28 (MRTR) and 2025-11-25
 *  (elicitation/create), and confirmed in chat; and an app whose owner keeps them in PixelDoll. Expects AI access on, a
 *  connected mock PixelLab account and no open prompt. */
async function answerOutsideTheWindow(t, f, cdp, { create, characterId }) {
	// Longer than Studio's two-second grace for calls that wait for the user.
	const slowAnswer = 2_500;
	const spending = (action) => cdp.invoke('desktop_spending', { action });
	await spending({ kind: 'settings', enabled: false, limit: 100 });
	// A question an AI app cannot show then goes to the window rather than a system notification on this desktop.
	await spending({ kind: 'notifySettings', enabled: false });
	const providerCalls = () => cdp.mocks.successCalls.length + cdp.mocks.unexpected.length;
	const audit = async (kind) => (await spending({ kind: 'status' })).audit.filter((entry) => entry.kind === kind);

	const modern = await f.connectModern('MRTR fixture app', { elicitation: { form: {}, url: {} } });
	assert.equal(data(await modern.callTool('pixeldoll_overview')).answers, 'ai_app');
	let asked = approvalQuestion(await modern.callTool('delete_finished_activity'));
	assert.match(asked.params.message, /Clear finished jobs/);
	// A user takes a while to answer: past the grace in which a call that waits for the user may still reply directly.
	await delay(slowAnswer);
	assert.equal(data(await modern.callTool('delete_finished_activity', {}, answering(asked, true))).result, 'cleared');
	const before = providerCalls();
	const declined = { generations: 1, purpose: 'Decline in the MRTR AI app' };
	asked = approvalQuestion(await modern.callTool('request_budget', declined));
	assert.match(asked.params.message, /Decline in the MRTR AI app/);
	assert(await cdp.evaluate(`Boolean(${budgetDialog(declined.purpose)})`), 'The window keeps a second place to answer.');
	assert.equal(data(await modern.callTool('request_budget', declined, answering(asked, 'decline'))).answer, 'denied');
	assert.equal(await cdp.evaluate(`Boolean(${budgetDialog(declined.purpose)})`), false);
	const start = { ...create, requestId: randomUUID(), expectedQuote: undefined };
	const quote = data(await modern.callTool('create_character', { ...start, dryRun: true }));
	errorMatching(await modern.callTool('create_character', { ...start, expectedQuote: quote.quote }), /request_budget/i);
	assert.equal(providerCalls(), before, 'A declined budget sends nothing to PixelLab.');
	const hostApprovals = (await audit('host')).length;
	const approved = { generations: Math.ceil(quote.maxGenerations), purpose: 'Approve in the MRTR AI app' };
	asked = approvalQuestion(await modern.callTool('request_budget', approved));
	assert.equal(data(await modern.callTool('request_budget', approved, answering(asked, true))).answer, 'allowed');
	// The broker takes one answer per delivered question, so a replayed answer cannot attest a second approval.
	errorMatching(await modern.callTool('request_budget', approved, answering(asked, true)), /invalid request/);
	const host = await audit('host');
	assert.equal(host.length, hostApprovals + 1);
	assert.deepEqual({ client: host.at(-1).client, maximum: host.at(-1).maximum },
		{ client: 'MRTR fixture app', maximum: approved.generations });
	assert.equal(providerCalls(), before);
	await modern.close();
	t.diagnostic('The MRTR client approved clearing Activity, declined and approved budgets, and refused a replayed answer.');

	const legacy = await f.connect('Legacy fixture app', { elicitation: { form: {} } });
	const legacyAsks = [];
	let reply;
	legacy.setRequestHandler(ElicitRequestSchema, (request, extra) => {
		legacyAsks.push(request.params);
		return reply(request.params, extra);
	});
	const accept = ({ requestedSchema }) => ({ action: 'accept', content: { [requestedSchema.required[0]]: true } });
	reply = accept;
	const legacyApproved = { generations: 1, purpose: 'Approve in the legacy AI app' };
	assert.equal(data(await runTool(legacy, 'request_budget', legacyApproved)).answer, 'allowed');
	assert.match(legacyAsks.at(-1).message, /^PixelDoll: [^]*Approve in the legacy AI app/);
	assert.equal((await audit('host')).at(-1).client, 'Legacy fixture app');
	reply = () => ({ action: 'decline' });
	const legacyDeclined = { generations: 1, purpose: 'Decline in the legacy AI app' };
	assert.equal(data(await runTool(legacy, 'request_budget', legacyDeclined)).answer, 'denied');
	errorMatching(await runTool(legacy, 'delete_finished_activity'), /declined/);
	assert.match(legacyAsks.at(-1).message, /Clear finished jobs/);
	const withdrawn = Promise.withResolvers();
	reply = (_params, { signal }) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => {
		withdrawn.resolve(signal.reason);
		reject(new Error('The question was withdrawn.'));
	}, { once: true }));
	const inWindow = { generations: 1, purpose: 'Answer the legacy question in PixelDoll' };
	const answered = runTool(legacy, 'request_budget', inWindow);
	await until('the legacy question in the AI app', () => legacyAsks.some(({ message }) => message.includes(inWindow.purpose)));
	const manualApprovals = (await audit('manual')).length;
	await answerInWindow(cdp, inWindow.purpose, true);
	assert.match(String(await withdrawn.promise), /Answered in PixelDoll/);
	assert.equal(data(await answered).answer, 'allowed');
	assert.equal((await audit('manual')).length, manualApprovals + 1, 'The window answer is a manual approval.');
	t.diagnostic('A 2025-11-25 client approved and declined in its own UI, and PixelDoll withdrew a question answered in its window.');

	const windowed = await f.connect('Window fixture app', { elicitation: { form: {} } });
	const windowedAsks = [];
	windowed.setRequestHandler(ElicitRequestSchema, (request) => {
		windowedAsks.push(request.params);
		return { action: 'cancel' };
	});
	await spending({ kind: 'client', name: 'Window fixture app', answerInAiApp: false });
	assert.equal(data(await runTool(windowed, 'pixeldoll_overview')).answers, 'pixeldoll');
	const windowBudget = { generations: 1, purpose: 'Asked only in the PixelDoll window' };
	await answerBudget(windowed, cdp, windowBudget, true);
	assert.deepEqual(windowedAsks, [], 'Ask in PixelDoll instead keeps the question out of the AI app.');
	t.diagnostic('An AI app set to Ask in PixelDoll instead was asked in the window.');

	const chat = await f.connect('Chat fixture app');
	const listed = async (client) => (await client.listTools({}, { timeout: childTimeout })).tools.some(({ name }) => name === 'confirm_request');
	assert.equal(await listed(chat), false);
	await spending({ kind: 'client', name: 'Chat fixture app', confirmInChat: true });
	assert.equal(await listed(chat), true);
	assert.equal(await listed(legacy), false, 'confirm_request is listed only for the app allowed to confirm in chat.');
	assert.equal(data(await runTool(chat, 'pixeldoll_overview')).answers, 'chat');
	const small = { generations: 5, purpose: 'Confirm this budget in chat' };
	const confirmation = data(await runTool(chat, 'request_budget', small));
	assert.equal(confirmation.outcome, 'needs_confirmation');
	assert.match(confirmation.ask, /^PixelDoll: [^]*Confirm this budget in chat/);
	assert(Date.parse(confirmation.expiresAt) > Date.now());
	const userReply = 'Yes, approve 5 generations.';
	assert.equal(data(await runTool(chat, 'confirm_request', {
		activityId: confirmation.activityId, answer: 'allow', userReply
	})).answer, 'allowed');
	await until('the chat approval to be recorded', async () =>
		data(await runTool(chat, 'get_activity', { ids: [confirmation.activityId], waitSeconds: 0 })).activities[0].answer === 'allowed');
	const confirmed = (await audit('chat')).at(-1);
	assert.deepEqual({ client: confirmed.client, maximum: confirmed.maximum, reply: confirmed.reply },
		{ client: 'Chat fixture app', maximum: small.generations, reply: userReply });
	const large = { generations: 11, purpose: 'Over the chat request limit' };
	const overLimit = data(await runTool(chat, 'request_budget', large));
	assert.equal(overLimit.answer, 'pending');
	assert.match(overLimit.stopAction, /over what the user lets AI apps approve in chat \(10 generations a request/);
	errorMatching(await runTool(chat, 'confirm_request', {
		activityId: overLimit.activityId, answer: 'allow', userReply: 'Yes'
	}), /No question is waiting for confirmation/);
	await resolveBudget(chat, cdp, large.purpose, overLimit, false);
	const trashed = data(await runTool(chat, 'trash_character', { characterId }));
	// Called directly: runTool would wait for the window answer this call reports as pending.
	const forever = data(await chat.callTool(
		{ name: 'delete_trash_entry', arguments: { trashId: trashed.trashId } }, undefined, { timeout: childTimeout }
	));
	assert.equal(forever.outcome, 'pending');
	assert.match(forever.stopAction, /Deleting forever/);
	await answerInWindow(cdp, 'from Trash on this device', false);
	await until('the declined permanent deletion', async () => {
		const [entry] = data(await runTool(chat, 'get_activity', { ids: [forever.activityId], waitSeconds: 0 })).activities;
		return entry.outcome === 'failed' && /declined/.test(entry.error.error);
	});
	assert.equal(data(await runTool(chat, 'restore_character_from_trash', { trashId: trashed.trashId })).characterId, characterId);
	assert.equal(providerCalls(), before);
	t.diagnostic('Chat confirmed a budget within its limits and refused one over the limit and a permanent deletion.');

	reply = async (params) => {
		await delay(slowAnswer);
		return accept(params);
	};
	assert.equal(data(await runTool(legacy, 'delete_finished_activity')).result, 'cleared');
	t.diagnostic('The legacy client approved clearing Activity in its own UI after a slow answer, without a withdrawal.');
}

test('hosted Studio starts offline, configures AI access and updates within the MCP session', {
	skip: !windows || !process.env.PIXELDOLL_DESKTOP_TEST_LIVE_DIST,
	timeout: 180_000
}, async (t) => {
	const dist = process.env.PIXELDOLL_DESKTOP_TEST_LIVE_DIST;
	assert(isAbsolute(dist));
	const next = await nextHostedRelease(dist);
	const readConfig = async (path) => JSON.parse(await readFile(new URL(path, import.meta.url), 'utf8'));
	const remote = await readConfig('../src-tauri/capabilities/main.json');
	const isolated = await readConfig('../src-tauri/tauri.isolated.conf.json');
	assert.equal(remote.local, false);
	assert.deepEqual(remote.webviews, ['main']);
	assert.deepEqual(remote.remote.urls, ['https://pixeldoll.app/*']);
	assert.deepEqual(
		isolated.app.security.capabilities.find(({ identifier }) => identifier === 'desktop-isolated-live').permissions,
		remote.permissions
	);
	let online = false;
	let deployment;
	const desktopAsset = Promise.withResolvers();
	const releaseDesktopAsset = Promise.withResolvers();
	t.after(() => releaseDesktopAsset.resolve());
	const types = new Map([
		['.html', 'text/html'], ['.js', 'text/javascript'], ['.css', 'text/css'],
		['.json', 'application/json'], ['.webmanifest', 'application/manifest+json']
	]);
	const server = createHttpServer(async (request, response) => {
		if (!online) return response.destroy();
		try {
			const path = decodeURIComponent(new URL(request.url, 'http://127.0.0.1').pathname);
			const name = path.slice(1) || 'index.html';
			const file = join(dist, name);
			const scoped = relative(dist, file);
			if (scoped.startsWith('..') || isAbsolute(scoped)) return response.writeHead(404).end();
			if (deployment && name === next.desktopPaths[0].split('?')[0]) {
				desktopAsset.resolve();
				await releaseDesktopAsset.promise;
			}
			const bytes = deployment?.get(name) ?? await readFile(file);
			response.writeHead(200, {
				'Content-Type': types.get(extname(file)) ?? 'application/octet-stream',
				'Cache-Control': 'no-store'
			}).end(bytes);
		} catch (error) {
			if (error.code !== 'ENOENT') t.diagnostic(String(error));
			response.writeHead(404).end();
		}
	});
	const url = `http://127.0.0.1:${await listen(server)}/`;
	t.after(() => {
		server.close();
		server.closeAllConnections();
	});

	const f = await fixture(t, url);
	await f.openApp();
	const offline = await f.attach(`${origin}/offline.html`);
	assert.match(await offline.evaluate('document.body.textContent'), /Connect to load PixelDoll/);
	assert.equal(await offline.evaluate('document.querySelector("main a").href'), 'https://pixeldoll.app/');

	online = true;
	await offline.send('Page.navigate', { url });
	const studio = await f.attach(url);
	const studioMounted = 'Boolean(document.querySelector("#app")?.children.length && !document.querySelector("#startup-message"))';
	await until('hosted Studio', () => studio.evaluate(studioMounted));
	const build = await studio.invoke('desktop_build');
	assert.deepEqual(
		{ rendererAbiMin: build.rendererAbiMin, rendererAbiMax: build.rendererAbiMax },
		{ rendererAbiMin: 1, rendererAbiMax: 1 }
	);
	// 1.0.0 listed none; macOS and Linux webviews need the shell's own Save As and folder grants.
	assert.deepEqual(build.rendererFeatures, ['native-save-as', 'native-project-folder']);
	await assert.rejects(studio.invoke('desktop_set_locale', { locale: 'invalid' }), /invalid/);
	await studio.invoke('desktop_set_locale', { locale: 'en' });
	assert.equal(await studio.invoke('desktop_enabled'), false);
	assert(Array.isArray(await studio.invoke('desktop_clients')));
	await assert.rejects(studio.invoke('plugin:event|emit', {
		event: 'fixture-denied', payload: null
	}), /not allowed|denied/i);
	assert.equal((await studio.invoke('desktop_spending', { action: { kind: 'status' } })).enabled, false);
	assert.equal(await readFile(f.config, 'utf8'), f.original);
	await studio.invoke('desktop_show', { settings: true });
	await until('AI apps on the main hosted window', () =>
		studio.evaluate('Boolean(document.querySelector("[data-setting=connect-ai-apps]"))')
	);
	const added = await studio.invoke('desktop_register_client', { clientId: 'claude-code', add: true });
	assert(added.changed);
	assert.equal(await studio.invoke('desktop_enabled'), true, 'Adding an app enables AI access.');
	const removed = await studio.invoke('desktop_register_client', { clientId: 'claude-code', add: false });
	assert(removed.changed);
	assert.equal(await readFile(f.config, 'utf8'), f.original);

	await studio.invoke('desktop_set_enabled', { enabled: false });
	assert.equal(await studio.invoke('desktop_enabled'), false);
	await studio.invoke('desktop_set_enabled', { enabled: true });
	assert.equal(await studio.invoke('desktop_enabled'), true);
	await studio.evaluate("document.querySelector('dialog.settings-sheet[open]')?.requestClose()");
	t.diagnostic('Hosted Studio added and removed app setup and changed AI access without native prompts.');
	const client = await f.connect('Hosted Studio fixture');
	const catalog = await client.listTools({}, { timeout: childTimeout });
	assert(catalog.tools.some(({ name }) => name === 'render_frames'));

	await until('hosted worker and offline inventory', () => studio.evaluate(
		'navigator.serviceWorker.getRegistration().then((entry) => Boolean(entry?.active))'
	));
	const waitForDesktopCache = (build, paths) => until('the optional Desktop assets to be cached', () => studio.evaluate(
		`caches.open(${JSON.stringify(`pixeldoll-static:${url}:${build}`)}).then(async (cache) =>
			(await Promise.all(${JSON.stringify(paths)}.map((path) => cache.match(path)))).every(Boolean))`
	), 35_000);
	await waitForDesktopCache(next.previousBuild, next.previousDesktopPaths);
	await studio.send('Page.reload');
	await until('hosted worker control', () => studio.evaluate('Boolean(navigator.serviceWorker.controller)'));
	// A controller can exist before the online document has loaded its startup resources.
	// Finish that navigation before dropping the server and issuing the offline reload.
	await until('controlled Studio before disconnect', () => studio.evaluate(
		`document.readyState === 'complete' && ${studioMounted}`
	));
	online = false;
	await studio.evaluate('window.fixtureBeforeReload = true');
	await studio.send('Page.reload');
	try {
		await until('offline hosted Studio', () => studio.evaluate(
			`!window.fixtureBeforeReload && location.href === ${JSON.stringify(url)} && ${studioMounted}`
		));
	} catch (error) {
		t.diagnostic(JSON.stringify(await studio.evaluate(`({
			path: location.pathname, ready: document.readyState, previous: !!window.fixtureBeforeReload,
			controlled: !!navigator.serviceWorker?.controller, children: document.querySelector('#app')?.childElementCount,
			startup: document.querySelector('#startup-message')?.innerText,
			verificationError: document.body?.innerText.includes('could not verify its app files'),
			failed: performance.getEntriesByType('resource').filter(e => e.responseStatus >= 400)
				.map(e => [new URL(e.name).pathname, e.responseStatus])
		})`)));
		throw error;
	}
	assert.equal(await studio.evaluate('Boolean(navigator.serviceWorker.controller)'), true);
	t.diagnostic('Hosted Studio reloaded from the offline cache.');

	const [owner] = await f.appProcesses();
	assert(owner, 'The hosted Studio must have an owned shell process.');
	await studio.invoke('desktop_show');
	// Trusted input closes the startup update opportunity so the new deployment waits for the notice click.
	const shift = { key: 'Shift', code: 'ShiftLeft', windowsVirtualKeyCode: 16 };
	await studio.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...shift });
	await studio.send('Input.dispatchKeyEvent', { type: 'keyUp', ...shift });
	const listed = data(await runTool(client, 'list_characters'));
	const demo = listed.characters.find(({ demo }) => demo);
	assert(demo, 'The hosted demo must be available through MCP.');
	const inspected = data(await runTool(client, 'inspect_character', { detail: 'full', characterId: demo.id }));
	const renderArgs = {
		characterId: demo.id,
		clipId: inspected.moves[0].id,
		directions: [inspected.directions[0].id],
		frames: [0],
		scale: 1
	};
	await holdRender(studio, png(await runTool(client, 'render_frames', renderArgs)));
	online = true;
	deployment = next.files;
	await studio.evaluate("window.dispatchEvent(new Event('online'))");
	const readyUpdateButton = `(() => {
		const notice = [...document.querySelectorAll('.bu-toast')].find((element) =>
			element.querySelector('strong')?.textContent === ${JSON.stringify(`Update to v${next.version}`)});
		const button = notice?.querySelector('.bu-notice-activate');
		return button?.getClientRects().length && !button.disabled ? button : null;
	})()`;
	await desktopAsset.promise;
	await until('the hosted update notice while an optional chunk is stalled', () =>
		studio.evaluate(`Boolean(${readyUpdateButton})`)
	);
	t.diagnostic('The second hosted release is ready without the optional offline files.');
	let renderSettled = false;
	const held = runTool(client, 'render_frames', renderArgs).then(
		(result) => { renderSettled = true; return { result }; },
		(error) => { renderSettled = true; return { error }; }
	);
	await until('the hosted MCP call at the PNG encoder', () => studio.evaluate('window.__desktopTestRender.held'));
	assert.equal(renderSettled, false, 'The MCP call was still held when the update started.');
	await studio.evaluate(`${readyUpdateButton}.click()`);
	const reloadingMessage = /PixelDoll is reloading\. Try again shortly\./;
	const nextScript = `script[type="module"][src*="${next.build}"]`;
	await until('the updated hosted Studio document', async () => {
		// Observe the new document without waking the outgoing service worker during activation.
		try {
			const status = await studio.evaluate(`({
				loaded: Boolean(document.querySelector(${JSON.stringify(nextScript)}) && ${studioMounted}
					&& navigator.serviceWorker.controller),
				error: document.querySelector('.pwa-dialog[open] [role="alert"]')?.textContent
			})`);
			assert(!status.error, status.error);
			return status.loaded;
		} catch (error) {
			if (/Cannot find context|Execution context was destroyed|Inspected target navigated/i.test(error.message)) return false;
			throw error;
		}
	}, 30_000);
	releaseDesktopAsset.resolve();
	const outcome = await held;
	if (outcome.error) throw outcome.error;
	if (outcome.result.isError) {
		errorMatching(outcome.result, reloadingMessage);
		t.diagnostic('The interrupted render received the retryable reload error.');
	} else {
		assert.equal(data(outcome.result).characterId, demo.id);
		png(outcome.result);
	}
	const recovered = await until('the same MCP client to query the updated Studio', async () => {
		const result = await runTool(client, 'list_characters');
		if (!result.isError) return data(result);
		errorMatching(result, reloadingMessage);
		return false;
	});
	assert.deepEqual(recovered.characters, listed.characters);
	assert.deepEqual((await client.listTools({}, { timeout: childTimeout })).tools, catalog.tools);
	assert.deepEqual((await f.appProcesses()).map(({ ProcessId }) => ProcessId), [owner.ProcessId]);
	t.diagnostic('The hosted update loaded a new release in the same shell and MCP session.');

	await waitForDesktopCache(next.build, next.desktopPaths);
	await studio.mockPixelLab(() => assert.fail('Connecting sends no paid request.'), 0, new URL(url).origin);
	await connectThroughKeyPage(t, f, studio);
	await client.close();
	await f.stopApp();
	await f.waitForAppExit();
	online = false;
	const offlineClient = await f.connect('Cached Studio cold-start fixture');
	const cachedCatalog = await offlineClient.listTools({}, { timeout: childTimeout }).catch(async (error) => {
		t.diagnostic(`Offline restart has ${(await f.appProcesses()).length} fixture GUI process(es). Last bridge status: ${(await f.lastBridgeError()).trim()}`);
		throw error;
	});
	assert.deepEqual(cachedCatalog.tools, catalog.tools);
});

/** A raw JSON-RPC client on a protocol before 2026-07-28, so the test reads each message exactly as the companion
 *  wrote it, including notifications and fields the SDK would drop. */
async function connectRaw(t, f, protocolVersion, name) {
	const child = spawn(f.launcher, [], {
		cwd: f.root, env: { ...getDefaultEnvironment(), ...f.env }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true
	});
	await once(child, 'spawn');
	const messages = [];
	let buffer = '';
	let nextId = 0;
	child.stdout.setEncoding('utf8');
	child.stdout.on('data', (chunk) => {
		buffer += chunk;
		for (let end; (end = buffer.indexOf('\n')) >= 0; ) {
			const line = buffer.slice(0, end).trim();
			buffer = buffer.slice(end + 1);
			if (line) messages.push(JSON.parse(line));
		}
	});
	child.stderr.resume();
	const close = async () => {
		if (child.exitCode !== null || child.signalCode !== null) return;
		const exited = once(child, 'exit');
		child.stdin.end();
		const timer = setTimeout(() => child.kill(), 2000);
		await exited;
		clearTimeout(timer);
	};
	t.after(close);
	const send = (message) => child.stdin.write(JSON.stringify(message) + '\n');
	/** The whole JSON-RPC reply, `result` or `error`. */
	const request = async (method, params = {}) => {
		const id = ++nextId;
		send({ jsonrpc: '2.0', id, method, params });
		return until(`${name}: ${method}`, () => messages.find((message) => message.id === id && !message.method), childTimeout);
	};
	const initialized = await request('initialize', {
		protocolVersion, capabilities: {}, clientInfo: { name, version: '1.0.0' }
	});
	assert(initialized.result, JSON.stringify(initialized));
	assert.equal(initialized.result.protocolVersion, protocolVersion);
	send({ jsonrpc: '2.0', method: 'notifications/initialized' });
	const notified = (method) => messages.filter((message) => message.method === method && message.id === undefined).length;
	/** Stops reading the companion's output for `ms`, like an AI app that is busy. */
	const stall = (ms) => {
		child.stdout.pause();
		setTimeout(() => child.stdout.resume(), ms);
	};
	return { initialize: initialized.result, messages, request, notified, stall, close };
}

test('a site deploy re-delivers the instructions, tools and methods to the installed shell', {
	skip: !windows || !process.env.PIXELDOLL_DESKTOP_TEST_LIVE_DIST,
	timeout: 300_000
}, async (t) => {
	const dist = process.env.PIXELDOLL_DESKTOP_TEST_LIVE_DIST;
	assert(isAbsolute(dist));
	const original = await readFile(join(dist, 'assets', (await readdir(join(dist, 'assets')))
		.find((name) => /^instructions-[\w-]+\.js$/.test(name))), 'utf8');
	const lead = 'PixelDoll dresses, animates and exports pixel-art game characters as layered sprites.';
	assert(original.includes(lead), 'The site instructions open with their usual first sentence.');
	const marker = (release) => `Release ${release} of the site instructions.`;
	const asset = (path, prefix) => path.startsWith(`assets/${prefix}-`) && path.endsWith('.js');
	const replaceOnce = (source, from, to, label) => {
		assert.equal(source.split(from).length, 2, `The built ${label} has exactly one anchor to patch.`);
		return source.replace(from, () => to);
	};
	// Release B: new instructions, a tool field this binary has no name for, one malformed tool and a prompts method.
	const releaseB = await nextHostedRelease(dist, {
		patch(path, source) {
			if (asset(path, 'instructions')) return replaceOnce(source, lead, `${marker('B')} ${lead}`, 'instructions');
			if (asset(path, 'catalog')) {
				source = replaceOnce(source, '"name":"list_characters","title":"List characters",',
					'"name":"list_characters","title":"List characters","fieldFromNextYear":{"kept":[1,"two"]},', 'tool catalog');
				const undo = /("name":"undo"[^]*?"inputSchema":\{"type":)"object"/;
				assert.match(source, undo);
				return source.replace(undo, '$1"array"');
			}
			if (asset(path, 'serverMethods')) {
				// The two empty objects are SERVER_CAPABILITIES and SERVER_METHODS, under whatever names the minifier chose.
				const empty = /\b([\w$]+)=\{\},([\w$]+)=\{\}/g;
				assert.equal(source.match(empty)?.length, 1, 'The built server methods have exactly one anchor to patch.');
				return source.replace(empty, (_, capabilities, methods) =>
					// The handler also tells the AI app of progress and a log line before it replies, and returns what it
					// learned of the request.
					`${capabilities}={prompts:{listChanged:!0}},${methods}={"prompts/list":async(_p,c)=>({sent:[` +
					'await c.notify("notifications/progress",{progress:1,message:"from Studio",progressToken:"forged"}),' +
					'await c.notify("notifications/message",{level:"info",data:"from Studio"})],' +
					'token:c.request?.meta?.progressToken??null,session:c.session,later:_p?.fieldFromNextYear??null,' +
					// Asked to, it sends more than the AI app's pipe holds, to show a slow reader loses no reply.
					'flooded:c.request?.meta?.["pixeldoll.test/flood"]?await(async()=>{let n=0;for(let i=0;i<14;i++)n+=await c.notify(' +
					'"notifications/message",{level:"debug",data:"x".repeat(15e3)});return n})():0,' +
					'prompts:[{name:"release-b-prompt",description:`asked on ${c.protocolVersion}`}]})}');
			}
		}
	});
	// Release C, two versions after A: other instructions and no prompts method, so the site takes it back.
	const releaseC = await nextHostedRelease(dist, {
		step: 2,
		patch(path, source) {
			if (asset(path, 'instructions')) return replaceOnce(source, lead, `${marker('C')} ${lead}`, 'instructions');
		}
	});

	let online = true;
	let deployment;
	const types = new Map([
		['.html', 'text/html'], ['.js', 'text/javascript'], ['.css', 'text/css'],
		['.json', 'application/json'], ['.webmanifest', 'application/manifest+json']
	]);
	const server = createHttpServer(async (request, response) => {
		if (!online) return response.destroy();
		try {
			const path = decodeURIComponent(new URL(request.url, 'http://127.0.0.1').pathname);
			const name = path.slice(1) || 'index.html';
			const file = join(dist, name);
			const scoped = relative(dist, file);
			if (scoped.startsWith('..') || isAbsolute(scoped)) return response.writeHead(404).end();
			const bytes = deployment?.files.get(name) ?? await readFile(file);
			response.writeHead(200, {
				'Content-Type': types.get(extname(file)) ?? 'application/octet-stream',
				'Cache-Control': 'no-store'
			}).end(bytes);
		} catch (error) {
			if (error.code !== 'ENOENT') t.diagnostic(String(error));
			response.writeHead(404).end();
		}
	});
	const url = `http://127.0.0.1:${await listen(server)}/`;
	t.after(() => {
		server.close();
		server.closeAllConnections();
	});

	const f = await fixture(t, url);
	const stored = (name) => readFile(join(f.root, 'mcp', name), 'utf8').catch((error) => {
		if (error.code === 'ENOENT') return undefined;
		throw error;
	});
	const storedServer = async () => JSON.parse((await stored('server.json')) ?? '{}');
	await f.openApp();
	const studio = await f.attach(url);
	const studioMounted = 'Boolean(document.querySelector("#app")?.children.length && !document.querySelector("#startup-message"))';
	await until('hosted Studio release A', () => studio.evaluate(studioMounted));
	await studio.invoke('desktop_set_enabled', { enabled: true });
	await until('release A instructions in the shell cache', async () =>
		(await stored('instructions.md'))?.startsWith(lead));
	assert.equal((await storedServer()).methods, undefined, 'Release A serves only tools.');
	await until('the hosted worker', () => studio.evaluate(
		'navigator.serviceWorker.getRegistration().then((entry) => Boolean(entry?.active))'
	));
	await studio.send('Page.reload');
	await until('hosted worker control', () => studio.evaluate('Boolean(navigator.serviceWorker.controller)'));
	await until('hosted Studio after the reload', () => studio.evaluate(studioMounted));

	const legacy = await connectRaw(t, f, '2025-06-18', 'Legacy raw client');
	assert(legacy.initialize.instructions.startsWith(lead), 'The handshake returns the instructions release A cached.');
	assert.equal(legacy.initialize.capabilities.prompts, undefined);
	const listA = (await legacy.request('tools/list')).result.tools;
	const names = listA.map(({ name }) => name);
	assert(names.includes('undo') && names.includes('list_characters'));
	const modern = await f.connectModern('Listening modern client', {});
	assert.deepEqual((await modern.request('tools/list', {})).tools.map(({ name }) => name), names);
	const listenId = modern.lines.length;
	void modern.request('subscriptions/listen', { notifications: { toolsListChanged: true } }, 240_000).catch(() => {});
	const modernNotices = () => modern.lines.slice(listenId).map((line) => JSON.parse(line))
		.filter(({ method, id }) => method === 'notifications/tools/list_changed' && id === undefined).length;
	assert.equal(data(await runTool(await f.connect('Free call before the deploy'), 'list_characters')).characters.length > 0, true);

	// Trusted input closes the startup update opportunity, so each deploy waits for its notice to be clicked.
	const shift = { key: 'Shift', code: 'ShiftLeft', windowsVirtualKeyCode: 16 };
	await studio.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...shift });
	await studio.send('Input.dispatchKeyEvent', { type: 'keyUp', ...shift });
	async function deploy(release) {
		deployment = release;
		await studio.evaluate("window.dispatchEvent(new Event('online'))");
		const button = `(() => {
			const notice = [...document.querySelectorAll('.bu-toast')].find((element) =>
				element.querySelector('strong')?.textContent === ${JSON.stringify(`Update to v${release.version}`)});
			const button = notice?.querySelector('.bu-notice-activate');
			return button?.getClientRects().length && !button.disabled ? button : null;
		})()`;
		await until(`the update notice for v${release.version}`, () => studio.evaluate(`Boolean(${button})`), 35_000);
		await studio.evaluate(`${button}.click()`);
		await until(`hosted Studio v${release.version}`, async () => {
			try {
				return await studio.evaluate(`Boolean(document.querySelector('script[type="module"][src*="${release.build}"]')
					&& ${studioMounted} && navigator.serviceWorker.controller)`);
			} catch (error) {
				if (/Cannot find context|Execution context was destroyed|Inspected target navigated/i.test(error.message)) return false;
				throw error;
			}
		}, 30_000);
	}

	const legacyNotices = legacy.notified('notifications/tools/list_changed');
	await deploy(releaseB);
	await until('release B instructions in the shell cache', async () =>
		(await stored('instructions.md'))?.startsWith(marker('B')));
	t.diagnostic('The deploy re-delivered the instructions and the shell cached them.');
	assert.deepEqual(await storedServer(), {
		capabilities: { prompts: { listChanged: true } }, methods: ['prompts/list']
	});
	await until('the legacy client to hear of the changed list',
		() => legacy.notified('notifications/tools/list_changed') > legacyNotices);
	await until('the listening 2026-07-28 client to hear of the changed list', () => modernNotices() > 0);
	t.diagnostic('A 2025-06-18 client and a 2026-07-28 subscription both heard of the changed tool list.');

	const listB = (await legacy.request('tools/list')).result.tools;
	assert.deepEqual(listB.map(({ name }) => name), names.filter((name) => name !== 'undo'),
		'The malformed tool costs only itself.');
	assert.deepEqual(listB.find(({ name }) => name === 'list_characters').fieldFromNextYear, { kept: [1, 'two'] },
		'A field this binary has no name for reaches the client unchanged.');
	assert.deepEqual((await modern.request('tools/list', {})).tools.find(({ name }) => name === 'list_characters')
		.fieldFromNextYear, { kept: [1, 'two'] });
	// The method arrived with the deploy, so the connection that is already open can use it.
	const promptsOpen = await until('prompts/list on the open connection', async () => {
		const reply = await legacy.request('prompts/list');
		return reply.result ?? (reply.error?.code === -32601 ? false : assert.fail(JSON.stringify(reply)));
	}, 10_000);
	assert.deepEqual(promptsOpen.prompts, [{ name: 'release-b-prompt', description: 'asked on 2025-06-18' }]);

	// Studio's notifications for a request reach the AI app ahead of the reply. Progress goes only to a request that
	// asked for it, under the client's own token.
	const noticed = (all, from) => all.slice(from)
		.filter(({ method }) => method === 'notifications/progress' || method === 'notifications/message')
		.map(({ method, params }) => [method, params]);
	const log = ['notifications/message', { level: 'info', data: 'from Studio' }];
	// Only the one request Studio answered reached the page: the shell refused the earlier tries itself.
	assert.deepEqual(noticed(legacy.messages, 0), [log], 'The request asked for no progress, so only the log line came.');
	const legacyFrom = legacy.messages.length;
	const asked = (await legacy.request('prompts/list', { _meta: { progressToken: 'legacy-token' } })).result;
	assert.deepEqual([asked.sent, asked.token], [[true, true], 'legacy-token']);
	assert.deepEqual(noticed(legacy.messages, legacyFrom), [
		['notifications/progress', { progress: 1, message: 'from Studio', progressToken: 'legacy-token' }], log
	]);
	const position = (found) => legacy.messages.findIndex(found);
	assert(position(({ result }) => result?.token === 'legacy-token') >
		position(({ params }) => params?.progressToken === 'legacy-token'), 'The reply came after its notifications.');
	const modernFrom = modern.lines.length;
	const modernAsked = await modern.request('prompts/list', { _meta: { progressToken: 7 } });
	assert.deepEqual([modernAsked.sent, modernAsked.token], [[true, true], 7]);
	const modernHeard = modern.lines.slice(modernFrom).map((line) => JSON.parse(line)).filter(({ id }) => id === undefined);
	assert.deepEqual(noticed(modernHeard, 0), [
		['notifications/progress', { progress: 1, message: 'from Studio', progressToken: 7 }], log
	]);
	// Outside a call: a client on an earlier protocol hears it at once, a 2026-07-28 client does not, and nothing goes
	// to a connection that is not open or under a name the shell sends itself.
	const later = { method: 'notifications/message', params: { level: 'info', data: 'after the call' } };
	const sessionFrom = legacy.messages.length;
	assert.equal(await studio.invoke('desktop_client_notify', { session: asked.session, ...later }), true);
	await until('the notification outside a call', () => legacy.messages.length > sessionFrom);
	assert.deepEqual(noticed(legacy.messages, sessionFrom), [[later.method, later.params]]);
	const quietFrom = modern.lines.length;
	assert.equal(await studio.invoke('desktop_client_notify', { session: modernAsked.session, ...later }), true);
	assert.equal(await studio.invoke('desktop_client_notify', { session: randomUUID(), ...later }), false);
	assert.equal(await studio.invoke('desktop_client_notify', { session: asked.session, call: randomUUID(), ...later }), false);
	await assert.rejects(studio.invoke('desktop_client_notify', {
		session: asked.session, method: 'notifications/tools/list_changed'
	}));
	// A request through Studio and back gives a wrongly passed notification, sent well before it, time to show.
	await modern.request('prompts/list', {});
	assert(!modern.lines.slice(quietFrom).some((line) => line.includes('after the call')),
		'A 2026-07-28 client takes no notification outside a request.');
	assert.deepEqual(noticed(legacy.messages, sessionFrom), [[later.method, later.params]]);
	// An AI app that stops reading for a few seconds while Studio notifies it still gets the call's reply, after
	// every notification the shell took.
	const floodFrom = legacy.messages.length;
	legacy.stall(3_500);
	const flooded = await legacy.request('prompts/list', { _meta: { 'pixeldoll.test/flood': true } });
	assert(flooded.result, JSON.stringify(flooded.error));
	assert(flooded.result.flooded >= 10, `The shell took ${flooded.result.flooded} of 14 notifications.`);
	const large = legacy.messages.slice(floodFrom).filter(({ params }) => params?.data?.length === 15_000);
	assert.equal(large.length, flooded.result.flooded);
	assert.equal(legacy.messages.at(-1), flooded, 'The reply came last.');
	// A params field the shell's SDK has no name for reaches the page on a method that SDK knows.
	assert.deepEqual((await legacy.request('prompts/list', { fieldFromNextYear: { kept: [1] } })).result.later, { kept: [1] });
	t.diagnostic('Studio notified both clients inside a request, and the earlier-protocol client outside one.');
	const freshB = await connectRaw(t, f, '2025-06-18', 'Client after release B');
	assert(freshB.initialize.instructions.startsWith(marker('B')));
	assert.deepEqual(freshB.initialize.capabilities.prompts, { listChanged: true });
	assert.deepEqual((await freshB.request('prompts/list')).result.prompts.map(({ name }) => name), ['release-b-prompt']);
	assert.equal(data(await runTool(await f.connect('Free call after the deploy'), 'list_characters')).characters.length > 0, true);
	t.diagnostic('Release B: a new tool field passed unchanged, a malformed tool dropped alone, and prompts/list reached the page.');

	await deploy(releaseC);
	await until('release C instructions in the shell cache', async () =>
		(await stored('instructions.md'))?.startsWith(marker('C')));
	await until('release C to take the prompts method back', async () => (await storedServer()).methods === undefined);
	// The client that started under release B still advertises prompts, but the method is gone.
	const gone = await until('prompts/list to be refused after release C', async () => {
		const reply = await freshB.request('prompts/list');
		return reply.error?.code === -32601 ? reply : false;
	}, 10_000);
	assert.equal(gone.result, undefined);
	const freshC = await connectRaw(t, f, '2025-06-18', 'Client after release C');
	assert(freshC.initialize.instructions.startsWith(marker('C')));
	assert.equal(freshC.initialize.capabilities.prompts, undefined);
	const listC = (await freshC.request('tools/list')).result.tools;
	assert.deepEqual(listC.map(({ name }) => name), names);
	assert.equal(listC.find(({ name }) => name === 'list_characters').fieldFromNextYear, undefined);
	t.diagnostic('Release C replaced the instructions and took the method back at the next handshake.');

	await Promise.all([legacy.close(), freshB.close(), freshC.close(), modern.close()]);
	await f.stopApp();
	await f.waitForAppExit();
	online = false;
	const offline = await connectRaw(t, f, '2025-06-18', 'Offline client');
	assert(offline.initialize.instructions.startsWith(marker('C')), 'The cached instructions serve without the site.');
	assert.deepEqual((await offline.request('tools/list')).result.tools.map(({ name }) => name), names,
		'Studio starts from the worker cache without the site.');
	await offline.close();
	t.diagnostic('Offline, the shell served the cached instructions and Studio listed tools from its cache.');

	// Without a cached copy (a first run, or a copy that is gone), the handshake points to the overview tool.
	await f.stopApp();
	await f.waitForAppExit();
	await rm(join(f.root, 'mcp', 'instructions.md'));
	online = true;
	const uncached = await connectRaw(t, f, '2025-06-18', 'Client without cached instructions');
	assert.match(uncached.initialize.instructions, /^PixelDoll dresses, animates and exports pixel-art game characters\. Start with pixeldoll_overview/);
	assert(!uncached.initialize.instructions.includes('Release'), 'The pointer is compiled, not a site copy.');
	assert.deepEqual((await uncached.request('tools/list')).result.tools.map(({ name }) => name), names);
	await until('Studio to cache the instructions again', async () =>
		(await stored('instructions.md'))?.startsWith(marker('C')));
	t.diagnostic('Without a cached copy the handshake returned the pointer, tools listed, and Studio cached the text again.');
});

test('isolated desktop MCP cold start, shared Studio, recovery, registration and hidden generation', {
	skip: windows ? false : 'WebView2 CDP and owned-process checks require Windows.',
	timeout: 300_000
}, async (t) => {
	const f = await fixture(t);
	const a = await f.connect();
	await assert.rejects(
		a.listTools(undefined, { timeout: childTimeout }),
		/Turn on AI access in PixelDoll/
	);
	errorMatching(await runTool(a, 'list_characters'), accessOff);
	assert.deepEqual(await f.appProcesses(), [], 'Discovery and disabled calls leave the desktop app closed.');

	await f.openApp();
	let cdp = await f.attach();
	const build = await cdp.invoke('desktop_build');
	assert.match(build.version, /^\d+\.\d+\.\d+$/);
	assert.equal(build.version, a.getServerVersion()?.version);
	assert.match(build.platform, /^windows-(x86_64|aarch64|x86)$/);
	assert.equal(build.rendererAbiMin, 1);
	assert.equal(build.rendererAbiMax, 1);
	assert.match(build.rendererGeneration, /^\d+$/);
	assert.equal(build.testIsolation, true, 'Isolated builds must never check for public updates.');
	// Tauri's bridge can answer before Studio has mounted, and Studio draws before saved work opens: shortcuts and the
	// header's actions wait for it together.
	await until('Studio to open saved work before opening Settings', () =>
		cdp.evaluate('!!document.querySelector(".header-actions:not([inert])")')
	);
	await cdp.evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', {
		key: ',', ctrlKey: true, cancelable: true
	}))`);
	await until('AI apps in Settings navigation', () =>
		cdp.evaluate('document.querySelector(\'[data-setting-section="ai-apps"]\')?.textContent.includes("AI apps")')
	);
	await cdp.evaluate(`(() => {
		const search = document.querySelector('.settings-index input[type="search"]');
		search.value = 'MCP';
		search.dispatchEvent(new Event('input', { bubbles: true }));
	})()`);
	await until('Connect AI apps in Settings search', () => cdp.evaluate(`(() => {
		const result = [...document.querySelectorAll('.settings-panel .search-result')]
			.find((row) => row.textContent.includes('Connect AI apps'));
		if (!result) return false;
		result.click();
		return true;
	})()`));
	await until('the connection controls on the AI apps page', () => cdp.evaluate(`(() => {
		const panel = document.querySelector('.settings-panel');
		return panel?.getAttribute('aria-label') === 'AI apps' &&
			!!panel.querySelector('[data-ai-app="Claude Code"] button');
	})()`));
	assert.deepEqual((await cdp.invoke('desktop_clients')).map(({ id, status }) => ({ id, status })), [
		{ id: 'claude-code', status: 'ready' }
	]);
	const setup = JSON.parse(await cdp.invoke('desktop_setup', { clientId: 'claude-code' }));
	assert.equal(setup.mcpServers.pixeldoll.command, f.launcher);
	assert.equal(await readFile(f.config, 'utf8'), f.original, 'Loading setup does not edit configuration.');
	assert.equal(await cdp.invoke('desktop_enabled'), false, 'Loading setup does not grant consent.');
	await cdp.evaluate(`(() => {
		const app = document.querySelector('[data-ai-app="Claude Desktop"]');
		app.closest('details').open = true;
		app.querySelector('button').click();
	})()`);
	await until('Claude Desktop manual setup instructions', () => cdp.evaluate(
		`document.querySelector('[data-ai-app="Claude Desktop"] textarea')?.value.includes('pixeldoll')`
	));
	assert.equal(await cdp.invoke('desktop_enabled'), false, 'Opening a manual guide does not grant consent.');
	await cdp.evaluate(`document.querySelector('[data-ai-app="Claude Code"] button').click()`);
	await until('the app to be added', () => cdp.evaluate(
		`document.querySelector('[data-ai-app="Claude Code"] button')?.textContent.trim() === 'Remove setup'`
	));
	assert.equal(await cdp.invoke('desktop_enabled'), true, 'Adding an app enables AI access.');
	assert.equal((await cdp.invoke('desktop_clients')).find(({ id }) => id === 'claude-code')?.status, 'connected');
	const registered = JSON.parse(await readFile(f.config, 'utf8'));
	assert.equal(registered.mcpServers.pixeldoll.command, f.launcher);
	assert.equal(registered.mcpServers['fixture-other'].command, 'fixture-only');
	assert(!(await cdp.invoke('desktop_register_client', { clientId: 'claude-code', add: true })).changed);
	data(await runTool(a, 'list_characters'));
	const toggleAccess = () => cdp.evaluate(`document.querySelector('[data-setting="connect-ai-apps"] [role="switch"]').click()`);
	const waitForAccess = (enabled) => until(`the access switch to turn ${enabled ? 'on' : 'off'}`, () =>
		cdp.evaluate(`document.querySelector('[data-setting="connect-ai-apps"] [role="switch"]')?.checked === ${enabled}`)
	);
	await toggleAccess();
	await waitForAccess(false);
	errorMatching(await runTool(a, 'list_characters'), accessOff);
	await toggleAccess();
	await waitForAccess(true);
	data(await runTool(a, 'list_characters'));
	await toggleAccess();
	await waitForAccess(false);
	errorMatching(await runTool(a, 'list_characters'), accessOff);
	assert.deepEqual(JSON.parse(await readFile(f.config, 'utf8')), registered, 'Turning off access keeps app setup.');
	const removed = await cdp.invoke('desktop_register_client', { clientId: 'claude-code', add: false });
	assert(removed.changed);
	assert.equal(await readFile(f.config, 'utf8'), f.original, 'Remove restores the fixture bytes.');
	assert.equal(await cdp.invoke('desktop_enabled'), false, 'Removing an app does not grant consent.');
	const [disabledOwner] = await f.appProcesses();
	assert(disabledOwner, 'Studio is running with AI access off.');
	await cdp.invoke('desktop_show');
	await until('the visible Studio window', () => f.studioWindow(disabledOwner.ProcessId));
	const { rendererGeneration } = await cdp.invoke('desktop_build');
	await assert.rejects(cdp.invoke('desktop_close_response', {
		requestId: '1', rendererGeneration, ready: true
	}), /close_request_expired/);
	await cdp.evaluate(`document.querySelector('dialog.settings-sheet[open]')?.requestClose()`);
	await until('Settings to close', () => cdp.evaluate(`!document.querySelector('dialog.settings-sheet[open]')`));
	await cdp.evaluate(`document.querySelector('.customize-action')?.click()`);
	await until('the Outfits tab', () => cdp.evaluate(`Boolean(document.querySelector('#customization-tab-outfits'))`));
	await cdp.evaluate(`document.querySelector('#customization-tab-outfits').click()`);
	const outfitForm = '[data-update-draft]';
	await until('the Save current look button', () => cdp.evaluate(
		`Boolean(document.querySelector('[data-trail="outfits.saveCurrentLook"]'))`
	));
	await cdp.evaluate(`document.querySelector('[data-trail="outfits.saveCurrentLook"]').click()`);
	await until('the outfit name form', () => cdp.evaluate(`Boolean(document.querySelector('${outfitForm}'))`));
	assert.equal(await f.studioWindow(disabledOwner.ProcessId, true), true, 'Try to close with an outfit draft.');
	await until('the Quit anyway dialog for open work', () => f.studioWindow(disabledOwner.ProcessId, false, 'find'));
	assert.equal(await f.studioWindow(disabledOwner.ProcessId, false, 'dismiss'), true, 'Keep Studio open.');
	await until('the dialog to close', async () => !(await f.studioWindow(disabledOwner.ProcessId, false, 'find')));
	assert.equal(await f.studioWindow(disabledOwner.ProcessId), true);
	assert(await cdp.evaluate(`Boolean(document.querySelector('${outfitForm}'))`), 'Keep open leaves the outfit draft.');
	await cdp.evaluate(`(() => {
		const put = IDBObjectStore.prototype.put;
		IDBObjectStore.prototype.put = function (record, ...args) {
			const request = put.call(this, record, ...args);
			if ((record?.manifest?.presets ?? record?.presets)?.some(({ name }) => name === 'Close fixture outfit')) {
				IDBObjectStore.prototype.put = put;
				const transaction = this.transaction;
				const complete = transaction.oncomplete;
				transaction.oncomplete = (event) => {
					window.resumeCloseSave = () => complete.call(transaction, event);
				};
			}
			return request;
		};
		const form = document.querySelector('${outfitForm}');
		const name = form.querySelector('input');
		name.value = 'Close fixture outfit';
		name.dispatchEvent(new Event('input', { bubbles: true }));
		form.requestSubmit();
	})()`);
	await until('the outfit save completion gate', () => cdp.evaluate('Boolean(window.resumeCloseSave)'));
	await cdp.invoke('desktop_show', { settings: true });
	await until('standalone Settings to open during the save', () => cdp.evaluate(
		`Boolean(document.querySelector('dialog.settings-sheet[open]'))`
	));
	await cdp.evaluate(`window.__TAURI__.event.listen('pixeldoll-close-requested', ({ payload }) => {
		window.fixtureCloseRequest = payload;
	}, { target: { kind: 'Webview', label: 'main' } })`);
	await cdp.invoke('desktop_native_update', { retry: false, fixtureHandoff: 'quit' });
	const closeRequest = await until('the native close request', () => cdp.evaluate('window.fixtureCloseRequest'));
	await assert.rejects(cdp.invoke('desktop_close_response', {
		...closeRequest, rendererGeneration: String(BigInt(closeRequest.rendererGeneration) + 1n), ready: true
	}), /close_request_expired/);
	await until('Studio to wait for the save before closing', () => cdp.evaluate('document.body.inert'));
	await cdp.evaluate('setTimeout(window.resumeCloseSave, 0)');
	cdp.close();
	await f.waitForAppExit();
	errorMatching(await runTool(a, 'list_characters'), accessOff);
	assert.deepEqual(await f.appProcesses(), [], 'Disabled calls leave Studio closed.');

	await f.openApp();
	cdp = await f.attach();
	await until('Customize to return after closing the app there', () => cdp.evaluate(
		`Boolean(document.querySelector('#customization-tab-outfits'))`
	));
	await cdp.invoke('desktop_register_client', { clientId: 'claude-code', add: true });
	assert.equal(await cdp.invoke('desktop_enabled'), true);
	await a.listTools(undefined, { timeout: childTimeout });
	cdp.close();
	await f.stopApp();
	await f.waitForAppExit();
	t.diagnostic('Registration, disconnection, and disabled discovery passed.');

	const b = await f.connect('PixelDoll media fixture');
	const cold = await Promise.all([
		a.listTools(undefined, { timeout: childTimeout }),
		b.listTools(undefined, { timeout: childTimeout })
	]).catch(async (error) => {
		const appCount = (await f.appProcesses()).length;
		t.diagnostic(`Cold launch left ${appCount} fixture GUI process(es). Last bridge status: ${(await f.lastBridgeError()).trim()}`);
		if (appCount) {
			try {
				const page = await f.attach();
				const startup = await page.evaluate(`({
					path: location.pathname, ready: document.readyState,
					mounted: Boolean(document.querySelector('#app')?.children.length),
					bridge: Boolean(window.__TAURI__?.core.invoke)
				})`);
				t.diagnostic(`Cold renderer: ${JSON.stringify(startup)}`);
				page.close();
			} catch (diagnosticError) {
				t.diagnostic(`Cold renderer unavailable: ${diagnosticError.message}`);
			}
		}
		throw error;
	});
	const [catalogA, catalogB] = cold;
	assert.deepEqual(catalogA.tools, catalogB.tools);
	const names = new Set(catalogA.tools.map(({ name }) => name));
	for (const name of [
		'list_characters', 'inspect_character', 'render_frames', 'copy_demo_character', 'request_budget',
		'import_local_character', 'list_pixellab_characters', 'import_pixellab_character',
		'link_pixellab_character', 'get_project_folder', 'share_media',
		'list_shared_items', 'preview_shared_item', 'keep_shared_item', 'list_try_on_looks',
		'inspect_try_on_look', 'create_try_on_looks', 'finish_try_on_look',
		'accept_try_on_look', 'preview_library_backup', 'restore_library_backup', 'export_library_backup',
		'export_item', 'export_move', 'set_item_follow'
	]) {
		assert(names.has(name), `Missing MCP tool ${name}.`);
	}
	assert.equal(
		catalogA.tools.find(({ name }) => name === 'render_frames')?.inputSchema.properties.characterId.type,
		'string'
	);
	const [listA, listB] = (await Promise.all([
		runTool(a, 'list_characters'),
		runTool(b, 'list_characters')
	])).map(data);
	assert.deepEqual(listA.characters, listB.characters);
	const demo = listA.characters.find(({ demo }) => demo);
	assert(demo, 'The packaged demo must be available from both clients.');
	const [owner] = await until('one app for both concurrent discovery requests', async () => {
		const apps = await f.appProcesses();
		return apps.length === 1 && apps;
	});
	const inspected = data(await runTool(a, 'inspect_character', { detail: 'full', characterId: demo.id }));
	const renderArgs = {
		characterId: demo.id,
		clipId: inspected.moves[0].id,
		directions: [inspected.directions[0].id],
		frames: [0],
		scale: 1
	};
	const [copy, rendered] = await Promise.all([
		runTool(a, 'copy_demo_character'),
		runTool(b, 'render_frames', renderArgs)
	]);
	assert.equal(data(rendered).characterId, demo.id);
	const dimensions = png(rendered);
	const { characterId } = data(copy);
	assert(characterId && characterId !== demo.id);
	const opened = data(await runTool(a, 'open_character', { characterId }));
	assert.equal(opened.id, characterId);
	assert.equal(data(await runTool(b, 'list_characters')).open, characterId, 'Both clients see one live Studio.');
	const copiedWardrobe = data(await runTool(a, 'inspect_character', { detail: 'full', characterId }));
	const wizardHat = copiedWardrobe.items.find(({ name }) => name === 'Wizard hat');
	assert(wizardHat, 'The copied demo has the Wizard hat used to test overlapping layers.');
	const layerArgs = { characterId, itemId: wizardHat.id, clipId: 'default', direction: 'south', onlyDirection: true };
	const order = data(await runTool(a, 'adjust_item_layer_order', layerArgs));
	assert(order.behind || order.ahead, 'The Wizard hat overlaps at least one other layer.');
	const step = order.behind ? 'backward' : 'forward';
	const shift = { ...layerArgs, step, expectedRevision: order.revision };
	const stepped = data(await runTool(b, 'adjust_item_layer_order', shift));
	assert.equal(stepped.saved, true);
	assert.equal(stepped.changed, true);
	assert.equal(stepped.visibleDirection, layerArgs.direction);
	errorMatching(await runTool(b, 'adjust_item_layer_order', shift), /layer order changed/i);
	const shiftedOrder = data(await runTool(a, 'adjust_item_layer_order', layerArgs));
	assert.equal(shiftedOrder.position, order.position + (step === 'backward' ? -1 : 1));
	const layerUndo = data(await runTool(a, 'inspect_character', { detail: 'full', characterId })).history.undo.stepId;
	data(await runTool(b, 'undo', { characterId, expectedStepId: layerUndo }));
	assert.equal(data(await runTool(a, 'adjust_item_layer_order', layerArgs)).position, order.position);
	t.diagnostic('MCP stepped one overlapping layer, refused a stale revision, and restored the order with Undo.');
	const changed = data(await runTool(b, 'wear_items', { characterId, takeOff: ['head'] }));
	assert.equal(changed.changed, true);
	assert.equal(changed.saved, true);
	const outfit = data(await runTool(b, 'save_outfit', { characterId, name: 'MCP test look' }));
	assert.equal(outfit.characterId, characterId);
	assert.equal(outfit.saved, true);
	const inspectedCopy = data(await runTool(a, 'inspect_character', { detail: 'full', characterId }));
	assert(inspectedCopy.outfits.some(({ id }) => id === outfit.outfitId), 'The other client can read the exact saved outfit.');
	const held = inspectedCopy.items.find(({ slot, twoHanded }) => slot === 'main_hand' && typeof twoHanded === 'boolean');
	assert(held, 'The copied demo contains a saved held item.');
	data(await runTool(b, 'wear_items', { characterId, wear: [held.id] }));
	const hands = { characterId, itemId: held.id, twoHanded: !held.twoHanded };
	const handsChanged = data(await runTool(b, 'set_item_handedness', hands));
	assert.equal(handsChanged.saved, true);
	assert.equal(handsChanged.changed, true);
	// Replies leave empty lists out, so a missing unequipped means nothing was taken off.
	assert.deepEqual(handsChanged.unequipped ?? [], []);
	const afterHands = data(await runTool(a, 'inspect_character', { detail: 'full', characterId }));
	const changedItem = afterHands.items.find(({ id }) => id === held.id);
	assert.equal(changedItem.twoHanded, hands.twoHanded);
	assert.equal(changedItem.worn, true);
	assert.equal(data(await runTool(b, 'set_item_handedness', hands)).changed, false);
	const sameHands = data(await runTool(a, 'inspect_character', { detail: 'full', characterId }));
	assert.equal(sameHands.history.undo.stepId, afterHands.history.undo.stepId);
	data(await runTool(b, 'set_item_handedness', { ...hands, twoHanded: held.twoHanded }));
	data(await runTool(b, 'wear_outfit', { characterId, outfitId: outfit.outfitId }));
	t.diagnostic('MCP changed a held item and kept the same history step when the setting was repeated.');
	const beforeFollow = data(await runTool(a, 'inspect_character', { detail: 'full', characterId }));
	const initialFollow = beforeFollow.items.find(({ id }) => id === held.id).follow;
	assert.deepEqual(initialFollow, { mode: 'turn', categoryDefault: 'turn', joint: 'hand_r', override: null });
	const followArgs = { characterId, itemId: held.id, mode: 'off' };
	const followed = data(await runTool(b, 'set_item_follow', followArgs));
	const hiddenFollow = { ...initialFollow, mode: 'off', override: 'off' };
	assert.deepEqual(followed.follow, hiddenFollow);
	assert.equal(followed.changed, true);
	assert.equal(followed.saved, true);
	const afterFollow = data(await runTool(a, 'inspect_character', { detail: 'full', characterId }));
	assert.deepEqual(afterFollow.items.find(({ id }) => id === held.id).follow, hiddenFollow);
	const itemInspection = data(await runTool(a, 'inspect_item', {
		characterId, itemId: held.id, clipId: 'walk', directions: ['south'], frames: [0], scale: 1
	}));
	assert.deepEqual(itemInspection.follow, hiddenFollow);
	cdp = await f.attach();
	assert.equal(await cdp.evaluate(`new Promise((resolve, reject) => {
		const opened = indexedDB.open('pixeldoll');
		opened.onerror = () => reject(opened.error);
		opened.onsuccess = () => {
			const db = opened.result;
			const tx = db.transaction('projects');
			const record = tx.objectStore('projects').get(${JSON.stringify(characterId)});
			tx.onabort = () => { db.close(); reject(tx.error ?? new Error('Could not read stored follow setting')); };
			tx.oncomplete = () => {
				db.close();
				resolve(record.result?.manifest.items.find(({ id }) => id === ${JSON.stringify(held.id)})?.follow ?? null);
			};
		};
	})`), 'off', 'The copied item follow override is stored in the library.');
	const sameFollow = data(await runTool(b, 'set_item_follow', followArgs));
	assert.equal(sameFollow.changed, false);
	assert.equal(sameFollow.saved, true);
	const unchangedFollow = data(await runTool(a, 'inspect_character', { detail: 'full', characterId }));
	const followStep = afterFollow.history.undo.stepId;
	assert.equal(unchangedFollow.history.undo.stepId, followStep);
	errorMatching(await runTool(b, 'undo', { characterId, expectedStepId: beforeFollow.history.undo.stepId }), /next history step changed/i);
	assert.equal(data(await runTool(b, 'undo', { characterId, expectedStepId: followStep })).saved, true);
	const undoneFollow = data(await runTool(a, 'inspect_character', { detail: 'full', characterId }));
	assert.deepEqual(undoneFollow.items.find(({ id }) => id === held.id).follow, initialFollow);
	t.diagnostic('MCP saved the follow override, kept history on repeat, and restored the category default with guarded Undo.');
	await a.close();
	assert.equal(data(await runTool(b, 'inspect_character', { detail: 'full', characterId })).editable, true);
	assert.deepEqual((await f.appProcesses()).map(({ ProcessId }) => ProcessId), [owner.ProcessId]);
	t.diagnostic('Two clients shared one Studio and received the demo PNG.');

	const folderPublishing = await cdp.evaluate(`
		isSecureContext && self === top && typeof showDirectoryPicker === 'function' &&
		typeof globalThis.FileSystemHandle?.prototype.queryPermission === 'function' &&
		typeof globalThis.FileSystemHandle?.prototype.requestPermission === 'function' &&
		Boolean(navigator.locks)
	`);
	for (const name of ['publish_project_folder', 'plan_project_folder_publish'])
		assert.equal(
			names.has(name),
			folderPublishing,
			'Project folder publishing requires a usable directory picker.'
		);
	// Capture the requested archive before WebView2 can open its save UI.
	await cdp.evaluate(`(() => {
		const originalUrl = URL.createObjectURL;
		const originalClick = HTMLAnchorElement.prototype.click;
		const archives = new Map();
		URL.createObjectURL = function (blob) {
			const url = originalUrl.call(this, blob);
			if (blob.type === 'application/zip') archives.set(url, blob);
			return url;
		};
		HTMLAnchorElement.prototype.click = function () {
			const blob = archives.get(this.href);
			if (!blob) return originalClick.call(this);
			const filename = this.download;
			window.__desktopTestArchive = blob;
			window.__desktopTestExport = blob.arrayBuffer().then((data) => ({
				filename,
				magic: new DataView(data).getUint32(0, true),
				engineScene: new TextDecoder().decode(data).includes('godot/Paperdoll.tscn')
			}));
		};
		window.__restoreDesktopTestExport = () => {
			URL.createObjectURL = originalUrl;
			HTMLAnchorElement.prototype.click = originalClick;
		};
	})()`);
	const folderSettings = (heading) => `[...document.querySelectorAll('.settings-panel section')]
		.find((section) => section.querySelector('h4')?.textContent.trim() === ${JSON.stringify(heading)})`;
	const importFolder = folderSettings('Approved folder');
	try {
		// Without delivery an approved folder is used; ask for a download explicitly to check its honest status.
		const exported = data(
			await runTool(b, 'export_character', { characterId: demo.id, engine: 'godot', delivery: 'download' })
		);
		assert.equal(exported.result, 'started');
		assert.equal(exported.delivery, 'started', 'A browser download is never reported as a verified file.');
		assert.equal(exported.engine, 'godot');
		const archive = await cdp.evaluate('window.__desktopTestExport');
		assert.match(archive.filename, /-godot\.pixeldoll\.zip$/);
		assert.equal(archive.magic, 0x04034b50, 'The generated download is a ZIP.');
		assert.equal(archive.engineScene, true, 'The archive contains the requested engine scene.');
	} finally {
		await cdp.evaluate('window.__restoreDesktopTestExport()');
	}
	t.diagnostic('The Godot MCP export prepared an engine ZIP and requested its download.');
	const delivered = data(await runTool(b, 'export_character', {
		characterId: demo.id, engine: 'godot', delivery: 'folder'
	}));
	assert.equal(delivered.result, 'saved');
	const output = await readFile(join(f.root, 'fixture-exports', delivered.filename));
	assert.equal(output.length, delivered.sizeBytes);
	assert.equal(createHash('sha256').update(output).digest('hex'), delivered.sha256);
	assert.equal(output.readUInt32LE(0), 0x04034b50);
	assert(output.includes(Buffer.from('godot/Paperdoll.tscn')));
	const numbered = data(await runTool(b, 'export_character', {
		characterId: demo.id, engine: 'godot', delivery: 'folder'
	}));
	assert.equal(numbered.result, 'saved');
	assert.notEqual(numbered.filename, delivered.filename);
	const secondOutput = await readFile(join(f.root, 'fixture-exports', numbered.filename));
	assert.equal(createHash('sha256').update(secondOutput).digest('hex'), numbered.sha256);
	assert.deepEqual(await readFile(join(f.root, 'fixture-exports', delivered.filename)), output);
	t.diagnostic('MCP delivered a verified engine ZIP without a picker and preserved the file on a name collision.');
	const projectFolder = data(await runTool(b, 'get_project_folder', { characterId }));
	assert.equal(projectFolder.linked, false, 'A new copy has no linked project folder.');
	errorMatching(await runTool(b, 'import_local_character', { path: 'forbidden.zip' }), /unknown property/i);
	const archiveBytes = await cdp.evaluate(`new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve(reader.result.split(',')[1]);
		reader.onerror = () => reject(reader.error);
		reader.readAsDataURL(window.__desktopTestArchive);
	})`);
	const selectedZip = join(f.root, 'selected.pixeldoll.zip');
	await writeFile(selectedZip, Buffer.from(archiveBytes, 'base64'));
	assert.equal(data(await runTool(b, 'list_characters')).open, characterId, 'The saved copy is open before asking for the import picker.');
	const importResult = runTool(b, 'import_local_character').then(
		(result) => ({ result }),
		(error) => ({ error })
	);
	const inputObject = await until('the local character ZIP selector', async () => {
		const { result } = await cdp.send('Runtime.evaluate', {
			expression: 'document.querySelector(\'dialog[open] input[type="file"]\')'
		});
		return result.objectId;
	});
	assert.equal(data(await runTool(b, 'list_characters')).open, characterId, 'Opening the import picker keeps the saved copy open.');
	const captureDirectory = process.env.PIXELDOLL_DESKTOP_TEST_CAPTURE;
	if (captureDirectory) {
		await mkdir(captureDirectory, { recursive: true });
		const screenshot = await cdp.send('Page.captureScreenshot', { format: 'png' });
		await writeFile(join(captureDirectory, 'desktop-import-zip.png'), Buffer.from(screenshot.data, 'base64'));
	}
	await cdp.evaluate(`(() => {
		const controller = new AbortController();
		const events = [];
		const snapshot = () => ({
			projectId: history.state?.projectId,
			screen: history.state?.viewEntry,
			selected: localStorage.getItem('pixeldoll.studio.project'),
			searchActive: !!document.querySelector('.cast-search input')?.value,
			focus: document.activeElement?.getAttribute('data-trail') ?? document.activeElement?.tagName
		});
		const record = (event) => {
			if (events.length >= 24) return;
			events.push({
				type: event.type,
				control: event.target?.closest?.('[data-trail]')?.getAttribute('data-trail'),
				...snapshot()
			});
		};
		for (const type of ['click', 'focusin', 'popstate', 'change', 'visibilitychange'])
			window.addEventListener(type, record, { capture: true, signal: controller.signal });
		const originalError = console.error;
		console.error = (area, ...args) => {
			if (area === 'open' || area === 'projects')
				record({ type: area + ':' + (args[0]?.name ?? 'unknown') });
			originalError.call(console, area, ...args);
		};
		window.__finishImportTrace = () => {
			controller.abort();
			console.error = originalError;
			return { events, current: snapshot() };
		};
	})()`);
	await cdp.send('DOM.setFileInputFiles', { files: [selectedZip], objectId: inputObject });
	const imported = await importResult;
	if (imported.error) throw imported.error;
	const importedId = data(imported.result).characterId;
	assert.notEqual(importedId, characterId);
	const afterImport = data(await runTool(b, 'list_characters'));
	const importTrace = await cdp.evaluate('window.__finishImportTrace?.() ?? null');
	if (afterImport.open !== characterId) t.diagnostic(JSON.stringify(importTrace));
	assert(afterImport.characters.some(({ id }) => id === importedId));
	assert.equal(afterImport.open, characterId, 'Import keeps the current character open.');
	t.diagnostic('MCP imported a ZIP selected through WebView2 and the saved character appeared in the library.');
	const folderZip = { fileName: 'agent-character.zip' };
	errorMatching(await runTool(b, 'import_local_character', folderZip), /choose the folder/i);
	await cdp.evaluate(`(async () => {
		const root = await navigator.storage.getDirectory();
		const folder = await root.getDirectoryHandle('MCP ZIP fixture', { create: true });
		const zip = await folder.getFileHandle('agent-character.zip', { create: true });
		const stream = await zip.createWritable();
		await stream.write(window.__desktopTestArchive);
		await stream.close();
		const picker = Object.getOwnPropertyDescriptor(window, 'showDirectoryPicker');
		if (typeof window.showDirectoryPicker !== 'function') throw new Error('No folder picker');
		Object.defineProperty(window, 'showDirectoryPicker', {
			configurable: true, value: async () => folder
		});
		window.__restoreDesktopTestFolderPicker = () => {
			if (picker) Object.defineProperty(window, 'showDirectoryPicker', picker);
			else delete window.showDirectoryPicker;
		};
	})()`);
	try {
		await cdp.invoke('desktop_show', { settings: true });
		await until('the approved folder settings', () => cdp.evaluate(`(() => {
			const button = [...((${importFolder})?.querySelectorAll('button') ?? [])]
				.find((button) => button.textContent.trim() === 'Choose folder');
			if (!button || button.disabled) return false;
			button.click();
			return true;
		})()`));
		await until('the chosen folder name', () =>
			cdp.evaluate(`(${importFolder})?.querySelector('bdi')?.textContent === 'MCP ZIP fixture'`)
		);
		await cdp.evaluate("document.querySelector('dialog.settings-sheet[open]')?.requestClose()");
		const inspection = data(await runTool(b, 'inspect_local_character_zip', folderZip));
		assert.equal(
			inspection.archiveSha256,
			createHash('sha256').update(Buffer.from(archiveBytes, 'base64')).digest('hex')
		);
		const selected = inspection.items.find(({ name }) => name === 'Steel helmet');
		const excluded = inspection.items.find(({ name }) => name === 'Red cape');
		assert(selected && excluded, 'The ZIP fixture must contain the selected and excluded items.');
		assert.equal(data(await runTool(b, 'list_characters')).characters.length, afterImport.characters.length);
		errorMatching(await runTool(b, 'import_local_character', {
			...folderZip, archiveSha256: '0'.repeat(64)
		}), /does not match the inspected checksum/i);
		const directArgs = {
			...folderZip, archiveSha256: inspection.archiveSha256, itemIds: [selected.id], requestId: randomUUID()
		};
		const direct = data(await runTool(b, 'import_local_character', directArgs));
		assert.notEqual(direct.characterId, importedId);
		assert.equal(direct.libraryRefreshed, true);
		assert.deepEqual(direct.review.items, [selected], 'The import reports the chosen Wardrobe item.');
		assert.equal(await cdp.evaluate('!!document.querySelector(\'dialog[open] input[type="file"]\')'), false);
		const previousCharacter = data(await runTool(b, 'list_characters')).open;
		const exportedLook = data(await runTool(b, 'inspect_character', { detail: 'full', characterId: direct.characterId }));
		assert(Array.isArray(exportedLook.actionPresets));
		const actionPage = data(await runTool(b, 'inspect_character', { characterId: direct.characterId, section: 'actionPresets' }));
		assert(actionPage.actionPresets.some(({ id, name, models }) => id && name && models.length));
		const idleClip = exportedLook.moves.find(({ id }) => id === 'cross-punch');
		assert(idleClip, 'The fixture contains Cross punch as an explicit alternative to Automatic.');
		try {
			data(await runTool(b, 'open_character', { characterId: direct.characterId }));
			const selection = data(await runTool(b, 'set_play_role', {
				characterId: direct.characterId, role: 'idle', clipId: idleClip.id
			}));
			assert.equal(selection.saved, true);
			assert.equal(selection.candidates[0].clip, idleClip.id);
			const seat = data(await runTool(b, 'set_mount_seat', {
				characterId: direct.characterId, direction: 'south', x: 3, y: -2
			}));
			assert.equal(seat.saved, true);
			assert.deepEqual(seat.offset, { x: 3, y: -2 });
			const adjusted = data(await runTool(b, 'inspect_character', { detail: 'full', characterId: direct.characterId }));
			assert.deepEqual(adjusted.mountSeatOffsets.find(({ direction }) => direction === 'south'),
				{ direction: 'south', x: 3, y: -2 });
		} finally {
			if (previousCharacter) data(await runTool(b, 'open_character', { characterId: previousCharacter }));
		}
		const exportArgs = {
			characterId: direct.characterId, engine: 'godot', delivery: 'folder', requestId: randomUUID(),
			options: { includeEditable: false, dressedCharacterSheets: true, mirroredFrames: true }
		};
		const savedZip = data(await runTool(b, 'export_character', exportArgs));
		assert.equal(savedZip.result, 'saved');
		const exportDir = join(f.root, 'fixture-exports');
		const filesBeforeRetry = (await readdir(exportDir)).sort();
		const savedPath = join(exportDir, savedZip.filename);
		const savedBytes = await readFile(savedPath);
		assert.equal(createHash('sha256').update(savedBytes).digest('hex'), savedZip.sha256);
		const [saved, input] = await Promise.all([readZipInventory(savedPath), readZipInventory(selectedZip)]);
		assert(saved.names.has('godot/Paperdoll.tscn'));
		assert(!saved.names.has('.pixeldoll/project.json'));
		assert([...saved.names].some((name) => name.startsWith('outfits/') && name.endsWith('.png')));
		assert.equal(saved.manifest.export.rows, undefined);
		assert.equal(saved.manifest.export.roles.idle[0].clip, idleClip.exportId);
		assert(saved.manifest.export.roles.idle[0].directions.length > 0);
		assert.deepEqual(saved.manifest.rig.mountSeatOffsets.south, { x: 3, y: -2 });
		const keptItems = saved.manifest.items.filter(({ id, variantOf }) => id !== saved.manifest.rig.baseItem && !variantOf);
		assert.deepEqual(keptItems.map(({ name }) => name), [selected.name]);
		assert(keptItems[0].layers.some(({ sheets }) =>
			Object.values(sheets ?? {}).some((path) => saved.names.has(path))
		), 'The selected item has a real layer sheet in the engine ZIP.');
		const excludedSheets = input.manifest.items.find(({ name }) => name === excluded.name).layers
			.flatMap(({ sheets }) => Object.values(sheets ?? {}))
			.filter((path) => input.names.has(path));
		assert(excludedSheets.length > 0 && excludedSheets.every((path) => !saved.names.has(path)),
			'No layer sheet from the excluded item reaches the engine ZIP.');
		await cdp.invoke('desktop_show', { settings: true });
		await until('the folder revoke action', () => cdp.evaluate(`(() => {
			const button = [...((${importFolder})?.querySelectorAll('button') ?? [])]
				.find((button) => button.textContent.trim() === 'Remove access');
			if (!button || button.disabled) return false;
			button.click();
			return true;
		})()`));
		await until('folder access removed', () => cdp.evaluate(`(() => {
			const section = ${importFolder};
			return section && !section.querySelector('bdi') &&
				[...section.querySelectorAll('button')].some((button) =>
					button.textContent.trim() === 'Choose folder' && !button.disabled);
		})()`));
		errorMatching(await runTool(b, 'import_local_character', folderZip), /choose the folder/i);
		const retry = await f.connect('ZIP round-trip recovery fixture');
		try {
			const recovered = data(await runTool(retry, 'import_local_character', directArgs));
			assert.equal(recovered.replayed, true);
			assert.equal(recovered.characterId, direct.characterId);
			assert.deepEqual(recovered.review, direct.review);
			assert.equal(
				data(await runTool(retry, 'list_characters')).characters.length,
				afterImport.characters.length + 1
			);
			const recoveredZip = data(await runTool(retry, 'export_character', exportArgs));
			assert.deepEqual(recoveredZip, { ...savedZip, replayed: true });
			errorMatching(await runTool(retry, 'export_character', { ...exportArgs, engine: 'phaser' }), /belongs to another ZIP export/i);
			errorMatching(await runTool(retry, 'export_character', {
				...exportArgs, options: { ...exportArgs.options, includeEditable: true }
			}), /belongs to another ZIP export/i);
			assert.deepEqual((await readdir(exportDir)).sort(), filesBeforeRetry);
		} finally {
			await retry.close();
		}
		const stripArgs = {
			characterId: direct.characterId, delivery: 'folder', requestId: randomUUID(),
			options: { directionStrips: true, mirroredFrames: false }
		};
		const stripsZip = data(await runTool(b, 'export_character', stripArgs));
		assert.equal(stripsZip.result, 'saved');
		const strips = await readZipInventory(join(exportDir, stripsZip.filename));
		assert(strips.names.has('.pixeldoll/project.json'));
		assert([...strips.names].some((name) => name.startsWith('strips/') && name.endsWith('.png')));
		assert(![...strips.names].some((name) => name.startsWith('outfits/')));
		assert(strips.manifest.export.rows?.length < strips.manifest.rig.directions.length,
			'The unbaked fixture packs fewer rows than the number of facings.');
		const mirroredZip = data(await runTool(b, 'export_character', {
			...stripArgs, requestId: randomUUID(), options: { ...stripArgs.options, mirroredFrames: true }
		}));
		assert.equal(mirroredZip.result, 'saved');
		const mirrored = await readZipInventory(join(exportDir, mirroredZip.filename));
		assert.equal(mirrored.manifest.export.rows, undefined);
		try {
			data(await runTool(b, 'open_character', { characterId: direct.characterId }));
			const reset = data(await runTool(b, 'set_mount_seat', {
				characterId: direct.characterId, direction: 'south', x: 0, y: 0
			}));
			assert.equal(reset.automatic, true);
		} finally {
			if (previousCharacter) data(await runTool(b, 'open_character', { characterId: previousCharacter }));
		}
		const automaticZip = data(await runTool(b, 'export_character', { ...exportArgs, requestId: randomUUID() }));
		const automatic = await readZipInventory(join(exportDir, automaticZip.filename));
		assert.equal(automatic.manifest.rig.mountSeatOffsets?.south, undefined);
		const exportFolder = folderSettings('Export folder');
		await cdp.invoke('desktop_show', { settings: true });
		await until('the separate export grant remains active after revoking import access', () =>
			cdp.evaluate(`Boolean((${exportFolder})?.querySelector('bdi'))`));
		await cdp.evaluate(`(() => {
			const button = [...(${exportFolder}).querySelectorAll('button')]
				.find((button) => button.textContent.trim() === 'Remove access');
			button.click();
		})()`);
		await until('export folder access removed', () => cdp.evaluate(`
			Boolean((${exportFolder})) && !(${exportFolder}).querySelector('bdi')
		`));
		errorMatching(await runTool(b, 'export_character', {
			characterId: demo.id, engine: 'godot', delivery: 'folder'
		}), /choose an export folder/i);
		await cdp.evaluate("document.querySelector('dialog.settings-sheet[open]')?.requestClose()");
		const prior = data(await runTool(b, 'list_characters')).open;
		const wardrobeTarget = { characterId: direct.characterId, itemIds: [selected.id] };
		assert.notEqual(prior, direct.characterId, 'ZIP import leaves another character open.');
		errorMatching(await runTool(b, 'trash_wardrobe_item', wardrobeTarget), /open the selected character/i);
		try {
			data(await runTool(b, 'open_character', { characterId: direct.characterId }));
			data(await runTool(b, 'wear_items', { characterId: direct.characterId, wear: [selected.id] }));
			const readWardrobe = () => runTool(b, 'inspect_character', { detail: 'full', characterId: direct.characterId }).then(data);
			const beforeTrash = await readWardrobe();
			const equipped = beforeTrash.categories.find(({ worn }) => worn === selected.id);
			assert(equipped, 'The imported item is worn before removal.');
			const target = { characterId: direct.characterId };
			data(await runTool(b, 'wear_items', { ...target, takeOff: [equipped.slot] }));
			const previousUndo = (await readWardrobe()).history.undo.stepId;
			data(await runTool(b, 'wear_items', { ...target, wear: [selected.id] }));
			errorMatching(await runTool(b, 'undo', { ...target, expectedStepId: previousUndo }), /next history step changed/i);
			const newer = await readWardrobe();
			assert.equal(newer.categories.find(({ slot }) => slot === equipped.slot)?.worn, selected.id);
			data(await runTool(b, 'undo', { ...target, expectedStepId: newer.history.undo.stepId }));
			const undone = await readWardrobe();
			assert.equal(undone.categories.find(({ slot }) => slot === equipped.slot)?.worn, null);
			data(await runTool(b, 'redo', { ...target, expectedStepId: undone.history.redo.stepId }));
			assert.equal((await readWardrobe()).categories.find(({ slot }) => slot === equipped.slot)?.worn, selected.id);
			t.diagnostic('MCP rejected a stale history step and applied the inspected Undo and Redo steps.');
			const trashedItem = data(await runTool(b, 'trash_wardrobe_item', wardrobeTarget));
			assert.equal(trashedItem.movedToTrash, true);
			assert.deepEqual(trashedItem.itemIds, [selected.id]);
			const trash = data(await runTool(b, 'list_trash'));
			assert(trash.entries.some(({ id, characterId }) => id === trashedItem.trashId && characterId === direct.characterId));
			const withoutItem = await readWardrobe();
			assert(!withoutItem.items.some(({ id }) => id === selected.id));
			assert.equal(withoutItem.categories.find(({ slot }) => slot === equipped.slot)?.worn, null);
			const recoveredItem = data(await runTool(b, 'restore_asset_from_trash', {
				characterId: direct.characterId, trashId: trashedItem.trashId
			}));
			assert.equal(recoveredItem.itemsRestored, 1);
			const restored = await readWardrobe();
			assert(restored.items.some(({ id }) => id === selected.id));
			assert.equal(restored.categories.find(({ slot }) => slot === equipped.slot)?.worn, selected.id);
			const savedLook = data(await runTool(b, 'save_outfit', {
				characterId: direct.characterId, name: 'Recovery look'
			}));
			const outfitRow = (await readWardrobe()).outfits.find(({ name }) => name === 'Recovery look');
			assert.equal(outfitRow?.id, savedLook.outfitId);
			const outfitTarget = { characterId: direct.characterId, outfitId: outfitRow.id };
			const trashedLook = data(await runTool(b, 'trash_outfit', outfitTarget));
			assert.equal(trashedLook.outfitId, savedLook.outfitId);
			assert.equal(trashedLook.movedToTrash, true);
			const withoutLook = await readWardrobe();
			assert(!withoutLook.outfits.some(({ id }) => id === savedLook.outfitId));
			assert.equal(withoutLook.categories.find(({ slot }) => slot === equipped.slot)?.worn, selected.id);
			const restoredLook = data(await runTool(b, 'restore_asset_from_trash', {
				characterId: direct.characterId, trashId: trashedLook.trashId
			}));
			assert.equal(restoredLook.outfitId, savedLook.outfitId);
			assert((await readWardrobe()).outfits.some(({ id }) => id === savedLook.outfitId));
			t.diagnostic('MCP recovered a saved outfit without removing the equipped item.');
		} finally {
			if (prior) data(await runTool(b, 'open_character', { characterId: prior }));
		}
		t.diagnostic('MCP moved a selected Wardrobe item to Trash and restored it by recovery ID.');
	} finally {
		await cdp.evaluate('window.__restoreDesktopTestFolderPicker()');
	}
	t.diagnostic('A folder granted through desktop Settings enabled a direct ZIP import and revocation blocked the next call.');
	t.diagnostic('A second MCP connection recovered the ZIP round trip without importing another character or writing another file.');
	const saveToOpfs = async (tool, fileName, args, screenshot) => {
		// Substitute only the selection. WebView2 still writes through the real file stream.
		const realPicker = await cdp.evaluate(`(async () => {
			const root = await navigator.storage.getDirectory();
			const file = await root.getFileHandle(${JSON.stringify(fileName)}, { create: true });
			const exposed = typeof window.showSaveFilePicker === 'function';
			const picker = Object.getOwnPropertyDescriptor(window, 'showSaveFilePicker');
			window.__desktopTestSavedFile = file;
			Object.defineProperty(window, 'showSaveFilePicker', {
				configurable: true, value: async () => file
			});
			window.__restoreDesktopTestPicker = () => {
				if (picker) Object.defineProperty(window, 'showSaveFilePicker', picker);
				else delete window.showSaveFilePicker;
			};
			return exposed;
		})()`);
		try {
			const request = runTool(b, tool, args).then(
				(result) => ({ result }),
				(error) => ({ error })
			);
			let settled;
			void request.then((outcome) => (settled = outcome));
			const { x, y } = await until(`the ${tool} save confirmation`, () => {
				if (settled) throw new Error(`${tool} ended before its save confirmation: ${JSON.stringify(settled.error?.message ?? settled.result)}`);
				return cdp.evaluate(`(() => {
				const button = document.querySelector('dialog[open] button[data-variant="primary"]');
				if (!button) return null;
				const box = button.getBoundingClientRect();
				return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
			})()`);
			});
			assert.match(await cdp.evaluate('document.querySelector("dialog[open]").textContent'), /PixelDoll media fixture/);
			if (screenshot && captureDirectory) {
				const image = await cdp.send('Page.captureScreenshot', { format: 'png' });
				await writeFile(join(captureDirectory, screenshot), Buffer.from(image.data, 'base64'));
			}
			await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
			await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
			const outcome = await request;
			if (outcome.error) throw outcome.error;
			const saved = data(outcome.result);
			assert.equal(saved.result, 'saved');
			assert.equal(saved.filename, fileName);
			return { saved, realPicker };
		} finally {
			await cdp.evaluate('window.__restoreDesktopTestPicker()');
		}
	};
	const nativeName = 'native-source.zip';
	const nativeFolderPath = join(f.root, 'fixture-imports');
	const movedFolderPath = join(f.root, 'fixture-imports-moved');
	await copyFile(selectedZip, join(nativeFolderPath, nativeName));
	const referencePng = join(f.root, 'reference.png');
	const referenceArchive = join(nativeFolderPath, 'reference.zip');
	await writeFile(referencePng, Buffer.from(rendered.content.find(({ type }) => type === 'image').data, 'base64'));
	const clipArtwork = [
		{ kind: 'move', name: 'Fixture drawn Move', colors: ['#ff0000', '#00ff00'] },
		{ kind: 'state', name: 'Fixture drawn State', colors: ['#0000ff'] }
	];
	for (const { kind, colors } of clipArtwork) {
		const facingPath = join(f.root, `clip-${kind}`, 'south');
		await mkdir(facingPath, { recursive: true });
		for (const [frame, color] of colors.entries()) {
			const base64 = await cdp.evaluate(`(() => {
				const canvas = document.createElement('canvas');
				canvas.width = canvas.height = 4;
				const ctx = canvas.getContext('2d');
				ctx.fillStyle = ${JSON.stringify(color)};
				ctx.fillRect(1, 1, 2, 2);
				ctx.clearRect(2, 1, 1, 1);
				return canvas.toDataURL('image/png').split(',')[1];
			})()`);
			await writeFile(join(facingPath, `${frame + 1}.png`), Buffer.from(base64, 'base64'));
		}
	}
	await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `
		$ErrorActionPreference = 'Stop'
		Compress-Archive -LiteralPath $env:PIXELDOLL_FIXTURE_REFERENCE_PNG -DestinationPath $env:PIXELDOLL_FIXTURE_REFERENCE_ZIP
		Add-Type -AssemblyName System.IO.Compression.FileSystem
		foreach ($kind in @('move', 'state')) {
			$source = Join-Path $env:PIXELDOLL_FIXTURE_ROOT "clip-$kind/south"
			$destination = Join-Path $env:PIXELDOLL_FIXTURE_ROOT "fixture-imports/clip-$kind.zip"
			$zip = [IO.Compression.ZipFile]::Open($destination, 'Create')
			try {
				foreach ($file in Get-ChildItem -LiteralPath $source -File) {
					[void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $file.FullName, "south/$($file.Name)")
				}
			} finally { $zip.Dispose() }
		}
	`], {
		env: {
			...process.env, PIXELDOLL_FIXTURE_ROOT: f.root,
			PIXELDOLL_FIXTURE_REFERENCE_PNG: referencePng, PIXELDOLL_FIXTURE_REFERENCE_ZIP: referenceArchive
		},
		windowsHide: true,
		timeout: 10_000
	});
	const referenceQuote = {
		details: 'A green knight',
		bodySize: 64,
		dryRun: true,
		referenceZip: {
			fileName: 'reference.zip',
			archiveSha256: createHash('sha256').update(await readFile(referenceArchive)).digest('hex')
		}
	};
	let clipArtworkCharacter;
	const importedClips = [];
	await cdp.evaluate(`(() => {
		const picker = window.showDirectoryPicker;
		window.showDirectoryPicker = undefined;
		window.__restoreChromiumFolderPicker = () => { window.showDirectoryPicker = picker; };
	})()`);
	try {
		const nativeFolder = await cdp.invoke('desktop_import_folder_status');
		assert.equal(nativeFolder.name, 'fixture-imports');
		assert.equal(nativeFolder.ready, true);
		const quote = data(await runTool(b, 'create_character', referenceQuote));
		assert.equal(quote.dryRun, true);
		assert.equal(quote.started, false);
		const scale = Math.min(1, 80 / Math.max(dimensions.width, dimensions.height));
		const width = Math.round(dimensions.width * scale);
		const height = Math.round(dimensions.height * scale);
		assert.deepEqual(quote.reference, { width, height, ...(scale < 1 && { resizedFrom: dimensions }) });
		assert.equal(quote.generations, Math.ceil((width * height * 8) / 65536));
		errorMatching(await runTool(b, 'create_character', {
			...referenceQuote, referenceZip: { ...referenceQuote.referenceZip, archiveSha256: '0'.repeat(64) }
		}), /The ZIP changed/i);
		const nativeInput = { fileName: nativeName };
		const nativeInspection = data(await runTool(b, 'inspect_local_character_zip', nativeInput));
		assert.equal(nativeInspection.archiveSha256, createHash('sha256').update(Buffer.from(archiveBytes, 'base64')).digest('hex'));
		const nativeImport = data(await runTool(b, 'import_local_character', {
			...nativeInput, archiveSha256: nativeInspection.archiveSha256, itemIds: []
		}));
		assert.equal(nativeImport.review.itemCount, 0);
		const artworkInput = { fileName: 'reference.zip', artwork: { name: 'Imported artwork' } };
		const compact = await f.connect('OpenCode artwork fixture');
		const compactList = await compact.listTools({}, { timeout: childTimeout });
		const compactNames = new Set(compactList.tools.map(({ name }) => name));
		for (const proxy of ['pixeldoll_read', 'pixeldoll_change', 'pixeldoll_delete']) assert(compactNames.has(proxy));
		assert(!compactNames.has('inspect_local_character_zip'), 'Auto selects Compact for OpenCode.');
		assert(names.has('inspect_local_character_zip'), 'Auto selects Full for the generic client.');
		t.diagnostic(`Discovery: Full ${catalogA.tools.length} tools (${Buffer.byteLength(JSON.stringify(catalogA.tools))} bytes); Compact ${compactList.tools.length} tools (${Buffer.byteLength(JSON.stringify(compactList.tools))} bytes).`);
		const artworkInspection = data(await runTool(compact, 'pixeldoll_read', {
			tool: 'inspect_local_character_zip', arguments: artworkInput
		}));
		assert.equal(artworkInspection.name, 'Imported artwork');
		assert.deepEqual(artworkInspection.directions, ['south']);
		const artworkImport = data(await runTool(compact, 'pixeldoll_change', {
			tool: 'import_local_character', arguments: {
				...artworkInput, archiveSha256: artworkInspection.archiveSha256, requestId: randomUUID()
			}
		}));
		assert.deepEqual(artworkImport.review.directions, ['south']);
		clipArtworkCharacter = artworkImport.characterId;
		await compact.close();
		png(await runTool(b, 'render_frames', { characterId: artworkImport.characterId }));
		const beforeArtwork = data(await runTool(b, 'list_characters')).open;
		try {
			data(await runTool(b, 'open_character', { characterId: artworkImport.characterId }));
			const artwork = { name: 'Fixture headwear', slot: 'head' };
			const input = { fileName: 'reference.zip', characterId: artworkImport.characterId, kind: 'items', artwork };
			const plan = data(await runTool(b, 'plan_import', input));
			const imported = data(await runTool(b, 'apply_import', {
				...input, archiveSha256: plan.archiveSha256, artworkRevision: plan.artworkRevision, ids: [plan.items[0].id]
			}));
			assert.equal(imported.worn, true);
			png(await runTool(b, 'inspect_item', { characterId: input.characterId, itemId: imported.added[0].itemId }));
			for (const { kind, name, colors } of clipArtwork) {
				const clipInput = {
					characterId: clipArtworkCharacter, kind: 'moves',
					fileName: `clip-${kind}.zip`, artwork: { name, clipKind: kind }
				};
				const clipPlan = data(await runTool(b, 'plan_import', clipInput));
				assert.deepEqual(clipPlan.facings, ['south']);
				assert.equal(clipPlan.frames, colors.length);
				assert.equal(clipPlan.clips.length, 1);
				assert.equal(clipPlan.clips[0].kind, kind);
				const saved = data(await runTool(b, 'apply_import', {
					...clipInput, archiveSha256: clipPlan.archiveSha256,
					artworkRevision: clipPlan.artworkRevision, ids: [clipPlan.clips[0].id]
				}));
				assert.equal(saved.added.length, 1);
				const [{ clipId, kind: savedKind }] = saved.added;
				assert.equal(savedKind, kind);
				importedClips.push({ clipId, kind, name, colors });
			}
		} finally {
			if (beforeArtwork) data(await runTool(b, 'open_character', { characterId: beforeArtwork }));
		}
		const listLibrary = () => runTool(b, 'list_characters').then(data);
		const beforeBackup = await listLibrary();
		const targetId = nativeImport.characterId;
		const target = beforeBackup.characters.find(({ id }) => id === targetId);
		assert(target, 'The native import saved a disposable character.');
		const folderBackupArgs = { delivery: 'folder', requestId: randomUUID() };
		assert.equal(await cdp.invoke('desktop_export_folder_status'), null);
		const backupGrant = await cdp.invoke('desktop_backup_folder_status');
		assert.equal(backupGrant.name, 'fixture-backups');
		assert.equal(backupGrant.ready, true);
		const backupDestination = join(f.root, 'fixture-backups');
		const folderBackup = data(await runTool(b, 'export_library_backup', folderBackupArgs));
		assert.equal(folderBackup.result, 'saved');
		assert.match(folderBackup.filename, /\.backup\.zip$/);
		const folderBackupBytes = await readFile(join(backupDestination, folderBackup.filename));
		assert.equal(folderBackupBytes.length, folderBackup.sizeBytes);
		assert.equal(createHash('sha256').update(folderBackupBytes).digest('hex'), folderBackup.sha256);
		const backupInput = { fileName: 'mcp-library.backup.zip' };
		const { saved: backup } = await saveToOpfs('export_library_backup', backupInput.fileName);
		const backupBytes = Buffer.from(await cdp.evaluate(`new Promise((resolve, reject) => {
			const reader = new FileReader();
			reader.onload = () => resolve(reader.result.split(',')[1]);
			reader.onerror = () => reject(reader.error);
			window.__desktopTestSavedFile.getFile().then((file) => reader.readAsDataURL(file)).catch(reject);
		})`), 'base64');
		assert.equal(backup.sizeBytes, backupBytes.length);
		const archiveSha256 = createHash('sha256').update(backupBytes).digest('hex');
		await writeFile(join(nativeFolderPath, backupInput.fileName), backupBytes);
		const previewMissingCharacter = async (targetId) => {
			const trashed = data(await runTool(b, 'trash_character', { characterId: targetId }));
			assert.equal(trashed.movedToTrash, true);
			const library = await listLibrary();
			assert(!library.characters.some(({ id }) => id === targetId));
			const preview = data(await runTool(b, 'preview_library_backup', backupInput));
			assert.equal(preview.archiveSha256, archiveSha256);
			assert(preview.entries.some(({ id, action }) => id === targetId && action === 'add'));
			assert.equal(
				await cdp.evaluate('!!document.querySelector(\'dialog[open] input[type="file"]\')'),
				false,
				'Named preview completes without opening the backup picker.'
			);
			assert.deepEqual(await listLibrary(), library, 'Preview leaves the open character and library intact.');
			return { planId: preview.planId, library };
		};
		const reviewed = await previewMissingCharacter(targetId);
		const replay = data(await runTool(b, 'export_library_backup', folderBackupArgs));
		assert.deepEqual(replay, { ...folderBackup, replayed: true });
		assert.deepEqual(await readdir(backupDestination), [folderBackup.filename]);
		const backupPath = join(nativeFolderPath, backupInput.fileName);
		await writeFile(backupPath, 'This replacement is not the reviewed ZIP.');
		const restored = data(await runTool(b, 'restore_library_backup', { planId: reviewed.planId }));
		await writeFile(backupPath, backupBytes);
		assert.equal(restored.addedCount, 1);
		assert.deepEqual(restored.added, [{ from: targetId, id: targetId }]);
		const afterRestore = await listLibrary();
		assert.equal(afterRestore.characters.find(({ id }) => id === targetId)?.name, target.name);
		assert.deepEqual({
			...afterRestore, characters: afterRestore.characters.filter(({ id }) => id !== targetId)
		}, reviewed.library, 'Restore preserves the open character and all existing character rows.');
		const revoked = await previewMissingCharacter(importedId);
		await rename(nativeFolderPath, movedFolderPath);
		await cdp.invoke('desktop_show', { settings: true });
		const backupFolder = folderSettings('Backup folder');
		await until('the approved Backup folder in Settings', () => cdp.evaluate(
			`Boolean((${backupFolder})?.querySelector('bdi'))`
		));
		await cdp.evaluate(`[...(${backupFolder}).querySelectorAll('button')]
			.find((button) => button.textContent.trim() === 'Remove access').click()`);
		await until('Backup folder revoked', async () => (await cdp.invoke('desktop_backup_folder_status')) === null);
		errorMatching(await runTool(b, 'export_library_backup', folderBackupArgs), /choose a backup folder/i);
		assert.equal((await cdp.invoke('desktop_import_folder_status')).id, nativeFolder.id);
		await until('the expired native folder message', () => cdp.evaluate(`
			(${importFolder})?.querySelector('[role="status"]')?.textContent.includes('Choose it again')
		`));
		assert.equal(await cdp.evaluate(`[...(${importFolder}).querySelectorAll('button')]
			.some((button) => /reconnect/i.test(button.textContent))`), false);
		errorMatching(await runTool(b, 'inspect_local_character_zip', nativeInput), /Ask the user to choose the folder/i);
		await cdp.evaluate(`[...(${importFolder}).querySelectorAll('button')]
			.find((button) => button.textContent.trim() === 'Remove access').click()`);
		await until('native ZIP folder revoked', async () => (await cdp.invoke('desktop_import_folder_status')) === null);
		// Put the ZIP back at its original path so revocation alone blocks the pending write.
		await rename(movedFolderPath, nativeFolderPath);
		const refusedBackup = await runTool(b, 'restore_library_backup', { planId: revoked.planId });
		errorMatching(refusedBackup, /current approved folder/i);
		assert.equal(JSON.parse(refusedBackup.content[0].text).code, 'needs_user');
		assert.deepEqual(await listLibrary(), revoked.library, 'A revoked restore leaves the absent character unrestored.');
		errorMatching(await runTool(b, 'inspect_local_character_zip', nativeInput), /choose the folder/i);
		errorMatching(await runTool(b, 'create_character', referenceQuote), /choose the folder/i);
		await cdp.evaluate("document.querySelector('dialog.settings-sheet[open]')?.requestClose()");
	} finally {
		await cdp.evaluate('window.__restoreChromiumFolderPicker()');
	}
	t.diagnostic('Without a Chromium folder picker, MCP read a real native ZIP and respected grant removal.');
	t.diagnostic('MCP previewed the exported backup by name without a picker, restored one missing character, and refused a second restore after native grant removal.');
	const { saved: sharedPng, realPicker } = await saveToOpfs(
		'share_media', 'mcp-share-test.png', { characterId, format: 'png', delivery: 'picker' }, 'desktop-save-share.png'
	);
	const sharedFile = await cdp.evaluate(`(async () => {
		const file = await window.__desktopTestSavedFile.getFile();
		return { size: file.size, magic: new DataView(await file.slice(0, 4).arrayBuffer()).getUint32(0) };
	})()`);
	assert.equal(sharedPng.sizeBytes, sharedFile.size);
	assert.equal(sharedFile.magic, 0x89504e47);
	t.diagnostic(`Share completed a real WebView2 file write after a test-selected destination. Native save picker exposed: ${realPicker}.`);
	const callRender = () => runTool(b, 'render_frames', renderArgs).then(
		(result) => ({ result }),
		(error) => ({ error })
	);
	const waitForRender = () => until('the in-flight MCP call at the PNG encoder', () => cdp.evaluate('window.__desktopTestRender.held'));
	await holdRender(cdp, dimensions);
	const interrupted = callRender();
	await waitForRender();
	cdp.close();
	await f.stopApp();
	await expectInterruption(interrupted);
	await f.waitForAppExit();

	const recovered = data(await runTool(b, 'list_characters'));
	assert(recovered.characters.some(({ id }) => id === characterId), 'The same host reconnects to the saved library.');
	png(await runTool(b, 'render_frames', renderArgs));
	t.diagnostic('An interrupted call failed clearly and the same session recovered.');
	try {
		data(await runTool(b, 'open_character', { characterId: clipArtworkCharacter }));
		const recoveredArtwork = data(await runTool(b, 'inspect_character', {
			characterId: clipArtworkCharacter, section: 'moves'
		}));
		for (const { clipId, kind, name, colors } of importedClips) {
			const clip = recoveredArtwork.moves.find(({ id }) => id === clipId);
			assert.deepEqual([clip?.kind, clip?.name, clip?.frames], [kind, name, colors.length]);
			for (const [frame, color] of colors.entries()) {
				const pixels = data(await runTool(b, 'read_frame_pixels', {
					characterId: clipArtworkCharacter, clipId, direction: 'south', frame
				}));
				assert.equal(pixels.frame, frame);
				assert.deepEqual(pixels.rows.map((row) => [...row].map((pixel) => pixels.key[pixel] ?? pixel)), [
					[color, '.'], [color, color]
				]);
			}
			png(await runTool(b, 'render_frames', {
				characterId: clipArtworkCharacter, clipId, directions: ['south'],
				frames: colors.map((_, frame) => frame), scale: 1
			}));
		}
	} finally {
		if (recovered.open) data(await runTool(b, 'open_character', { characterId: recovered.open }));
	}
	t.diagnostic('Native Move and State ZIPs preserved clip kinds, frame order and artwork through restart.');

	cdp = await f.attach();
	const [paidOwner] = await f.appProcesses();
	assert(paidOwner, 'The recovered desktop fixture has a running GUI.');
	const windowVisible = () => f.studioWindow(paidOwner.ProcessId);
	const assertHidden = async () => assert.equal(await windowVisible(), false, 'The native Studio window must stay hidden.');
	const bodySize = 48;
	await cdp.mockPixelLab(assertHidden, bodySize);
	await cdp.evaluate("localStorage.setItem('pixellabApiKey', 'desktop-test-fixture-token')");
	await holdRender(cdp, dimensions);
	const reloading = callRender();
	await waitForRender();
	await cdp.send('Page.reload');
	await expectInterruption(reloading);
	await until('the mocked balance check', () => cdp.mocks.balance > 0);
	await until('Studio to recognize the mock account', async () => {
		const result = await runTool(b, 'pixeldoll_overview');
		return !result.isError && data(result).connection.connected;
	});
	t.diagnostic('Reloading the webview interrupted a held call and the same MCP session recovered.');
	const create = {
		name: 'Desktop test fixture',
		details: 'Short brown hair, brown eyes, round face',
		bodySize,
		directions: 'four',
		requestId: '00000000-0000-4000-8000-0000000000d1',
		acceptWarnings: true
	};
	const quote = data(await runTool(b, 'create_character', { quoteDetail: 'full', ...create, dryRun: true }));
	assert(quote.dryRun && quote.maxGenerations > 0);
	assert.equal(quote.modelGuidance.choice.id, 'v3');
	assert.match(quote.modelGuidance.approval, /budget/);
	const capped = data(await runTool(b, 'create_character', { ...create, maxGenerations: 0 }));
	assert.equal(capped.status, 'price_above_cap');
	assert.equal(capped.maxGenerations, quote.maxGenerations);
	if (quote.warnings?.length) create.expectedQuote = quote.quote;
	const generations = Math.ceil(quote.maxGenerations);
	const lostClient = await f.connect('Isolated budget requester');
	const purpose = 'Close the fixture companion before approving';
	const visibleApproval = () => cdp.evaluate(`Array.from(document.querySelectorAll('dialog[open][role="alertdialog"]')).some((dialog) => dialog.textContent.includes(${JSON.stringify(purpose)}))`);
	// The named app's call waits for the answer, so it is still open when its companion exits.
	const lostCall = runTool(lostClient, 'request_budget', { generations, purpose }).catch((error) => error);
	await until('the lost client approval to appear', visibleApproval);
	assert(await cdp.evaluate(`[...document.querySelectorAll('dialog[open][role="alertdialog"]')].some(
		(dialog) => dialog.textContent.replace(/[\\u2068\\u2069]/g, '').includes('Requested by Isolated budget requester')
	)`));
	errorMatching(await runTool(b, 'request_budget', { generations, purpose: 'Competing fixture approval' }), /another approval prompt/i);
	assert(await visibleApproval(), 'The competing request leaves the original approval open.');
	await f.killCompanion(lostClient);
	await until('the lost client approval to close', async () => !(await visibleApproval()));
	assert(await lostCall instanceof Error, 'The exited companion gets no budget answer.');
	assert.equal(cdp.mocks.creates, 0);
	t.diagnostic('Abrupt companion exit revoked a pending approval without affecting the surviving session.');
	const inlineClient = await f.connect('Inline spending fixture');
	const inlineStart = { ...create, requestId: randomUUID(), maxGenerations: quote.maxGenerations };
	const waiting = data(await runTool(inlineClient, 'create_character', inlineStart));
	assert.equal(waiting.outcome, 'waiting_approval');
	assert.equal(waiting.started, false);
	assert.equal(waiting.maxGenerations, quote.maxGenerations);
	assert.equal(data(await runTool(inlineClient, 'create_character', inlineStart)).activityId, waiting.activityId);
	await resolveBudget(inlineClient, cdp, create.name, waiting.budget.request, false);
	await until('the declined start receipt', async () => {
		const activity = data(await runTool(inlineClient, 'get_activity', { ids: [waiting.activityId], waitSeconds: 0 }));
		return activity.activities[0].outcome === 'canceled' && activity.activities[0].approvalAnswer === 'denied';
	});
	assert.equal(cdp.mocks.creates, 0, 'The declined inline start sends no provider request.');

	await answerBudget(b, cdp, { generations, purpose: 'Decline the fixture generation budget' }, false);
	errorMatching(await runTool(b, 'create_character', create), /request_budget/i);
	assert.equal(cdp.mocks.creates, 0);
	assert.deepEqual(cdp.mocks.unexpected, []);

	await answerBudget(b, cdp, { generations, purpose: 'Approve the fixture generation budget' }, true);
	cdp.mocks.createMode = 'ambiguous';
	create.maxGenerations = quote.maxGenerations;
	const started = data(await runTool(b, 'create_character', create));
	assert.equal(started.started, true);
	assert(started.activityId);
	const activityArgs = { ids: [started.activityId] };
	await until('the ambiguous mock submission to settle', async () => {
		const activity = data(await runTool(b, 'get_activity', { ...activityArgs, detail: 'full', waitSeconds: 0 }));
		return activity.queue.some(({ state }) => state === 'lost') && activity.matched[0].mayHaveUnknownCharge;
	});
	const replay = data(await runTool(b, 'create_character', create));
	assert.equal(replay.activityId, started.activityId);
	assert.equal(replay.repeated, true);
	assert.equal(replay.mayHaveUnknownCharge, true);
	assert.equal(cdp.mocks.creates, 1, 'The ambiguous submission and explicit replay share one POST.');
	assert.deepEqual(cdp.mocks.unexpected, [], 'Only declared mock routes were requested.');
	t.diagnostic('Denied and accepted budgets and an ambiguous receipt passed without a duplicate POST.');

	const stoppedMove = { activityId: `paid:${randomUUID()}`, characterId };
	await cdp.evaluate(`new Promise((resolve, reject) => {
		const opened = indexedDB.open('pixeldoll');
		opened.onerror = () => reject(opened.error);
		opened.onsuccess = () => {
			const db = opened.result;
			const tx = db.transaction('projects', 'readwrite');
			const projects = tx.objectStore('projects');
			const receiptKey = 'studio-paid-receipts';
			const receipts = projects.get(receiptKey);
			const quoteProject = projects.get(${JSON.stringify(characterId)});
			tx.onabort = () => { db.close(); reject(tx.error ?? new Error('Could not stage stopped Move')); };
			tx.oncomplete = () => { db.close(); resolve(true); };
			quoteProject.onsuccess = () => {
				const project = quoteProject.result;
				const hat = project?.manifest.items.find(({ id }) => id === ${JSON.stringify(wizardHat.id)});
				const reference = hat?.layers[0].cells?.default?.south?.[0];
				if (!reference) { tx.abort(); return; }
				// A retained Standing design makes the hat eligible for a quote on the missing Move.
				Object.assign(hat, { standing: 'default', route: 'ea2-anchor', key: 'green', dressed: { south: reference } });
				projects.put(project, project.id);
			};
			receipts.onsuccess = () => {
				const rows = receipts.result;
				const ownReceipt = Object.values(rows).find(({ activityId }) =>
					activityId === ${JSON.stringify(started.activityId)}
				);
				if (!ownReceipt) { tx.abort(); return; }
				const target = ${JSON.stringify(stoppedMove)};
				projects.put({
					...rows,
					[target.activityId]: {
						...target, owner: ownReceipt.owner, fingerprint: target.activityId,
						kind: 'move', moveId: 'walk', name: 'Stopped Move fixture',
						startedAt: new Date().toISOString(), started: true, outcome: 'unknown',
						mayHaveUnknownCharge: true, price: {}
					}
				}, receiptKey);
				projects.put({
					id: 'studio-move', projectId: target.characterId, status: 'failed',
					spec: { id: 'walk', action: 'walk', frames: 4, seed: 41, items: [], activityScope: target.activityId },
					error: 'Stopped Move fixture'
				}, 'studio-move');
			};
		};
	})`);
	await cdp.send('Page.reload');
	await until('the stopped Move to load', async () => {
		const result = await runTool(b, 'get_activity', { detail: 'full', waitSeconds: 0 });
		return !result.isError && data(result).move?.activityId === stoppedMove.activityId;
	});
	const providerCalls = cdp.mocks.successCalls.length + cdp.mocks.unexpected.length;
	const noCachedBody = data(await runTool(b, 'review_stopped_move', stoppedMove));
	// Replies leave nulls out, so a missing field reads as none.
	assert.equal(noCachedBody.cachedBody ?? null, null);
	assert.equal(noCachedBody.mayHaveUnknownCharge, true);
	errorMatching(await runTool(b, 'resolve_stopped_move', { ...stoppedMove, action: 'keep', reviewId: 'a'.repeat(64) }),
		/frames or their quality checks changed/i);
	assert.equal(cdp.mocks.creates, 1, 'Reviewing a stopped Move does not submit another provider request.');
	assert.equal(cdp.mocks.successCalls.length + cdp.mocks.unexpected.length, providerCalls);
	assert.deepEqual(data(await runTool(b, 'resolve_stopped_move', { ...stoppedMove, action: 'dismiss' })), { ...stoppedMove, dismissed: true });
	assert.deepEqual(data(await runTool(b, 'resolve_stopped_move', { ...stoppedMove, action: 'dismiss' })), {
		...stoppedMove, dismissed: true, repeated: true
	});
	const afterDismissal = data(await runTool(b, 'get_activity', { ids: [stoppedMove.activityId], detail: 'full', waitSeconds: 0 }));
	assert.equal(afterDismissal.move, null);
	assert.equal(afterDismissal.matched[0].mayHaveUnknownCharge, true);
	assert.equal(await cdp.evaluate(`new Promise((resolve, reject) => {
		const opened = indexedDB.open('pixeldoll');
		opened.onerror = () => reject(opened.error);
		opened.onsuccess = () => {
			const db = opened.result;
			const tx = db.transaction('projects');
			const record = tx.objectStore('projects').getKey('studio-move');
			record.onerror = () => reject(record.error);
			tx.onabort = () => { db.close(); reject(tx.error ?? new Error('Could not check stopped Move storage')); };
			tx.oncomplete = () => { db.close(); resolve(record.result === undefined); };
		};
	})`), true, 'The stopped Move was removed from IndexedDB.');
	assert.equal(cdp.mocks.creates, 1);
	assert.deepEqual(cdp.mocks.unexpected, []);
	t.diagnostic('MCP dismissed a reloaded stopped Move and recovered its dismissal without sending another provider request.');
	const equipmentArgs = { characterId, itemId: wizardHat.id, moveId: 'cross-punch' };
	const beforeEquipmentQuote = cdp.mocks.successCalls.length + cdp.mocks.unexpected.length;
	const equipmentQuote = data(await runTool(b, 'pose_equipment', { quoteDetail: 'full', ...equipmentArgs, dryRun: true }));
	assert.match(equipmentQuote.quote, /^[0-9a-f]{64}$/);
	assert.equal(equipmentQuote.dryRun, true);
	assert.equal(equipmentQuote.started, false);
	assert.deepEqual(equipmentQuote.directions, ['south']);
	assert.deepEqual(equipmentQuote.methods, ['anchor']);
	assert.deepEqual(equipmentQuote.modelGuidance.routes.map(({ model }) => model), ['Pro']);
	assert(equipmentQuote.generations > 0);
	assert.equal(equipmentQuote.maxGenerations, equipmentQuote.generations);
	// Replies leave empty lists out: no warnings means none.
	assert(equipmentQuote.warnings === undefined || equipmentQuote.warnings.length > 0);
	if (equipmentQuote.warnings)
		t.diagnostic(`Equipment quote pose warnings: ${equipmentQuote.warnings.join('; ')}`);
	const staleEquipment = data(await runTool(b, 'pose_equipment', {
		...equipmentArgs, requestId: randomUUID(), expectedQuote: '0'.repeat(64)
	}));
	assert.equal(staleEquipment.status, 'quote_changed');
	assert.equal(staleEquipment.quote, equipmentQuote.quote);
	assert.equal(cdp.mocks.successCalls.length + cdp.mocks.unexpected.length, beforeEquipmentQuote);
	t.diagnostic('MCP quoted missing equipment coverage and refused a mismatched quote without a provider request.');

	const success = { ...create, name: 'Hidden test character', requestId: crypto.randomUUID() };
	success.expectedQuote = data(await runTool(b, 'create_character', { ...success, dryRun: true })).quote;
	await answerBudget(b, cdp, { generations, purpose: 'Approve the hidden fixture generation' }, true);
	// A client without forms is asked by system notification, so the approval no longer raises the window.
	await cdp.invoke('desktop_show');
	await until('the native Studio window to be visible', windowVisible);
	assert.equal(await f.studioWindow(paidOwner.ProcessId, true), true, 'Close the visible Studio window.');
	await until('the native Studio window to hide', async () => !(await windowVisible()));
	await cdp.prepareCharacterImages(bodySize);
	cdp.mocks.createMode = 'success';
	const firstPoll = Promise.withResolvers();
	cdp.mocks.continueFirstPoll = firstPoll.promise;
	let hidden;
	let observer;
	try {
		hidden = data(await runTool(b, 'create_character', success));
		assert.equal(hidden.started, true);
		assert(hidden.activityId);
		await until('the submitted job to reach its first poll', () => cdp.mocks.polls === 1);
		await f.killCompanion(b);
		observer = await f.connect();
	} finally {
		firstPoll.resolve();
	}
	const completed = await until('the hidden character generation to complete', async () => {
		assert.deepEqual(cdp.mocks.unexpected, [], 'Only declared mock routes were requested.');
		const activity = data(await runTool(observer, 'get_activity', { ids: [hidden.activityId], waitSeconds: 2, detail: 'full' }));
		const receipt = activity.matched[0];
		assert(!['failed', 'canceled', 'stopped', 'unknown'].includes(receipt.outcome), JSON.stringify(activity));
		return receipt.outcome === 'created' && receipt;
	}, 55_000);
	assert.equal(completed.reportedGenerations, 3);
	assert.equal(completed.mayHaveUnknownCharge, false);
	const saved = data(await runTool(observer, 'list_characters')).characters.find(({ id }) => id === completed.characterId);
	assert.equal(saved?.name, success.name);
	const hiddenReplay = data(await runTool(observer, 'create_character', success));
	assert.equal(hiddenReplay.activityId, hidden.activityId);
	assert.equal(hiddenReplay.repeated, true);
	assert.equal(hiddenReplay.outcome, 'created');
	await assertHidden();
	assert.equal(cdp.mocks.creates, 2, 'Each approved generation submitted exactly once.');
	const calls = cdp.mocks.successCalls;
	assert.deepEqual(calls.slice(0, processingPolls + 2), [
		`POST ${characterUrl}`,
		...Array(processingPolls + 1).fill(`GET ${jobUrl}`)
	]);
	assert.deepEqual(calls.slice(processingPolls + 2).sort(),
		Object.values(storageUrls).map((url) => `GET ${url}`).sort());
	assert.deepEqual(cdp.mocks.unexpected, [], 'Only declared mock routes were requested.');
	t.diagnostic('Closing the Studio window kept MCP available. After the submitting companion exited, hidden Studio saved the character and another session recovered its receipt.');

	const spendingStatus = () => cdp.invoke('desktop_spending', { action: { kind: 'status' } });
	const toggleAutoApproval = async (dialog) => {
		await until('the automatic approval checkbox', () => cdp.evaluate(`(() => {
			const checkbox = (${dialog})?.querySelector('input[type="checkbox"]');
			if (!checkbox || checkbox.checked) return false;
			checkbox.click();
			return true;
		})()`));
	};
	await answerBudget(observer, cdp, { generations: 1, purpose: 'Cancel automatic approval opt-in' }, false, toggleAutoApproval);
	assert.equal((await spendingStatus()).enabled, false, 'Canceling leaves automatic approval off.');

	await answerBudget(observer, cdp, { generations: 1, purpose: 'Save automatic approval opt-in' }, true, async (dialog) => {
		await toggleAutoApproval(dialog);
		const input = `(${dialog}).querySelector('input[inputmode="decimal"]')`;
		const button = `(${dialog}).querySelector('button[data-variant="primary"]')`;
		const setLimit = (value) => cdp.evaluate(`(() => {
			const input = ${input};
			input.value = ${JSON.stringify(value)};
			input.dispatchEvent(new Event('input', { bubbles: true }));
		})()`);
		assert.equal(await cdp.evaluate(`${input}.value`), '100');
		const pricedLabel = await cdp.evaluate(`${button}.textContent.trim()`);
		assert.equal(pricedLabel, 'Approve 1 gen');
		await setLimit('');
		assert.equal(await cdp.evaluate(`${button}.disabled`), true, 'Blank is invalid.');
		assert.equal(await cdp.evaluate(`${button}.textContent.trim()`), pricedLabel);
		await setLimit('0');
		assert.equal(await cdp.evaluate(`${button}.disabled`), false);
		assert.match(await cdp.evaluate(`(${dialog}).textContent`), /No daily limit/);
		await setLimit('100');
		assert.equal(await cdp.evaluate(`${button}.textContent.trim()`), pricedLabel);
	});

	const beforePolicyReload = (await cdp.invoke('desktop_build')).rendererGeneration;
	await cdp.send('Page.reload');
	await until('the reloaded Studio and mock account', async () => {
		try {
			const current = await cdp.invoke('desktop_build');
			if (current.rendererGeneration === beforePolicyReload) return false;
		} catch (error) {
			if (/TAURI_INTERNALS|Cannot find context|Execution context was destroyed/i.test(error.message)) return false;
			throw error;
		}
		const result = await runTool(observer, 'pixeldoll_overview');
		return !result.isError && data(result).connection.connected;
	});
	const { enabled, limit } = await spendingStatus();
	assert.deepEqual({ enabled, limit }, { enabled: true, limit: 100 });

	const contender = await f.connect('Second automatic budget requester');
	const competingBudgets = [observer, contender].map((client, index) => ({
		client, budget: { generations: 60, purpose: `Competing automatic budget ${index + 1}` }
	}));
	// The blocked call waits for the user's answer, so the first reply is the admitted one.
	const budgetCalls = competingBudgets.map((entry) => ({ ...entry, call: runTool(entry.client, 'request_budget', entry.budget) }));
	budgetCalls.forEach(({ call }) => call.catch(() => {}));
	const admitted = await Promise.race(budgetCalls.map(async (entry) => ({ ...entry, request: data(await entry.call) })));
	assert.equal(admitted.request.answer, 'allowed');
	assert.equal(admitted.request.budget.remaining, 60);
	assert.equal(await cdp.evaluate(`Boolean(${budgetDialog(admitted.budget.purpose)})`), false);
	const blocked = budgetCalls.find(({ budget }) => budget !== admitted.budget);
	await clickBudget(cdp, blocked.budget.purpose, false);
	assert.equal(data(await blocked.call).answer, 'denied');
	assert.equal(cdp.mocks.creates, 2, 'Budget admission alone did not submit a generation.');
	assert.deepEqual(cdp.mocks.unexpected, []);
	t.diagnostic('The saved policy survived reload and two MCP clients could not reserve more than the shared limit.');

	data(await runTool(observer, 'open_character', { characterId }));
	const capture = data(await runTool(observer, 'capture_state', {
		characterId, sourceClipId: renderArgs.clipId, frame: 0, name: 'Fixture starting pose'
	}));
	assert.equal(capture.saved, true);
	assert.equal(capture.stateId, 'fixture-starting-pose');
	const moveFromState = {
		characterId, prompt: 'Leap forward', model: 'v3',
		startFrom: { clip: capture.stateId, cell: 0 }, acceptWarnings: true
	};
	const moveQuote = data(await runTool(observer, 'add_move', { quoteDetail: 'full', ...moveFromState, dryRun: true }));
	assert.equal(moveQuote.modelGuidance.choice.id, moveQuote.model);
	assert(moveQuote.modelGuidance.options.some(({ id, frameCounts }) => id === moveQuote.model && frameCounts.includes(moveQuote.frames)));
	assert.equal(moveQuote.started, false);
	assert.deepEqual(moveQuote.startFrom, moveFromState.startFrom);
	assert.match(moveQuote.quote, /^[a-f0-9]{64}$/);
	assert.equal(data(await runTool(observer, 'add_move', {
		...moveFromState, requestId: randomUUID(), expectedQuote: '0'.repeat(64)
	})).status, 'quote_changed');
	assert.equal(cdp.mocks.creates, 2);
	assert.deepEqual(cdp.mocks.unexpected, [], 'State capture and Move quoting sent no provider requests.');
	t.diagnostic('MCP captured a saved frame, quoted a Move from it, and refused a mismatched quote.');

	const setupArgs = { characterId, standingClipId: 'default', appearance: 'An armored adventurer' };
	const setupQuote = data(await runTool(observer, 'setup_character_rig', { quoteDetail: 'full', ...setupArgs, dryRun: true }));
	assert.equal(setupQuote.started, false);
	assert.equal(setupQuote.standingClipId, 'default');
	assert(setupQuote.maxGenerations > 0);
	assert.match(setupQuote.quote, /^[a-f0-9]{64}$/);
	assert.deepEqual(
		setupQuote.modelGuidance.routes.map(({ model }) => model),
		setupQuote.reconnect || !setupQuote.framesForMeasurement ? ['V3'] : ['V3', 'Estimate Skeleton']
	);
	assert.equal(data(await runTool(observer, 'setup_character_rig', {
		...setupArgs, requestId: randomUUID(), expectedQuote: '0'.repeat(64)
	})).status, 'quote_changed');
	assert.deepEqual(cdp.mocks.unexpected, [], 'Rig setup quoting sent no provider requests.');
	t.diagnostic('MCP quoted rig setup and refused a mismatched quote before provider work.');

	const stateFrames = { ...renderArgs, characterId, clipId: capture.stateId };
	const statePng = async () => {
		const result = await runTool(observer, 'render_frames', stateFrames);
		data(result);
		const png = result.content.find(({ type }) => type === 'image');
		assert(png, 'The State renders as an image.');
		return png.data;
	};
	const savedStatePng = await statePng();
	errorMatching(await runTool(observer, 'trash_move_or_state', { characterId, clipId: 'default' }), /standing views/i);
	const trashedState = data(await runTool(observer, 'trash_move_or_state', { characterId, clipId: capture.stateId }));
	assert.equal(trashedState.clipId, capture.stateId);
	assert.equal(trashedState.movedToTrash, true);
	const withoutState = data(await runTool(observer, 'inspect_character', { detail: 'full', characterId }));
	assert(!withoutState.moves.some(({ id }) => id === capture.stateId));
	const restoredState = data(await runTool(observer, 'restore_asset_from_trash', {
		characterId, trashId: trashedState.trashId
	}));
	assert.equal(restoredState.clipId, capture.stateId);
	const recoveredState = data(await runTool(observer, 'inspect_character', { detail: 'full', characterId }));
	assert(recoveredState.moves.some(({ id, kind }) => id === capture.stateId && kind === 'state'));
	assert.equal(await statePng(), savedStatePng, 'Restoring the State recovers its artwork.');
	t.diagnostic('MCP protected Standing and recovered a trashed State by its recovery ID.');

	const play = { characterId, role: 'idle' };
	const chosen = data(await runTool(observer, 'set_play_role', { ...play, clipId: capture.stateId }));
	assert.equal(chosen.saved, true);
	assert.equal(chosen.candidates[0].clip, capture.stateId);
	assert(chosen.candidates[0].directions.length > 0);
	const savedRole = data(await runTool(observer, 'inspect_character', { detail: 'full', characterId }));
	assert.equal(savedRole.playRoles.find(({ role }) => role === play.role)?.clipId, capture.stateId);
	const automatic = data(await runTool(observer, 'set_play_role', { ...play, clipId: '' }));
	assert.equal(automatic.saved, true);
	assert.equal(automatic.clipId, null);
	t.diagnostic('MCP saved a Play role using a captured State and restored Automatic.');

	const trashed = data(await runTool(observer, 'trash_character', { characterId }));
	assert.equal(trashed.movedToTrash, true);
	assert.equal(trashed.characterId, characterId);
	assert(!data(await runTool(observer, 'list_characters')).characters.some(({ id }) => id === characterId));
	const trash = data(await runTool(observer, 'list_trash'));
	assert(trash.entries.some(({ id, characterId: owner }) => id === trashed.trashId && owner === characterId));
	const recoveredCharacter = data(await runTool(observer, 'restore_character_from_trash', { trashId: trashed.trashId }));
	assert.equal(recoveredCharacter.characterId, characterId);
	assert.equal(recoveredCharacter.copied, false);
	const recoveredLook = data(await runTool(observer, 'inspect_character', { detail: 'full', characterId }));
	assert(recoveredLook.moves.some(({ id }) => id === capture.stateId));
	assert.equal(cdp.mocks.creates, 2);
	assert.deepEqual(cdp.mocks.unexpected, []);
	t.diagnostic('MCP moved a disposable character to Trash and restored its ID and saved State.');

	await cdp.invoke('desktop_show');
	await cdp.evaluate(`localStorage.setItem('pixeldoll.tips', '["customize","new-character"]')`);
	// Desktop offers Cloud Sync sign-in, and its reminder takes the Characters tip slot before AI apps.
	await cdp.evaluate(`localStorage.setItem('pixeldoll.cloudSyncReminder', 'off')`);
	const reloadCharactersForTip = async () => {
		const previous = (await cdp.invoke('desktop_build')).rendererGeneration;
		await cdp.send('Page.reload');
		await until('Characters after reloading Studio', async () => {
			try {
				if ((await cdp.invoke('desktop_build')).rendererGeneration === previous) return false;
				return cdp.evaluate(`(() => {
					document.querySelector('[data-trail="toolbar.characters"]')?.click();
					return !!document.querySelector('.customize-action');
				})()`);
			} catch (error) {
				if (/TAURI_INTERNALS|Cannot find context|Execution context was destroyed/i.test(error.message)) return false;
				throw error;
			}
		});
	};
	await reloadCharactersForTip();
	// The ambiguous create above stays as a stopped row awaiting review, which keeps AI apps discovery away. It is
	// restored a moment after Characters appears, so discard it rather than racing its restore.
	await until('the stopped character create to offer review', () => cdp.evaluate(`(() => {
		const review = document.querySelector('[data-trail="characters.reviewFailedCreate"]');
		review?.click();
		return !!review;
	})()`));
	await until('the stopped character create to be discarded', () => cdp.evaluate(`(() => {
		document.querySelector('[data-trail="create.discard"]:not(:disabled)')?.click();
		// Review opens the New character screen, which has no pending row either: only Characters counts as discarded.
		return !!document.querySelector('.customize-action') && !document.querySelector('.pending-character, dialog[open]');
	})()`));
	assert.equal(await cdp.invoke('desktop_enabled'), true);
	assert.equal(await cdp.evaluate(`Boolean(document.querySelector('[data-tip="ai-apps"]'))`), false);
	await cdp.invoke('desktop_set_enabled', { enabled: false });
	const tipVisible = () => cdp.evaluate(`Boolean(document.querySelector('[data-tip="ai-apps"]'))`);
	await until('the AI apps tip while Desktop access is off', tipVisible);
	await cdp.invoke('desktop_set_enabled', { enabled: true });
	await until('the AI apps tip to disappear when access is enabled', async () => !(await tipVisible()));
	await cdp.invoke('desktop_set_enabled', { enabled: false });
	await reloadCharactersForTip();
	await until('the AI apps tip after access is turned off', () => cdp.evaluate(`(() => {
		const action = [...document.querySelectorAll('[data-tip="ai-apps"] button')]
			.find((button) => button.textContent.trim() === 'Open AI apps');
		if (!action) return false;
		action.click();
		return true;
	})()`));
	await until('the tip opens AI apps settings', () =>
		cdp.evaluate(`Boolean(document.querySelector('.settings-panel[aria-label="AI apps"]'))`)
	);
	assert.equal(await cdp.invoke('desktop_enabled'), false, 'The tip never grants access.');
	t.diagnostic('A saved character exposed AI apps discovery only while Desktop access was off.');

	await cdp.invoke('desktop_set_enabled', { enabled: true });
	await cdp.evaluate("document.querySelector('dialog.settings-sheet[open]')?.requestClose()");
	await answerOutsideTheWindow(t, f, cdp, { create, characterId });
});
