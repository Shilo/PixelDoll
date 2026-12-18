# Creation redesign, round 2: non-game apps and the shared panel

Date: 2026-12-10. Scope: non-game software and general UX evidence for two questions raised after round 1: (A) how to get people to notice optional but consequential sections before a paid commit, without a wizard, and (B) whether one persistent side panel should serve every Studio and creation screen. Game character creators are covered by a sibling report. Round 1 (`research-crafting-and-generative.md`) already covers prompt-plus-chips, cost on the button, wizards versus modals and waits; this report does not repeat those findings except where they bear directly on A or B.

## Summary

1. NN/g says content in non-default tabs gets less attention and "may be ignored"; their rule is that non-default tabs must hold supplemental, not critical, content. Game view (directions, camera, sprite size) is critical and hard to change, so it should not live in a non-default tab.
2. Checkout research (Baymard) is the closest evidence for "one required part, several consequential parts": collapsed sections need visible summaries of their values, edit links must sit next to each group, and users scan those summaries routinely.
3. Generative tools put the few consequential settings (aspect ratio, model, size) right under or beside the prompt and hide seed-like options under one collapsed Advanced row (Ideogram, Midjourney settings, Firefly General settings).
4. Irreversible fields are flagged inline at the field, in plain words, at the moment of choice (AWS S3 bucket name and Region, Stripe account country); a confirmation dialog is reserved for rare, serious actions because people habituate.
5. Defaults are accepted by most people (organ donor consent 82 percent opt-out versus 42 percent opt-in in one experiment), so a good default plus a visible recap beats forcing a visit.
6. For B, spatial stability has real lab evidence (Scarr and colleagues; Findlater and McGrenere), and Figma reverted floating panels to fixed ones because they slowed people down. Same side and same width is worth doing on medium and wider windows.
7. Full consistency is not achievable on phone portrait, short landscape and list screens; the honest alternative is a shared shell (stage, panel, fixed action slot) with per-size-class geometry that is identical across screens within a size class.
8. Top recommendation for A: replace the creation tabs with one scrolling panel of stacked sections whose collapsed headers show their current values, plus a recap line of the three hard-to-change choices directly above the paid button.

---

## Part A: multi-part setup where only the first part is required

### Evidence gathered

**Generative tools.** Ideogram's docs place the selected model's settings directly below the prompt, with extras such as Seed under "Advanced settings", a collapsed row near the bottom of the panel ([Ideogram generation settings](https://docs.ideogram.ai/using-ideogram/generation-settings)). Midjourney's web Create page has a settings icon next to the Imagine bar that opens a panel of defaults applied to all prompts, including aspect ratio as a slider with presets; per-prompt parameters can still override it ([Midjourney Creating on Web](https://docs.midjourney.com/docs/create-page), [Midjourney Aspect Ratios](https://docs.midjourney.com/aspect-ratios), via search excerpts; the pages refused direct fetch). Adobe Firefly keeps model, aspect ratio and content type in a "General settings" panel, with content type set to Auto by default and output count depending on the model ([Adobe Firefly aspect ratio help](https://helpx.adobe.com/in/firefly/web/generate-images-with-text-to-image/customize-generated-images/set-aspect-ratio-of-images.html), [Adobe Firefly text to image](https://helpx.adobe.com/lv/firefly/using/text-to-image.html), via search excerpts). Runway's Gen-4 help names duration, resolution and fixed seed as the settings to "consider before starting your generation", and warns that a resolution differing from the input image will trigger a crop ([Runway Gen-4 help](https://help.runwayml.com/hc/en-us/articles/37327109429011)). Leonardo shows the cost on the Generate button (round 1).

Pattern: the consequential, visible-in-output settings (shape, size, model) sit in the prompt's immediate neighborhood and always show their current value; seed, negative prompt and similar sit behind one collapsed Advanced row. I found no generative tool that puts aspect ratio or model behind a tab the user must open.

**New document dialogs.** Photoshop's New Document dialog leads with categories and preset thumbnails, and shows the selected preset's values (width, height, orientation, resolution) in a Preset Details panel on the right; Photoshop Essentials notes most people actually type custom values into that panel ([Photoshop Essentials](https://www.photoshopessentials.com/?p=10551), [Adobe create documents](https://helpx.adobe.com/photoshop/using/create-documents.html)). Presets first, editable details always visible beside them. Godot's Project Manager asks for a renderer at project creation and states that the choice "can also be changed later" ([Godot Project Manager](https://docs.godotengine.org/en/stable/tutorials/editor/project_manager.html)), which is the reassuring inverse of a hard-to-change flag: say which choices are safe so the unsafe ones stand out. Unity Hub templates, Xcode and Procreate's new canvas dialogs follow the same "template grid, then a short details area" shape (unverified, from memory).

**Irreversible-choice disclosure.** The AWS S3 console states during creation that you cannot change a bucket's name after creation, and AWS docs say the Region cannot be changed either ([AWS create bucket](https://docs.aws.amazon.com/AmazonS3/latest/userguide/create-bucket-overview)). Stripe's support states an account's country "can't be changed after activation" and the API docs mark country as set at creation ([Stripe support](https://support.stripe.com/questions/change-the-country-my-stripe-account-is-registered-in)). Both disclose at the field, not in a later dialog. GitHub's repository settings warn in a "Danger Zone" for rename, transfer and delete (unverified, from memory).

**Checkout.** Baymard's accordion checkout research: collapsing completed steps into bare headers forces people to reopen them; collapsing each into a visible summary of the entered data lets people verify without clicking, and in eye-tracking participants "routinely scanned" those summaries ([Baymard accordion checkout](https://baymard.com/blog/accordion-style-checkout)). Many participants used the browser Back button instead of Edit links, so each visible step should push history. Baymard also reports that 68 percent of sites send users backward when they want to edit at the review step, and 38 percent fail to place edit links next to each semantic group ([Baymard order review guideline](https://baymard.com/guidelines/552-enabling-users-to-edit-previously-entered-data), [Baymard checkout guide](https://baymard.com/blog/checkout-flow-ux-optimization), excerpts). Round 1 already noted that perceived effort from fields matters more than step count.

**Tabs and accordions.** NN/g on tabs: the default tab "receives more attention from users, while the other tabs may be ignored", faded unselected tabs may go unnoticed, and "content within nondefault tabs" should be "supplemental rather than critical" ([NN/g Tabs, Used Right](https://www.nngroup.com/articles/tabs-used-right/)). This is guideline-level advice from examples, not a measured study. NN/g on accordions: use them when people need only a few sections; avoid them when people need most of the content; keep crucial information outside collapsed panels; write headings that preview the content; allow several open at once ([NN/g accordions on desktop](https://www.nngroup.com/articles/accordions-on-desktop/)). On narrow screens NN/g says accordions work better than tabs.

**Progressive disclosure.** NN/g: put everything frequently needed on the initial view, make the route to secondary options visible and accurately labeled, and stop at two levels; staged disclosure (a wizard) fits tasks whose steps barely interact ([NN/g progressive disclosure](https://www.nngroup.com/articles/progressive-disclosure/)).

**Steppers.** Material 1 defined linear and non-linear steppers, optional steps marked "Optional", and editable steps; it advised against steppers for short forms ([Material 1 steppers](https://m1.material.io/components/steppers.html), via mirrors; Material 3 no longer documents steppers). A non-linear stepper still reads as "a process with steps", which signals obligation.

**Defaults.** NN/g's power-of-defaults article cites a Cornell study where 42 percent clicked the top search hit and still 34 percent clicked it after the top two were secretly swapped; NN/g recommends pre-filling the most common value and warns against arbitrary defaults ([NN/g power of defaults](https://www.nngroup.com/articles/the-power-of-defaults/)). In Johnson and Goldstein's online experiment, donor consent was 82 percent under opt-out framing versus 42 percent under opt-in ([AMA Journal of Ethics summary](https://journalofethics.ama-assn.org/2005/09/jdsc1-0509.html), [Johnson and Goldstein 2004 PDF](https://www.dangoldstein.com/papers/JohnsonGoldstein_Defaults_Transplantation2004.pdf)). Implication: most people will create with default Body and Game view. That is fine if the defaults are good and the person saw them, which is the real goal of problem A.

**Checklists and progress meters.** The endowed progress effect (car wash cards with 2 of 10 stamps pre-filled: 34 percent completion versus 19 percent for blank 8-stamp cards) is solid ([Nunes and Drèze PDF](https://msbfile03.usc.edu/digitalmeasures/jnunes/intellcont/Endowed%20Progress%20Effect-1.pdf)), but I found no peer-reviewed test of setup checklists or completeness meters in software; claims come from vendors. A meter also implies the "incomplete" state is worse, which is false here (defaults are complete).

**Confirmation versus inline warning.** NN/g: confirmations only for serious, especially irreversible actions; frequent ones cause habituation; restate the specific consequence; undo is better where possible ([NN/g confirmation dialogs](https://www.nngroup.com/articles/confirmation-dialog/)).

**Visited or changed indicators.** I found no study of whether people understand "visited" dots on tabs or sections. Badges that mean "changed from default" appear in settings UIs such as VS Code's modified-setting bar (unverified, from memory). Treat dot meanings as unproven; a text value ("64 px") is self-explanatory, a dot is not.

### Patterns table

| Pattern | Who uses it | Evidence for | Evidence against | Cost |
|---|---|---|---|---|
| Consequential settings as always-visible values next to the prompt or button (chips, summary row) | Ideogram, Midjourney settings, Firefly General settings, Leonardo cost on button | Value is seen without opening anything; defaults are accepted, so seeing them is what matters | Chips are easy to ignore when they look like decoration; popovers from chips are fiddly on phones | Low. Needs short value labels |
| One collapsed "Advanced" row at the bottom | Ideogram Advanced settings | NN/g: two levels, visible labeled entry point | Hidden content can be missed, which is acceptable only for truly optional settings | Low |
| Stacked accordion sections with value summaries in collapsed headers | Baymard-recommended checkout (Nike, GAP, Everlane) | Eye-tracking: summaries routinely scanned; no click needed to verify | Long panels on phones; headings must summarize well | Medium. Each section needs a one-line summary |
| Review with Edit next to each group | Checkout review steps | 38 percent of sites misplace edit links, a known failure; edit-in-place preferred over sending users back | A separate review step adds a screen; reviews can be mistaken for confirmation | Medium if a separate step; low if folded into the footer |
| In-page tabs for sections | Round 1 creation panels; many settings dialogs | Chunks content; good for peer destinations used repeatedly | NN/g: non-default tabs may be ignored; must hold only supplemental content | Low to build, high discovery risk |
| Presets first, editable details beside | Photoshop New Document, Godot, Unity Hub (unverified) | Recognition over recall; details always visible | Preset grids need good presets; more width | Medium |
| Inline "cannot be changed later" note at the field | AWS S3 name and Region, Stripe country; Godot's inverse "can be changed later" | Disclosed at the moment of choice; no dialog | Overuse turns it into noise | Low |
| Linear wizard | Installers, onboarding | Good for novices and interdependent steps | NN/g and Microsoft: heavy; owner rejected | High |
| Non-linear stepper with optional steps | Material 1, MUI, Angular Material | Shows all sections, any order | Reads as obligation; Material advises against for short forms | Medium |
| Setup checklist or completeness meter | SaaS onboarding | Endowed progress effect (loyalty cards) | No software evidence found; implies defaults are incomplete | Medium |
| Confirmation dialog before commit | Destructive and costly actions | Forces a pause | Habituation; NN/g reserves for serious actions | Low to build, high friction |
| Visited or changed dots on tabs or sections | Settings UIs (unverified) | Cheap signal | No evidence people understand them | Low |

### What transfers to this app

The constraints: one required input (Describe); good defaults elsewhere; a paid action of about 2 gens and 2 minutes; three hard-to-change choices (directions, camera, sprite size); four flows with 1 to 4 sections each, two of which usually complete in one press; a 300 to 480 px panel; a phone bottom sheet.

1. **The owner's goal is "seen", not "visited".** Defaults are accepted by most people regardless. The design target is that every person who presses Create has had the three hard-to-change values in view, in plain words, at the moment of pressing. That is cheaper and more honest than making them open a section. Forcing a visit is the wizard the owner rejected; a dot on a tab is a hint with no evidence it works.

2. **Tabs are the wrong container for Game view.** NN/g's rule (non-default tabs only for supplemental content) is violated by round 1's layout, where the costliest decision sits in the third tab. Tabs remain right for the Studio panel (Wardrobe, Colors, Outfits, Moves, States are peer destinations people return to repeatedly), so this is not a call to remove tabs everywhere, only from one-shot creation forms.

3. **A 400 px panel fits stacked sections well.** Section headers at about 48 px each with a one-line value summary ("Game view: 4 directions, low top-down, 64 px") cost under 200 px for four sections, leaving the open Describe section most of the height. On a 360 px phone sheet the same list scrolls; NN/g prefers accordions to tabs on narrow screens anyway. The cost: the panel no longer has a tab bar matching Studio's, and very long sections (Advanced) push content below the fold. Mitigate by keeping only one section expanded by default and letting several open at once.

4. **Put a recap of hard-to-change choices in the action footer.** Baymard's review evidence moved into the footer: a single line above "Create character, ~2 gens" reading, for example, "4 directions, side view, 64 px. Set before creating". Each value is a link that scrolls to and opens its section. This works even if a user never scrolls, and it costs one line of footer height. On phones the footer stays pinned at the sheet's bottom so the recap is visible at every snap point.

5. **Flag hard-to-change at the field, once, in words.** Follow AWS and Stripe: a short note under directions, camera and size ("Can't be changed after creating"), plus a lock or similar icon on the section header. Say the safe ones are safe, like Godot does ("Body can be changed later" if true), so the warning carries weight. Do not add a confirmation dialog for every Create; the cost is already on the button, and NN/g warns that routine confirmations train people to click through.

6. **Flows with one section need no structure.** For New move and New state, which usually complete in one press, show the prompt and a single summary row for any options ("Loop, 8 frames, Change"); no section list, no tabs. Structure should scale with content, not with a template that always shows four slots.

7. **Advanced stays quiet as the last collapsed row** with a summary only when something is non-default ("Advanced: custom seed"). Otherwise the summary reads "Defaults".

---

## Part B: one persistent side panel across modes

### Findings table

| Product | Panel side | Width rule | Resizable | Collapsible | What changes per mode or selection |
|---|---|---|---|---|---|
| Figma (UI3) | Properties right, layers left | Fixed docked; floating panels tried and reverted | Yes, with a cap users complain about | "Minimize UI" collapses both sides together; no right-only toggle (users ask for one) | Properties content follows selection; Dev Mode moved from a panel tab to a toolbar toggle ([Figma UI3 blog](https://www.figma.com/blog/our-approach-to-designing-ui3/), [Figma help](https://help.figma.com/hc/articles/23954856027159), [forum](https://forum.figma.com/suggest-a-feature-11/collapse-the-right-sidebar-design-properties-panel-independently-59326)) |
| VS Code | Primary left by default, movable right; secondary always opposite | User-sized | Yes | Yes | View contents change by Activity Bar choice; layout remembered across sessions ([VS Code custom layout](https://code.visualstudio.com/docs/configure/custom-layout)) |
| Blender Properties editor | Right in default workspace | Area-based | Yes | Yes | Tabs appear or hide by active object type; can be pinned ([Blender manual](https://docs.blender.org/manual/en/4.3/editors/properties_editor.html)) |
| Blender workspaces | Varies per workspace | Per workspace | Yes | Yes | Whole layout changes per task (Modeling, Sculpting, UV Editing) ([Blender workspaces](https://docs.blender.org/manual/en/5.0/interface/window_system/workspaces.html)) |
| Lightroom Classic | Left and right panel groups in every module | Draggable (unverified width) | Yes (unverified) | Auto hide, Solo mode, Shift+Tab hides all | Right panel content changes per module (Library metadata, Develop adjustments); same side in every module ([Adobe workspace basics](https://helpx.adobe.com/lightroom-classic/desktop/workspace/workspace-basics.html), excerpt) |
| Final Cut Pro | Inspector right (unverified side) | Fixed (unverified) | Unverified | Toggle | Available inspector tabs depend on selection ([Apple FCP guide](https://support.apple.com/guide/final-cut-pro/ver15f87af2/mac)) |
| Keynote, Pages (macOS) | Format and Animate sidebar right | Fixed (unverified) | No (unverified) | Toolbar toggle | Tabs inside change with selection (unverified, from memory); Apple HIG cites Keynote's inspector as a split-view pane |
| SwiftUI inspector (Apple apps) | Trailing column | `inspectorColumnWidth`, fixed or min/ideal/max | On macOS within bounds | Yes | On iPhone and compact iPad, becomes a sheet ([Nil Coalescing](https://nilcoalescing.com/blog/InspectorInSwiftUI)) |
| Unity Inspector, Godot Inspector | Dockable, right by default (unverified) | Dock size | Yes | Yes | Follows selection; stays visible in Play mode, and Unity tints the editor to mark play state ([Unity issue tracker on tint](https://issuetracker.unity3d.com/issues/playmode-tint-is-applied-to-color-and-gradient-fields-when-in-play-mode)) |
| Photoshop Properties | Right dock (unverified) | Dock size | Yes | Yes | Contextual to the selected layer or tool (unverified, from memory) |

Pattern: almost every editor keeps one inspector on a fixed side and changes only its contents with selection or mode. The exceptions that rearrange the whole layout (Blender workspaces, Lightroom's Library grid versus Develop loupe) are explicit, named task switches the user chooses, and even Lightroom keeps panels on the same sides.

### Guideline numbers

- **Window size classes (Android, matching Material 3).** Width: compact under 600 dp (99.96 percent of phones in portrait), medium 600 to 839, expanded 840 to 1199, large 1200 to 1599, extra-large 1600 and up. Height: compact under 480 dp (99.78 percent of phones in landscape). Android notes that phones in landscape are often medium width but compact height, "in which case two pane layouts are not practical" ([Android window size classes](https://developer.android.com/develop/ui/compose/layouts/adaptive/window-size-classes)).
- **Supporting pane (Android canonical layout).** Compact width: put supporting content below the main content or in a bottom sheet. Medium: split equally. Expanded: 70 percent main, 30 percent supporting. Primary area typically about two thirds ([Android canonical layouts](https://developer.android.com/develop/adaptive-apps/guides/canonical-layouts)). PixelDoll's current "a third of the window up to 480 px" matches this.
- **Material side sheet.** Fixed width; third-party M3 implementations use 256 minimum and 400 maximum, and the Material Components Android sample uses 256 dp ([search summary of M3 implementations](https://app.unpkg.com/material-inspired-component-library@6.0.0/files/components/sidesheet/README.md)). Official numbers unverified. Material bottom sheets cap at 640 dp on larger screens per a Compose thread (secondary).
- **Apple.** Sidebars sit on the leading side and should not be hidden by default; let people hide them with familiar controls; macOS may auto-collapse a sidebar when the window shrinks ([Apple HIG sidebars](https://developer.apple.com/design/human-interface-guidelines/sidebars)). Split views: "Prefer using a split view in a regular, not a compact, environment", set reasonable min and max pane sizes, let people hide panes to make room for editing, and give multiple ways to reveal a hidden pane ([Apple HIG split views](https://developer.apple.com/design/human-interface-guidelines/split-views)). Inspectors sit on the trailing edge and turn into sheets at compact width (SwiftUI behavior above). A former Apple-platform designer's inspector guidelines suggest a minimum of 225 to 275 pt and a maximum of 350 to 400 pt ([Mario Aguzman inspector guidelines](https://marioaguzman.github.io/design/inspectorguidelines); not Apple's own document).
- **Fluent (v8 Panel).** Small panel: full screen under 480 px, 340 px from 480 px up. Medium panel: 592 px at 640 to 1023 px, 644 px at 1024 to 1365 px ([Fluent UI v8 Panel types](https://cdn.jsdelivr.net/npm/@fluentui/react@8.125.5/src/components/Panel/Panel.types.ts), via search excerpt). Large 940 px unverified.

Converging numbers: a supporting panel of 300 to 400 px on medium and expanded widths, about 30 percent at expanded, a bottom sheet below 600 dp width, and two panes avoided at compact height.

### Consistency evidence, both ways

**For stable geometry.**
- Scarr, Cockburn, Gutwin and Malacria (CHI 2013): keeping a spatial layout stable while scaling it "dramatically outperforms" reflowing it ([Calgary PRISM record](https://prism.ucalgary.ca/items/002efab2-3e14-4ee7-b7e3-6a3f79fae67f/full)). Their CommandMaps work found experienced users significantly faster with a spatially stable command layout than with menus or the Ribbon, with no novice difference ([CommandMaps](https://hci.cs.umanitoba.ca/publications/details/improving-command-selection-with-commandmaps)). Their monograph argues many interfaces break spatial memory by moving items ([Foundations and Trends summary](https://nowpublishers.com/article/DownloadSummary/HCI-046)). Effect sizes unverified (abstracts only).
- Findlater and McGrenere (CHI 2004): a static split menu was faster than an adaptive one that moved items ([UBC PDF](https://www.cs.ubc.ca/labs/edapt/papers/findlater2004.pdf)).
- Figma's UI3 floating panels "cramped the canvas" and slowed heavy users; Figma returned to fixed panels ([Figma UI3 blog](https://www.figma.com/blog/our-approach-to-designing-ui3/)).
- NN/g change blindness: people miss changes away from their focus, especially without motion; make one change at a time ([NN/g change blindness](https://www.nngroup.com/articles/change-blindness-definition/)). A panel that jumps side or width between Studio and New item is exactly the kind of peripheral change people miss or are disoriented by.

**For a focused, different layout.**
- Findlater's later work found that reorganizing items pays off more on small screens, where the cost of scanning is higher ([UBC 2009 PDF](https://www.cs.ubc.ca/labs/edapt/papers/findlater2009.pdf), summary). Phones are where consistency should yield first.
- Blender ships whole-layout workspaces per task, and Lightroom swaps the main view per module. Distinct tasks can earn distinct layouts when the switch is named and chosen.
- Material reserves full-screen dialogs for complex, keyboard-heavy tasks on mobile (round 1). A phone creation screen that needs the keyboard and a visible character is such a case.
- The spatial-memory benefit accrues to frequent, expert use. Creating a character happens a few times per project; dressing happens constantly. Consistency matters most for the Studio panel and least for the rarest creation screen.

### Should the creation screens reuse the editor's panel geometry exactly?

**Yes on medium and wider windows, for side, width rule, header and footer action slot. No for content structure, and no on compact sizes.**

- Same side: whatever side the Studio panel sits on (it is a user setting) should hold for every creation screen and test scene. A user who put the panel on the left did so for a reason; a creation screen that ignores it breaks spatial memory for no gain.
- Same width rule: round 1's narrower 340 to 420 px panel is a gratuitous difference from Studio's "a third, up to 480 px". Use one rule everywhere. If 480 px is too wide for a prompt form, the form can leave white space; the panel edge should not move.
- Same header and footer slots: title at top with Back or Close in the same place; a pinned footer that holds the primary action (Create with gens in creation screens; empty or a secondary action in Studio views).
- Closable: in Studio, closing the panel is fine. In a creation screen, closing would hide the required input and the paid button. The nearest honest equivalent is "collapse to a footer bar" that keeps the recap and Create button visible.

**Where full consistency is not achievable or not desirable:**
- **Phone portrait (compact width).** Side panels do not fit; both Android and Apple switch to a sheet. Use the same bottom sheet in Studio and creation, with the same snap points and pinned footer. Creation screens may open the sheet higher by default (the keyboard needs room) while Studio opens it lower; that is a content-driven default, not a layout change.
- **Short landscape (compact height).** Android calls two panes impractical here, yet a bottom sheet leaves almost no stage. The nearest honest alternative is a side panel at the minimum width (about 300 px) with the stage shrunk and chrome reduced, used identically by every screen.
- **The character list screen.** It has no stage and no selection; forcing an empty panel beside a grid wastes space. Let it be a plain page; the shell begins when a character opens.
- **Playable test scenes (Top-down, Side-scroller).** They need the stage more than the panel. See the next section.

### What a persistent panel shows when a mode needs few settings

Options seen in practice:
- **Keep the same panel and tabs** (Unity and Godot keep the Inspector visible in Play mode and tint the editor instead). Good for tweaking while testing; costs stage space.
- **Hide everything with one key** (Lightroom Shift+Tab hides all panels; Figma Minimize UI collapses both sides; Apple HIG: let people hide panes for editing room and give several ways to restore them).
- **Swap to play controls.** Super Mario Maker 2 toggles between Course Maker and test play with one button, and edit tools return when you switch back ([Super Mario Wiki Course Maker](https://www.mariowiki.com/Course_Maker)). Whether the editor UI is fully hidden during test play is unverified.

Recommended for the test scenes: keep the panel in the same geometry but start it collapsed to a thin rail (same side) with one expand control, and show a short controls hint on the stage. Expanding it shows the same Studio tabs, so a user can change an item and keep playing. Remember the per-scene collapsed state. This keeps the edge stable (the rail occupies the panel's side) while giving the play area the room it needs.

---

## Recommendation candidates

### Part A, ranked

**1. Stacked sections with value summaries, plus a hard-choice recap above Create.** Replace the creation tabs with one scrolling panel: Describe expanded at top; Body, Game view and Advanced as collapsed rows that each show their current values in one line; Game view's row carries a lock icon and "Set before creating"; several sections may be open at once. Above the pinned Create button, one recap line lists the three hard-to-change values as links that open the section. On phones the same list lives in the bottom sheet with the footer pinned.
- Evidence: Baymard summaries and edit-next-to-group; NN/g's tab rule and accordion preference on narrow screens; generative tools keep consequential values visible.
- Risk: longer panels; a summary row can still be ignored (but its values are visible, which satisfies the goal); loses visual parity with Studio's tab bar; each section needs good one-line summaries in every locale, and some languages run long in 300 px.

**2. Keep round 1's tabs, add the footer recap and tab value hints.** Lowest change: tabs stay, but the footer above Create shows the Game view values as links, and each tab label carries a short value hint.
- Evidence: footer recap carries most of the benefit of candidate 1.
- Risk: Body remains hidden in a non-default tab with no summary; tab labels with values get cramped at 340 to 420 px and in translation; you keep the NN/g anti-pattern for any section not in the recap.

**3. Composer with chips.** Prompt field with a row of chips beneath it (Body, 4 directions, Side view, 64 px, Advanced), each opening a popover or a sub-panel; Create to the right or below.
- Evidence: Midjourney, Ideogram and similar tools; values are always visible.
- Risk: chips that open popovers are fiddly on touch and in a bottom sheet; three irreversible choices get no more weight than a cosmetic chip; Body has too many options for a popover; inline "cannot be changed later" text has no natural home.

**4. Inline first-time review on Create.** When Game view is still default and the user has not opened it, the first press of Create expands the footer into an inline review of the three hard choices with "Create with these" and "Change". Shown once per new character, not a modal.
- Evidence: Baymard's review step; NN/g's advice to restate the specific consequence.
- Risk: it is a confirmation in disguise and NN/g's habituation applies after the first few characters; it adds a click to the paid path; it may read as nagging. Best as an add-on to candidate 1 if testing shows people still miss the recap.

**5. Non-linear stepper or checklist with visited dots.** Not recommended. It signals obligation, Material advised against steppers for short forms, and I found no evidence that people understand visited dots.

### Part B, recommended panel rule

**One shell, one geometry per size class, identical across Studio Preview, Top-down, Side-scroller and all four creation screens:**
- Medium and wider (600 dp and up with height at least 480): side panel on the user's chosen side; width one third of the window, clamped to roughly 320 to 480 px (the current Studio rule; drop round 1's separate 340 to 420 px range); same header (title, Back or Close) and same pinned footer slot. Studio panels may close; creation panels collapse to a footer bar that keeps the recap and Create visible; test scenes start collapsed to a rail.
- Compact width (phones in portrait): the same bottom sheet everywhere with the same snap points and pinned footer; creation screens open at the taller snap point.
- Compact height (phones in landscape): side panel at its minimum width everywhere; no bottom sheet.
- List screens without a stage stay plain pages.
- Risk: a 480 px panel on a large monitor leaves a short creation form with empty space; one third of a medium-width window (about 200 to 280 px) is below the minimum, so medium windows will show a panel at the floor width and a smaller stage; matching the user-chosen side means creation layouts must be checked mirrored; collapsing to a rail in test scenes must not make people think Studio lost their outfit tools.

**Critical notes.** The owner's wish for identical geometry is well supported on medium and wider windows and should be adopted there. It cannot hold on phones or short landscape, and pretending it does (for example, a side panel squeezed into a 390 px wide phone) would be worse than an honest sheet. Round 1's narrower creation panel and its tabs both run against the evidence: the width difference breaks spatial stability for little gain, and tabs hide the one decision that cannot be undone. What it costs to fix: one-line summaries for every section in every locale, a taller scrolling panel, and loss of the tab bar as a shared visual element between Studio and creation screens.

---

## Sources

- [NN/g: Tabs, Used Right](https://www.nngroup.com/articles/tabs-used-right/): default tab gets more attention; non-default tab content should be supplemental; accordions better on mobile.
- [NN/g: Accordions on Desktop](https://www.nngroup.com/articles/accordions-on-desktop/): when to use accordions; keep crucial info outside collapsed panels; descriptive headings.
- [NN/g: Progressive Disclosure](https://www.nngroup.com/articles/progressive-disclosure/): initial versus secondary features, two-level limit, staged versus progressive disclosure.
- [NN/g: The Power of Defaults](https://www.nngroup.com/articles/the-power-of-defaults/): top search hit click data; pre-fill common values; avoid arbitrary defaults.
- [NN/g: Confirmation Dialogs](https://www.nngroup.com/articles/confirmation-dialog/): reserve for serious actions; habituation; be specific; prefer undo.
- [NN/g: Change Blindness](https://www.nngroup.com/articles/change-blindness-definition/): changes away from focus are missed; one change at a time.
- [Baymard: Accordion checkout](https://baymard.com/blog/accordion-style-checkout): summaries of completed steps scanned in eye-tracking; Back button expectations.
- [Baymard guideline 552](https://baymard.com/guidelines/552-enabling-users-to-edit-previously-entered-data): 68 percent of sites send users back to edit at review (excerpt).
- [Baymard checkout guide](https://baymard.com/blog/checkout-flow-ux-optimization): edit links near each group; 38 percent get it wrong (excerpt).
- [Ideogram generation settings](https://docs.ideogram.ai/using-ideogram/generation-settings): settings below prompt, Advanced settings collapsed row (search excerpt).
- [Midjourney Creating on Web](https://docs.midjourney.com/docs/create-page): settings icon next to Imagine bar sets defaults including aspect ratio (search excerpt).
- [Midjourney Aspect Ratios](https://docs.midjourney.com/aspect-ratios): default 1:1 and per-prompt override (search excerpt).
- [Adobe Firefly aspect ratio help](https://helpx.adobe.com/in/firefly/web/generate-images-with-text-to-image/customize-generated-images/set-aspect-ratio-of-images.html): General settings panel holds aspect ratio and model (search excerpt).
- [Adobe Firefly text to image](https://helpx.adobe.com/lv/firefly/using/text-to-image.html): content type Auto, output counts per model (search excerpt).
- [Runway Gen-4 help](https://help.runwayml.com/hc/en-us/articles/37327109429011): duration, resolution, seed to consider before generating; crop warning (search excerpt).
- [Photoshop Essentials: New Document](https://www.photoshopessentials.com/?p=10551): categories, preset thumbnails, Preset Details panel on the right (search excerpt).
- [Adobe: Create documents](https://helpx.adobe.com/photoshop/using/create-documents.html): saving presets in the New Document dialog (search excerpt).
- [Godot: Using the Project Manager](https://docs.godotengine.org/en/stable/tutorials/editor/project_manager.html): renderer chosen at creation "can also be changed later" (search excerpt).
- [AWS: Creating a general purpose bucket](https://docs.aws.amazon.com/AmazonS3/latest/userguide/create-bucket-overview): bucket name and Region cannot be changed after creation (search excerpt).
- [Stripe support: account country](https://support.stripe.com/questions/change-the-country-my-stripe-account-is-registered-in): country cannot be changed after activation (search excerpt).
- [Material 1 steppers](https://m1.material.io/components/steppers.html): linear, non-linear, optional and editable steps; not for short forms (via mirrors, not opened directly).
- [AMA Journal of Ethics summary](https://journalofethics.ama-assn.org/2005/09/jdsc1-0509.html): 82 versus 42 percent donor consent by default framing.
- [Johnson and Goldstein 2004](https://www.dangoldstein.com/papers/JohnsonGoldstein_Defaults_Transplantation2004.pdf): Defaults and Donation Decisions, companion to the 2003 Science paper.
- [Nunes and Drèze: Endowed Progress Effect](https://msbfile03.usc.edu/digitalmeasures/jnunes/intellcont/Endowed%20Progress%20Effect-1.pdf): 34 versus 19 percent completion with pre-stamped cards.
- [Android: Window size classes](https://developer.android.com/develop/ui/compose/layouts/adaptive/window-size-classes): breakpoints and device shares; two panes impractical at compact height.
- [Android: Canonical layouts](https://developer.android.com/develop/adaptive-apps/guides/canonical-layouts): supporting pane 70/30 expanded, 50/50 medium, bottom sheet at compact.
- [Material side sheet implementation README](https://app.unpkg.com/material-inspired-component-library@6.0.0/files/components/sidesheet/README.md): 256 to 400 width (third-party, official values unverified).
- [Apple HIG: Sidebars](https://developer.apple.com/design/human-interface-guidelines/sidebars): leading side, do not hide by default, auto-collapse on window resize.
- [Apple HIG: Split views](https://developer.apple.com/design/human-interface-guidelines/split-views): avoid in compact environments; min and max pane sizes; hide panes for editing; Keynote inspector example.
- [Nil Coalescing: Inspector in SwiftUI](https://nilcoalescing.com/blog/InspectorInSwiftUI): trailing column on macOS and iPad, sheet in compact; width APIs.
- [Mario Aguzman: Inspector guidelines](https://marioaguzman.github.io/design/inspectorguidelines): 225 to 275 pt minimum, 350 to 400 pt maximum; collapsible sections.
- [Fluent UI v8 Panel types](https://cdn.jsdelivr.net/npm/@fluentui/react@8.125.5/src/components/Panel/Panel.types.ts): 340 px small panel, 592 and 644 px medium panel by breakpoint (search excerpt).
- [Figma: Our approach to designing UI3](https://www.figma.com/blog/our-approach-to-designing-ui3/): floating panels reverted to fixed; "Speed is a feature".
- [Figma help: Navigating UI3](https://help.figma.com/hc/articles/23954856027159): resizable and collapsible panels; Dev Mode in toolbar (search excerpt).
- [Figma forum: collapse right sidebar independently](https://forum.figma.com/suggest-a-feature-11/collapse-the-right-sidebar-design-properties-panel-independently-59326): users want a right-panel-only toggle.
- [VS Code: Custom layout](https://code.visualstudio.com/docs/configure/custom-layout): primary side bar movable, secondary opposite, layout remembered.
- [Blender manual: Properties editor](https://docs.blender.org/manual/en/4.3/editors/properties_editor.html): tabs follow active object; pinning.
- [Blender manual: Workspaces](https://docs.blender.org/manual/en/5.0/interface/window_system/workspaces.html): task-specific whole-layout presets.
- [Adobe: Lightroom Classic workspace basics](https://helpx.adobe.com/lightroom-classic/desktop/workspace/workspace-basics.html): panel groups, Solo mode, Shift+Tab hides all panels (search excerpt).
- [Apple: Final Cut Pro inspector](https://support.apple.com/guide/final-cut-pro/ver15f87af2/mac): available inspectors depend on selection (search excerpt).
- [Unity issue tracker: play mode tint](https://issuetracker.unity3d.com/issues/playmode-tint-is-applied-to-color-and-gradient-fields-when-in-play-mode): Inspector stays visible in Play mode, editor tinted.
- [Super Mario Wiki: Course Maker](https://www.mariowiki.com/Course_Maker): one-button switch between editing and test play.
- [Scarr et al. CHI 2013 record](https://prism.ucalgary.ca/items/002efab2-3e14-4ee7-b7e3-6a3f79fae67f/full): spatially stable scaling beats reflow (abstract).
- [CommandMaps](https://hci.cs.umanitoba.ca/publications/details/improving-command-selection-with-commandmaps): experts faster with spatially stable command layout (abstract).
- [Supporting and Exploiting Spatial Memory in User Interfaces](https://nowpublishers.com/article/DownloadSummary/HCI-046): monograph summary on interfaces breaking spatial memory.
- [Findlater and McGrenere 2004](https://www.cs.ubc.ca/labs/edapt/papers/findlater2004.pdf): static split menus faster than adaptive (abstract).
- [Findlater et al. 2009](https://www.cs.ubc.ca/labs/edapt/papers/findlater2009.pdf): ephemeral adaptation; reorganization pays off more on small screens (summary).

**Unverified (from memory):** Unity Hub, Xcode and Procreate new-project dialog layouts; GitHub Danger Zone wording; Keynote and Pages format sidebar width and tab behavior; Final Cut inspector side and width; Photoshop Properties panel placement; Unity and Godot Inspector default dock side; Lightroom panel widths; Figma right panel width cap value; official Material 3 side sheet and bottom sheet dp values; Fluent large panel 940 px; whether Super Mario Maker 2 hides editor UI in test play; any study of visited or changed dots.
