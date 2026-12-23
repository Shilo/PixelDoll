<script lang="ts">
	// The report preview: exactly the text the public issue will carry, then Copy report or Open on GitHub, where the
	// user posts it with their own account. A centered sheet like the others: the X in the header, actions in the footer.
	// Private details this problem can offer are listed unticked above the preview, which shows each one as it is ticked.
	import { untrack } from 'svelte';
	import { t } from 'whisper-i18n/svelte';
	import {
		buildReport,
		reportText,
		reportUrl,
		type Problem,
		type ReportContext
	} from '../lib/report/report.ts';
	import type { PrivateDetail, PrivateDetailId } from '../lib/report/private.ts';
	import { getBlob } from '../lib/store/db.ts';
	import { lazy } from '../lib/lazy.ts';
	import { saveFile, saveZip } from './download.svelte.ts';
	import { Check, Copy, Download, ExternalLink, Github } from './icons.ts';
	import SurfaceHeader from './SurfaceHeader.svelte';
	import { backdropDismiss } from './backdropDismiss.ts';
	import { claimSheetExit } from './sheetExit.ts';
	import { holdEdge } from './holdEdge.ts';
	import { closeReport, problemDetails } from './report.svelte.ts';

	let { problem, context }: { problem: Problem; context: ReportContext } = $props();
	const id = $props.id();
	// Fixed for the dialog's life (Studio remounts it for another problem): the problem and its stored request were frozen
	// when Report was pressed.
	const details = untrack(() => problemDetails(problem, context));
	const imageHashes = details.find((detail) => detail.id === 'images')?.images ?? [];
	// Input images still stored on this device: a request's images can be cleaned up after it settles.
	// Each keeps its number in the request (Request settings say [image N]), even when an earlier one is gone.
	let images = $state.raw<{ hash: string; number: number; blob: Blob; url: string }[]>([]);
	let imagesRead = $state(!imageHashes.length);
	let picked = $state<Partial<Record<PrivateDetailId, boolean>>>({});
	const offered = $derived(
		details.flatMap((detail): PrivateDetail[] =>
			detail.id !== 'images'
				? [detail]
				: images.length
					? [{ id: 'images', images: images.map((image) => image.hash) }]
					: []
		)
	);
	const report = $derived(
		buildReport(
			problem,
			context,
			offered.filter((detail) => picked[detail.id])
		)
	);
	const text = $derived(reportText(report));
	const url = $derived(reportUrl(report));
	let dialog: HTMLDialogElement;
	let title = $state<HTMLHeadingElement>();
	// Feedback stays inside the modal: a toast would sit under its backdrop.
	let copied = $state<'' | 'done' | 'failed'>('');
	let noticeHeight = $state(0);
	$effect(() => claimSheetExit({ alert: true, close: closeReport }));
	$effect(() => {
		let gone = false;
		const urls: string[] = [];
		void Promise.all(
			imageHashes.map((hash, i) =>
				getBlob(hash).then(
					(blob) => (blob ? { hash, number: i + 1, blob } : undefined),
					(error: unknown) => {
						console.warn('report image', error);
						return undefined;
					}
				)
			)
		).then((found) => {
			if (gone) return;
			images = found
				.filter((image) => !!image)
				.map((image) => {
					const url = URL.createObjectURL(image.blob);
					urls.push(url);
					return { ...image, url };
				});
			imagesRead = true;
		});
		return () => {
			gone = true;
			for (const url of urls) URL.revokeObjectURL(url);
		};
	});
	const DETAIL_LABELS = {
		prompt: 'report.details.prompt',
		settings: 'report.details.settings',
		error: 'report.details.error',
		images: 'report.details.images'
	} as const satisfies Record<PrivateDetailId, string>;
	let saveFailed = $state(false);
	async function saveImages() {
		saveFailed = false;
		try {
			const files = await Promise.all(
				images.map(async (image) => ({
					name: `pixeldoll-report-image-${image.number}.png`,
					data: new Uint8Array(await image.blob.arrayBuffer())
				}))
			);
			if (files.length === 1) saveFile(files[0].data, files[0].name, 'image/png');
			else {
				const { zip } = await lazy(() => import('../lib/store/zip.ts'));
				saveZip(await zip(files), 'pixeldoll-report-images.zip');
			}
		} catch (error) {
			console.warn('save report images', error);
			saveFailed = true;
		}
	}
	$effect(() => {
		const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
		dialog.showModal();
		// The title, not an action: nothing is copied or opened by a stray Enter.
		title?.focus();
		return () => {
			dialog.close();
			if (opener?.isConnected && !document.activeElement?.closest('dialog[open]'))
				opener.focus({ preventScroll: true });
		};
	});
	$effect(() => (imagesRead ? holdEdge(dialog, 'top') : undefined));
	async function copy() {
		try {
			await navigator.clipboard.writeText(text);
			copied = 'done';
		} catch (error) {
			console.warn('copy report', error);
			copied = 'failed';
		}
	}
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<dialog
	bind:this={dialog}
	use:backdropDismiss={closeReport}
	class="sheet center report-dialog"
	aria-labelledby="{id}-title"
	aria-describedby="{id}-body"
	onkeydown={(e) => e.stopPropagation()}
	oncancel={(e) => {
		e.preventDefault();
		closeReport();
	}}
>
	<SurfaceHeader
		title={t('report.title')}
		titleId="{id}-title"
		onclose={closeReport}
		bind:titleElement={title}
	/>
	<div class="sheet-main" style:--notice-height="{noticeHeight}px" style:--notice-room="0px">
		<div class="sheet-body">
			<p id="{id}-body" class="report-intro">
				{t(offered.length ? 'report.introDetails' : 'report.intro')}
			</p>
			{#if offered.length}
				<fieldset class="report-details" aria-describedby="{id}-details-hint">
					<legend class="settings-label">{t('report.details.title')}</legend>
					<p class="bu-muted report-details-hint" id="{id}-details-hint">
						{t('report.details.hint')}
					</p>
					{#each offered as detail (detail.id)}
						<label class="bu-action bu-check report-detail" data-variant="field">
							<span
								>{t(DETAIL_LABELS[detail.id], {
									count: detail.images?.length ?? 0
								})}</span
							><input type="checkbox" data-trail-skip bind:checked={picked[detail.id]} />
						</label>
					{/each}
					{#if picked.images && images.length}
						<div class="report-images">
							<ul class="report-thumbs" aria-label={t('report.details.imagesPreview')}>
								{#each images as image (image.hash)}
									<li>
										<img
											src={image.url}
											alt={t('report.details.imageAlt', { number: image.number })}
										/>
									</li>
								{/each}
							</ul>
							<p class="bu-muted report-details-hint">{t('report.details.imagesHint')}</p>
							<button type="button" class="bu-btn" data-trail-skip onclick={saveImages}
								><Download size={16} aria-hidden="true" /><span
									>{t('report.details.saveImages', { count: images.length })}</span
								></button
							>
							{#if saveFailed}<p
									class="bu-notice"
									data-size="compact"
									data-tone="warning"
									role="alert"
								>
									{t('report.details.saveFailed')}
								</p>{/if}
						</div>
					{/if}
				</fieldset>
			{/if}
			<!-- Focusable so keyboard users can scroll a long report. -->
			<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
			<pre
				class="report-preview"
				role="region"
				tabindex="0"
				aria-label={t('report.preview')}>{text}</pre>
			<p class="bu-sr" role="status" aria-live="polite">
				{copied === 'done' ? t('report.copied') : ''}
			</p>
		</div>
		<!-- Beside the button that failed, like every sheet's live notices. -->
		<div class="sheet-notice" bind:offsetHeight={noticeHeight}>
			{#if copied === 'failed'}<p
					class="bu-notice"
					data-size="compact"
					data-tone="warning"
					role="alert"
				>
					{t('report.copyFailed')}
				</p>{/if}
		</div>
	</div>
	<!-- Whole buttons wrap, never their labels; the primary stays last. -->
	<footer class="sheet-foot report-actions">
		<button class="bu-btn" data-trail="report.copy" onclick={copy}
			>{#if copied === 'done'}<Check size={16} aria-hidden="true" />{:else}<Copy
					size={16}
					aria-hidden="true"
				/>{/if}<span>{t(copied === 'done' ? 'report.copied' : 'report.copy')}</span></button
		>
		<!-- It stays open: a blocked popup would otherwise lose the report. -->
		<a
			class="bu-btn"
			data-variant="primary"
			data-trail="report.open"
			href={url}
			target="_blank"
			rel="noreferrer"
			><Github size={16} /><span>{t('report.open')}</span><ExternalLink
				size={16}
				aria-hidden="true"
			/><span class="bu-sr">{' ' + t('noticeLink.opensInANewTab')}</span></a
		>
	</footer>
</dialog>

<style>
	/* A column whose preview gives up height first, so the header and actions stay in view on short screens. */
	.report-dialog {
		max-height: calc(100dvh - 32px);
	}
	.report-dialog[open] {
		display: flex;
		flex-direction: column;
	}
	.report-intro {
		margin: 0;
		color: var(--bu-muted);
		font-size: 14px;
	}
	.report-preview {
		flex: 0 1 auto;
		min-height: 4.5em;
		max-height: 320px;
		margin: 0;
		padding: 10px 12px;
		overflow: auto;
		border-radius: var(--r-ctl);
		background: var(--bg-hover);
		font-size: 12px;
		line-height: 1.45;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		user-select: text;
	}
	.bu-notice {
		margin: 0;
	}
	.report-details {
		display: grid;
		gap: 6px;
		margin: 0;
		padding: 0;
		border: 0;
		min-width: 0;
	}
	.report-details legend {
		padding: 0;
		margin-bottom: 2px;
	}
	/* With private details above it, the preview keeps room to read on a short screen; the body scrolls instead. */
	.report-details ~ .report-preview {
		min-height: 10em;
	}
	/* Like Export's checkbox rows: the label at the start, its box at the end. */
	.report-detail {
		display: flex;
		justify-content: space-between;
		gap: 10px;
		min-width: 0;
		min-height: 44px;
		padding: 10px 12px;
	}
	.report-detail span {
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.report-detail input {
		flex: none;
	}
	.report-details-hint {
		margin: 0;
		font-size: 13px;
	}
	.report-images {
		display: grid;
		gap: 8px;
		justify-items: start;
	}
	.report-thumbs {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.report-thumbs img {
		display: block;
		width: 56px;
		height: 56px;
		object-fit: contain;
		image-rendering: pixelated;
		border-radius: var(--r-ctl);
		background: var(--bg-hover);
	}
	.report-images .bu-btn {
		gap: 6px;
	}
	/* The standard sheet footer: buttons as wide as their labels, at the end, primary last. */
	.report-actions > * {
		gap: 6px;
		white-space: nowrap;
		text-decoration: none;
	}
</style>
