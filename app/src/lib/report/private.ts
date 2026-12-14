// Private details a person may add to a problem report. Each is left out unless they tick it in the report preview, which
// then shows exactly what the public issue carries. They come only from what the problem froze when it showed (its error
// and, for a PixelLab request, its stored record), so they describe the failure, not the page as it is now.
import { SECRET_FIELD } from '../debug/sanitize.ts';
import { PaidStepError, RequestStoppedError } from '../pixellab/paid-results.ts';
import type { JobRec } from '../pixellab/queue.ts';

/** In the order the preview lists them. */
export const PRIVATE_DETAIL_IDS = ['prompt', 'settings', 'error', 'images'] as const;
export type PrivateDetailId = (typeof PRIVATE_DETAIL_IDS)[number];

export interface PrivateDetail {
	id: PrivateDetailId;
	/** The words the report adds, before secrets are removed (report.ts sharedText). */
	text?: string;
	/** Hashes of stored input images, which the person saves and attaches themselves: a URL cannot carry them. */
	images?: readonly string[];
}

/** What a problem holds that a private detail can come from. */
export interface PrivateSource {
	error?: unknown;
	job?: Pick<JobRec, 'params' | 'inputs' | 'error' | 'jobs'>;
}

/** The stored request an error names, directly or as a cause: a stopped request or a rejected paid step. */
export function errorRecordId(error: unknown): string | undefined {
	for (let at = error, depth = 0; at instanceof Error && depth < 5; at = at.cause, depth++) {
		const id =
			at instanceof RequestStoppedError
				? at.recordId
				: at instanceof PaidStepError
					? at.paid.recordId
					: undefined;
		if (id) return id;
	}
}

/** Request fields that carry written words: PixelLab's description, action, prompt and instruction fields. */
const PROMPT_KEY = /(?:description|prompt|instructions)$|^(?:action|text)$/i;
const MAX_SETTING = 200;
const isBlob = (value: unknown): value is { $blob: string } =>
	!!value && typeof value === 'object' && typeof (value as { $blob?: unknown }).$blob === 'string';

/** Each written field of a request, one per line as path: words. */
export function promptText(params: unknown): string | undefined {
	const lines: string[] = [];
	const walk = (value: unknown, path: string, depth: number) => {
		if (depth > 8 || !value || typeof value !== 'object' || isBlob(value)) return;
		for (const [key, entry] of Object.entries(value)) {
			const at = Array.isArray(value) ? `${path}[${key}]` : path ? `${path}.${key}` : key;
			if (typeof entry === 'string') {
				if (!Array.isArray(value) && PROMPT_KEY.test(key) && entry.trim())
					lines.push(`${at}: ${entry.trim()}`);
			} else walk(entry, at, depth + 1);
		}
	};
	walk(params, '', 0);
	return lines.length ? lines.join('\n') : undefined;
}

/** The rest of a request as compact JSON: written fields are the prompt detail's, images become [image N] by their place
 *  in the inputs, and secret fields and long strings are left out. */
export function settingsText(params: unknown, inputs: readonly string[] = []): string | undefined {
	if (!params || typeof params !== 'object') return undefined;
	const json = JSON.stringify(params, function (this: unknown, key: string, value: unknown) {
		if (isBlob(value)) {
			const at = inputs.indexOf(value.$blob);
			return at < 0 ? '[image]' : `[image ${at + 1}]`;
		}
		if (key && !Array.isArray(this) && SECRET_FIELD.test(key)) return undefined;
		if (typeof value === 'string') {
			if (key && !Array.isArray(this) && PROMPT_KEY.test(key)) return undefined;
			return value.length > MAX_SETTING ? `[${value.length} characters]` : value;
		}
		return value;
	});
	return json && json !== '{}' && json !== '[]' ? json : undefined;
}

/** The underlying error's own words, through its causes, then a PixelLab request's stored error text. */
export function fullErrorText(source: PrivateSource): string | undefined {
	const lines: string[] = [];
	let error = source.error;
	for (let depth = 0; depth < 5 && error !== undefined && error !== null; depth++) {
		if (typeof error === 'string') {
			lines.push(error);
			break;
		}
		if (!(error instanceof Error)) break;
		lines.push(
			error.name && error.name !== 'Error' ? `${error.name}: ${error.message}` : error.message
		);
		error = error.cause;
	}
	const job = source.job;
	if (job) {
		const combined = typeof job.error === 'string' ? job.error : '';
		if (combined) lines.push(combined);
		// The request's error joins its jobs' own errors: add only those it does not already hold.
		for (const sub of Array.isArray(job.jobs) ? job.jobs : [])
			if (typeof sub?.error === 'string' && !combined.includes(sub.error)) lines.push(sub.error);
	}
	const unique = [...new Set(lines.map((line) => line.trim()).filter(Boolean))];
	return unique.length ? unique.join('\n') : undefined;
}

/** The private details this problem can offer, in preview order. `reported` is the message the report already shows: an
 *  error whose words are exactly that adds nothing. */
export function privateDetails(source: PrivateSource, reported?: string): PrivateDetail[] {
	const job = source.job;
	const inputs = Array.isArray(job?.inputs)
		? [...new Set(job.inputs.filter((hash) => typeof hash === 'string'))]
		: [];
	const error = fullErrorText(source);
	const details: (PrivateDetail | false | undefined)[] = [
		job && { id: 'prompt', text: promptText(job.params) },
		job && { id: 'settings', text: settingsText(job.params, inputs) },
		{ id: 'error', text: error === reported?.trim() ? undefined : error },
		inputs.length > 0 && { id: 'images', images: inputs }
	];
	return details.filter(
		(detail): detail is PrivateDetail => !!detail && (!!detail.text || !!detail.images?.length)
	);
}
