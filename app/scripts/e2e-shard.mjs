// Duration-balanced e2e shards for CI (docs/testing/test-performance.md, "How sharding actually splits the work").
// Playwright's --shard cuts the ordered test list into slices of equal test count, so adjacent heavy tests share a shard.
// This assigns each test to the currently lightest shard, heaviest first, using durations recorded from CI, and writes a
// --test-list file. Every job computes the same plan, checks that the shards cover every test exactly once, and checks
// that Playwright selects exactly the planned tests before anything runs.
//
//   node scripts/e2e-shard.mjs <current>/<total> <list-file>   write one shard's test list (CI)
//   node scripts/e2e-shard.mjs update <ci-log>...              rewrite test/e2e/durations.json from `gh run view <id> --log`
//                                                              files, averaging first-pass successes
//   node scripts/e2e-shard.mjs compare <log> <list-file>       warn about slower tests in one successful CI shard
import { spawnSync } from 'node:child_process';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const DURATIONS = fileURLToPath(new URL('../test/e2e/durations.json', import.meta.url));
const SEP = ' › ';
const BUDGET = 4600; // serial seconds of all browser tests in CI
const NEW_TEST = 15; // seconds

/** One key per test: project, file the test is written in, and its title path, as Playwright prints them. */
const key = (project, file, titles) => [`[${project}]`, file, ...titles].join(SEP);

function listTests(extra = []) {
	const result = spawnSync(
		process.execPath,
		[
			fileURLToPath(new URL('../node_modules/playwright/cli.js', import.meta.url)),
			'test',
			'--list',
			...extra,
			'--reporter=json'
		],
		{ cwd: fileURLToPath(new URL('..', import.meta.url)), encoding: 'utf8', maxBuffer: 1 << 28 }
	);
	if (result.error) throw result.error;
	const report = JSON.parse(result.stdout || '{}');
	if (result.status !== 0)
		throw Error(
			report.errors?.map((e) => e.message).join('\n') ||
				result.stderr ||
				'Playwright could not list tests.'
		);
	const tests = [];
	const walk = (suite, specFile, titles) => {
		for (const spec of suite.specs ?? [])
			for (const t of spec.tests)
				tests.push({
					project: t.projectName,
					specFile,
					titles: [...titles, spec.title],
					key: key(t.projectName, spec.file, [...titles, spec.title])
				});
		for (const child of suite.suites ?? []) walk(child, specFile, [...titles, child.title]);
	};
	for (const file of report.suites) walk(file, file.file, []);
	return tests;
}

function weights(keys) {
	const known = JSON.parse(readFileSync(DURATIONS, 'utf8'));
	for (const [k, v] of Object.entries(known))
		if (typeof v !== 'number' || !(v >= 0))
			throw Error(`durations.json: ${k} is not a duration in seconds`);
	const recorded = keys
		.filter((k) => k in known)
		.map((k) => known[k])
		.sort((a, b) => a - b);
	const fallback = recorded.length ? recorded[Math.floor(recorded.length / 2)] : 1; // a new or renamed test weighs a median test
	const weight = (k) => known[k] ?? fallback;
	return { weight, missing: keys.length - recorded.length };
}

// Ask Playwright itself so path patterns, helper registrations and grep match the real command.
export function estimate(args) {
	const tests = listTests(args);
	// These specs override baseURL or open contexts explicitly on Vite. Mixed and unknown specs need preview.
	const devOnly = tests.every(
		({ project, specFile, titles }) =>
			project === 'browser-selftests' ||
			(specFile === 'studio.spec.ts' && titles[0].startsWith('toast activation ')) ||
			(specFile === 'experience-parity.spec.ts' &&
				['selected cast centering', 'Preview facing lineup'].includes(titles[0])) ||
			(specFile === 'character-creator.spec.ts' && titles[0] === 'creation safety') ||
			[
				'scene-zoom.spec.ts',
				'creator-request-matrix.spec.ts',
				'project-folder.spec.ts',
				'cloud-sync.spec.ts'
			].includes(specFile)
	);
	const keys = tests.map((t) => t.key);
	const { weight } = weights(keys);
	return {
		devOnly,
		count: keys.length,
		seconds: Math.round(keys.reduce((sum, k) => sum + weight(k), 0))
	};
}

function plan(total) {
	const tests = listTests();
	const keys = tests.map((t) => t.key);
	if (new Set(keys).size !== keys.length)
		throw Error('Two tests share a project, file and title path.');
	// Playwright trims each test-list token and splits lines on "›", so such titles cannot be named exactly.
	for (const t of tests)
		if (t.titles.some((title) => !title || title !== title.trim() || /[›\n]/.test(title)))
			throw Error(
				`A title is empty, padded or contains "›" or a newline, so a test list cannot name it: ${t.key}`
			);
	const { weight, missing } = weights(keys);
	const shards = Array.from({ length: total }, () => ({ seconds: 0, keys: [] }));
	for (const k of [...keys].sort((a, b) => weight(b) - weight(a) || (a < b ? -1 : a > b ? 1 : 0))) {
		const lightest = shards.reduce((best, s) => (s.seconds < best.seconds ? s : best));
		lightest.seconds += weight(k);
		lightest.keys.push(k);
	}
	const assigned = shards.flatMap((s) => s.keys);
	if (assigned.length !== keys.length || new Set(assigned).size !== keys.length)
		throw Error('The shard plan does not cover every test exactly once.');
	// A test list loads only the files it names, and some tests are written in helpers that a spec imports, so name every spec.
	const specs = [...new Set(tests.map((t) => key(t.project, t.specFile, ['(load file)'])))];
	return { shards, specs, weight, missing, count: keys.length };
}

function writeShard(arg, out) {
	const [current, total] = arg.split('/').map(Number);
	if (!Number.isInteger(current) || !Number.isInteger(total) || current < 1 || current > total)
		throw Error(`Expected <current>/<total>, got ${arg}`);
	const { shards, specs, weight, missing, count } = plan(total);
	if (current === 1 && missing)
		console.warn(
			`::warning file=app/test/e2e/durations.json::${missing} of ${count} tests use the median weight. Refresh timings from green runs (docs/testing/test-performance.md).`
		);
	const work = Math.round(shards.reduce((sum, shard) => sum + shard.seconds, 0));
	if (current === 1 && work > BUDGET)
		console.warn(
			'::warning file=app/test/e2e/durations.json::Browser tests now total about ' +
				work +
				` serial seconds (budget ${BUDGET} s). Make one of these faster before you add another test:%0A` +
				shards
					.flatMap((s) => s.keys)
					.sort((a, b) => weight(b) - weight(a))
					.slice(0, 10)
					.map((k) => `${weight(k)}s ${k.replaceAll('%', '%25')}`)
					.join('%0A')
		);
	const mine = shards[current - 1];
	if (!mine.keys.length) throw Error(`Shard ${current}/${total} has no tests; use fewer shards.`);
	writeFileSync(out, [...specs, ...mine.keys].join('\n') + '\n');
	const selection = listTests(['--test-list', out]);
	const selected = selection.map((t) => t.key);
	const expected = [...mine.keys].sort();
	if (JSON.stringify([...selected].sort()) !== JSON.stringify(expected))
		throw Error(
			`Playwright selects ${selected.length} tests, the plan has ${expected.length}:\n` +
				[
					...selected.filter((k) => !mine.keys.includes(k)).map((k) => `+ ${k}`),
					...expected.filter((k) => !selected.includes(k)).map((k) => `- ${k}`)
				].join('\n')
		);
	// Every file appears in the load list. Only the resolved tests tell us which browser to install.
	if (process.env.GITHUB_OUTPUT) {
		const shellOnly = !selection.some((t) => t.specFile === 'crash-recovery.spec.ts');
		appendFileSync(process.env.GITHUB_OUTPUT, 'shell_only=' + String(shellOnly) + '\n');
	}
	console.log(
		`Shard ${current}/${total}: ${mine.keys.length} tests, about ${Math.round(mine.seconds)} s ` +
			`(all shards: ${shards.map((s) => Math.round(s.seconds)).join(' ')})`
	);
}

function timings(logs, tests) {
	const runs = {};
	for (const log of logs)
		// `gh run view --log` keeps color codes, either raw or printed as "^[".
		for (const line of readFileSync(log, 'utf8')
			.replace(/(?:\x1b|\^\[)\[[0-9;]*m/g, '')
			.split('\n')) {
			// list reporter: "✓  12 [studio] › test/e2e/file.ts:35:3 › describe › title (13.7s)"; exclude passing retries.
			const m = line.match(
				/✓\s+\d+ \[([^\]]+)\] › (?:test\/e2e\/)?(\S+?):\d+:\d+ › (.*?) \(([\d.]+)(ms|s|m)\)\s*$/
			);
			if (!m || /\(retry #\d+\)$/.test(m[3])) continue;
			const k = key(m[1], m[2], m[3].split(SEP));
			if (tests.has(k)) (runs[k] ??= []).push(m[4] * { ms: 0.001, s: 1, m: 60 }[m[5]]); // 60 s and longer print as "1.5m"
		}
	return runs;
}

function compare(log, list) {
	const tests = new Set(
		readFileSync(list, 'utf8')
			.split(/\r?\n/)
			.filter((line) => line.startsWith('[') && !line.endsWith(SEP + '(load file)'))
	);
	const runs = timings([log], tests);
	const known = JSON.parse(readFileSync(DURATIONS, 'utf8'));
	let actual = 0,
		expected = 0,
		matched = 0;
	const slow = [];
	for (const [name, times] of Object.entries(runs)) {
		if (times.length !== 1) continue;
		if (!(name in known)) {
			if (times[0] > NEW_TEST)
				console.warn(
					`::warning::New browser test takes ${times[0]}s: shorten it (docs/testing/test-performance.md): ${name.replaceAll('%', '%25')}`
				);
			continue;
		}
		const before = known[name],
			now = times[0];
		matched++;
		actual += now;
		expected += before;
		if (now - before > 20 || (now > before * 2 && now - before > 10))
			slow.push({ name, delta: now - before, now, before });
	}
	console.log(
		`First-pass browser timings: ${matched}/${tests.size} matched, ${actual.toFixed(1)}s vs ${expected.toFixed(1)}s recorded.`
	);
	if (!matched || matched < tests.size * 0.8)
		console.warn(
			'::warning::Low browser timing coverage. Check list reporter output and durations.json.'
		);
	if (actual > expected * 1.25 && actual - expected > 30)
		console.warn(
			`::warning::Browser shard took ${Math.round(actual)}s vs ${Math.round(expected)}s for the same tests. Check recent green runs for repeat slowdowns.`
		);
	for (const { name, now, before } of slow.sort((a, b) => b.delta - a.delta).slice(0, 3))
		console.warn(
			`::warning::Browser test took ${now}s vs ${before}s recorded: ${name.replaceAll('%', '%25')}`
		);
}

function update(logs) {
	const tests = new Set(listTests().map((t) => t.key));
	const runs = timings(logs, tests);
	const seconds = Object.fromEntries(
		Object.entries(runs).map(([k, s]) => [
			k,
			Math.round((s.reduce((a, b) => a + b) / s.length) * 10) / 10
		])
	);
	const missing = [...tests].filter((k) => !(k in seconds));
	if (missing.length > tests.size / 2)
		throw Error(
			`Only ${tests.size - missing.length} of ${tests.size} tests have durations in these logs; durations.json is unchanged.`
		);
	writeFileSync(
		DURATIONS,
		JSON.stringify(
			Object.fromEntries(Object.entries(seconds).sort(([a], [b]) => (a < b ? -1 : 1))),
			null,
			'\t'
		) + '\n'
	);
	console.log(
		`Recorded ${Object.keys(seconds).length} of ${tests.size} tests.${missing.length ? ` No duration: ${missing.join('; ')}` : ''}`
	);
}

if (import.meta.main) {
	const [command, arg, ...rest] = process.argv.slice(2);
	if (command === 'update' && arg) update([arg, ...rest]);
	else if (command === 'compare') compare(arg, rest[0]);
	else if (command && arg) writeShard(command, arg);
	else
		throw Error(
			'Usage: node scripts/e2e-shard.mjs <current>/<total> <list-file> | update <ci-log> | compare <log> <list-file>'
		);
}
