import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { desktopVersion } from './version.mjs';

// Modes:
//   package  Builds the release installer with the committed updater public key (desktop/updater.pub) compiled in. No
//            secret is needed, so it runs before qualification and before anyone approves a release.
//   sign     Signs a packaged installer with TAURI_SIGNING_PRIVATE_KEY after checking its bytes are the ones packaged,
//            and writes the candidate releases/desktop.json. Builds nothing.
//   rehearsal  The private rehearsal repository only: packages and signs two versions with a disposable key.
const desktop = fileURLToPath(new URL('../', import.meta.url));
const cli = join(desktop, 'node_modules/@tauri-apps/cli/tauri.js');
const node = (script, args, options) =>
	execFileSync(process.execPath, [join(desktop, script), ...args], { cwd: desktop, ...options });
const mac = process.platform === 'darwin';
const linux = process.platform === 'linux';
// One universal Mac app serves both Mac feed entries. The Debian package is the Linux format that updates itself.
const target = mac ? 'universal-apple-darwin' : linux ? 'x86_64-unknown-linux-gnu' : 'x86_64-pc-windows-msvc';
const platforms = mac ? ['macos-aarch64', 'macos-x86_64'] : linux ? ['linux-x86_64'] : ['windows-x86_64'];
const platform = platforms[0];
const mode = process.argv[2];
const stableVersion = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const output = resolve(process.env.PIXELDOLL_UPDATER_OUTPUT ?? join(desktop, 'target/updater'));
const committedKey = () => readFileSync(join(desktop, 'updater.pub'), 'utf8').trim();
const sha256 = (path) => createHash('sha256').update(readFileSync(path)).digest('hex');
/** The package's description, written by `package` and trusted by `sign` only after its digests check out. */
const CANDIDATE = 'candidate.json';

if (!['package', 'sign', 'rehearsal'].includes(mode))
	throw new Error('Expected a mode: package, sign or rehearsal.');
if (mode !== 'sign' && !(mac && ['arm64', 'x64'].includes(process.arch) || ['win32', 'linux'].includes(process.platform) && process.arch === 'x64'))
	throw new Error('Expected a native macOS, Windows x64 or Linux x64 build.');

function build(version, publicKey, rehearsal = false) {
	if (!stableVersion.test(version) || !publicKey?.trim())
		throw new Error('A stable desktop version and the updater public key are required.');
	const config = JSON.stringify({
		version,
		...(rehearsal && { productName: 'PixelDoll Updater Rehearsal' }),
		bundle: { active: true, ...(mac ? { macOS: { signingIdentity: '-' } } : linux ? {} : { windows: { allowDowngrades: false } }) },
		plugins: { updater: { pubkey: publicKey, requireSignedVersion: true } }
	});
	const env = {
		...process.env,
		CARGO_TARGET_DIR: join(desktop, 'target/shell-updater'),
		PIXELDOLL_DESKTOP_VERSION: version
	};
	// Building never needs the private key; keep it out of cargo, npm and the bundler.
	delete env.TAURI_SIGNING_PRIVATE_KEY;
	delete env.TAURI_SIGNING_PRIVATE_KEY_PATH;
	delete env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD;
	node('scripts/build.mjs', [
		...(rehearsal ? ['--isolated'] : []),
		'--target', target, '--bundles', mac ? (rehearsal ? 'app' : 'app,dmg') : linux ? 'deb' : 'nsis', '--config', config
	], { env, stdio: 'inherit' });

	const bundle = join(env.CARGO_TARGET_DIR, target, 'release/bundle');
	const directory = join(bundle, mac ? 'macos' : linux ? 'deb' : 'nsis');
	const suffix = mac ? '.app' : linux ? `_${version}_amd64.deb` : `_${version}_x64-setup.exe`;
	const files = readdirSync(directory).filter((file) => file.endsWith(suffix));
	if (files.length !== 1) throw new Error(`Expected one native updater bundle for ${version}.`);
	const installer = mac ? `PixelDoll_${version}_universal.app.tar.gz` : `PixelDoll${suffix}`;
	const updatePath = join(output, installer);
	if (mac) {
		execFileSync('tar', ['-czf', updatePath, '-C', directory, files[0]], {
			env: { ...env, COPYFILE_DISABLE: '1' }, stdio: 'inherit'
		});
	} else copyFileSync(join(directory, files[0]), updatePath);
	const assets = [installer];
	let download = installer;
	if (mac && !rehearsal) {
		const dmgDirectory = join(bundle, 'dmg');
		const dmg = readdirSync(dmgDirectory).find((file) => file.endsWith('.dmg'));
		if (!dmg) throw new Error(`Expected a disk image for ${version}.`);
		const name = `PixelDoll_${version}_universal.dmg`;
		copyFileSync(join(dmgDirectory, dmg), join(output, name));
		assets.push(name);
		download = name;
	}
	return { installer, assets, download };
}

/** Signs the installer and checks the signature names the key the shell trusts. */
function sign(installer, version, publicKey, privateKey, password) {
	if (!privateKey?.trim()) throw new Error('TAURI_SIGNING_PRIVATE_KEY is required to sign.');
	const updatePath = join(output, installer);
	execFileSync(process.execPath, [cli, 'signer', 'sign', '--app-version', version, updatePath], {
		cwd: desktop,
		env: { ...process.env, TAURI_SIGNING_PRIVATE_KEY: privateKey, TAURI_SIGNING_PRIVATE_KEY_PASSWORD: password },
		stdio: 'inherit'
	});
	const signature = readFileSync(updatePath + '.sig', 'utf8').trim();
	// The first minisign packet identifies the signing key. Tauri also verifies the full
	// version-bound signature at download and installation.
	const keyPacket = (value) => Buffer.from(Buffer.from(value.trim(), 'base64').toString().split(/\r?\n/)[1] ?? '', 'base64');
	const keyId = keyPacket(publicKey).subarray(2, 10);
	const signatureId = keyPacket(signature).subarray(2, 10);
	if (keyId.length !== 8 || !keyId.equals(signatureId))
		throw new Error('The updater package was signed with a different key than the shell trusts.');
	return signature;
}

const sums = (assets) => assets.map((asset) => `${sha256(join(output, asset))}  ${asset}\n`).join('');

if (mode === 'rehearsal') {
	if (process.env.GITHUB_ACTIONS !== 'true' || process.env.GITHUB_REPOSITORY !== 'Shilo/PixelDoll')
		throw new Error('The disposable updater identity is restricted to the updater qualification workflow.');
	mkdirSync(output, { recursive: true });
	const key = join(process.env.RUNNER_TEMP, 'pixeldoll-updater-rehearsal.key');
	try {
		try {
			execFileSync(process.execPath, [cli, 'signer', 'generate', '--ci', '-p', '', '-w', key], { stdio: 'pipe' });
		} catch {
			throw new Error('Could not generate the disposable updater key.');
		}
		const publicKey = readFileSync(key + '.pub', 'utf8').trim();
		const privateKey = readFileSync(key, 'utf8').trim();
		for (const version of ['0.0.91', '0.0.92']) {
			const { installer } = build(version, publicKey, true);
			sign(installer, version, publicKey, privateKey, '');
		}
	} finally {
		rmSync(key, { force: true });
		rmSync(key + '.pub', { force: true });
	}
} else if (mode === 'package') {
	rmSync(output, { recursive: true, force: true });
	mkdirSync(output, { recursive: true });
	const version = desktopVersion();
	const sha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: desktop, encoding: 'utf8' }).trim();
	const { installer, assets, download } = build(version, committedKey());
	writeFileSync(join(output, 'SHA256SUMS'), sums(assets));
	writeFileSync(join(output, CANDIDATE), JSON.stringify({
		schema: 1, platform, platforms, version, sha, installer, download, assets,
		sha256: Object.fromEntries(assets.map((asset) => [asset, sha256(join(output, asset))]))
	}, null, '\t') + '\n');
	console.log(`Packaged PixelDoll Desktop ${version} (${platform}) from ${sha}`);
} else {
	// sign: the directory holds what `package` wrote, downloaded as an artifact. Trust nothing in it but the bytes.
	const candidate = JSON.parse(readFileSync(join(output, CANDIDATE), 'utf8'));
	const { version, installer, download, assets } = candidate;
	if (candidate.schema !== 1 || !stableVersion.test(version) || !Array.isArray(assets) || assets[0] !== installer || !assets.includes(download))
		throw new Error('The packaged candidate is not a desktop release.');
	const expected = process.env.PIXELDOLL_EXPECTED_SHA256;
	const listed = readFileSync(join(output, 'SHA256SUMS'), 'utf8');
	for (const asset of assets) {
		const digest = sha256(join(output, asset));
		if (digest !== candidate.sha256[asset] || !listed.includes(`${digest}  ${asset}\n`))
			throw new Error(`${asset} does not match the packaged digest.`);
	}
	// The qualified bytes: the release job passes the digests its package job reported for the file the qualification
	// run installed and for the update payload.
	if (!expected || expected !== candidate.sha256[download] || process.env.PIXELDOLL_EXPECTED_PAYLOAD_SHA256 !== candidate.sha256[installer])
		throw new Error('The package is not the one that qualified.');
	const publicKey = committedKey();
	const signature = sign(installer, version, publicKey, process.env.TAURI_SIGNING_PRIVATE_KEY,
		process.env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD ?? '');
	writeFileSync(join(output, CANDIDATE), JSON.stringify({ ...candidate, signature }, null, '\t') + '\n');
	console.log(`Signed PixelDoll Desktop ${version} (${candidate.platform})`);
}
