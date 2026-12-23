import { DIRECTIONS, type DirectionName, type RigDirection, type Rig } from '../lib/rig/rig.ts';
import { mirrorPartner } from '../lib/rig/mirror.ts';
import { sideFacingAvailable, type SideFacingAngle } from '../lib/rig/sideFacing.ts';
export { PAIRS } from '../lib/rig/mirror.ts';
import { BASE_BODY, UNDERWEAR_BODY, baseClothesIn, basePrompt, isBaseBody } from './model.ts';
import type { CreateSpec } from './create.ts';
import { stableStringify } from '../lib/image/hash.ts';
import { LocalizedError, PreflightWarning, message, type Message } from '../lib/message.ts';
import {
	referenceSizeError,
	type ImageReference,
	type PickedReference
} from '../lib/image/reference.ts';

export const BODY_SIZES = [32, 48, 64, 96, 128] as const;
export const CREATE_STEPS: { id: string; label: Message }[] = [
	{ id: 'draw', label: message('create.steps.draw') },
	{ id: 'save', label: message('create.steps.save') }
];
export const TRAITS = {
	kind: {
		label: 'Kind',
		options: ['Human', 'Elf', 'Dwarf', 'Orc', 'Undead'],
		help: 'The kind of humanoid. Leave Not set to add no extra hint.'
	},
	build: {
		label: 'Build',
		options: ['Slender', 'Broad', 'Muscular', 'Rounded'],
		help: 'Slender: narrow frame. Broad: wide torso. Muscular: defined muscles. Rounded: soft, rounded torso.'
	},
	proportions: {
		label: 'Proportions',
		options: ['Natural', 'Chibi'],
		help: 'Natural head-to-body proportions, or Chibi with a larger head and shorter limbs. Separate from size in pixels.'
	},
	skin: {
		label: 'Skin',
		options: ['Deep brown', 'Brown', 'Tan', 'Light tan', 'Light', 'Pale'],
		help: 'Skin-tone guidance. Leave Not set to add no extra hint; exact palette colors can be edited later.'
	}
} as const;
export type Trait = keyof typeof TRAITS;
export const TRAIT_KEYS = Object.keys(TRAITS) as Trait[];
export const UNSET = 'Not set';
export const COMPASS: (DirectionName | null)[] = [
	'north-west',
	'north',
	'north-east',
	'west',
	null,
	'east',
	'south-west',
	'south',
	'south-east'
];
export const ANGLES: Record<DirectionName, number> = {
	north: 0,
	'north-east': 45,
	east: 90,
	'south-east': 135,
	south: 180,
	'south-west': 225,
	west: 270,
	'north-west': 315
};
export type Mirrors = Partial<Record<DirectionName, DirectionName>>;
export const PRESETS = [
	{
		id: 'eight',
		label: 'Top-down 8',
		selected: [...DIRECTIONS],
		mirrors: { 'north-west': 'north-east', west: 'east', 'south-west': 'south-east' },
		view: 'low top-down'
	},
	{
		id: 'four',
		label: 'Top-down 4',
		selected: ['north', 'east', 'south', 'west'],
		mirrors: { west: 'east' },
		view: 'low top-down'
	},
	{
		id: 'diagonal',
		label: 'Diagonal 4',
		selected: ['north-east', 'south-east', 'south-west', 'north-west'],
		mirrors: { 'north-west': 'north-east', 'south-west': 'south-east' },
		view: 'high top-down'
	},
	{
		id: 'side',
		label: 'Side-scroller 2',
		selected: ['east', 'west'],
		mirrors: { west: 'east' },
		view: 'side'
	},
	{ id: 'unique', label: 'Unique 8', selected: [...DIRECTIONS], mirrors: {}, view: 'low top-down' }
] satisfies {
	id: string;
	label: string;
	selected: DirectionName[];
	mirrors: Mirrors;
	view: NonNullable<Rig['view']>;
}[];

export type DirectionPreset = (typeof PRESETS)[number];

export const BODY_TYPES = ['humanoid', 'four-legged'] as const;
export type BodyType = (typeof BODY_TYPES)[number];
/** PixelLab's creation template per body type: it picks the 3D skeleton fitted to the drawn views, so it must match the
 *  body. Lion is PixelLab's general quadruped (also bear, cat, dog and horse); imported lion characters already dress. */
export const BODY_TEMPLATES = {
	humanoid: 'mannequin',
	'four-legged': 'lion'
} as const satisfies Record<BodyType, string>;
export const bodyTemplate = (type?: BodyType) => BODY_TEMPLATES[type ?? 'humanoid'];
/** Traits that only describe a humanoid, so a four-legged body leaves them out. */
export const HUMANOID_TRAITS: readonly Trait[] = ['kind', 'skin'];
/** The body type as a CreateSpec field; humanoid is left out, so a default creation keeps its request identity. */
export const bodyTypeOf = (d: Pick<CharacterDraft, 'bodyType'>): { bodyType?: 'four-legged' } =>
	d.bodyType === 'four-legged' ? { bodyType: d.bodyType } : {};

export interface CharacterDraft {
	reference?: PickedReference;
	/** Local attachment ID for a restored, unsent draft. Never part of the creation request. */
	referenceId?: string;
	/** The draft came back without the reference image it had, so the form asks for it again. */
	referenceMissing?: boolean;
	/** Absent: humanoid. */
	bodyType?: BodyType;
	/** What Four-legged left out of the prompt, so trying it and going back loses nothing, also after a reload. */
	humanoidChoices?: HumanoidChoices;
	name: string;
	details: string;
	kind: string;
	build: string;
	proportions: string;
	skin: string;
	prompt: string;
	body: number | undefined;
	bodyPreset: number | null;
	frame: number | undefined;
	auto: boolean;
	view: NonNullable<Rig['view']>;
	selected: DirectionName[];
	mirrors: Mirrors;
	sideFacingAngle?: SideFacingAngle;
	seed: string;
	/** Advanced: drawing model and V3 style guidance ('' = PixelLab's default). */
	model?: CharacterModel;
	outline?: string;
	detail?: string;
}
/** The model that draws a new character. All end in the same V3 registration, so moves and items work the same way. */
export type CharacterModel = 'v3' | 'standard' | 'pro' | 'pro-flash';
export const characterReference = {
	v3: { max: 256, hint: 'create.form.reference.frontFacing' },
	standard: { max: 128, hint: 'create.form.reference.frontFacing' },
	pro: { max: 1024, hint: 'create.form.reference.concept' },
	'pro-flash': { max: 256, hint: 'create.form.reference.style' }
} as const satisfies Record<CharacterModel, { max: number; hint: string }>;

export function characterReferenceIssue(
	image?: ImageReference,
	model: CharacterModel = 'v3',
	frame?: number,
	body?: number
): LocalizedError | undefined {
	if (!image) return undefined;
	const { max } = characterReference[model];
	const sizeIssue = referenceSizeError(image, max);
	if (sizeIssue) return new LocalizedError(sizeIssue, 'create.form.reference.tooLarge', { max });
	const edge = Math.max(image.width, image.height);
	if ((model === 'standard' || model === 'pro-flash') && body && edge > body)
		return new LocalizedError(
			'Increase Body size to fit this reference, or choose smaller artwork.',
			'create.form.reference.increaseBody'
		);
	if (model === 'v3' && frame && edge > frame)
		return new PreflightWarning(
			'reference-frame',
			'Increase Frame to fit this reference, or choose a smaller sprite.',
			'create.form.reference.increaseFrame'
		);
	return undefined;
}
export interface ModelLimits {
	label: string;
	/** Body sizes PixelDoll accepts for this model, in BODY_STEP steps (check the OpenAPI snapshot before widening). */
	body: { min: number; max: number };
	/** Whether the model takes V3's outline and detail hints. */
	styleHints: boolean;
}
export const BODY_STEP = 4;
/** Each model's creation limits, in one place: the New character form and every validation read this table, so changing
 * a limit is a one-line edit. v3 is the default. Prices live in estimate() (create.ts). */
export const MODELS: Record<CharacterModel, ModelLimits> = {
	v3: {
		label: 'V3',
		body: { min: 32, max: 256 },
		styleHints: true
	},
	pro: {
		label: 'Pro',
		body: { min: 32, max: 168 },
		styleHints: false
	},
	'pro-flash': {
		label: 'Pro Flash',
		body: { min: 32, max: 256 },
		styleHints: false
	},
	standard: {
		label: 'Standard',
		body: { min: 32, max: 128 },
		styleHints: true
	}
};
export const MODEL_IDS = Object.keys(MODELS) as CharacterModel[];
/** The limits of a model; absent or unknown means the default (createCharacter refuses unknown models separately). */
export const modelOf = (model?: string): ModelLimits =>
	MODELS[model && Object.hasOwn(MODELS, model) ? (model as CharacterModel) : 'v3'];
/** The body size a price estimate may use: the form can hold an out-of-range number, but costs never grow past the
 * model's accepted range. */
export const costBody = (body: number, model?: string): number => {
	const { min, max } = modelOf(model).body;
	return Math.min(max, Math.max(min, Number.isFinite(body) ? body : min));
};
/** V3 style hints (soft guidance the model may not follow exactly), for models with styleHints. */
export const OUTLINES = [
	{ value: '', label: 'Default (black)' },
	{ value: 'single color outline', label: 'Colored' },
	{ value: 'selective outline', label: 'Selective' },
	{ value: 'lineless', label: 'None' }
] as const;
export const DETAILS = [
	{ value: '', label: 'Default (medium)' },
	{ value: 'low detail', label: 'Low' },
	{ value: 'highly detailed', label: 'High' }
] as const;
export const OUTLINE_VALUES: string[] = OUTLINES.map((o) => o.value).filter(Boolean);
export const DETAIL_VALUES: string[] = DETAILS.map((o) => o.value).filter(Boolean);
/** Advanced choices as CreateSpec fields; defaults are left out, so a default creation keeps its request identity. */
export function styleOf(d: Pick<CharacterDraft, 'model' | 'outline' | 'detail'>): {
	model?: Exclude<CharacterModel, 'v3'>;
	outline?: string;
	detail?: string;
} {
	const model = d.model && d.model !== 'v3' ? { model: d.model } : {};
	if (!modelOf(d.model).styleHints) return model;
	return {
		...model,
		...(d.outline ? { outline: d.outline } : {}),
		...(d.detail ? { detail: d.detail } : {})
	};
}
export const autoFrame = (body: number) =>
	Math.min(256, 16 * Math.ceil((body + 2 * Math.min(16, Math.max(8, Math.ceil(body / 8)))) / 16));
/** The draft holds typed text (name, details, prompt or seed) that leaving would lose, compared with the form it
 * opened as (saved defaults can write the prompt's base body line). */
export function draftTyped(
	draft: CharacterDraft,
	opening: CharacterDraft = newCharacterDraft()
): boolean {
	const text = (d: CharacterDraft) => [d.name, d.details, d.prompt, d.seed].join('\n');
	return text(draft) !== text(opening);
}

/** Anything in the form differs from how it opened, so a reload must bring it back. */
export function draftChanged(draft: CharacterDraft, opening: CharacterDraft): boolean {
	const content = ({ reference, ...rest }: CharacterDraft) =>
		stableStringify({ ...rest, reference: !!reference });
	return content(draft) !== content(opening);
}

/** The form a saved creation came from, as far as its request tells. The seed stays empty: the same one would only
 *  bring back the same drawing. */
export function draftFromSpec(spec: CreateSpec): CharacterDraft {
	const d = newCharacterDraft();
	const auto = autoFrame(spec.size),
		frame = spec.frame ?? auto;
	if (!spec.unnamed) d.name = spec.name;
	if (spec.bodyType) d.bodyType = spec.bodyType;
	readPrompt(
		d,
		spec.exactPrompt || spec.bodyType ? spec.description : basePrompt(spec.description)
	);
	return Object.assign(d, {
		body: spec.size,
		bodyPreset: BODY_SIZES.some((size) => size === spec.size) ? spec.size : null,
		frame,
		auto: frame === auto,
		view: spec.view ?? d.view,
		selected: spec.directions.map(({ id }) => id),
		mirrors: Object.fromEntries(
			spec.directions.flatMap(({ id, mirrorOf }) => (mirrorOf ? [[id, mirrorOf]] : []))
		),
		sideFacingAngle: spec.sideFacingAngle,
		model: spec.model,
		outline: spec.outline,
		detail: spec.detail,
		reference: spec.reference && {
			...spec.reference,
			name: 'reference.png',
			previewBox: `0 0 ${spec.reference.width} ${spec.reference.height}`
		}
	});
}

export function newCharacterDraft(): CharacterDraft {
	return {
		name: '',
		details: '',
		kind: UNSET,
		build: UNSET,
		proportions: UNSET,
		skin: UNSET,
		prompt: UNDERWEAR_BODY,
		body: 64,
		bodyPreset: 64,
		frame: 80,
		auto: true,
		view: 'low top-down',
		selected: [...DIRECTIONS],
		mirrors: { 'north-west': 'north-east', west: 'east', 'south-west': 'south-east' },
		seed: ''
	};
}

function recognized(line: string): { key: Trait; value: string } | undefined {
	const text = line
		.trim()
		.replace(/\s*:\s*/, ': ')
		.toLowerCase();
	for (const key of TRAIT_KEYS)
		for (const value of TRAITS[key].options)
			if (text === `${TRAITS[key].label}: ${value}`.toLowerCase()) return { key, value };
}
/** Only complete known trait lines are interpreted. Arbitrary prose is never guessed or rewritten. */
export function readPrompt(
	d: CharacterDraft,
	prompt: string,
	preserveDetailsWhitespace = false
): void {
	d.prompt = prompt;
	const lines = prompt.split('\n'),
		matches = Object.fromEntries(TRAIT_KEYS.map((k) => [k, [] as number[]])) as Record<
			Trait,
			number[]
		>;
	lines.forEach((line, i) => {
		const hit = recognized(line);
		if (hit) matches[hit.key].push(i);
	});
	const owned = new Set<number>();
	for (const key of TRAIT_KEYS) {
		const indices = matches[key];
		d[key] = indices.length === 1 ? recognized(lines[indices[0]])!.value : UNSET;
		if (indices.length === 1) owned.add(indices[0]);
	}
	const details = lines.filter((line, i) => !owned.has(i) && !isBaseBody(line)).join('\n');
	d.details = preserveDetailsWhitespace ? details : details.trim();
}
/** The one body the prompt names, on its own line or among other words. Two of them conflict. */
export const isNudeBase = ({ prompt }: Pick<CharacterDraft, 'prompt'>) =>
	prompt.split(BASE_BODY).length === 2 && !prompt.includes(UNDERWEAR_BODY);
export function writeNudeBase(d: CharacterDraft, nude: boolean): void {
	const body = nude ? BASE_BODY : UNDERWEAR_BODY;
	const lines = d.prompt ? d.prompt.split('\n') : [];
	// The user's own text may share the body's line: its clothes change in place, so the prompt never asks for both.
	if (!lines.some(isBaseBody) && baseClothesIn(d.prompt))
		return readPrompt(d, d.prompt.replace(UNDERWEAR_BODY, body).replace(BASE_BODY, body));
	const first = lines.findIndex(isBaseBody);
	const next = lines.filter((line) => !isBaseBody(line));
	next.splice(first < 0 ? next.length : first, 0, body);
	readPrompt(d, next.join('\n'));
}
/** The humanoid choices a four-legged body leaves out. */
export type HumanoidChoices = { nude: boolean; traits: Partial<Record<Trait, string>> };
/** A four-legged body drops the humanoid base body line and traits and returns them. Humanoid takes them back as `left`
 *  (else the default base body line), except where the prompt has said something else since. */
export function writeBodyType(
	d: CharacterDraft,
	type: BodyType,
	left?: HumanoidChoices
): HumanoidChoices | undefined {
	if (type === 'humanoid') {
		delete d.bodyType;
		if (!d.prompt.split('\n').some(isBaseBody)) writeNudeBase(d, left?.nude ?? false);
		for (const key of HUMANOID_TRAITS)
			if (d[key] === UNSET) writeTrait(d, key, left?.traits[key] ?? UNSET);
		return;
	}
	const dropped = {
		nude: isNudeBase(d),
		traits: Object.fromEntries(HUMANOID_TRAITS.map((key) => [key, d[key]]))
	};
	d.bodyType = type;
	for (const key of HUMANOID_TRAITS) writeTrait(d, key, UNSET);
	readPrompt(
		d,
		d.prompt
			.split('\n')
			.filter((line) => !isBaseBody(line))
			.join('\n')
	);
	return dropped;
}
export function writeTrait(d: CharacterDraft, key: Trait, value: string): void {
	const lines = d.prompt.split('\n'),
		indices = lines.map((l, i) => (recognized(l)?.key === key ? i : -1)).filter((i) => i >= 0);
	const at =
		indices[0] ?? (lines.findIndex(isBaseBody) >= 0 ? lines.findIndex(isBaseBody) : lines.length);
	const next = lines.filter((_, i) => !indices.includes(i));
	if (value !== UNSET) next.splice(at, 0, `${TRAITS[key].label}: ${value}`);
	readPrompt(d, next.join('\n'));
}
export function writeDetails(d: CharacterDraft, value: string): void {
	const lines = d.prompt.split('\n'),
		counts = Object.fromEntries(TRAIT_KEYS.map((k) => [k, 0])) as Record<Trait, number>;
	for (const line of lines) {
		const hit = recognized(line);
		if (hit) counts[hit.key]++;
	}
	let inserted = false;
	const next: string[] = [];
	for (const line of lines) {
		const hit = recognized(line);
		if (isBaseBody(line) || (hit && counts[hit.key] === 1)) next.push(line);
		else if (!inserted) {
			next.push(value);
			inserted = true;
		}
	}
	if (!inserted) next.unshift(value);
	// Keep spaces/newlines while typing in Details; only known trait lines leave the field.
	readPrompt(d, next.filter((l, i) => l || i > 0).join('\n'), true);
}
export function setPreset(d: CharacterDraft, id: string): void {
	const p = PRESETS.find((p) => p.id === id)!;
	d.selected = [...p.selected];
	d.mirrors = { ...p.mirrors };
	d.view = p.view;
}
export function presetOf(d: Pick<CharacterDraft, 'selected' | 'mirrors'>): string | undefined {
	return PRESETS.find(
		(p) =>
			p.selected.length === d.selected.length &&
			p.selected.every((v) => d.selected.includes(v)) &&
			JSON.stringify(Object.entries(p.mirrors).sort()) ===
				JSON.stringify(Object.entries(d.mirrors).sort())
	)?.id;
}
/** Returns the mirrored direction that now uses its own view, if removing `dir` promoted one. */
export function toggleDirection(
	d: Pick<CharacterDraft, 'selected' | 'mirrors'>,
	dir: DirectionName
): DirectionName | undefined {
	if (!d.selected.includes(dir)) {
		d.selected.push(dir);
		return undefined;
	}
	d.selected = d.selected.filter((v) => v !== dir);
	delete d.mirrors[dir];
	let promoted: DirectionName | undefined;
	for (const target of DIRECTIONS)
		if (d.mirrors[target] === dir) {
			delete d.mirrors[target];
			promoted = target;
		}
	return promoted;
}
export function toggleMirror(
	d: Pick<CharacterDraft, 'selected' | 'mirrors'>,
	dir: DirectionName
): void {
	const other = mirrorPartner(dir);
	if (!other) return;
	if (d.mirrors[dir]) {
		delete d.mirrors[dir];
		return;
	}
	delete d.mirrors[other];
	if (!d.selected.includes(dir)) d.selected.push(dir);
	if (!d.selected.includes(other)) d.selected.push(other);
	d.mirrors[dir] = other;
}
export function facingOf(d: Pick<CharacterDraft, 'selected' | 'mirrors'>): RigDirection[] {
	return DIRECTIONS.filter((id) => d.selected.includes(id)).map((id) => ({
		id,
		...(d.mirrors[id] ? { mirrorOf: d.mirrors[id] } : {})
	}));
}

export const sideFacingAngleOf = (
	d: Pick<CharacterDraft, 'selected' | 'view' | 'sideFacingAngle'>
) => (sideFacingAvailable(d.view, d.selected) ? d.sideFacingAngle : undefined);
/** Validate again before any paid request; saved drafts and imported settings are not trusted. */
export function facingErrors(dirs: RigDirection[]): LocalizedError[] {
	if (!dirs.length)
		return [
			new LocalizedError('Choose at least one direction.', 'create.config.errors.noDirection')
		];
	if (new Set(dirs.map((d) => d.id)).size !== dirs.length)
		return [new LocalizedError('Duplicate direction.', 'create.config.errors.duplicateDirection')];
	const errors: LocalizedError[] = [];
	for (const d of dirs) {
		if (!DIRECTIONS.includes(d.id))
			errors.push(
				new LocalizedError('Unknown direction.', 'create.config.errors.unknownDirection')
			);
		if (
			d.mirrorOf &&
			(mirrorPartner(d.id) !== d.mirrorOf || !dirs.some((s) => s.id === d.mirrorOf && !s.mirrorOf))
		)
			errors.push(
				new LocalizedError(
					`Invalid mirror source for ${d.id}.`,
					'create.config.errors.invalidMirror',
					{ direction: d.id }
				)
			);
	}
	return errors;
}
/** The body size problem for a model, if any (its range from MODELS). */
export function bodyErrors(body: number | undefined, model?: string): LocalizedError[] {
	const m = modelOf(model),
		{ min, max } = m.body;
	if (!Number.isInteger(body) || body! < min || body! > max)
		return [
			m === MODELS.v3
				? new LocalizedError(
						`Body size must be ${min}–${max} whole pixels.`,
						'create.config.errors.bodyRange',
						{ min, max }
					)
				: new LocalizedError(
						`Body size must be ${min}–${max} whole pixels with ${m.label}.`,
						'create.config.errors.bodyRangeModel',
						{ min, max, model: m.label }
					)
		];
	if (body! % BODY_STEP)
		return [
			new LocalizedError(
				`Body size must use ${BODY_STEP} px steps (${min}, ${min + BODY_STEP}, …, ${max}).`,
				'create.config.errors.bodyStep',
				{ step: BODY_STEP, min, next: min + BODY_STEP, max }
			)
		];
	return [];
}
export const validBodySize = (body: number | undefined, model?: string) =>
	!bodyErrors(body, model).length;
export function sizeErrors(
	body: number | undefined,
	frame: number | undefined,
	model?: string
): LocalizedError[] {
	const bad = bodyErrors(body, model);
	if (bad.length) return bad;
	const min = autoFrame(body!);
	if (!Number.isInteger(frame) || frame! < 32 || frame! > 256)
		return [
			new LocalizedError(
				`Frame must be ${min}–256 whole pixels.`,
				'create.config.errors.frameRange',
				{
					min
				}
			)
		];
	// Less room than the automatic frame is a fit risk, not a request PixelLab refuses: drawn views that overflow stop for review.
	return frame! < min
		? [
				new PreflightWarning(
					'frame-room',
					`A ${frame} px frame leaves less room than ${min} px around a ${body} px body. Parts of the character may not fit.`,
					'create.config.errors.frameRoom',
					{ frame: frame!, min, body: body! }
				)
			]
		: [];
}
export function draftErrors(d: CharacterDraft): LocalizedError[] {
	const frame = d.auto && Number.isFinite(d.body) ? autoFrame(d.body!) : d.frame;
	const referenceIssue = characterReferenceIssue(d.reference, d.model, frame, d.body);
	return [
		...sizeErrors(d.body, frame, d.model),
		...(referenceIssue ? [referenceIssue] : []),
		...facingErrors(facingOf(d)),
		...(d.seed &&
		(!/^\d+$/.test(d.seed) ||
			!Number.isSafeInteger(Number(d.seed)) ||
			Number(d.seed) > Number.MAX_SAFE_INTEGER - 100_000)
			? [
					new LocalizedError(
						'Seed must be a safe, non-negative whole number.',
						'create.config.errors.seed'
					)
				]
			: []),
		// The base body line alone is the untouched template and would buy a generic character nobody described; a reference
		// image describes the look by itself.
		...(!d.prompt.trim() || (!d.reference && isBaseBody(d.prompt))
			? [new LocalizedError('Describe your character.', 'create.config.errors.promptRequired')]
			: d.prompt.length > 2000
				? [
						new LocalizedError(
							'The complete prompt must be 2,000 characters or fewer.',
							'create.config.errors.promptLength'
						)
					]
				: [])
	];
}
export const freshSeed = () =>
	1 + Math.floor(crypto.getRandomValues(new Uint32Array(1))[0] % 2_000_000_000);
