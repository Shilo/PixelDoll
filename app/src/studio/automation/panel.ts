import { flushSync, mount, unmount } from 'svelte';
import { fitSheet, type Evidence } from './evidence.ts';
import AgentEvidence from './AgentEvidence.svelte';

export function createEvidencePanel() {
	let current: { component: ReturnType<typeof mount>; target: HTMLDivElement } | undefined;
	const hide = () => {
		if (!current) return;
		const { component, target } = current;
		current = undefined;
		void unmount(component).finally(() => target.remove());
	};
	return {
		hide,
		show(images: Evidence[]) {
			hide();
			if (window.top !== window) return;
			const target = document.createElement('div');
			document.body.append(target);
			const component = mount(AgentEvidence, { target, props: { images, close: hide } });
			current = { target, component };
			flushSync();
		},
		fit(image: Evidence) {
			const scroller = current?.target.querySelector('.sheets');
			const caption = scroller?.querySelector('figcaption');
			return fitSheet(
				image.page,
				{
					width: (scroller?.clientWidth ?? window.innerWidth) - 32,
					height:
						(scroller?.clientHeight ?? window.innerHeight - 52) - (caption?.offsetHeight ?? 20) - 20
				},
				window.devicePixelRatio
			);
		}
	};
}
