import os from 'node:os';
import { defineConfig } from 'vitest/config';
import { parseCLI } from 'vitest/node';

// A workstation run yields to the desktop and to other work: the test processes inherit the lowered priority.
// A run that was started lower still stays there.
const below = os.constants.priority.PRIORITY_BELOW_NORMAL;
if (!process.env.GITHUB_ACTIONS && os.getPriority() < below) os.setPriority(below);

// A title alone still boots every test file. Let Vitest distinguish files from option values.
if (!process.env.GITHUB_ACTIONS && process.env.npm_lifecycle_event === 'test') {
	const { filter, options } = parseCLI(['vitest', ...process.argv.slice(2)]);
	if (!filter.length && !options.changed) {
		console.error(
			'Choose unit files with npm test -- <file.test.ts> [-t "<title>"]. For the full suite use npm run test:all.'
		);
		process.exit(2);
	}
}

export default defineConfig({
	test: {
		include: ['test/unit/**/*.test.ts', '../services/sync-token/**/*.test.ts'],
		environment: 'node',
		// Keep isolated forks. Node worker threads share Web Locks and BroadcastChannel across test files.
		// Leave half of a small workstation free and cap larger machines at eight local workers.
		maxWorkers: process.env.CI
			? undefined
			: Math.max(1, Math.min(8, Math.floor(os.availableParallelism() / 2))),
		// CI runner speed varies about 1.7x between runs (suite 35-60 s), and the heaviest sweeps take 2.4-2.9 s there, so 10 s
		// keeps that headroom while a real hang still fails fast. A workstation may also be running e2e or another agent's tests:
		// the heaviest export tests then exceeded 5 s (measured), so wait longer there instead of failing on load.
		testTimeout: process.env.CI ? 10_000 : 20_000
	}
});
