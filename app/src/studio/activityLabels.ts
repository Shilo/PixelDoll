import { formatNumber, t } from 'svelte-whisper/svelte';
import type { JobRec } from '../lib/pixellab/queue.ts';
import { displayNestedMessage } from '../lib/i18n.ts';
import { MODEL_NAMES } from './modelPickers.ts';

/** A row's title: the localized one the request was made with, else its stored English label (older or untitled rows). */
export function jobLabel({
	label,
	title,
	paidEstimate
}: Pick<JobRec, 'label' | 'title' | 'paidEstimate'>) {
	const name = title
		? displayNestedMessage(title)
		: /^skeleton sha256:.{8}/.test(label)
			? t('activity.findingJoints')
			: label.replace(/^M3 /, '');
	if (!paidEstimate) return name;
	const { clientName, maximum } = paidEstimate;
	return [
		name,
		clientName === 'AI app' ? t('desktop.genericRequester') : clientName,
		t('moves.estimate', { gens: formatNumber(maximum) })
	].join(' · ');
}

export const jobStateText = (state: JobRec['state']) => t(`activity.state.${state}`);

/** Activity reports the model a request actually ran on, by its real name; an unknown mode shows as sent. */
const MODES: Record<string, string> = {
	standard: MODEL_NAMES.standard,
	v3: MODEL_NAMES.v3,
	'skeleton-v3': MODEL_NAMES.skeletonV3,
	pixminimax: MODEL_NAMES.pixminimax
};
const modeName = (mode: string) => MODES[mode] ?? mode;

export function jobModelLabel({
	method,
	endpoint,
	params,
	tag,
	title
}: Pick<JobRec, 'method' | 'endpoint' | 'params' | 'tag' | 'title'>) {
	if (method !== 'POST') return;
	const mode = (params as { mode?: unknown } | null)?.mode;
	// An item drawn onto a move's view names the model its route runs: Pro redraws it, Inpaint V3 redraws a held one.
	if (title?.key === 'activity.titleItemView' || title?.key === 'activity.titleItemViews') {
		if (endpoint === '/edit-animation-v2') return MODEL_NAMES.pro;
		if (endpoint === '/inpaint-v3') return MODEL_NAMES.inpaintV3;
	}
	switch (endpoint) {
		case '/create-character-v3':
			// Rig registration reuses V3 to draw the rig, not to make a character the user chose a model for.
			if (title?.key === 'activity.titleRegistering' || title?.key === 'activity.titleSetup')
				return;
			return MODEL_NAMES.v3;
		case '/create-character-pro':
			return MODEL_NAMES.pro;
		case '/create-character-pro-flash':
			return MODEL_NAMES.proFlash;
		case '/create-character-with-8-directions':
			return typeof mode === 'string' ? modeName(mode) : undefined;
		case '/characters/animations':
		case '/animate-character':
			return typeof mode === 'string' ? modeName(mode) : undefined;
		case '/animate-with-text-v3':
			return MODEL_NAMES.v3;
		case '/animate-with-skeleton-v3':
			return MODEL_NAMES.skeletonV3;
		case '/animate-pixminimax':
			return MODEL_NAMES.pixminimax;
		case '/create-character-state':
		case '/edit-images-v2':
			return MODEL_NAMES.pro;
		case '/edit-animation-v2':
		case '/transfer-outfit-v2':
			return tag === 'studio-state' || tag === 'studio-appearance' ? MODEL_NAMES.pro : undefined;
		case '/edit-image-pro-flash':
			return MODEL_NAMES.proFlash;
		case '/edit-image-pixen':
			return MODEL_NAMES.pixen;
	}
}
