import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { readPixifulLockRef, setPixifulLockRef } from '../../scripts/pixiful-version.ts';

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
