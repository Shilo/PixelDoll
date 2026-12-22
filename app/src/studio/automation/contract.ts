// Shared by every adapter, with no browser or Studio initialization.
import type { Evidence } from './evidence.ts';
import type { Manifest } from '../../lib/store/manifest.ts';
import { validEquipment } from '../../lib/runtime/paperdoll.js';
import { LocalizedError } from '../../lib/message.ts';
import { jobError } from './jobError.ts';
import { debugKeys } from '../../lib/debug/log.ts';
import { keyForms, scrubText } from '../../lib/debug/sanitize.ts';
import type { NextStep } from './next.ts';

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export const MAX_MCP_RESULT_BYTES = 100 * 1024;
/** The catalog's requestId `pattern`, so the schema and the handlers accept the same ids. */
export const UUID_V4_PATTERN =
	'^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-4[0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$';
export const UUID_V4 = new RegExp(UUID_V4_PATTERN);
type JsonType = 'object' | 'string' | 'number' | 'integer' | 'boolean' | 'array';
export interface JsonSchema {
	/** One type, or one type and 'null' for a value that may also be null. */
	type?: JsonType | readonly [JsonType, 'null'];
	anyOf?: readonly JsonSchema[];
	description?: string;
	properties?: Record<string, JsonSchema>;
	required?: string[];
	items?: JsonSchema;
	enum?: readonly (string | number)[];
	minimum?: number;
	maximum?: number;
	minLength?: number;
	maxLength?: number;
	/** An ECMAScript regular expression without flags, matched against the whole string as JSON Schema does. */
	pattern?: string;
	minItems?: number;
	maxItems?: number;
	uniqueItems?: boolean;
	additionalProperties?: boolean | JsonSchema;
}
export interface ToolResult {
	data: Json;
	/** Contact sheets of real frames; adapters deliver them as images. */
	images?: Evidence[];
}

export interface ToolMetadata {
	name: string;
	title: string;
	description: string;
	inputSchema: JsonSchema;
	annotations: {
		readOnlyHint: boolean;
		consequentialHint: boolean;
		untrustedContentHint: boolean;
		destructiveHint: boolean;
		/** Only on a mutating tool whose repeat with the same input changes nothing more. */
		idempotentHint?: true;
		openWorldHint: boolean;
	};
}
export type ToolHandler = (
	args: Record<string, unknown>,
	signal: AbortSignal,
	session?: string,
	clientName?: string
) => Promise<ToolResult>;

export function cleanClientName(name?: string): string | undefined {
	return (
		name
			?.replace(/[\p{Cc}\p{Cf}]/gu, '')
			.trim()
			.slice(0, 80) || undefined
	);
}

export type AgentErrorCode =
	| 'invalid'
	| 'not_found'
	| 'not_ready'
	| 'stopped_work'
	| 'needs_user'
	| 'budget'
	| 'busy'
	| 'canceled'
	| 'failed'
	| 'unsupported';

/** A refusal the agent can act on: what was wrong and what to do next. Never carries secrets. */
export class AgentError extends Error {
	/** The step that resolves this refusal, such as asking for control of another connection's work. callTool adds a
	 *  default for the code (errorNext) when the throw site gives none. */
	next?: NextStep[];
	/** What to tell the user when no tool resolves it. */
	stopAction?: string;
	constructor(
		message: string,
		readonly code: AgentErrorCode = 'invalid',
		next?: NextStep[],
		/** The work that blocks or stopped this call, so the default next step waits on it. */
		readonly activityId?: string
	) {
		super(message);
		this.next = next;
	}
}

/** PixelLab is not connected. errorNext offers connect_pixellab where the connection lists it, else tells the agent to ask
 *  the user. */
export class NotConnectedError extends AgentError {
	constructor(detail = '') {
		super(`PixelDoll is not connected to PixelLab.${detail}`, 'needs_user');
	}
}

/** For a stop after paid requests went out: those requests can still be charged, so the stop never means "free". */
export const SENT_CHARGE_NOTE =
	'Paid requests were already sent to PixelLab, so their charge may already be spent. Do not tell the user nothing was charged; check get_activity for the reported cost.';

export const MOVE_ADMISSION_ACTION = {
	stopped_work:
		'Ask the user to resume or dismiss the stopped Move in Studio. If this AI app started it before reconnecting, request_operation_control can let this connection manage it.',
	move_review:
		'An item fix waits for review. If this AI app started it, use review_item_fix, then accept_item_fix or delete_result; otherwise ask the user to decide it in Studio.',
	busy: 'Studio runs one move or pose at a time and one is running now; start this after it settles. A paid add_move or pose_equipment start queues behind it instead. Dry runs still price meanwhile.'
} as const;

export type MoveAdmissionReason = keyof typeof MOVE_ADMISSION_ACTION;

export const WORK_ADMISSION_ACTION = {
	...MOVE_ADMISSION_ACTION,
	move_changed:
		'The Move or its quote changed before work started. Check the current work and run a fresh dry run.',
	setup_running: 'Wait for the current rig setup to finish before starting another.',
	move_setup_running:
		'Wait for the rig setup to finish before starting a Move or pose: it re-measures the rig they are drawn on.',
	setup_stopped:
		'A stopped rig setup holds its character. If this AI app started it, resolve_stopped_move action dismiss with its activityId and characterId clears it (request_operation_control first if an earlier connection started it); then price setup_character_rig again. Otherwise ask the user to retry or dismiss it in Studio.',
	item_after_setup_changed:
		'Rig setup finished. Run a fresh create_item dry run for the updated Standing design quote.',
	setup_target_changed: 'Open the selected character with open_character, then retry.',
	budget_expired:
		'The budget expired while this start waited in the queue, so nothing was sent or charged. Start it again; PixelDoll asks the user for approval.'
} as const;

export type WorkAdmissionReason = keyof typeof WORK_ADMISSION_ACTION;

export class WorkAdmissionError extends AgentError {
	constructor(
		readonly reason: WorkAdmissionReason,
		code: AgentError['code'],
		detail = ' Check get_activity.',
		next?: NextStep[]
	) {
		super(`${WORK_ADMISSION_ACTION[reason]}${detail}`, code, next);
	}
}

export class MoveAdmissionError extends WorkAdmissionError {
	/** `running`: the activity id of the move or pose that holds Studio's move flow, named so the agent waits on it. */
	constructor(reason: MoveAdmissionReason, running?: string) {
		super(
			reason,
			reason === 'move_review' ? 'needs_user' : reason,
			running
				? ` Nothing started for this call. Wait for ${running} with get_activity, then start this again.`
				: undefined,
			running
				? [
						{
							tool: 'get_activity',
							why: 'Wait for the running move or pose to settle, then start this again.',
							args: { ids: [running], waitSeconds: 50 }
						}
					]
				: undefined
		);
	}
}

/** A dry run of a request that already finished: repeating it on purpose is a new copy, so the dry run offers a fresh
 *  requestId. Running, stopped, review or unknown work is followed instead, never started again. */
export const ALREADY_FINISHED =
	'This exact request already finished. Check it with get_activity existingActivityId. If the user wants another copy, get a new quote with dryRun and start with it as expectedQuote.';
/** An identical start that was lost while running: nothing will finish it, and it may have been charged. */
export const LOST_EARLIER =
	'An earlier attempt at this exact work may have been charged. Ask the user to check it in PixelDoll Activity. If they want another copy, get a new quote with dryRun and start with it as expectedQuote. PixelDoll asks for fresh approval before spending.';
export const finishedOutcome = (outcome: unknown) => outcome === 'created' || outcome === 'saved';

/** Unexpected errors can contain request details: log only the error class and its key-scrubbed message, never the agent's
 *  arguments, and answer the agent with FAILED. */
export const FAILED =
	'PixelDoll could not finish this call. Nothing paid was resent. Before retrying paid work, check its outcome with get_activity; if that fails too, ask the user to check PixelDoll.';

const PENDING_WORK: NextStep[] = [
	{
		tool: 'get_activity',
		why: 'Lists the pending work and item drafts that block this. Wait for running work, decide each draft, then try again.'
	}
];
/** Studio refusals an agent meets, by translation key: the right code instead of `failed`, and agent text where the
 *  Studio text names controls an agent does not have. Other keys keep their text and `failed`. */
const LOCALIZED_AGENT: Record<string, { code: AgentErrorCode; text?: string; next?: NextStep[] }> =
	{
		'state.finishBeforeFrameChange': {
			code: 'not_ready',
			text: 'Pending generation work on this character blocks frame changes. Let it finish or dismiss it first.',
			next: PENDING_WORK
		},
		'state.finishBeforeFixFrames': {
			code: 'not_ready',
			text: 'Pending generation work on this character blocks frame edits. Let it finish first.',
			next: PENDING_WORK
		},
		'adjustFrame.errors.resolveDrafts': {
			code: 'not_ready',
			text: 'Accept or discard this character’s item drafts before changing the frame. A draft is the user’s unfinished work: ask them before discarding one they did not ask you to replace.',
			next: PENDING_WORK
		},
		'fixFrames.errors.resolveDrafts': {
			code: 'not_ready',
			text: 'Accept or discard this character’s item drafts before replacing body frames. A draft is the user’s unfinished work: ask them before discarding one they did not ask you to replace.',
			next: PENDING_WORK
		},
		'moveSheet.templateRedrawAll': {
			code: 'invalid',
			text: 'The kept directions use a different motion, so this move can only be redrawn in every direction: omit directions.'
		},
		'moveSheet.checkpoint.changed': {
			code: 'not_ready',
			text: 'The character or move changed. Inspect it again before continuing.'
		}
	};

/** The refusal an agent receives for a thrown error, or undefined for an unexpected one. */
export function toAgentError(e: unknown): AgentError | undefined {
	if (e instanceof AgentError) return e;
	if (!(e instanceof LocalizedError)) return undefined;
	const { key } = e.translation;
	if (key === 'create.errors.requestStopped' || key === 'create.errors.requestStoppedResume')
		return new AgentError(jobError(e) ?? FAILED, 'failed');
	return studioRefusal(e, 'failed');
}

/** A Studio refusal in agent terms: its known text, code and way on, or its own text with `code`. */
export function studioRefusal(e: LocalizedError, code: AgentErrorCode): AgentError {
	const { key } = e.translation;
	const known = Object.hasOwn(LOCALIZED_AGENT, key) ? LOCALIZED_AGENT[key] : undefined;
	return new AgentError(known?.text ?? e.message, known?.code ?? code, known?.next);
}

export function errorData(e: unknown): {
	error: string;
	code: AgentErrorCode;
	next?: Json;
	stopAction?: string;
} {
	const agent = toAgentError(e);
	if (agent)
		return {
			error: agent.message,
			code: agent.code,
			...(agent.next?.length && { next: agent.next as unknown as Json }),
			...(agent.stopAction && { stopAction: agent.stopAction })
		};
	let detail: string = typeof e;
	try {
		detail = e instanceof Error ? `${e.name}: ${e.message}` : `${typeof e}: ${String(e)}`;
	} catch {
		// An object without a string form still logs its type.
	}
	console.error(
		`PixelDoll agent tool failed. ${scrubText(detail.slice(0, 500), keyForms(debugKeys()))}`
	);
	return { error: FAILED, code: 'failed' };
}

/** The first playback position that shows a saved frame (cell). Agents name a frame by its cell everywhere, as
 *  render_frames shows it, while Studio's State tools take a playback position. -1 when no playback entry shows it. */
export const playbackIndexOf = (move: { frames: readonly { cell: number }[] }, cell: unknown) =>
	move.frames.findIndex((frame) => frame.cell === cell);

/** One page of a list after `cursor`, the key of the last entry the previous page returned. A list that changed so the
 *  cursor is gone is refused instead of skipping or repeating entries. */
export function pageAfter<T>(
	list: readonly T[],
	key: (entry: T) => string,
	cursor: unknown,
	limit: number,
	what: string
) {
	const start = cursor === undefined ? 0 : list.findIndex((entry) => key(entry) === cursor) + 1;
	if (cursor !== undefined && start === 0)
		throw new AgentError(`The ${what} changed. Start again without a cursor.`, 'not_found');
	const page = list.slice(start, start + limit);
	return { page, nextCursor: start + limit < list.length ? key(page.at(-1)!) : null };
}

/** One Try On look by its batch and candidate id. A miss names the ids that exist, since agents often pass a draft or
 *  activity id here instead. */
export function tryOnLook<B extends { id: string; candidates: readonly { id: string }[] }>(
	batches: readonly B[],
	batchId: string,
	candidateId: string
) {
	const batch = batches.find((entry) => entry.id === batchId);
	const candidate: B['candidates'][number] | undefined = batch?.candidates.find(
		(entry) => entry.id === candidateId
	);
	if (batch && candidate) return { batch, candidate };
	const known = batch
		? `Its candidateIds: ${batch.candidates.map((entry) => entry.id).join(', ') || 'none'}.`
		: `Its batchIds: ${batches.map((entry) => entry.id).join(', ') || 'none'}.`;
	throw new AgentError(
		`No try-on candidate "${candidateId}" in batch "${batchId}" on this character. ${known} Use the batchId and candidateId that list_try_on_looks returns, not a draft or activity id.`,
		'not_found'
	);
}

export function checkAbort(signal: AbortSignal) {
	if (signal.aborted) throw new AgentError('The call was canceled.', 'canceled');
}

/** Runs tasks one at a time in call order, so two calls never interleave their reads and writes of the Studio. A task whose
 *  signal aborted while it waited is not run. */
export function serial() {
	let tail: Promise<unknown> = Promise.resolve();
	return <T>(task: () => Promise<T>, signal?: AbortSignal): Promise<T> => {
		const run = tail.then(() => {
			if (signal?.aborted) throw new AgentError('The call was canceled before it ran.', 'canceled');
			return task();
		});
		tail = run.catch(() => undefined);
		return run;
	};
}

/** Built-in fixtures such as the demo are read-only. copy_demo_character makes an editable copy. */
export const isEditableCharacter = (id: string) => !id.startsWith('fixture:');
export const readOnlyDemo = () =>
	new AgentError(
		'The demo is read-only. Call copy_demo_character, then open_character with the copy, or open a saved character.',
		'unsupported'
	);

/** Names the call that opens one, since an agent cannot open a character any other way. */
export const noOpenCharacter = () =>
	new AgentError(
		'No character is open. Call open_character with an id from list_characters; read-only tools such as render_frames also accept characterId.',
		'not_ready',
		[{ tool: 'list_characters', why: 'Find the character to open with open_character.' }]
	);

/** Studio works on States of the open character only, so the refusal names the call that opens this one. */
export const notOpenCharacter = (id: string) =>
	new AgentError(
		`"${id}" is not the open character. Call open_character with this characterId first, so the user sees the change.`,
		'not_ready',
		[{ tool: 'open_character', why: 'Open it, then try again.', args: { characterId: id } }]
	);

/** A refusal naming every valid slot, so the caller can retry without guessing. */
export function unknownSlot(slot: string, slots: readonly string[]) {
	return new AgentError(`No slot "${slot}". Slots: ${slots.join(', ')}.`, 'not_found');
}

export function requireSlotIn(slot: string, slots: readonly string[]) {
	if (!slots.includes(slot)) throw unknownSlot(slot, slots);
}

export interface OutfitChange {
	items: Record<string, string | null>;
	drafts: Record<string, string | null>;
}
/** What wear_items changes, all checked before anything is applied: saved items by slot (null takes the slot off) and worn
 *  drafts by slot (null takes the draft off). Wearing replaces what a slot holds, so a slot that is also taken off is just
 *  worn: agents swap an item that way. */
export function planOutfit(o: {
	manifest: Manifest;
	drafts: readonly { id: string; slot: string }[];
	wear: readonly string[];
	takeOff: readonly string[];
}): OutfitChange {
	const m = o.manifest;
	const change: OutfitChange = { items: {}, drafts: {} },
		claimed = new Map<string, string>();
	const baseSlot = m.slots.find((slot) => slot.class === 'base')?.id ?? 'body';
	for (const slot of o.takeOff) {
		if (!validEquipment(m, slot, null))
			throw unknownSlot(
				slot,
				m.slots.filter(({ id }) => id !== baseSlot).map(({ id }) => id)
			);
		if (slot === baseSlot) throw new AgentError('The base body cannot be taken off.');
	}
	for (const id of o.wear) {
		const draft = o.drafts.find((d) => d.id === id);
		const item = draft ? undefined : m.items.find((it) => it.id === id);
		const slot = (draft ?? item)?.slot;
		if (
			!slot ||
			id === m.rig.baseItem ||
			slot === baseSlot ||
			!validEquipment(m, slot, draft ? null : id)
		)
			throw new AgentError(`No item or draft "${id}" on this character.`, 'not_found');
		const other = claimed.get(slot);
		if (other !== undefined && other !== id)
			throw new AgentError(`"${other}" and "${id}" both use slot "${slot}"; wear one.`);
		claimed.set(slot, id);
		if (draft) change.drafts[slot] = id;
		else {
			change.items[slot] = id;
			change.drafts[slot] = null;
		}
	}
	for (const slot of o.takeOff) {
		// A saved item worn into the slot replaces what it held. A draft only previews over it, so the item the agent
		// takes off must still come off, or it shows again when the draft is discarded.
		if (claimed.has(slot) && !change.drafts[slot]) continue;
		change.items[slot] = null;
		if (!claimed.has(slot)) change.drafts[slot] = null;
	}
	return change;
}

/** Checks agent input against the tool's schema: an agent's arguments are never trusted. */
export function validate(schema: JsonSchema, value: unknown, path = 'input'): void {
	const fail = (why: string) => {
		throw new AgentError(`${path} ${why}`);
	};
	if (schema.anyOf) {
		for (const option of schema.anyOf) {
			try {
				validate(option, value, path);
				return;
			} catch (error) {
				if (!(error instanceof AgentError)) throw error;
			}
		}
		fail('does not match any allowed form');
	}
	if (Array.isArray(schema.type)) {
		if (value === null) return;
		return validate({ ...schema, type: schema.type[0] }, value, path);
	}
	switch (schema.type) {
		case 'object': {
			if (typeof value !== 'object' || value === null || Array.isArray(value))
				fail('must be an object');
			const record = value as Record<string, unknown>;
			const prototype = Object.getPrototypeOf(record);
			if (prototype !== Object.prototype && prototype !== null) fail('must be a plain object');
			for (const key of schema.required ?? [])
				if (!Object.hasOwn(record, key) || record[key] === undefined) fail(`needs "${key}"`);
			for (const [key, v] of Object.entries(record)) {
				if (key === '__proto__' || key === 'constructor' || key === 'prototype')
					fail(`has unknown property "${key}"`);
				if (v === undefined) continue;
				const property =
					schema.properties && Object.hasOwn(schema.properties, key)
						? schema.properties[key]
						: undefined;
				if (property) validate(property, v, `${path}.${key}`);
				else if (typeof schema.additionalProperties === 'object')
					validate(schema.additionalProperties, v, `${path}.${key}`);
				else if (schema.additionalProperties !== true) fail(`has unknown property "${key}"`);
			}
			return;
		}
		case 'array':
			if (!Array.isArray(value)) fail('must be an array');
			if (schema.minItems !== undefined && (value as unknown[]).length < schema.minItems)
				fail(`needs at least ${schema.minItems} ${schema.minItems === 1 ? 'entry' : 'entries'}`);
			if (schema.maxItems !== undefined && (value as unknown[]).length > schema.maxItems)
				fail(`may have at most ${schema.maxItems} entries`);
			if (schema.uniqueItems) {
				const seen = new Set((value as unknown[]).map((item) => JSON.stringify(item)));
				if (seen.size !== (value as unknown[]).length) fail('may not repeat an entry');
			}
			if (schema.items)
				for (const [i, item] of (value as unknown[]).entries())
					validate(schema.items, item, `${path}[${i}]`);
			return;
		case 'string': {
			if (typeof value !== 'string') fail('must be a string');
			// Checked before its length, which a short invented id would fail first with no hint of the format.
			if (schema.pattern === UUID_V4_PATTERN && !UUID_V4.test(value as string))
				fail(
					'must be a random UUID v4, such as the requestId a dry run returns. A dry run needs none.'
				);
			const length = [...(value as string)].length;
			if (schema.minLength !== undefined && length < schema.minLength)
				fail(`must have at least ${schema.minLength} characters`);
			if (schema.maxLength !== undefined && length > schema.maxLength)
				fail(`may be at most ${schema.maxLength} characters`);
			if (schema.pattern !== undefined && !new RegExp(schema.pattern, 'u').test(value as string))
				fail('has the wrong format');
			break;
		}
		case 'boolean':
			if (typeof value !== 'boolean') fail('must be true or false');
			return;
		case 'number':
		case 'integer':
			if (typeof value !== 'number' || !Number.isFinite(value)) fail('must be a number');
			if (schema.type === 'integer' && !Number.isInteger(value)) fail('must be a whole number');
			if (schema.minimum !== undefined && (value as number) < schema.minimum)
				fail(`must be at least ${schema.minimum}`);
			if (schema.maximum !== undefined && (value as number) > schema.maximum)
				fail(`must be at most ${schema.maximum}`);
			break;
	}
	if (schema.enum && !schema.enum.includes(value as string | number))
		fail(`must be one of ${schema.enum.map((v) => JSON.stringify(v)).join(', ')}`);
}
