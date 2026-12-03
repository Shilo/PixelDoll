import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const windowsSetup = /^PixelDoll_.+_(?:x64-setup|windows_x64_setup)\.exe$/i;
const setupVersion = /^PixelDoll_((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))_(?:x64-setup|windows_x64_setup)\.exe$/;

export function selectBaseline(releases, configuredTag) {
	const published = releases.filter(({ draft, published_at }) => draft === false && published_at);
	const scope = configuredTag ? published.filter(({ tag_name }) => tag_name === configuredTag) : published;
	if (configuredTag) assert.equal(scope.length, 1, 'Configured Windows baseline must be a published release.');

	const candidates = scope.flatMap((release) => {
		const installers = release.assets.filter(({ name }) => windowsSetup.test(name));
		if (configuredTag || installers.length) {
			assert.equal(installers.length, 1, `Expected one Windows x64 setup on ${release.tag_name}.`);
			const [asset] = installers;
			const version = setupVersion.exec(asset.name)?.[1];
			assert(version, `Invalid Windows installer name on ${release.tag_name}.`);
			return [{ tag: release.tag_name, asset, version }];
		}
		return [];
	});
	candidates.sort((a, b) => a.version.localeCompare(b.version, 'en', { numeric: true }));
	const [baseline, next] = candidates;
	if (!baseline) return null;
	assert.notEqual(baseline.version, next?.version, 'Multiple releases have the oldest Windows package version.');
	assert.equal(baseline.asset.state, 'uploaded', 'The baseline installer must be uploaded.');
	assert.match(baseline.asset.digest ?? '', /^sha256:[0-9a-f]{64}$/, 'The baseline installer requires a GitHub SHA-256 digest.');
	return baseline;
}

async function main() {
	const { GITHUB_REPOSITORY, GITHUB_OUTPUT, RUNNER_TEMP, OLDEST_WINDOWS_RELEASE } = process.env;
	const pages = execFileSync('gh', ['api', '--paginate', '--slurp', `repos/${GITHUB_REPOSITORY}/releases?per_page=100`], {
		encoding: 'utf8',
		maxBuffer: 32 * 1024 * 1024
	});
	const baseline = selectBaseline(JSON.parse(pages).flat(), OLDEST_WINDOWS_RELEASE);
	if (!baseline) {
		console.log('No published Windows x64 package. Using the pinned pre-release fixture.');
		await appendFile(GITHUB_OUTPUT, 'source=fixture\nversion=0.1.0\n');
		return;
	}

	const { tag, asset, version } = baseline;
	const installer = join(RUNNER_TEMP, 'pixeldoll-baseline.exe');
	execFileSync('gh', ['release', 'download', '--repo', GITHUB_REPOSITORY, '--pattern', asset.name, '--output', installer, '--', tag], {
		stdio: 'inherit',
		timeout: 120_000
	});
	const bytes = await readFile(installer);
	assert.equal(bytes.length, asset.size);
	const digest = createHash('sha256').update(bytes).digest('hex');
	assert.equal(`sha256:${digest}`, asset.digest, 'Downloaded installer SHA-256 does not match GitHub.');
	await appendFile(GITHUB_OUTPUT, `source=release\nversion=${version}\n`);
	console.log(`Windows baseline ${tag}: ${asset.name} (SHA-256 ${digest}).`);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) await main();
