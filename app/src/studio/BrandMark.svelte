<script lang="ts">
	// Solid brand marks (Lucide excludes brands). The padded viewBox matches the optical size of Lucide's stroked icons.
	let { size = 18, d }: { size?: number; d: string } = $props();
</script>

<svg width={size} height={size} viewBox="-2 -2 28 28" fill="currentColor" aria-hidden="true">
	<path {d} />
</svg>
