import { sha256, stableStringify } from '../../../lib/image/hash.ts';
import { LocalizedError, message } from '../../../lib/message.ts';
import { loadProject } from '../../../lib/store/project.ts';
import { characterLooks } from '../../appearanceDescription.ts';
import { freshSeed } from '../../characterConfig.ts';
import { savedSetupPlan, setupArtwork, setupGens, setupInputs } from '../../setup.ts';
import { doc, openingProjectId, setupWorkBlock, startSetup } from '../../state.svelte.ts';
import { AgentError, checkAbort, UUID_V4 } from '../contract.ts';
import { text, type Planned } from './plans.ts';

export async function setupRigPlan(
	args: Record<string, unknown>,
	signal: AbortSignal
): Promise<Planned> {
	const characterId = String(args.characterId);
	if (!characterId.startsWith('rig-'))
		throw new AgentError('Open a saved character to set up its rig.', 'unsupported');
	const admit = () => {
		checkAbort(signal);
		if (doc.id !== characterId || openingProjectId())
			throw new AgentError(
				'Open the selected character with open_character, then retry.',
				'not_ready'
			);
		const block = setupWorkBlock();
		if (block === 'stopped')
			throw new AgentError(
				'A rig setup is stopped. Review or dismiss it in Studio before starting a new setup.',
				'stopped_work'
			);
		if (block)
			throw new AgentError(
				'A rig setup is running. Wait for it to finish before starting another.',
				'busy'
			);
	};
	admit();
	if (args.dryRun !== true && !UUID_V4.test(text(args.requestId)))
		throw new AgentError(
			'Use a new UUID v4 requestId to start setup. Repeat the same ID to recover its receipt.'
		);
	const saved = await loadProject(characterId, signal);
	const { rec } = saved;
	const looks = text(args.appearance) || characterLooks(rec);
	if (!looks)
		throw new AgentError('Describe the saved character’s existing appearance with appearance.');
	const standingClipId = text(args.standingClipId) || undefined;
	if (standingClipId && !rec.manifest.rig.animations.some(({ id }) => id === standingClipId))
		throw new AgentError('Choose a saved standing reference from inspect_character.', 'not_found');
	let prepared: Awaited<ReturnType<typeof savedSetupPlan>>;
	let maximum: number;
	try {
		prepared = await savedSetupPlan(saved, standingClipId);
		checkAbort(signal);
		maximum = await setupGens(prepared);
	} catch (error) {
		if (error instanceof LocalizedError) {
			switch (error.translation.key) {
				case 'setup.errors.chooseReference':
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
	const quote = await sha256(
		stableStringify({ characterId, approvedArtwork, inputs, looks, maximum })
	);
	admit();
	if (args.dryRun !== true && args.expectedQuote !== quote)
		throw new AgentError('Run a fresh dry run and pass its quote as expectedQuote.', 'not_ready');
	return {
		plan: {
			kind: 'setup',
			characterId,
			name: rec.manifest.name,
			purpose: message('desktop.generationPurpose.setup', { character: rec.manifest.name }),
			maximum,
			tier: 0,
			price: {
				quote,
				characterId,
				standingClipId: prepared.restAnim,
				reconnect: prepared.reconnect,
				registrationDirections: prepared.registrationDirections,
				framesForMeasurement: prepared.frames.size,
				warnings: prepared.warnings
			},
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
