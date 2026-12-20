import { spawnSync } from 'node:child_process';
import { setTimeout } from 'node:timers/promises';
import { claim } from './workstation.ts';

if (!process.env.GITHUB_ACTIONS) {
	// The type checkers and formatter write incremental caches. Keep other checkouts' cold
	// checks from piling up, without blocking a small Vitest or browser run.
	for (let attempts = 0; !(await claim(15388)); attempts++) {
		if (attempts >= 900)
			throw new Error(
				'Static check did not start within 15 minutes. Inspect the listener on port 15388.'
			);
		if (attempts % 30 === 0)
			console.error(`Waiting ${attempts} s for the static check slot on 127.0.0.1:15388.`);
		await setTimeout(1000);
	}
}
await import('./check-cache.mjs');
const testsOnly = !process.env.GITHUB_ACTIONS && process.argv[2] === '--tests';
const steps = [
	...(testsOnly
		? []
		: ['svelte-check --tsconfig ./tsconfig.app.json --incremental', 'tsc -p tsconfig.node.json']),
	'tsc -p tsconfig.test.json',
	...(testsOnly ? [] : ['npm run check:locales', 'node scripts/sync-mcp-reference.mjs --check']),
	testsOnly ? 'prettier --check --cache test/' : 'prettier --check --cache .'
];
const result = spawnSync(steps.join(' && '), { shell: true, stdio: 'inherit' });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
