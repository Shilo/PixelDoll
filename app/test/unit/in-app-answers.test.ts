import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { answersFor, bindContext } from '../../src/studio/automation/callContext.ts';
import { deferInteraction } from '../../src/studio/automation/interactions.ts';
import {
	answerApproval,
	askApproval,
	showApprovalsInline,
	subscribeApproval,
	type Approval
} from '../../src/studio/automation/paid/approval.ts';
import {
	folderPermission,
	isFolderHandle,
	sameFolderEntry
} from '../../src/lib/project-folder/folder.ts';
import { ChangedError, NotAFileError } from '../../src/lib/project-folder/target.ts';

vi.mock('svelte-whisper/svelte', () => ({ t: (key: string) => key, formatNumber: String }));
vi.mock('../../src/lib/renderer.ts', async (original) => ({
	...(await original<typeof import('../../src/lib/renderer.ts')>()),
	isDesktop: () => true
}));

let shown: Approval | null = null;
let unsubscribe = () => {};
beforeEach(() => {
	unsubscribe = subscribeApproval((approval) => (shown = approval));
});
afterEach(() => {
	unsubscribe();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

const approval = (): Approval => ({
	id: crypto.randomUUID(),
	purpose: 'Draw a knight',
	generations: 5,
	clientLabel: 'Assistant'
});

const contextSignal = (context: Partial<Parameters<typeof bindContext>[1]>) => {
	const signal = new AbortController().signal;
	bindContext(signal, { transport: 'assistant', modes: [], ...context });
	return signal;
};

describe('in-app assistant approvals', () => {
	test('a chat showing cards takes its own approvals from the window, and gives them back on release', async () => {
		const release = showApprovalsInline('assistant:a');
		const asked = approval();
		const answer = askApproval(asked, contextSignal({ session: 'assistant:a' }));
		expect(shown).toMatchObject({ id: asked.id, session: 'assistant:a', inline: true });
		release();
		expect(shown).toMatchObject({ id: asked.id, inline: false });
		expect(answerApproval(asked.id, false)).toBe(true);
		await expect(answer).resolves.toBe('denied');
	});

	test("another chat's or connection's approvals stay in the window", async () => {
		const release = showApprovalsInline('assistant:a');
		const asked = approval();
		const answer = askApproval(asked, contextSignal({ session: 'assistant:b' }));
		expect(shown).toMatchObject({ id: asked.id, inline: false });
		answerApproval(asked.id, true);
		await expect(answer).resolves.toBe('allowed');
		release();
	});
});

describe('WebMCP hand-off', () => {
	test('an approval answered in the tab tells the browser agent to wait for the user', async () => {
		const waits: Promise<unknown>[] = [];
		const asked = approval();
		const answer = askApproval(
			asked,
			contextSignal({ transport: 'webmcp', waitForUser: (wait) => waits.push(wait) })
		);
		expect(waits).toHaveLength(1);
		answerApproval(asked.id, true);
		await expect(waits[0]).resolves.toBe('allowed');
		await answer;
	});

	test('a call that waits for the user in the tab tells the browser agent too', async () => {
		const waits: Promise<unknown>[] = [];
		let finish = () => {};
		const result = deferInteraction(
			'request_project_folder',
			'webmcp:a',
			contextSignal({ transport: 'webmcp', waitForUser: (wait) => waits.push(wait) }),
			() => new Promise((resolve) => (finish = () => resolve({ data: { ok: true } })))
		);
		await vi.waitFor(() => expect(waits).toHaveLength(1));
		finish();
		await expect(result).resolves.toEqual({ data: { ok: true } });
	});
});

describe('pixeldoll_overview answers', () => {
	test('reports where the connection answers questions', async () => {
		expect(await answersFor(contextSignal({}))).toBe('pixeldoll');
		expect(await answersFor(new AbortController().signal)).toBe('pixeldoll');
		const host = { transport: 'desktop' as const, modes: ['form' as const], raise: () => {} };
		const preferences =
			(answerInAiApp: boolean, confirmInChat = false) =>
			async () => ({
				answerInAiApp,
				confirmInChat,
				notify: false,
				chat: { requestLimit: 10, limit: 30, usedToday: 0, irreversible: 'never' as const }
			});
		expect(await answersFor(contextSignal({ ...host, preferences: preferences(true) }))).toBe(
			'ai_app'
		);
		expect(await answersFor(contextSignal({ ...host, preferences: preferences(false) }))).toBe(
			'pixeldoll'
		);
		const chat = { transport: 'desktop' as const, modes: [], client: 'Claude' };
		expect(await answersFor(contextSignal({ ...chat, preferences: preferences(true, true) }))).toBe(
			'chat'
		);
	});
});

describe('native project folders', () => {
	function shell(handlers: Record<string, (args: unknown, options?: unknown) => unknown>) {
		const calls: [string, unknown, unknown][] = [];
		vi.stubGlobal('window', {
			__TAURI__: {
				core: {
					invoke: async (command: string, args?: unknown, options?: unknown) => {
						calls.push([command, args, options]);
						const handler = handlers[command];
						if (!handler) throw new Error(`Unexpected ${command}`);
						return handler(args, options);
					}
				}
			}
		});
		return calls;
	}
	const folder = { native: 'grant-1', name: 'Game' };

	test('stored native folders are links, and compare by grant', async () => {
		expect(isFolderHandle(folder)).toBe(true);
		expect(isFolderHandle({ name: 'Game' })).toBe(false);
		expect(await sameFolderEntry(folder, { native: 'grant-1', name: 'Renamed' })).toBe(true);
		expect(await sameFolderEntry(folder, { native: 'grant-2', name: 'Game' })).toBe(false);
	});

	test('a native grant needs no new permission until its record is gone', async () => {
		let check: unknown;
		shell({
			desktop_project_folder_check: () => {
				if (check) throw check;
			}
		});
		expect(await folderPermission(folder)).toBe('granted');
		check = 'project_folder_missing';
		expect(await folderPermission(folder)).toBe('granted');
		check = 'project_folder_unknown';
		expect(await folderPermission(folder)).toBe('denied');
	});

	test('writes stage, check and commit, and a changed file is discarded', async () => {
		const { nativeTarget } = await import('../../src/desktop/projectFolder.ts');
		const calls = shell({
			desktop_project_folder_stage: () => ({ stage: 'stage-1', createdHere: true }),
			desktop_project_folder_commit: () => undefined,
			desktop_project_folder_discard: () => undefined,
			desktop_project_folder_read: () => {
				throw 'project_file_not_found';
			}
		});
		const target = nativeTarget(folder);
		expect(await target.read('Hero/a.png')).toBeNull();
		const created = vi.fn();
		const unchanged = vi.fn(async () => true);
		await target.write('Hero/a b.png', new Uint8Array([1]), unchanged, false, created);
		expect(unchanged).toHaveBeenCalledWith(true);
		expect(created).toHaveBeenCalledOnce();
		expect(calls.map(([command]) => command)).toEqual([
			'desktop_project_folder_read',
			'desktop_project_folder_stage',
			'desktop_project_folder_commit'
		]);
		expect(calls[1][2]).toEqual({
			headers: {
				'x-pixeldoll-grant': 'grant-1',
				'x-pixeldoll-path': 'Hero%2Fa%20b.png',
				'x-pixeldoll-existing': '0'
			}
		});
		calls.length = 0;
		await expect(
			target.write('Hero/a.png', new Uint8Array([2]), async () => false, true)
		).rejects.toBeInstanceOf(ChangedError);
		expect(calls.map(([command]) => command)).toEqual([
			'desktop_project_folder_stage',
			'desktop_project_folder_discard'
		]);
		await expect(target.write('../a.png', new Uint8Array())).rejects.toThrow(/Unsafe/);
	});

	test('shell errors become the errors a browser folder throws', async () => {
		const { folderError } = await import('../../src/desktop/projectFolder.ts');
		expect(folderError('project_folder_missing')).toMatchObject({ name: 'NotFoundError' });
		expect(folderError('project_file_locked', 'a.png')).toMatchObject({
			name: 'NoModificationAllowedError'
		});
		expect(folderError('project_file_not_a_file', 'a.png')).toBeInstanceOf(NotAFileError);
		expect(folderError('project_folder_full')).toMatchObject({ name: 'QuotaExceededError' });
	});
});
