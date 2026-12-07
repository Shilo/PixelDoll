import { stoppedSetup } from '../../state.svelte.ts';
import { WorkAdmissionError } from '../contract.ts';

/** A stopped setup holds its character until it is cleared. Its paid receipt names the dismissal step; with no receipt
 *  (Studio started it) only the user can clear it. `characterId` limits the refusal to work it holds. */
export function stoppedSetupRefusal(characterId?: string) {
	const spec = stoppedSetup();
	if (!spec || (characterId && spec.projectId !== characterId)) return undefined;
	const activityId = spec.activityScope?.startsWith('paid:') ? spec.activityScope : undefined;
	return new WorkAdmissionError(
		'setup_stopped',
		'stopped_work',
		' Check get_activity.',
		activityId
			? [
					{
						tool: 'resolve_stopped_move',
						why: 'Clear the stopped rig setup that holds this character. It keeps the receipt and spends nothing.',
						args: { activityId, characterId: spec.projectId, action: 'dismiss' }
					}
				]
			: undefined
	);
}
