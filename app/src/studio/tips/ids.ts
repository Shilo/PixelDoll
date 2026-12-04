/** Every tip, in priority order (catalog.svelte.ts defines each). Plain data, so tests can mark them done. */
export const TIP_IDS = [
	'customize',
	'new-character',
	'cloud-sync',
	'pixellab',
	'gear',
	'export',
	'add-item',
	'add-drafts',
	'generate-items',
	'add-move',
	'add-state',
	'ai-apps'
] as const;
export type TipId = (typeof TIP_IDS)[number];
