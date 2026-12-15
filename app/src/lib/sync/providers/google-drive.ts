import { sha256 } from '../../image/hash.ts';
import { isSyncFile, SYNC_FOLDERS } from './layout.ts';
// Google Drive adapter (scope drive.file): the cloud copy is a visible "PixelDoll" folder in the user's My Drive, found by
// an app property rather than its name so a rename or move keeps working. Drive addresses files by id and allows
// duplicate names, so paths are resolved through folder lookups and cached until a folder goes missing.
import { authorized, browserTransport, expectOk, type Classify, type Transport } from './http.ts';
import { SyncError, type Entry, type Provider, type TokenSource } from './types.ts';

const FILES = 'https://www.googleapis.com/drive/v3/files';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
const FOLDER = 'application/vnd.google-apps.folder';
const ROOT_RECHECK_MS = 5 * 60_000;
const ROOT_QUERY = `appProperties has { key='pixeldollSync' and value='root' } and mimeType = '${FOLDER}' and trashed = false`;
const MARKER = 'pixeldoll-sync.json';
/** Drive documents multipart uploads for files of 5 MB or less and resumable sessions above that. */
const MULTIPART_MAX = 5 * 1024 * 1024;
const FILE_FIELDS = 'id,name,size,md5Checksum,version,modifiedTime,createdTime,trashed';

interface DriveFile {
	id: string;
	name?: string;
	size?: string;
	md5Checksum?: string;
	sha256Checksum?: string;
	parents?: string[];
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

/** Devices that see the same candidates pick the same folder. */
function oldest(files: DriveFile[]) {
	return files.toSorted(
		(a, b) =>
			(a.createdTime ?? '\uffff').localeCompare(b.createdTime ?? '\uffff') ||
			a.id.localeCompare(b.id)
	)[0];
}

/** Files rewritten in place by one device; a duplicate left by a lost race is stale, so the newest wins. Every other
 *  file is named by its content, so any duplicate is as good as another. */
const mutable = (path: string) => path === MARKER || path.startsWith('devices/');
function pick(files: DriveFile[], path: string) {
	if (!mutable(path)) return files[0];
	return files.toSorted(
		(a, b) => (b.modifiedTime ?? '').localeCompare(a.modifiedTime ?? '') || a.id.localeCompare(b.id)
	)[0];
}

const cached = (file: DriveFile, size = Number(file.size ?? 0)): Cached => ({
	id: file.id,
	size,
	etag: file.md5Checksum ?? `${file.id}:${file.version ?? ''}`
});

function split(path: string) {
	const cut = path.lastIndexOf('/');
	return { dir: cut < 0 ? '' : path.slice(0, cut), name: path.slice(cut + 1) };
}

function sessionUrl(start: Response, target: string) {
	const location = start.headers.get('location');
	if (!location) return null;
	const session = URL.parse(location);
	const endpoint = new URL(target);
	// Keep authorized requests within the upload endpoint allowed by the app's connect-src.
	if (
		!session ||
		session.origin !== endpoint.origin ||
		session.pathname !== endpoint.pathname ||
		session.username ||
		session.password ||
		session.hash ||
		!session.searchParams.get('upload_id')
	)
		throw new SyncError('failed', 'Google Drive returned an invalid upload session URL.');
	return session.href;
}

function uncertainUpload(response: Response | undefined) {
	return !response || response.status >= 500 || [404, 409, 410].includes(response.status);
}

export class GoogleDrive implements Provider {
	readonly kind = 'google' as const;
	private rootId: string | undefined;
	private rootCheckAfter = 0;
	private roots: DriveFile[] = [];
	private folders = new Map<string, { files: DriveFile[]; checkAfter: number }>();
	private readonly reservedIds: string[] = [];
	private files = new Map<string, Cached>();
	private objectScan?: Promise<void>;
	private cacheGeneration = 0;

	constructor(
		private token: TokenSource,
		private transport: Transport = browserTransport
	) {}

	private request(url: string, init: RequestInit = {}, own: Classify = classify) {
		return authorized(url, init, this.token, this.transport, own);
	}

	private async query(q: string, fields = FILE_FIELDS, firstPageOnly = false) {
		const out: DriveFile[] = [];
		let pageToken: string | undefined;
		do {
			const params = new URLSearchParams({
				q,
				pageSize: '1000',
				fields: `nextPageToken,files(${fields})`
			});
			if (pageToken) params.set('pageToken', pageToken);
			const response = await this.request(`${FILES}?${params}`);
			if (firstPageOnly && response.status === 400) {
				// If Drive rejects the optional broad query, the targeted lookup can still run.
				await response.body?.cancel();
				return out;
			}
			await expectOk(response, 'Listing Google Drive');
			const page = (await response.json()) as { files: DriveFile[]; nextPageToken?: string };
			out.push(...page.files);
			pageToken = page.nextPageToken;
		} while (pageToken && !firstPageOnly);
		return out;
	}

	private async generateId() {
		const reserved = this.reservedIds.pop();
		if (reserved) return reserved;
		// Keep the ID on each logical create for retries, while avoiding one reservation round trip per file.
		const response = await this.request(`${FILES}/generateIds?count=32`);
		const { ids } = (await (
			await expectOk(response, 'Reserving a Google Drive file ID')
		).json()) as { ids?: string[] };
		const [id, ...spare] = ids ?? [];
		if (!id) throw new SyncError('failed', 'Google Drive did not return a file ID.');
		this.reservedIds.push(...spare);
		return id;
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
		const response = await this.request(`${FILES}?fields=id,createdTime,trashed`, {
			method: 'POST',
			headers: { 'content-type': 'application/json; charset=UTF-8' },
			body: JSON.stringify({ ...body, id, mimeType: FOLDER })
		});
		return this.finishCreate(response, id, body.parents?.[0], 'Creating a Google Drive folder');
	}

	private async rootFolders(create: boolean) {
		if (this.rootId && this.roots.length && Date.now() < this.rootCheckAfter) return this.roots;
		const roots = await this.query(ROOT_QUERY, 'id,createdTime');
		for (const known of this.roots) {
			if (roots.some(({ id }) => id === known.id)) continue;
			if (!(await this.isGone(known.id))) roots.push(known);
			else {
				this.forget();
				throw new RootMissingError();
			}
		}
		if (!roots.length && create) {
			const created = await this.createFolder({
				name: 'PixelDoll',
				appProperties: { pixeldollSync: 'root' }
			});
			roots.push(...(await this.query(ROOT_QUERY, 'id,createdTime')));
			if (!roots.some(({ id }) => id === created.id)) roots.push(created);
		}
		if (roots.length > 1) await this.checkSplitFormats(roots);
		this.rootId ??= oldest(roots)?.id;
		if (
			roots.length !== this.roots.length ||
			roots.some(({ id }) => !this.roots.some((previous) => previous.id === id))
		)
			this.folders.clear();
		this.roots = roots;
		this.rootCheckAfter = Date.now() + ROOT_RECHECK_MS;
		return roots;
	}

	private async checkSplitFormats(roots: DriveFile[]) {
		let format: string | undefined;
		for (const { id } of roots) {
			const markers = await this.query(
				`name = ${quote(MARKER)} and ${quote(id)} in parents and mimeType != '${FOLDER}' and trashed = false`,
				'id'
			);
			for (const marker of markers) {
				const bytes = await this.download(marker.id);
				if (!bytes) continue;
				const digest = await sha256(bytes);
				if (format && digest !== format)
					throw new SyncError(
						'update',
						'The PixelDoll folders in Google Drive use different formats.'
					);
				format = digest;
			}
		}
	}

	private async folder(dir: string, create: boolean) {
		let parents = await this.rootFolders(create);
		let path = '';
		for (const name of dir ? dir.split('/') : []) {
			if (!parents.length) break;
			path = path ? `${path}/${name}` : name;
			const known = this.folders.get(path);
			if (known && Date.now() < known.checkAfter) {
				parents = known.files;
				continue;
			}
			const query = (parent: string) =>
				this.query(
					`name = ${quote(name)} and ${quote(parent)} in parents and mimeType = '${FOLDER}' and trashed = false`,
					'id,createdTime'
				);
			const matches: DriveFile[] = [];
			for (const { id } of parents) matches.push(...(await query(id)));
			for (const file of known?.files ?? []) {
				if (matches.some(({ id }) => id === file.id)) continue;
				if (!(await this.isGone(file.id))) matches.push(file);
			}
			if (!matches.length && create) {
				const parent = oldest(parents)!.id;
				const created = await this.createFolder({ name, parents: [parent] });
				matches.push(...(await query(parent)));
				if (!matches.some(({ id }) => id === created.id)) matches.push(created);
			}
			if (!matches.length) {
				for (const { id } of parents) if (await this.isGone(id)) throw new StaleFolderError();
			} else {
				this.folders.set(path, { files: matches, checkAfter: Date.now() + ROOT_RECHECK_MS });
			}
			parents = matches;
		}
		return parents;
	}

	private forgetChildren() {
		this.folders.clear();
		this.files.clear();
		this.cacheGeneration++;
	}

	private forget() {
		this.rootId = undefined;
		this.roots = [];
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
				this.rootCheckAfter = 0;
				this.forgetChildren();
				if (attempt > 0) throw error;
			}
		}
	}

	private findFiles(dir: string, filter = '', firstPageOnly = false) {
		return this.recoverFolder(async () => {
			const parents = await this.folder(dir, false);
			const files: DriveFile[] = [];
			for (const { id } of parents) {
				const found = await this.query(
					`${filter}${quote(id)} in parents and mimeType != '${FOLDER}' and trashed = false`,
					FILE_FIELDS,
					firstPageOnly
				);
				if (!found.length && (await this.isGone(id))) throw new StaleFolderError();
				files.push(...found);
			}
			if (!parents.length) await this.checkRoot();
			return files;
		});
	}

	private lookup(path: string) {
		const { dir, name } = split(path);
		return this.findFiles(dir, `name = ${quote(name)} and `);
	}

	private async prefetchObjectIds() {
		const generation = this.cacheGeneration;
		// Bound the cost for warm clients that only need one item from a large library.
		const files = await this.findFiles('objects', '', true);
		if (generation !== this.cacheGeneration) return;
		for (const file of files) {
			const path = `objects/${file.name}`;
			if (isSyncFile(path) && !this.files.has(path)) this.files.set(path, cached(file));
		}
	}

	async list(prefix: string) {
		const dir = prefix.slice(0, -1);
		const out: Entry[] = [];
		const groups = new Map<string, DriveFile[]>();
		for (const file of await this.findFiles(dir))
			groups.set(file.name ?? '', [...(groups.get(file.name ?? '') ?? []), file]);
		for (const path of this.files.keys())
			if (split(path).dir === dir || (dir === 'devices' && path.startsWith(prefix)))
				this.files.delete(path);
		for (const [name, group] of groups) {
			const path = prefix + name;
			const selected = pick(group, path);
			const file = cached(selected);
			this.files.set(path, file);
			out.push({ path, size: file.size, etag: file.etag });
			if (prefix !== 'devices/') continue;
			for (const alternate of group) {
				if (
					alternate.id === selected.id ||
					(selected.md5Checksum && alternate.md5Checksum === selected.md5Checksum)
				)
					continue;
				// Old split libraries can contain independently updated copies of one device's heads.
				// Give each copy a distinct read identity so reconciliation sees every revision.
				const copy = `${path}/${alternate.id}`;
				const entry = cached(alternate);
				this.files.set(copy, entry);
				out.push({ path: copy, size: entry.size, etag: entry.etag });
			}
		}
		return out;
	}

	/** The file's content, or null when Drive no longer has that id. */
	private async download(id: string, cache?: RequestCache) {
		const response = await this.request(`${FILES}/${id}?alt=media`, { cache });
		if (response.status === 404) {
			await response.body?.cancel();
			return null;
		}
		return new Uint8Array(
			await (await expectOk(response, 'Downloading from Google Drive')).arrayBuffer()
		);
	}

	private async downloadAlternateHead(path: string, id: string) {
		// An alternate head can still exist after a lagging listing drops its cache entry.
		const response = await this.request(`${FILES}/${id}?fields=name,parents,trashed,mimeType`);
		if (response.status === 404) {
			await response.body?.cancel();
			return null;
		}
		const file = (await (await expectOk(response, 'Reading Google Drive')).json()) as DriveFile;
		if (file.trashed || file.name !== split(path).name || file.mimeType === FOLDER) return null;
		const folders = await this.folder('devices', false);
		if (!folders.some((folder) => file.parents?.includes(folder.id))) return null;
		return this.download(id);
	}

	async get(path: string) {
		if (!this.files.has(path) && path.startsWith('objects/') && isSyncFile(path)) {
			// Parallel reads share the scan. The lookup below covers items absent from its results.
			const generation = this.cacheGeneration;
			const scan = (this.objectScan ??= this.prefetchObjectIds());
			try {
				await scan;
			} catch (error) {
				if (this.objectScan === scan) this.objectScan = undefined;
				throw error;
			}
			if (generation !== this.cacheGeneration && this.objectScan === scan)
				this.objectScan = undefined;
		}
		const known = this.files.get(path);
		if (known) {
			const bytes = await this.download(known.id);
			if (bytes) return bytes;
			this.files.delete(path);
		}
		const { dir, name } = split(path);
		if (dir.startsWith('devices/') && isSyncFile(dir) && /^[\w-]+$/.test(name)) {
			const bytes = await this.downloadAlternateHead(dir, name);
			if (!bytes) await this.checkRoot();
			return bytes;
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

	private async resumableRequest(url: string, init: RequestInit) {
		try {
			return await authorized(url, init, this.token, this.transport, classifyUpload, {
				retryAmbiguous: false
			});
		} catch (error) {
			if (
				error instanceof SyncError &&
				error.code === 'offline' &&
				globalThis.navigator?.onLine !== false
			)
				return undefined;
			throw error;
		}
	}

	private async uploadSession(session: string, body: Uint8Array<ArrayBuffer>, creating: boolean) {
		const total = body.length;
		let offset = 0;
		let stalls = 0;
		for (;;) {
			let response = await this.resumableRequest(session, {
				method: 'PUT',
				headers: { 'content-range': `bytes ${offset}-${total - 1}/${total}` },
				body: body.subarray(offset)
			});
			// Query the session after an ambiguous write. It may already have committed the file.
			if (!response || response.status >= 500) {
				await response?.body?.cancel();
				const probe = {
					method: 'PUT',
					headers: { 'content-range': `bytes */${total}` }
				};
				response = creating
					? await this.resumableRequest(session, probe)
					: await this.request(session, probe, classifyUpload);
			}
			if (response?.status !== 308) return response;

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

	private async committedUpload(
		id: string,
		metadata: { name?: string; parents?: string[] },
		bytes: Uint8Array
	) {
		const parent = metadata.parents?.[0];
		const response = await this.request(
			`${FILES}/${id}?fields=${FILE_FIELDS},parents,sha256Checksum`,
			{
				cache: 'no-store'
			}
		);
		await this.checkParentFailure(response, parent);
		if (response.status === 404) {
			await response.body?.cancel();
			return null;
		}
		const file = (await (
			await expectOk(response, 'Checking a Google Drive upload')
		).json()) as DriveFile;
		await this.createdFile(file, parent);
		if (
			file.id === id &&
			file.name === metadata.name &&
			file.parents?.length === 1 &&
			file.parents[0] === parent &&
			file.trashed === false &&
			file.size === String(bytes.length)
		) {
			const remote = file.sha256Checksum == null ? await this.download(id, 'no-store') : null;
			const checksum = file.sha256Checksum ?? (remote && (await sha256(remote)));
			if (checksum && checksum === (await sha256(bytes))) return file;
		}
		throw new SyncError('failed', 'The Google Drive file did not match the upload.');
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
		const generated = id ? undefined : await this.generateId();
		const fields = generated ? { ...metadata, id: generated } : metadata;
		if (bytes.length <= MULTIPART_MAX) {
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

		const init = {
			method,
			redirect: 'error' as const,
			headers: {
				'content-type': 'application/json; charset=UTF-8',
				'x-upload-content-type': 'application/octet-stream',
				'x-upload-content-length': String(bytes.length)
			},
			body: JSON.stringify(fields)
		};
		const startUrl = `${target}&uploadType=resumable`;
		for (let attempt = 0; ; attempt++) {
			const start = generated
				? await this.resumableRequest(startUrl, init)
				: await this.request(startUrl, init, classifyUpload);
			if (id && start?.status === 404) {
				await start.body?.cancel();
				return null;
			}
			if (start) await this.checkParentFailure(start, parent);
			const session = start?.ok ? sessionUrl(start, target) : null;
			const response = session ? await this.uploadSession(session, body, !!generated) : start;
			if (session && response?.ok) {
				const file = (await response.json().catch((error: unknown) => {
					if (!generated) throw error;
					return undefined;
				})) as DriveFile | undefined;
				if (file && file.id === (id ?? generated)) {
					return id ? (file.trashed ? null : file) : this.createdFile(file, parent);
				}
				if (!generated)
					throw new SyncError('failed', 'Google Drive returned an unexpected upload receipt.');
			}
			if (generated && (response?.ok || uncertainUpload(response))) {
				const committed = await this.committedUpload(generated, metadata, body);
				// Reuse the same ID for one replacement session. A late commit will conflict with it.
				if (committed || attempt === 0) {
					if (response && !response.bodyUsed) await response.body?.cancel();
					if (committed) return committed;
					await this.transport.sleep(500);
					continue;
				}
			}
			if (!response) throw new SyncError('offline', 'The cloud service could not be reached.');
			await expectOk(
				response,
				start?.ok ? 'Uploading to Google Drive' : 'Starting a Google Drive upload'
			);
			if (!session) throw new SyncError('failed', 'Google Drive did not return an upload session.');
			throw new SyncError('failed', 'Google Drive returned an unexpected upload receipt.');
		}
	}

	async put(path: string, bytes: Uint8Array) {
		const { dir, name } = split(path);
		const parents = await this.recoverFolder(() => this.folder(dir, false));
		const listed =
			mutable(path) && parents.length > 1 ? pick(await this.lookup(path), path) : undefined;
		const known = listed?.id ?? this.files.get(path)?.id;
		let file = known ? await this.upload(bytes, known, {}) : null;
		if (!file && mutable(path)) {
			// A file another device may have written is looked up first so it is replaced in place.
			const match = pick(await this.lookup(path), path);
			if (match && match.id !== known) file = await this.upload(bytes, match.id, {});
		}
		file ??= await this.recoverFolder(async () => {
			const parent = oldest(await this.folder(dir, true))?.id;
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
		const matches = await this.lookup(path);
		for (const id of new Set([...(known ? [known.id] : []), ...matches.map((file) => file.id)]))
			await this.remove(id);
	}

	async destroy() {
		const roots = new Set([
			...this.roots.map(({ id }) => id),
			...(await this.query(ROOT_QUERY, 'id')).map(({ id }) => id)
		]);
		const markers: string[] = [];
		const children = (parent: string) =>
			this.query(`${quote(parent)} in parents and trashed = false`, 'id,name,mimeType');
		const removeFiles = async (parent: string, folder: string) => {
			for (const file of await children(parent))
				if (file.name && file.mimeType !== FOLDER && isSyncFile(`${folder}/${file.name}`))
					await this.remove(file.id);
		};
		for (const root of roots) {
			for (const entry of await children(root)) {
				const folder = SYNC_FOLDERS.find((name) => name === entry.name);
				if (entry.name === MARKER && entry.mimeType !== FOLDER) markers.push(entry.id);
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
