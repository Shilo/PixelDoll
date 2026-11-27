import { t } from 'svelte-whisper';
import type { JobRec } from '../lib/pixellab/queue.ts';
import { displayNestedMessage } from '../lib/i18n.ts';
import {
	characterModelLabels,
	modelLabel,
	moveModelLabels,
	stateModelLabels
} from './modelLabels.ts';

/** A row's title: the localized one the request was made with, else its stored English label (older or untitled rows). */
export const jobLabel = ({ label, title }: Pick<JobRec, 'label' | 'title'>) =>
	title
		? displayNestedMessage(title)
		: /^skeleton sha256:.{8}/.test(label)
			? t('activity.findingJoints')
			: label.replace(/^M3 /, '');

export const jobStateText = (state: JobRec['state']) => t(`activity.state.${state}`);

export function jobModelLabel({
	method,
	endpoint,
	params,
	tag,
	title
}: Pick<JobRec, 'method' | 'endpoint' | 'params' | 'tag' | 'title'>) {
	if (method !== 'POST') return;
	const mode = (params as { mode?: unknown } | null)?.mode;
	switch (endpoint) {
		case '/create-character-v3':
			// Rig registration reuses V3 to draw the rig, not to make a character the user chose a model for.
			if (title?.key === 'activity.titleRegistering' || title?.key === 'activity.titleSetup')
				return;
			return t(characterModelLabels.v3);
		case '/create-character-pro':
			return t(characterModelLabels.pro);
		case '/create-character-pro-flash':
			return t(characterModelLabels['pro-flash']);
		case '/create-character-with-8-directions':
			return typeof mode === 'string' ? modelLabel(characterModelLabels, mode) : undefined;
		case '/characters/animations':
		case '/animate-character':
			return typeof mode === 'string' ? modelLabel(moveModelLabels, mode) : undefined;
		case '/animate-with-text-v3':
			return t(moveModelLabels.v3);
		case '/animate-with-skeleton-v3':
			return t(moveModelLabels['skeleton-v3']);
		case '/animate-pixminimax':
			return t(moveModelLabels.pixminimax);
		case '/create-character-state':
		case '/edit-images-v2':
			return t(stateModelLabels.pro);
		case '/edit-animation-v2':
		case '/transfer-outfit-v2':
			return tag === 'studio-state' || tag === 'studio-appearance'
				? t(stateModelLabels.pro)
				: undefined;
		case '/edit-image-pro-flash':
			return t(stateModelLabels['pro-flash']);
		case '/edit-image-pixen':
			return t(stateModelLabels.pixen);
	}
}
