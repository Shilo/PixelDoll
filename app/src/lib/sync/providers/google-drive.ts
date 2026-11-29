import { isSyncFile, SYNC_FOLDERS } from './layout.ts';
// Google Drive adapter (scope drive.file): the cloud copy is a visible "PixelDoll" folder in the user's My Drive, found by
// an app property rather than its name so a rename or move keeps working. Drive addresses files by id and allows
// duplicate names, so paths are resolved through folder lookups and cached until a folder goes missing.
import { authorized, browserTransport, expectOk, type Classify, type Transport } from './http.ts';
import { SyncError, type Entry, type Provider, type TokenSource } from './types.ts';

const FILES = 'https://www.googleapis.com/drive/v3/files';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
const FOLDER = 'application/vnd.google-apps.folder';
const ROOT_QUERY = `appProperties has { key='pixeldollSync' and value='root' } and mimeType = '${FOLDER}' and trashed = false`;
/** Drive documents multipart uploads for files of 5 MB or less and resumable sessions above that. */
const MULTIPART_MAX = 5 * 1024 * 1024;
const FILE_FIELDS = 'id,name,size,md5Checksum,version,modifiedTime,createdTime,trashed';

interface DriveFile {
	id: string;
	name?: string;
	size?: string;
	md5Checksum?: string;
	version?: string;
	modifiedTime?: string;
	createdTime?: string;
	mimeType?: string;
	trashed?: boolean;
}
interface Cached {
	id: string;
	size: number;
	etag: string;
}

/** The root folder this adapter was using is gone (trashed or deleted by the user). The engine asks before rebuilding
 *  instead of reading the empty folder as "everything was deleted"; the adapter has already forgotten the root, so the
 *  next call creates a fresh one. */
export class RootMissingError extends SyncError {
	constructor() {
		super('missing', 'The PixelDoll folder in Google Drive was deleted or moved to the trash.');
		this.name = 'RootMissingError';
	}
}

class StaleFolderError extends SyncError {
	constructor() {
		super('failed', 'A Google Drive sync folder disappeared.');
	}
}

async function reasons(response: Response) {
	const body = (await response.json().catch(() => null)) as {
		error?: { errors?: { reason?: string }[] };
	} | null;
	return body?.error?.errors?.map((error) => error.reason ?? '') ?? [];
}
const RATE_LIMITED = ['rateLimitExceeded', 'userRateLimitExceeded'];
const FULL = ['storageQuotaExceeded', 'quotaExceeded'];

// Drive reports rate limits as 403 as well as 429, which the shared rules would not retry.
const classify: Classify = async (response) => {
	if (response.status !== 403 && response.status !== 429) return undefined;
	return (await reasons(response)).some((reason) => RATE_LIMITED.includes(reason))
		? 'retry'
		: undefined;
};
const classifyUpload: Classify = async (response) => {
	if (response.status !== 403 && response.status !== 429) return undefined;
	const found = await reasons(response);
	if (found.some((reason) => FULL.includes(reason)))
		return new SyncError('cloud-full', 'Your Google Drive storage is full.');
	return found.some((reason) => RATE_LIMITED.includes(reason)) ? 'retry' : undefined;
};

const quote = (value: string) => `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

/** Two devices can create the same folder at once; every device settles on the oldest so they share one. */
function oldest(files: DriveFile[]) {
	return files.toSorted(
		(a, b) => (a.createdTime ?? '').localeCompare(b.createdTime ?? '') || a.id.localeCompare(b.id)
	)[0];
}

/** Files rewritten in place by one device; a duplicate left by a lost race is stale, so the newest wins. Every other
 *  file is named by its content, so any duplicate is as good as another. */
const mutable = (path: string) => path === 'pixeldoll-sync.json' || path.startsWith('devices/');
function pick(files: DriveFile[], path: string) {
	if (!mutable(path)) return files[0];
	return files.toSorted((a, b) => (b.modifiedTime ?? '').localeCompare(a.modifiedTime ?? ''))[0];
}

const cached = (file: DriveFile, size = Number(file.size ?? 0)): Cached => ({
	id: file.id,
	size,
	etag: file.md5Checksum ?? file.version ?? ''
});

function split(path: string) {
	const cut = path.lastIndexOf('/');
	return { dir: cut < 0 ? '' : path.slice(0, cut), name: path.slice(cut + 1) };
}

export class GoogleDrive implements Provider {
	readonly kind = 'google' as const;
	private rootId: string | undefined;
	/** Folder path ("objects", "revs/rig-x") to id. */
	private folders = new Map<string, string>();
	private files = new Map<string, Cached>();

	constructor(
		private token: TokenSource,
		private transport: Transport = browserTransport
	) {}

	private request(url: string, init: RequestInit = {}, own: Classify = classify) {
		return authorized(url, init, this.token, this.transport, own);
	}

	private async query(q: string, fields = FILE_FIELDS) {
		const out: DriveFile[] = [];
		let pageToken: string | undefined;
		do {
			const params = new URLSearchParams({
				q,
				pageSize: '1000',
				fields: `nextPageToken,files(${fields})`
			});
			if (pageToken) params.set('pageToken', pageToken);
			const response = await expectOk(
				await this.request(`${FILES}?${params}`),
				'Listing Google Drive'
			);
			const page = (await response.json()) as { files: DriveFile[]; nextPageToken?: string };
			out.push(...page.files);
			pageToken = page.nextPageToken;
		} while (pageToken);
		return out;
	}

	/** The oldest folder matching `q`, created by `create` when there is none (and `create` is given). */
	private async settle(q: string, create?: () => Promise<void>) {
		const found = oldest(await this.query(q, 'id,createdTime'));
		if (found || !create) return found?.id;
		await create();
		// Re-read instead of using the new id: a device that created one at the same moment adopts the same oldest.
		return oldest(await this.query(q, 'id,createdTime'))?.id;
	}

	private async generateId() {
		const response = await this.request(`${FILES}/generateIds?count=1`);
		const { ids } = (await (
			await expectOk(response, 'Reserving a Google Drive file ID')
		).json()) as { ids?: string[] };
		if (!ids?.[0]) throw new SyncError('failed', 'Google Drive did not return a file ID.');
		return ids[0];
	}

	private async checkParentFailure(response: Response, parent: string | undefined) {
		if (response.status !== 404 || !parent) return;
		if (!(await this.isGone(parent))) return;
		await response.body?.cancel();
		throw new StaleFolderError();
	}

	private async finishCreate(
		response: Response,
		id: string,
		parent: string | undefined,
		what: string
	) {
		// A retry with the same generated ID conflicts if the first request committed.
		if (response.status === 409) {
			await response.body?.cancel();
			response = await this.request(`${FILES}/${id}?fields=${FILE_FIELDS}`);
		}
		await this.checkParentFailure(response, parent);
		return this.createdFile((await (await expectOk(response, what)).json()) as DriveFile, parent);
	}

	private async createdFile(file: DriveFile, parent: string | undefined) {
		if (file.trashed) {
			if (parent && (await this.isGone(parent))) throw new StaleFolderError();
			throw new SyncError('failed', 'The new Google Drive file was moved to the trash.');
		}
		return file;
	}

	private async createFolder(body: {
		name: string;
		parents?: string[];
		appProperties?: Record<string, string>;
	}) {
		const id = await this.generateId();
		const response = await this.request(`${FILES}?fields=id,trashed`, {
			method: 'POST',
			headers: { 'content-type': 'application/json; charset=UTF-8' },
			body: JSON.stringify({ ...body, id, mimeType: FOLDER })
		});
		await this.finishCreate(response, id, body.parents?.[0], 'Creating a Google Drive folder');
	}

	private async root(create: boolean) {
		this.rootId ??= await this.settle(
			ROOT_QUERY,
			create
				? () => this.createFolder({ name: 'PixelDoll', appProperties: { pixeldollSync: 'root' } })
				: undefined
		);
		return this.rootId;
	}

	private async folder(dir: string, create: boolean) {
		let id = await this.root(create);
		let path = '';
		for (const name of dir ? dir.split('/') : []) {
			if (!id) return undefined;
			path = path ? `${path}/${name}` : name;
			const known = this.folders.get(path);
			if (known) {
				id = known;
				continue;
			}
			const parent = id;
			id = await this.settle(
				`name = ${quote(name)} and ${quote(parent)} in parents and mimeType = '${FOLDER}' and trashed = false`,
				create ? () => this.createFolder({ name, parents: [parent] }) : undefined
			);
			if (id) this.folders.set(path, id);
			else if (parent !== this.rootId && (await this.isGone(parent))) throw new StaleFolderError();
		}
		return id;
	}

	private forgetChildren() {
		this.folders.clear();
		this.files.clear();
	}

	private forget() {
		this.rootId = undefined;
		this.forgetChildren();
	}

	private async isGone(id: string) {
		const response = await this.request(`${FILES}/${id}?fields=trashed`);
		if (response.status === 404) {
			await response.body?.cancel();
			return true;
		}
		const file = (await (await expectOk(response, 'Reading Google Drive')).json()) as DriveFile;
		return file.trashed === true;
	}

	/** An empty or missing answer under a root this adapter already used may mean the user trashed the whole folder
	 *  (its children then leave every listing); tell that apart from real deletes. */
	private async checkRoot() {
		const id = this.rootId;
		if (id && (await this.isGone(id))) {
			this.forget();
			throw new RootMissingError();
		}
	}

	private async recoverFolder<T>(action: () => Promise<T>) {
		for (let attempt = 0; ; attempt++) {
			try {
				return await action();
			} catch (error) {
				if (!(error instanceof StaleFolderError)) throw error;
				// Check before resolving again so a deleted root still requires the user's approval.
				await this.checkRoot();
				this.forgetChildren();
				if (attempt > 0) throw error;
			}
		}
	}

	private findFiles(dir: string, filter = '') {
		return this.recoverFolder(async () => {
			const parent = await this.folder(dir, false);
			const files = parent
				? await this.query(
						`${filter}${quote(parent)} in parents and mimeType != '${FOLDER}' and trashed = false`
					)
				: [];
			if (files.length) return files;
			// Empty listings already check for a deleted root. Check the parent instead when the
			// folder exists, since Drive also marks children of trashed folders as trashed.
			if (parent && dir) {
				if (await this.isGone(parent)) throw new StaleFolderError();
			} else await this.checkRoot();
			return files;
		});
	}

	private lookup(path: string) {
		const { dir, name } = split(path);
		return this.findFiles(dir, `name = ${quote(name)} and `);
	}

	async list(prefix: string) {
		const dir = prefix.slice(0, -1);
		const out: Entry[] = [];
		const groups = new Map<string, DriveFile[]>();
		for (const file of await this.findFiles(dir))
			groups.set(file.name ?? '', [...(groups.get(file.name ?? '') ?? []), file]);
		for (const path of this.files.keys()) if (split(path).dir === dir) this.files.delete(path);
		for (const [name, group] of groups) {
			const path = prefix + name;
			const file = cached(pick(group, path));
			this.files.set(path, file);
			out.push({ path, size: file.size, etag: file.etag });
		}
		return out;
	}

	/** The file's content, or null when Drive no longer has that id. */
	private async download(id: string) {
		const response = await this.request(`${FILES}/${id}?alt=media`);
		if (response.status === 404) {
			await response.body?.cancel();
			return null;
		}
		return new Uint8Array(
			await (await expectOk(response, 'Downloading from Google Drive')).arrayBuffer()
		);
	}

	async get(path: string) {
		const known = this.files.get(path);
		if (known) {
			const bytes = await this.download(known.id);
			if (bytes) return bytes;
			this.files.delete(path);
		}
		const match = pick(await this.lookup(path), path);
		if (!match) return null;
		const bytes = await this.download(match.id);
		if (!bytes) {
			await this.checkRoot();
			return null;
		}
		this.files.set(path, cached(match));
		return bytes;
	}

	private async uploadSession(session: string, body: Uint8Array<ArrayBuffer>) {
		const total = body.length;
		let offset = 0;
		let stalls = 0;
		for (;;) {
			let response = await authorized(
				session,
				{
					method: 'PUT',
					headers: { 'content-range': `bytes ${offset}-${total - 1}/${total}` },
					body: body.subarray(offset)
				},
				this.token,
				this.transport,
				classifyUpload,
				{ retryAmbiguous: false }
			).catch((error: unknown) => {
				if (
					!(error instanceof SyncError) ||
					error.code !== 'offline' ||
					globalThis.navigator?.onLine === false
				)
					throw error;
				return undefined;
			});
			// Query the session after an ambiguous write. It may already have committed the file.
			if (!response || response.status >= 500) {
				await response?.body?.cancel();
				response = await this.request(
					session,
					{ method: 'PUT', headers: { 'content-range': `bytes */${total}` } },
					classifyUpload
				);
			}
			if (response.status !== 308)
				return (await (await expectOk(response, 'Uploading to Google Drive')).json()) as DriveFile;

			const range = response.headers.get('range');
			await response.body?.cancel();
			const last = range === null ? undefined : /^bytes=0-(\d+)$/.exec(range)?.[1];
			const next = range === null ? 0 : Number(last) + 1;
			if (!Number.isSafeInteger(next) || next < offset || next >= total)
				throw new SyncError('failed', 'Google Drive returned an invalid upload range.');
			if (next === offset) {
				if (++stalls >= 4)
					throw new SyncError('failed', 'The Google Drive upload stopped making progress.');
				await this.transport.sleep(500 * 2 ** (stalls - 1));
			} else {
				offset = next;
				stalls = 0;
			}
		}
	}

	/** Create a file or replace file `id`'s content; null when an update target is no longer live. */
	private async upload(
		bytes: Uint8Array,
		id: string | undefined,
		metadata: { name?: string; parents?: string[] }
	) {
		const target = `${id ? `${UPLOAD}/${id}` : UPLOAD}?fields=${FILE_FIELDS}`;
		const method = id ? 'PATCH' : 'POST';
		const parent = metadata.parents?.[0];
		const body = bytes as Uint8Array<ArrayBuffer>;
		if (bytes.length <= MULTIPART_MAX) {
			const generated = id ? undefined : await this.generateId();
			const fields = generated ? { ...metadata, id: generated } : metadata;
			const boundary = `pixeldoll-${crypto.randomUUID()}`;
			const response = await this.request(
				`${target}&uploadType=multipart`,
				{
					method,
					headers: { 'content-type': `multipart/related; boundary=${boundary}` },
					body: new Blob([
						`--${boundary}\r\ncontent-type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(fields)}\r\n`,
						`--${boundary}\r\ncontent-type: application/octet-stream\r\n\r\n`,
						body,
						`\r\n--${boundary}--`
					])
				},
				classifyUpload
			);
			if (generated)
				return this.finishCreate(response, generated, parent, 'Uploading to Google Drive');
			if (response.status === 404) {
				await response.body?.cancel();
				return null;
			}
			const file = (await (
				await expectOk(response, 'Uploading to Google Drive')
			).json()) as DriveFile;
			return file.trashed ? null : file;
		}

		const start = await this.request(
			`${target}&uploadType=resumable`,
			{
				method,
				headers: {
					'content-type': 'application/json; charset=UTF-8',
					'x-upload-content-type': 'application/octet-stream',
					'x-upload-content-length': String(bytes.length)
				},
				body: JSON.stringify(metadata)
			},
			classifyUpload
		);
		if (id && start.status === 404) {
			await start.body?.cancel();
			return null;
		}
		await this.checkParentFailure(start, parent);
		await expectOk(start, 'Starting a Google Drive upload');
		const session = start.headers.get('location');
		if (!session) throw new SyncError('failed', 'Google Drive did not return an upload session.');
		// A missing session doesn't tell us whether the file exists or whether the last write committed.
		const file = await this.uploadSession(session, body);
		return id ? (file.trashed ? null : file) : this.createdFile(file, parent);
	}

	async put(path: string, bytes: Uint8Array) {
		const known = this.files.get(path)?.id;
		let file = known ? await this.upload(bytes, known, {}) : null;
		if (!file && mutable(path)) {
			// A file another device may have written is looked up first so it is replaced in place.
			const match = pick(await this.lookup(path), path);
			if (match && match.id !== known) file = await this.upload(bytes, match.id, {});
		}
		file ??= await this.recoverFolder(async () => {
			const { dir, name } = split(path);
			const parent = await this.folder(dir, true);
			if (!parent) throw new SyncError('failed', 'The Google Drive folder could not be created.');
			return (await this.upload(bytes, undefined, { name, parents: [parent] })) as DriveFile;
		});
		const entry = cached(file, bytes.length);
		this.files.set(path, entry);
		return { path, size: entry.size, etag: entry.etag };
	}

	private async remove(id: string) {
		const response = await this.request(`${FILES}/${id}`, { method: 'DELETE' });
		if (response.status === 404) await response.body?.cancel();
		else await expectOk(response, 'Deleting from Google Drive');
	}

	async del(path: string) {
		const known = this.files.get(path);
		this.files.delete(path);
		for (const id of known ? [known.id] : (await this.lookup(path)).map((file) => file.id))
			await this.remove(id);
	}

	async destroy() {
		const roots = await this.query(ROOT_QUERY, 'id');
		const markers: string[] = [];
		const children = (parent: string) =>
			this.query(`${quote(parent)} in parents and trashed = false`, 'id,name,mimeType');
		const removeFiles = async (parent: string, folder: string) => {
			for (const file of await children(parent))
				if (file.name && file.mimeType !== FOLDER && isSyncFile(`${folder}/${file.name}`))
					await this.remove(file.id);
		};
		for (const root of roots) {
			for (const entry of await children(root.id)) {
				const folder = SYNC_FOLDERS.find((name) => name === entry.name);
				if (entry.name === 'pixeldoll-sync.json' && entry.mimeType !== FOLDER)
					markers.push(entry.id);
				else if (entry.mimeType === FOLDER) {
					if (folder === 'revs') {
						for (const dir of await children(entry.id))
							if (dir.name && dir.mimeType === FOLDER)
								await removeFiles(dir.id, `revs/${dir.name}`);
					} else if (folder) await removeFiles(entry.id, folder);
				}
			}
		}
		for (const id of markers) await this.remove(id);
		this.forget();
	}
}

export async function driveAccount(token: TokenSource, transport: Transport = browserTransport) {
	const response = await authorized(
		'https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)',
		{},
		token,
		transport,
		classify
	);
	const body = (await (await expectOk(response, 'Reading the Google account')).json()) as {
		user?: { emailAddress?: string };
	};
	if (!body.user?.emailAddress)
		throw new SyncError('failed', 'Google did not return the account email.');
	return { email: body.user.emailAddress };
}
