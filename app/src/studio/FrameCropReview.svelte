<script lang="ts">
	// Adjust frame's crop review: each item a smaller or moved frame cuts (the body first), its most-cut frame before (the
	// pixels that go marked) and after, at the same scale. Saving here is the user's consent to lose those pixels.
	import { formatNumber, t } from 'svelte-whisper/svelte';
	import ConfirmDialog from './ConfirmDialog.svelte';
	import Sprite from './Sprite.svelte';
	import { displayDirection } from './displayDirection.ts';
	import { frameClipText } from './frameClipText.ts';
	import { displayMove } from './displayMove.ts';
	import { ui } from './state.svelte.ts';
	import { cellImg } from '../lib/compose/compose.ts';
	import { artLayer } from '../lib/frames/history.ts';
	import { makeImg, type Img } from '../lib/image/png.ts';
	import { cutPixels, shifted, type FrameChange, type ItemClip } from '../lib/rig/reframe.ts';
	import type { Manifest } from '../lib/store/manifest.ts';
	let {
		clips,
		manifest,
		images,
		from,
		change,
		busy,
		problem,
		blocked,
		backup,
		onconfirm,
		oncancel
	}: {
		clips: ItemClip[];
		manifest: Manifest;
		images: Map<string, Img>;
		from: number;
		change: FrameChange;
		busy: boolean;
		problem: string;
		/** Saving cannot run now (problem says why). */
		blocked: boolean;
		/** The character's ID, for its backup ZIP. */
		backup: string;
		onconfirm: () => void;
		oncancel: () => void;
	} = $props();
	const p = $derived((change.size - from) / 2);
	type Use = ItemClip['frames'][number]['use'];
	/** The body frame under an item frame, as stored or mirrored (cellImg), placed on the item's canvas (held layers are
	 *  larger, offset by their padding); none for the body's own frames. */
	function bodyUnder(use: Use) {
		const { rig } = manifest;
		if (use.item === rig.baseItem) return;
		const body = manifest.items.find((i) => i.id === rig.baseItem);
		const layer = body?.layers[0];
		const image = layer && cellImg({ manifest, images }, layer, use.clip!, use.dir!, use.cell!);
		if (!image) return;
		const owner = manifest.items.find((i) => i.id === use.item);
		const pivot = owner && artLayer(owner, use.layer!)?.pivot;
		return {
			image,
			x: (pivot?.x ?? rig.pivot.x) - rig.pivot.x,
			y: (pivot?.y ?? rig.pivot.y) - rig.pivot.y
		};
	}
	/** `item` over `under` at low opacity, so a cut tip reads as part of the character. */
	function composite(item: Img, under?: { image: Img; x: number; y: number }): Img {
		const out = makeImg(item.w, item.h);
		if (under)
			for (let y = 0; y < under.image.h; y++)
				for (let x = 0; x < under.image.w; x++) {
					const X = x + under.x,
						Y = y + under.y,
						i = (y * under.image.w + x) * 4,
						o = (Y * item.w + X) * 4;
					if (X < 0 || Y < 0 || X >= item.w || Y >= item.h || !under.image.data[i + 3]) continue;
					out.data.set(under.image.data.subarray(i, i + 3), o);
					out.data[o + 3] = Math.round(under.image.data[i + 3] * 0.3);
				}
		for (let i = 0; i < item.data.length; i += 4)
			if (item.data[i + 3]) out.data.set(item.data.subarray(i, i + 4), i);
		return out;
	}
	/** The before: the cut pixels of `item` in red, and the area outside the new frame shaded, so the loss and the crop line
	 *  show on any color and in either theme. */
	function marked(shown: Img, item: Img): Img {
		const out = makeImg(shown.w, shown.h);
		out.data.set(shown.data);
		for (let y = 0; y < shown.h; y++)
			for (let x = 0; x < shown.w; x++) {
				const X = x + p,
					Y = y + p + change.dy,
					i = (y * shown.w + x) * 4;
				if (X >= 0 && Y >= 0 && X < shown.w + 2 * p && Y < shown.h + 2 * p) continue;
				if (item.data[i + 3]) out.data.set([230, 40, 40, 255], i);
				else if (!shown.data[i + 3]) out.data.set([0, 0, 0, 96], i);
			}
		return out;
	}
	const rows = $derived(
		clips.map((clip) => {
			const { name, detail } = frameClipText(clip, manifest);
			let worst: { image: Img; cut: number; use: Use } | undefined;
			const seen = new Set<string>();
			for (const { hash, use } of clip.frames) {
				if (seen.has(hash)) continue;
				seen.add(hash);
				const image = images.get(hash);
				if (!image) continue;
				const cut = cutPixels(image, p, change.dy);
				if (!worst || cut > worst.cut) worst = { image, cut, use };
			}
			// Without a cut frame, a cut reference or earlier version (when loaded) shows instead, so consent always has a picture.
			let support: Img | undefined;
			if (!worst)
				for (const hash of clip.support) {
					const image = images.get(hash);
					if (
						image &&
						(!support || cutPixels(image, p, change.dy) > cutPixels(support, p, change.dy))
					)
						support = image;
				}
			// Each side is cropped on its own canvas, as Save crops it, before the two are put together.
			const under = worst && bodyUnder(worst.use);
			const image = worst?.image ?? support;
			const shown = image && composite(image, under);
			return {
				id: clip.item,
				name,
				detail,
				frames: clip.frames.length,
				support: clip.support.length,
				worst: image &&
					shown && {
						before: marked(shown, image),
						after: composite(
							shifted(image, p, change.dy).img,
							under && { ...under, image: shifted(under.image, p, change.dy).img }
						),
						frame: worst
							? t('adjustFrame.cropFrame', {
									move: displayMove(worst.use.clip!, manifest.rig.animations),
									direction: displayDirection(worst.use.dir!),
									n: formatNumber(worst.use.cell! + 1)
								})
							: t('adjustFrame.cropSupportFrame')
					}
			};
		})
	);
	// One whole-pixel scale for both sides, so the after is exactly the before minus what goes.
	const scale = (w: number) => Math.max(1, Math.floor((ui.dpr * 128) / Math.max(1, w)));
</script>

<ConfirmDialog
	title={t('adjustFrame.cropTitle')}
	action={t('adjustFrame.cropSave')}
	busyAction={t('directionsSheet.saving')}
	cancel={t('common.back')}
	{backup}
	{busy}
	{problem}
	{blocked}
	{onconfirm}
	{oncancel}
>
	<p>{t('adjustFrame.cropIntro')}</p>
	<ul class="crop-list" aria-label={t('adjustFrame.cropList')}>
		{#each rows as row (row.id)}
			<li class="crop-row">
				<strong>{row.name}</strong>
				<span class="small">{row.detail}</span>
				{#if row.worst}
					{@const k = scale(row.worst.before.w)}
					<div class="pair">
						<figure>
							<Sprite
								img={row.worst.before}
								{k}
								checker
								label={t('adjustFrame.cropBefore', { name: row.name, frame: row.worst.frame })}
							/>
							<figcaption>{t('adjustFrame.before')}</figcaption>
						</figure>
						<figure>
							<Sprite
								img={row.worst.after}
								{k}
								checker
								label={t('adjustFrame.cropAfter', { name: row.name, frame: row.worst.frame })}
							/>
							<figcaption>{t('adjustFrame.after')}</figcaption>
						</figure>
					</div>
					<span class="small faint">{row.worst.frame}</span>
				{/if}
			</li>
		{/each}
	</ul>
	{#if rows.some((r) => r.support && r.frames)}<p class="small">
			{t('adjustFrame.cropSupport')}
		</p>{/if}
</ConfirmDialog>

<style>
	.crop-list {
		display: grid;
		gap: 12px;
		margin: 12px 0 0;
		padding: 0;
		list-style: none;
		text-align: left;
	}
	.crop-row {
		display: grid;
		gap: 4px;
		padding: 8px;
		border-radius: var(--r-card);
		background: var(--stage);
	}
	.pair {
		display: flex;
		flex-wrap: wrap;
		align-items: end;
		justify-content: center;
		gap: 12px;
		margin-top: 4px;
	}
	figure {
		display: grid;
		justify-items: center;
		gap: 4px;
		margin: 0;
		min-width: 0;
	}
	figcaption {
		font-size: 12px;
	}
	.small {
		font-size: 13px;
	}
	p.small {
		margin-top: 8px;
	}
</style>
