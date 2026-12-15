import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, test } from 'vitest';
import {
	busyDependency,
	readPixifulLockRef,
	setPixifulLockRef
} from '../../scripts/pixiful-version.ts';

const lock = readFileSync(new URL('../../package-lock.json', import.meta.url), 'utf8');
const sha = '24e0eb38ba8371085b7a670ed5342d24397ba9d9';

test('the committed lock follows Pixiful main instead of a commit', () => {
	expect(readPixifulLockRef(lock)).toBe('main');
});

test('an install pin restores to main and drops the commit integrity', () => {
	const pinned = setPixifulLockRef(lock, sha).replace(
		`pixiful.git#${sha}",`,
		`pixiful.git#${sha}",\n\t\t\t"integrity": "sha512-x",`
	);
	expect(readPixifulLockRef(pinned)).toBe(sha);
	expect(setPixifulLockRef(pinned, 'main')).toBe(lock);
});

test.runIf(process.platform === 'win32')(
	'a reinstall stops before npm ci while another process has a dependency binary loaded',
	async () => {
		const modules = mkdtempSync(join(tmpdir(), 'pixeldoll-busy-'));
		const binary = join(modules, 'binding', 'native.node');
		mkdirSync(dirname(binary));
		copyFileSync(
			new URL(
				'../../node_modules/@rolldown/binding-win32-x64-msvc/rolldown-binding.win32-x64-msvc.node',
				import.meta.url
			),
			binary
		);
		expect(busyDependency(modules)).toBeUndefined();
		const holder = spawn(
			process.execPath,
			[
				'-e',
				'require(process.argv[1]); console.log("loaded"); setInterval(() => {}, 1000);',
				binary
			],
			{ stdio: ['ignore', 'pipe', 'inherit'] }
		);
		try {
			await new Promise((loaded, failed) => {
				holder.stdout.once('data', loaded);
				holder.once('exit', failed);
			});
			expect(busyDependency(modules)).toBe(binary);
		} finally {
			holder.kill();
			await once(holder, 'exit');
		}
		expect(busyDependency(modules)).toBeUndefined();
		rmSync(modules, { recursive: true, force: true });
	}
);
