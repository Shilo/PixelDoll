import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { desktopVersion, repository } from './version.mjs';

// The desktop release (.github/workflows/desktop-release.yml), resumable from the published release and the feeds:
//   decide    Whether this run builds, only writes the feed, only deploys it, or has nothing to do.
//   draft     Creates the desktop-v<version> draft from the signed Windows, Mac and Linux packages and uploads their
//             assets. Any earlier desktop draft shipped nothing and is deleted: a draft is never resumed, so its version
//             is rebuilt and requalified.
//   publish   Re-downloads the draft's assets, checks them against its SHA256SUMS and the qualified digests, publishes it
//             (never Latest) and checks the tag GitHub made points at the packaged commit.
//   feed      Writes releases/desktop.json from the published release into the newest main, commits it when it changed,
//             and requests a Pages deploy.
// Installer bytes are immutable: a published installer is never replaced, and a replacement gets a new version. A release
// ships every platform or none.

/** Each platform's update payload (the file the native updater downloads and verifies), the feed entries it serves, the
 *  file a person downloads and the live qualification installs, and that file's name in the package artifact. */
export const PLATFORMS = [
	{
		name: 'Windows',
		feed: ['windows-x86_64'],
		installer: (version) => `PixelDoll_${version}_x64-setup.exe`,
		download: (version) => `PixelDoll_${version}_x64-setup.exe`
	},
	{
		// One universal app serves both Mac feed entries.
		name: 'macOS',
		feed: ['macos-aarch64', 'macos-x86_64'],
		installer: (version) => `PixelDoll_${version}_universal.app.tar.gz`,
		download: (version) => `PixelDoll_${version}_universal.dmg`
	},
	{
		name: 'Linux',
		feed: ['linux-x86_64'],
		installer: (version) => `PixelDoll_${version}_amd64.deb`,
		download: (version) => `PixelDoll_${version}_amd64.deb`
	}
];
export const FEED_KEYS = PLATFORMS.flatMap(({ feed }) => feed);
export const FEED = 'releases/desktop.json';
export const LIVE_FEED = 'https://pixeldoll.app/releases/desktop.json';
export const tagOf = (version) => `desktop-v${version}`;
/** Every file a release ships but its signatures and checksums. */
export const shipped = (version) => [...new Set(PLATFORMS.flatMap(({ installer, download }) => [download(version), installer(version)]))];
/** The files a person downloads, one per platform. */
export const downloadsOf = (version) => [...new Set(PLATFORMS.map(({ download }) => download(version)))];
/** The assets a complete desktop release holds: every platform's download, update payload and its updater signature,
 *  and the checksums. */
export const assetsOf = (version) => [
	...new Set(PLATFORMS.flatMap(({ installer, download }) => [download(version), installer(version), `${installer(version)}.sig`])),
	'SHA256SUMS'
];
/** The version every platform's feed entry offers, or undefined unless all of them offer one. */
export function offeredVersion(feed) {
	const versions = FEED_KEYS.map((key) => feed?.platforms?.[key]?.version);
	if (versions.some((version) => typeof version !== 'string')) return undefined;
	return versions.reduce((low, version) => (compareVersions(version, low) < 0 ? version : low));
}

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

/** The feed with every platform's entries set from a published release; `signatures` maps each update payload to its
 *  updater signature. Unknown entries are kept. */
export function feedWith(existing, { version, signatures, repository: repo }) {
	if (existing && existing.schema !== 1) throw new Error('Unexpected desktop feed schema.');
	// A rerun of an older release must never take the feed back.
	for (const key of FEED_KEYS) {
		const offered = existing?.platforms?.[key]?.version;
		if (offered && compareVersions(offered, version) > 0)
			throw new Error(`The feed already offers ${offered} for ${key}; ${version} would roll it back.`);
	}
	const tag = tagOf(version);
	const entries = {};
	const asset = (name) => `https://github.com/${repo}/releases/download/${tag}/${name}`;
	// url is the updater payload; download is the file a person installs, which the site's download button offers.
	for (const { feed, installer, download } of PLATFORMS) {
		const name = installer(version);
		const signature = signatures[name];
		if (!signature) throw new Error(`No updater signature for ${name}.`);
		for (const key of feed)
			entries[key] = { version, tag, url: asset(name), download: asset(download(version)), signature };
	}
	return { schema: 1, platforms: { ...existing?.platforms, ...entries } };
}

export function releaseBody(version) {
	const [windows, mac, linux] = PLATFORMS.map(({ download }) => download(version));
	return [
		`PixelDoll Desktop ${version} connects AI apps to your PixelDoll library through MCP. Download the file for your computer:`,
		'',
		`- **Windows** (x64): \`${windows}\`. The installer is unsigned. If SmartScreen shows **Windows protected your PC**, choose **More info**, then **Run anyway** if available.`,
		`- **macOS** 14 or later (Apple silicon and Intel): \`${mac}\`. Open it and drag PixelDoll to Applications. The app is not notarized: the first time you open it, macOS says it cannot check PixelDoll. Choose **Done**, then open **System Settings > Privacy & Security**, choose **Open Anyway** and confirm. A Mac managed by an organization may not offer **Open Anyway**.`,
		`- **Linux** (x64, tested on Ubuntu 22.04 and 24.04; other Debian-based systems need WebKitGTK 4.1): \`${linux}\`. Install it with \`sudo apt install ./${linux}\`.`,
		'',
		'Check the file against `SHA256SUMS` from this release before opening it:',
		'',
		`- Windows PowerShell: \`(Get-FileHash .\\${windows} -Algorithm SHA256).Hash\``,
		`- macOS: \`shasum -a 256 ${mac}\``,
		'- Linux: `sha256sum --ignore-missing -c SHA256SUMS`',
		'',
		'Installed copies update themselves. Quit PixelDoll from the tray or menu bar, or choose **Restart to update**, to apply a downloaded update. On Linux, installing an update asks for an administrator password; without a password prompt, PixelDoll offers the new package to install with apt.',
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

/** The signed package in each directory, one per platform in PLATFORMS order, checked against this release. */
export function packagesFor(directories, { version, sha }) {
	if (directories.length !== PLATFORMS.length) throw new Error(`Expected ${PLATFORMS.length} package directories.`);
	return PLATFORMS.map((platform, index) => {
		const directory = directories[index];
		const candidate = JSON.parse(readFileSync(join(directory, 'candidate.json'), 'utf8'));
		const installer = platform.installer(version);
		if (candidate.version !== version) throw new Error(`The ${platform.name} package is ${candidate.version}, not ${version}.`);
		if (candidate.sha !== sha) throw new Error(`The ${platform.name} package was built from ${candidate.sha}, not ${sha}.`);
		if (JSON.stringify(candidate.platforms) !== JSON.stringify(platform.feed) || candidate.installer !== installer ||
			candidate.download !== platform.download(version))
			throw new Error(`${directory} does not hold the ${platform.name} package.`);
		if (!candidate.signature) throw new Error(`The ${platform.name} package is not signed.`);
		const files = [...new Set([platform.download(version), installer])];
		for (const file of files)
			if (sha256(readFileSync(join(directory, file))) !== candidate.sha256?.[file])
				throw new Error(`${file} does not match its packaged digest.`);
		return { directory, installer, files, signature: candidate.signature };
	});
}

async function main(command, directories) {
	const github = new GitHub();
	if (command === 'decide') {
		const version = desktopVersion();
		const found = await github.release(tagOf(version));
		const release = found && !found.draft ? { assets: found.assets.map((asset) => asset.name) } : undefined;
		const feed = readFeed();
		const decision = decide({ version, feedVersion: offeredVersion(feed), liveVersion: offeredVersion(await liveFeed()), release });
		// The Windows live check updates from the installer the feed offers today.
		output({ action: decision.action, version, sha: git('rev-parse', 'HEAD'), previous: feed?.platforms?.['windows-x86_64']?.url ?? '' });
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
		const sha = process.env.PIXELDOLL_DESKTOP_RELEASE_SHA;
		const packages = packagesFor(directories, { version, sha });
		const existing = await github.release(tag);
		if (existing && !existing.draft) throw new Error(`${tag} is already published.`);
		// A draft shipped nothing. Remove every desktop draft, this version's and any a newer commit orphaned.
		for (const draft of await github.desktopDrafts()) await github.request(`/releases/${draft.id}`, { method: 'DELETE' });
		// Publishing creates the tag at the packaged commit; a leftover tag elsewhere would be reused silently.
		if (await github.request(`/git/ref/tags/${tag}`)) throw new Error(`The ${tag} tag exists without a published release.`);
		const uploads = new Map();
		for (const { directory, installer, files, signature } of packages) {
			for (const file of files) uploads.set(file, readFileSync(join(directory, file)));
			uploads.set(`${installer}.sig`, Buffer.from(signature + '\n'));
		}
		const sums = [...uploads].filter(([name]) => !name.endsWith('.sig')).map(([name, bytes]) => `${sha256(bytes)}  ${name}\n`);
		uploads.set('SHA256SUMS', Buffer.from(sums.join('')));
		if (JSON.stringify([...uploads.keys()].sort()) !== JSON.stringify([...assetsOf(version)].sort()))
			throw new Error(`The packages hold ${[...uploads.keys()].join(', ')}, not the release's assets.`);
		const release = await github.request('/releases', { method: 'POST', body: {
			tag_name: tag, target_commitish: sha, name: `PixelDoll Desktop ${version}`, body: releaseBody(version),
			draft: true, prerelease: false, make_latest: 'false'
		} });
		for (const [name, bytes] of uploads) {
			const url = release.upload_url.replace(/\{.*$/, '') + `?name=${encodeURIComponent(name)}`;
			await github.request('', { method: 'POST', base: url, body: new Uint8Array(bytes) });
		}
		summary(`Drafted ${tag} at ${sha} with ${[...uploads.keys()].join(', ')}.`);
		return;
	}
	const release = await github.release(tag);
	if (!release) throw new Error(`No ${tag} release.`);
	const asset = (name) => release.assets.find((item) => item.name === name) ?? (() => { throw new Error(`${tag} has no ${name}.`); })();
	// Every later step trusts only bytes read back from the release and checked against its own SHA256SUMS.
	const sums = parseSums(new TextDecoder().decode(await github.assetBytes(asset('SHA256SUMS'))));
	const checked = async (name) => {
		const bytes = await github.assetBytes(asset(name));
		if (sums.get(name) !== sha256(bytes)) throw new Error(`${name} in ${tag} does not match its SHA256SUMS.`);
		return bytes;
	};
	const signatures = {};
	for (const { installer, download } of PLATFORMS) {
		for (const name of new Set([download(version), installer(version)])) await checked(name);
		signatures[installer(version)] = new TextDecoder().decode(await github.assetBytes(asset(`${installer(version)}.sig`))).trim();
	}
	if (command === 'publish') {
		if (!release.draft) throw new Error(`${tag} is already published.`);
		// Each download and update payload, by name and the digest its package job reported.
		const packaged = JSON.parse(process.env.PIXELDOLL_PACKAGED_SHA256 ?? '{}');
		for (const name of shipped(version))
			if (!packaged[name] || packaged[name] !== sums.get(name)) throw new Error(`${name} is not the packaged file.`);
		// Publishing makes the tag at target_commitish only when none exists; one made elsewhere since the draft would be
		// reused silently.
		const before = await github.request(`/git/ref/tags/${tag}`);
		if (before && before.object?.sha !== release.target_commitish)
			throw new Error(`The ${tag} tag points at ${before.object?.sha}, not the packaged ${release.target_commitish}.`);
		await github.request(`/releases/${release.id}`, { method: 'PATCH', body: { draft: false, make_latest: 'false' } });
		const ref = await github.request(`/git/ref/tags/${tag}`);
		if (ref?.object?.sha !== release.target_commitish)
			throw new Error(`${tag} points at ${ref?.object?.sha ?? 'nothing'}, not the packaged ${release.target_commitish}.`);
		summary(`Published ${tag} at ${release.target_commitish}: ${downloadsOf(version).map((name) => `${name} ${sums.get(name)}`).join(', ')}.`);
		return;
	}
	if (command === 'feed') {
		if (release.draft) throw new Error(`${tag} is still a draft.`);
		const ref = await github.request(`/git/ref/tags/${tag}`);
		if (ref?.object?.sha !== release.target_commitish)
			throw new Error(`${tag} points at ${ref?.object?.sha ?? 'nothing'}, not the packaged ${release.target_commitish}.`);
		for (let attempt = 1; ; attempt++) {
			// Merge into the newest feed, so a concurrent change to another entry is kept.
			git('fetch', 'origin', 'refs/heads/main:refs/remotes/origin/main');
			git('reset', '--hard', 'origin/main');
			const current = readFeed();
			const feed = feedWith(current, { version, signatures, repository: github.repo });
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
	await main(process.argv[2], process.argv.slice(3));
