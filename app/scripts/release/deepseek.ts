import { readFileSync, readdirSync } from 'node:fs';
import type { ReleaseCommit } from './changes.ts';
import {
	type CitedNotes,
	type Notes,
	releaseNotesSchema,
	translationSchema,
	validateNotes,
	validateTranslation,
	publicNotes,
	emptyNotes
} from './notes.ts';

// DeepSeek's Flash model is the budget pick: about $0.15 per million input and $0.60 per million output tokens
// off-peak (the scheduled run lands off-peak), so a release with all its translations costs a few cents. Writing the
// notes from a week of commits needs judgment, so it thinks harder; translating a short finished text is routine.
export const model = 'deepseek-flash';

type Tier = { reasoning_effort: 'low' | 'high' };
const writing: Tier = { reasoning_effort: 'high' };
const translating: Tier = { reasoning_effort: 'low' };
const docs = new URL('../../../docs/', import.meta.url);
const locales = new URL('../../src/locales/', import.meta.url);

export function afterSeparator(markdown: string) {
	const delimiter = /^---\r?\n/m.exec(markdown);
	if (!delimiter) throw new Error('Missing system prompt separator');
	return markdown.slice(delimiter.index + delimiter[0].length);
}

const prompt = (name: string) => afterSeparator(readFileSync(new URL(name, docs), 'utf8'));

type Message = { role: 'system' | 'user' | 'assistant'; content: string };
export type ChatRequest = Tier & { model: string; max_tokens: number; messages: Message[] };
export type ChatReply = { finish_reason: string | null; content: string };

/** The part of the DeepSeek API the release script uses, so tests can stand in for it. */
export type DeepSeek = { complete: (request: ChatRequest) => Promise<ChatReply> };

/** DeepSeek answered, but not with usable notes. Only this falls back to English for a translation. */
export class InvalidReply extends Error {}

const endpoint = 'https://api.deepseek.com/chat/completions';
const retries = 4;
const fix =
	'Update the DEEPSEEK_API_KEY secret in the release environment (Settings > Environments > release), then run Actions > Release > Run workflow again; the run resumes where it stopped.';

/** Turns account problems into a message that says what to fix, so a failed run is easy to act on. */
function failure(status: number, detail: string) {
	if (status === 401)
		return new Error(`DeepSeek rejected the API key: it is invalid or revoked. ${fix}`);
	if (status === 402)
		return new Error(
			'The DeepSeek account is out of balance. Top it up at platform.deepseek.com, then run Actions > Release > Run workflow again.'
		);
	return new Error(`DeepSeek request failed with HTTP ${status}: ${detail.slice(0, 500)}`);
}

/** Reads a streamed chat completion: the reply text and why it stopped. */
async function readStream(body: ReadableStream<Uint8Array>): Promise<ChatReply> {
	let content = '';
	let finish_reason: string | null = null;
	let buffer = '';
	const decoder = new TextDecoder();
	const read = (line: string) => {
		// Blank lines separate events; lines starting with a colon are keep-alive comments.
		if (!line.startsWith('data:')) return;
		const data = line.slice(5).trim();
		if (data === '[DONE]') return;
		const chunk = JSON.parse(data) as {
			choices?: { delta?: { content?: string | null }; finish_reason?: string | null }[];
		};
		const choice = chunk.choices?.[0];
		content += choice?.delta?.content ?? '';
		finish_reason = choice?.finish_reason ?? finish_reason;
	};
	for await (const bytes of body) {
		buffer += decoder.decode(bytes, { stream: true });
		const lines = buffer.split(/\r?\n/);
		buffer = lines.pop() ?? '';
		lines.forEach(read);
	}
	read(buffer + decoder.decode());
	return { finish_reason, content };
}

const pause = (attempt: number) => new Promise((done) => setTimeout(done, 2000 * 2 ** attempt));

// Streamed so a long thinking phase never hits a response timeout. Rate limits, overloads and connection errors are
// retried with backoff before any reply text arrives.
export const deepseekClient = (apiKey: string): DeepSeek => ({
	async complete(request) {
		for (let attempt = 0; ; attempt++) {
			let response: Response;
			try {
				response = await fetch(endpoint, {
					method: 'POST',
					headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
					body: JSON.stringify({
						...request,
						response_format: { type: 'json_object' },
						stream: true
					})
				});
			} catch (error) {
				if (attempt < retries) {
					await pause(attempt);
					continue;
				}
				throw error;
			}
			if (response.ok && response.body) return readStream(response.body);
			const detail = await response.text();
			if ([429, 500, 503].includes(response.status) && attempt < retries) {
				await pause(attempt);
				continue;
			}
			throw failure(response.status, detail);
		}
	}
});

// DeepSeek's JSON mode guarantees a JSON object but takes no schema, so the schema goes into the system prompt and
// the validators enforce it.
const withSchema = (system: string, schema: object) =>
	`${system}\n\n## Response JSON schema\n\nReply with one JSON object that matches this JSON Schema:\n\n${JSON.stringify(schema)}\n`;

async function ask<T>(
	deepseek: DeepSeek,
	tier: Tier,
	system: string,
	schema: object,
	input: object,
	validate: (value: unknown) => string[]
): Promise<T> {
	const messages: Message[] = [
		{ role: 'system', content: withSchema(system, schema) },
		{ role: 'user', content: JSON.stringify(input) }
	];
	// Long releases can need more than one correction of word limits; each attempt is one paid request.
	const corrections = 2;
	for (let attempt = 0; attempt <= corrections; attempt++) {
		// Thinking counts toward max_tokens.
		const response = await deepseek.complete({ model, max_tokens: 64000, ...tier, messages });
		if (response.finish_reason === 'content_filter')
			throw new InvalidReply('DeepSeek declined (content_filter)');
		if (response.finish_reason === 'length')
			throw new InvalidReply('DeepSeek reply hit max_tokens');
		if (response.finish_reason !== 'stop')
			throw new Error(`DeepSeek stopped early (${response.finish_reason ?? 'no reason'})`);
		let value: unknown;
		let errors: string[];
		try {
			value = JSON.parse(response.content);
			errors = validate(value);
		} catch (error) {
			// JSON mode can return only blank space; asking again with the error fixes it.
			errors = [`Reply is not valid JSON: ${String(error)}`];
		}
		if (!errors.length) return value as T;
		if (attempt === corrections)
			throw new InvalidReply(`DeepSeek returned invalid notes: ${errors.join('; ')}`);
		messages.push(
			{ role: 'assistant', content: response.content },
			{
				role: 'user',
				content: `Correct these problems and reply with the full corrected JSON:\n${errors.join('\n')}`
			}
		);
	}
	throw new Error('DeepSeek validation attempts exhausted');
}

export async function writeNotes(
	deepseek: DeepSeek,
	version: string,
	date: string,
	commits: ReleaseCommit[],
	recentBanners: string[]
) {
	if (!commits.length) return emptyNotes;
	return ask<CitedNotes>(
		deepseek,
		writing,
		prompt('release-notes.md'),
		releaseNotesSchema,
		{
			version,
			date,
			commits: commits.map(({ id, type, scope, subject, body }) => ({
				id,
				type,
				scope,
				subject,
				body
			})),
			recentBanners
		},
		(reply) => validateNotes(reply, commits)
	);
}

type Catalog = { [key: string]: string | Catalog };
const readCatalog = (locale: string): Catalog =>
	JSON.parse(readFileSync(new URL(`${locale}.json`, locales), 'utf8'));

function flatten(catalog: Catalog, prefix = '', out = new Map<string, string>()) {
	for (const [key, value] of Object.entries(catalog)) {
		const path = prefix ? `${prefix}.${key}` : key;
		if (typeof value === 'string') out.set(path, value);
		else flatten(value, path, out);
	}
	return out;
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Short app labels that appear verbatim in the English notes, mapped to the target locale's label for the same key. */
export function labelsFor(text: string, english: Map<string, string>, target: Map<string, string>) {
	const labels: Record<string, string> = {};
	for (const [key, label] of english) {
		const translated = target.get(key);
		if (!translated || label.length < 3 || label.length > 40 || /[{}<]/.test(label)) continue;
		if (!/\p{Lu}/u.test(label[0])) continue;
		if (new RegExp(`(?<![\\p{L}\\p{N}])${escape(label)}(?![\\p{L}\\p{N}])`, 'u').test(text))
			labels[label] ??= translated;
	}
	return labels;
}

/** Translates the public English notes into every app locale; a locale whose reply fails validation is left out. */
export async function translations(deepseek: DeepSeek, notes: Notes) {
	const system =
		prompt('release-notes-translate.md') +
		'\n' +
		readFileSync(new URL('TRANSLATING.md', locales), 'utf8');
	const translated: Record<string, Notes> = { en: notes };
	const schema = translationSchema(notes);
	const englishLabels = flatten(readCatalog('en'));
	const text = [
		notes.headline,
		notes.intro,
		...notes.highlights.flatMap((highlight) => [highlight.title, highlight.text]),
		...notes.fixes.map((fix) => fix.text)
	].join('\n');
	for (const file of readdirSync(locales)
		.filter((file) => file.endsWith('.json') && file !== 'en.json')
		.sort()) {
		const locale = file.slice(0, -5);
		const labels = labelsFor(text, englishLabels, flatten(readCatalog(locale)));
		try {
			const result = await ask<Notes>(
				deepseek,
				translating,
				system,
				schema,
				{ locale, labels, notes },
				(reply) => validateTranslation(reply, notes)
			);
			translated[locale] = {
				headline: result.headline,
				intro: result.intro,
				highlights: result.highlights,
				fixes: result.fixes
			};
		} catch (error) {
			// Network, rate-limit and server errors fail the run so the next run retries every locale.
			if (!(error instanceof InvalidReply)) throw error;
			// Documented fallback (docs/releasing.md): this locale shows the English notes for this release.
			console.warn(`Translation for ${locale} fell back to English. ${String(error)}`);
		}
	}
	return translated;
}
