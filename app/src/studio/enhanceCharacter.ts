import {
	readPrompt,
	styleOf,
	TRAIT_KEYS,
	UNSET,
	writeDetails,
	writeTrait,
	type CharacterDraft
} from './characterConfig.ts';
import type { EnhanceCharacterV3Prompt } from '../lib/pixellab/routes.ts';
import { message, type Message } from '../lib/message.ts';

export function characterEnhanceInput(draft: CharacterDraft): EnhanceCharacterV3Prompt {
	const { outline, detail } = styleOf(draft);
	return {
		description: draft.prompt,
		image_size: { width: draft.body || 0, height: draft.body || 0 },
		view: draft.view,
		...(outline ? { outline } : {}),
		...(detail ? { detail } : {})
	};
}

/** The Details prose from an enhanced whole prompt: the enhancer sees the whole appearance, its prose improves Details,
 *  and the selected trait hints remain authoritative. */
export function enhancedDetails(draft: CharacterDraft, enhanced: string): string | Message {
	const parsed = { ...draft };
	readPrompt(parsed, enhanced);
	for (const key of TRAIT_KEYS) writeTrait(parsed, key, UNSET);
	if (!parsed.details.trim()) return message('create.form.noDetails');
	const candidate = { ...draft };
	writeDetails(candidate, parsed.details);
	if (candidate.prompt.length > 2000) return message('create.form.tooLong');
	return parsed.details;
}
