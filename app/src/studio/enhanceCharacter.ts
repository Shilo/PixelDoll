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
import { shortenEnhancement } from './promptEnhance.ts';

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

function detailsFrom(draft: CharacterDraft, prompt: string) {
	const parsed = { ...draft };
	readPrompt(parsed, prompt);
	for (const key of TRAIT_KEYS) writeTrait(parsed, key, UNSET);
	return parsed.details.trim();
}

/** The Details prose from an enhanced whole prompt: the enhancer sees the whole appearance, its prose improves Details,
 *  and the selected trait hints remain authoritative. */
export function enhancedDetails(
	draft: CharacterDraft,
	enhanced: string,
	shorten = false
): string | Message {
	const details = detailsFrom(draft, enhanced);
	if (!details) return message('create.form.noDetails');
	const candidate = { ...draft };
	writeDetails(candidate, details);
	if (candidate.prompt.length <= 2000) return details;
	if (!shorten) return message('create.form.tooLong');
	writeDetails(candidate, 'x');
	// A cut can turn prose into a recognized trait line. Parse again so applying the preview cannot change a trait.
	const shortened = detailsFrom(
		draft,
		shortenEnhancement(details, Infinity, 2001 - candidate.prompt.length)
	);
	writeDetails(candidate, shortened);
	return shortened && candidate.prompt.length <= 2000 ? shortened : message('create.form.tooLong');
}
