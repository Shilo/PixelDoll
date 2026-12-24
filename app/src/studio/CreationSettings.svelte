<script lang="ts">
	import { formatNumber, t, type WhisperKey } from 'whisper-i18n/svelte';
	import {
		BODY_STEP,
		MODELS,
		PRESETS,
		autoFrame,
		bodyErrors,
		sizeErrors
	} from './characterConfig.ts';
	import {
		characterDraftWithDefaults,
		preferredMoveFrameCounts,
		saveCreationSettings,
		type CreationSection,
		type CreationSettings
	} from './creationSettings.ts';
	import { displayError } from '../lib/i18n.ts';
	import ModelPicker from './ModelPicker.svelte';
	import { characterPrices, PICKERS, type OptionPrice, type Picker } from './modelPickers.ts';
	import PromptSuggestionsEditor from './PromptSuggestionsEditor.svelte';
	import type { SuggestionListKey } from './promptSuggestionDefaults.ts';
	import { animalLabelKeys, slotProfileLabelKeys } from './slots.ts';
	import {
		creationSettingsRevision,
		currentCreationSettings,
		noteCreationSettings
	} from './settingsDefaults.svelte.ts';

	let { section }: { section: CreationSection } = $props();
	const character = $derived(currentCreationSettings('characters').values);
	const move = $derived(currentCreationSettings('moves').values);
	const stateChoices = $derived(currentCreationSettings('states').values);
	const itemChoices = $derived(currentCreationSettings('items').values);
	const status = $derived(currentCreationSettings(section));
	const valid = $derived(status.valid);
	let error = $state<string>();
	let errorRevision = $state(-1);
	const automaticFrame = $derived(autoFrame(character.body));
	const moveFrames = $derived(preferredMoveFrameCounts(move.model));
	// Settings has no job to price: the character defaults can be priced as drafted, other choices depend on the job.
	const varies = (picker: Picker) =>
		Object.fromEntries(
			PICKERS[picker].options.map((option): [string, OptionPrice] => [
				option.id,
				{ kind: 'varies' }
			])
		);
	const id = $props.id();
	const itemProfiles = (
		Object.keys(slotProfileLabelKeys) as (keyof typeof slotProfileLabelKeys)[]
	).filter((profile) => profile !== 'body');
	const animalCategories = Object.keys(animalLabelKeys) as (keyof typeof animalLabelKeys)[];
	let itemList = $state<SuggestionListKey>('item.head');
	let poseList = $state<SuggestionListKey>('state.pose');
	const listKey = $derived(
		{
			characters: 'character.look',
			moves: 'move',
			states: poseList,
			items: itemList
		}[section] as SuggestionListKey
	);

	function change<Section extends CreationSection>(
		scope: Section,
		update: Partial<CreationSettings[Section]>,
		input?: HTMLInputElement | HTMLSelectElement,
		previous?: string | number
	) {
		try {
			if (saveCreationSettings(localStorage, scope, update)) {
				error = undefined;
				noteCreationSettings();
				return;
			}
			if (scope === 'characters') {
				const next = { ...character, ...update };
				const [issue] =
					next.frame === 'auto'
						? bodyErrors(next.body, next.model)
						: sizeErrors(next.body, next.frame, next.model);
				const min = autoFrame(next.body);
				error =
					typeof next.frame === 'number' &&
					next.frame < min &&
					!bodyErrors(next.body, next.model).length
						? t('creationSettings.frameMinimum', { min })
						: issue
							? displayError(issue)
							: t('creationSettings.saveFailed');
			} else {
				error = t(
					scope === 'moves' ? 'creationSettings.incompatible' : 'creationSettings.saveFailed'
				);
			}
			noteCreationSettings();
		} catch {
			error = t('creationSettings.saveFailed');
		}
		errorRevision = creationSettingsRevision();
		if (input) input.value = String(previous);
	}
</script>

{#snippet field(name: string, label: WhisperKey, control: import('svelte').Snippet<[string]>)}
	<div class="preference" data-setting={name} tabindex="-1">
		<label for={`${id}-${name}`}>{t(label)}</label>
		{@render control(`${id}-${name}`)}
	</div>
{/snippet}

<p class="bu-muted note">{t('creationSettings.description')}</p>
{#if 'unavailable' in status}
	<p class="note" role="alert">{t('creationSettings.storageUnavailable')}</p>
{:else if !valid}
	<p class="note" role="alert">{t('creationSettings.readFailed')}</p>
{/if}
<fieldset disabled={!valid} aria-label={t('creationSettings.defaults')}>
	{#if section === 'characters'}
		{#snippet model(inputId: string)}
			<ModelPicker
				picker="character"
				id={inputId}
				value={character.model}
				prices={characterPrices(characterDraftWithDefaults(character))}
				alike
				onpick={(next) => change('characters', { model: next })}
			/>
		{/snippet}
		{#snippet clothing(inputId: string)}
			<select
				id={inputId}
				class="bu-select select"
				value={character.clothing}
				onchange={({ currentTarget }) =>
					change(
						'characters',
						{ clothing: currentTarget.value as CreationSettings['characters']['clothing'] },
						currentTarget,
						character.clothing
					)}
			>
				<option value="underwear">{t('create.form.underwear')}</option>
				<option value="none">{t('create.form.nothingWorn')}</option>
			</select>
		{/snippet}
		{#snippet body(inputId: string)}
			<input
				id={inputId}
				class="bu-input input"
				type="number"
				min={MODELS[character.model].body.min}
				max={MODELS[character.model].body.max}
				step={BODY_STEP}
				value={character.body}
				onchange={({ currentTarget }) =>
					change(
						'characters',
						{ body: currentTarget.valueAsNumber },
						currentTarget,
						character.body
					)}
			/>
		{/snippet}
		{#snippet frame(inputId: string)}
			<select
				id={inputId}
				class="bu-select select"
				value={character.frame === 'auto' ? 'auto' : 'custom'}
				onchange={({ currentTarget }) =>
					change(
						'characters',
						{ frame: currentTarget.value === 'auto' ? 'auto' : automaticFrame },
						currentTarget,
						character.frame === 'auto' ? 'auto' : 'custom'
					)}
			>
				<option value="auto"
					>{t('creationSettings.autoSize', { size: formatNumber(automaticFrame) })}</option
				>
				<option value="custom">{t('creationSettings.custom')}</option>
			</select>
		{/snippet}
		{#snippet frameSize(inputId: string)}
			<input
				id={inputId}
				class="bu-input input"
				type="number"
				min={automaticFrame}
				max="256"
				value={character.frame}
				onchange={({ currentTarget }) =>
					change(
						'characters',
						{ frame: currentTarget.valueAsNumber },
						currentTarget,
						character.frame
					)}
			/>
		{/snippet}
		{#snippet directions(inputId: string)}
			<select
				id={inputId}
				class="bu-select select"
				value={character.directions}
				onchange={({ currentTarget }) =>
					change(
						'characters',
						{ directions: currentTarget.value },
						currentTarget,
						character.directions
					)}
			>
				{#each PRESETS as option (option.id)}<option value={option.id}
						>{t(`create.form.presets.${option.id}` as WhisperKey)}</option
					>{/each}
			</select>
		{/snippet}
		{@render field('character-model', 'modelPicker.title', model)}
		{@render field('body-size', 'create.form.bodySize', body)}
		{@render field('frame-size', 'create.form.frameSize', frame)}
		{#if character.frame !== 'auto'}{@render field(
				'custom-frame',
				'generationDetails.settings.frame',
				frameSize
			)}{/if}
		{@render field('direction-presets', 'common.direction', directions)}
		{@render field('base-clothing', 'create.form.baseClothing', clothing)}
	{:else if section === 'moves'}
		{#snippet model(inputId: string)}
			<ModelPicker
				picker="move"
				id={inputId}
				value={move.model}
				prices={varies('move')}
				onpick={(next) => change('moves', { model: next })}
			/>
		{/snippet}
		{#snippet frames(inputId: string)}
			<select
				id={inputId}
				class="bu-select select"
				value={move.frames}
				onchange={({ currentTarget }) =>
					change(
						'moves',
						{ frames: currentTarget.value === 'auto' ? 'auto' : Number(currentTarget.value) },
						currentTarget,
						move.frames
					)}
			>
				<option value="auto">{t('creationSettings.automatic')}</option>
				{#each moveFrames as option (option)}<option value={option}>{formatNumber(option)}</option
					>{/each}
			</select>
		{/snippet}
		{#snippet itemDrawing(inputId: string)}
			<ModelPicker
				picker="itemMove"
				id={inputId}
				label={t('modelPicker.itemMoveSettingsTitle')}
				value={move.itemDrawing}
				prices={varies('itemMove')}
				onpick={(next) => change('moves', { itemDrawing: next })}
			/>
		{/snippet}
		{@render field('move-model', 'modelPicker.title', model)}
		{@render field('move-frames', 'moveSheet.frames', frames)}
		{#if move.frames === 'auto'}
			<p class="bu-muted note">{t('creationSettings.automaticFramesHelp')}</p>
		{:else if move.model === 'v3'}
			<p class="bu-muted note">{t('creationSettings.framesHelp')}</p>
		{/if}
		{@render field('item-drawing', 'modelPicker.itemMoveSettingsTitle', itemDrawing)}
		<p class="bu-muted note">{t('modelPicker.itemMoveNote')}</p>
	{:else if section === 'states'}
		{#snippet model(inputId: string)}
			<ModelPicker
				picker="state"
				id={inputId}
				value={stateChoices.model}
				prices={varies('state')}
				onpick={(next) => change('states', { model: next })}
			/>
		{/snippet}
		{@render field('state-model', 'modelPicker.title', model)}
	{:else if section === 'items'}
		{#snippet model(inputId: string)}
			<ModelPicker
				picker="itemStanding"
				id={inputId}
				value={itemChoices.model}
				prices={varies('itemStanding')}
				onpick={(next) => change('items', { model: next })}
			/>
		{/snippet}
		{@render field('item-model', 'modelPicker.title', model)}
	{/if}
</fieldset>
{#if error && valid && errorRevision === creationSettingsRevision()}<p class="note" role="alert">
		{error}
	</p>{/if}

{#snippet profileSelect(fieldId: string)}
	<select id={fieldId} class="bu-select select" bind:value={itemList}>
		{#each itemProfiles as profile (profile)}
			<option value="item.{profile}">{t(slotProfileLabelKeys[profile])}</option>
		{/each}
		<optgroup label={t('create.form.bodyType.fourLegged')}>
			{#each animalCategories as category (category)}
				<!-- The closed control shows no group, and a person has a Head list too. -->
				<option value="animal.{category}"
					>{t(animalLabelKeys[category])} · {t('create.form.bodyType.fourLegged')}</option
				>
			{/each}
		</optgroup>
	</select>
{/snippet}

{#snippet bodySelect(fieldId: string)}
	<select id={fieldId} class="bu-select select" bind:value={poseList}>
		<option value="state.pose">{t('create.form.bodyType.humanoid')}</option>
		<option value="state.animalPose">{t('create.form.bodyType.fourLegged')}</option>
	</select>
{/snippet}

{#if section === 'items'}
	{@render field('suggestion-profile', 'wardrobe.slot', profileSelect)}
{:else if section === 'states'}
	{@render field('suggestion-body', 'create.form.bodyType.label', bodySelect)}
{/if}
{#key listKey}
	<PromptSuggestionsEditor {listKey} />
{/key}

<style>
	.note {
		margin: 0;
	}
	fieldset {
		display: grid;
		margin: 0;
		padding: 0;
		border: 0;
		min-inline-size: 0;
	}
	fieldset > .note {
		margin-block-start: 8px;
	}
	.preference {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 50%);
		align-items: center;
		gap: 12px;
		min-block-size: 48px;
		padding-block: 4px;
	}
	/* These name two things, a model and its use or an item list and its body, so they take the whole row under the label. */
	.preference:is(:has(:global(.model-trigger)), [data-setting='suggestion-profile']) {
		grid-template-columns: minmax(0, 1fr);
		gap: 4px;
	}
	.preference :is(input, select) {
		inline-size: 100%;
		min-inline-size: 0;
	}
	@media (max-width: 380px) {
		.preference {
			grid-template-columns: minmax(0, 1fr);
			gap: 4px;
		}
	}
</style>
