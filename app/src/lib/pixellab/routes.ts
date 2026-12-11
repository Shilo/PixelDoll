// Typed request builders for the PixelLab v2 routes PixelDoll uses. Field names from docs/research/pixellab/pixellab-openapi-v2.json.
// Only the fields we use are typed; the API accepts more.

export type Direction =
	'south' | 'south-east' | 'east' | 'north-east' | 'north' | 'north-west' | 'west' | 'south-west';
export interface B64Image {
	type: 'base64';
	base64: string;
	format?: 'png';
}
export interface Size {
	width: number;
	height: number;
}
export interface SizedImage {
	image: B64Image;
	size: Size;
}
export interface TargetPalette {
	colors?: string[];
	max_colors?: number;
}
export interface Usage {
	type: 'usd' | 'generations';
	usd?: number | null;
	generations?: number | null;
}

export interface Req {
	method: 'GET' | 'POST' | 'DELETE';
	path: string;
	body?: unknown;
}
const post = (path: string, body: unknown): Req => ({ method: 'POST', path, body });
const get = (path: string): Req => ({ method: 'GET', path });

export const png = (base64: string): B64Image => ({ type: 'base64', base64, format: 'png' });
export const EDIT_MIN_FRAMES = 2; // edit-animation-v2 schema: 2–16 input frames.

// ---- requests ----
export interface CreateCharacterV3 {
	description: string;
	image_size?: Size; // 32-256
	n_directions?: 4 | 8; // default 8; 4 requires reference_image (422 otherwise, verified live)
	view?: 'low top-down' | 'high top-down' | 'side';
	template_id?: string; // default "mannequin"
	seed?: number;
	no_background?: boolean;
	outline?: string;
	detail?: string;
	reference_image?: B64Image; // import mode: south view; with every other direction in direction_images = 0.25 gen, pixel-exact (S3)
	direction_images?: Partial<Record<Direction, B64Image>>;
}
export type CreateCharacterStandard = Pick<
	CreateCharacterV3,
	'description' | 'image_size' | 'view' | 'template_id' | 'seed' | 'outline' | 'detail'
> & { directions?: Partial<Record<Direction, B64Image>> };
/** Pro Flash draws the south view, then V3 rotates it into 8 (S4: chibi style; rejects no_background and n_directions 4). */
export interface CreateCharacterProFlash {
	description: string;
	image_size?: Size; // 16-256 in 4 px steps
	view?: CreateCharacterV3['view'];
	template_id?: string;
	seed?: number;
	style_image?: SizedImage & { usage_description: string };
}
/** Pro draws all eight views itself (create_with_style, text only); it follows prompts more closely than V3. */
export interface CreateCharacterPro {
	description: string;
	image_size: Size; // 32-168; the stored canvas may grow to 256 to fit the drawing
	view?: CreateCharacterV3['view'];
	template_id?: string;
	seed?: number;
	no_background?: boolean;
	method?: 'create_from_concept';
	concept_image?: B64Image;
}
export interface EnhanceCharacterV3Prompt {
	description: string;
	image_size: Size;
	view?: CreateCharacterV3['view'];
	outline?: string;
	detail?: string;
}
export interface EnhancedCharacterV3Prompt {
	enhanced_prompt: string;
	usage?: Usage | null;
}
export interface EnhancePixenPrompt {
	description: string;
	image_size: Size;
	view?: 'low top-down' | 'high top-down' | 'side';
	no_background?: boolean;
}
export interface EnhanceAnimationV3Prompt {
	first_frame: B64Image;
	last_frame?: B64Image;
	action: string;
	engine: 'v3' | 'pixminimax' | 'skeleton-v3';
	frame_count: number;
}
export const CHARACTER_ACTION_TEMPLATES = {
	walk: { action: 'walking', frames: 8, loop: true, v3: true },
	run: { action: 'running', frames: 8, loop: true, v3: true },
	sprint: { action: 'full sprinting', frames: 8, loop: true, v3: true },
	'breathing-idle': { action: 'idle breathing', frames: 8, loop: true, v3: false },
	'right-punch': { action: 'punch', frames: 8, loop: false, v3: false },
	'left-punch': { action: 'left punch', frames: 8, loop: false, v3: false },
	'high-kick': { action: 'high kick', frames: 8, loop: false, v3: false },
	'swoop-kick': { action: 'swoop kick', frames: 8, loop: false, v3: false },
	'two-punch-combo': { action: 'two punch combo', frames: 16, loop: false, v3: false },
	uppercut: { action: 'uppercut', frames: 8, loop: false, v3: false }
} as const;
export type CharacterActionTemplate = keyof typeof CHARACTER_ACTION_TEMPLATES;

export function savedCharacterActionTemplate(
	motion?: string,
	model?: 'v3' | 'pixminimax'
): CharacterActionTemplate | undefined {
	const match = motion?.match(/^template-action:(v3|pixminimax):(.+)$/);
	if (
		match &&
		(!model || model === match[1]) &&
		Object.hasOwn(CHARACTER_ACTION_TEMPLATES, match[2])
	)
		return match[2] as CharacterActionTemplate;
}

export interface CharacterAnimation {
	character_id: string;
	mode?: BaseAnimMode; // newer models only: legacy template/pro modes do not type-check (D8, user rule 2026-10-21)
	template_animation_id?: string; // optional in skeleton-v3: omit for one custom action_description motion shared by group
	template_action?: (typeof CHARACTER_ACTION_TEMPLATES)[CharacterActionTemplate]['action'];
	action_description?: string;
	animation_name?: string;
	animation_group_id?: string;
	directions?: Direction[];
	frame_count?: number;
	keep_first_frame?: boolean; // v3/pixminimax: false = exactly frame_count frames
	target_palette?: TargetPalette;
	seed?: number;
}

// Newer models only. skeleton-v3 supports template poses or a shared custom action_description motion.
export type BaseAnimMode = 'skeleton-v3' | 'v3' | 'pixminimax';
export interface BaseAnim {
	name: string;
	template: string;
	action: string;
	frames: number;
}
export const BASE_ANIMS: BaseAnim[] = [
	{ name: 'idle', template: 'breathing-idle', action: 'breathing idle, standing still', frames: 4 },
	{ name: 'walk', template: 'walking-8-frames', action: 'walking', frames: 8 }
];
/** The PixelLab skeleton-v3 templates Studio moves animate with on a registered character, keyed by the move's action.
 *  Only templates that passed the 2026-11-24 blind study in every tested view are listed
 *  (docs/research/2026-11-24-template-study/README.md). `frames` is the count the template returns. */
export interface MoveTemplate extends BaseAnim {
	/** Whether the motion is a cycle, which sets the move's Loop default. */
	loop: boolean;
	/** The move's prompt when no suggestion supplies one; `actionOf` cannot name a template that is not a gait. */
	prompt?: string;
}
export const MOVE_TEMPLATES: Readonly<Record<string, MoveTemplate>> = {
	walk: { ...BASE_ANIMS[1], loop: true },
	run: { name: 'run', template: 'running-8-frames', action: 'running', frames: 8, loop: true },
	jump: {
		name: 'jump',
		template: 'two-footed-jump',
		action: 'jumping with both feet',
		frames: 7,
		loop: false
	},
	// Qualified, with no Studio move of their own, so Advanced offers them. The study's other valid templates either
	// duplicate an existing move or lost to it (the idle variants lost to the authored idle).
	'getting-up': {
		name: 'getting-up',
		template: 'getting-up',
		action: 'getting up',
		prompt: 'getting up from the ground',
		frames: 5,
		loop: false
	},
	'scary-walk': {
		name: 'scary-walk',
		template: 'scary-walk',
		action: 'walking',
		prompt: 'walking, hunched and menacing',
		frames: 8,
		loop: true
	},
	'running-jump': {
		name: 'running-jump',
		template: 'running-jump',
		action: 'jumping',
		prompt: 'jumping while running',
		frames: 8,
		loop: false
	}
};
export const baseAnimation = (
	mode: BaseAnimMode,
	character_id: string,
	a: BaseAnim,
	directions: Direction[],
	seed?: number
): CharacterAnimation =>
	mode === 'skeleton-v3'
		? {
				character_id,
				mode,
				template_animation_id: a.template,
				animation_name: a.name,
				directions,
				seed
			}
		: {
				character_id,
				mode,
				action_description: a.action,
				frame_count: a.frames,
				keep_first_frame: false,
				animation_name: a.name,
				directions,
				seed
			};
/** Pro inpaint (B14 grid fallback, S4/S5): white mask = generate, black = keep; result in last_response.image. */
export interface InpaintV3 {
	description: string;
	inpainting_image: SizedImage;
	mask_image: SizedImage;
	seed?: number;
	no_background?: boolean;
}
type EditImageInput = { image: B64Image } & Size;
export type EditImagesV2 = {
	edit_images: EditImageInput[];
	image_size: Size;
	seed?: number;
	no_background?: boolean;
} & (
	| { method: 'edit_with_text'; description: string }
	| { method: 'edit_with_reference'; reference_image: EditImageInput; description?: string }
);
export type EditImageSheet = Extract<EditImagesV2, { method: 'edit_with_reference' }> & {
	description: string;
	edit_images: [EditImageInput];
	seed: number;
	no_background: false;
};
export interface CreateCharacterState {
	character_id: string;
	edit_description: string;
	state_name: string;
	seed?: number;
	no_background?: boolean;
	use_color_palette_from_reference?: boolean;
}
export interface EditImagePixen {
	image: B64Image;
	description: string;
	width: number;
	height: number;
	seed?: number;
	no_background?: boolean;
}
export type EditImageProFlash = {
	image: B64Image;
	seed?: number;
	no_background?: boolean;
} & ({ method: 'text'; description: string } | { method: 'reference'; reference_image: B64Image });
export type TransferOutfitV2 = Omit<EditAnimationV2, 'description'> & {
	reference_image: SizedImage;
	additional_instructions?: string;
};
/** edit-animation-v2 frames per call by image_size (all frames share one grid; OpenAPI): ≤64 px 16, 65–80 px 9, 81–256 px 4. */
export const editFrameCap = (px: number) => (px <= 64 ? 16 : px <= 80 ? 9 : 4);
/** Pro Flash's provisional price per image by its longest side (GET /pro-flash/cost for create and edit; edits billed it
 *  at 48, 64 and 80 px on 2026-12-04): 5 gens to 96 px, 6 to 208 px, then 9. */
export const proFlashImageGens = (side: number) => (side <= 96 ? 5 : side <= 208 ? 6 : 9);
/** Pro's price per request by its image side, which no endpoint quotes: create-character-pro billed 10 gens from 32 to
 *  84 px, 15 from 88 to 112 px and 25 from 116 to 168 px (live 2026-12-04), and managed States follow the same steps on
 *  their padded artwork. */
export const proImageGens = (side: number) => (side <= 84 ? 10 : side <= 112 ? 15 : 25);
export interface EditAnimationV2 {
	description: string;
	frames: SizedImage[];
	image_size: Size;
	seed?: number;
	no_background?: boolean;
	target_palette?: TargetPalette;
}
/** Raw skeleton-v3: pose `first_frame` (in pose first_frame_keypoints) into one frame per keypoints entry (3-15), same size. */
export interface ApiKeypoint {
	label: string;
	x: number;
	y: number;
	z_index?: number;
} // x/y = 0-1 fractions of the image
export interface AnimateSkeletonV3 {
	description: string; // what the character looks like (noun phrase)
	action: string;
	direction: Direction;
	view?: 'low top-down' | 'high top-down' | 'side';
	first_frame: B64Image;
	first_frame_keypoints: ApiKeypoint[];
	keypoints: ApiKeypoint[][];
	template_id?: string;
	seed?: number;
	no_background?: boolean;
}

export const routes = {
	createCharacterV3: (b: CreateCharacterV3) => post('/create-character-v3', b),
	createCharacterStandard: (b: CreateCharacterStandard) =>
		post('/create-character-with-8-directions', { ...b, mode: 'standard' }),
	createCharacterPro: (b: CreateCharacterPro) => post('/create-character-pro', b),
	createCharacterProFlash: (b: CreateCharacterProFlash) => post('/create-character-pro-flash', b),
	enhanceCharacterV3Prompt: (b: EnhanceCharacterV3Prompt) =>
		post('/enhance-character-v3-prompt', b),
	enhancePixenPrompt: (b: EnhancePixenPrompt) => post('/enhance-pixen-prompt', b),
	enhanceAnimationV3Prompt: (b: EnhanceAnimationV3Prompt) =>
		post('/enhance-animation-v3-prompt', b),
	animateCharacter: (b: CharacterAnimation) => post('/characters/animations', b),
	getCharacter: (id: string) => get(`/characters/${encodeURIComponent(id)}`),
	estimateSkeleton: (image: B64Image) => post('/estimate-skeleton', { image }),
	editAnimationV2: (b: EditAnimationV2) => post('/edit-animation-v2', b),
	editImageSheet: (b: EditImageSheet) => post('/edit-images-v2', b),
	editImagesV2: (body: EditImagesV2) => post('/edit-images-v2', body),
	createCharacterState: (body: CreateCharacterState) => post('/create-character-state', body),
	editImagePixen: (body: EditImagePixen) => post('/edit-image-pixen', body),
	editImageProFlash: (body: EditImageProFlash) => post('/edit-image-pro-flash', body),
	transferOutfitV2: (body: TransferOutfitV2) => post('/transfer-outfit-v2', body),
	proFlashCapabilities: () => get('/pro-flash/capabilities'),
	animateWithSkeletonV3: (b: AnimateSkeletonV3) => post('/animate-with-skeleton-v3', b),
	animateWithTextV3: (b: TextAnimation & { action: string }) => post('/animate-with-text-v3', b),
	animatePixminimax: (
		b: TextAnimation & {
			description: string;
			subject_description: string;
			initial_pose?: string;
			view: 'low top-down' | 'high top-down' | 'side';
			direction: Direction;
		}
	) => post('/animate-pixminimax', b),
	inpaintV3: (b: InpaintV3) => post('/inpaint-v3', b)
};

type TextAnimation = {
	first_frame: B64Image;
	last_frame?: B64Image;
	frame_count: number;
	seed?: number;
	no_background: true;
	enhance_prompt: false;
};

// ---- responses ----
// Async routes return background_job_id (or background_job_ids for /characters/animations: one per direction).
export interface SubmitResponse {
	background_job_id?: string;
	background_job_ids?: string[];
	character_id?: string;
	animation_group_id?: string;
	directions?: Direction[];
	usage?: Usage | null;
	estimated_generations?: number;
}
export interface Job {
	id: string;
	status: string; // "processing" | "completed" | "failed" | ... (open-ended)
	created_at: string;
	usage?: Usage | null;
	last_response?: JobLastResponse | null;
}
type InlineJobImage = {
	type?: 'base64' | 'rgba_bytes';
	base64: string;
	width?: number;
	height?: number;
};

export interface JobLastResponse {
	status?: string;
	code?: number;
	error?: string;
	progress?: number;
	queue_position?: number;
	estimated_wait_seconds?: number;
	direction?: Direction;
	character_id?: string;
	image?: InlineJobImage;
	images?: InlineJobImage[];
	image_url?: string;
	storage_urls?: Record<string, string | string[] | null>; // character: {dir: url}; animation: {frames: [url]}
	paste_x?: number;
	paste_y?: number;
	[k: string]: unknown;
}
export interface Balance {
	credits: { type: 'usd'; usd: number };
	subscription: {
		type: 'generations';
		status: string;
		plan?: string | null;
		generations: number;
		total: number;
	};
}

export const jobIdsOf = (r: SubmitResponse): string[] =>
	r.background_job_ids ?? (r.background_job_id ? [r.background_job_id] : []);

export type JobImage = {
	label: string;
	b64?: string;
	rgba?: { b64: string; w: number; h: number };
	url?: string;
};
/** Result order of one job: labels are "<index>" or "<direction>/<index>". */
export const frameOrder = (a: { label: string }, b: { label: string }) =>
	Number(a.label.split('/').at(-1)) - Number(b.label.split('/').at(-1));
// Result images of a finished job. Prefers inline `images` (animations, edits, inpaint) over `storage_urls` (create-character).
export function jobImages(lr: JobLastResponse | null | undefined): JobImage[] {
	if (!lr) return [];
	const prefix = lr.direction ? `${lr.direction}/` : '';
	const inline = lr.images?.length ? lr.images : lr.image?.base64 ? [lr.image] : [];
	if (inline.length)
		return inline.map((im, i) =>
			im.type === 'rgba_bytes'
				? { label: prefix + i, rgba: { b64: im.base64, w: im.width ?? 0, h: im.height ?? 0 } }
				: { label: prefix + i, b64: im.base64 }
		);
	const out: JobImage[] = [];
	for (const [k, v] of Object.entries(lr.storage_urls ?? {})) {
		if (typeof v === 'string') out.push({ label: k, url: v });
		else if (Array.isArray(v)) v.forEach((u, i) => out.push({ label: prefix + i, url: u }));
	}
	if (!out.length && typeof lr.image_url === 'string' && lr.image_url)
		out.push({ label: prefix + '0', url: lr.image_url });
	return out;
}

export function selfTest() {
	console.assert(
		jobIdsOf({ background_job_ids: ['a', 'b'] }).join() === 'a,b' &&
			jobIdsOf({ background_job_id: 'c' }).join() === 'c' &&
			jobIdsOf({}).length === 0,
		'jobIdsOf'
	);
	const anim = jobImages({
		direction: 'east',
		images: [{ type: 'base64', base64: 'x' }],
		storage_urls: { frames: ['u0'] }
	});
	console.assert(
		anim.length === 1 && anim[0].label === 'east/0' && anim[0].b64 === 'x',
		'jobImages prefers inline images'
	);
	console.assert(
		jobImages({ image: { type: 'base64', base64: 'g' } })[0].b64 === 'g',
		'jobImages: inpaint-v3 single image'
	);
	const ch = jobImages({ storage_urls: { south: 'https://s', east: 'https://e' } });
	console.assert(
		ch.map((i) => i.label).join() === 'south,east' && ch[1].url === 'https://e',
		'jobImages storage_urls'
	);
	console.assert(
		baseAnimation('skeleton-v3', 'c', BASE_ANIMS[1], ['south']).template_animation_id ===
			'walking-8-frames' && baseAnimation('v3', 'c', BASE_ANIMS[0], ['south']).frame_count === 4,
		'baseAnimation'
	);
	console.assert(
		editFrameCap(64) === 16 && editFrameCap(80) === 9 && editFrameCap(96) === 4,
		'editFrameCap'
	);
	console.assert(routes.getCharacter('x/y').path === '/characters/x%2Fy', 'path encoding');
}
