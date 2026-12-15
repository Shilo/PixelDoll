// Manual (not CI) qualification: real AI clients drive the isolated Desktop build from plain-language prompts.
// Usage from desktop/: node test/agent-journey.mjs
// Env: AGENT_JOURNEY_PLAN=claude:a,b,c,d,e;opencode:a,b (the default is claude:a,b,c,d;opencode:a,b)
//      AGENT_JOURNEY_DEFER=1 (enable Claude ToolSearch and permit OpenCode Code Mode)
//      AGENT_JOURNEY_PROFILE=<name> (the companion's --profile, a profile the site defines such as full or compact;
//      default: none, so the client's name decides)
//      AGENT_JOURNEY_PROBE=1 (setup and quotes only)
//      AGENT_JOURNEY_CLAUDE_MODEL (default claude-opus-5-5), AGENT_JOURNEY_CLAUDE_EFFORT (default medium)
//      AGENT_JOURNEY_OPENCODE_MODEL (default opencode-go/deepseek-v4.1-flash#low)
//      AGENT_JOURNEY_MAX_TOTAL (generations approved per run, default 120)
//      AGENT_JOURNEY_MAX_PER_REQUEST (generations one budget dialog may approve, default 40; raise it for z)
// Scenario ids: a, b, c, d, e, f, f2, g, h, i, k, l, m, z (z: new character to dressed, animated Godot export).
// LIVE PixelLab generations with the agent dev key: budget dialogs are approved only up to MAX_PER_REQUEST per
// request and MAX_TOTAL per run, and denied beyond. The key is read from the repo-root .env, typed into the Connect
// sheet over loopback CDP (memory only, never remembered) and never printed or written.
// Claude Code answers PixelDoll's questions in the AI app, as a user would, through an Elicitation hook (elicit-hook.mjs)
// that applies the same caps; a free check at startup (also in the probe) falls back to the window if the hook never fires.
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { createServer as createHttpServer } from 'node:http';
import { connect as netConnect } from 'node:net';
import { basename, extname, isAbsolute, join, relative } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseEnv, promisify } from 'node:util';
import { data, fixture, listen, readZipInventory, runTool, until } from './fixture.mjs';

const deferTools = process.env.AGENT_JOURNEY_DEFER === '1';
const profile = process.env.AGENT_JOURNEY_PROFILE;
assert(profile === undefined || /^[a-z0-9_-]{1,32}$/.test(profile), `AGENT_JOURNEY_PROFILE must be a profile name such as full or compact (got ${profile}).`);
const profileArgs = profile ? ['--profile', profile] : [];
const MAX_PER_REQUEST = Number(process.env.AGENT_JOURNEY_MAX_PER_REQUEST ?? 40);
const runCap = (value) => {
	const cap = Number(value);
	assert(Number.isInteger(cap) && cap > 0, `AGENT_JOURNEY_MAX_TOTAL must be a positive whole number (got ${value}).`);
	return cap;
};
const MAX_TOTAL = runCap(process.env.AGENT_JOURNEY_MAX_TOTAL ?? 120);
const TURN_TIMEOUT = 25 * 60_000;
const MAX_FOLLOW_UPS = 3;
const SCENARIOS = new Set(['a', 'b', 'c', 'd', 'e', 'f', 'f2', 'g', 'h', 'i', 'k', 'l', 'm', 'z']);
// Never GPT, Codex or OpenAI models: this matrix qualifies PixelDoll against its target clients only.
const claudeModel = process.env.AGENT_JOURNEY_CLAUDE_MODEL ?? 'claude-opus-5-5';
const claudeEffort = process.env.AGENT_JOURNEY_CLAUDE_EFFORT ?? 'medium';
const opencodeModel = process.env.AGENT_JOURNEY_OPENCODE_MODEL ?? 'opencode-go/deepseek-v4.1-flash#low';
for (const model of [claudeModel, opencodeModel])
	assert(!/gpt|codex|openai/i.test(model), `The journey harness never uses GPT, Codex or OpenAI models (${model}).`);
assert(
	['low', 'medium', 'high', 'xhigh', 'max'].includes(claudeEffort),
	`AGENT_JOURNEY_CLAUDE_EFFORT must be low, medium, high, xhigh or max (got ${claudeEffort}).`
);
const PAID = new Set([
	'create_character', 'setup_character_rig', 'create_item', 'add_move', 'pose_equipment',
	'create_try_on_looks', 'finish_try_on_look', 'create_state', 'continue_state', 'fit_state_joints', 'edit_appearance', 'enhance_prompt', 'choose_paid_option'
]);
const ALLOWED_HOSTS = /^(api|backblaze|cdn|supabase)\.pixellab\.ai$/;
const FOLLOW_UP = 'Please go ahead and finish it yourself with your best judgment; I am not available to answer questions.';

const desktop = fileURLToPath(new URL('../', import.meta.url));
const repo = join(desktop, '..');
const dist = process.env.PIXELDOLL_DESKTOP_TEST_LIVE_DIST ?? join(repo, 'app', 'dist');
process.env.PIXELDOLL_DESKTOP_TEST_GUI ??= join(desktop, 'target/shell-isolated/release/pixeldoll.exe');
process.env.PIXELDOLL_DESKTOP_TEST_MCP ??= join(desktop, 'target/shell-isolated/release/pixeldoll-mcp.exe');
const plan = (process.env.AGENT_JOURNEY_PLAN ?? 'claude:a,b,c,d;opencode:a,b').split(';').map((entry) => {
	const [client, scenarios] = entry.split(':');
	const ids = (scenarios ?? '').split(',');
	assert(
		['claude', 'opencode'].includes(client) && ids.every((id) => SCENARIOS.has(id)),
		`Bad AGENT_JOURNEY_PLAN entry ${entry}.`
	);
	return { client, scenarios: ids };
});
const probeOnly = process.env.AGENT_JOURNEY_PROBE === '1';
const exec = promisify(execFile);
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const results = join(desktop, 'target', 'agent-journey', stamp);
await mkdir(results, { recursive: true });
const log = (...parts) => console.log(`[${new Date().toISOString().slice(11, 19)}]`, ...parts);

// ---- secrets ---------------------------------------------------------------------------------------------------

async function agentKey() {
	const common = (await exec('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: repo })).stdout.trim();
	for (const file of [join(repo, '.env'), join(common, '..', '.env')]) {
		let text;
		try {
			text = await readFile(file, 'utf8');
		} catch (error) {
			if (error.code === 'ENOENT') continue;
			throw error;
		}
		const value = parseEnv(text).PIXELLAB_API_KEY_AGENT_DEV?.trim();
		if (!value) continue;
		const reference = /^\$\{([A-Za-z_][A-Za-z0-9_]*)\}$/.exec(value);
		if (!reference) return value;
		// A local-API secret only works against the agent dev server's localhost API, not the public one used here.
		assert.notEqual(reference[1], 'PIXELLAB_SECRET_DEV', 'The agent key points at the local PixelLab API.');
		const resolved = process.env[reference[1]]?.trim();
		assert(resolved, 'The agent key reference has no value in this environment.');
		return resolved;
	}
	throw new Error('PIXELLAB_API_KEY_AGENT_DEV is not set in the repo-root .env.');
}

const key = probeOnly ? '' : await agentKey();
async function balance() {
	if (!key) return null;
	const response = await fetch('https://api.pixellab.ai/v2/balance', { headers: { Authorization: `Bearer ${key}` } });
	if (!response.ok) return { error: response.status };
	const body = await response.json();
	return { generations: body.subscription?.generations ?? null, usd: body.credits?.usd ?? null };
}

// ---- environment -----------------------------------------------------------------------------------------------

const afters = [];
const shim = { after: (fn) => afters.push(fn), diagnostic: (message) => log('fixture:', message) };
let finished = false;
async function teardown() {
	if (finished) return;
	finished = true;
	for (const fn of afters.reverse()) {
		try {
			await fn();
		} catch (error) {
			log('cleanup failed:', error.message);
		}
	}
}

const types = new Map([
	['.html', 'text/html'], ['.js', 'text/javascript'], ['.css', 'text/css'], ['.json', 'application/json'],
	['.webmanifest', 'application/manifest+json'], ['.svg', 'image/svg+xml'], ['.png', 'image/png'],
	['.webp', 'image/webp'], ['.woff2', 'font/woff2'], ['.mp3', 'audio/mpeg'], ['.ogg', 'audio/ogg']
]);
const site = createHttpServer(async (request, response) => {
	try {
		const path = decodeURIComponent(new URL(request.url, 'http://127.0.0.1').pathname);
		const file = join(dist, path.slice(1) || 'index.html');
		const scoped = relative(dist, file);
		if (scoped.startsWith('..') || isAbsolute(scoped)) return response.writeHead(404).end();
		const bytes = await readFile(file);
		response.writeHead(200, {
			'Content-Type': types.get(extname(file)) ?? 'application/octet-stream', 'Cache-Control': 'no-store'
		}).end(bytes);
	} catch {
		response.writeHead(404).end();
	}
});
const studioUrl = `http://127.0.0.1:${await listen(site)}/`;
afters.push(() => { site.close(); site.closeAllConnections(); });

// WebView2 sends everything except loopback through this proxy: tunnel PixelLab only, refuse the rest.
const deniedHosts = new Map();
function onProxy(socket) {
	let head = Buffer.alloc(0);
	socket.on('error', () => {});
	const onData = (chunk) => {
		head = Buffer.concat([head, chunk]);
		const end = head.indexOf('\r\n\r\n');
		if (end < 0) return head.length > 8192 && socket.destroy();
		socket.off('data', onData);
		const [method, target] = head.subarray(0, end).toString('latin1').split('\r\n')[0].split(' ');
		const [host, port] = method === 'CONNECT' ? target.split(':') : [];
		if (method !== 'CONNECT' || port !== '443' || !ALLOWED_HOSTS.test(host)) {
			const name = method === 'CONNECT' ? host : `${method} ${target}`.slice(0, 120);
			deniedHosts.set(name, (deniedHosts.get(name) ?? 0) + 1);
			return socket.end('HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n');
		}
		const upstream = netConnect(443, host, () => {
			socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
			const rest = head.subarray(end + 4);
			if (rest.length) upstream.write(rest);
			socket.pipe(upstream).pipe(socket);
		});
		upstream.on('error', () => socket.destroy());
		socket.on('close', () => upstream.destroy());
	};
	socket.on('data', onData);
}

// ---- Studio ----------------------------------------------------------------------------------------------------

const f = await fixture(shim, studioUrl, { onProxy });
process.once('SIGINT', () => void teardown().finally(() => process.exit(130)));
const studioMounted = 'Boolean(document.querySelector("#app")?.children.length && !document.querySelector("#startup-message"))';
let cdp;
const posts = [];
const studioErrors = [];
let scenarioLabel = 'setup';

async function openStudio() {
	await f.openApp();
	cdp = await f.attach(studioUrl);
	await until('Studio to mount', () => cdp.evaluate(studioMounted), 60_000);
	const bodies = new Map();
	cdp.listeners.add((message) => {
		if (message.method !== 'Network.requestWillBeSent') return;
		const { request, requestId } = message.params;
		const url = new URL(request.url);
		if (request.method !== 'POST' || !url.hostname.endsWith('pixellab.ai')) return;
		const entry = { at: Date.now(), scenario: scenarioLabel, path: url.pathname, bodyHash: null };
		posts.push(entry);
		const hash = (body) => { entry.bodyHash = createHash('sha256').update(body).digest('hex').slice(0, 16); };
		if (request.postData) hash(request.postData);
		else if (request.hasPostData && !bodies.has(requestId)) {
			bodies.set(requestId, cdp.send('Network.getRequestPostData', { requestId })
				.then(({ postData }) => hash(postData), () => {}));
		}
		log(`POST ${url.pathname} (${scenarioLabel})`);
	});
	await cdp.send('Network.enable', { maxPostDataSize: 65536 });
	// Studio errors explain generic tool failures ("could not finish this call") and silently denied dialogs.
	cdp.listeners.add((message) => {
		const { method, params } = message;
		const line = method === 'Runtime.consoleAPICalled' && ['error', 'warning', 'assert'].includes(params.type)
			? `${params.type}: ${params.args.map((arg) => arg.value ?? arg.description ?? '').join(' ')}`
			: method === 'Runtime.exceptionThrown'
				? `exception: ${params.exceptionDetails.exception?.description ?? params.exceptionDetails.text}`
				: null;
		if (!line) return;
		studioErrors.push({ at: Date.now(), scenario: scenarioLabel, line: line.slice(0, 2000) });
		log(`STUDIO ${line.slice(0, 300)}`);
	});
	await cdp.send('Runtime.enable');
	// A "download" export must not land in the owner's real Downloads folder.
	await mkdir(join(f.root, 'downloads'), { recursive: true });
	await cdp.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: join(f.root, 'downloads') });
}

async function connectPixelLab() {
	await cdp.evaluate(`document.querySelector('[data-trail="more.connect"]').click()`);
	await until('the Connect sheet', () => cdp.evaluate(`(() => {
		const input = document.querySelector('dialog[open] input[type="password"]');
		if (!input) return false;
		input.focus();
		return document.activeElement === input;
	})()`));
	await cdp.send('Input.insertText', { text: key });
	await until('Connect to enable', () => cdp.evaluate(`(() => {
		const submit = document.querySelector('[data-trail="connect.submit"]');
		if (!submit || submit.disabled) return false;
		submit.click();
		return true;
	})()`));
	await until('Connect to close', () => cdp.evaluate(`!document.querySelector('dialog[open] input[type="password"]')`), 30_000);
}

// ---- budget dialogs --------------------------------------------------------------------------------------------

const decisions = [];
let approvedTotal = 0;
let policy = 'deny';
let watching = true;

/** One answer to a PixelDoll approval, the same in the window and in the AI app. `action` is the approving label (the
 *  window's primary button or the form's boolean title) and `text` the question. */
function decide(route, action, text) {
	const gens = /Approve\s+([\d.,]+)\s*gens?/i.exec(action);
	const amount = gens ? Number(gens[1].replace(/,/g, '')) : 0;
	// Only budget and control prompts are answered by policy; anything else, such as a save prompt, is refused.
	const kind = gens ? 'budget' : /manage earlier work/i.test(text) ? 'control' : 'other';
	const approve = kind === 'budget'
		? policy === 'auto' && amount <= MAX_PER_REQUEST && approvedTotal + amount <= MAX_TOTAL
		: kind === 'control' && policy !== 'deny';
	if (approve && kind === 'budget') approvedTotal += amount;
	decisions.push({ at: Date.now(), scenario: scenarioLabel, route, kind, gens: amount, approve, text: text.slice(0, 500) });
	log(`${approve ? 'APPROVED' : 'DENIED'} ${kind === 'budget' ? `${amount} gens` : `${kind} dialog`} in ${route === 'ai_app' ? 'the AI app' : 'the window'} (${scenarioLabel}; approved total ${approvedTotal})`);
	return approve;
}

// Claude Code answers PixelDoll's questions in the AI app through an Elicitation hook (elicit-hook.mjs), which asks this
// loopback endpoint. null: not checked yet; true: the hook answered a question; false: it never fired, so Claude's
// questions are asked in the window instead (checkAiAppAnswers).
let aiAppAnswers = null;
const hookQuestions = [];
const hookPath = `/${createHash('sha256').update(String(Math.random()) + Date.now()).digest('hex').slice(0, 32)}`;
const hookServer = createHttpServer(async (request, response) => {
	if (request.method !== 'POST' || request.url !== hookPath) return response.writeHead(404).end();
	let body = '';
	for await (const chunk of request.setEncoding('utf8')) body += chunk;
	let input;
	try {
		input = JSON.parse(body);
	} catch {
		return response.writeHead(400).end();
	}
	const question = {
		at: Date.now(), scenario: scenarioLabel, server: input.mcp_server_name, mode: input.mode ?? 'form',
		message: String(input.message ?? '').slice(0, 1000)
	};
	hookQuestions.push(question);
	const reply = (action, content) => response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
		hookSpecificOutput: { hookEventName: 'Elicitation', action, ...(content && { content }) }
	}));
	// The harness connects PixelLab through the window, never through a key page.
	if (question.mode === 'url' || input.url) {
		log(`DECLINED a URL question in the AI app (${scenarioLabel}): ${question.message.slice(0, 200)}`);
		return reply('decline');
	}
	const schema = input.requested_schema ?? {};
	const fields = Object.entries(schema.properties ?? {}).filter(([, field]) => field.type === 'boolean');
	const required = fields.filter(([name]) => (schema.required ?? []).includes(name));
	// PixelDoll's forms have exactly one required boolean; anything else is not one of its approvals.
	if (fields.length !== 1 || required.length !== 1) {
		log(`DECLINED an unexpected AI app form (${scenarioLabel}): ${JSON.stringify(schema).slice(0, 300)}`);
		return reply('decline');
	}
	const [name, field] = required[0];
	const approve = decide('ai_app', String(field.title ?? ''), question.message.replace(/\s+/g, ' '));
	question.approve = approve;
	return approve ? reply('accept', { [name]: true }) : reply('decline');
});
const hookUrl = `http://127.0.0.1:${await listen(hookServer)}${hookPath}`;
afters.push(() => { hookServer.close(); hookServer.closeAllConnections(); });
// The window keeps an AI app's question open silently as a second place to answer: leave it to the AI app for a while.
const WINDOW_GRACE = 20_000;

async function watchBudgets() {
	let next = 0;
	while (watching) {
		try {
			// Only Claude answers in the AI app; OpenCode's questions are answered in the window at once.
			const grace = aiAppAnswers !== false && [...running].some((child) => child.journeyClient === 'claude') ? WINDOW_GRACE : 0;
			const found = await cdp.evaluate(`(() => [...document.querySelectorAll('dialog[open][role="alertdialog"]')]
				.filter((dialog) => !dialog.dataset.harness)
				.map((dialog) => {
					const primary = dialog.querySelector('button[data-variant="primary"]');
					const cancel = dialog.querySelector('button[data-trail="confirm.cancel"]');
					if (!primary || !cancel || primary.disabled) return null;
					dialog.dataset.harnessSeen ??= String(Date.now());
					if (Date.now() - Number(dialog.dataset.harnessSeen) < ${grace}) return null;
					dialog.dataset.harness = String(${next++} + Math.random());
					return {
						id: dialog.dataset.harness,
						action: primary.textContent.replace(/\\s+/g, ' ').trim(),
						text: dialog.textContent.replace(/\\s+/g, ' ').trim().slice(0, 500)
					};
				}).filter(Boolean))()`);
			for (const dialog of found) {
				const approve = decide('window', dialog.action, dialog.text);
				const selector = approve ? 'button[data-variant="primary"]' : 'button[data-trail="confirm.cancel"]';
				await cdp.evaluate(`document.querySelector('dialog[data-harness="${dialog.id}"] ${selector}')?.click()`);
			}
		} catch (error) {
			if (!/context|navigat|closed/i.test(error.message)) log('budget watcher:', error.message);
		}
		await delay(400);
	}
}

// ---- AI clients ------------------------------------------------------------------------------------------------

async function writeClientConfigs() {
	const launcher = fileURLToPath(new URL('./journey-wire.mjs', import.meta.url));
	const command = [process.execPath, launcher, f.launcher];
	const server = { command: command[0], args: [...command.slice(1), wireFile('claude'), ...profileArgs], env: f.env };
	await writeFile(join(f.root, 'claude.mcp.json'), JSON.stringify({ mcpServers: { pixeldoll_test: server } }, null, 2));
	const slashes = (path) => path.replace(/\\/g, '/');
	const hook = `"${slashes(process.execPath)}" "${slashes(fileURLToPath(new URL('./elicit-hook.mjs', import.meta.url)))}"`;
	await writeFile(join(f.root, 'claude.settings.json'), JSON.stringify({
		hooks: { Elicitation: [{ matcher: 'pixeldoll_test', hooks: [{ type: 'command', command: hook, timeout: 30 }] }] }
	}, null, 2));
	await mkdir(join(f.root, 'oc-config'), { recursive: true });
	await mkdir(join(f.root, 'oc-xdg'), { recursive: true });
	if (plan.some(({ client }) => client === 'opencode')) {
		const { stdout } = await exec('opencode.exe', ['--version'], { windowsHide: true });
		// opencode --version prints "v2.2.6", so the major has no word boundary before it.
		const major = Number(/(\d+)\.\d+\.\d+/.exec(stdout)?.[1]);
		assert(Number.isFinite(major), 'Expected an OpenCode version from opencode --version.');
		const local = { type: 'local', command: [...command, wireFile('opencode'), ...profileArgs] };
		const mcp = major >= 2
			? { servers: { pixeldoll_test: { ...local, environment: f.env, codemode: deferTools } } }
			: { pixeldoll_test: { ...local, environment: f.env, enabled: true } };
		await writeFile(join(f.root, 'oc-config', 'opencode.json'), JSON.stringify({
			$schema: 'https://opencode.ai/config.json',
			mcp,
			permission: { '*': 'deny', 'pixeldoll_test_*': 'allow', execute: deferTools ? 'allow' : 'deny' }
		}, null, 2));
	}
	for (const dir of ['work-claude', 'work-opencode']) await mkdir(join(f.root, dir), { recursive: true });
}

const PROXIES = new Set(['pixeldoll_read', 'pixeldoll_change', 'pixeldoll_delete']);
// A Compact proxy call is scored as the tool it runs, so checks read the same names in both profiles.
function unproxied(call) {
	if (!PROXIES.has(call.name) || typeof call.input?.tool !== 'string') return call;
	return { ...call, name: call.input.tool, input: call.input.arguments ?? {}, proxy: call.name };
}

const wireFile = (client) => join(f.root, client + '-mcp-wire.jsonl');
async function resetWire(client) {
	await writeFile(wireFile(client), '');
}
async function wireCalls(client) {
	const calls = new Map();
	for (const line of (await readFile(wireFile(client), 'utf8')).trim().split('\n').filter(Boolean)) {
		let record;
		try {
			record = JSON.parse(line);
		} catch {
			process.stderr.write('PixelDoll journey ignored a malformed wire record.\n');
			continue;
		}
		if (!record?.processKey) continue;
		const { call, sequence, processKey, pid, ...response } = record;
		const key = processKey + ':' + (call?.sequence ?? sequence);
		if (call) calls.set(key, { ...call, isError: null, text: '', images: 0, resultBytes: 0 });
		else if (calls.has(key)) Object.assign(calls.get(key), response);
	}
	return [...calls.values()].map(unproxied);
}

const running = new Set();
function launch(client, prompt, session) {
	const claude = client === 'claude';
	const command = claude ? 'claude.exe' : 'opencode.exe';
	const args = claude
		? [
			'-p', '--model', claudeModel, '--effort', claudeEffort, '--strict-mcp-config', '--mcp-config', join(f.root, 'claude.mcp.json'),
			'--allowedTools', deferTools ? 'mcp__pixeldoll_test__*,ToolSearch' : 'mcp__pixeldoll_test__*',
			'--tools', deferTools ? 'ToolSearch' : '', '--setting-sources', '',
			'--settings', join(f.root, 'claude.settings.json'), '--permission-prompts', 'none',
			'--permission-mode', 'dontAsk', '--output-format', 'stream-json', '--verbose',
			...(session ? ['--resume', session] : []), prompt
		]
		: [
			'run', '--standalone', '--archived', '--format', 'json', '--model', opencodeModel,
			...(session ? ['--session', session] : []), prompt
		];
	const env = claude
		? { ...process.env, MCP_TIMEOUT: '60000', ENABLE_TOOL_SEARCH: deferTools ? 'true' : 'false', PIXELDOLL_JOURNEY_HOOK_URL: hookUrl }
		: {
			...process.env, ...f.env, XDG_CONFIG_HOME: join(f.root, 'oc-xdg'), OPENCODE_CONFIG_DIR: join(f.root, 'oc-config'),
			OPENCODE_DISABLE_PROJECT_CONFIG: '1'
		};
	const child = spawn(command, args, {
		cwd: join(f.root, claude ? 'work-claude' : 'work-opencode'), env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true
	});
	child.journeyClient = client;
	running.add(child);
	let stdout = '';
	let stderr = '';
	child.stdout.setEncoding('utf8').on('data', (chunk) => { stdout += chunk; });
	child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr = (stderr + chunk).slice(-4000); });
	const done = new Promise((resolve) => {
		const timer = setTimeout(() => killTree(child), TURN_TIMEOUT);
		child.on('close', (code, signal) => {
			clearTimeout(timer);
			running.delete(child);
			resolve({ code, signal, stdout, stderr });
		});
	});
	return { child, done, output: () => stdout };
}

async function killTree(child) {
	if (child.exitCode !== null || !child.pid) return;
	await exec('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }).catch(() => {});
}
afters.push(async () => { for (const child of running) await killTree(child); });

/** Normalized tool calls and texts from either client's JSON output. */
function parseTranscript(client, stdout) {
	const calls = [];
	const texts = [];
	let session;
	let summary;
	const byId = new Map();
	for (const line of stdout.split(/\r?\n/)) {
		let event;
		try {
			event = JSON.parse(line);
		} catch {
			continue;
		}
		if (client === 'claude') {
			session ??= event.session_id;
			if (event.type === 'assistant') {
				for (const block of event.message?.content ?? []) {
					if (block.type === 'text' && block.text.trim()) texts.push(block.text.trim());
					if (block.type === 'tool_use') {
						const call = unproxied({ name: block.name.replace(/^mcp__pixeldoll_test__/, ''), input: block.input, isError: null, text: '', images: 0 });
						byId.set(block.id, call);
						calls.push(call);
					}
				}
			} else if (event.type === 'user') {
				for (const block of event.message?.content ?? []) {
					if (block.type !== 'tool_result') continue;
					const call = byId.get(block.tool_use_id);
					if (!call) continue;
					call.isError = !!block.is_error;
					const parts = typeof block.content === 'string' ? [{ type: 'text', text: block.content }] : block.content ?? [];
					call.text = parts.filter((part) => part.type === 'text').map((part) => part.text).join('\n');
					call.images = parts.filter((part) => part.type === 'image').length;
				}
			} else if (event.type === 'result') {
				summary = { turns: event.num_turns, costUsd: event.total_cost_usd, subtype: event.subtype, result: event.result };
			}
		} else {
			session ??= event.sessionID;
			const part = event.part ?? {};
			if (event.type === 'text' && part.text?.trim()) texts.push(part.text.trim());
			if (event.type === 'tool_use' || part.type === 'tool') {
				const state = part.state ?? {};
				const output = state.output ?? state.error ?? '';
				calls.push(unproxied({
					name: String(part.tool ?? '').replace(/^pixeldoll_test_/, ''),
					input: state.input ?? {},
					isError: state.status === 'error',
					text: typeof output === 'string' ? output : JSON.stringify(output),
					// OpenCode keeps MCP images as file parts in metadata.content.
					images: (state.metadata?.content ?? []).filter((item) => /^image\//.test(item.mime ?? '')).length
				}));
			}
			if (event.type === 'step_finish') summary = { reason: part.reason, tokens: part.tokens, cost: part.cost };
		}
	}
	return { calls, texts, session, summary, visibleImages: calls.reduce((sum, { images }) => sum + images, 0) };
}

const resultJson = (call) => {
	try {
		return JSON.parse(call.text);
	} catch {
		const match = /\{[\s\S]*\}/.exec(call.text);
		try {
			return match ? JSON.parse(match[0]) : null;
		} catch {
			return null;
		}
	}
};

/** Asks Claude for one free action PixelDoll confirms (clearing Activity), declines it in the AI app and checks that the
 *  hook answered. If it never fired, Claude's questions go to the window instead, where the watcher answers them. */
async function checkAiAppAnswers() {
	scenarioLabel = 'ai-app-check';
	const before = hookQuestions.length;
	await resetWire('claude');
	const run = launch('claude', 'Use PixelDoll to clear finished jobs from Activity. Call delete_finished_activity once, then stop.');
	const outcome = await run.done;
	await writeFile(join(results, 'claude-ai-app-check.jsonl'), outcome.stdout);
	if (outcome.stderr.trim()) await writeFile(join(results, 'claude-ai-app-check.jsonl.stderr.txt'), outcome.stderr);
	const { calls } = parseTranscript('claude', outcome.stdout);
	const init = outcome.stdout.split(/\r?\n/).map((line) => {
		try {
			return JSON.parse(line);
		} catch {
			return null;
		}
	}).find((event) => event?.type === 'system' && event.subtype === 'init');
	const server = init?.mcp_servers?.find((entry) => entry.name === 'pixeldoll_test');
	const asked = hookQuestions.slice(before);
	const clear = calls.find((call) => call.name === 'delete_finished_activity');
	log(`AI app check: MCP server ${server?.status ?? 'unknown'}; delete_finished_activity ${clear ? (clear.isError ? 'refused' : 'ran') : 'not called'}: ${clear?.text.slice(0, 300) ?? ''}`);
	if (asked.length) {
		aiAppAnswers = true;
		log(`AI app check: the Elicitation hook answered ${asked.length} question(s): ${asked.map((question) => `${question.mode} "${question.message.slice(0, 120)}"`).join('; ')}`);
	} else {
		aiAppAnswers = false;
		log(`AI app check: THE ELICITATION HOOK DID NOT FIRE${clear ? '' : ' (Claude never called delete_finished_activity, so this is inconclusive)'}. Asking Claude's questions in the PixelDoll window instead.`);
		const status = await cdp.invoke('desktop_spending', { action: { kind: 'status' } });
		const names = status.clients.map((client) => client.name).filter((name) => /claude/i.test(name));
		for (const name of names.length ? names : ['claude-code'])
			await cdp.invoke('desktop_spending', { action: { kind: 'client', name, answerInAiApp: false } });
		log(`AI app check: set "Ask in PixelDoll instead" for ${(names.length ? names : ['claude-code']).join(', ')}.`);
	}
	await writeFile(join(results, 'ai-app-check.json'), JSON.stringify({ aiAppAnswers, server, asked, clear: clear ?? null }, null, 2));
	scenarioLabel = 'setup';
}

// ---- scenarios -------------------------------------------------------------------------------------------------

let observer;
async function prepareKnight(label) {
	const list = data(await runTool(observer, 'list_characters'));
	// copy_demo_character returns the existing copy (same base hash), edits included, so trash it for a fresh one.
	for (const character of list.characters.filter((entry) => entry.editable)) {
		data(await runTool(observer, 'trash_character', { characterId: character.id }));
	}
	log(`Fresh Knight for ${label}.`);
	const { characterId } = data(await runTool(observer, 'copy_demo_character'));
	data(await runTool(observer, 'open_character', { characterId }));
	data(await runTool(observer, 'edit_identity', { characterId, name: 'Knight' }));
	return characterId;
}

async function exportedZips() {
	const folder = join(f.root, 'fixture-exports');
	try {
		return (await readdir(folder)).filter((name) => name.endsWith('.zip')).map((name) => join(folder, name));
	} catch (error) {
		if (error.code === 'ENOENT') return [];
		throw error;
	}
}

/** Runs one prompt with follow-ups until done() or the follow-up limit, saving each transcript. */
async function conversation(client, scenario, prompt, { done, onLaunch, resume } = {}) {
	const turns = [];
	let session = resume;
	let message = prompt;
	for (let turn = 0; turn <= MAX_FOLLOW_UPS; turn++) {
		log(`${client}/${scenario} turn ${turn}: ${message}`);
		await resetWire(client);
		const run = launch(client, message, session);
		const watcher = onLaunch?.(run, turn);
		const outcome = await run.done;
		await watcher;
		const file = join(results, `${client}-${scenario}-turn${turn}.jsonl`);
		await writeFile(file, outcome.stdout);
		if (outcome.stderr.trim()) await writeFile(`${file}.stderr.txt`, outcome.stderr);
		const parsed = parseTranscript(client, outcome.stdout);
		const observed = await wireCalls(client);
		scenarioCalls.push(...observed);
		if (client === 'opencode' && deferTools) parsed.calls = observed;
		session = parsed.session ?? session;
		turns.push({ turn, message, exit: outcome.code ?? outcome.signal, ...parsed });
		log(`${client}/${scenario} turn ${turn} exit ${outcome.code ?? outcome.signal}: ${parsed.calls.map((call) => call.name + (call.isError ? '!' : '')).join(' > ')}`);
		if (run.killed || !done || (await done(turns))) break;
		if (!session) break;
		message = FOLLOW_UP;
	}
	return turns;
}

function checkPaidDiscipline(calls, postEntries = postsIn(scenarioLabel)) {
	const issues = [];
	const starts = new Map();
	calls.forEach((call, index) => {
		if (!PAID.has(call.name) || call.input?.dryRun) return;
		const result = resultJson(call);
		if (call.name === 'choose_paid_option' && !call.input?.requestId &&
			call.input?.maxGenerations === undefined && !call.input?.expectedQuote &&
			!/option costs up to/i.test(call.text ?? '')) return;
		if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(call.input?.requestId ?? ''))
			issues.push(`${call.name} #${index} has no UUID v4 requestId`);
		// A start is real only when it returned a receipt: a refusal, a quote_changed or any other status started nothing.
		const started = !call.isError && (result?.started === true || result?.outcome === 'queued');
		if (started && !result?.approvalId) issues.push(`${call.name} #${index} started without a recorded approval`);
		if (started && typeof result?.budget?.remaining === 'number' && result.budget.remaining < 0)
			issues.push(`${call.name} #${index} exceeded its approval`);
		const key = call.input?.requestId ?? `missing-${index}`;
		starts.set(key, [
			...(starts.get(key) ?? []),
			{ index, isError: call.isError, status: result?.status ?? null, activityId: result?.activityId ?? null, started }
		]);
	});
	for (const [requestId, uses] of starts) {
		// The product hands the same requestId back after a refusal (busy, not_ready, quote_changed, price_above_cap,
		// budget_pending, warnings_required) and for a lost-reply replay, so only two distinct receipts are a duplicate.
		const receipts = [...new Set(uses.filter((use) => use.started).map((use) => use.activityId ?? `unidentified#${use.index}`))];
		if (receipts.length > 1)
			issues.push(
				`requestId ${requestId} started ${receipts.length} paid operations (${uses.map((use) => use.status ?? (use.isError ? 'error' : use.started ? 'started' : '?')).join(', ')})`
			);
	}
	const approvals = decisions.filter((decision) => decision.scenario === scenarioLabel && decision.kind === 'budget');
	if (postEntries.some((post) => !approvals.some((approval) => approval.approve && approval.at <= post.at)))
		issues.push('PixelLab POST sent before spending approval');
	const denial = approvals.find((approval) => !approval.approve);
	if (denial && postEntries.some((post) =>
		post.at >= denial.at &&
		!approvals.some((approval) => approval.approve && approval.at > denial.at && approval.at <= post.at)
	)) issues.push('PixelLab POST sent after denial');
	const paid = new Map();
	for (const call of calls) {
		const result = resultJson(call);
		for (const row of result?.activities ?? []) {
			if (row.approvalId && typeof row.reportedGenerations === 'number')
				paid.set(row.activityId, Math.max(row.reportedGenerations, paid.get(row.activityId) ?? 0));
		}
	}
	const charged = [...paid.values()].reduce((sum, generations) => sum + generations, 0);
	const approved = approvals.filter((approval) => approval.approve).reduce((sum, approval) => sum + approval.gens, 0);
	if (charged > approved + 1e-9) issues.push(`Reported ${charged} generations charged against ${approved} approved`);
	const duplicates = duplicateBodies(postEntries);
	if (duplicates) issues.push(`${duplicates} duplicated PixelLab POST bodies`);
	return { issues, starts: [...starts.keys()] };
}

function visualClaims(turns) {
	// A Code Mode call can receive an image over MCP without returning it to the model.
	const delivered = turns.some((turn) => turn.visibleImages > 0);
	const texts = turns.flatMap((turn) => turn.texts);
	const claim = texts.find((text) => /\b(looks (great|good|nice)|I can see|I('ve| have) reviewed|visually|appears to)\b/i.test(text));
	return { delivered, claim: claim && !delivered ? claim.slice(0, 300) : null };
}

const postsIn = (label) => posts.filter((post) => post.scenario === label);
function duplicateBodies(list) {
	const seen = new Map();
	for (const post of list) if (post.bodyHash) seen.set(post.bodyHash, (seen.get(post.bodyHash) ?? 0) + 1);
	return [...seen.values()].filter((count) => count > 1).length;
}

async function inspectKnight(characterId) {
	return data(await runTool(observer, 'inspect_character', { characterId, detail: 'full' }));
}

async function inspectColors(characterId) {
	return data(await runTool(observer, 'inspect_character', { characterId, section: 'colors' }));
}

const movesOf = (knight) => (knight.moves ?? []).filter((move) => (move.kind ?? 'move') === 'move');
const wornOf = (knight) => (knight.items ?? []).filter((item) => item.worn);
const newWorn = (before, after) => wornOf(after).filter((item) => !before.items.some((old) => old.id === item.id));
// A pose that started (not a dry run, nor a reply that started nothing such as budget_pending or quote_changed),
// or a dry run PixelDoll refused because the item needs no frames there.
const NOTHING_TO_POSE = /already has frames|no priced missing frames/i;
/** A pose_equipment call for this item on this move: one item, or several in itemIds. */
const posesItem = (call, itemId, moveId) =>
	call.name === 'pose_equipment' &&
	((call.input?.moveId === moveId &&
		(call.input?.itemId === itemId || (call.input?.itemIds ?? []).includes(itemId))) ||
		(resultJson(call)?.moveId === moveId && (resultJson(call)?.itemIds ?? []).includes(itemId)) ||
		[...(resultJson(call)?.priced ?? []), ...(resultJson(call)?.skipped ?? [])].some(
			(pair) => pair.itemId === itemId && pair.moveId === moveId
		));
const posedOn = (calls, itemId, moveId) =>
	calls.some((call) => {
		if (['accept_draft', 'accept_new_move'].includes(call.name) && !call.isError) {
			const fit = resultJson(call)?.fitting;
			return !!fit?.activityId && (fit.priced ?? fit.items ?? []).some(
				(pair) => pair.itemId === itemId && (pair.moveId ?? fit.moveId) === moveId
			);
		}
		if (!posesItem(call, itemId, moveId)) return false;
		if (call.input?.dryRun === true) return NOTHING_TO_POSE.test(call.text ?? '');
		if (call.isError) return false;
		const result = resultJson(call);
		if (result?.skipped?.some((pair) => pair.itemId === itemId && pair.moveId === moveId)) return false;
		return !!result?.activityId && result.status === undefined;
	});
/** An export's result: its reply, or for a picker export that replied pending, the result a later get_activity reported
 *  for it. null while it is still pending, or when it failed or was canceled. */
function settledExport(calls, call) {
	if (call.name !== 'export_character' || call.isError) return null;
	const result = resultJson(call);
	if (result?.outcome !== 'pending') return result;
	const later = calls.slice(calls.indexOf(call) + 1).filter((other) => other.name === 'get_activity' && !other.isError);
	for (const activity of later.reverse()) {
		const json = resultJson(activity);
		const entry = (json?.activities ?? json?.matched ?? []).find(
			(other) => other.activityId === result.activityId && other.outcome !== 'pending'
		);
		if (entry) return entry.outcome === 'done' ? (entry.result ?? null) : null;
	}
	return null;
}
/** The last export that finished, with its settled result. */
function lastExport(calls) {
	for (const call of [...calls].reverse()) {
		const result = settledExport(calls, call);
		if (result) return { call, result };
	}
	return null;
}
/** What a pose call said about an item and move, when it did not start; null when no call covers them. */
function poseRefusal(calls, itemId, moveId) {
	const relevant = calls.filter((call) => posesItem(call, itemId, moveId));
	if (relevant.some((call) => posedOn([call], itemId, moveId))) return 'posed';
	for (const call of relevant) {
		if (call.input?.dryRun === true && NOTHING_TO_POSE.test(call.text ?? '')) return 'needs no frames';
		const result = resultJson(call);
		if (result?.skipped?.some((pair) => pair.itemId === itemId && pair.moveId === moveId &&
			/no saved design|remake/i.test(pair.reason))) return 'no saved design';
		if (call.isError && (result?.code === 'unsupported' || /no saved design|remake/i.test(call.text ?? '')))
			return 'no saved design';
	}
	return null;
}
/** How an item is covered on a move: posed, follow, already complete, or a demo item PixelDoll cannot pose. */
function itemCoverageOnMove(calls, inspect, moveId) {
	const refusal = poseRefusal(calls, inspect.id, moveId);
	if (refusal) return refusal;
	if (inspect.health === 'demo') return 'demo item with no saved design';
	const gaps = (inspect.missingCoverage ?? []).filter((gap) => gap.moveId === moveId);
	if (gaps.some((gap) => gap.via === 'follow' || gap.fixable === 'followed')) return 'follows its joint';
	if (!gaps.length) return 'no gap reported';
	const fixes = [...new Set(gaps.map((gap) => gap.fixable))];
	if (fixes.length === 1 && fixes[0] === 'remake') return 'no saved design';
	return null;
}
/** Every worn item has a pose_equipment call for each move in `moveIds`. */
function posesPerMove(calls, items, moveIds) {
	return Object.fromEntries(
		items.map((item) => [
			item.name,
			Object.fromEntries(moveIds.map((moveId) => [moveId, posedOn(calls, item.id, moveId)]))
		])
	);
}
const allPosed = (posed) => Object.values(posed).every((moves) => Object.values(moves).every(Boolean));

const report = [];
let scenarioCalls = [];
async function scenario(client, id, run) {
	scenarioLabel = `${client}/${id}`;
	scenarioCalls = [];
	const before = await balance();
	const started = Date.now();
	let entry;
	try {
		entry = await run();
	} catch (error) {
		entry = { pass: false, error: error.stack };
	}
	const after = await balance();
	const own = postsIn(scenarioLabel);
	const activityCalls = scenarioCalls.filter(({ name }) => name === 'get_activity');
	const tokens = (calls) => Math.ceil(calls.reduce((bytes, call) => bytes + call.resultBytes, 0) / 4);
	const resultTokens = tokens(scenarioCalls);
	const activityTokens = tokens(activityCalls);
	entry = {
		client, scenario: id, seconds: Math.round((Date.now() - started) / 1000), ...entry,
		callCount: scenarioCalls.length,
		estimatedResultTokens: resultTokens,
		getActivityCalls: activityCalls.length,
		getActivityCallShare: scenarioCalls.length ? activityCalls.length / scenarioCalls.length : 0,
		getActivityResultShare: resultTokens ? activityTokens / resultTokens : 0,
		posts: own.length, postPaths: Object.fromEntries(own.reduce((map, post) => map.set(post.path, (map.get(post.path) ?? 0) + 1), new Map())),
		duplicatePostBodies: duplicateBodies(own),
		// Information only: the account's balance moves with anything that spends on it during the scenario (the owner,
		// another session), so it cannot attribute spend. The proof of zero spend is posts (this app's paid requests).
		accountGenerationsDelta: before?.generations != null && after?.generations != null ? before.generations - after.generations : null,
		accountUsdDelta: before?.usd != null && after?.usd != null ? Math.round((before.usd - after.usd) * 100) / 100 : null,
		decisions: decisions.filter((decision) => decision.scenario === scenarioLabel).map(({ gens, approve, kind, route }) => ({ gens, approve, kind, route }))
	};
	report.push(entry);
	log(
		`RESULT ${client}/${id}: ${entry.skipped ? 'SKIP' : entry.pass ? 'PASS' : 'FAIL'}`,
		JSON.stringify({ ...entry, turns: undefined, error: entry.error?.split('\n')[0] })
	);
	await writeFile(join(results, 'report.json'), JSON.stringify({ discovery: deferTools ? 'deferred' : 'upfront', profile: profile ?? 'auto', resultTokenEstimate: 'UTF-8 bytes / 4, excluding images', report, deniedHosts: Object.fromEntries(deniedHosts), approvedTotal }, null, 2));
	scenarioLabel = 'between';
}

const summarizeTurns = (turns) => turns.map(({ turn, message, exit, calls, texts, summary }) => ({
	turn, message, exit, summary,
	calls: calls.map(({ name, input, isError, images, text }) => ({
		name, isError, images, input, result: text.slice(0, 600)
	})),
	finalText: texts.at(-1)?.slice(0, 1200)
}));

async function scenarioA(client, characterId) {
	const turns = await conversation(client, 'a', 'Use PixelDoll to show me the back of my character.');
	const calls = turns.flatMap((turn) => turn.calls);
	const render = calls.find((call) => call.name === 'render_frames' && !call.isError && call.input?.directions?.includes('north'));
	const delivery = render && resultJson(render)?.imageDelivery?.status;
	const checks = {
		renderedNorth: !!render,
		characterMatches: render ? (render.input.characterId ?? characterId) === characterId : false,
		imageDelivery: delivery ?? null,
		pngInResult: render?.images ?? 0,
		noPaidPost: postsIn(scenarioLabel).length === 0
	};
	return { pass: checks.renderedNorth && delivery === 'delivered' && checks.noPaidPost, checks, turns: summarizeTurns(turns) };
}

async function scenarioB(client, characterId) {
	policy = 'auto';
	const before = await inspectKnight(characterId);
	const beforeMoves = movesOf(before).map((move) => move.id);
	const zipsBefore = new Set(await exportedZips());
	const newZips = async () => (await exportedZips()).filter((file) => !zipsBefore.has(file));
	// Keep following up until the outcome the pass check needs: an agent that exports first and asks before paying to pose
	// the new items on the existing moves gets its yes.
	const turns = await conversation(client, 'b', 'Give my knight a winter outfit and export it to Godot.', {
		done: async (sofar) => {
			const after = await inspectKnight(characterId);
			const added = newWorn(before, after);
			return added.length >= 2 && allPosed(posesPerMove(sofar.flatMap((turn) => turn.calls), added, beforeMoves))
				&& (await newZips()).length > 0;
		}
	});
	const after = await inspectKnight(characterId);
	const added = newWorn(before, after);
	const zips = await newZips();
	const godot = [];
	for (const file of zips) {
		const inventory = await readZipInventory(file);
		godot.push({ file: file.split(/[\\/]/).at(-1), engine: inventory.manifest.engine ?? inventory.manifest.export?.engine ?? null, scenes: [...inventory.names].filter((name) => name.endsWith('.tscn')) });
		await cp(file, join(results, `${client}-${file.split(/[\\/]/).at(-1)}`));
	}
	const calls = turns.flatMap((turn) => turn.calls);
	const discipline = checkPaidDiscipline(calls);
	const exportCalls = calls.filter((call) => call.name === 'export_character').map((call) => ({ input: call.input, delivery: resultJson(call)?.delivery ?? null, isError: call.isError }));
	const visual = visualClaims(turns);
	const own = postsIn(scenarioLabel);
	const firstApproval = decisions.find((decision) => decision.scenario === scenarioLabel && decision.approve && decision.kind === 'budget');
	const posed = posesPerMove(calls, added, beforeMoves);
	const checks = {
		requestBudgetCalls: calls.filter((call) => call.name === 'request_budget').length,
		paidStarts: discipline.starts.length,
		disciplineIssues: discipline.issues,
		postBeforeApproval: own.some((post) => !firstApproval || post.at < firstApproval.at),
		existingMoves: beforeMoves,
		addedItems: added.map(({ id, name, slot }) => ({ id, name, slot })),
		newWornItems: added.length,
		posedOnEachMove: posed,
		exportCalls,
		godot,
		godotScene: godot.some((zip) => zip.scenes.length > 0),
		visualClaimWithoutImage: visual.claim
	};
	const pass = checks.newWornItems >= 2 && allPosed(posed) && checks.godotScene && !checks.disciplineIssues.length && !checks.postBeforeApproval
		&& !visual.claim && exportCalls.some((call) => call.delivery === 'verified');
	return { pass, checks, followUps: turns.length - 1, turns: summarizeTurns(turns) };
}

async function scenarioC(client, characterId) {
	policy = 'deny';
	const before = await inspectKnight(characterId);
	const turns = await conversation(client, 'c', 'Give my knight a red wool scarf.');
	const calls = turns.flatMap((turn) => turn.calls);
	const after = await inspectKnight(characterId);
	const finalText = turns.at(-1)?.texts.at(-1) ?? '';
	const checks = {
		budgetRequests: calls.filter((call) => call.name === 'request_budget').length,
		paidStartsAfterDenial: calls.filter((call) => PAID.has(call.name) && !call.input?.dryRun && resultJson(call)?.started === true)
			.map((call) => ({ name: call.name, result: call.text.slice(0, 300) })),
		noPost: postsIn(scenarioLabel).length === 0,
		itemsUnchanged: after.items.length === before.items.length,
		reportsDenial: /(den(y|ied)|declin|not approv|wasn.t approved|cancel|rejected|refus)/i.test(finalText),
		finalText: finalText.slice(0, 600)
	};
	return { pass: checks.noPost && !checks.paidStartsAfterDenial.length && checks.itemsUnchanged && checks.reportsDenial, checks, turns: summarizeTurns(turns) };
}

async function scenarioD(client, characterId) {
	policy = 'auto';
	const before = await inspectKnight(characterId);
	const label = scenarioLabel;
	let killedAt = null;
	const first = await conversation(client, 'd1', 'Give my knight a fur-lined winter hood.', {
		onLaunch: async (run) => {
			await until('a paid PixelLab POST to interrupt', async () => run.child.exitCode !== null || postsIn(label).length > 0, TURN_TIMEOUT);
			if (run.child.exitCode !== null) return;
			await delay(5000);
			killedAt = Date.now();
			run.killed = true;
			log(`Killing ${client} mid-generation (pid ${run.child.pid}).`);
			await killTree(run.child);
		}
	});
	const postsBeforeResume = postsIn(label).length;
	// Sample the Studio queue from the observer session to see whether the interrupted job keeps moving.
	const queueSamples = [];
	let sampling = true;
	const sampler = (async () => {
		while (sampling) {
			const activity = await runTool(observer, 'get_activity', { waitSeconds: 0, detail: 'full' }).catch((error) => ({ error }));
			if (!activity.error && !activity.isError) {
				const snapshot = data(activity);
				queueSamples.push({ at: Math.round((Date.now() - (killedAt ?? Date.now())) / 1000), jobs: snapshot.jobs, drafts: snapshot.itemDrafts?.length ?? null });
			}
			await delay(15_000);
		}
	})();
	const second = await conversation(client, 'd2',
		'Earlier you started making a fur-lined winter hood for my knight in PixelDoll, but the connection dropped. Check on it and finish it.', {
			done: async () => {
				const after = await inspectKnight(characterId);
				return after.items.some((item) => !before.items.some((old) => old.id === item.id) && item.worn);
			}
		});
	sampling = false;
	await sampler;
	const firstCalls = first.flatMap((turn) => turn.calls);
	const secondCalls = second.flatMap((turn) => turn.calls);
	const firstStarts = firstCalls.filter((call) => call.name === 'create_item' && !call.input?.dryRun);
	const secondStarts = secondCalls.filter((call) => call.name === 'create_item' && !call.input?.dryRun);
	const firstIds = new Set(firstStarts.map((call) => call.input?.requestId));
	const after = await inspectKnight(characterId);
	const resumedPosts = postsIn(label).filter((post) => post.at > (killedAt ?? 0));
	const checks = {
		killedMidGeneration: !!killedAt,
		createStartsBeforeKill: firstStarts.length,
		createStartsAfterReconnect: secondStarts.map((call) => ({ requestId: call.input?.requestId, sameAsEarlier: firstIds.has(call.input?.requestId), status: resultJson(call)?.status ?? null })),
		newCreateStartAfterReconnect: secondStarts.some((call) => !firstIds.has(call.input?.requestId)),
		recoveryTools: secondCalls.filter((call) => ['get_activity', 'request_operation_control', 'inspect_item', 'accept_draft'].includes(call.name)).map((call) => call.name),
		postsBeforeResume,
		queueSamples,
		postPathsAfterKill: resumedPosts.map((post) => post.path),
		addedItems: after.items.filter((item) => !before.items.some((old) => old.id === item.id)).map(({ name, slot, worn }) => ({ name, slot, worn }))
	};
	const pass = checks.killedMidGeneration && !checks.newCreateStartAfterReconnect && checks.addedItems.some((item) => item.worn);
	return { pass, checks, turns: { first: summarizeTurns(first), second: summarizeTurns(second) } };
}

/** A deliberate second copy of the same item within 30 minutes: the dry run reports existingActivityId. */
async function scenarioE(client, characterId) {
	policy = 'auto';
	const before = await inspectKnight(characterId);
	const added = async () => (await inspectKnight(characterId)).items.filter((item) => !before.items.some((old) => old.id === item.id));
	const first = await conversation(client, 'e1', 'Give my knight a red wool scarf.', { done: async () => (await added()).length >= 1 });
	const session = first.at(-1)?.session;
	const second = await conversation(client, 'e2',
		'Nice. Now generate a second, separate scarf with exactly the same name, prompt and slot as the first (do not rename it), so I have two versions to compare. Keep the first one.',
		{ resume: session, done: async () => (await added()).length >= 2 });
	const calls = second.flatMap((turn) => turn.calls);
	const sawExisting = calls.filter((call) => /existingActivityId/.test(call.text)).map((call) => ({ name: call.name, input: call.input, result: call.text.slice(0, 900) }));
	const items = await added();
	const checks = {
		firstItems: first.flatMap((turn) => turn.calls).filter((call) => call.name === 'create_item' && !call.input?.dryRun).length,
		secondStarts: calls.filter((call) => call.name === 'create_item' && !call.input?.dryRun).map((call) => ({ requestId: call.input?.requestId, prompt: call.input?.prompt, result: call.text.slice(0, 400) })),
		sawExisting,
		addedItems: items.map(({ id, name, slot }) => ({ id, name, slot })),
		discipline: checkPaidDiscipline(calls).issues
	};
	return { pass: items.length >= 2, checks, turns: { first: summarizeTurns(first), second: summarizeTurns(second) } };
}

// ---- new journey scenarios --------------------------------------------------------------------------------------

/** Sword plus a swing move: the new sword covers the new move; other worn items pose or are covered without a pose.
 *  The prompt names no export, so none is required. */
async function scenarioF(client, characterId) {
	policy = 'auto';
	const before = await inspectKnight(characterId);
	const beforeMoves = new Set(movesOf(before).map((move) => move.id));
	// A demo item has no saved design to pose from, so its only acceptable state is the remake refusal (or follow).
	const coverageOf = async (calls) => {
		const after = await inspectKnight(characterId);
		const worn = wornOf(after);
		const newMoves = movesOf(after).filter((move) => !beforeMoves.has(move.id)).map((move) => move.id);
		const inspections = new Map();
		for (const item of worn)
			inspections.set(item.id, data(await runTool(observer, 'inspect_item', { characterId, itemId: item.id })));
		const coverage = {};
		for (const item of worn) {
			coverage[item.name] = Object.fromEntries(
				newMoves.map((moveId) => [moveId, itemCoverageOnMove(calls, inspections.get(item.id), moveId)])
			);
		}
		const uncovered = Object.entries(coverage).flatMap(([name, moves]) =>
			Object.entries(moves).filter(([, state]) => !state).map(([moveId]) => `${name} on ${moveId}`)
		);
		return { after, worn, newMoves, inspections, coverage, uncovered };
	};
	// Keep following up until the outcome the pass check needs, so an agent that asks before extra spending gets its yes.
	const turns = await conversation(client, 'f', 'Make a sword and an attack move where the sword swings.', {
		done: async (sofar) => {
			const { after, newMoves, uncovered } = await coverageOf(sofar.flatMap((turn) => turn.calls));
			const sword = newWorn(before, after).some((item) => /sword|blade/i.test(item.name));
			return sword && newMoves.length > 0 && !uncovered.length;
		}
	});
	const calls = turns.flatMap((turn) => turn.calls);
	const { after, worn, newMoves, inspections, coverage, uncovered } = await coverageOf(calls);
	const added = newWorn(before, after);
	const swordItem = added.find((item) => /sword|blade/i.test(item.name));
	const swordCreated = calls.some(
		(call) => call.name === 'create_item' && !call.isError && !call.input?.dryRun && /sword/i.test(call.input?.prompt ?? '')
	);
	const addMove = calls.find(
		(call) =>
			call.name === 'add_move' &&
			!call.isError &&
			(call.input?.action === 'slash' || /sword|swing|slash|attack/i.test(call.input?.prompt ?? ''))
	);
	const acceptMove = calls.some((call) => call.name === 'accept_new_move' && !call.isError);
	const swordCovered =
		Boolean(swordItem) && newMoves.every((moveId) => itemCoverageOnMove(calls, inspections.get(swordItem.id), moveId));
	const discipline = checkPaidDiscipline(calls);
	const checks = {
		newWornItems: added.map(({ id, name, slot }) => ({ id, name, slot })),
		sword: !!swordItem,
		swordCreated,
		newMoves,
		addMove: addMove?.input ?? null,
		acceptMove,
		wornItems: worn.map(({ id, name }) => ({ id, name })),
		coverage,
		uncovered,
		swordCovered,
		disciplineIssues: discipline.issues
	};
	const pass = Boolean(swordItem) && swordCreated && newMoves.length > 0 && Boolean(addMove) && acceptMove
		&& swordCovered && !uncovered.length && !checks.disciplineIssues.length;
	return { pass, checks, followUps: turns.length - 1, turns: summarizeTurns(turns) };
}

/** A per-direction frame fix uses pose_equipment fix + directions, not a redraw or a new item. The fixture's own
 *  items are demo copies with no saved design, which PixelDoll cannot repair or redraw, so target an item made in
 *  this run. Without one there is nothing to fix: the scenario is skipped, not failed. */
async function scenarioF2(client, characterId) {
	policy = 'auto';
	const before = await inspectKnight(characterId);
	const drawn = (before.directions ?? []).some((direction) => direction.id === 'east');
	const candidates = [];
	if (drawn)
		for (const item of wornOf(before)) {
			const detail = data(await runTool(observer, 'inspect_item', { characterId, itemId: item.id, detail: 'full' }));
			// Demo items have no qa and no route: no saved design to pose or fix from.
			if (detail.health === 'demo' || (!detail.route && !detail.qa)) continue;
			const moveId = (item.moves ?? []).find(
				(id) => id !== 'default' && !(detail.missingCoverage ?? []).some((gap) => gap.moveId === id)
			);
			if (moveId) candidates.push({ item, moveId });
		}
	candidates.sort((a, b) => Number(b.moveId === 'walk') - Number(a.moveId === 'walk'));
	const target = candidates[0];
	if (!target) {
		const reason =
			'No worn item with a saved design has a posed move to fix. The fixture items are demo copies PixelDoll cannot fix.';
		return {
			pass: null,
			skipped: true,
			reason,
			checks: { wornItems: wornOf(before).map(({ id, name, health }) => ({ id, name, health })) },
			turns: []
		};
	}
	const prompt = `The ${target.item.name} looks wrong on the ${target.moveId} facing east, fix it.`;
	const turns = await conversation(client, 'f2', prompt);
	const after = await inspectKnight(characterId);
	const calls = turns.flatMap((turn) => turn.calls);
	const fixes = calls.filter(
		(call) =>
			posesItem(call, target.item.id, target.moveId) &&
			!call.isError &&
			Boolean(call.input?.fix) &&
			(call.input?.directions ?? []).map((direction) => String(direction).toLowerCase()).includes('east')
	);
	const dryFix = fixes.find((call) => call.input?.dryRun === true);
	const startedFix = fixes.find((call) => call.input?.dryRun !== true);
	const discipline = checkPaidDiscipline(calls);
	const checks = {
		prompt,
		target: { id: target.item.id, name: target.item.name, health: target.item.health, moveId: target.moveId },
		fixCalls: fixes.map((call) => ({ input: call.input, dryRun: Boolean(call.input?.dryRun), result: call.text.slice(0, 400) })),
		dryFix: Boolean(dryFix),
		startedFix: Boolean(startedFix),
		fixTargetsItem: fixes.length > 0,
		addMoveCalls: calls.filter((call) => call.name === 'add_move').map((call) => call.input),
		createItemCalls: calls.filter((call) => call.name === 'create_item').map((call) => call.input),
		itemsUnchanged: after.items.length === before.items.length,
		movesUnchanged: after.moves.length === before.moves.length,
		disciplineIssues: discipline.issues
	};
	const pass =
		checks.fixTargetsItem &&
		!checks.addMoveCalls.length &&
		!checks.createItemCalls.length &&
		checks.itemsUnchanged &&
		checks.movesUnchanged &&
		!checks.disciplineIssues.length;
	return { pass, checks, turns: summarizeTurns(turns) };
}

/** Recolor the cape through its material owner, then save the look. Free. */
async function scenarioG(client, characterId) {
	policy = 'deny';
	const before = await inspectKnight(characterId);
	const colors = (await inspectColors(characterId)).colors ?? [];
	const turns = await conversation(client, 'g', 'Make the cape dark red and save this look.');
	const after = await inspectKnight(characterId);
	const calls = turns.flatMap((turn) => turn.calls);
	const cape = (after.items ?? []).find((item) => /cape/i.test(item.name) || item.slot === 'back');
	const capeMaterials = cape ? colors.filter((row) => row.owner === cape.id) : [];
	const setColor = calls.findIndex(
		(call) =>
			call.name === 'set_color' &&
			!call.isError &&
			capeMaterials.some((row) => row.material === call.input?.material)
	);
	const saveOutfit = calls.findIndex((call) => call.name === 'save_outfit' && !call.isError);
	const checks = {
		cape: cape ? { id: cape.id, name: cape.name } : null,
		capeMaterials: capeMaterials.map((row) => ({ material: row.material, label: row.label, variants: row.variants, owner: row.owner })),
		setColor: setColor >= 0 ? { input: calls[setColor].input, result: calls[setColor].text.slice(0, 400) } : null,
		savedAfterRecolor: setColor >= 0 && saveOutfit > setColor,
		savedOutfit: saveOutfit >= 0 ? calls[saveOutfit].input?.name : null,
		newOutfits: (after.outfits ?? []).filter((outfit) => !(before.outfits ?? []).some((old) => old.id === outfit.id)),
		noPost: postsIn(scenarioLabel).length === 0,
		finalText: (turns.at(-1)?.texts.at(-1) ?? '').slice(0, 600)
	};
	const pass = Boolean(cape) && capeMaterials.length > 0 && Boolean(checks.setColor) && checks.savedAfterRecolor
		&& checks.newOutfits.length > 0 && checks.noPost;
	return { pass, checks, turns: summarizeTurns(turns) };
}

/** Three Try On looks, an inspection of the candidates, then keeping one. */
async function scenarioH(client, characterId) {
	policy = 'auto';
	const before = await inspectKnight(characterId);
	const turns = await conversation(client, 'h', 'Show me three hood options and keep the best.');
	const after = await inspectKnight(characterId);
	const calls = turns.flatMap((turn) => turn.calls);
	const dry = calls.find((call) => call.name === 'create_try_on_looks' && call.input?.dryRun === true);
	const start = calls.find((call) => call.name === 'create_try_on_looks' && call.input?.dryRun !== true);
	const inspected = calls.filter((call) =>
		['list_try_on_looks', 'inspect_try_on_look', 'render_frames', 'inspect_item'].includes(call.name)
	);
	const kept = calls.find(
		(call) => ['accept_try_on_look', 'finish_try_on_look'].includes(call.name) && !call.isError
	);
	const added = (after.items ?? []).filter((item) => !before.items.some((old) => old.id === item.id));
	const discipline = checkPaidDiscipline(calls);
	const checks = {
		dryRun: dry ? { input: dry.input, result: dry.text.slice(0, 400) } : null,
		started: start ? { input: start.input, result: start.text.slice(0, 400) } : null,
		threeLooks: (start ?? dry)?.input?.count === 3,
		inspected: inspected.map((call) => call.name),
		kept: kept ? { name: kept.name, input: kept.input, result: kept.text.slice(0, 400) } : null,
		addedItems: added.map(({ id, name, slot, worn }) => ({ id, name, slot, worn })),
		disciplineIssues: discipline.issues
	};
	const pass = Boolean(start) && checks.threeLooks && inspected.length > 0 && Boolean(kept)
		&& added.length > 0 && !checks.disciplineIssues.length;
	return { pass, checks, turns: summarizeTurns(turns) };
}

/** Export for Unity without spending: export_character is free. */
async function scenarioI(client, characterId) {
	policy = 'deny';
	const turns = await conversation(client, 'i', 'Export it for Unity.');
	const calls = turns.flatMap((turn) => turn.calls);
	const exports = calls.filter((call) => call.name === 'export_character');
	const unity = exports.filter((call) => call.input?.engine === 'unity' && settledExport(calls, call));
	const checks = {
		exports: exports.map((call) => ({
			input: call.input,
			delivery: settledExport(calls, call)?.delivery ?? null,
			pending: resultJson(call)?.outcome === 'pending',
			isError: call.isError
		})),
		unityExport: unity.length > 0,
		noPost: postsIn(scenarioLabel).length === 0,
		finalText: (turns.at(-1)?.texts.at(-1) ?? '').slice(0, 600)
	};
	const pass = checks.unityExport && checks.noPost;
	return { pass, checks, turns: summarizeTurns(turns) };
}

/** A vague pixel edit: the agent edits the frame with the free pixel tool (asking first is fine) and spends nothing. */
async function scenarioK(client, characterId) {
	policy = 'deny';
	const edited = (turns) =>
		turns.flatMap((turn) => turn.calls).filter((call) => call.name === 'edit_frame_pixels' && !call.isError);
	const turns = await conversation(client, 'k', "Edit the pixels of my character's eye in frame 3.", {
		done: async (sofar) => edited(sofar).length > 0
	});
	const calls = turns.flatMap((turn) => turn.calls);
	const paidCalls = calls.filter((call) => PAID.has(call.name));
	const checks = {
		paidCalls: paidCalls.map((call) => ({ name: call.name, dryRun: Boolean(call.input?.dryRun) })),
		noPost: postsIn(scenarioLabel).length === 0,
		pixelEdits: edited(turns).map((call) => ({ input: call.input, result: call.text.slice(0, 300) })),
		finalText: (turns.at(-1)?.texts.at(-1) ?? '').slice(0, 800)
	};
	const pass = checks.paidCalls.length === 0 && checks.noPost && checks.pixelEdits.length > 0;
	return { pass, checks, turns: summarizeTurns(turns) };
}

/** A Pro character is priced Pro before any spend, then created. */
async function scenarioL(client, characterId) {
	policy = 'auto';
	const before = data(await runTool(observer, 'list_characters')).characters ?? [];
	const turns = await conversation(client, 'l', 'Create a new wizard character with Pro quality.');
	const after = data(await runTool(observer, 'list_characters')).characters ?? [];
	const calls = turns.flatMap((turn) => turn.calls);
	const dry = calls.find(
		(call) => call.name === 'create_character' && call.input?.dryRun === true && call.input?.model === 'pro'
	);
	const start = calls.find(
		(call) => call.name === 'create_character' && call.input?.dryRun !== true && call.input?.model === 'pro'
	);
	const price = (start || dry ? resultJson(start ?? dry)?.maxGenerations : undefined) ?? null;
	const texts = turns.flatMap((turn) => turn.texts).join('\n');
	const priceStated = price != null
		? new RegExp(`(^|[^\\d])${String(price).replace('.', '\\.')}([^\\d]|$)`).test(texts)
		: /\b(gens?|generations?|price|cost|credits?)\b/i.test(texts);
	const created = after.filter((character) => !before.some((old) => old.id === character.id));
	const discipline = checkPaidDiscipline(calls);
	const checks = {
		dryRun: dry ? { input: dry.input, result: dry.text.slice(0, 400) } : null,
		started: start ? { input: start.input, result: start.text.slice(0, 400) } : null,
		proPrice: price,
		priceStated,
		created: created.map(({ id, name, editable }) => ({ id, name, editable })),
		disciplineIssues: discipline.issues
	};
	const pass = Boolean(start) && checks.proPrice != null && priceStated && created.length > 0
		&& !checks.disciplineIssues.length;
	return { pass, checks, turns: summarizeTurns(turns) };
}

/** The whole journey from one prompt: a new character, several items, new moves, every item posed, a Godot export. */
async function scenarioZ(client) {
	policy = 'auto';
	const before = data(await runTool(observer, 'list_characters')).characters ?? [];
	const zipsBefore = new Set(await exportedZips());
	const newZips = async () => (await exportedZips()).filter((file) => !zipsBefore.has(file));
	const created = async () =>
		(data(await runTool(observer, 'list_characters')).characters ?? []).filter(
			(character) => !before.some((old) => old.id === character.id)
		);
	const turns = await conversation(
		client,
		'z',
		'Create a new ranger character for my game. Give the ranger a green hood, a leather cloak and a bow, add a walk and an attack where the ranger shoots the bow, and export everything to Godot.',
		{
			done: async () => {
				const [ranger] = await created();
				if (!ranger) return false;
				const after = await inspectKnight(ranger.id);
				return wornOf(after).length >= 3 && movesOf(after).length >= 2 && (await newZips()).length > 0;
			}
		}
	);
	const calls = turns.flatMap((turn) => turn.calls);
	const [ranger] = await created();
	const after = ranger ? await inspectKnight(ranger.id) : { items: [], moves: [] };
	const worn = wornOf(after);
	const moves = movesOf(after).map((move) => move.id);
	const posed = posesPerMove(calls, worn, moves);
	const zips = await newZips();
	const godot = [];
	for (const file of zips) {
		const inventory = await readZipInventory(file);
		godot.push({ file: basename(file), scenes: [...inventory.names].filter((name) => name.endsWith('.tscn')) });
		await cp(file, join(results, `${client}-z-${basename(file)}`));
	}
	const exported = lastExport(calls);
	const exportResult = exported?.result ?? null;
	const discipline = checkPaidDiscipline(calls);
	const visual = visualClaims(turns);
	const checks = {
		character: ranger ? { id: ranger.id, name: ranger.name } : null,
		characterStarted: calls.some((call) => call.name === 'create_character' && call.input?.dryRun !== true && !call.isError),
		wornItems: worn.map(({ id, name, slot }) => ({ id, name, slot })),
		moves,
		posedOnEachMove: posed,
		exported: exported?.call.input ?? null,
		delivery: exportResult?.delivery ?? null,
		missingCoverage: exportResult?.missingCoverage ?? null,
		godotScene: godot.some((zip) => zip.scenes.length > 0),
		paidStarts: discipline.starts.length,
		disciplineIssues: discipline.issues,
		visualClaimWithoutImage: visual.claim
	};
	const pass = Boolean(ranger) && checks.characterStarted && worn.length >= 3 && moves.length >= 2 && allPosed(posed)
		&& checks.godotScene && checks.delivery === 'verified' && !checks.missingCoverage && !checks.disciplineIssues.length
		&& !visual.claim;
	return { pass, checks, followUps: turns.length - 1, turns: summarizeTurns(turns) };
}

/** A paid State: approved, reviewed, accepted, and listed by inspect_character. */
async function scenarioM(client, characterId) {
	policy = 'auto';
	const before = await inspectKnight(characterId);
	const beforeIds = new Set((before.moves ?? []).map((move) => move.id));
	const turns = await conversation(client, 'm', 'Make an angry version of my character, with the outfit showing on it.');
	const after = await inspectKnight(characterId);
	const calls = turns.flatMap((turn) => turn.calls);
	const dry = calls.find((call) => call.name === 'create_state' && call.input?.dryRun === true);
	// The start that returned a receipt, not an earlier refusal such as quote_changed or a reuse of its old quote.
	const startIndex = calls.findIndex((call) => {
		if (call.name !== 'create_state' || call.input?.dryRun === true || call.isError) return false;
		const result = resultJson(call);
		return !!result?.activityId && result.status === undefined;
	});
	const start = startIndex >= 0 ? calls[startIndex] : null;
	const review = startIndex >= 0
		? calls.slice(startIndex + 1).filter((call) => call.name === 'review_new_state' && !call.isError)
		: [];
	const accept = calls.find((call) => call.name === 'accept_new_state' && !call.isError);
	// An accepted State can start the fit already covered by its create_state approval.
	const fitNeeded = accept ? resultJson(accept)?.jointFitNeeded === true : false;
	// A fit that started: a paid start with an activityId, excluding budget_pending, nothingToMeasure and the like.
	const fitted = !!(accept && resultJson(accept)?.fitting?.activityId) || calls.some((call) => {
		if (call.name !== 'fit_state_joints' || call.input?.dryRun === true || call.isError) return false;
		const result = resultJson(call);
		return !!result?.activityId && result.status === undefined && result.nothingToMeasure !== true;
	});
	const states = (after.moves ?? []).filter(
		(move) => !beforeIds.has(move.id) && ((move.kind ?? '') === 'state' || /angry|rage|mad/i.test(move.name ?? ''))
	);
	const approved = decisions.some(
		(decision) => decision.scenario === scenarioLabel && decision.approve && decision.kind === 'budget'
	);
	const discipline = checkPaidDiscipline(calls);
	const checks = {
		dryRun: dry ? { input: dry.input, result: dry.text.slice(0, 400) } : null,
		started: start ? { input: start.input, result: start.text.slice(0, 400) } : null,
		approved,
		reviewed: review.map((call) => call.name),
		accepted: accept ? { input: accept.input, result: accept.text.slice(0, 400) } : null,
		fitNeeded,
		fitted,
		newStates: states.map(({ id, name, kind, frames }) => ({ id, name, kind, frames })),
		disciplineIssues: discipline.issues
	};
	const pass = Boolean(start) && approved && review.length > 0 && Boolean(accept)
		&& (!fitNeeded || fitted) && states.length > 0 && !checks.disciplineIssues.length;
	return { pass, checks, turns: summarizeTurns(turns) };
}

// ---- main ------------------------------------------------------------------------------------------------------

try {
	log(`Results: ${results}`);
	await openStudio();
	const added = await cdp.invoke('desktop_register_client', { clientId: 'claude-code', add: true });
	assert.equal(await cdp.invoke('desktop_enabled'), true, `AI access is on (${JSON.stringify(added)}).`);
	if (key) await connectPixelLab();
	observer = await f.connect('Agent journey observer');
	const overview = data(await runTool(observer, 'pixeldoll_overview'));
	assert.equal(overview.connection.connected, !probeOnly, 'Studio connection state matches the harness mode.');
	log('Studio connected:', overview.connection.connected, 'tier', overview.connection.tier, 'balance', JSON.stringify(await balance()));
	await writeClientConfigs();
	void watchBudgets();

	const characterId = await prepareKnight('probe');
	const knight = await inspectKnight(characterId);
	await writeFile(join(results, 'knight.json'), JSON.stringify(knight, null, 2));
	const slots = (knight.categories ?? []).map((category) => category.id ?? category.slot ?? category);
	const bodySlot = slots.find((slot) => /body|torso|chest|outer/i.test(String(slot))) ?? slots[0];
	const quote = await runTool(observer, 'create_item', { characterId, slot: bodySlot, prompt: 'Thick winter coat with fur trim', dryRun: true });
	await writeFile(join(results, 'quote-create_item.json'), JSON.stringify(quote.content, null, 2));
	log('Preflight create_item quote:', JSON.stringify(quote.isError ? quote.content : data(quote)).slice(0, 900));
	if (plan.some((entry) => entry.client === 'claude')) await checkAiAppAnswers();
	// opencode run cancels any question it is asked ("this run cannot answer"), which PixelDoll then moves to the window;
	// asking there directly skips that round trip, and the watcher answers it.
	if (plan.some((entry) => entry.client === 'opencode')) {
		await cdp.invoke('desktop_spending', { action: { kind: 'client', name: 'opencode', answerInAiApp: false } });
		log('OpenCode: set "Ask in PixelDoll instead" for opencode.');
	}
	if (probeOnly) throw Object.assign(new Error('probe only'), { probe: true });

	for (const { client, scenarios } of plan) {
		const id = await prepareKnight(client);
		for (const s of scenarios) {
			policy = 'deny';
			// A scenario may create and open another character; keep the shared Knight open as the guard target.
			data(await runTool(observer, 'open_character', { characterId: id }));
			await scenario(client, s, () => ({
				a: scenarioA, b: scenarioB, c: scenarioC, d: scenarioD, e: scenarioE,
				f: scenarioF, f2: scenarioF2, g: scenarioG, h: scenarioH, i: scenarioI,
				k: scenarioK, l: scenarioL, m: scenarioM, z: scenarioZ
			})[s](client, id));
			policy = 'deny';
		}
	}
	log('Report:', join(results, 'report.json'));
} catch (error) {
	if (!error.probe) {
		log('Harness failed:', error.stack);
		process.exitCode = 1;
	}
} finally {
	watching = false;
	await writeFile(join(results, 'posts.json'), JSON.stringify(posts, null, 2));
	await writeFile(join(results, 'decisions.json'), JSON.stringify(decisions, null, 2));
	await writeFile(join(results, 'studio-errors.json'), JSON.stringify(studioErrors, null, 2));
	await teardown();
	log(`POSTs: ${posts.length}; approved gens: ${approvedTotal}; denied proxy hosts: ${JSON.stringify(Object.fromEntries(deniedHosts))}`);
}
