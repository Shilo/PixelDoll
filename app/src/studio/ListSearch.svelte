<script lang="ts">
	import { untrack } from 'svelte';
	import { formatNumber, t } from 'svelte-whisper/svelte';
	import { selectedTab } from './experience/focus.ts';
	import { Search, Star, X } from './icons.ts';
	import { watchSizes } from './watchSizes.ts';
	// One search field for the Studio's lists. The owner decides when it is worth showing (searchVisibility.svelte.ts)
	// and filters its own rows; this only edits the query and clears it again.
	let {
		value = $bindable(''),
		label,
		total,
		clearLabel,
		summary = '',
		shown = true,
		flush = false,
		favoriteTotal,
		favoritesOnly = false,
		onToggleFavorites,
		onSearchLayout
	}: {
		value?: string;
		label: string;
		total: number;
		clearLabel: string;
		summary?: string;
		shown?: boolean;
		flush?: boolean;
		favoriteTotal?: number;
		favoritesOnly?: boolean;
		onToggleFavorites?: (active: boolean) => void;
		onSearchLayout?: (visible: boolean) => void;
	} = $props();
	let input = $state<HTMLInputElement>();
	let favoritesButton = $state<HTMLButtonElement>();
	const hasFavorites = $derived((favoriteTotal ?? 0) > 0);
	const showFavorites = $derived(shown && (hasFavorites || favoritesOnly));
	const searchTotal = $derived(favoritesOnly ? (favoriteTotal ?? 0) : total);
	$effect.pre(() => {
		if (!showFavorites && document.activeElement === favoritesButton)
			(shown ? input : selectedTab())?.focus({ preventScroll: true });
	});
	export function focusFavorites() {
		favoritesButton?.focus({ preventScroll: true });
	}
	function clear() {
		value = '';
		input?.focus();
	}
	function keydown(event: KeyboardEvent) {
		if (event.key === 'Escape' && value) {
			event.preventDefault();
			clear();
		}
	}
</script>

{#if shown}
	<div
		class="list-search"
		class:flush
		{@attach onSearchLayout &&
			((node) =>
				watchSizes([node], () => untrack(() => onSearchLayout?.(!!node.getClientRects().length))))}
	>
		<div class="search-field">
			<span class="magnifier"><Search size={16} aria-hidden="true" /></span>
			<input
				class="bu-input"
				class:two-actions={value && showFavorites}
				type="search"
				bind:this={input}
				placeholder={t(favoritesOnly ? 'search.placeholderFavorites' : 'search.placeholder', {
					total: formatNumber(searchTotal)
				})}
				aria-label={label}
				autocomplete="off"
				autocapitalize="off"
				spellcheck="false"
				bind:value
				onkeydown={keydown}
			/>
			{#if value || showFavorites}
				<div class="search-actions">
					{#if value}<button
							class="bu-action btn icon plain"
							data-variant="quiet"
							type="button"
							aria-label={clearLabel}
							title={clearLabel}
							onclick={clear}><X size={14} /></button
						>{/if}
					{#if showFavorites}
						{@const favoritesLabel = t(
							hasFavorites ? 'wardrobe.favorites' : 'wardrobe.showAllItems'
						)}
						<button
							class="bu-row bu-focus favorite-toggle"
							data-favorites-filter-active={favoritesOnly || undefined}
							type="button"
							aria-label={favoritesLabel}
							title={favoritesLabel}
							aria-pressed={favoritesOnly}
							bind:this={favoritesButton}
							onclick={() => onToggleFavorites?.(!favoritesOnly)}
							><Star size={16} aria-hidden="true" /></button
						>
					{/if}
				</div>
			{/if}
		</div>
		<span class="sr" aria-live="polite" aria-atomic="true"
			>{value || favoritesOnly ? summary : ''}</span
		>
	</div>
{/if}

<style>
	.list-search {
		flex: none;
		padding: 4px 5px 8px;
	}
	.list-search.flush {
		flex: 1;
		min-width: 0;
		padding: 0;
	}
	.search-field {
		position: relative;
		display: flex;
		flex-direction: row;
		align-items: center;
	}
	.bu-input {
		flex: 1;
		min-width: 0;
		min-height: 44px;
		font-size: 16px;
		padding-inline: 34px 48px;
	}
	.bu-input.two-actions {
		padding-inline-end: 92px;
	}
	/* One clear control: the native one has no accessible name and duplicates ours. */
	.bu-input::-webkit-search-cancel-button,
	.bu-input::-webkit-search-decoration {
		appearance: none;
	}
	.magnifier {
		position: absolute;
		inset-inline-start: 12px;
		top: 50%;
		translate: 0 -50%;
		display: flex;
		color: var(--bu-muted);
		pointer-events: none;
	}
	.search-actions {
		position: absolute;
		inset-inline-end: 0;
		inset-block: 0;
		z-index: 1;
		display: flex;
		align-items: center;
	}
	.search-actions > button {
		display: grid;
		place-items: center;
		inline-size: 44px;
		block-size: 44px;
		padding: 0;
	}
	.search-actions > .favorite-toggle {
		align-self: stretch;
		block-size: auto;
		min-block-size: 0;
		border-start-start-radius: 0;
		border-end-start-radius: 0;
	}
	.search-field .search-actions > .favorite-toggle[aria-pressed='false'] {
		/* The transparent button border sits over the field outline. Keep the hover fill inside it. */
		background-clip: padding-box;
	}
</style>
