import { variantOf } from '../dress/dress.ts';
import type { Manifest } from '../store/manifest.ts';

/** Resolve the links before dropping owners so a retained material keeps its own colorways. */
export function detachExportPalettes(
	manifest: Manifest,
	owners: ReadonlySet<string>,
	options?: { runtimeOwners?: ReadonlySet<string>; preserveEmpty: boolean }
) {
	const detached = manifest.materials
		.filter(({ owner, linkTo }) => {
			if (!owners.has(owner) || !linkTo) return false;
			const target = manifest.materials.find(({ id }) => id === linkTo)?.owner ?? '';
			const runtime = options?.runtimeOwners;
			return !owners.has(target) || (runtime?.has(owner) && !runtime.has(target));
		})
		.map((mat) => ({
			mat,
			baseline: variantOf(manifest, {}, mat.id),
			selections: manifest.presets.map((preset) => variantOf(manifest, preset.variants, mat.id))
		}));
	for (const { mat, baseline, selections } of detached) {
		delete mat.linkTo;
		delete mat.defaultVariant;
		if (baseline || (options?.preserveEmpty && baseline === '')) mat.defaultVariant = baseline;
		manifest.presets.forEach((preset, i) => {
			const selection = selections[i];
			if (selection || (options?.preserveEmpty && selection === ''))
				preset.variants[mat.id] = selection;
			else delete preset.variants[mat.id];
		});
	}
}
