import { sha256 } from '../../image/hash.ts';
import { isSyncFile, SYNC_FOLDERS } from './layout.ts';
// Dropbox adapter (App folder access): the app folder is the root, so a path maps to "/<path>" and Dropbox creates
// missing folders on upload. Content calls pass their argument in the `arg` URL parameter, which Dropbox documents for
// browsers and which sidesteps the header's escaping rules; the Authorization header still makes every call preflighted.
import { authorized, browserTransport, expectOk, type Classify, type Transport } from './http.ts';
import { SyncError, type Entry, type Provider, type TokenSource } from './types.ts';

const RPC = 'https://api.dropboxapi.com/2/';
const CONTENT = 'https://content.dropboxapi.com/2/';
/** files/upload accepts up to 150 MiB; larger files go through an upload session in chunks this size so one failed
 *  request never resends much. */
const CHUNK = 8 * 1024 * 1024;

interface Metadata {
	'.tag': 'file' | 'folder' | 'deleted';
	name: string;
	size?: number;
	rev?: string;
	id?: string;
	content_hash?: string;
}

/** Dropbox hashes the concatenated binary SHA-256 digests of consecutive 4 MiB blocks. */
async function contentHash(bytes: Uint8Array) {
	const blockSize = 4 * 1024 * 1024;
	const digests = new Uint8Array(Math.ceil(bytes.length / blockSize) * 32);
	for (let start = 0; start < bytes.length; start += blockSize) {
		const block = bytes.subarray(start, start + blockSize) as Uint8Array<ArrayBuffer>;
		const digest = await crypto.subtle.digest('SHA-256', block);
		digests.set(new Uint8Array(digest), (start / blockSize) * 32);
	}
	return sha256(digests);
}

/** Every `.tag` in a Dropbox error, e.g. {path: {reason: {.tag: insufficient_space}}}; the nesting differs per route. */
function tags(value: unknown, out = new Set<string>()) {
	if (value && typeof value === 'object')
		for (const [key, inner] of Object.entries(value))
			if (key === '.tag' && typeof inner === 'string') out.add(inner);
			else tags(inner, out);
	return out;
}
async function errorTags(response: Response) {
	if (response.status !== 409) return new Set<string>();
	const body = (await response
		.clone()
		.json()
		.catch(() => null)) as { error?: unknown } | null;
	return tags(body?.error);
}

interface SessionOffsetError {
	'.tag'?: string;
	correct_offset?: number;
}

async function correctOffset(response: Response) {
	if (response.status !== 409) return undefined;
	const body = (await response
		.clone()
		.json()
		.catch(() => null)) as {
		error?: SessionOffsetError & { lookup_failed?: SessionOffsetError };
	} | null;
	const error = body?.error;
	const offsetError = error?.['.tag'] === 'lookup_failed' ? error.lookup_failed : error;
	return offsetError?.['.tag'] === 'incorrect_offset' ? offsetError.correct_offset : undefined;
}

const classify: Classify = async (response) => {
	const found = await errorTags(response);
	if (found.has('insufficient_space')) return new SyncError('cloud-full', 'Your Dropbox is full.');
	return found.has('too_many_write_operations') ? 'retry' : undefined;
};

/** A 409 path/not_found (or path_lookup/not_found): the file or folder does not exist. */
async function missing(response: Response) {
	if (!(await errorTags(response)).has('not_found')) return false;
	await response.body?.cancel();
	return true;
}

export class Dropbox implements Provider {
	readonly kind = 'dropbox' as const;
	private readonly cooldown = { until: 0 };

	constructor(
		private token: TokenSource,
		private transport: Transport = browserTransport
	) {}

	private rpc(route: string, arg: object) {
		return authorized(
			RPC + route,
			{
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify(arg)
			},
			this.token,
			this.transport,
			classify,
			{ cooldown: this.cooldown }
		);
	}

	private content(route: string, arg: object, bytes?: Uint8Array) {
		return authorized(
			`${CONTENT}${route}?arg=${encodeURIComponent(JSON.stringify(arg))}`,
			bytes
				? {
						method: 'POST',
						headers: { 'content-type': 'application/octet-stream' },
						body: bytes as Uint8Array<ArrayBuffer>
					}
				: { method: 'POST' },
			this.token,
			this.transport,
			classify,
			{
				retryAmbiguous: route !== 'files/upload' && route !== 'files/upload_session/finish',
				cooldown: this.cooldown
			}
		);
	}

	/** Every entry directly in `folder` ("" for the root), every page; null when the folder does not exist. */
	private async entries(folder: string) {
		const out: Metadata[] = [];
		let response = await this.rpc('files/list_folder', { path: folder, recursive: false });
		if (await missing(response)) return null;
		for (;;) {
			const page = (await (await expectOk(response, 'Listing Dropbox')).json()) as {
				entries: Metadata[];
				cursor: string;
				has_more: boolean;
			};
			out.push(...page.entries);
			if (!page.has_more) return out;
			response = await this.rpc('files/list_folder/continue', { cursor: page.cursor });
		}
	}

	async list(prefix: string) {
		const out: Entry[] = [];
		for (const entry of (await this.entries(prefix ? `/${prefix.slice(0, -1)}` : '')) ?? [])
			if (entry['.tag'] === 'file')
				out.push({ path: prefix + entry.name, size: entry.size ?? 0, etag: entry.rev ?? '' });
		return out;
	}

	async get(path: string) {
		const response = await this.content('files/download', { path: `/${path}` });
		if (await missing(response)) return null;
		return new Uint8Array(
			await (await expectOk(response, 'Downloading from Dropbox')).arrayBuffer()
		);
	}

	private async metadata(path: string) {
		const response = await this.rpc('files/get_metadata', { path });
		if (await missing(response)) return null;
		return (await (await expectOk(response, 'Reading Dropbox file metadata')).json()) as Metadata;
	}

	private async finishUpload(
		session_id: string,
		offset: number,
		commit: { path: string; mode: string; mute: boolean },
		bytes: Uint8Array
	): Promise<Metadata> {
		const finish = (at: number) =>
			this.content(
				'files/upload_session/finish',
				{ cursor: { session_id, offset: at }, commit },
				bytes.subarray(at)
			);
		return this.confirmUpload(commit.path, bytes, async () => {
			const response = await finish(offset);
			// A new commit attempt is safe only if the open session accounts for the remaining bytes.
			if (!response.ok && (await correctOffset(response)) === bytes.length) {
				await response.body?.cancel();
				return finish(bytes.length);
			}
			return response;
		});
	}

	private async confirmUpload(path: string, bytes: Uint8Array, send: () => Promise<Response>) {
		let response: Response | undefined;
		try {
			response = await send();
			return (await (await expectOk(response, 'Uploading to Dropbox')).json()) as Metadata;
		} catch (error) {
			const offline = error instanceof SyncError && error.code === 'offline';
			if (!offline && !(response && (response.ok || response.status >= 500))) throw error;
			// A lost response can still have committed. Confirm the destination without replaying the overwrite.
			const file = await this.metadata(path).catch(() => null);
			if (
				file?.['.tag'] === 'file' &&
				file.rev &&
				file.content_hash &&
				file.content_hash === (await contentHash(bytes))
			)
				return file;
			throw error;
		}
	}

	async put(path: string, bytes: Uint8Array) {
		const commit = { path: `/${path}`, mode: 'overwrite', mute: true };
		let file: Metadata;
		if (bytes.length <= CHUNK) {
			file = await this.confirmUpload(commit.path, bytes, () =>
				this.content('files/upload', commit, bytes)
			);
		} else {
			const start = await this.content('files/upload_session/start', {}, bytes.subarray(0, CHUNK));
			const { session_id } = (await (
				await expectOk(start, 'Starting a Dropbox upload')
			).json()) as {
				session_id: string;
			};
			let offset = CHUNK;
			for (; offset + CHUNK < bytes.length; offset += CHUNK) {
				const append = await this.content(
					'files/upload_session/append_v2',
					{ cursor: { session_id, offset } },
					bytes.subarray(offset, offset + CHUNK)
				);
				// A lost append response can be retried at the same cursor. Dropbox reports the accepted end.
				if (!append.ok && (await correctOffset(append)) !== offset + CHUNK)
					await expectOk(append, 'Uploading to Dropbox');
				await append.body?.cancel();
			}
			file = await this.finishUpload(session_id, offset, commit, bytes);
		}
		return { path, size: bytes.length, etag: file.rev ?? '' };
	}

	async del(path: string) {
		await this.deleteFile(await this.metadata(`/${path}`));
	}

	private async deleteFile(file: Metadata | null) {
		if (file?.['.tag'] !== 'file') return;
		if (!file.id?.startsWith('id:') || !file.rev)
			throw new SyncError(
				'failed',
				'Dropbox did not return the file ID and revision for deletion.'
			);
		// An ID can't select a replacement at the old path, and a move or edit changes its revision.
		const response = await this.rpc('files/delete_v2', { path: file.id, parent_rev: file.rev });
		if (await missing(response)) return;
		await (await expectOk(response, 'Deleting from Dropbox')).body?.cancel();
	}

	async destroy() {
		const marker = await this.metadata('/pixeldoll-sync.json');
		const removeFiles = async (folder: string) => {
			for (const entry of (await this.entries(`/${folder}`)) ?? []) {
				const path = `${folder}/${entry.name}`;
				if (isSyncFile(path)) await this.deleteFile(entry);
			}
		};
		for (const folder of SYNC_FOLDERS) {
			if (folder === 'revs') {
				for (const entry of (await this.entries('/revs')) ?? [])
					if (entry['.tag'] === 'folder') await removeFiles(`revs/${entry.name}`);
			} else await removeFiles(folder);
		}
		// Keep the marker until every known file was removed so an interrupted delete can be retried.
		await this.deleteFile(marker);
	}
}

/** End this device's sign-in at Dropbox. It covers one refresh token and the access tokens made from it, so the user's
 *  other devices stay connected. */
export async function revokeDropbox(token: TokenSource, transport: Transport = browserTransport) {
	const response = await authorized(
		`${RPC}auth/token/revoke`,
		{ method: 'POST' },
		token,
		transport,
		classify
	);
	await expectOk(response, 'Ending the Dropbox sign-in');
}

export async function dropboxAccount(token: TokenSource, transport: Transport = browserTransport) {
	const response = await authorized(
		`${RPC}users/get_current_account`,
		{ method: 'POST' },
		token,
		transport,
		classify
	);
	const body = (await (await expectOk(response, 'Reading the Dropbox account')).json()) as {
		email?: string;
	};
	if (!body.email) throw new SyncError('failed', 'Dropbox did not return the account email.');
	return { email: body.email };
}
