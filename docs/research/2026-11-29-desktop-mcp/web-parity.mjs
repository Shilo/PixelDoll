import { deepStrictEqual } from 'node:assert';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';
import { gzipSync } from 'node:zlib';

const [command, directory, snapshotPath] = process.argv.slice(2);
if (!['capture', 'compare'].includes(command) || !directory || !snapshotPath)
	throw new Error('Usage: node web-parity.mjs capture|compare <web dist> <snapshot.json>');

const root = resolve(directory);
const read = (path) => readFileSync(resolve(root, path), 'utf8');
const inventorySource = /^const FILES = (.*);$/m.exec(read('sw.js'));
if (!inventorySource) throw new Error('No PWA file inventory in sw.js');

const snapshot = {
	release: JSON.parse(read('release.json')),
	startup: Array.from(read('index.html').matchAll(/(?:src|href)="([^"]+)"/g), (match) => match[1]),
	inventory: JSON.parse(inventorySource[1]),
	files: readdirSync(root, { recursive: true, withFileTypes: true })
		.filter((entry) => entry.isFile())
		.map((entry) => {
			const absolute = resolve(entry.parentPath, entry.name);
			const bytes = readFileSync(absolute);
			return {
				path: relative(root, absolute).split(sep).join('/'),
				bytes: bytes.length,
				gzip: gzipSync(bytes).length,
				sha256: createHash('sha256').update(bytes).digest('hex')
			};
		})
		.sort((a, b) => a.path.localeCompare(b.path))
};

const size = (files, member) => files.reduce((total, file) => total + file[member], 0);
const counts = (build) => ({
	files: build.files.length,
	bytes: size(build.files, 'bytes'),
	gzip: size(build.files, 'gzip'),
	required: build.inventory.filter((file) => !file.optional).length,
	optional: build.inventory.filter((file) => file.optional).length
});

if (command === 'capture') {
	writeFileSync(snapshotPath, JSON.stringify(snapshot, null, 2) + '\n');
	console.log(counts(snapshot));
} else {
	const baseline = JSON.parse(readFileSync(snapshotPath, 'utf8'));
	// Release metadata affects the PWA's public query strings and Vite content hashes on every build.
	const stablePath = (path) =>
		path
			.replace(/\?pd-build=[^ ]*$/, '')
			.replace(/^((?:\.\/)?assets\/.*)-[\w-]{8}(?=\.[^.]+$)/, '$1');
	const inventory = (build) =>
		build.inventory
			.map(({ path, optional, locale }) => JSON.stringify([stablePath(path), !!optional, locale]))
			.sort();
	const sizes = (build) =>
		build.files.map(({ path, bytes }) => JSON.stringify([stablePath(path), bytes])).sort();
	deepStrictEqual(snapshot.startup.map(stablePath), baseline.startup.map(stablePath), 'Startup references');
	deepStrictEqual(inventory(snapshot), inventory(baseline), 'Required and optional PWA inventory');
	deepStrictEqual(sizes(snapshot), sizes(baseline), 'Web file paths and raw sizes');
	// Check bytes where both builds emitted the same filename. Release metadata and its references are
	// intentionally build-scoped. Their dependent chunks can move to a new content-hashed filename.
	const generated = new Set(['index.html', 'manifest.webmanifest', 'release.json', 'sw.js']);
	const original = new Map(baseline.files.map(({ path, sha256 }) => [path, sha256]));
	const checked = snapshot.files.filter(({ path }) => !generated.has(path) && original.get(path));
	for (const { path, sha256 } of checked) deepStrictEqual(sha256, original.get(path), path);
	console.log({ before: counts(baseline), after: counts(snapshot), byteIdentical: checked.length });
}
