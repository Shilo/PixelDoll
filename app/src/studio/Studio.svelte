<script lang="ts">
	import { ownTabTitle, trackTabGuidance } from './tabGuidance.svelte.ts';
	import { errorMessage, message } from '../lib/message.ts';
	import { studioHooks } from '../lib/sync/connection.ts';
	import { t } from 'whisper-i18n/svelte';
	import './studio.css';
	// Riders draw the characters they link as mounts (Rig.mount).
	import './mountLink.svelte.ts';
	import './share.css';
	import './experience/theme.css';
	import './experience/layout.css';
	import './experience/hoverActions.css';
	import { ARROW_GROUPS, rememberActivation } from './experience/focus.ts';
	import {
		closeSettings,
		closeSettingsAccount,
		closeSettingsActivity,
		closeSettingsCost,
		closeSettingsExport,
		isSettingsShortcut,
		openSettings,
		settingsNavigation
	} from './settingsNavigation.svelte.ts';
	import { alertOnTop, alertOpen, sheetBrowserBack } from './sheetExit.ts';
	import { localDeveloperToolsEnabled } from './developerMode.svelte.ts';
	import Experience from './experience/Experience.svelte';
	import { activeItemVariationComparison } from './itemVariations.svelte.ts';
	import { onMount, untrack } from 'svelte';
	import { app, refreshBalance } from '../lib/app.svelte.ts';
	import { queue, setPostAdmission } from '../lib/pixellab/queue.ts';
	import Lazy from './Lazy.svelte';
	import {
		readDestination,
		rememberDestination,
		replaceDestination
	} from './startupDestination.ts';
	import { closeUnifiedEditor, unifiedEditorLaunch } from './unifiedEditorLaunch.svelte.ts';
	import { closeDrawing, drawing, takeCharacterImport } from './drawing.svelte.ts';
	import RenameSheet from './RenameSheet.svelte';
	import DeleteSheet from './DeleteSheet.svelte';
	import DirectionsSheet from './DirectionsSheet.svelte';
	import { moveDirs } from '../lib/dress/dress.ts';
	import { workspaceCopy } from '../lib/store/workspace-mode.ts';
	import { expectAppTraversal } from '../lib/startup-update.ts';
	import {
		characters,
		creatingCharacter,
		customize,
		experience
	} from './experience/state.svelte.ts';
	import { installTrail } from './trail.svelte.ts';
	import {
		ui,
		doc,
		DEMO,
		store,
		view,
		gens,
		genOf,
		moving,
		creates,
		createPresentation,
		reviewFailedCreate,
		settingUp,
		initUi,
		watchSize,
		openCreator,
		claimFirstVisit,
		generationPending,
		refreshProjects,
		openProject,
		openingProjectId,
		lastProject,
		loadGens,
		toast,
		resumeCreate,
		resumeMove,
		resumeSetup,
		startupResumed,
		startupFailed,
		prefetchFlows,
		clearPendingConnection,
		cancelWaitingForTab,
		undo,
		redo,
		stepPreviewFrame,
		leaveCreation,
		openNewCharacter
	} from './state.svelte.ts';
	import { Notice } from '@shilo/bronze-ui/svelte';
	import { lazy } from '../lib/lazy.ts';
	import { loadExportBuild } from './download.svelte.ts';
	import { loadMountExport } from './mountExportPair.ts';
	import { WifiOff } from './icons.ts';
	import Toast from './Toast.svelte';
	import {
		canRemindAboutCloudSync,
		followingFinishedWork,
		noteFinishedWork,
		noteStoredAtStartup,
		noteStoredResults
	} from './cloudSyncReminder.svelte.ts';
	import { newestUnsyncedLook, unkeptResults } from '../lib/store/local-work.ts';
	import { all as storedRecords, projectWrites } from '../lib/store/db.ts';
	import { showCloudSignInRecovery } from './cloudSyncAttention.svelte.ts';
	import ReportDialog from './ReportDialog.svelte';
	import StorageRiskDialog from './StorageRiskDialog.svelte';
	import {
		admitPost,
		browserForgetsLibrary,
		requestWaitingForRiskAnswer
	} from './storageRisk.svelte.ts';
	import { reportDialog } from './report.svelte.ts';
	import { stateRuns } from './stateJobs.svelte.ts';
	import { unseenWork, watchUnseenWork } from './workResults.svelte.ts';
	setPostAdmission(admitPost);
	import { pendingGitHubExport } from './githubExportResume.ts';
	import PwaRuntime from './PwaRuntime.svelte';
	import { isDesktop, studioPwaAvailable } from '../lib/renderer.ts';
	import { offerReleaseNews, releaseNews, startReleaseNews } from './releaseNews.svelte.ts';
	import TipsHost from './tips/TipsHost.svelte';
	import { cacheImageEditorForOffline, prepareImageEditorImport } from '../lib/pwa.ts';

	let { connection }: { connection: Promise<void> } = $props();
	// Actions wait for saved work to open, not for characters to load: a slow or stalled character read must not lock the
	// header, whose update control is the way to recover.
	let connected = $state(false);

	let imageEditorLoaded = false;

	// On-demand parts, out of the startup bundle.
	const parts = {
		connect: () => import('./ConnectSheet.svelte'),
		importItems: () => import('./ImportItemsSheet.svelte'),
		finishLook: () => import('./FinishLookSheet.svelte'),
		export: () => import('./ExportSheet.svelte'),
		settings: () => import('./SettingsSheet.svelte'),
		activity: () => import('./ActivitySheet.svelte'),
		move: () => import('./MoveSheet.svelte'),
		moveReview: () => import('./MoveReviewSheet.svelte'),
		itemGeneration: () => import('./ItemGenerationSheet.svelte'),
		importMoves: () => import('./ImportMovesSheet.svelte'),
		// The creation screens' panels (Experience.svelte), not sheets.
		newState: () => import('./creation/NewState.svelte'),
		newItem: () => import('./creation/NewItem.svelte'),
		newLooks: () => import('./creation/NewLooks.svelte'),
		newMove: () => import('./creation/NewMove.svelte'),
		newCharacter: () => import('./creation/NewCharacter.svelte'),
		stateReview: () => import('./StateReviewSheet.svelte'),
		appearance: () => import('./AppearanceSheet.svelte'),
		releaseNews: () => import('./ReleaseNewsSheet.svelte'),
		importZip: () => import('./ImportSheet.svelte'),
		importPixelLab: () => import('./ImportSheet.svelte'),
		setup: () => import('./SetupSheet.svelte'),
		item: () => import('./ItemPane.svelte'),
		notes: () => import('./StageNote.svelte'),
		gen: () => import('./GenCard.svelte'),
		details: () => import('./CharacterWindow.svelte'),
		clip: () => import('./ClipWindow.svelte'),
		slots: () => import('./SlotsSheet.svelte'),
		frames: () => import('./FramesSheet.svelte'),
		adjustFrame: () => import('./AdjustFrameSheet.svelte'),
		cost: () => import('./CostSheet.svelte'),
		workspace: () => import('./WorkspaceSheet.svelte'),
		projectFolder: () => import('./ProjectFolderAuto.svelte')
	};

	const editorOpen = () => !!unifiedEditorLaunch.intent || !!drawing.request;
	// A drawn character is handed to the character import it opened. Leaving that sheet before it took the files drops them,
	// so a later From file never opens on them.
	$effect(() => {
		if (ui.sheet !== 'importZip') takeCharacterImport();
	});

	// Studio prefetches the sheets above. The Pixiful editors wait for an edit or drawing request.
	async function loadEditor<T>(load: () => Promise<T>) {
		if (!imageEditorLoaded) await prepareImageEditorImport();
		const editor = await load();
		imageEditorLoaded = true;
		cacheImageEditorForOffline();
		return editor;
	}
	const loadImageEditor = () => loadEditor(() => import('./UnifiedImageEditor.svelte'));
	const loadDrawingEditor = () => loadEditor(() => import('./DrawingEditor.svelte'));

	$effect(() => {
		if (ui.sheet === 'gen' && (!genOf(ui.selected) || genOf(ui.selected)?.phase === 'running'))
			ui.sheet = null;
	});
	$effect(() => {
		if (!workspaceCopy || !generationPending()) return;
		const warn = (event: BeforeUnloadEvent) => event.preventDefault();
		window.addEventListener('beforeunload', warn);
		return () => window.removeEventListener('beforeunload', warn);
	});

	let backingUp = $state(false);
	let cloudReminderReady = $state(false);
	const cloudReminder = $derived(
		cloudReminderReady &&
			!doc.loading &&
			experience.screen !== 'creation' &&
			(experience.screen === 'characters' || experience.mode === 'preview') &&
			// After a restart erased the library there is nothing saved left, which is when the warning matters most.
			(browserForgetsLibrary() ||
				store.projects.some((project) => !project.demo && !project.dev)) &&
			canRemindAboutCloudSync()
	);

	// once on mount (an $effect would re-run on every state it reads, e.g. the theme)
	onMount(() => {
		document.documentElement.dataset.app = 'studio';
		if (import.meta.env.DEV)
			(window as unknown as { __studio: unknown }).__studio = {
				ui,
				doc,
				store,
				gens,
				creates,
				createPresentation,
				reviewFailedCreate,
				loadGens
			};
		const previousSignInUnfinished = studioHooks.signInUnfinished;
		studioHooks.signInUnfinished = (reason) => {
			showCloudSignInRecovery(reason);
			openSettings('cloud', 'cloud-sync');
		};
		const previousReturnToDesktop = studioHooks.returnToDesktop;
		studioHooks.returnToDesktop = (link) => {
			// The browser asks before opening the app, so the notice keeps the way back if the user dismisses that.
			const open = () => location.assign(link);
			toast(message('cloudSync.returnToDesktop'), {
				duration: 0,
				action: open,
				actionLabel: message('cloudSync.openDesktop')
			});
			open();
		};
		const previousDropboxSignInFailed = studioHooks.dropboxSignInFailed;
		studioHooks.dropboxSignInFailed = () => openSettings('cloud', 'cloud-sync');
		const stopWatchingSize = watchSize();
		let mounted = true;
		let disconnect = () => {};
		void (async () => {
			// bootstrap explains a failed connection and takes this component down.
			if (
				!(await connection.then(
					() => mounted,
					() => false
				))
			)
				return;
			const off = initUi();
			const stopTabGuidance = trackTabGuidance();
			const stopTrail = installTrail();
			const stopReleaseNews = !workspaceCopy ? startReleaseNews(claimFirstVisit()) : undefined;
			disconnect = () => {
				stopReleaseNews?.();
				stopTabGuidance?.();
				off();
				stopTrail();
			};
			connected = true;
			if (browserForgetsLibrary()) void readStoredResults().then(noteStoredAtStartup);
			// Back may have left the destination while saved work opened. A creation screen over it still stands on it.
			const returning = overStudio() ? returningProject : '';
			if (returning) await restoreCharacter(returning);
			else restoringCharacter = false;
			const listed = await refreshProjects();
			// Back from a GitHub sign-in that Export started: reopen Export for the same character.
			const githubExport = workspaceCopy ? undefined : pendingGitHubExport();
			if (githubExport && store.projects.some((p) => p.id === githubExport.character)) {
				if (doc.id !== githubExport.character || experience.screen !== 'studio' || doc.error)
					await restoreCharacter(githubExport.character);
				if (doc.id === githubExport.character) ui.sheet = 'export';
			}
			// A character picked from the list before any has opened stays the choice.
			if (!doc.id && !openingProjectId() && !restoringCharacter) {
				const initial = lastProject();
				const project = store.projects.find((p) => p.id === initial);
				const fallback =
					initial === returning ||
					(!project && (listed || workspaceCopy)) ||
					(project?.dev && !localDeveloperToolsEnabled());
				const selected = !fallback
					? initial
					: returning === DEMO
						? (store.projects.find((p) => !p.demo && !p.dev)?.id ?? DEMO)
						: DEMO;
				if (selected !== returning) await openProject(selected);
			}
			if (workspaceCopy) {
				ui.playing = false;
				return;
			}
			// A failed read keeps item work stopped (startItem and Clear finished wait for it); create and moves still resume.
			await loadGens().catch((e: Error) => {
				console.error('drafts', e);
				toast(message('state.savedItemDraftsCouldNotBeRead', { reason: e.message }), {
					tone: 'danger'
				});
			});
			try {
				await resumeCreate();
				settleCreator();
				await resumeMove();
				await resumeSetup();
			} catch (e) {
				// The resumes read the same saved characters, so with the list unreadable they fail for the reason already shown.
				if (listed) throw e;
				console.error('resume', e);
			}
			// An unreadable character list means saved work did not load; the update controls offer recovery. refreshProjects
			// already said so.
			if (!listed)
				return startupFailed(new Error('Your saved characters could not be read.'), true);
			startupResumed();
			void lazy(() => import('./stowLook.svelte.ts'))
				.then(({ recoverStowedLooks }) => recoverStowedLooks())
				.catch((error: unknown) => toast(errorMessage(error), { tone: 'danger', error }));
			cloudReminderReady = true;
			// Once startup is done, fetch the on-demand code so it keeps working if the connection drops or a deploy replaces its
			// files. Production only: the dev server would transform every module on each page load. lazy() logs failures.
			if (import.meta.env.PROD)
				void Promise.allSettled([
					...Object.values(parts).map((load) => lazy<unknown>(load)),
					prefetchFlows(),
					loadExportBuild(),
					loadMountExport()
				]);
		})()
			.catch(startupFailed)
			.finally(() => {
				if (mounted) settleCreator();
			});
		return () => {
			mounted = false;
			stopWatchingSize();
			disconnect();
			studioHooks.signInUnfinished = previousSignInUnfinished;
			studioHooks.dropboxSignInFailed = previousDropboxSignInFailed;
			studioHooks.returnToDesktop = previousReturnToDesktop;
			delete document.documentElement.dataset.app;
		};
	});

	$effect(() => (!workspaceCopy && connected ? offerReleaseNews() : undefined));
	$effect(() => {
		if (ui.releaseOverlay && releaseNews.blocked) releaseNews.close();
	});

	// one playback clock for every visible sprite (D1 §3.6 rule 5)
	$effect(() => {
		const a = view.anim;
		if (!a || !ui.playing || editorOpen() || activeItemVariationComparison()) return;
		const t = setTimeout(() => ui.frame++, a.frames[ui.frame % a.frames.length].ms);
		return () => clearTimeout(t);
	});

	/** The Studio shows, or a creation screen stands over it: New character opened from Characters stands over Characters,
	 *  every other creation screen over the Studio. */
	const overStudio = () =>
		experience.screen === 'studio' ||
		(experience.screen === 'creation' &&
			(experience.creation?.flow !== 'character' || experience.creation.returnTo === 'studio'));
	/** History levels: the Studio over Characters, a creation screen over the screen it opened from, a sheet on top. */
	type ViewEntry = { studio: boolean; creation?: boolean; sheet: boolean };
	// History belongs to the tab and survives a reload. The character ID is a hint until the library can open it.
	const savedView = workspaceCopy ? null : history.state;
	const hasSavedView =
		typeof savedView?.historySession === 'string' &&
		typeof savedView.viewEntry?.studio === 'boolean' &&
		typeof savedView.viewEntry.sheet === 'boolean';
	// A refresh returns to this tab's own view. A new tab or launch has none and opens where PixelDoll was last used.
	const destination = hasSavedView
		? {
				project:
					savedView.viewEntry.studio && typeof savedView.projectId === 'string'
						? (savedView.projectId as string)
						: '',
				creator:
					savedView.viewEntry.creation && typeof savedView.creator === 'string'
						? (savedView.creator as string)
						: undefined
			}
		: readDestination();
	const returningProject = destination.project;
	let restoringCharacter = $state(!!returningProject);
	// The character Customize shows or is opening, so leaving or closing a sheet counts before it has loaded.
	let restoringProject = $state(returningProject);
	const openProjectId = () => (restoringCharacter ? restoringProject : doc.id);
	if (returningProject) customize();
	// New character opens at once; its attempt shows when startup has read it.
	let restoringCreator = $state(!!destination.creator);
	const openedInCreator = destination.creator !== undefined;
	if (openedInCreator) {
		openNewCharacter();
		createPresentation.id = destination.creator!;
	}
	const currentScreen = () => ({
		project: overStudio() ? openProjectId() : '',
		creator: openCreator()
	});
	// The next new tab or launch opens on the screen the person last moved to. Arriving writes nothing: it must not replace
	// another tab's newer move.
	let remembered = JSON.stringify(destination);
	/** The remembered screen cannot be shown: the next launch opens on the one shown instead. */
	function giveWay(certain = true) {
		const next = currentScreen();
		if (!workspaceCopy && certain) replaceDestination(remembered, next);
		remembered = JSON.stringify(next);
	}
	/** An attempt that is not here to show (finished, or running in another tab) gives way to the screen behind it: an
	 *  empty form would read as lost work. */
	function settleCreator() {
		if (!restoringCreator) return;
		restoringCreator = false;
		const id = createPresentation.id;
		if (creatingCharacter() && id && !creates.some((run) => run.id === id)) {
			leaveCreation();
			// A following tab does not read attempts, so it cannot tell that one is gone.
			giveWay(queue.role !== 'follower');
		}
	}
	const historySession = hasSavedView ? savedView.historySession : crypto.randomUUID();
	const charactersEntry: ViewEntry = { studio: false, sheet: false };
	let viewEntry: ViewEntry =
		hasSavedView && (!savedView.viewEntry.studio || returningProject)
			? savedView.viewEntry
			: charactersEntry;
	let returningToView = false;
	let imageEditorEntry = false;
	// History entries can outlive a reload, including entries created before the editor was renamed.
	const imageEditorHistoryKey = 'frameEditor';
	let restoreRequest = 0;
	// The storage warning counts too, as does any alert over a creation screen: Back answers it and must not leave the screen.
	const sheetOpen = () =>
		!!ui.sheet ||
		ui.artPicker ||
		ui.settingsOverlay ||
		ui.releaseOverlay ||
		requestWaitingForRiskAnswer() ||
		(experience.screen === 'creation' && alertOpen());
	const historyView = () => ({
		historySession,
		viewEntry,
		projectId: viewEntry.studio && !workspaceCopy ? openProjectId() || returningProject : '',
		creator: viewEntry.creation && !workspaceCopy ? openCreator() : undefined
	});
	if (!hasSavedView && !workspaceCopy) {
		history.replaceState(historyView(), '');
		// The screens a launch opens over Characters get the entries that reaching them by hand would have made, so Back
		// steps through them instead of leaving. Before the first click or key, a browser may still skip them.
		if (returningProject) {
			viewEntry = { studio: true, sheet: false };
			history.pushState(historyView(), '');
		}
		if (openedInCreator) {
			viewEntry = { studio: !!returningProject, creation: true, sheet: false };
			history.pushState(historyView(), '');
		}
	}

	function returnToCharacters() {
		characters();
		giveWay();
		viewEntry = charactersEntry;
		history.replaceState(historyView(), '');
	}

	async function restoreCharacter(id: string) {
		const request = ++restoreRequest;
		if (!overStudio()) customize();
		restoringProject = id;
		restoringCharacter = true;
		try {
			await openProject(id, { restore: true });
		} finally {
			if (request === restoreRequest) {
				if (viewEntry.studio && (doc.id !== id || doc.error)) returnToCharacters();
				restoringCharacter = false;
			}
		}
	}

	function syncViewHistory() {
		const creation = experience.screen === 'creation';
		const studio = overStudio();
		const sheet = sheetOpen();
		const imageEditor = editorOpen();
		// Read before any early return: the effect tracks only what its last run read, and a character opened after a sheet
		// closed must still reach the entry a refresh reopens.
		const id = openProjectId();
		const creator = openCreator();
		if (returningToView) return;
		if (imageEditorEntry) {
			if (!imageEditor) {
				imageEditorEntry = false;
				returningToView = true;
				expectAppTraversal();
				history.back();
			}
			return;
		}
		if (studio && !viewEntry.studio && viewEntry.sheet && !viewEntry.creation) {
			// Only a sheet directly on Characters can become Customize. An import over New
			// character must pop both levels below before Studio pushes its own entry.
			viewEntry = { studio: true, sheet: false };
			history.replaceState(historyView(), '');
		}
		const leavingStudio = viewEntry.studio && !studio;
		// A reload restores the Studio, so the creation entry it leaves behind is stepped back over too.
		const leavingCreation = !!viewEntry.creation && !creation;
		if (leavingStudio || leavingCreation || (viewEntry.sheet && !sheet)) {
			returningToView = true;
			expectAppTraversal();
			history.go(-Number(leavingStudio) - Number(leavingCreation) - Number(viewEntry.sheet));
			return;
		}
		if (studio && !viewEntry.studio) {
			viewEntry = { studio: true, sheet: false };
			history.pushState(historyView(), '');
		}
		if (creation && !viewEntry.creation) {
			viewEntry = { studio, creation: true, sheet: false };
			history.pushState(historyView(), '');
		}
		if (sheet && !viewEntry.sheet) {
			viewEntry = { studio, creation, sheet: true };
			history.pushState(historyView(), '');
		}
		if (
			!workspaceCopy &&
			((studio && id !== history.state?.projectId) ||
				(viewEntry.creation && creator !== history.state?.creator))
		)
			history.replaceState(historyView(), '');
		if (imageEditor) {
			imageEditorEntry = true;
			history.pushState({ ...historyView(), [imageEditorHistoryKey]: true }, '');
		}
	}
	$effect(syncViewHistory);
	$effect(() => {
		if (workspaceCopy || (experience.screen === 'studio' && !openProjectId())) return;
		const next = currentScreen();
		const value = JSON.stringify(next);
		if (value === remembered) return;
		remembered = value;
		rememberDestination(next);
	});
	// Closing Connect cancels its spending action, also when the sheet closes before its code loaded (ConnectSheet never mounted).
	$effect(() => {
		if (ui.sheet !== 'connect') {
			clearPendingConnection();
			settingsNavigation.accountOpen = false;
		}
	});
	// Leaving Activity by any route (Done, Back, another sheet) cancels a click waiting there for the other tab. Before
	// Activity opens, the click waits quietly for an idle tab to hand over the jobs.
	let sheetBefore: typeof ui.sheet = null;
	$effect(() => {
		const sheet = ui.sheet;
		if (sheetBefore === 'activity' && sheet !== 'activity') cancelWaitingForTab();
		if (sheet !== 'activity') settingsNavigation.activityOpen = false;
		if (sheet !== 'cost') settingsNavigation.costOpen = false;
		// A tool (or Rename, Move to Trash) returns to the window it was opened from only while it, or that window, is open.
		const returnsTo = {
			details: ['details', 'adjustFrame', 'directions', 'cost', 'rename', 'delete'],
			clip: ['clip', 'frames', 'move', 'itemGeneration', 'rename']
		} as const;
		if (ui.returnTo && !(returnsTo[ui.returnTo] as readonly string[]).includes(sheet ?? ''))
			ui.returnTo = null;
		if (sheet !== 'export' && !(sheet === 'settings' && settingsNavigation.fromExport))
			settingsNavigation.exportOpen = false;
		sheetBefore = sheet;
	});
	function backThroughSheet() {
		// An atomic local save/publish has the same disabled-close rule for browser Back as for its X and Escape.
		if (ui.sheetBusy && !ui.settingsOverlay && !ui.releaseOverlay && !alertOnTop()) return;
		// An open menu or picker answers Back first, as Escape does, before the sheet behind it.
		const popup = [...document.querySelectorAll<HTMLElement>('[popover]:popover-open')]
			.filter((element) => element.getAttribute('popover') !== 'manual')
			.at(-1);
		if (popup) {
			popup.hidePopover();
			return;
		}
		// Otherwise Back takes the sheet's own Back (an inner pane) or its close request, which may ask first.
		// A sheet still loading (lazy) has not claimed its exits yet: a Settings child still steps back to Settings.
		if (ui.releaseOverlay && !document.querySelector('dialog.release-news-sheet:modal'))
			releaseNews.close();
		else if (ui.settingsOverlay && !document.querySelector('dialog.settings-sheet:modal'))
			closeSettings();
		else if (
			!sheetBrowserBack() &&
			!(
				closeSettingsAccount() ||
				closeSettingsActivity() ||
				closeSettingsCost() ||
				closeSettingsExport()
			)
		)
			ui.sheet = null;
	}

	function onpop(event: PopStateEvent) {
		if (
			!imageEditorEntry &&
			!editorOpen() &&
			event.state?.historySession === historySession &&
			event.state[imageEditorHistoryKey] === true
		) {
			// A closed local editor cannot be restored by Forward. Return to its invoking view.
			returningToView = true;
			expectAppTraversal();
			history.back();
			return;
		}
		if (imageEditorEntry && editorOpen() && event.state?.[imageEditorHistoryKey] !== true) {
			imageEditorEntry = false;
			if (document.querySelector('dialog:is(.unified-image-editor, .drawing-editor):modal'))
				sheetBrowserBack();
			else if (drawing.request) closeDrawing(false);
			else closeUnifiedEditor();
			syncViewHistory();
			return;
		}
		const wasSheet = viewEntry.sheet;
		const entry = event.state?.historySession === historySession ? event.state : null;
		viewEntry = entry?.viewEntry ?? charactersEntry;
		if (returningToView) {
			// App controls already chose the next view. A second change may have happened during the traversal.
			returningToView = false;
		} else {
			if (wasSheet && !viewEntry.sheet && sheetOpen()) backThroughSheet();
			if (!sheetOpen()) {
				// Back from a creation screen takes the same exit as its Back button; Back from a sheet over it stays there. A
				// creation screen cannot come back by Forward: its entry is stepped back over (syncViewHistory).
				if (experience.screen === 'creation') {
					if (!viewEntry.creation) leaveCreation();
				} else if (!viewEntry.studio) characters();
				// Back from a sheet stays on the open character: the entry below may predate a switch made in the sheet.
				else if (!wasSheet && entry.projectId && (entry.projectId !== doc.id || doc.error))
					void restoreCharacter(entry.projectId);
				else experience.screen = 'studio';
			}
		}
		syncViewHistory();
	}

	// balance after every settled job (like TopBar)
	const settled = $derived($queue.counts.done + $queue.counts.failed);
	let observedFinished = new Set<string>();
	$effect(() => {
		if (!connected) return;
		void settled;
		// One balance read may serve several jobs that finished together. Link it to all their peeks.
		const fresh = untrack(() => {
			const finished = $queue.jobs.filter(
				(job) => job.state === 'done' || job.state === 'failed' || job.state === 'lost'
			);
			const added = finished.filter((job) => !observedFinished.has(job.id));
			observedFinished = new Set(finished.map((job) => job.id));
			return added;
		});
		untrack(() =>
			refreshBalance({
				background: true,
				label: 'Update account balance',
				relatedQueueIds: fresh.map((job) => job.id),
				relatedScopes: [
					...new Set(fresh.flatMap((job) => (job.activityScope ? [job.activityScope] : [])))
				]
			})
		);
	});
	// Where a restart may erase work, the storage warning comes back once PixelLab work that finished on this visit has
	// settled, and follows whether its results are still waiting to be kept (cloudSyncReminder.svelte.ts).
	const openedAt = Date.now();
	const finishedSeen = new Set<string>();
	const readStoredResults = () =>
		storedRecords('projects').then(
			(records) => ({ unkept: unkeptResults(records), looksAt: newestUnsyncedLook(records) }),
			(error: unknown) => {
				// Unknown counts as unkept: the warning then asks to keep results that may already be kept, never the reverse.
				console.warn('PixelDoll could not check for results waiting to be kept.', error);
				return { unkept: true, looksAt: Date.now() };
			}
		);
	$effect(() => {
		if (!browserForgetsLibrary()) return;
		const { jobs, counts } = $queue;
		if (counts.pending || counts.running) return;
		// Work that finished before this page opened belongs to an earlier visit.
		const fresh = jobs.filter(
			(job) =>
				job.method === 'POST' &&
				job.state === 'done' &&
				(job.finishedAt ?? -Infinity) >= openedAt &&
				!finishedSeen.has(job.id)
		);
		if (!fresh.length) return;
		for (const job of fresh) finishedSeen.add(job.id);
		void readStoredResults().then(noteFinishedWork);
	});
	// One reread at a time, plus one more for writes made while it ran, so a burst of saves reads the store twice at most.
	let rereading: Promise<void> | undefined;
	let rereadAgain = false;
	const reread = (): void => {
		if (!followingFinishedWork()) return;
		if (rereading) {
			rereadAgain = true;
			return;
		}
		rereading = readStoredResults()
			.then(noteStoredResults)
			.finally(() => {
				rereading = undefined;
				if (rereadAgain) {
					rereadAgain = false;
					reread();
				}
			});
	};
	$effect(() => {
		projectWrites.addEventListener('write', reread);
		return () => projectWrites.removeEventListener('write', reread);
	});
	// the page title shows running work
	const running = $derived(
		gens.filter((g) => g.phase === 'running').length +
			creates.filter((run) => run.running && !run.error).length +
			(settingUp.spec && !settingUp.done && !settingUp.error ? 1 : 0) +
			// A stopped move holds the ones behind it, so none of them runs.
			(moving.spec && !moving.done && !moving.error && !moving.repairReview
				? 1 + moving.queued.length
				: 0) +
			Object.values(stateRuns).filter((run) => !run.error).length
	);
	$effect(() => {
		const title = running ? `${ownTabTitle()} [${running}]` : ownTabTitle();
		const result = unseenWork();
		document.title = workspaceCopy
			? t('studio.workspaceCopyTabTitle')
			: result
				? `${result} · ${title}`
				: title;
	});
	$effect(watchUnseenWork);

	function onkey(e: KeyboardEvent) {
		if (!connected || editorOpen()) return;
		// Like other apps, the settings shortcut works from anywhere, including text fields and other sheets.
		if (isSettingsShortcut(e)) {
			e.preventDefault();
			if (ui.sheet !== 'settings' && !ui.settingsOverlay) openSettings();
			return;
		}
		const t = e.target as HTMLElement;
		// T2: arrow keys (Home/End) move between the options of a segmented control, tab list, radio group or a [data-arrows]
		// rail (selection follows focus, WAI-ARIA) and between the rows of a menu (focus only)
		const group = t.closest?.(ARROW_GROUPS);
		if (group && /^(Arrow(Left|Right|Up|Down)|Home|End)$/.test(e.key)) {
			const menu = group.getAttribute('role') === 'menu';
			const all = [...group.querySelectorAll<HTMLElement>(menu ? '.row' : 'button')].filter(
				(o) => !(o as HTMLButtonElement).disabled && o.getClientRects().length
			);
			// aria-disabled options stay focusable by Tab with their reason. Arrows that select skip them (from one, they step
			// to its nearest enabled neighbor); a menu's arrows only move focus, so its unavailable rows stay in the sequence
			// and their reason is reachable, as in every menu (experience/focus.ts: navigateMenu).
			const opts = menu ? all : all.filter((o) => o.getAttribute('aria-disabled') !== 'true');
			const at = all.indexOf(t);
			if (at < 0 || !opts.length) return;
			e.preventDefault();
			const before = opts.filter((o) => all.indexOf(o) < at).length,
				enabled = opts.includes(t);
			const n =
				e.key === 'Home'
					? 0
					: e.key === 'End'
						? opts.length - 1
						: (before + (/Right|Down/.test(e.key) ? (enabled ? 1 : 0) : -1) + opts.length) %
							opts.length;
			opts[n].focus();
			if (!menu && opts[n].getAttribute('aria-haspopup') !== 'dialog') opts[n].click();
			return;
		}
		if (
			ui.settingsOverlay ||
			ui.releaseOverlay ||
			ui.artPicker ||
			(ui.sheet && ui.sheet !== 'inspect') ||
			// A creation screen has no Undo, Redo or Inspect.
			experience.screen === 'creation' ||
			t.closest('input, textarea, select, [contenteditable], .image-viewer')
		)
			return;
		const mod = e.ctrlKey || e.metaKey;
		const m = store.project?.manifest;
		if (mod && e.key.toLowerCase() === 'z') {
			e.preventDefault();
			if (e.shiftKey) redo();
			else undo();
			return;
		}
		if (mod && e.key.toLowerCase() === 'y') {
			e.preventDefault();
			redo();
			return;
		}
		if (mod && e.altKey && e.key.toLowerCase() === 'i') {
			e.preventDefault();
			if (m && !activeItemVariationComparison())
				ui.sheet = ui.sheet === 'inspect' ? null : 'inspect';
			return;
		}
		if (mod || e.altKey || !m) return;
		if (ui.sheet !== 'inspect' || t.closest('[role=menu], [popover]')) return;
		if (e.key === ' ' && !t.closest('button, a')) {
			e.preventDefault();
			ui.playing = !ui.playing;
		} else if (e.key === ',' || e.key === '.') {
			e.preventDefault();
			stepPreviewFrame(e.key === '.' ? 1 : -1);
		} else if (e.key === '0') ui.all = !ui.all;
		else if (
			/^[1-8]$/.test(e.key) &&
			m.rig.directions[+e.key - 1] &&
			moveDirs(m, ui.anim).includes(m.rig.directions[+e.key - 1].id)
		) {
			ui.dir = m.rig.directions[+e.key - 1].id;
			ui.all = false;
		}
	}

	// B15: offline (browser says so, or PixelLab got no answer and the queue paused): a small banner, never a blocker
	let online = $state(navigator.onLine);
	const offline = $derived(!online || $queue.paused === 'offline');
	const offlineBanner = $derived(!workspaceCopy && offline);
	let offlineBannerHeight = $state(0);
</script>

<svelte:window
	onkeydown={onkey}
	onpopstate={onpop}
	ononline={() => (online = true)}
	onoffline={() => (online = false)}
/>

<!-- Stage toasts share the banner's corner, so they rise above it while it shows. -->
<div
	class="studio-app"
	onclickcapture={rememberActivation}
	style:--offline-banner-room={offlineBanner && offlineBannerHeight
		? `${offlineBannerHeight + 8}px`
		: undefined}
>
	{#if studioPwaAvailable && !workspaceCopy && connected}<PwaRuntime />{/if}
	<!-- Optional: keeps a linked game folder updated; absent where the browser cannot write folders. Desktop shells may
	 grant folders natively, which the component checks itself. -->
	{#if !workspaceCopy && connected && ('showDirectoryPicker' in window || isDesktop())}<Lazy
			load={parts.projectFolder}
			sheet={false}
			onLoadError={() => {}}
		/>{/if}
	<Experience
		preparing={!connected}
		{restoringCharacter}
		creationReady={connected && !(restoringCreator && createPresentation.id)}
		creationFlows={{
			state: parts.newState,
			item: parts.newItem,
			looks: parts.newLooks,
			move: parts.newMove,
			character: parts.newCharacter
		}}
	/>
	{#if connected}<TipsHost />{/if}
	{#if offlineBanner}<div
			class="offline-banner"
			role="status"
			bind:offsetHeight={offlineBannerHeight}
		>
			{#snippet indicator()}<WifiOff />{/snippet}
			<Notice size="compact" tone="warning" {indicator}
				>{t('studio.youReOfflineEditAndExportLocally')}</Notice
			>
		</div>{/if}
	{#if !ui.sheet && !ui.settingsOverlay && !ui.releaseOverlay}<Toast
			{cloudReminder}
			bind:backingUp
		/>{/if}

	{#if ui.sheet === 'inspect'}<Lazy load={parts.notes} />{/if}
	{#if ui.sheet === 'connect'}<Lazy load={parts.connect} />{/if}
	{#if ui.sheet === 'importItems'}<Lazy load={parts.importItems} />{/if}
	{#if ui.sheet === 'finishLook'}<Lazy load={parts.finishLook} />{/if}
	{#if ui.sheet === 'export' || (ui.sheet === 'settings' && settingsNavigation.fromExport)}<Lazy
			load={parts.export}
		/>
	{/if}
	{#if ui.sheet === 'activity'}<Lazy load={parts.activity} />{/if}
	{#if ui.sheet === 'workspaceReport' && workspaceCopy}<Lazy load={parts.workspace} />{/if}
	{#if ui.sheet === 'move'}<Lazy load={parts.move} />{/if}
	{#if ui.sheet === 'moveReview'}{#key ui.moveReview}<Lazy load={parts.moveReview} />{/key}{/if}
	{#if ui.sheet === 'itemGeneration'}{#key ui.itemGeneration}<Lazy
				load={parts.itemGeneration}
			/>{/key}{/if}
	{#if ui.sheet === 'importMoves' || ui.sheet === 'importStates'}{#key ui.sheet}<Lazy
				load={parts.importMoves}
			/>{/key}{/if}
	{#if ui.sheet === 'stateReview'}{#key ui.stateReview}<Lazy load={parts.stateReview} />{/key}{/if}
	{#if ui.sheet === 'appearance' && ui.appearance}<Lazy load={parts.appearance} />{/if}
	{#if ui.sheet === 'rename'}<RenameSheet />{/if}
	{#if ui.sheet === 'directions'}<DirectionsSheet id={ui.directionProject} />{/if}
	{#if ui.sheet === 'adjustFrame'}<Lazy load={parts.adjustFrame} id={ui.frameProject} />{/if}
	{#if ui.sheet === 'cost'}<Lazy load={parts.cost} />{/if}
	{#if ui.sheet === 'importZip' || ui.sheet === 'importPixelLab'}{#key ui.sheet}<Lazy
				load={parts[ui.sheet]}
				source={ui.sheet === 'importZip' ? 'device' : 'pixellab'}
			/>{/key}{/if}
	{#if ui.sheet === 'delete'}<DeleteSheet />{/if}
	{#if ui.sheet === 'details'}<Lazy load={parts.details} />{/if}
	{#if ui.sheet === 'clip'}<Lazy load={parts.clip} />{/if}
	{#if ui.sheet === 'setup'}<Lazy load={parts.setup} />{/if}
	{#if ui.sheet === 'slots'}<Lazy load={parts.slots} />{/if}
	{#if ui.sheet === 'frames' && store.project}<Lazy load={parts.frames} />{/if}
	{#if ui.sheet === 'item' && store.project?.manifest.items.some((i) => i.id === ui.selected)}
		<Lazy load={parts.item} id={ui.selected} />
	{/if}
	{#if ui.sheet === 'gen' && genOf(ui.selected)}
		<Lazy load={parts.gen} g={genOf(ui.selected)!} />
	{/if}
	{#if ui.settingsOverlay || (ui.sheet === 'settings' && !settingsNavigation.fromExport)}
		<Lazy load={parts.settings} onLoadError={closeSettings} />
	{/if}
	{#if ui.releaseOverlay && !releaseNews.blocked}
		<Lazy load={parts.releaseNews} onLoadError={releaseNews.close} />
	{/if}
	{#if unifiedEditorLaunch.intent}
		<Lazy
			load={loadImageEditor}
			sheet={false}
			intent={unifiedEditorLaunch.intent}
			close={closeUnifiedEditor}
			onLoadError={closeUnifiedEditor}
		/>
	{/if}
	{#if drawing.request}
		{#key drawing.request}
			<Lazy
				load={loadDrawingEditor}
				sheet={false}
				request={drawing.request}
				close={closeDrawing}
				onLoadError={() => closeDrawing(false)}
			/>
		{/key}
	{/if}
	{#if reportDialog.open}{#key reportDialog.open}<ReportDialog {...reportDialog.open} />{/key}{/if}
	{#if requestWaitingForRiskAnswer()}<StorageRiskDialog />{/if}
</div>
