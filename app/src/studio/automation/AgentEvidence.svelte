<script lang="ts">
	import { formatNumber, t } from 'svelte-whisper/svelte';
	import { devicePixelRatio } from 'svelte/reactivity/window';
	import { ChevronLeft, ChevronRight, X } from '../icons.ts';
	import { claimSheetExit } from '../sheetExit.ts';
	import { fitSheet, paintSheet, PALETTE, type Evidence } from './evidence.ts';

	let { images, close }: { images: Evidence[]; close: () => void } = $props();
	const id = $props.id();
	let index = $state(0);
	let width = $state(0);
	let height = $state(0);
	let captionHeight = $state(0);
	let scroller: HTMLDivElement;
	const image = $derived(images[index]);
	const dpr = $derived(devicePixelRatio.current ?? 1);
	const fit = $derived(
		fitSheet(image.page, { width: width - 32, height: height - captionHeight - 20 }, dpr)
	);

	function open(dialog: HTMLDialogElement) {
		const opener = document.activeElement;
		dialog.showModal();
		const release = claimSheetExit({ close });
		const stopEscape = (event: KeyboardEvent) => {
			if (event.key === 'Escape') event.stopPropagation();
		};
		dialog.addEventListener('keydown', stopEscape);
		return () => {
			dialog.removeEventListener('keydown', stopEscape);
			release();
			dialog.close();
			if (
				opener instanceof HTMLElement &&
				opener.isConnected &&
				!document.activeElement?.closest('dialog[open]')
			)
				opener.focus({ preventScroll: true });
		};
	}

	function turn(step: number) {
		index = (index + step + images.length) % images.length;
		scroller.scrollTo(0, 0);
	}

	function draw(canvas: HTMLCanvasElement) {
		const context = canvas.getContext('2d');
		if (!context) return;
		const size = paintSheet(context, image.page, {
			scale: fit.pixels,
			ui: dpr,
			text: {
				noFrame: t('spriteViewer.missing'),
				empty: t('wardrobe.empty'),
				axis: (name) => (name === 'direction' ? t('common.direction') : name)
			}
		});
		canvas.style.width = `${size.width / dpr}px`;
		canvas.style.height = `${size.height / dpr}px`;
	}
</script>

<dialog
	class="agent-evidence bu-dialog-surface"
	aria-labelledby={id}
	data-agent-evidence
	{@attach open}
	oncancel={(event) => {
		event.preventDefault();
		close();
	}}
>
	<header>
		<h2 {id}>{t('experience.inspect')}</h2>
		{#if images.length > 1}
			<button
				class="bu-btn"
				data-variant="ghost"
				onclick={() => turn(-1)}
				aria-label={t('spriteViewer.previousView')}
			>
				<ChevronLeft size={18} aria-hidden="true" />
			</button>
			<span aria-live="polite" data-agent-evidence-page>{index + 1} / {images.length}</span>
			<button
				class="bu-btn"
				data-variant="ghost"
				onclick={() => turn(1)}
				aria-label={t('spriteViewer.nextView')}
			>
				<ChevronRight size={18} aria-hidden="true" />
			</button>
		{/if}
		<button class="bu-btn" data-variant="ghost" onclick={close} aria-label={t('common.close')}>
			<X size={18} aria-hidden="true" />
		</button>
	</header>
	<!-- svelte-ignore a11y_no_noninteractive_tabindex (keyboard users need to scroll through the evidence) -->
	<div
		class="sheets"
		{@attach (node) => {
			scroller = node;
		}}
		bind:clientWidth={width}
		bind:clientHeight={height}
		tabindex="0"
		style:background={PALETTE.sheet}
		style:color={PALETTE.ink}
	>
		<figure>
			<figcaption bind:offsetHeight={captionHeight}>
				<span>{image.label}</span>
				<span>{formatNumber(fit.shown, { maximumFractionDigits: 2 })}×</span>
			</figcaption>
			<canvas aria-hidden="true" {@attach draw}></canvas>
		</figure>
	</div>
</dialog>

<style>
	.agent-evidence {
		inset: 0;
		box-sizing: border-box;
		margin: 0;
		width: 100%;
		height: 100%;
		max-width: none;
		max-height: none;
		padding: 0;
		overflow: hidden;
	}
	.agent-evidence[open] {
		display: flex;
		flex-direction: column;
	}
	header {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 8px 16px;
	}
	h2 {
		flex: 1;
		margin: 0;
	}
	.sheets {
		flex: 1;
		min-height: 0;
		overflow: auto;
		padding: 0 16px 16px;
	}
	figure {
		margin: 0;
	}
	figcaption {
		display: flex;
		flex-wrap: wrap;
		gap: 4px 12px;
		margin-bottom: 4px;
		overflow-wrap: anywhere;
	}
	canvas {
		display: block;
		max-width: none;
		image-rendering: pixelated;
	}
</style>
