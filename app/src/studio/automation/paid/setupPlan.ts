import { LocalizedError, message } from '../../../lib/message.ts';
import { loadProject } from '../../../lib/store/project.ts';
import { characterLooks } from '../../appearanceDescription.ts';
import { freshSeed } from '../../characterConfig.ts';
import { savedSetupPlan, setupArtwork, setupInputs, setupQuote } from '../../setup.ts';
import { doc, openingProjectId, setupWorkBlock, startSetup } from '../../state.svelte.ts';
import { AgentError, checkAbort, WorkAdmissionError } from '../contract.ts';
import { text, type Planned } from './plans.ts';
import { stoppedSetupRefusal } from './setupStopped.ts';

export async function setupRigPlan(
	args: Record<string, unknown>,
	signal: AbortSignal,
	prerequisite = false
): Promise<Planned> {
	const characterId = String(args.characterId);
	if (!characterId.startsWith('rig-'))
		throw new AgentError('Open a saved character to set up its rig.', 'unsupported');
	const admit = () => {
		checkAbort(signal);
		if (doc.id !== characterId || openingProjectId())
			throw new WorkAdmissionError('setup_target_changed', 'not_ready');
		const block = setupWorkBlock();
		if (block === 'stopped')
			throw stoppedSetupRefusal() ?? new WorkAdmissionError('setup_stopped', 'stopped_work');
		if (block) throw new WorkAdmissionError('setup_running', 'busy');
	};
	admit();
	const saved = await loadProject(characterId, signal);
	const { rec } = saved;
	const looks = text(args.appearance) || characterLooks(rec);
	const setupInput = (reason: string) => ({
		blocked: {
			characterId,
			reason,
			nextAction: 'Run setup_character_rig with the required input, then price create_item again.'
		}
	});
	if (!looks && prerequisite) return setupInput('Rig setup needs an appearance description.');
	if (!looks)
		throw new AgentError('Describe the saved character’s existing appearance with appearance.');
	const standingClipId = text(args.standingClipId) || undefined;
	if (standingClipId && !rec.manifest.rig.animations.some(({ id }) => id === standingClipId))
		throw new AgentError(
			'Choose a saved standing reference from inspect_character with section rigReferences.',
			'not_found'
		);
	let prepared: Awaited<ReturnType<typeof savedSetupPlan>>;
	let maximum: number;
	let checks: number;
	try {
		prepared = await savedSetupPlan(saved, standingClipId);
		checkAbort(signal);
		({ gens: maximum, checks } = await setupQuote(prepared));
	} catch (error) {
		if (error instanceof LocalizedError) {
			switch (error.translation.key) {
				case 'setup.errors.chooseReference':
					if (prerequisite)
						return setupInput('Rig setup needs a standingClipId from inspect_character.');
					throw new AgentError(
						'Choose standingClipId from the rigReferences section of inspect_character.',
						'not_ready'
					);
				case 'setup.errors.checkStopped':
					throw new AgentError(error.message, 'stopped_work');
				default:
					throw new AgentError(error.message, 'needs_user');
			}
		}
		throw error;
	}
	const [inputs, approvedArtwork] = await Promise.all([setupInputs(prepared), setupArtwork(rec)]);
	admit();
	return {
		plan: {
			kind: 'setup',
			characterId,
			name: rec.manifest.name,
			purpose: message('desktop.generationPurpose.setup', { character: rec.manifest.name }),
			maximum,
			checks,
			tier: 0,
			price: {
				characterId,
				standingClipId: prepared.restAnim,
				reconnect: prepared.reconnect,
				registrationDirections: prepared.registrationDirections,
				framesForMeasurement: prepared.frames.size,
				warnings: prepared.warnings
			},
			binding: { characterId, approvedArtwork, inputs, looks },
			admit,
			start: async ({ receipt }) => {
				admit();
				await startSetup({
					projectId: characterId,
					baseHash: rec.manifest.rig.baseHash,
					restAnim: prepared.restAnim,
					looks,
					looksBaseline: rec.character?.looks ?? null,
					seed: freshSeed(),
					inputs,
					approvedArtwork,
					approvedGens: maximum,
					activityScope: receipt.activityId
				});
			}
		}
	};
}
