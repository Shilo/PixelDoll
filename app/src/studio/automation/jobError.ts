import { errorText, type Message } from '../../lib/message.ts';
import { PaidStepError } from '../../lib/pixellab/paid-results.ts';
import { englishMessage } from '../../lib/report/english.ts';

const isMessage = (value: unknown): value is Message =>
	!!value && typeof value === 'object' && typeof (value as Message).key === 'string';
/** Step names are flow ids such as `motion` or endpoint paths such as `/estimate-skeleton`; anything else is dropped. */
const STEP = /^[a-z0-9/_-]{1,48}$/i;

/** The reason a local check stopped, decided from the error's structured fields first, then its English text. */
function localClass(error: unknown, text: string): string | null {
	const failure = error instanceof PaidStepError ? error.paid.failure : undefined;
	const size = /does not fit the (\d{1,4}) px frame/i.exec(text)?.[1];
	if (failure === 'overflow' || size)
		return `frame: The motion does not fit the ${size ? `${size} px ` : ''}frame. Its paid frames were kept: see them with review_stopped_move, then dismiss_stopped_move. Ask the user to make room in Studio, or describe a smaller motion and price add_move again with dryRun.`;
	if (failure === 'joints' || /\bjoint checks?\b/i.test(text))
		return 'joints: Joint checks did not finish or returned invalid joints, so these frames could not be posed. Check get_activity until no job is pending, then review_stopped_move, and ask before any new paid try.';
	if (/\b(?:character|body)\b[^.]*\bchanged\b/i.test(text))
		return 'changed: The character changed while this ran (another tab, setup_character_rig or an edit), so nothing was saved. Call inspect_character, then price the work again with dryRun.';
	return null;
}

/** Provider and persisted error text can contain URLs and credentials. Publish only known reasons and guidance, plus the
 *  failing step (a flow step or endpoint path, never request data): `step` names it when the error itself does not. */
export function jobError(error: unknown, step?: string): string | null {
	if (!error) return null;
	const text = isMessage(error) ? (englishMessage(error) ?? error.key) : errorText(error);
	const failing = error instanceof PaidStepError ? error.paid.step : step;
	const reason = reasonOf(error, text);
	if (!failing || !STEP.test(failing)) return reason;
	const colon = reason.indexOf(': ');
	return `${reason.slice(0, colon)}: Failing step ${failing}. ${reason.slice(colon + 2)}`;
}

function reasonOf(error: unknown, text: string): string {
	if (text.includes('The agent approval ended or the PixelLab connection changed.'))
		return 'approval: The budget ended or the PixelLab connection changed. No further requests were sent.';
	if (
		/\b(?:insufficient (?:credits|generations|balance)|out of (?:credits|generations)|payment required|credits exhausted|402)\b/i.test(
			text
		)
	)
		return 'credits: PixelLab needs more credits. Ask the user to check their balance.';
	if (/\b(?:unauthorized|invalid (?:api key|token)|authentication|401)\b/i.test(text))
		return 'connection: Ask the user to reconnect PixelLab in the Studio.';
	if (/\b(?:content policy|policy violation|moderation|safety filter)\b/i.test(text))
		return 'policy: PixelLab rejected the content. Review the prompt and inputs.';
	const local = localClass(error, text);
	if (local) return local;
	if (/\b(?:no usable frames|quality checks?|misregistered)\b/i.test(text))
		return 'quality: The frames failed quality checks. Show the user what was made (inspect_item or render_frames) and ask before any new paid try.';
	if (/\b(?:timed? ?out|timeout|network|offline|failed to fetch|unknown outcome)\b/i.test(text))
		return 'connection: Check PixelDoll Activity for the outcome before starting work again.';
	if (/\b(?:rate limit|capacity|too many requests|429)\b/i.test(text))
		return 'capacity: Check the PixelLab queue in Activity.';
	if (/\b(?:validation|invalid input|unprocessable|422)\b/i.test(text))
		return 'input: PixelLab rejected the generation settings. Check the arguments and price it again with a free dry run.';
	return 'generation: See PixelDoll Activity for details before starting work again.';
}
