import { describe, expect, it } from 'vitest';
import { showPopoverWhenFree } from '../../src/studio/showPopover';

function tip(failures: number) {
	let open = false;
	const el = {
		isConnected: true,
		matches: () => open,
		showPopover() {
			if (failures-- > 0)
				throw new DOMException(
					"Failed to execute 'showPopover': during another show operation",
					'InvalidStateError'
				);
			open = true;
		}
	};
	return { el: el as unknown as HTMLElement, isOpen: () => open };
}

describe('showPopoverWhenFree', () => {
	it('waits for another popover to finish showing instead of throwing', () => {
		const frames: (() => void)[] = [];
		const { el, isOpen } = tip(1);
		let shown = 0;
		expect(() =>
			showPopoverWhenFree(
				el,
				() => true,
				() => shown++,
				undefined,
				(run) => frames.push(run)
			)
		).not.toThrow();
		expect(isOpen()).toBe(false);
		frames.shift()!();
		expect(isOpen()).toBe(true);
		expect(shown).toBe(1);
	});

	it('gives up quietly when it stays busy or is no longer wanted', () => {
		const frames: (() => void)[] = [];
		const { el, isOpen } = tip(Infinity);
		let gaveUp = 0;
		showPopoverWhenFree(
			el,
			() => true,
			() => {},
			() => gaveUp++,
			(run) => frames.push(run)
		);
		while (frames.length) expect(() => frames.shift()!()).not.toThrow();
		expect(isOpen()).toBe(false);
		// Told it stays closed, so its owner stops describing a hidden tip.
		expect(gaveUp).toBe(1);
		let wanted = true;
		const second = tip(1);
		showPopoverWhenFree(
			second.el,
			() => wanted,
			() => {},
			undefined,
			(run) => frames.push(run)
		);
		wanted = false;
		frames.shift()!();
		expect(second.isOpen()).toBe(false);
	});

	it('places a tip that is already open again', () => {
		const { el } = tip(0);
		let shown = 0;
		const show = () =>
			showPopoverWhenFree(
				el,
				() => true,
				() => shown++,
				undefined,
				() => {}
			);
		show();
		show();
		expect(shown).toBe(2);
	});
});
