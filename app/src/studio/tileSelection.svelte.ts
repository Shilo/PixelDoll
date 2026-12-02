import { tick } from 'svelte';
import { SvelteSet } from 'svelte/reactivity';

export class TileSelection {
	scope = $state('');
	readonly ids = new SvelteSet<string>();
	private opener?: () => HTMLElement | null | undefined;

	start(scope: string, opener: () => HTMLElement | null | undefined) {
		this.ids.clear();
		this.opener = opener;
		this.scope = scope;
	}

	toggle(id: string) {
		if (this.ids.has(id)) this.ids.delete(id);
		else this.ids.add(id);
	}

	retain(eligible: readonly string[]) {
		for (const id of this.ids) if (!eligible.includes(id)) this.ids.delete(id);
	}

	end() {
		this.scope = '';
		this.ids.clear();
		this.opener = undefined;
	}

	async finish(fallback?: () => HTMLElement | null | undefined) {
		const opener = this.opener;
		this.end();
		await tick();
		(opener?.() ?? fallback?.())?.focus();
	}
}
