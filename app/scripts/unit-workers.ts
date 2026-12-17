import { globSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { relative, resolve } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { parseCLI } from 'vitest/node';
import { claim } from './workstation.ts';

export const capacity = Math.max(1, Math.min(8, Math.floor(availableParallelism() / 2)));

export async function limitUnitWorkers(include: string[]) {
	const { filter, options } = parseCLI(['vitest', ...process.argv.slice(2)]);
	// Static parsing can still transform every file. Only filename discovery is cheap without a scope.
	if (process.argv[2] === 'list' && options.filesOnly) return;
	const full = process.env.npm_lifecycle_event === 'test:all';
	// Estimate demand only. Vitest still selects the actual files and reports missing ones.
	// Vitest matches both the raw filter and its path relative to the working directory.
	const patterns = filter.flatMap((f) => {
		const name = f.replaceAll('\\', '/').replace(/:\d+$/, '');
		const path = relative(process.cwd(), resolve(name)).replaceAll('\\', '/');
		return [name.toLowerCase(), path.toLowerCase()];
	});
	const files = globSync(include).filter(
		(file) =>
			!patterns.length || patterns.some((p) => file.replaceAll('\\', '/').toLowerCase().includes(p))
	);
	if (!full && (!filter.length || files.length > Math.max(24, filter.length))) {
		console.error(
			'Name affected unit files with npm test -- <file.test.ts> [-t "<title>"]. ' +
				'A title, --changed or related alone cannot bound collection. Use npx vitest list --filesOnly for discovery or npm run test:all for a broad run.'
		);
		process.exit(2);
	}
	// Vite can reload the config in a live watch process. Its listeners still own the same slots.
	const owner = process as NodeJS.Process & { pixelDollWorkers?: number };
	if (owner.pixelDollWorkers) return;
	const limit = String(process.env.VITEST_MAX_WORKERS ?? options.maxWorkers ?? capacity);
	const requested = limit.endsWith('%')
		? Math.floor((availableParallelism() * Number.parseFloat(limit)) / 100)
		: Number(limit);
	// An interactive watcher can sit idle for hours. Leave slots for one-shot runs.
	const demand = Math.max(
		1,
		Math.min(
			options.run && !options.watch && options.fileParallelism !== false ? capacity : 1,
			files.length,
			Number.isInteger(requested) ? requested : capacity
		)
	);
	for (let attempts = 0; ; attempts++) {
		let held = 0;
		for (let i = 0; i < capacity && held < demand; i++) if (await claim(15380 + i)) held++;
		if (held) {
			// Vitest 4 applies this after CLI flags, including --maxWorkers on the local command.
			owner.pixelDollWorkers = held;
			process.env.VITEST_MAX_WORKERS = String(held);
			if (held < demand)
				console.error(
					`Sharing this workstation, using ${held} of ${demand} requested unit workers.`
				);
			return;
		}
		if (attempts % 30 === 0)
			console.error('Waiting for a free PixelDoll unit worker on this machine.');
		await setTimeout(1000);
	}
}
