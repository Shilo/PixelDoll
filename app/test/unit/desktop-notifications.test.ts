import { afterEach, expect, it, vi } from 'vitest';
import en from '../../src/locales/en.json' with { type: 'json' };
import { notify } from '../../src/desktop/notifications.ts';

vi.mock('whisper-i18n/svelte', () => ({
	t: (key: string) => en.desktop[key.slice('desktop.'.length) as 'notificationOpen']
}));

afterEach(() => vi.unstubAllGlobals());

const agents = {
	windows: { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', platform: 'Win32' },
	mac: { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', platform: 'MacIntel' },
	linux: { userAgent: 'Mozilla/5.0 (X11; Linux x86_64)', platform: 'Linux x86_64' },
	unknown: { userAgent: '', platform: '' }
};

async function posted(os: keyof typeof agents, notice: Parameters<typeof notify>[0]) {
	const invoke = vi.fn(async (_command: string, _args: Record<string, unknown>) => undefined);
	vi.stubGlobal('window', { __TAURI__: { core: { invoke } } });
	vi.stubGlobal('navigator', { ...agents[os], maxTouchPoints: 0 });
	await notify(notice);
	expect(invoke).toHaveBeenCalledOnce();
	expect(invoke.mock.calls[0][0]).toBe('desktop_notify');
	return invoke.mock.calls[0][1];
}

const question = { id: 'spend', title: 'Allow Claude to spend 20 gens?', body: 'New item' };

it('posts an approval without buttons on macOS, where a click on Options would approve it', async () => {
	const args = await posted('mac', question);
	expect(args).not.toHaveProperty('question');
	expect(args.title).toBe(question.title);
	expect(args.body).toBe('New item\nClick to answer in PixelDoll.');
	expect((await posted('mac', { ...question, body: '' })).body).toBe(
		'Click to answer in PixelDoll.'
	);
	// A system PixelDoll cannot name may be a Mac.
	expect(await posted('unknown', question)).not.toHaveProperty('question');
});

it('answers an approval from its buttons on Windows and Linux', async () => {
	for (const os of ['windows', 'linux'] as const)
		expect(await posted(os, question)).toEqual({
			title: question.title,
			body: question.body,
			question: { id: 'spend', approve: 'Approve', deny: 'Deny' }
		});
});

it('posts a notice that asks nothing as it is', async () => {
	const notice = { title: 'Claude approved in chat', body: '20 gens' };
	expect(await posted('mac', notice)).toEqual(notice);
});
