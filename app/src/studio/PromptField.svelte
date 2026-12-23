<script lang="ts">
	import { Ring } from '@shilo/bronze-ui/svelte';
	// Every prompt box: the text above, and a quiet footer inside the field's border with Copy and then Enhance. The
	// field runs the enhancer its `spec` names (character, item, motion or still pose, with any images), keeps the
	// text it replaced for Undo, and drops an answer that arrives after the text or its context changed.
	import { onDestroy } from 'svelte';
	import { formatNumber, t } from 'whisper-i18n/svelte';
	import { app, showUsdFunding } from '../lib/app.svelte.ts';
	import { message, type Message } from '../lib/message.ts';
	import { Check, ChevronRight, Copy, Undo2, WandSparkles } from './icons.ts';
	import {
		ENHANCE_INPUT_LIMIT,
		enhanceErrorMessage,
		enhancePrompt,
		EnhanceTooLong,
		shortenEnhancement,
		type EnhanceSpec
	} from './promptEnhance.ts';
	import { toast } from './state.svelte.ts';

	let {
		value,
		onvalue,
		onreplace = onvalue,
		spec = null,
		activity,
		maxOutput,
		accept,
		enhanceDisabled = false,
		onconnect,
		onmessage = (note) => toast(note, { tone: 'warning' }),
		copyLabel,
		busy = $bindable(false),
		disabled = false,
		id,
		label,
		describedby,
		rows = 3,
		placeholder,
		maxlength,
		spellcheck,
		class: className = '',
		onkeydown,
		keyshortcuts,
		save,
		restore
	}: {
		value: string;
		/** Typed text. */
		onvalue: (value: string) => void;
		/** Text Enhance or Undo puts in, when the caller treats that differently from typing. Defaults to onvalue. */
		onreplace?: (value: string) => void;
		/** The enhancer to run; null leaves only Copy. */
		spec?: EnhanceSpec | null;
		activity: { scope: string; label: string };
		/** The longest enhanced text this field can keep. */
		maxOutput: number;
		/** Turns the enhanced text into this field's text, or rejects it with a notice. */
		accept?: (enhanced: string, shorten?: boolean) => string | Message;
		enhanceDisabled?: boolean;
		/** Without a key, Enhance asks to connect instead of staying disabled. */
		onconnect?: () => void;
		onmessage?: (note: Message | string) => void;
		/** What Copy copies, when "Copy prompt" would be unclear. */
		copyLabel?: string;
		busy?: boolean;
		disabled?: boolean;
		id?: string;
		label?: string;
		describedby?: string;
		rows?: number;
		placeholder?: string;
		maxlength?: number;
		spellcheck?: boolean;
		class?: string;
		onkeydown?: (event: KeyboardEvent) => void;
		keyshortcuts?: string;
		/** What Undo brings back, when that is more than this field's text (Details restores the whole prompt). */
		save?: () => string;
		restore?: (saved: string) => void;
	} = $props();

	let area: HTMLTextAreaElement;
	let returnedArea = $state<HTMLTextAreaElement>();
	type PromptContext = {
		before: string;
		saved: string;
		spec: EnhanceSpec;
		key: string;
		limit: number;
		maxlength?: number;
		revision: number;
	};
	let recovery = $state.raw<PromptContext & { returned: string; shortened: string | Message }>();
	let pending = $state.raw<PromptContext>();
	let revision = 0;
	let copiedReturned = $state(false);
	let undo = $state<{ saved: string; after: string; afterSaved?: string }>();
	let copied = $state(false);
	let copyTimer: ReturnType<typeof setTimeout> | undefined;
	let abort: AbortController | undefined;
	onDestroy(() => {
		abort?.abort();
		clearTimeout(copyTimer);
	});

	const canUndo = $derived(!!undo && undo.after === value && (!save || save() === undo.afterSaved));
	const text = $derived(value.trim());
	const cost = $derived(
		`${t('create.form.enhance')} · ${t('moves.estimate', { gens: formatNumber(0.05) })}`
	);
	const fundingId = $props.id();
	const funding = $derived(!!spec && showUsdFunding());
	const enhanceOff = $derived(
		disabled ||
			busy ||
			enhanceDisabled ||
			!text ||
			(spec !== null && text.length > ENHANCE_INPUT_LIMIT[spec.kind]) ||
			((!app.key || app.keyRejected) && !onconnect)
	);

	/** Restores the text from before the last enhancement. */
	function undoEnhance() {
		if (!undo) return;
		recovery = undefined;
		const { saved } = undo;
		undo = undefined;
		if (restore) restore(saved);
		else onreplace(saved);
		// The Undo button leaves with this click; keep the keyboard in the field it changed.
		area.focus();
	}

	function samePrompt(review: PromptContext) {
		return (
			value === review.before &&
			spec === review.spec &&
			app.key === review.key &&
			maxOutput === review.limit &&
			maxlength === review.maxlength &&
			revision === review.revision &&
			(!save || save() === review.saved)
		);
	}
	$effect(() => {
		if (recovery && !samePrompt(recovery)) recovery = undefined;
		if (pending && !samePrompt(pending)) pending = undefined;
	});

	function fits(text: string) {
		return Array.from(text).length <= maxOutput && (maxlength == null || text.length <= maxlength);
	}

	function replacePrompt(next: string, saved: string) {
		onreplace(next);
		undo = { saved, after: next, afterSaved: save?.() };
	}

	function dismissRecovery() {
		recovery = undefined;
		area.focus();
	}

	function useShortened() {
		if (!recovery || disabled || busy || !samePrompt(recovery)) return;
		const { shortened, saved } = recovery;
		if (typeof shortened !== 'string' || !fits(shortened)) return;
		replacePrompt(shortened, saved);
		dismissRecovery();
	}

	function announceCopy(returned = false) {
		if (returned) copiedReturned = true;
		else copied = true;
		clearTimeout(copyTimer);
		copyTimer = setTimeout(() => {
			copied = false;
			copiedReturned = false;
		}, 2000);
	}

	async function copyReturned() {
		const reviewed = recovery;
		if (!reviewed) return;
		try {
			await navigator.clipboard.writeText(reviewed.returned);
			if (recovery === reviewed) announceCopy(true);
		} catch {
			if (recovery === reviewed) {
				returnedArea?.focus();
				returnedArea?.select();
				onmessage(message('create.form.selectToCopy'));
			}
		}
	}

	/** Runs Enhance. Callers use it to resume after connecting. */
	export async function enhance() {
		if (enhanceOff || !spec) return;
		const key = app.key;
		if (!key || app.keyRejected) {
			onconnect?.();
			return;
		}
		const context = {
			before: value,
			saved: save ? save() : value,
			spec,
			key,
			limit: maxOutput,
			maxlength,
			revision
		};
		recovery = undefined;
		copiedReturned = false;
		abort = new AbortController();
		pending = context;
		busy = true;
		function recover(returned: string) {
			const shortened = accept
				? accept(returned, true)
				: shortenEnhancement(returned, maxOutput, maxlength);
			recovery = {
				...context,
				returned,
				shortened:
					typeof shortened === 'string' && (!shortened || !fits(shortened))
						? message('create.form.tooLong')
						: shortened
			};
		}
		try {
			const enhanced = await enhancePrompt(key, spec, text, maxOutput, abort.signal, activity);
			if (abort.signal.aborted) return;
			if (pending !== context || !samePrompt(context)) {
				onmessage(message('create.form.settingsChanged'));
				return;
			}
			const next = accept ? accept(enhanced) : enhanced;
			if (typeof next !== 'string') {
				if (next.key === 'create.form.tooLong') recover(enhanced);
				else onmessage(next);
				return;
			}
			if (!fits(next)) recover(enhanced);
			else replacePrompt(next, context.saved);
		} catch (error) {
			if (abort.signal.aborted) return;
			if (error instanceof EnhanceTooLong) {
				if (pending === context && samePrompt(context)) recover(error.text);
				else onmessage(message('create.form.settingsChanged'));
			} else onmessage(enhanceErrorMessage(error));
		} finally {
			// Always settle: a field unmounted mid-request still shares `busy` with its form.
			pending = undefined;
			busy = false;
		}
	}

	/** Forgets Undo when something outside the field changed what the enhancement was based on. */
	export function clearUndo() {
		revision++;
		undo = undefined;
		recovery = undefined;
	}

	async function copy() {
		try {
			await navigator.clipboard.writeText(value);
			announceCopy();
		} catch {
			// Leave the whole text selected so it can be copied by hand.
			area.focus();
			area.select();
			onmessage(message('create.form.selectToCopy'));
		}
	}

	// A scrollbar takes the field's right edge when the text overflows, so the footer stops left of it.
	let gutter = $state(0);
	function measure() {
		const style = getComputedStyle(area);
		gutter =
			area.offsetWidth -
			area.clientWidth -
			parseFloat(style.borderLeftWidth) -
			parseFloat(style.borderRightWidth);
	}
	$effect(() => {
		const resize = new ResizeObserver(measure);
		resize.observe(area);
		return () => resize.disconnect();
	});
	// Enhance, Undo and callers replace the text without an input event.
	$effect(() => {
		void value;
		measure();
	});
</script>

<div class="prompt-field" style:--gutter="{gutter}px">
	<textarea
		bind:this={area}
		{id}
		class="bu-input input {className}"
		{value}
		oninput={(event) => {
			revision++;
			copied = false;
			recovery = undefined;
			onvalue(event.currentTarget.value);
		}}
		onpaste={(event) => {
			// The browser trims a paste to maxlength without telling anyone; a long pasted prompt would lose its end unseen.
			if (!maxlength) return;
			const pasted = (event.clipboardData?.getData('text') ?? '').replace(/\r\n?/g, '\n'),
				{ selectionStart, selectionEnd } = event.currentTarget;
			if (value.length - (selectionEnd - selectionStart) + pasted.length > maxlength)
				// Always a toast: the input event that follows a paste clears a caller's own note.
				toast(message('create.form.pasteTrimmed', { max: formatNumber(maxlength) }), {
					tone: 'warning'
				});
		}}
		{onkeydown}
		aria-keyshortcuts={keyshortcuts}
		aria-label={label}
		aria-describedby={describedby}
		{rows}
		{placeholder}
		{maxlength}
		{spellcheck}
		{disabled}></textarea>
	<div class="prompt-actions">
		<!-- Undo appears first so Copy and Enhance never move. -->
		{#if canUndo}
			<button
				class="bu-action"
				data-variant="quiet"
				type="button"
				aria-label={t('common.undo')}
				title={t('create.form.undoTitle')}
				disabled={disabled || busy}
				onclick={undoEnhance}><Undo2 size={16} /></button
			>
		{/if}
		<button
			class="bu-action"
			data-variant="quiet"
			type="button"
			aria-label={copied ? t('toolbar.copiedPrompt') : (copyLabel ?? t('toolbar.copyPrompt'))}
			title={copyLabel ?? t('toolbar.copyPrompt')}
			disabled={disabled || !text}
			onclick={copy}
			>{#if copied}<Check size={16} />{:else}<Copy size={16} />{/if}</button
		>
		{#if spec}
			<button
				class="bu-action enhance"
				data-variant="quiet"
				type="button"
				aria-label={t(busy ? 'create.form.enhancing' : 'create.form.enhance')}
				title={cost}
				aria-describedby={funding ? fundingId : undefined}
				aria-busy={busy}
				disabled={enhanceOff}
				onclick={() => void enhance()}
			>
				{#if busy}<Ring size={16} />{:else}<WandSparkles size={16} />{/if}
			</button>
		{/if}
	</div>
	<span class="sr" aria-live="polite"
		>{copied || copiedReturned ? t('toolbar.copiedPrompt') : ''}</span
	>
</div>
<span class="sr" role="status"
	>{recovery && samePrompt(recovery) ? t('create.form.tooLong') : ''}</span
>
{#if recovery && samePrompt(recovery)}
	<div class="bu-notice recovery" data-size="compact" data-tone="warning">
		<p>{t('create.form.tooLong')}</p>
		<details class="disclosure">
			<summary><ChevronRight size={14} />{t('create.form.reviewEnhancement')}</summary>
			<div>
				<label>
					{t('create.form.returnedEnhancement')}
					<textarea
						class="bu-input"
						rows={4}
						readonly
						value={recovery.returned}
						bind:this={returnedArea}></textarea>
				</label>
				{#if typeof recovery.shortened === 'string'}
					<label>
						{t('create.form.shortenedEnhancement')}
						<textarea class="bu-input" rows={4} readonly value={recovery.shortened}></textarea>
					</label>
				{:else}
					<p>{t(recovery.shortened.key, recovery.shortened.vars)}</p>
				{/if}
				<button type="button" class="bu-action" data-variant="quiet" onclick={copyReturned}
					>{t(copiedReturned ? 'toolbar.copiedPrompt' : 'create.form.copyEnhancement')}</button
				>
			</div>
		</details>
		<div class="recovery-actions">
			{#if typeof recovery.shortened === 'string'}
				<button
					type="button"
					class="bu-action"
					data-variant="primary"
					disabled={disabled || busy}
					onclick={useShortened}>{t('create.form.useShortenedEnhancement')}</button
				>
			{/if}
			<button type="button" class="bu-action" data-variant="quiet" onclick={dismissRecovery}
				>{t('create.form.dismissEnhancement')}</button
			>
		</div>
	</div>
{/if}
{#if funding}<p class="muted small" id={fundingId}>{cost}. {t('tierNotice.usdFunding')}</p>{/if}

<style>
	.prompt-field {
		position: relative;
		display: grid;
		min-inline-size: 0;
	}
	/* The footer row lives inside the border, below the text: full-width lines, never a lane down the side. */
	.prompt-field > textarea {
		padding-block-end: 40px;
	}
	.prompt-actions {
		position: absolute;
		inset-block-end: 1px;
		inset-inline: 1px calc(1px + var(--gutter, 0px));
		display: flex;
		justify-content: flex-end;
		gap: 2px;
		padding: 2px 4px;
		background: var(--bu-field);
		border-radius: 0 0 var(--r-ctl) var(--r-ctl);
		pointer-events: none;
	}
	.prompt-actions button {
		pointer-events: auto;
		inline-size: 32px;
		block-size: 32px;
		min-block-size: 0;
		display: grid;
		place-items: center;
		padding: 0;
		color: var(--bu-muted);
	}
	.prompt-actions .enhance {
		color: var(--accent-text);
	}
	.prompt-actions button:disabled {
		color: var(--bu-muted);
		opacity: 0.5;
	}
	.recovery,
	.recovery label {
		display: grid;
		gap: 8px;
		min-inline-size: 0;
	}
	.recovery summary,
	.recovery button {
		min-block-size: 32px;
	}
	.recovery details button {
		align-self: start;
	}
	.recovery p {
		margin: 0;
	}
	.recovery textarea {
		inline-size: 100%;
		resize: vertical;
	}
	.recovery-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
	@media (pointer: coarse) {
		.recovery summary,
		.recovery button {
			min-block-size: 44px;
		}
		.prompt-field > textarea {
			padding-block-end: 52px;
		}
		.prompt-actions button {
			inline-size: 44px;
			block-size: 44px;
		}
	}
</style>
