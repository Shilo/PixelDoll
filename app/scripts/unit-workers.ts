import { globSync } from 'node:fs';
import { createServer } from 'node:net';
import { availableParallelism } from 'node:os';
import { relative, resolve } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { parseCLI } from 'vitest/node';

// A worker slot is a loopback listener owned by the Vitest process. The OS releases it on exit,
// even if an agent dies. An unrelated listener simply costs one slot. No PID or lock files.
function claim(port: number) {
	return new Promise<boolean>((resolve, reject) => {
		const server = createServer((socket) => socket.destroy());
		server.once('error', (error: NodeJS.ErrnoException) =>
			error.code === 'EADDRINUSE' ? resolve(false) : reject(error)
		);
		server.listen(port, '127.0.0.1', () => {
			server.unref();
			resolve(true);
		});
	});
}

export const capacity = Math.max(1, Math.min(8, Math.floor(availableParallelism() / 2)));

export async function limitUnitWorkers(include: string[]) {
	const { filter, options } = parseCLI(['vitest', ...process.argv.slice(2)]);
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
			'Choose affected unit files with npm test -- <file.test.ts> [-t "<title>"]. For a deliberate broad run use npm run test:all.'
		);
		process.exit(2);
	}
	const limit = String(process.env.VITEST_MAX_WORKERS ?? options.maxWorkers ?? capacity);
	const requested = limit.endsWith('%')
		? Math.floor((availableParallelism() * Number.parseFloat(limit)) / 100)
		: Number(limit);
	const demand = Math.max(
		1,
		Math.min(capacity, files.length, Number.isInteger(requested) ? requested : capacity)
	);
	for (let attempts = 0; ; attempts++) {
		let held = 0;
		for (let i = 0; i < capacity && held < demand; i++) if (await claim(15380 + i)) held++;
		if (held) {
			// Vitest 4 applies this after CLI flags, including --maxWorkers on the local command.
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
