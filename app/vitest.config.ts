import os from 'node:os';
import { configDefaults, defineConfig } from 'vitest/config';
import { capacity, limitUnitWorkers } from './scripts/unit-workers.ts';

// A workstation run yields to the desktop and to other work: the test processes inherit the lowered priority.
// A run that was started lower still stays there.
const below = os.constants.priority.PRIORITY_BELOW_NORMAL;
if (!process.env.GITHUB_ACTIONS && os.getPriority() < below) os.setPriority(below);

const include = ['test/unit/**/*.test.ts', '../services/sync-token/**/*.test.ts'];
if (
	!process.env.GITHUB_ACTIONS &&
	['test', 'test:all'].includes(process.env.npm_lifecycle_event ?? '')
)
	await limitUnitWorkers(include);

// Only these files can reuse a fork. Everything new starts isolated. Move a file back out
// before adding mocks, globals, shared state or hooks that depend on a fresh module graph.
const reusable = `
agent-docs-export agent-key animation-joint-archive api-plans arm-depth authored-attachment
automatic-play automation-contract automation-job-error automation-next azure-key base-body
base-cut blue-key body-clip-thumbnail body-effects body-fitting body-fitting-append
body-fitting-review-preview body-frame-edit body-observations body-palette body-revision
body-split character-config character-option-matrix comfy-frame-mask-contract creation-settings
creator-safety dark-outline-key debug-sanitize derived-clips design-consistency design-detail
design-drift design-gray despill-own-colors direction-fits discord-markdown display-move-job
download-filename dress-regions elsewhere-move equipment-palette experience-bounds
experience-ground-zoom experience-layout experience-movement experience-paint
experience-panel-swipe experience-presentation export-colors export-folder export-phaser-ae
export-portability export-validation facing-lineup facing-rotation floor-ring follow
footwear-review freeze-quality-notes g8-copy generation-options generic-export grid-estimate
hair-split head-overflow held-connector held-detached-parts held-fill-review held-grip
held-hands held-hang-wave held-marker held-pommel held-raw-key-review held-split
held-timeline-qa helmet-occlusion hidden-back-views image-viewport import-compressed
import-upscale independent-data item-border-observations item-import-frame item-name
item-stencil item-trial-palette-report joint-check-title joystick live-actions live-hidden
local-work lone-white measured-key measurement-retry mount-legs mount-preview move-import
move-labels move-reference-end move-review-lookup move-rig-version native-contacts opener-label
originals paid-results palette-repair-metadata pipeline-qa pixels pose-inspection pose-price
posed-body-check present-defaults problem-report problem-report-private problem-summary
progressive-items project-folder-adversarial prompt-suggestions qa-reasons qa-summary
queue-credential-state queue-standing-review replace-move research-billing rim-guard-skin-tones
rpg-maker-export search-match search-visibility share-media shield-occlusion shield-qa
show-popover side-slash slot-profiles soles stage-toasts standing-correction standing-revision
starter-presets starter-project state-colors state-generation-plan state-grounding stow-runtime
studio-slots sync/github-export-preview sync/schedule sync/team-folder text-move-facing
tiny-items torso-consistency two-handed unified-projection word-lists worn-parts-and-outline
`
	.trim()
	.split(/\s+/)
	.map((name) => `test/unit/${name}.test.ts`);

// Inline settings keep Vitest from reloading this config (and reserving slots) once per project.
// Use processes because Node worker threads share Web Locks and BroadcastChannel across files.
const common = {
	pool: 'forks' as const,
	hookTimeout: process.env.CI ? 10_000 : 20_000,
	testTimeout: process.env.CI ? 10_000 : 20_000
};
export default defineConfig({
	test: {
		...common,
		maxWorkers: process.env.GITHUB_ACTIONS ? undefined : capacity,
		projects: [
			{ test: { ...common, name: 'pure', include: reusable, isolate: false } },
			{
				test: {
					...common,
					name: 'isolated',
					include,
					exclude: [...configDefaults.exclude, ...reusable]
				}
			}
		]
	}
});
