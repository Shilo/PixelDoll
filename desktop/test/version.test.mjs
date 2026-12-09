import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { BASELINE, SHIPPED, desktopVersion, formatDesktopVersion, repository } from '../scripts/version.mjs';

test('the first counted commit is 1.0.0, then patch 0-99 and minor 0-9', () => {
	assert.deepEqual(
		[1, 2, 100, 101, 1000, 1001].map(formatDesktopVersion),
		['1.0.0', '1.0.1', '1.0.99', '1.1.0', '1.9.99', '2.0.0']
	);
	for (const count of [0, -1, 1.5, NaN]) assert.throws(() => formatDesktopVersion(count));
});

test('only shipped desktop commits after the baseline count, and a merge never hides one', (t) => {
	const repo = mkdtempSync(join(tmpdir(), 'pixeldoll-desktop-version-'));
	t.after(() => rmSync(repo, { recursive: true, force: true }));
	const git = (...args) =>
		execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false',
			'-c', 'core.hooksPath=no-hooks', ...args], { cwd: repo, encoding: 'utf8' }).trim();
	let n = 0;
	const change = (path) => {
		mkdirSync(dirname(join(repo, path)), { recursive: true });
		writeFileSync(join(repo, path), String(n++));
		git('add', '-A');
		git('commit', '-q', '-m', path);
		return git('rev-parse', 'HEAD');
	};
	git('init', '-q', '-b', 'main');
	change('desktop/before.txt');
	const baseline = change('app/before.txt');
	assert.throws(() => desktopVersion(repo, 'HEAD', baseline), /no desktop commit/);
	change('desktop/src-tauri/main.rs');
	assert.equal(desktopVersion(repo, 'HEAD', baseline), '1.0.0');
	change('app/src/page.ts');
	change('docs/notes.md');
	assert.equal(desktopVersion(repo, 'HEAD', baseline), '1.0.0', 'Site and docs commits do not count.');
	change('desktop/test/mcp.test.mjs');
	change('desktop/mcp/README.md');
	change('desktop/README.md');
	assert.equal(desktopVersion(repo, 'HEAD', baseline), '1.0.0', 'Tests and docs never reach the installer.');
	change('.github/workflows/desktop-release.yml');
	assert.equal(desktopVersion(repo, 'HEAD', baseline), '1.0.0', 'Release orchestration does not change the installer.');
	change('desktop/scripts/build.mjs');
	assert.equal(desktopVersion(repo, 'HEAD', baseline), '1.0.1');
	git('checkout', '-q', '-b', 'side');
	change('desktop/mcp/side.rs');
	git('checkout', '-q', 'main');
	change('desktop/mcp/main.rs');
	git('merge', '-q', '--no-ff', '-m', 'merge', 'side');
	assert.equal(desktopVersion(repo, 'HEAD', baseline), '1.0.3', 'Both sides count once; the merge itself does not.');

	git('checkout', '-q', '--orphan', 'unrelated');
	change('desktop/other.txt');
	assert.throws(() => desktopVersion(repo, 'HEAD', baseline), /does not descend/);
});

test('the installer workflows fetch the full history the count needs', () => {
	for (const workflow of ['desktop.yml', 'desktop-release.yml']) {
		const text = readFileSync(join(repository, '.github/workflows', workflow), 'utf8');
		assert.match(text, /fetch-depth: 0/, workflow);
	}
	assert.match(BASELINE, /^[0-9a-f]{40}$/);
	assert.ok(SHIPPED.includes('desktop/**'));
});

test('this checkout has a desktop version', () => {
	assert.match(desktopVersion(), /^[1-9]\d*\.\d\.\d{1,2}$/);
});
