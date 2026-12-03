type DesktopText = (typeof import('./index.ts'))['desktopText'];

let translate = $state.raw<DesktopText>();

export async function loadDesktopText() {
	translate = (await import('./index.ts')).desktopText;
}

export const desktopLocale = () => translate;
