import assert from 'node:assert/strict';
import { test } from 'node:test';
import { selectBaseline } from './pages-compatibility-baseline.mjs';

const asset = (version) => ({
	name: `PixelDoll_${version}_x64-setup.exe`,
	state: 'uploaded',
	digest: `sha256:${'a'.repeat(64)}`
});
const release = (tag, assets = [], draft = false) => ({
	tag_name: tag,
	assets,
	draft,
	published_at: draft ? null : '2026-12-01T00:00:00Z'
});

test('finds no baseline before publication and honors the published support floor', () => {
	const notes = release('v2.0.0');
	const draft = release('desktop-draft', [asset('0.1.0')], true);
	assert.throws(() => selectBaseline([notes, draft]), /published Windows support floor/);
	const older = release('v1.1.0', [asset('0.2.0')]);
	const newer = release('v1.0.0', [{ ...asset('0.10.0'), name: 'PixelDoll_0.10.0_windows_x64_setup.exe' }]);
	assert.equal(selectBaseline([notes, draft, newer, older], older.tag_name).tag, older.tag_name);
	assert.equal(selectBaseline([notes, draft, newer, older], newer.tag_name).tag, newer.tag_name);
});

test('fails closed for an unpublished, absent, malformed or unverified configured baseline', () => {
	const releases = [
		release('draft', [asset('0.1.0')], true),
		release('notes'),
		release('bad-name', [asset('garbage')]),
		release('no-digest', [{ ...asset('0.2.0'), digest: null }])
	];
	for (const tag of ['draft', 'missing', 'notes', 'bad-name', 'no-digest']) {
		assert.throws(() => selectBaseline(releases, tag), { name: 'AssertionError' });
	}
});
