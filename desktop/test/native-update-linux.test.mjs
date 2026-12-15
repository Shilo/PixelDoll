import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { readFile, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { fixtureEnv, hostedStudio, refusesUnverifiedUpdates, until, updateFeed } from './native-update-fixture.mjs';

// The signed Debian update on a disposable GitHub-hosted Ubuntu runner, run under Xvfb and a D-Bus session. Cases
// (PIXELDOLL_UPDATER_HANDOFF):
//   restart    A polkit rule answers the package's install-update action for the runner user, as a desktop's password
//              prompt would. The helper refuses a package whose SHA-256 differs; the update installs through pkexec and
//              apt, PixelDoll relaunches as the new version and keeps its profile.
//   no-pkexec  pkexec is missing: nothing is installed, nothing prompts for sudo, and Studio is offered the download.
//   apt-locked Authorized, but another package manager holds the dpkg lock past apt's bounded wait: the same fallback,
//              after apt waited at the lock.
//   denied     polkit refuses the action, as when the owner cancels the prompt: the same fallback.
// A polkit rule proves the authorization path, not how a desktop's own password prompt looks or is canceled.

const packages = fileURLToPath(new URL('../target/updater/', import.meta.url));
const handoff = process.env.PIXELDOLL_UPDATER_HANDOFF;
const shell = '/usr/bin/pixeldoll';
const companion = '/usr/bin/pixeldoll-mcp';
const helper = '/usr/libexec/pixeldoll/install-update';
const policy = '/usr/share/polkit-1/actions/app.pixeldoll.desktop.policy';
const sudo = (...args) => execFileSync('sudo', ['-n', ...args], { stdio: 'inherit' });

test('signed Debian update installs through pkexec or offers the download', { timeout: 240_000 }, async (t) => {
	assert.equal(process.platform, 'linux');
	assert.equal(process.env.GITHUB_ACTIONS, 'true');
	assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted', 'Runs only on a GitHub-hosted runner.');
	assert.equal(process.env.GITHUB_REPOSITORY, 'Shilo/PixelDoll');
	assert(['restart', 'no-pkexec', 'apt-locked', 'denied'].includes(handoff));
	assert(process.env.DISPLAY && process.env.DBUS_SESSION_BUS_ADDRESS, 'Run under Xvfb and a D-Bus session.');
	const root = await realpath(process.env.PIXELDOLL_UPDATER_TEST_ROOT);
	assert.match(root, /^\/tmp\/pd-linux-updater\./);
	const debian = (version) => join(packages, `PixelDoll_${version}_amd64.deb`);
	const next = await readFile(debian('0.0.92'));
	const signature = (await readFile(debian('0.0.92') + '.sig', 'utf8')).trim();
	const name = execFileSync('dpkg-deb', ['--field', debian('0.0.91'), 'Package'], { encoding: 'utf8' }).trim();
	const installed = () => execFileSync('dpkg-query', ['--show', '--showformat=${Version}', name], { encoding: 'utf8' }).trim();
	sudo('apt-get', 'install', '--yes', '--no-install-recommends', debian('0.0.91'));
	assert.equal(installed(), '0.0.91');
	// Only root may change what pkexec runs as root.
	assert.equal(execFileSync('stat', ['--format=%U %G %a', helper], { encoding: 'utf8' }).trim(), 'root root 755');
	assert.match(await readFile(policy, 'utf8'), /<annotate key="org\.freedesktop\.policykit\.exec\.path">\/usr\/libexec\/pixeldoll\/install-update</);
	if (handoff !== 'no-pkexec') {
		// The workflow's polkit answer applies to the package's own action: refused outright (1) for denied, granted (0)
		// otherwise. Without that rule polkit would ask for a password and, with no prompt to ask, also fail pkexec, so
		// denied would prove nothing. polkit picks up the newly installed action within moments.
		const expected = handoff === 'denied' ? 1 : 0;
		const check = () => spawnSync('pkcheck', ['--action-id', 'app.pixeldoll.desktop.install-update', '--process', String(process.pid)], { encoding: 'utf8' });
		const answer = await until('polkit to answer for the update action', () => { const result = check(); return result.status === expected && result; }, 15_000)
			.catch(() => check());
		assert.equal(answer.status, expected, `pkcheck: ${answer.stderr}`);
	}

	if (handoff === 'no-pkexec') {
		sudo('mv', '/usr/bin/pkexec', '/usr/bin/pkexec.pixeldoll-test');
		t.after(() => sudo('mv', '/usr/bin/pkexec.pixeldoll-test', '/usr/bin/pkexec'));
	}
	if (handoff === 'apt-locked') {
		// apt takes POSIX record locks (fcntl), so the lock is held the same way, until the test ends.
		const holder = spawn('sudo', ['-n', 'python3', '-c',
			'import fcntl,sys,time\nf=open("/var/lib/dpkg/lock-frontend","w")\nfcntl.lockf(f,fcntl.LOCK_EX)\nprint("held",flush=True)\ntime.sleep(900)'
		], { stdio: ['ignore', 'pipe', 'inherit'] });
		t.after(() => { spawnSync('sudo', ['-n', 'pkill', '-f', 'lock-frontend'], { stdio: 'ignore' }); });
		await once(holder.stdout, 'data');
	}

	const feed = await updateFeed(t, root, { platform: 'linux-x86_64', version: '0.0.93', signature, path: '/update.deb', bytes: next });
	const pages = await hostedStudio(t);
	const { reports, requests, report } = pages;
	t.after(async () => {
		t.diagnostic(JSON.stringify({ reports, requests }));
		const processes = spawnSync('/bin/ps', ['-ax', '-o', 'pid=,args='], { encoding: 'utf8' });
		const fixtureProcesses = processes.stdout?.split('\n').filter((line) => line.includes('pixeldoll'));
		if (fixtureProcesses?.length) t.diagnostic(fixtureProcesses.join('\n'));
	});
	const env = { ...process.env, ...fixtureEnv(root) };
	const original = spawn(shell, { env, stdio: ['ignore', 'ignore', 'pipe'] });
	let shellErrors = '';
	original.stderr.setEncoding('utf8').on('data', (text) => { shellErrors += text; process.stderr.write(text); });
	t.after(() => { spawnSync('pkill', ['-x', 'pixeldoll'], { stdio: 'ignore' }); });
	await refusesUnverifiedUpdates(pages, feed, { version: '0.0.92', bytes: next });
	await until('native staging', () => report(({ status }) => status === 'ready'));
	await until('the hosted renderer to finish loading saved work', () => report(({ rendererReady }) => rendererReady));

	if (handoff === 'restart') {
		// A package that is not the verified one is refused before apt sees it.
		const helperWith = (input, digest) => spawnSync('sudo', ['-n', helper, digest], { input, stdio: ['pipe', 'inherit', 'inherit'] }).status;
		assert.equal(helperWith(next, '0'.repeat(64)), 3);
		// Nor is any package that is not a newer version of the one that installed the helper.
		const older = await readFile(debian('0.0.91'));
		assert.equal(helperWith(older, createHash('sha256').update(older).digest('hex')), 4);
		// The package arrives on standard input only: the old form naming a path is refused before anything is read.
		assert.equal(spawnSync('sudo', ['-n', helper, debian('0.0.92'), createHash('sha256').update(next).digest('hex')], { stdio: 'inherit' }).status, 2);
		assert.equal(installed(), '0.0.91');

		// A running companion holds the install lease: restarting to update asks to close the AI app first.
		const held = spawn(companion, { env, stdio: ['pipe', 'pipe', 'inherit'] });
		t.after(() => held.kill());
		const initialized = once(held.stdout, 'data');
		held.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {
			protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'Linux update fixture', version: '1' }
		} }) + '\n');
		await Promise.race([
			initialized,
			delay(10_000, undefined, { ref: false }).then(() => assert.fail('The fixture companion did not initialize.'))
		]);
		pages.command = 'restart';
		await until('an installed companion to block restart', () => report(({ companionNotice }) => companionNotice === true));
		assert.equal(original.exitCode, null);
		assert.equal(installed(), '0.0.91');
		const exited = once(held, 'exit');
		held.stdin.end();
		await exited;
		await until('the companion notice to clear', () => report(({ companionNotice }) => companionNotice === false));

		pages.command = 'restart';
		await until('old process to exit', () => original.exitCode !== null, 120_000);
		assert.equal(original.exitCode, 0);
		assert.equal(installed(), '0.0.92');
		// The helper removed its root copy of each package, the refused ones included.
		assert.equal(execFileSync('find', ['/var/cache', '-maxdepth', '1', '-name', 'pixeldoll-update.*'], { encoding: 'utf8' }), '');
		const updated = await until('the updated PixelDoll to open hosted Studio', () => report(({ version }) => version === '0.0.92'), 60_000);
		assert.equal(updated.profile, 'kept');
		t.diagnostic('restart: the Debian package updated through pkexec and apt, PixelDoll relaunched and kept its profile.');
		return;
	}

	const before = reports.length;
	pages.command = 'restart';
	const asked = Date.now();
	// Studio saves, the shell asks for an administrator and fails without prompting anywhere else, and Studio stays.
	await until('the update to fall back to the download', () => reports.slice(before).some(({ status }) => status === 'failed'), 120_000);
	// apt waits 60 s for the lock (DPkg::Lock::Timeout) before it gives up; an earlier failure never reached the lock.
	if (handoff === 'apt-locked') assert(Date.now() - asked >= 55_000, `The update failed after ${Date.now() - asked} ms, before apt waited at the lock.`);
	assert.equal(original.exitCode, null, 'A failed install leaves PixelDoll running.');
	// Each case fails for its own reason, not an earlier one that would hide it.
	const cause = {
		'no-pkexec': /could not ask for an administrator/,
		'apt-locked': /the package manager could not install the update \(exit status: 100\)/,
		denied: /no administrator was authorized/
	}[handoff];
	assert.match(shellErrors, new RegExp(`PixelDoll native update launch: .*${cause.source}`));
	// apt's final error names the lock it gave up on, so the failure is the lock and not some other apt error. Only
	// the error line counts, not a progress line that may name the lock while apt waits.
	if (handoff === 'apt-locked') {
		assert.match(shellErrors, /(^|\r)E: Unable to acquire the dpkg frontend lock \(\/var\/lib\/dpkg\/lock-frontend\)/m);
	}
	assert.equal(installed(), '0.0.91');
	assert.equal(report(({ version }) => version === '0.0.92'), undefined);
	t.diagnostic(`${handoff}: nothing was installed and Studio offers the release download.`);
});
