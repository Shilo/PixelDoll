import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const windowsSetup = /^PixelDoll_.+_(?:x64-setup|windows_x64_setup)\.exe$/i;
const setupVersion = /^PixelDoll_((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))_(?:x64-setup|windows_x64_setup)\.exe$/;

export function selectBaseline(releases, configuredTag) {
	assert(configuredTag, 'Configure the published Windows support floor.');
	const published = releases.filter(({ draft, published_at }) => draft === false && published_at);
	const scope = published.filter(({ tag_name }) => tag_name === configuredTag);
	assert.equal(scope.length, 1, 'Configured Windows baseline must be a published release.');
	const [release] = scope;
	const installers = release.assets.filter(({ name }) => windowsSetup.test(name));
	assert.equal(installers.length, 1, `Expected one Windows x64 setup on ${release.tag_name}.`);
	const [asset] = installers;
	const version = setupVersion.exec(asset.name)?.[1];
	assert(version, `Invalid Windows installer name on ${release.tag_name}.`);
	assert.equal(asset.state, 'uploaded', 'The baseline installer must be uploaded.');
	assert.match(asset.digest ?? '', /^sha256:[0-9a-f]{64}$/, 'The baseline installer requires a GitHub SHA-256 digest.');
	return { tag: release.tag_name, asset, version };
}

async function main() {
	const { GITHUB_REPOSITORY, GITHUB_OUTPUT, RUNNER_TEMP, OLDEST_WINDOWS_RELEASE } = process.env;
	assert(OLDEST_WINDOWS_RELEASE, 'Configure the published Windows support floor.');
	const release = execFileSync('gh', ['api', `repos/${GITHUB_REPOSITORY}/releases/tags/${encodeURIComponent(OLDEST_WINDOWS_RELEASE)}`], {
		encoding: 'utf8',
		maxBuffer: 32 * 1024 * 1024
	});
	const baseline = selectBaseline([JSON.parse(release)], OLDEST_WINDOWS_RELEASE);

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
	await appendFile(GITHUB_OUTPUT, `version=${version}\n`);
	console.log(`Windows baseline ${tag}: ${asset.name} (SHA-256 ${digest}).`);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) await main();
