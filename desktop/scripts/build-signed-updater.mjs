import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const desktop = fileURLToPath(new URL('../', import.meta.url));
const cli = join(desktop, 'node_modules/@tauri-apps/cli/tauri.js');
const node = (script, args, options) =>
	execFileSync(process.execPath, [join(desktop, script), ...args], { cwd: desktop, ...options });
const target = 'x86_64-pc-windows-msvc';
const mode = process.argv[2];
const rehearsal = mode === 'rehearsal';
if (process.platform !== 'win32' || process.arch !== 'x64' || !['production', 'rehearsal'].includes(mode))
	throw new Error('Expected an x64 Windows signed updater build in production or rehearsal mode.');
const stableVersion = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const output = resolve(process.env.PIXELDOLL_UPDATER_OUTPUT ?? join(desktop, 'target/updater'));
mkdirSync(output, { recursive: true });

function build(version, publicKey, privateKey, password) {
	if (!stableVersion.test(version) || !publicKey?.trim() || !privateKey?.trim())
		throw new Error('A stable desktop version and both updater signing keys are required.');
	const config = JSON.stringify({
		version,
		...(rehearsal && { productName: 'PixelDoll Updater Rehearsal' }),
		bundle: { active: true, windows: { allowDowngrades: false } },
		plugins: { updater: { pubkey: publicKey, requireSignedVersion: true } }
	});
	const env = {
		...process.env,
		CARGO_TARGET_DIR: join(desktop, 'target/shell-updater'),
		PIXELDOLL_DESKTOP_VERSION: version
	};
	delete env.TAURI_SIGNING_PRIVATE_KEY;
	delete env.TAURI_SIGNING_PRIVATE_KEY_PATH;
	delete env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD;
	node('scripts/build.mjs', [
		...(rehearsal ? ['--isolated'] : []),
		'--target', target, '--bundles', 'nsis', '--config', config
	], { env, stdio: 'inherit' });

	const directory = join(env.CARGO_TARGET_DIR, target, 'release/bundle/nsis');
	const suffix = `_${version}_x64-setup.exe`;
	const files = readdirSync(directory).filter((file) => file.endsWith(suffix));
	if (files.length !== 1) throw new Error(`Expected one NSIS updater for ${version}.`);
	const installer = `PixelDoll${suffix}`;
	execFileSync(process.execPath, [cli, 'signer', 'sign', '--app-version', version, join(directory, files[0])], {
		cwd: desktop,
		env: { ...env, TAURI_SIGNING_PRIVATE_KEY: privateKey, TAURI_SIGNING_PRIVATE_KEY_PASSWORD: password },
		stdio: 'inherit'
	});
	const signature = readFileSync(join(directory, files[0] + '.sig'), 'utf8').trim();
	// The first minisign packet identifies the signing key. Tauri also verifies the full
	// version-bound signature at download and installation.
	const keyPacket = (value) => Buffer.from(Buffer.from(value.trim(), 'base64').toString().split(/\r?\n/)[1] ?? '', 'base64');
	const keyId = keyPacket(publicKey).subarray(2, 10);
	const signatureId = keyPacket(signature).subarray(2, 10);
	if (keyId.length !== 8 || !keyId.equals(signatureId))
		throw new Error('The updater package was signed with a different key than the shell trusts.');
	copyFileSync(join(directory, files[0]), join(output, installer));
	writeFileSync(join(output, installer + '.sig'), signature + '\n');
	return { installer, signature };
}

if (rehearsal) {
	if (process.env.GITHUB_ACTIONS !== 'true' || process.env.GITHUB_REPOSITORY !== 'Shilo/pixeldoll-desktop-release-test')
		throw new Error('The disposable updater identity is restricted to the private rehearsal workflow.');
	const key = join(process.env.RUNNER_TEMP, 'pixeldoll-updater-rehearsal.key');
	try {
		try {
			execFileSync(process.execPath, [cli, 'signer', 'generate', '--ci', '-p', '', '-w', key], { stdio: 'pipe' });
		} catch {
			throw new Error('Could not generate the disposable updater key.');
		}
		const publicKey = readFileSync(key + '.pub', 'utf8').trim();
		const privateKey = readFileSync(key, 'utf8').trim();
		build('0.0.91', publicKey, privateKey, '');
		build('0.0.92', publicKey, privateKey, '');
	} finally {
		rmSync(key, { force: true });
		rmSync(key + '.pub', { force: true });
	}
} else {
	const { version } = JSON.parse(readFileSync(join(desktop, 'src-tauri/tauri.conf.json'), 'utf8'));
	const { installer, signature } = build(
		version,
		process.env.PIXELDOLL_UPDATER_PUBLIC_KEY,
		process.env.TAURI_SIGNING_PRIVATE_KEY,
		process.env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD ?? ''
	);
	const tag = `desktop-v${version}`;
	const url = `https://github.com/Shilo/PixelDoll/releases/download/${tag}/${installer}`;
	const feedPath = join(desktop, '../releases/desktop.json');
	let platforms = {};
	try {
		const existing = JSON.parse(readFileSync(feedPath, 'utf8'));
		if (existing.schema !== 1) throw new Error('Unexpected desktop feed schema.');
		platforms = existing.platforms;
	} catch (error) {
		if (error.code !== 'ENOENT') throw error;
	}
	platforms['windows-x86_64'] = { version, tag, url, signature };
	writeFileSync(join(output, 'desktop.json'), JSON.stringify({ schema: 1, platforms }, null, '\t') + '\n');
	const digest = createHash('sha256').update(readFileSync(join(output, installer))).digest('hex');
	writeFileSync(join(output, 'SHA256SUMS'), `${digest}  ${installer}\n`);
}
