<script lang="ts">
	// Every `title` in the app, drawn in the app's own style: on hover, as the browser does, and on keyboard focus, which the
	// browser leaves out. Mounted once; a control only needs its title. Screen readers read that title, so the hint itself
	// is hidden from them.
	import { placeCallout } from './placeCallout.ts';
	import PopoverArrow from './PopoverArrow.svelte';

	/** Rest this long on a control before its hint shows: a little before the browser's own would, at 500 ms. Moving on to the
	 *  next control soon after shows that one at once. */
	const REST = 400,
		NEXT = 300;
	/** From the control to its hint, in px. */
	const GAP = 8;

	let shown = $state<{ el: HTMLElement; text: string }>();
	let tip = $state<HTMLElement>();
	/** The hint is there for the keyboard: a pointer elsewhere does not take it away. */
	let focused = $state(false);
	/** The control the pointer rests on, its title emptied to keep the browser's own hint away. */
	let hushed = $state<HTMLElement>();
	/** The control under the pointer or in focus: waiting, shown, or pressed and so left alone. */
	let current: HTMLElement | undefined;
	let timer = 0,
		closedAt = -Infinity,
		keyboard = false,
		pointer = { x: -1, y: -1 };

	const titled = (target: EventTarget | null) =>
		(target instanceof Element && target.closest<HTMLElement>('[title]:not(iframe)')) || undefined;
	const clipped = (el: Element) =>
		(el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1) &&
		getComputedStyle(el).overflow !== 'visible';
	const plain = (text: string) => text.replace(/\s+/g, ' ').trim().toLowerCase();
	/** The control already shows these words in full, so a hint would only repeat them. */
	function repeats(el: HTMLElement, text: string) {
		// A dropdown does not tell which of its options it shows, or whether that one is cut off.
		if (el instanceof HTMLSelectElement) return false;
		let words = el.innerText;
		for (const unseen of el.querySelectorAll<HTMLElement>('.sr, .bu-sr'))
			words = words.replace(unseen.innerText, '');
		return (
			plain(words).includes(plain(text)) &&
			![el, ...el.querySelectorAll('*:not(.sr, .bu-sr)')].some(clipped)
		);
	}

	/** The starter tip that points at this control says more. */
	const tipped = (el: HTMLElement) => el.hasAttribute('data-tip-shown');

	function leave() {
		clearTimeout(timer);
		if (shown) closedAt = performance.now();
		shown = hushed = current = undefined;
		focused = false;
	}
	function rest(el: HTMLElement | undefined, focus = false) {
		if (el === current) {
			// The keyboard and the pointer can reach the same control, one after the other.
			focused = focus;
			if (shown) hushed = focus ? undefined : el;
			return;
		}
		leave();
		current = el;
		focused = focus;
		if (!el) return;
		const show = () => {
			const text = el.title;
			if (!el.isConnected || !text.trim()) return;
			if (!focused) hushed = el;
			if (!tipped(el) && !repeats(el, text)) shown = { el, text };
		};
		if (!focus && performance.now() - closedAt < NEXT) show();
		else timer = window.setTimeout(show, REST);
	}

	function point(event: PointerEvent) {
		const { x, y } = pointer,
			el = titled(event.target);
		pointer = { x: event.clientX, y: event.clientY };
		if (event.pointerType === 'touch' || event.buttons) return;
		// A menu that opens or a list that scrolls under a still pointer is no reason for a hint.
		if (x === pointer.x && y === pointer.y) return;
		// A hint can be pointed at too (WCAG 1.4.13), across the gap, though what lies under it stays clickable.
		if (shown && !focused && tip?.dataset.positioned === '') {
			const box = tip.getBoundingClientRect(),
				away = Math.max(
					box.left - pointer.x,
					pointer.x - box.right,
					box.top - pointer.y,
					pointer.y - box.bottom
				);
			if (away <= 0 || (!el && away <= GAP)) return;
		}
		if (el || !focused) rest(el);
	}

	// A title the app changes meanwhile wins.
	$effect(() => {
		const el = hushed;
		if (!el) return;
		let title: string | null = el.title;
		const watch = new MutationObserver((changes) => {
			if (changes.some(({ attributeName }) => attributeName === 'title')) {
				title = el.getAttribute('title');
				if (title) el.title = '';
				watch.takeRecords(); // that change is not the app's
			}
			if (!title || tipped(el)) leave();
			else if (shown) shown.text = title;
		});
		el.title = '';
		watch.observe(el, { attributeFilter: ['title', 'data-tip-shown'] });
		return () => {
			watch.disconnect();
			if (title && el.title === '') el.title = title;
		};
	});
	$effect(() => {
		if (!shown || !tip) return;
		return placeCallout(shown.el, tip, { placement: 'bottom', distance: GAP }, (away) => {
			if (away) leave();
		});
	});

	/** An open dialog or menu lies above the page, so the hint is drawn inside it. It is no popover itself: the app takes an
	 *  open popover for a menu, and pauses the stage's keys and zoom for it. */
	const inLayerOf = (el: HTMLElement) => (node: HTMLElement) => {
		(el.closest('dialog, [popover]') ?? document.body).append(node);
		return () => node.remove();
	};
</script>

<svelte:document
	onpointerovercapture={point}
	onpointermovecapture={(event) => {
		if (shown) point(event);
		else pointer = { x: event.clientX, y: event.clientY };
	}}
	onpointeroutcapture={(event) => !event.relatedTarget && !focused && leave()}
	onpointerdowncapture={(event) => {
		keyboard = false;
		pointer = { x: event.clientX, y: event.clientY };
		leave();
		current = titled(event.target);
	}}
	onkeydowncapture={(event) => {
		keyboard = true;
		if (!['Tab', 'Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) leave();
	}}
	onfocusincapture={(event) => {
		if (keyboard && event.target instanceof Element && event.target.matches(':focus-visible'))
			rest(titled(event.target), true);
	}}
	onfocusoutcapture={() => focused && leave()}
	onscrollcapture={(event) =>
		!focused && current && (event.target as Node).contains(current) && leave()}
/>
<svelte:window onblur={leave} />

{#if shown}
	{#key shown.el}
		<div
			bind:this={tip}
			class="tooltip bu-popover-anchor"
			aria-hidden="true"
			{@attach inLayerOf(shown.el)}
		>
			<PopoverArrow />
			<div class="bu-popover-surface bu-tooltip">{shown.text}</div>
		</div>
	{/key}
{/if}

<style>
	.tooltip {
		position: fixed;
		inset: 0 auto auto 0;
		/* Above notices (40): their buttons have hints too. */
		z-index: 41;
		pointer-events: none;
	}
	.tooltip:not(:global([data-positioned])) {
		visibility: hidden;
	}
	.bu-tooltip {
		width: max-content;
		max-width: min(300px, calc(100vw - 16px));
		padding: 6px 10px;
		font-size: var(--fs-sm);
		line-height: 1.4;
		white-space: pre-line;
		overflow-wrap: anywhere;
	}
</style>
