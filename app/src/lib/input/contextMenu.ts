import type { Attachment } from 'svelte/attachments';

export function contextMenu(
	open: (element: HTMLElement) => void,
	canLongPress: () => boolean = () => true
): Attachment<HTMLElement> {
	return (node) => {
		let timer: ReturnType<typeof setTimeout> | undefined;
		let suppress = false;
		let touch: 'none' | 'pending' | 'canceled' | 'opened' = 'none';
		let origin: { x: number; y: number; id: number } | undefined;
		const cancel = () => {
			clearTimeout(timer);
			origin = undefined;
		};
		const openTouch = () => {
			if (touch !== 'pending' || !canLongPress()) return;
			open(node);
			touch = 'opened';
			suppress = true;
		};
		const down = (event: PointerEvent) => {
			cancel();
			suppress = false;
			touch = 'none';
			if (event.pointerType === 'mouse' || event.button !== 0 || !event.isPrimary) return;
			touch = 'pending';
			origin = { x: event.clientX, y: event.clientY, id: event.pointerId };
			timer = setTimeout(openTouch, 550);
		};
		const canceled = () => {
			cancel();
			if (touch === 'pending') touch = 'canceled';
		};
		const move = (event: PointerEvent) => {
			if (
				origin &&
				(event.pointerId !== origin.id ||
					Math.hypot(event.clientX - origin.x, event.clientY - origin.y) > 10)
			)
				canceled();
		};
		// Heard on the window: a pinch handler above this element stops the second finger, and the release, on the way down.
		const another = (event: PointerEvent) => {
			if (origin && event.pointerId !== origin.id) canceled();
		};
		const click = (event: MouseEvent) => {
			if (!suppress || event.detail === 0) return;
			suppress = false;
			event.preventDefault();
			event.stopImmediatePropagation();
		};
		const touchEnd = (event: TouchEvent) => {
			if (suppress) event.preventDefault();
		};
		const context = (event: MouseEvent) => {
			event.preventDefault();
			cancel();
			// The platform context event can arrive before or after our timer.
			if (touch === 'none') open(node);
			else openTouch();
		};
		const key = (event: KeyboardEvent) => {
			suppress = false;
			touch = 'none';
			if (event.key !== 'ContextMenu' && !(event.key === 'F10' && event.shiftKey)) return;
			event.preventDefault();
			open(node);
		};
		node.addEventListener('pointerdown', down);
		node.addEventListener('click', click, true);
		node.addEventListener('touchend', touchEnd, { passive: false });
		node.addEventListener('contextmenu', context);
		node.addEventListener('keydown', key);
		window.addEventListener('pointerdown', another, true);
		window.addEventListener('pointermove', move, true);
		window.addEventListener('pointerup', cancel, true);
		window.addEventListener('pointercancel', canceled, true);
		window.addEventListener('scroll', canceled, true);
		return () => {
			cancel();
			node.removeEventListener('pointerdown', down);
			node.removeEventListener('click', click, true);
			node.removeEventListener('touchend', touchEnd);
			node.removeEventListener('contextmenu', context);
			node.removeEventListener('keydown', key);
			window.removeEventListener('pointerdown', another, true);
			window.removeEventListener('pointermove', move, true);
			window.removeEventListener('pointerup', cancel, true);
			window.removeEventListener('pointercancel', canceled, true);
			window.removeEventListener('scroll', canceled, true);
		};
	};
}
