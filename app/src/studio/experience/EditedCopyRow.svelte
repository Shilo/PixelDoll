<script lang="ts">
	// An edited copy of a saved character, from its paid request until it is saved or discarded: it stands in the list the
	// copy will join, and leads back to its review.
	import { Ring } from '@shilo/bronze-ui/svelte';
	import { displayMessage } from '../../lib/i18n.ts';
	import { queue } from '../../lib/pixellab/queue.ts';
	import type { AppearanceAttempt } from '../appearanceEdit.ts';
	import { appearanceStatus } from '../appearanceStatus.ts';
	import { openerLabel } from '../openerLabel.ts';
	import { openAppearance } from '../state.svelte.ts';
	import SurfaceChevron from '../SurfaceChevron.svelte';
	import CharacterThumb from './CharacterThumb.svelte';

	let { id, name, attempt }: { id: string; name: string; attempt: AppearanceAttempt } = $props();
	const status = $derived(appearanceStatus(attempt, $queue.jobs));
	const label = $derived(openerLabel(displayMessage(status.text)));
</script>

<div class="character-row">
	<CharacterThumb {id} {name} />
	<span>
		<strong title={name}>{name}</strong>
		<button
			class="bu-action btn sm"
			data-variant="quiet"
			data-trail="characters.reviewCopy"
			aria-label="{label} · {name}"
			onclick={() => openAppearance(id)}
		>
			{#if status.running}<Ring size={16} />{/if}{label}<SurfaceChevron />
		</button>
	</span>
</div>
