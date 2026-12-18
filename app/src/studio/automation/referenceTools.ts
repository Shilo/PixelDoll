// Prepares the free, user-picked half of character creation: open New character with the requested description and
// name, then bring its existing reference picker into view. The user chooses the image and confirms any paid Create,
// so this module never reads a file, submits bytes or spends credits.
import { characterDraftWithDefaults, openingCreationSettings } from '../creationSettings.ts';
import { invoke, isDesktop } from '../../desktop/native.ts';
import { writeDetails } from '../characterConfig.ts';
import { formDrafts } from '../formDrafts.ts';
import { creatingCharacter } from '../experience/state.svelte.ts';
import { readCreatorDraft } from '../creatorDraft.ts';
import { createPresentation, creates, openNewCharacter, ui } from '../state.svelte.ts';
import { ready } from './activity.ts';
import { AgentError, checkAbort, type ToolHandler, type ToolResult } from './contract.ts';

const REVEAL_WAIT_MS = 3000;

const nextFrame = () =>
	new Promise<void>((resolve) => {
		// A hidden tab may never paint, so a timer keeps the reveal bounded there.
		let done = false;
		const finish = () => {
			if (done) return;
			done = true;
			resolve();
		};
		const timer = setTimeout(finish, 50);
		globalThis.requestAnimationFrame?.(() => {
			clearTimeout(timer);
			finish();
		});
	});

const reducedMotion = () =>
	globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

/** Scrolls the existing reference picker into view and focuses its drop control once the screen has rendered. */
async function revealReferencePicker(signal: AbortSignal): Promise<boolean> {
	if (typeof document === 'undefined') return false;
	const end = performance.now() + REVEAL_WAIT_MS;
	await nextFrame();
	while (!signal.aborted && performance.now() <= end) {
		const target = document.querySelector<HTMLElement>('[data-create-reference]');
		if (target?.isConnected) {
			target.scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' });
			const control = target.querySelector<HTMLElement>('button');
			control?.focus({ preventScroll: true });
			return !!control;
		}
		await nextFrame();
	}
	return false;
}

export const prepareCharacterReference: ToolHandler = async (args, signal): Promise<ToolResult> => {
	const description = typeof args.details === 'string' ? args.details.trim() : '';
	if (!description) throw new AgentError('Describe the character first.');
	const name = typeof args.name === 'string' ? args.name.trim() : '';

	await ready(signal);
	if (isDesktop()) {
		try {
			await invoke('desktop_show');
		} catch {
			throw new AgentError('PixelDoll could not open Studio. Open it and try again.', 'failed');
		}
	}
	checkAbort(signal);
	if (ui.sheet || ui.sheetBusy || ui.settingsOverlay || ui.releaseOverlay)
		throw new AgentError('Close the open window before preparing a character reference.', 'busy');
	if (createPresentation.id || creates.some(({ running }) => running))
		throw new AgentError('Finish the current character creation first.', 'busy');
	if (creatingCharacter())
		throw new AgentError(
			'New character is already open. Ask the user to create that character, or clear what they entered and go back, before preparing a reference.',
			'busy'
		);
	if (formDrafts.character || readCreatorDraft())
		throw new AgentError(
			'New character keeps an unfinished draft this would replace. Ask the user to open New character and create it, or clear what they entered and go back, before preparing a reference.',
			'busy'
		);

	const draft = characterDraftWithDefaults(openingCreationSettings('characters'));
	draft.name = name;
	writeDetails(draft, description);
	formDrafts.character = draft;
	openNewCharacter();

	const revealed = await revealReferencePicker(signal);
	return {
		data: {
			ready: true,
			target: 'New character',
			name: draft.name,
			description: draft.details,
			referencePicker: revealed ? 'focused' : 'unavailable',
			submitted: false
		}
	};
};
