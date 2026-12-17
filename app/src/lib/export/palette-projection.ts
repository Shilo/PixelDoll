import { variantOf, variantRampOf } from '../dress/dress.ts';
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
		.map((mat) => {
			const resolved = (variants: Manifest['presets'][number]['variants']) => {
				const name = variantOf(manifest, variants, mat.id);
				// A colorway stored on the removed owner can be unknown to the dependent material.
				return name && options?.preserveEmpty && !variantRampOf(mat, name) ? '' : name;
			};
			return {
				mat,
				baseline: resolved({}),
				selections: manifest.presets.map((preset) => resolved(preset.variants))
			};
		});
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
