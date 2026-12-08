import { sha256, stableStringify } from '../../../lib/image/hash.ts';
import { message, type Message } from '../../../lib/message.ts';
import type { Plan } from './plans.ts';

/** The quote a client reviews in a dry run and returns as expectedQuote. It covers everything that decides the
 *  paid work, so a changed Studio default or saved input fails the comparison before any budget is reserved. */
export const planQuote = ({ kind, binding, price, maximum, tier }: Plan) =>
	sha256(stableStringify({ kind, binding, price, maximum, tier }));

export function chainedPurpose(work: Message, ...parts: Message[]) {
	return parts.length ? message('desktop.generationPurpose.chained', { work, parts }) : work;
}
