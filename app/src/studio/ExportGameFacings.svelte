<script lang="ts">
	import { t } from 'svelte-whisper';
	import { activeDirectionIds } from '../lib/rig/directions.ts';
	import { extendGameFacings } from '../lib/rig/gameFacings.ts';
	import type { DirectionName } from '../lib/rig/rig.ts';
	import { ANGLES, COMPASS } from './characterConfig.ts';
	import { displayDirection, displayDirectionShort } from './displayDirection.ts';
	import { navigateMenu, popoverFocus } from './experience/focus.ts';
	import { ArrowRight, ArrowUp, Check, EyeOff, PersonStanding, RotateCcw } from './icons.ts';
	import PopoverArrow from './PopoverArrow.svelte';
	import { saveGameFacings } from './gameFacingSettings.ts';
	import { doc, store } from './state.svelte.ts';

	let { busy, onSaving }: { busy: boolean; onSaving: (value: boolean) => void } = $props();
	const id = $props.id();
	const manifest = $derived(
		!doc.loading && store.exportRecord?.origin === 'studio' ? store.project?.manifest : undefined
	);
	const active = $derived(new Set(manifest ? activeDirectionIds(manifest) : []));
	const sources = $derived(manifest?.rig.directions.map(({ id }) => id) ?? []);
	const mapping = $derived(extendGameFacings(sources, manifest?.gameFacings));
	const facing = (source: DirectionName) => mapping?.[source] ?? source;
	const targets = COMPASS.filter((dir): dir is DirectionName => dir !== null);
	let saving = $state(false);
	let saveFailed = $state(false);
	let savedSource = $state<DirectionName>();
	const blocked = $derived(busy || saving);
	const mappingLabel = (source: DirectionName) =>
		t('export.gameFacings.assignment', {
			source: displayDirection(source),
			target: displayDirection(facing(source))
		});

	async function save(assignment?: { source: DirectionName; target: DirectionName }) {
		if (!manifest || blocked) return;
		const projectId = doc.id;
		saving = true;
		onSaving(true);
		saveFailed = false;
		savedSource = undefined;
		try {
			await saveGameFacings(projectId, assignment);
			if (doc.id === projectId) savedSource = assignment?.source;
		} catch (error) {
			console.warn('Could not save game facings', error);
			if (doc.id === projectId) saveFailed = true;
		} finally {
			saving = false;
			onSaving(false);
		}
	}
</script>

<section
	class="game-facings"
	data-setting="game-facings"
	aria-labelledby={`${id}-title`}
	tabindex="-1"
>
	<h4 id={`${id}-title`}>{t('export.gameFacings.title')}</h4>
	{#if sources.length}
		<p class="bu-muted small" id={`${id}-hint`}>{t('export.gameFacings.hint')}</p>
		<div
			class="compass"
			role="group"
			aria-labelledby={`${id}-title`}
			aria-describedby={`${id}-hint`}
		>
			{#each COMPASS as source (source ?? 'center')}
				{#if source && sources.includes(source)}
					{@const menuId = `${id}-${source}`}
					{@const current = facing(source)}
					{@const hidden = !active.has(source)
						? t('directionsSheet.previewRemoved', { direction: displayDirection(source) })
						: undefined}
					<button
						type="button"
						class="bu-action direction"
						data-variant="field"
						data-source-facing={source}
						data-game-facing={current}
						aria-label={mappingLabel(source)}
						aria-describedby={hidden ? `${menuId}-visibility` : undefined}
						title={hidden}
						aria-haspopup="menu"
						aria-disabled={blocked}
						popovertarget={menuId}
						onclick={(event) => {
							if (blocked) event.preventDefault();
						}}
					>
						<span class="assignment" aria-hidden="true">
							<ArrowUp size={18} style="transform:rotate({ANGLES[source]}deg)" />
							{#if hidden}<EyeOff size={12} />{/if}
						</span>
						<span class="assignment" aria-hidden="true">
							{displayDirectionShort(source)}
							<ArrowRight size={12} />
							{displayDirectionShort(current)}
						</span>
					</button>
					{#if hidden}<span id={`${menuId}-visibility`} hidden>{hidden}</span>{/if}
					<div
						id={menuId}
						class="menu bu-popover-anchor"
						data-placement="bottom-start"
						popover
						role="menu"
						tabindex={-1}
						aria-label={t('export.gameFacings.chooseFor', { source: displayDirection(source) })}
						ontoggle={popoverFocus}
						onkeydown={(event) => navigateMenu(event.currentTarget, event)}
					>
						<PopoverArrow />
						<div class="menu-surface bu-popover-surface bu-floating">
							{#each targets as target (target)}
								{@const occupied = sources.find(
									(other) => other !== source && facing(other) === target
								)}
								<button
									type="button"
									class="row bu-action option"
									data-variant="quiet"
									data-target-facing={target}
									role="menuitemradio"
									tabindex={-1}
									aria-checked={current === target}
									onclick={(event) => {
										event.currentTarget.closest<HTMLElement>('[popover]')?.hidePopover();
										if (current !== target) void save({ source, target });
									}}
								>
									<ArrowUp
										size={16}
										style="transform:rotate({ANGLES[target]}deg)"
										aria-hidden="true"
									/>
									<span class="row-name">
										{displayDirection(target)}
										{#if occupied}<small class="bu-muted"
												>{t('export.gameFacings.swapWith', {
													source: displayDirection(occupied)
												})}</small
											>{/if}
									</span>
									{#if current === target}<Check size={16} aria-hidden="true" />{/if}
								</button>
							{/each}
						</div>
					</div>
				{:else if source}
					<span aria-hidden="true"></span>
				{:else}
					<span class="compass-center bu-muted" aria-hidden="true"
						><PersonStanding size={23} /></span
					>
				{/if}
			{/each}
		</div>
		<button
			type="button"
			class="bu-action reset"
			data-variant="quiet"
			aria-disabled={blocked || !mapping}
			onclick={() => {
				if (mapping) void save();
			}}
		>
			<RotateCcw size={16} aria-hidden="true" />
			{t('export.gameFacings.reset')}
		</button>
		<span class="announcement" role="status">{savedSource ? mappingLabel(savedSource) : ''}</span>
	{:else}
		<p class="bu-muted small">{t('export.gameFacings.savedOnly')}</p>
	{/if}
	{#if saveFailed}
		<p class="bu-notice" data-size="compact" data-tone="warning" role="alert">
			{t('export.settings.saveFailed')}
		</p>
	{/if}
</section>

<style>
	.game-facings {
		display: grid;
		justify-items: start;
		gap: 8px;
		margin-block: 12px 20px;
	}
	.game-facings :is(h4, p) {
		margin: 0;
	}
	.compass {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 72px));
		gap: 6px;
		width: max-content;
		max-width: 100%;
	}
	.direction,
	.assignment,
	.compass-center {
		display: flex;
		align-items: center;
		justify-content: center;
	}
	.direction {
		flex-direction: column;
		gap: 3px;
		min-height: 54px;
		padding: 4px;
	}
	.assignment {
		gap: 3px;
		font-size: var(--fs-sm);
	}
	.option,
	.reset {
		min-height: 44px;
		text-align: start;
		white-space: normal;
	}
	.option {
		width: 100%;
	}
	.option small {
		display: block;
	}
	.announcement {
		position: absolute;
		inline-size: 1px;
		block-size: 1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}
</style>
