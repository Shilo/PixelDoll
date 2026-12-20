import { userEdited } from '../frames/history.ts';
import { appearanceFinding, clipAppearanceFindings } from '../items/appearance-findings.ts';
import { message } from '../message.ts';
import { opaqueBox } from '../rig/normalize.ts';
import { DEFAULT_MOVE, matchesStanding } from '../rig/rig.ts';
import { cellImg, dollPixels, layerCell } from '../runtime/paperdoll.js';
import type { CellKey, DirectionName, Manifest, Preset, Project } from '../store/manifest.ts';

type Cell = { anim: string; direction: DirectionName; cell: number };
type DesignFinding = {
	anim: string | undefined;
	direction: string;
	cell: number;
	code: 'D1' | 'D2' | 'darkPatch';
};
const cellKey = ({ anim, direction, cell }: Cell): CellKey => `${anim}/${direction}/${cell}`;

/** Used by the composite-only formats after they pick the frames for the sheets they actually write. */
export function recordCompositeAppearance(
	delivered: Map<string, Set<string>>,
	p: Project,
	items: Preset['items'],
	pose: Cell,
	followed?: Map<string, Set<CellKey>>
) {
	const draws = [...dollPixels(p, items, pose.anim, pose.direction, pose.cell)];
	for (const [index, draw] of draws.entries()) {
		const { item, image, frame, layer } = draw;
		const owner = item.variantOf ?? item.id;
		const cells = delivered.get(owner);
		const sources = followed?.get(owner);
		if ((!cells || cells.has(cellKey(pose))) && !sources) continue;
		// A draw can be tucked away or completely overpainted in a baked sheet. Test alpha at the shared pivot.
		const above = draws.slice(index + 1);
		const visible = image.data.some((alpha, offset) => {
			if (offset % 4 !== 3 || !alpha) return false;
			const pixel = offset >> 2,
				x = (pixel % image.w) - frame.x,
				y = Math.floor(pixel / image.w) - frame.y;
			return !above.some(({ image: cover, frame: pivot }) => {
				const dx = x + pivot.x,
					dy = y + pivot.y;
				return (
					dx >= 0 &&
					dx < cover.w &&
					dy >= 0 &&
					dy < cover.h &&
					cover.data[(dy * cover.w + dx) * 4 + 3] === 255
				);
			});
		});
		if (!visible) continue;
		cells?.add(cellKey(pose));
		if (sources) {
			const { source } = layerCell(p, layer, pose.anim, pose.direction, pose.cell);
			if (source) sources.add(cellKey({ ...pose, direction: source }));
		}
	}
}

export const hasAppearanceReview = (item: Manifest['items'][number]) =>
	item.status === 'accepted' &&
	!item.variantOf &&
	!item.refit &&
	!item.unfitted &&
	(item.designWarnings?.length ||
		Object.values(item.qa?.clips ?? {}).some(({ status }) => status === 'accepted'));

export function acceptedAppearanceNotes(
	p: Project,
	exported: Manifest,
	clipIds: ReadonlyMap<string, string>,
	composites?: ReadonlyMap<string, Set<string>>,
	damagedClips?: ReadonlySet<string>
) {
	const notes = new Map<string, ReturnType<typeof message>>();
	const sourceKeys = new Map([...clipIds].map(([key, id]) => [id, key]));
	const exportedItems = new Set(exported.items.map(({ id }) => id));
	const rig = p.manifest.rig;
	const body = p.manifest.items.find(({ id }) => id === rig.baseItem);
	for (const item of p.manifest.items) {
		if (!exportedItems.has(item.id) || !hasAppearanceReview(item)) continue;
		const slot = exported.slots.find(({ id }) => id === item.slot);
		const expectedHand =
			!item.drawnFor && slot?.class === 'held' ? (slot.anchor === 'hand_l' ? 'l' : 'r') : undefined;
		const edited = new Set(
			userEdited(p.manifest, item).map(({ anim, latest }) =>
				cellKey({ anim, direction: latest.dir, cell: latest.cell })
			)
		);
		const standing = (direction: DirectionName) =>
			item.standing ??
			clipIds.get(DEFAULT_MOVE) ??
			rig.animations.find((clip) =>
				body?.layers.some((layer) =>
					matchesStanding(rig, clip, direction, layer.cells?.[clip.id]?.[direction]?.[0])
				)
			)?.id;
		const design = (item.designWarnings ?? []).flatMap<DesignFinding>((warning) => {
			// Only known design findings with stored scope. Free-form history can contain request text.
			const scoped = /^D1 keyframe ([^/]+)\/([\w-]+)\/(\d+): (.+)$/.exec(warning);
			if (
				scoped &&
				(/^\d+ % gray smudges in a colorful design$/.test(scoped[4]) ||
					scoped[4] === 'a dark patch not seen in the other views, possibly not part of the design')
			)
				return [
					{
						anim:
							scoped[1] === 'rest' ? standing(scoped[2] as DirectionName) : clipIds.get(scoped[1]),
						direction: scoped[2],
						cell: Number(scoped[3]),
						code: scoped[4].startsWith('a dark patch') ? 'darkPatch' : 'D1'
					}
				];
			const waist =
				/^D2 keyframe ([\w-]+): the requested wraparound waist band is missing compared with the other standing views$/.exec(
					warning
				);
			return waist
				? [
						{
							anim: standing(waist[1] as DirectionName),
							direction: waist[1],
							cell: 0,
							code: 'D2'
						}
					]
				: [];
		});
		for (const anim of exported.rig.animations) {
			for (const { id: direction, mirrorOf } of exported.rig.directions) {
				if (!anim.directions?.includes(direction)) continue;
				const sourceDirection =
					mirrorOf && item.layers.every((layer) => !layer.cells?.[anim.id]?.[direction])
						? mirrorOf
						: direction;
				const clip = `${anim.id}/${sourceDirection}`;
				const summary = item.qa?.clips?.[clip];
				const findings = design.filter(
					({ anim: id, direction: dir }) => id === anim.id && dir === sourceDirection
				);
				if (summary?.status !== 'accepted' && !findings.length) continue;
				const hasArt = (cell: number) =>
					item.layers.some((layer) => {
						const image = cellImg(p, layer, anim.id, direction, cell);
						return image && opaqueBox(image);
					});
				const isDelivered = (cell: number) =>
					hasArt(cell) &&
					(!composites ||
						composites.get(item.id)?.has(cellKey({ anim: anim.id, direction, cell })));
				const stillReviewed = (cell: number) =>
					!edited.has(cellKey({ anim: anim.id, direction: sourceDirection, cell }));
				const add = (code: Parameters<typeof appearanceFinding>[0]) => {
					const { text, translation } = appearanceFinding(code);
					const name = item.name.replace(/[\r\n]+/g, ' ');
					notes.set(
						`${name} (${item.id}), ${anim.id} facing ${direction}: ${text}`,
						message('export.notes.acceptedFinding', {
							item: item.name,
							view: message('export.notes.rigIssue', {
								move: { move: sourceKeys.get(anim.id) ?? anim.id },
								direction: { direction }
							}),
							reason: translation
						})
					);
				};
				for (const finding of findings)
					if (finding.cell < anim.cells && stillReviewed(finding.cell) && isDelivered(finding.cell))
						add(finding.code);
				if (summary?.status !== 'accepted') continue;
				if (
					damagedClips?.has(`${item.id}/${clip}`) ||
					damagedClips?.has(`${item.id}/${anim.id}/${direction}`)
				)
					continue;
				const cells = Array.from({ length: anim.cells }, (_, index) => index);
				// The summary has no per-frame attribution. A sampled or edited view cannot establish where it still applies.
				if (
					!cells.some(isDelivered) ||
					!cells.every(stillReviewed) ||
					(composites && !cells.every((cell) => !hasArt(cell) || isDelivered(cell)))
				)
					continue;
				const paletteEdited = item.paletteRepairs?.some(
					(edit) => edit.anim === anim.id && edit.dir === sourceDirection
				);
				for (const code of clipAppearanceFindings(summary, expectedHand))
					if (code !== 'G6' || !paletteEdited) add(code);
			}
		}
	}
	return [...notes].map(([text, display]) => ({ text, display }));
}
