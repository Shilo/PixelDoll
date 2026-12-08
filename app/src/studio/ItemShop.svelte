<script lang="ts">
	import { untrack } from 'svelte';
	import { t } from 'svelte-whisper/svelte';
	import DemoCopyRow from './DemoCopyRow.svelte';
	import { formDrafts, type NewLooksDraft } from './formDrafts.ts';
	import ItemDrafts from './ItemDrafts.svelte';
	import { itemVariationEligible } from './itemVariations.svelte.ts';
	import SlotPicker from './SlotPicker.svelte';
	import { categories, shownCategories } from './slots.ts';
	import { busySlots, doc, isDemo, store } from './state.svelte.ts';

	import type { TileSelection } from './tileSelection.svelte.ts';

	let {
		visible,
		edit,
		onedit,
		onkeep,
		keeping
	}: {
		visible: boolean;
		edit: TileSelection;
		onedit: (opener: HTMLElement | null) => void;
		onkeep: (ids: readonly string[]) => Promise<void>;
		keeping: boolean;
	} = $props();
	const savedForms = (formDrafts.newLooks ??= new Map());
	const projectId = doc.id; // Wardrobe keys this component by the current character.
	let form: NewLooksDraft = $state(
		savedForms.get(projectId) ?? {
			open: false,
			category: '',
			name: '',
			prompt: '',
			advanced: false,
			creating: false,
			referenceLoading: false
		}
	);
	untrack(() => savedForms.set(projectId, form));
	let drafts = $state<ReturnType<typeof ItemDrafts>>();
	export const headerState = () => drafts?.headerState();
	export const toggleCreate = (opener: HTMLButtonElement) => drafts?.toggleCreate(opener);
	export const shuffleLook = (withColors: boolean) => drafts?.shuffleLook(withColors);
	export const revealShuffledLook = (scroll: boolean) => drafts?.revealShuffledLook(scroll);
	export const takeOffLook = () => drafts?.takeOffLook();
	export const handleEscape = (event: KeyboardEvent) => drafts?.handleEscape(event);
	const manifest = $derived(store.project?.manifest);
	const slots = $derived(
		manifest ? categories(manifest).filter((slot) => itemVariationEligible(slot.key)) : []
	);
	const shown = $derived(manifest ? shownCategories(manifest, busySlots(manifest)) : []);
	const active = $derived(
		slots.find((slot) => slot.key === form.category) ??
			slots.find((slot) => slot.key === 'torso_inner') ??
			slots[0]
	);
</script>

<div class="shop" hidden={!visible} inert={!visible}>
	{#if isDemo()}
		<p>{t('itemDrafts.shopDemo')}</p>
		<DemoCopyRow id={doc.id} close={() => {}} menuItem={false} />
	{:else}
		<ItemDrafts
			bind:this={drafts}
			bind:form
			{visible}
			{edit}
			{onedit}
			{onkeep}
			{keeping}
			slot={active?.key ?? ''}
			label={active?.label ?? ''}
		>
			{#snippet categoryPicker()}
				{#if active}
					<SlotPicker
						{manifest}
						categories={slots}
						{shown}
						value={active.key}
						label={t('newItem.where')}
						onselect={(key) => (form.category = key)}
					/>
				{/if}
			{/snippet}
		</ItemDrafts>
	{/if}
</div>

<style>
	.shop {
		--wardrobe-art-size: 78px;
	}
	@media (max-height: 650px) and (orientation: portrait) {
		.shop {
			--wardrobe-art-size: 44px;
		}
	}
</style>
