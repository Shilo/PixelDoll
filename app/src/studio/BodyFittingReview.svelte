<script lang="ts">
	import { tick } from 'svelte';
	import { formatNumber, t } from 'whisper-i18n/svelte';
	import { prepareBodyFittingReviewPreview } from '../lib/frames/body-fitting-review-preview.ts';
	import type { ExactFittingReceipt, FittingScope } from '../lib/frames/body-fit-record.ts';
	import { displayMessage, errorMessage } from '../lib/i18n.ts';
	import type { Message } from '../lib/message.ts';
	import type { CellKey, DirectionName, Project } from '../lib/store/manifest.ts';
	import type { StoredProject } from '../lib/store/project.ts';
	import { displayDirection } from './displayDirection.ts';
	import { displayMove } from './displayMove.ts';
	import { TriangleAlert } from './icons.ts';
	import Sheet from './Sheet.svelte';
	import Sprite from './Sprite.svelte';
	import { saveEditorFittingReview } from './state.svelte.ts';

	let {
		itemId,
		itemName,
		baseline,
		project,
		scopes,
		onclose
	}: {
		itemId: string;
		itemName: string;
		baseline: StoredProject | undefined;
		project: Project | null;
		scopes: readonly FittingScope[];
		onclose: () => void;
	} = $props();

	let chosen = $state<CellKey>();
	let saving = $state(false);
	let saved = $state(false);
	let saveError = $state<Message | string>('');
	let picker = $state<HTMLSelectElement>();
	let completion = $state<HTMLParagraphElement>();
	const scope = $derived(scopes.find(({ key }) => key === chosen) ?? scopes[0]);
	const request = $derived.by(() => {
		if (!project || !baseline?.bodyFitting || !scope) return;
		const { key, revisionId } = scope;
		return {
			baseline,
			images: project.images,
			preview: prepareBodyFittingReviewPreview(project, baseline.bodyFitting, {
				itemId,
				key,
				revisionId
			})
		};
	});

	let drawn = $state(false);
	$effect(() => {
		const done = () => (drawn = true);
		void request?.preview.then(done, done);
	});

	function frameLabel(key: CellKey) {
		const [move, dir, index] = key.split('/') as [string, DirectionName, string];
		return t('imageEditor.fitting.frameLabel', {
			move: displayMove(move, project?.manifest.rig.animations),
			view: t('fixFrames.frameLabel', {
				dir: displayDirection(dir),
				n: formatNumber(Number(index) + 1)
			})
		});
	}

	async function confirm(prepared: NonNullable<typeof request>, receipt: ExactFittingReceipt) {
		if (saving || request !== prepared) return;
		saving = true;
		saveError = '';
		try {
			await saveEditorFittingReview(prepared.baseline, prepared.images, receipt);
			saved = true;
		} catch (error) {
			saveError = errorMessage(error);
			return;
		} finally {
			saving = false;
		}
		await tick();
		(picker ?? completion)?.focus({ preventScroll: true });
	}
</script>

<Sheet
	title={t('imageEditor.fitting.review')}
	{onclose}
	locked={saving}
	loading={!!request && !drawn}
	overlay
>
	{#if scope && request}
		<p>{t('imageEditor.fitting.inspect', { name: itemName })}</p>
		<label class="frame-picker">
			{t('imageEditor.fitting.pendingFrame')}
			<select
				class="bu-input input"
				bind:this={picker}
				bind:value={
					() => scope?.key,
					(key: CellKey) => {
						chosen = key;
						saveError = '';
					}
				}
				disabled={saving}
			>
				{#each scopes as entry (entry.key)}
					<option value={entry.key}>{frameLabel(entry.key)}</option>
				{/each}
			</select>
		</label>
		{#await request.preview}
			<p role="status">{t('imageEditor.loading')}</p>
		{:then preview}
			{#if preview}
				<div class="fitting-preview">
					<Sprite img={preview.image} k={4} limit={240} checker label={frameLabel(scope.key)} />
				</div>
			{:else}
				{@render problem(t('imageEditor.fitting.unavailable'))}
			{/if}
		{:catch error}
			{@render problem(displayMessage(errorMessage(error)))}
		{/await}
	{:else if saved}
		<p bind:this={completion} tabindex="-1" role="status">{t('imageEditor.fitting.saved')}</p>
	{:else}
		{@render problem(t('imageEditor.fitting.changed'))}
	{/if}

	{#if saveError}{@render problem(displayMessage(saveError))}{/if}

	{#snippet footer()}
		{#if request}
			{@const prepared = request}
			{#await prepared.preview then preview}
				{#if preview}
					<button
						class="bu-action btn primary"
						data-variant="primary"
						type="button"
						aria-disabled={saving}
						onclick={() => void confirm(prepared, preview.receipt)}
						>{t(saving ? 'imageEditor.saving' : 'imageEditor.fitting.compatible')}</button
					>
				{/if}
			{:catch}
				<!-- The preview error is shown next to the frame picker. -->
			{/await}
		{/if}
	{/snippet}
</Sheet>

{#snippet problem(text: string)}
	<p class="bu-notice" data-size="compact" data-tone="danger" role="alert">
		<TriangleAlert size={16} aria-hidden="true" />
		{text}
	</p>
{/snippet}

<style>
	.frame-picker {
		display: grid;
		gap: 4px;
	}

	.frame-picker > select {
		width: 100%;
		min-width: 0;
	}

	.fitting-preview {
		display: grid;
		justify-items: center;
		margin-block: 12px;
	}
</style>
