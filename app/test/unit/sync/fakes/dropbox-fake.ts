// An in-memory Dropbox app folder as a fetch function: RPC routes with JSON bodies, content routes with the `arg` URL
// parameter, implicit folders, cursor paging with small pages, revs, upload sessions with offset checks, a storage quota
// and the documented 409 error shapes, plus failures injected into the next requests.
import { createHash } from 'node:crypto';
import { FakeHttp, json, type Fault } from './drive-fake.ts';

/** files/upload and every upload session request carry at most 150 MiB. */
const MAX_PAYLOAD = 150 * 1024 * 1024;

const conflict = (summary: string, error: unknown) => json(409, { error_summary: summary, error });
const notFound = (route: 'path' | 'path_lookup') =>
	conflict(`${route}/not_found/`, { '.tag': route, [route]: { '.tag': 'not_found' } });

function contentHash(bytes: Uint8Array) {
	const blockSize = 4 * 1024 * 1024;
	const hash = createHash('sha256');
	for (let start = 0; start < bytes.length; start += blockSize)
		hash.update(
			createHash('sha256')
				.update(bytes.subarray(start, start + blockSize))
				.digest()
		);
	return hash.digest('hex');
}

interface File {
	bytes: Uint8Array;
	id: string;
	rev: string;
}

export class DropboxFake extends FakeHttp {
	pageSize = 3;
	quota = Infinity;
	email = 'someone@example.com';
	/** Lowercase "/a/b.json" to content. */
	files = new Map<string, File>();
	folders = new Set<string>();
	private revs = 0;
	private sessions = new Map<string, { chunks: Uint8Array[]; closed: boolean }>();
	loseAppendResponse = false;
	finishFault?: { failure: 'network' | '503'; committed: boolean };
	finishWithoutCommit = false;
	beforeDelete?: () => Promise<void>;

	used() {
		let size = 0;
		for (const file of this.files.values()) size += file.bytes.length;
		return size;
	}

	private metadata(path: string, file?: File) {
		const common = { name: path.slice(path.lastIndexOf('/') + 1), path_lower: path };
		return file
			? { ...common, '.tag': 'file', id: file.id, rev: file.rev, size: file.bytes.length }
			: { ...common, '.tag': 'folder' };
	}

	private children(folder: string) {
		const inside = (path: string) =>
			path.startsWith(`${folder}/`) && !path.slice(folder.length + 1).includes('/');
		return [
			...[...this.folders].filter(inside).map((path) => this.metadata(path)),
			...[...this.files]
				.filter(([path]) => inside(path))
				.map(([path, file]) => this.metadata(path, file))
		];
	}

	private page(folder: string, offset: number) {
		const all = this.children(folder);
		const end = offset + this.pageSize;
		return json(200, {
			entries: all.slice(offset, end),
			cursor: JSON.stringify({ folder, offset: end }),
			has_more: end < all.length
		});
	}

	private write(path: string, bytes: Uint8Array) {
		const old = this.files.get(path);
		if (this.used() - (old?.bytes.length ?? 0) + bytes.length > this.quota)
			return conflict('path/insufficient_space/', {
				'.tag': 'path',
				path: { reason: { '.tag': 'insufficient_space' }, upload_session_id: '' }
			});
		for (let cut = path.indexOf('/', 1); cut > 0; cut = path.indexOf('/', cut + 1))
			this.folders.add(path.slice(0, cut));
		const rev = (++this.revs).toString(16).padStart(9, '0');
		const file = { bytes, rev, id: old?.id ?? `id:${rev}` };
		this.files.set(path, file);
		return json(200, this.metadata(path, file));
	}

	fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
		const url = new URL(String(input));
		const fault: Fault | undefined = this.record(url.href, init);
		if (fault) {
			const tag = fault.reason ?? (fault.status === 429 ? 'too_many_requests' : 'other');
			return json(fault.status, { error_summary: `${tag}/`, error: { '.tag': tag } });
		}
		const route = url.pathname.slice('/2/'.length);
		const body = new Uint8Array(await new Response(init?.body ?? null).arrayBuffer());
		const content = url.hostname === 'content.dropboxapi.com';
		if (content && body.length > MAX_PAYLOAD)
			return conflict('payload_too_large/', { '.tag': 'payload_too_large' });
		const raw = content
			? url.searchParams.get('arg')
			: body.length
				? new TextDecoder().decode(body)
				: null;
		const arg = raw ? JSON.parse(raw) : {};
		const path = typeof arg.path === 'string' ? arg.path.toLowerCase() : '';

		switch (route) {
			case 'users/get_current_account':
				return json(200, { email: this.email, account_id: 'dbid:test-account' });
			case 'auth/token/revoke':
				return json(200, null);
			case 'files/list_folder':
				if (path && !this.folders.has(path)) return notFound('path');
				return this.page(path, 0);
			case 'files/list_folder/continue': {
				const cursor = JSON.parse(arg.cursor) as { folder: string; offset: number };
				return this.page(cursor.folder, cursor.offset);
			}
			case 'files/get_metadata': {
				const file = this.files.get(path);
				if (file)
					return json(200, { ...this.metadata(path, file), content_hash: contentHash(file.bytes) });
				return this.folders.has(path) ? json(200, this.metadata(path)) : notFound('path');
			}
			case 'files/download': {
				const file = this.files.get(path);
				if (!file) return notFound('path');
				return new Response(file.bytes.slice(), {
					headers: { 'dropbox-api-result': JSON.stringify({ path_lower: path, rev: file.rev }) }
				});
			}
			case 'files/upload':
				return this.write(arg.path.toLowerCase(), body);
			case 'files/upload_session/start': {
				const id = `session${this.sessions.size + 1}`;
				this.sessions.set(id, { chunks: [body], closed: false });
				return json(200, { session_id: id });
			}
			case 'files/upload_session/append_v2':
			case 'files/upload_session/finish': {
				const session = this.sessions.get(arg.cursor.session_id);
				const finish = route.endsWith('finish');
				const lookupError = (tag: string, detail: object = {}) => {
					const error = { '.tag': tag, ...detail };
					return finish
						? conflict(`lookup_failed/${tag}/`, { '.tag': 'lookup_failed', lookup_failed: error })
						: conflict(`${tag}/`, error);
				};
				if (!session) return lookupError('not_found');
				if (session.closed) return lookupError('closed');
				const { chunks } = session;
				const length = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
				if (finish && this.finishWithoutCommit) {
					this.finishWithoutCommit = false;
					chunks.push(body);
					return lookupError('incorrect_offset', { correct_offset: length + body.length });
				}
				if (arg.cursor.offset !== length)
					return lookupError('incorrect_offset', { correct_offset: length });
				chunks.push(body);
				if (!finish) {
					if (this.loseAppendResponse) {
						this.loseAppendResponse = false;
						throw new TypeError('Connection dropped after append');
					}
					return new Response(null, { status: 200 });
				}
				const fault = this.finishFault;
				this.finishFault = undefined;
				const loseResponse = (failure: 'network' | '503') => {
					if (failure === 'network') throw new TypeError('Connection dropped during finish');
					return json(503, {});
				};
				if (fault && !fault.committed) return loseResponse(fault.failure);
				const all = new Uint8Array(length + body.length);
				let at = 0;
				for (const chunk of chunks) all.set(chunk, (at += chunk.length) - chunk.length);
				const result = this.write(arg.commit.path.toLowerCase(), all);
				session.closed = result.ok;
				if (result.ok && fault) return loseResponse(fault.failure);

				return result;
			}
			case 'files/delete_v2': {
				const beforeDelete = this.beforeDelete;
				this.beforeDelete = undefined;
				await beforeDelete?.();
				const target = arg.path.startsWith('id:')
					? [...this.files].find(([, file]) => file.id === arg.path)?.[0]
					: path;
				if (!target) return notFound('path_lookup');
				const folder = this.folders.has(target);
				const file = this.files.get(target);
				if (!folder && !file) return notFound('path_lookup');
				if (arg.parent_rev !== undefined && arg.parent_rev !== file?.rev)
					return conflict('path_write/conflict/', {
						'.tag': 'path_write',
						path_write: { '.tag': 'conflict', conflict: { '.tag': folder ? 'folder' : 'file' } }
					});
				if (folder) {
					for (const key of [...this.files.keys(), ...this.folders])
						if (key === target || key.startsWith(`${target}/`)) {
							this.files.delete(key);
							this.folders.delete(key);
						}
				} else this.files.delete(target);
				return json(200, { metadata: this.metadata(target, file) });
			}
		}
		throw new Error(`Unexpected Dropbox request: ${route}`);
	};
}
