import { isDesktop } from './native.ts';

// A browser on the shared origin should leave before the desktop graph can read its workspace.
if (!isDesktop()) location.replace('/');
else await import('../main.ts');
