import { tick } from 'svelte';
import { SvelteSet } from 'svelte/reactivity';
import { visibleInViewport } from './experience/focus.ts';

export class TileSelection {
	active = $state(false);
	readonly ids = new SvelteSet<string>();
	private opener?: () => HTMLElement | null | undefined;

	start(opener: () => HTMLElement | null | undefined) {
		this.ids.clear();
		this.opener = opener;
		this.active = true;
	}

	toggle(id: string) {
		if (this.ids.has(id)) this.ids.delete(id);
		else this.ids.add(id);
	}

	retain(eligible: ReadonlySet<string>) {
		for (const id of this.ids) if (!eligible.has(id)) this.ids.delete(id);
	}

	end() {
		this.active = false;
		this.ids.clear();
		this.opener = undefined;
	}

	async finish(fallback?: () => HTMLElement | null | undefined) {
		const opener = this.opener;
		this.end();
		await tick();
		const source = opener?.();
		(visibleInViewport(source) ? source : fallback?.())?.focus({
			preventScroll: true
		});
	}
}
