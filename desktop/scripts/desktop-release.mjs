import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { desktopVersion, repository } from './version.mjs';

// The desktop release (.github/workflows/desktop-release.yml), resumable from the published release and the feeds:
//   decide    Whether this run builds, only writes the feed, only deploys it, or has nothing to do.
//   draft     Creates the desktop-v<version> draft from a signed package and uploads its assets. Any earlier desktop
//             draft shipped nothing and is deleted: a draft is never resumed, so its version is rebuilt and requalified.
//   publish   Re-downloads the draft's assets, checks them against its SHA256SUMS and the qualified digest, publishes it
//             (never Latest) and checks the tag GitHub made points at the packaged commit.
//   feed      Writes releases/desktop.json from the published release into the newest main, commits it when it changed,
//             and requests a Pages deploy.
// Installer bytes are immutable: a published installer is never replaced, and a replacement gets a new version.

export const PLATFORM = 'windows-x86_64';
export const FEED = 'releases/desktop.json';
export const LIVE_FEED = 'https://pixeldoll.app/releases/desktop.json';
export const tagOf = (version) => `desktop-v${version}`;
export const installerOf = (version) => `PixelDoll_${version}_x64-setup.exe`;
/** The assets a complete desktop release holds: the installer, its updater signature and the checksums. */
export const assetsOf = (version) => [installerOf(version), `${installerOf(version)}.sig`, 'SHA256SUMS'];

const parse = (version) => version.split('.').map(Number);
export function compareVersions(a, b) {
	const [x, y] = [parse(a), parse(b)];
	for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
	return 0;
}

/** What a run does for `version`, from the feed on main, the feed the site serves, and the published release tagged
 *  for it (or null). Drafts are invisible here (they need a token with push access) and are never resumed. */
export function decide({ version, feedVersion, liveVersion, release }) {
	const offers = (offered) => !!offered && compareVersions(offered, version) >= 0;
	if (offers(feedVersion))
		return offers(liveVersion)
			? { action: 'none', reason: `The site already offers ${liveVersion}.` }
			: { action: 'deploy', reason: `main offers ${feedVersion}, the site ${liveVersion ?? 'nothing'}.` };
	if (release) {
		if (!assetsOf(version).every((name) => release.assets.includes(name)))
			throw new Error(`${tagOf(version)} is published without all of ${assetsOf(version).join(', ')}.`);
		return { action: 'feed', reason: `${tagOf(version)} is published; the feed is behind.` };
	}
	return { action: 'build', reason: `Releasing ${version}.` };
}

/** The feed with this platform's entry set from a published release; other platforms are kept. */
export function feedWith(existing, { version, installer, signature, repository: repo }) {
	if (existing && existing.schema !== 1) throw new Error('Unexpected desktop feed schema.');
	const tag = tagOf(version);
	return {
		schema: 1,
		platforms: {
			...existing?.platforms,
			[PLATFORM]: { version, tag, url: `https://github.com/${repo}/releases/download/${tag}/${installer}`, signature }
		}
	};
}

export function releaseBody(version) {
	return [
		`PixelDoll Desktop ${version} for Windows x64 connects AI apps to your PixelDoll library through MCP.`,
		'',
		`Download \`${installerOf(version)}\` and check it against \`SHA256SUMS\` before opening it:`,
		'',
		'```powershell',
		`(Get-FileHash .\\${installerOf(version)} -Algorithm SHA256).Hash`,
		'```',
		'',
		'The installer is unsigned. If SmartScreen shows **Windows protected your PC**, choose **More info**, then **Run anyway** if available.',
		'',
		'Installed copies update themselves: quit PixelDoll from the tray to apply a downloaded update.',
		'',
		'[Install guide](https://github.com/Shilo/PixelDoll/blob/main/docs/user-guide.md#install-pixeldoll-desktop)'
	].join('\n');
}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** Parses SHA256SUMS into a name -> digest map. */
export function parseSums(text) {
	const sums = new Map();
	for (const line of text.split('\n').filter(Boolean)) {
		const match = /^([0-9a-f]{64}) {2}(\S+)$/.exec(line);
		if (!match) throw new Error(`Unexpected SHA256SUMS line: ${line}`);
		sums.set(match[2], match[1]);
	}
	return sums;
}

class GitHub {
	constructor(repo = process.env.GITHUB_REPOSITORY, token = process.env.GITHUB_TOKEN) {
		if (!repo || !token) throw new Error('GITHUB_REPOSITORY and GITHUB_TOKEN are required.');
		Object.assign(this, { repo, token });
	}
	async request(path, { method = 'GET', body, accept = 'application/vnd.github+json', raw = false, base } = {}) {
		const response = await fetch(`${base ?? `https://api.github.com/repos/${this.repo}`}${path}`, {
			method,
			headers: {
				authorization: `Bearer ${this.token}`,
				accept,
				'x-github-api-version': '2022-11-28',
				...(body && !(body instanceof Uint8Array) ? { 'content-type': 'application/json' } : {}),
				...(body instanceof Uint8Array ? { 'content-type': 'application/octet-stream' } : {})
			},
			body: body instanceof Uint8Array ? body : body && JSON.stringify(body),
			redirect: 'follow'
		});
		if (response.status === 404 && method === 'GET') return undefined;
		if (!response.ok) throw new Error(`GitHub ${method} ${path}: ${response.status} ${await response.text()}`);
		if (raw) return new Uint8Array(await response.arrayBuffer());
		return response.status === 204 ? undefined : response.json();
	}
	/** The release tagged `tag`, drafts included (the by-tag endpoint skips drafts). */
	async release(tag) {
		for (let page = 1; page <= 10; page++) {
			const releases = await this.request(`/releases?per_page=100&page=${page}`);
			const found = releases.find((release) => release.tag_name === tag);
			if (found || releases.length < 100) return found;
		}
	}
	/** Every draft desktop release. Drafts are listed only to a token with push access. */
	async desktopDrafts() {
		const drafts = [];
		for (let page = 1; page <= 10; page++) {
			const releases = await this.request(`/releases?per_page=100&page=${page}`);
			drafts.push(...releases.filter((release) => release.draft && release.tag_name.startsWith('desktop-v')));
			if (releases.length < 100) break;
		}
		return drafts;
	}
	async assetBytes(asset) {
		return this.request(`/releases/assets/${asset.id}`, { accept: 'application/octet-stream', raw: true });
	}
}

function output(values) {
	const lines = Object.entries(values).map(([key, value]) => `${key}=${value}`).join('\n') + '\n';
	if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, lines);
	console.log(lines.trim());
}
function summary(text) {
	if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text + '\n');
	console.log(text);
}
const readFeed = () => {
	try {
		return JSON.parse(readFileSync(join(repository, FEED), 'utf8'));
	} catch (error) {
		if (error.code === 'ENOENT') return undefined;
		throw error;
	}
};
const bot = ['-c', 'user.name=github-actions[bot]', '-c', 'user.email=41898282+github-actions[bot]@users.noreply.github.com'];
const git = (...args) => execFileSync('git', [...bot, ...args], { cwd: repository, encoding: 'utf8' }).trim();

/** The feed the site serves now, or undefined when it serves none. */
async function liveFeed() {
	const response = await fetch(LIVE_FEED, { cache: 'no-store' });
	if (response.status === 404) return undefined;
	if (!response.ok) throw new Error(`${LIVE_FEED}: ${response.status}`);
	return response.json();
}

const deployPages = (github) =>
	// The feed changes no app/ path: the deploy ships the same site version with a new build id, as release notes do.
	github.request('/actions/workflows/pages.yml/dispatches', { method: 'POST', body: { ref: 'main', inputs: { deploy: 'true' } } });

async function main(command, directory) {
	const github = new GitHub();
	if (command === 'decide') {
		const version = desktopVersion();
		const found = await github.release(tagOf(version));
		const release = found && !found.draft ? { assets: found.assets.map((asset) => asset.name) } : undefined;
		const feedVersion = readFeed()?.platforms?.[PLATFORM]?.version;
		const liveVersion = (await liveFeed())?.platforms?.[PLATFORM]?.version;
		const decision = decide({ version, feedVersion, liveVersion, release });
		output({ action: decision.action, version, sha: git('rev-parse', 'HEAD'), previous: readFeed()?.platforms?.[PLATFORM]?.url ?? '' });
		summary(`Desktop ${version}: ${decision.action}. ${decision.reason}`);
		return;
	}
	if (command === 'deploy') {
		await deployPages(github);
		summary('Requested a Pages deploy of the feed on main.');
		return;
	}
	const version = process.env.PIXELDOLL_DESKTOP_RELEASE_VERSION;
	if (!version) throw new Error('PIXELDOLL_DESKTOP_RELEASE_VERSION is required.');
	const tag = tagOf(version);
	if (command === 'draft') {
		const candidate = JSON.parse(readFileSync(join(directory, 'candidate.json'), 'utf8'));
		const { sha, installer, signature } = candidate;
		if (candidate.version !== version) throw new Error(`The package is ${candidate.version}, not ${version}.`);
		if (sha !== process.env.PIXELDOLL_DESKTOP_RELEASE_SHA) throw new Error(`The package was built from ${sha}, not the decided commit.`);
		if (!signature) throw new Error('The package is not signed.');
		const existing = await github.release(tag);
		if (existing && !existing.draft) throw new Error(`${tag} is already published.`);
		// A draft shipped nothing. Remove every desktop draft, this version's and any a newer commit orphaned.
		for (const draft of await github.desktopDrafts()) await github.request(`/releases/${draft.id}`, { method: 'DELETE' });
		// Publishing creates the tag at the packaged commit; a leftover tag elsewhere would be reused silently.
		if (await github.request(`/git/ref/tags/${tag}`)) throw new Error(`The ${tag} tag exists without a published release.`);
		const release = await github.request('/releases', { method: 'POST', body: {
			tag_name: tag, target_commitish: sha, name: `PixelDoll Desktop ${version}`, body: releaseBody(version),
			draft: true, prerelease: false, make_latest: 'false'
		} });
		writeFileSync(join(directory, `${installer}.sig`), signature + '\n');
		for (const name of assetsOf(version)) {
			const url = release.upload_url.replace(/\{.*$/, '') + `?name=${encodeURIComponent(name)}`;
			await github.request('', { method: 'POST', base: url, body: new Uint8Array(readFileSync(join(directory, name))) });
		}
		summary(`Drafted ${tag} at ${sha} with ${assetsOf(version).join(', ')}.`);
		return;
	}
	const release = await github.release(tag);
	if (!release) throw new Error(`No ${tag} release.`);
	const asset = (name) => release.assets.find((item) => item.name === name) ?? (() => { throw new Error(`${tag} has no ${name}.`); })();
	// Every later step trusts only bytes read back from the release and checked against its own SHA256SUMS.
	const sums = parseSums(new TextDecoder().decode(await github.assetBytes(asset('SHA256SUMS'))));
	const installer = installerOf(version);
	const bytes = await github.assetBytes(asset(installer));
	if (sums.get(installer) !== sha256(bytes)) throw new Error(`${installer} in ${tag} does not match its SHA256SUMS.`);
	const signature = new TextDecoder().decode(await github.assetBytes(asset(`${installer}.sig`))).trim();
	if (command === 'publish') {
		if (!release.draft) throw new Error(`${tag} is already published.`);
		if (process.env.PIXELDOLL_EXPECTED_SHA256 !== sums.get(installer)) throw new Error(`${installer} is not the qualified installer.`);
		await github.request(`/releases/${release.id}`, { method: 'PATCH', body: { draft: false, make_latest: 'false' } });
		const ref = await github.request(`/git/ref/tags/${tag}`);
		if (ref?.object?.sha !== release.target_commitish)
			throw new Error(`${tag} points at ${ref?.object?.sha ?? 'nothing'}, not the packaged ${release.target_commitish}.`);
		summary(`Published ${tag}: ${installer} ${sums.get(installer)} at ${release.target_commitish}.`);
		return;
	}
	if (command === 'feed') {
		if (release.draft) throw new Error(`${tag} is still a draft.`);
		for (let attempt = 1; ; attempt++) {
			// Merge into the newest feed, so a concurrent change to another platform's entry is kept.
			git('fetch', 'origin', 'refs/heads/main:refs/remotes/origin/main');
			git('reset', '--hard', 'origin/main');
			const feed = feedWith(readFeed(), { version, installer, signature, repository: github.repo });
			writeFileSync(join(repository, FEED), JSON.stringify(feed, null, '\t') + '\n');
			git('add', '--', FEED);
			if (!git('status', '--porcelain', '--', FEED)) break; // A rerun after the commit landed.
			git('commit', '-m', `chore(release): offer PixelDoll Desktop ${version}`, '--', FEED);
			try {
				git('push', 'origin', 'HEAD:refs/heads/main');
				break;
			} catch (error) {
				if (attempt === 3) throw error;
			}
		}
		await deployPages(github);
		summary(`${FEED} on main offers ${version}; requested a Pages deploy.`);
		return;
	}
	throw new Error(`Unknown command ${command}.`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1])
	await main(process.argv[2], process.argv[3]);
