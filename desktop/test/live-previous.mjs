// Finds the published Windows package that a new one would update, and downloads it for live-install.test.mjs.
//   node test/live-previous.mjs <new installer> <output directory> [url]
// A release names the URL it is about to replace in the feed. Without one, the feed the site serves says what is
// published. The saved path goes to the step output `path`. It stays empty when no lower version is published: when a
// run checks the published version itself, or before the first release, which also sets the output `unpublished`.
import { createHash } from 'node:crypto';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

const FEED = 'https://pixeldoll.app/releases/desktop.json';
const PACKAGE = /^https:\/\/github\.com\/Shilo\/PixelDoll\/releases\/download\/desktop-v(\d+\.\d+\.\d+)\/(PixelDoll_\1_x64-setup\.exe)$/;

const [candidate, directory, named] = process.argv.slice(2);
const newVersion = /^PixelDoll_(\d+\.\d+\.\d+)_x64-setup\.exe$/.exec(basename(candidate ?? ''))?.[1];
if (!newVersion || !directory) throw new Error('Usage: live-previous.mjs <new installer> <output directory> [url]');

/** The bytes at `url`, or undefined when nothing is there. */
async function get(url) {
	const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(120_000) });
	if (response.status === 404) return undefined;
	if (!response.ok) throw new Error(`${url}: ${response.status}`);
	return Buffer.from(await response.arrayBuffer());
}

async function previous() {
	let url = named;
	if (!url) {
		const feed = await get(FEED);
		url = feed && JSON.parse(feed.toString()).platforms?.['windows-x86_64']?.url;
		if (!url) return { unpublished: true, reason: 'Nothing is published yet.' };
	}
	const [, version, name] = PACKAGE.exec(url) ?? [];
	if (!version) throw new Error(`${url} is not a published PixelDoll installer.`);
	if (version.localeCompare(newVersion, 'en', { numeric: true }) >= 0) {
		// A release always replaces a lower version. Other runs may check the published version itself.
		if (named) throw new Error(`${version} is published, so ${newVersion} cannot update it.`);
		return { reason: `${version} is published and this package is ${newVersion}, so there is no update to check.` };
	}
	const bytes = await get(url);
	const sums = await get(url.replace(/[^/]+$/, 'SHA256SUMS'));
	if (!bytes || !sums) throw new Error(`${url} or its SHA256SUMS is missing.`);
	const digest = createHash('sha256').update(bytes).digest('hex');
	if (!sums.toString().split('\n').includes(`${digest}  ${name}`))
		throw new Error(`${name} does not match the SHA256SUMS of its release.`);
	mkdirSync(directory, { recursive: true });
	const path = resolve(join(directory, name));
	writeFileSync(path, bytes);
	return { path, reason: `Updating from ${version} (${digest}) to ${newVersion}.` };
}

const { path = '', unpublished = false, reason } = await previous();
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `path=${path}\nunpublished=${unpublished}\n`);
console.log(reason);
