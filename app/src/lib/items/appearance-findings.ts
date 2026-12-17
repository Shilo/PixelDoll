import { message } from '../message.ts';
import type { QaSummary } from '../store/manifest.ts';
import { GATES } from './items.ts';

/** Appearance observations with wording shared by item review and export. */
const appearanceFindings = {
	G5: ['The item changes size between frames', 'studioModel.qa.size'],
	G6: ['Colors drift between directions', 'studioModel.qa.colors'],
	G8: [
		'The item may be held in the wrong hand; check the intended hand',
		'studioModel.qa.wrongHand'
	],
	heldLoop: ['The held item changes shape or angle when a move loops', 'studioModel.qa.heldLoop'],
	heldHang: [
		'The held item hangs or sways instead of turning with the hand; check that it should',
		'studioModel.qa.heldHang'
	],
	G11: [
		'Some lower clothing is missing compared with the standing design',
		'studioModel.qa.lowerClothing'
	],
	G12: ['Footwear differs from the standing design; inspect the feet', 'studioModel.qa.footwear'],
	G13: [
		'The waist band differs from the standing design; inspect the clothing',
		'studioModel.qa.waist'
	],
	G14: ['Some frames resemble the opposite view; inspect the torso', 'studioModel.qa.facing'],
	G15: ['A detail of the design is missing or recolored in some frames', 'studioModel.qa.detail'],
	G16: ["Check the item's size and angle as it moves", 'studioModel.qa.motion'],
	G17: [
		'The item is hollow in some frames, with only its outline left; inspect its shape',
		'studioModel.qa.fill'
	],
	G18: [
		'Parts the standing design lacks were removed or kept in some frames; inspect the item',
		'studioModel.qa.extraParts'
	],
	D1: ['The design has gray smudges', 'studioModel.qa.smudges'],
	darkPatch: [
		'A dark patch is not seen in the other views; check that it is part of the design',
		'studioModel.qa.darkPatch'
	],
	D2: ['The requested waist band differs between standing views', 'studioModel.qa.standingWaist']
} as const;

export function appearanceFinding(code: keyof typeof appearanceFindings) {
	const [text, key] = appearanceFindings[code];
	return { text, translation: message(key, code === 'G8' ? { where: '' } : undefined) };
}

/** The saved clip-direction summary can locate these observations, but cannot locate their individual frames. */
export function clipAppearanceFindings(
	summary: QaSummary & { hand?: 'r' | 'l' | '?' },
	expectedHand?: 'r' | 'l'
) {
	// Saved size variation alone cannot establish the original QA decision, which also uses body movement and occlusion.
	return (
		[
			[summary.sizeReviewClips, 'G5'],
			[!summary.unmeasured && summary.maxPaletteDist > GATES.paletteDist, 'G6'],
			[expectedHand && summary.hand && summary.hand !== '?' && summary.hand !== expectedHand, 'G8'],
			[summary.heldLoopReviewClips, 'heldLoop'],
			[summary.heldHangReviewClips, 'heldHang'],
			[summary.missingLowerFrames, 'G11'],
			[summary.footwearReviewFrames, 'G12'],
			[summary.waistReviewFrames, 'G13'],
			[summary.facingReviewFrames, 'G14'],
			[summary.detailReviewFrames, 'G15'],
			[summary.motionReviewClips, 'G16'],
			[summary.fillReviewClips, 'G17'],
			[summary.extraPartsReviewFrames, 'G18']
		] as const
	).flatMap(([present, code]) => (present ? [code] : []));
}
