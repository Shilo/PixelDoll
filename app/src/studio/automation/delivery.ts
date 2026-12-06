// How far a file export got, typed so an agent never reports a download that merely started as a saved file.

/** verified: PixelDoll wrote the file and confirmed it (picker or approved folder), with its name and byte size.
 *  started: a browser download began; PixelDoll cannot see whether the user kept it.
 *  pending: the same export is already running, so nothing new was delivered by this call. */
export type DeliveryState = 'verified' | 'started' | 'pending';

const RECOVERY_NOTE =
	'This is a recovery ZIP with recovered artwork only, not a normal export. Tell the user which one they received.';

export function deliveryOf(state: DeliveryState, recovery = false) {
	return {
		delivery: state,
		package: recovery ? ('recovery' as const) : ('normal' as const),
		...(recovery && { packageNote: RECOVERY_NOTE }),
		...(state === 'started' && {
			nextAction:
				'A browser download started, but PixelDoll cannot confirm a saved file. Tell the user to check their downloads, and do not report the export as saved.'
		}),
		...(state === 'pending' && {
			nextAction:
				'The same export is already running. Nothing new was saved; check again after it finishes.'
		})
	};
}
