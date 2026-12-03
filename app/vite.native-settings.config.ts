import { svelte } from '@sveltejs/vite-plugin-svelte';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

export default defineConfig({
	base: './',
	envDir: false,
	publicDir: false,
	define: { 'import.meta.env.MODE': JSON.stringify('desktop') },
	plugins: [svelte()],
	build: {
		outDir: fileURLToPath(new URL('../desktop/dist-native/', import.meta.url)),
		emptyOutDir: true,
		rolldownOptions: { input: fileURLToPath(new URL('./settings.html', import.meta.url)) }
	}
});
