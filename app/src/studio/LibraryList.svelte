<script lang="ts" generics="Entry extends { id: string; name: string; detail: string }">
	// A page of a PixelLab library (characters, objects, gallery images) to pick from: a title with Refresh, the entries
	// with a preview, a name and a detail line, then the pager. Its parts sit directly in the sheet's body, so a sheet with
	// the `library-browse` class gives the list the height left and scrolls it alone.
	import type { Snippet } from 'svelte';
	import { t } from 'whisper-i18n/svelte';
	import { ChevronLeft, ChevronRight, TriangleAlert } from './icons.ts';
	import ReportButton from './ReportButton.svelte';
	import { displayMessage } from '../lib/i18n.ts';
	import { LIBRARY_PAGE } from '../lib/pixellab/library.ts';
	import type { Message } from '../lib/message.ts';
	let {
		title,
		label,
		entries,
		count,
		total,
		offset,
		loading,
		error,
		cause,
		loadingText,
		emptyText,
		disabled = false,
		trail,
		preview,
		onload,
		onpick
	}: {
		title: string;
		/** The list's accessible name. */
		label: string;
		entries: readonly Entry[];
		/** How many the page read, when some are not offered (objects still being made). */
		count?: number;
		total: number;
		offset: number;
		loading: boolean;
		error: Message | string;
		/** The exception behind `error`, for Report. */
		cause?: unknown;
		loadingText: string;
		emptyText: string;
		/** Busy elsewhere in the sheet. */
		disabled?: boolean;
		/** The pick button's static name for the problem-report trail (a string literal, never data). */
		trail?: string;
		preview: Snippet<[Entry]>;
		onload: (offset: number) => void;
		onpick: (entry: Entry) => void;
	} = $props();
	const read = $derived(count ?? entries.length);
</script>

<div class="library-head">
	<span class="label">{title}</span><span class="api-action"
		><button
			class="bu-action btn plain small"
			data-variant="quiet"
			disabled={disabled || loading}
			data-trail="import.refresh"
			onclick={() => onload(offset)}>{t('import.refresh')}</button
		></span
	>
</div>
<div class="character-library" aria-label={label} aria-busy={loading}>
	{#if error}<p class="bu-notice" data-size="compact" data-tone="danger" role="alert">
			<TriangleAlert size={16} /><span>{displayMessage(error)}</span><ReportButton
				error={cause ?? error}
			/>
		</p>{/if}
	{#if loading}<p class="muted" role="status">{loadingText}</p>
	{:else if !entries.length && !error}<p class="faint">
			{emptyText}
		</p>{/if}
	{#each entries as entry (entry.id)}
		<div class="api-action library-entry">
			<button
				class="library-character"
				disabled={disabled || loading}
				data-trail={trail}
				onclick={() => onpick(entry)}
			>
				{@render preview(entry)}
				<span><b>{entry.name}</b><span class="faint small">{entry.detail}</span></span>
			</button>
		</div>
	{/each}
</div>
<div class="library-head">
	<span class="api-action"
		><button
			class="bu-action btn icon page-button"
			data-variant="outline"
			aria-label={t('import.previousPage')}
			data-trail="import.previousPage"
			disabled={disabled || loading || offset === 0}
			onclick={() => onload(Math.max(0, offset - LIBRARY_PAGE))}><ChevronLeft size={18} /></button
		></span
	><span class="faint small"
		>{read
			? t('import.libraryRange', {
					start: offset + 1,
					end: Math.min(offset + read, total),
					total
				})
			: loading
				? t('common.loading')
				: error
					? t('common.unavailable')
					: t('import.libraryEmptyRange')}</span
	><span class="api-action"
		><button
			class="bu-action btn icon page-button"
			data-variant="outline"
			aria-label={t('import.nextPage')}
			data-trail="import.nextPage"
			disabled={disabled || loading || offset + read >= total}
			onclick={() => onload(offset + LIBRARY_PAGE)}><ChevronRight size={18} /></button
		></span
	>
</div>

<style>
	:global(dialog.sheet.library-browse.center) {
		height: calc(100dvh - 48px);
	}
	:global(dialog.sheet.library-browse.bottom) {
		height: calc(100dvh - 32px);
	}
	:global(.library-browse > .sheet-body) {
		min-height: 0;
	}
	:global(.library-browse > .sheet-body > :not(.character-library)) {
		flex-shrink: 0;
	}
	.library-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
	}
	.library-entry {
		display: flex;
	}
	.library-entry > .library-character {
		flex: 1;
	}
	.character-library {
		display: grid;
		align-content: start;
		gap: 6px;
		flex: 1 1 160px;
		min-height: 160px;
		overflow-y: auto;
	}
	.page-button {
		min-width: 44px;
		min-height: 44px;
	}
	.library-character {
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 10px;
		border: 1px solid var(--line);
		border-radius: var(--r-ctl);
		background: var(--bg-hover);
		color: var(--text);
		text-align: left;
		cursor: pointer;
		min-width: 0;
	}
	.library-character:hover {
		border-color: var(--accent);
	}
	.library-character :global(img) {
		width: 48px;
		height: 48px;
		object-fit: contain;
		image-rendering: pixelated;
	}
	.library-character > span {
		display: grid;
		gap: 3px;
		min-width: 0;
		overflow-wrap: anywhere;
	}
</style>
