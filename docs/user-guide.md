# PixelDoll user guide

PixelDoll makes a pixel-art character you can dress up. Every hat, top or weapon is its own layer, so your game can swap
them at runtime. The pictures are drawn by [PixelLab](https://pixellab.ai) using your PixelLab account.

## Install PixelDoll Desktop

PixelDoll Desktop is available for Windows x64, macOS 14 or later (Apple silicon and Intel) and 64-bit Debian-based Linux (tested on Ubuntu 22.04 and 24.04; other distributions need WebKitGTK 4.1). Download the file for your computer from the [latest release on GitHub](https://github.com/Shilo/PixelDoll/releases/latest) and verify it against the checksum file from the same release before you open it: `PixelDoll_<version>_SHA256SUMS.txt` on a weekly release, `SHA256SUMS` on a desktop release.

- **Windows:** download the setup `.exe` and check it with `Get-FileHash -Algorithm SHA256` in PowerShell. Open the unsigned installer. If SmartScreen shows **Windows protected your PC**, select **More info**, then **Run anyway** if Windows offers it. If Smart App Control or your organization's policy blocks the installer, use PixelDoll in your browser. [Microsoft SmartScreen guidance](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/publish-first-app#step-6-handle-smartscreen-for-new-apps) · [Smart App Control FAQ](https://support.microsoft.com/en-us/windows/security/threat-malware-protection/smart-app-control-frequently-asked-questions)
- **macOS:** download the `.dmg` and check it with `shasum -a 256` in Terminal. Open it and drag PixelDoll to **Applications**. PixelDoll is not notarized, so the first time you open it macOS says it cannot check the app. Choose **Done**, open **System Settings > Privacy & Security**, choose **Open Anyway** next to PixelDoll and confirm. A Mac managed by an organization may not offer **Open Anyway**. [Apple's guidance](https://support.apple.com/guide/mac-help/open-a-mac-app-from-an-unknown-developer-mh40616/mac)
- **Linux:** download the `.deb`, check it with `sha256sum --ignore-missing -c` followed by the checksum file's name, and install it with `sudo apt install ./` followed by the file name.

## Use PixelDoll Desktop with AI apps

After [installing PixelDoll](#install-pixeldoll-desktop), open it from the Start menu, Applications folder or your app launcher.

1. Open **Settings > AI apps**. Choose **Add** for the app you want. For manual setup, choose **Set up**, follow the instructions, and turn on **Allow AI apps to access PixelDoll**.
2. Reload the client's MCP configuration or start a fresh session. Ask, “Use PixelDoll to list my characters and show me a preview of the demo.” The desktop connection is designed to open PixelDoll on demand, including when its window is closed. [Client setup and troubleshooting](agent-integration.md)
3. For generation, connect your PixelLab key in desktop PixelDoll and review the spending request there. If the AI app loses its connection during a job, check PixelDoll **Activity** before asking it to retry. A request already sent to PixelLab may finish and charge your account.

Desktop PixelDoll has its own local library. To bring over characters from the website or PWA, export a Library backup there and restore it in the desktop app. Connected apps can read and edit the desktop library and may send tool results, including previews, to their AI provider. [Library backups](#library-backups)

To let connected AI apps spend without asking each time, turn on **Auto-approve future requests** in **Settings > AI apps** or when approving a request. The default is 100 gens per day. Enter 0 for no daily limit.

PixelDoll Desktop stages signed native updates in the background and applies them on a safe quit or launch. Choose **Restart to update** to apply one sooner. On Linux, installing an update asks for an administrator password. If no password prompt can appear, PixelDoll offers the new package from About instead. Website updates reload Studio in the same window. If the built-in updater is unavailable, download the new installer from About. Quit PixelDoll and close connected AI apps before installing. On Windows, choose **Update in place and keep MCP connections** when offered.

For phone access, first try a PixelDoll tool on the desktop host. Then connect to that host's Claude Code session with Claude Remote Control, or pair the ChatGPT mobile app with the host for Codex. Keep the host online and use PixelDoll on the host to approve spending. [Phone setup](agent-integration.md#use-your-phone-through-the-desktop-host)

To stop access immediately, use **Turn off AI access** in the tray or turn off **Allow AI apps to access PixelDoll** in Settings. Setup stays in each app. To remove an app’s setup, choose **Remove** or delete the entry you added by hand, then restart that app. Closing the Studio window keeps PixelDoll in the tray while access is on. To uninstall, back up the characters you want to keep first. On Windows, uninstall **PixelDoll** from **Settings > Apps > Installed apps**. On macOS, choose **Uninstall PixelDoll…** from PixelDoll's menu bar icon; PixelDoll then moves to the Trash. On Linux, choose **Uninstall PixelDoll…** from the tray icon or the launcher, then run `sudo apt remove pixel-doll` to finish. If PixelDoll or an AI app using it is still running, setup and uninstall ask before closing it. PixelDoll saves your work first, or asks you if it cannot, and connected AI apps lose PixelDoll until they reconnect. If uninstall warns that AI app setup may remain, remove the `pixeldoll` entry from the affected clients and restart them. **Delete app data** keeps MCP configuration recovery backups. [Desktop verification status](known-issues.md#desktop-app-and-mcp) · [Recovery backup locations](research/2026-11-29-desktop-mcp/installer-qualification.md#what-delete-app-data-retains)

## Try the demo

The app opens to **Characters**, including the bundled demo and characters saved on this device. Choose **Customize** to dress the selected character. Clicking an already-selected character also opens customization. The demo needs no account: you can dress it, recolor it, save outfits and export it. Creating characters and items requires a PixelLab key.

On a first visit, short tips point at **Customize**, a piece of gear to try on and **Export**, then at **New character**, and the
first time you open **Connect PixelLab**, at what PixelLab is. On your own characters, tips point out adding gear, moves and
states, and generating gear for a new move. Each tip goes away for good once you do what it suggests, or close it with its
**X**. **Show tips again** in **More options > Help** or **Settings > Appearance** brings them all back.

In customization, **Preview** provides animation playback and facing controls. Drag the character sideways to turn it, or drag around it on the floor; **Esc** cancels a turn you are still dragging. **Top-down** and **Side-scroller** provide continuous movement with a following camera. Focus the world and use WASD/arrows, or drag the world on touch screens. Equipment and outfits remain available in every view. **View frames** opens the precise frame/direction viewer. Use its previous/next arrows or comma/period keys to pause and step one frame; the counter shows your position. Click the character name to switch characters or manage imports and setup.

Desktop customization controls sit on the right by default. On a phone in portrait, the bottom panel expands to show more choices when space allows. Collapse it for a larger view of your character.

**Wardrobe**, **Colors**, **Outfits**, **States** and **Moves** reuse the same saved character. Pick a State or Move from the same footer menu in Preview. **More** lists additional equipment categories. **More options → Light mode / Dark mode** changes the environment and UI, never the character's source colors.

In **Preview**, point at an item to frame its movement. Click or tap to focus its **Wardrobe** tile.
The item stays selected under your pointer as it moves. Front gear takes priority. You can reach a cape
through the bare body. Selecting gear this way keeps the outfit on. If a search or Favorites filter hides that tile, PixelDoll clears
the filter. Use the tiles directly for covered items, mounted characters, or other gear while comparing a Try on look.

In **Wardrobe**, use Up and Down to move between rows and categories without changing your outfit.
Point at an **Equipped** slot or a **Try on** suitcase to frame what the character wears there.
Hovering a suitcase does not change the outfit. While the choices are open, the frame follows your
selection. Close them with the mouse still on the same button and the frame stays until you move away.
You can also focus an **Equipped** slot with the keyboard.
Choose items or **Empty** as often as you like. Click or tap outside the picker, or press Escape,
to close it and keep your choice.
Preview briefly marks the result when you change an item. If you take it off, the corners show where
the empty slot sits when the character has landmarks for it.

## Connect your PixelLab key

Open **More options → Connect PixelLab**, or the account entry in the character-name menu. Use **Start free trial** on the first open if you’re new to PixelLab. **Get Secret API Key** opens your PixelLab account settings. Scroll to **Secret**, select the copy icon, then use the **Paste your Secret API key** field in PixelDoll and press **Connect**.

- The key is only sent to PixelLab.
- Each tab keeps its own key in memory. Closing that tab forgets it unless you check **Remember on this device**.
  **Forget key** clears the key in open PixelDoll tabs and removes the saved key.
- A key remembered on [pixeldoll.app](https://pixeldoll.app/) is available to PixelDoll tabs at that address. Connect separately
  on other sites.
- The account and Activity views show your balance and usage.

## What "gens" cost

A gen is one unit of PixelLab generation usage. Creation and item actions show an estimated price beside or inside their button. Enhance uses about 0.05 gens per request. Typical prices:

| Action                                                       | About                                                                                                           |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| Create a character (its **Standing** State)                  | about 2–5 gens                                                                                                  |
| **Idle** or **Walk**, default **Top-down 8** (5 drawn views) | about 17 gens for Idle or 38 for Walk, without items                                                            |
| Make an item                                                 | standing views only, about 10 gens for frames up to 80 px; larger or padded held items can require more batches |
| Add a move                                                   | depends on the move, views and selected items; shown before spending                                            |
| Try again on an item                                         | shown on the button                                                                                             |
| Dress up, recolor, outfits, export                           | free                                                                                                            |

The price is an estimate. Empty body output or a wrong frame count stops the attempt. Review Activity before requesting another attempt. Body pose estimates, silhouette movement, color differences and border contact are review notes. Equipment fitting runs its quality checks and asks you to review any issues before requesting another paid attempt.
PixelLab may bill some calls in dollars. A quote in gens does not identify the payment source or show a dollar price.
Additional attempts cost extra. Queue and generation time vary.
**Activity** shows reported job usage in gens and dollars, plus your balance. Usage can arrive after a job finishes; an unknown
request may still have run or charged. Estimates are not spending caps.

In **Activity**, use **Cancel** for a waiting job or **Stop** for a job in progress. You can also stop a job while
it starts. PixelDoll may have to wait for PixelLab to answer. With two or more jobs available,
**Stop all** asks you to confirm the count. It keeps art that has arrived. Stopping does not refund charges.
Requests already sent can finish and cost money. Later steps outside that confirmation can still start.
If PixelDoll cannot confirm a stop, check Activity before retrying. If it cannot save a cancellation, choose
**Try again** before reloading or switching tabs. Another tab could otherwise send the waiting job.

## Inspect API calls

Press the **code brackets** icon beside a PixelLab action to peek at its requests without running it. Before generation,
the list shows estimated costs and the fields already known; dependent images and poses become available when prepared.
Expand a call to select its endpoint or use **Copy endpoint**. If clipboard access is blocked, the inspector shows
a read-only field for manual copying. The expanded view also shows readable fields, with nested objects and lists you
can open individually.

The **API calls** action in **More options** shows recorded calls, including automatic generation and quality repairs. Each call shows
its cost, with a total below. Pending or unreported charges are marked explicitly; dollar charges stay separate from gens.
The list-plus icon reveals background checks, polling and image downloads. **Copy all calls** copies structured JSON,
including hidden background calls and full available request images; authentication credentials are excluded. If copying
is unavailable, PixelDoll downloads the JSON instead.

On phones the same peek fits the screen and closes back to your unchanged form. Recorded history is local to this tab;
the latest 500 foreground and 2,000 background calls are retained. A notice identifies omitted older calls. After a reload,
saved queue submissions can be reconstructed, but earlier attempts and background history are not a complete archive.

## Create a character

In **Characters**, choose **New character**. The figure on the stage is a size guide until your drawing is ready.
Its outline uses the selected Body pixel grid. It faces south for Top-down, southeast for Diagonal 4 and east for
Side-scroller 2. Camera changes the perspective while Directions determines which way the figure faces.
Compare the edges at 32 and 128 px. The feet stay in place so you can see the difference in detail.
Selecting the measurements under it returns to **Directions** when there is room for that shortcut. On a phone, use the section
buttons at the top of the sheet. The same choices are available by scrolling.

Already have artwork? Use **Import character** in the top bar to choose a file or a PixelLab character.
The same position offers **Import items** in New item and New try on, **Import moves** in New move and
**Import states** in New state. On phones, look for the arrow pointing into a tray. Cancel to return to your draft.

If your character is linked to PixelLab, **From PixelLab…** in **Import moves** previews the moves saved on the linked PixelLab State. The same option in **Import states** previews compatible sibling States from that character. Connect to read matching equipment too. Review the fit, then select the clips to import for free. The review shows any equipment it could not bring in. A motion redraw has its own priced action.

1. In **Appearance**, describe the character or pick an idea. The empty **Character name** field previews the library name
   from your description. Type your own to override it. Clear the field to follow the prompt again. Your name stays
   out of the prompt. Drop an image on **Reference** or choose **Add image**. V3 starts from a front-facing sprite sized
   for the Frame. Pro draws from a sketch or design. Pro Flash uses artwork as a style guide sized for the Body.
   Oversized images are downscaled proportionally with a notice. A reference lets you use just the default body line.
   An empty prompt still needs text.
2. In **Game view**, choose the directions your game needs. **Top-down 8** is the default. **Top-down 4**, **Diagonal 4**, **Side-scroller 2**
   and **Unique 8** set the camera and views together. Mirroring swaps hands and other asymmetric details. Choose
   **Unique 8** for eight independent drawings. Choose **Custom** to adjust individual directions and mirrors below
   the presets. Turning off a source makes its mirrored partner independent.
3. Check **Camera** or **Facing angle** where offered. Choose a **Body size**
   preset (32, 48, 64, 96 or 128 px) or select **Custom** to enter a size in 4 px increments.
   The default is 64 px. Sizes start at 32 px and go up to 128 with Standard, 168 with Pro, or 256 with V3 and Pro Flash.
   This sets the source canvas. The drawing can occupy less space. A different size later requires a paid copy.
4. **Body** lets you set **Base clothing**, Kind, Build, Proportions and Skin. **Not set** adds no extra hint.
5. Open **Advanced** for model prices and supported Outline and Detail hints. V3 favors consistent character views,
   Pro targets specific designs, Pro Flash uses a picture to guide a chibi style, and Standard suits slim, simple characters.
   A size the model cannot draw is flagged before you spend anything. Leave **Seed** blank for a fresh variation or
   enter a non-negative whole number. Reusing it can give similar results. Moves pick their own seeds.
   **Frame → Auto** adds padding. You can enter a larger frame up to 256 px. Padding and export preserve the pixel scale.
   Frames above 80 px can cost more to dress.
6. In **Advanced**, **Exact prompt** lets you edit the text sent to PixelLab. The name preview follows the description.
   Complete lines such as `Kind: Elf` update the matching control.
7. Review the directions, camera, size and estimate beside **Create character**. The first draw produces your **Standing**
   state. Add Idle, Walk and other moves afterward.

Hover a title on desktop, or tap it on mobile, for help. **Enhance** uses the V3 prompt endpoint with the current body size
and camera; the same button becomes **Undo**. It never runs automatically during creation. A failed or stale response keeps
your text, and no enhancement is automatically retried.

Every model draws eight originals. PixelDoll fits them to the frame and saves them in Characters along with the selected
views and mirrors. **Open character** lets you inspect the result and start using it. Asymmetric details switch sides in
mirrored views. Choose independent views when that matters. If the artwork overflows the frame, use the recovery review
to adjust the placement or frame size with the paid draw.

Underwear is part of the base, not a removable item, and may show through open clothing. **Nothing worn** requests plain bare skin
with nothing worn instead. These are generation instructions, not a guarantee of coverage; review the generated character.

Keep this tab open while PixelLab responds; you can keep dressing existing characters. After reopening, PixelDoll can resume requests with a
known job ID and reuse saved results. If a submitted request has an unknown outcome, generation stops for review in
**Activity**; it is never automatically sent again. **Try again** starts a new paid attempt and may incur additional charges.
Use **Open character** to make an item, move, or State. Direct item edits, image-based moves, and ordinary States can
start from the artwork. Skeleton fits and guided poses include the missing joint checks in the action's estimate and save
the results for reuse. Choose **Set up character…** from the character name menu to fit saved poses and connect the
standing views to PixelLab for templates.

## Use items from your other characters

Every finished item of your other characters (the ones saved on this device and the bundled demo) appears in the
wardrobe of every character, the demo included, in the same grid as its own items, after them. Each tile shows the
item as that character wears it, with its name only, and a people icon saying it comes from another character. Items
this character already has (same slot and description) are not repeated, nor items it is making right now; when several
characters have the same item, the one that fits this character best is listed. Fitted free items come first, then free
items not fitted to this body. Nothing needs saving, and showing them never spends anything. Every tile has a ⋮ menu: it
explains where the item is from, how it fits, and which moves lack frames. It also offers **Add to Wardrobe** and
**Make one for <this character>…** (priced in **New item** before anything is generated).

A tile's icons sit in its top-left corner, up to four to a row, in this order, and each explains itself on hover:

| Icon                    | Means                                                                 |
| ----------------------- | --------------------------------------------------------------------- |
| Check                   | Wearing                                                               |
| People, grey            | From another character, or copied from one                            |
| No-entry, red           | Can't be worn here (its tile dims)                                    |
| Puzzle piece, amber     | Not fitted to this body                                               |
| Warning triangle, amber | Check the fit, the item needs a look, or it was made for another body |
| Clapperboard, amber     | Missing frames in some moves that it can't follow; it hides there     |
| Crossed-out eye, grey   | Hidden by another worn item (its tile dims)                           |

Click or tap a shared item to preview it. In the **Equipped** picker, use **⋮** for its menu.
In the regular list, the menu opens with the preview. The tile says
**Preview only** while it is on. Choose another item or **Empty** to replace it or clear the slot. Previews clear when you
switch characters or reload. Choose **Add to Wardrobe** in the item menu to keep an independent item with its own colors
and settings. Both previewing and adding are free.

- **Same body**: the preview uses the original artwork and colors.
- **Main hand and Off hand on a different body**: when the frame size, camera, views and moves match, PixelDoll can fit
  the item to the target hand for free. Check the fit across moves before keeping it.
- **Any other body, frame size, camera or moves**: the preview shows the item as drawn for the source character. Its pixels are never scaled or moved.
  On the
  same frame size they keep their place in the frame; on another size the item keeps its own canvas, centered and
  standing on the same ground. A move with another frame count is spread over this character's frames, a move the item
  lacks uses one of the same kind (any walk for a walk), and a standing move shows the item's standing frame. Anywhere else
  the item has no art for, a move or a view, it is hidden, like any item's missing frames. The tile's hover text, its ⋮
  menu and its details name each of these and any moves it hides in, mark it **Not fitted** with the same glyph, show the other character's findings for the item (such
  as a grip in the wrong hand), and offer **Make one for <this character>**; exports list it among their warnings.
- **Missing frames:** any tile whose item has no art for some of this character's moves shows the clapperboard, saying
  "Missing some <move> frames" before you wear it; it hides there once worn.
- **Can't be worn:** only an item that would show in no frame here (it has no art for any of this character's moves and
  views) or could not be exported here (wider than 256 px) says so with the red no-entry icon; tapping it opens its ⋮ menu
  with **Make one for <this character>…**.
- **On the demo:** preview items directly. Adding one to Wardrobe or saving it with an outfit opens an editable copy of the demo.
  Bundled demo items are hidden on saved characters by default. To browse them, open **More options → Wardrobe settings → Hide shared items** and turn off **Adventurer (Demo)**. You can also change this preference while choosing a character or from the shirt button on the New character screen. It is saved in your browser. The demo's own gear and any items you have already copied stay unchanged.

A copy with the same standing views as its source gets moves added later like any item (a missing-frames notice with a
priced **Make it**). A free fit, or a copy whose standing views differ, has no standing design for this body, so its
missing-frames notice offers **Make one for <this character>** instead. An item worn without fitting is offered to other
characters too, but its original wins when both are listed. Deleting a character
only stops its items from appearing; copies already added to other characters stay. Items are shared within this
browser's storage only; export character ZIPs to keep backups or move characters to another device.

## Draw it yourself

Use **Import items…**, **Import moves…** or **Import states…** at the top of the creation screen. **From file…** imports your files. When a standing pose is available, **Draw…** opens Pixiful with your character underneath and works without a PixelLab connection. For a character, choose **New character → Import character… → Draw…**:

- **Item:** draw it over the character in each facing. **Save** adds it to the Wardrobe and puts it on, and says where it does not show: facings left blank, and moves when it has no joint to follow.
- **Move or State** starts each frame with Standing. Change any facing, using 1 to 16 frames for a move. Unchanged facings are left out. **Save** adds it like an imported move. If every frame in a facing only shifts the Standing artwork, its measured joints and anchors can move with it. Repainting the pose can hide worn items in that facing. Drawing never buys joint checks.
- **Character:** draw it standing on the floor line in each facing. The size, facings and camera view come from your New character form, including what it kept from before a reload, else from your New character settings. A size or facings the form holds that can't be drawn are taken from the settings instead. **Save** opens the import review to name and keep it.

Closing without saving discards the drawing and returns to the window you came from. Mirrored facings follow the facing they mirror.

The Import pages of New item, New move and New state, and **From file…** in **Try on → New looks**, also take plain images. They open in the same drawing surface, already placed on the character, so you can line them up before saving. An item takes one image per facing (named after it, like `east.png`, or one image for the facing shown); a move takes one image per frame, in file-name order. Each image can be up to 8 MB and 1024×1024 px, and its artwork must fit the character's frame. An animated GIF brings its first frame only.

For an item, **New item** and **Try on → New looks** also offer **From PixelLab…**: connect your account, then pick one of your finished **Objects** from PixelLab's Object Creator or an image from your **Gallery** on pixellab.ai. It opens in the same drawing surface, already placed: an object brings one image per facing it shares with your character (a single-direction object lands on the facing shown), and a gallery image brings its first frame for the facing shown. This only reads your existing artwork and spends nothing.

## Import an existing character

On the Characters screen, choose **New character → Import character…**. Importing is free and saves a new copy on this device.

- **From this device:** drop a PixelLab character ZIP (individual rotation and animation frames) or a PixelDoll export ZIP into the import window, or press **Choose files**, up to 64 MB. Preview it, give it a name, then press **Import character**. Plain images (PNG, GIF, WebP or JPEG) work too: one per facing, named after it (`south.png`, `east.png`), or a single image for South, each up to 8 MB.
- **From PixelLab:** connect your account to browse the characters returned by its library API, 20 per page. Use **Next** and **Previous** to reach the full account list; this is not a public catalog of everybody's characters. You can also paste a character ID or creator link without connecting. Select a character, review its preview, then import. This reads existing artwork; it does not generate or change anything in PixelLab.

Supported ZIP layouts:

| Layout                             | What it needs                                                                                                                                                                   |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Current PixelLab export            | `metadata.json` with its state/frame paths, plus those PNGs. State folders and frame filenames can vary because the metadata maps them.                                         |
| Older PixelLab frame export        | `metadata.json`, `rotations/<direction>.png`, and optional `animations/<move>/<direction>/frame_<number>.png`.                                                                  |
| PixelLab paper-doll download       | The website's layered download of a paper-doll character: `layers/paperdoll.json` with its base and slot layer PNGs.                                                            |
| PixelLab equipment export          | The API's equipment download of a paper-doll character: `outfit.json` with its `bare/` body and each item's layer PNGs under `items/`.                                          |
| PixelDoll ZIP with editable source | The ZIP contains an editable project and its original cells. Turn on **Include PixelDoll project** in Export, or use a character, item, move or outfit menu's **Download ZIP**. |

These layouts may sit inside enclosing folders. Several candidate enclosing character folders are refused rather than guessed. For a PixelLab character with multiple states, choose the **Standing pose**. Device ZIPs and PixelLab link or library imports select all available Moves and compatible States by default. A state drawn at another size or camera view can't add its moves to this character, so it starts unchecked with a note; import it as its own character instead. Uncheck anything you don't want. Moves keep their source state's appearance, including any clothes or hair. States containing only standing artwork add no invented animations.

**Also import as States** controls which compatible sibling artwork comes in as stills, independently of its Moves. Review the artwork before importing: baked-in equipment stays on the body and cannot be swapped like a PixelDoll item.

Arbitrary PNG folders, unrelated JSON formats, standalone spritesheets and custom frame naming without compatible metadata are not supported. They would need an explicit frame-layout mapper so directions, pivots and animation order cannot be guessed incorrectly.

**Cancel** closes the import before saving, including while a ZIP downloads or is being prepared. Pending reads are aborted where possible; late results cannot open a preview. Once **Import character** starts saving the local copy, Cancel is visibly disabled until that save finishes.

Imports keep their supplied directions and mirror settings by default. Open **Directions** in the import review and use the compass arrows to keep or skip views. Use the mirror button next to **W** to flip East into West. Turn it off before importing to keep original West artwork if supplied. If the ZIP only has East or West is already mirrored in the ZIP, turning mirroring off keeps the flipped West frames as an independent view. For a side-scroller, choose **Side-scroller 2** (East with a mirrored West) or keep East and West as two original views. Moves that have no artwork in the views you keep, such as a move PixelLab made only facing south, are left out of the import, and the review lists them.

After import or creation, open the character's **⋯ → Directions…** to use the same compass. Turning a saved mirror off keeps its visible frames and equipment as independent artwork. Turning a mirror on and saving replaces that view's previous frames; download a backup first if you want to keep the original artwork. None of these direction changes spends PixelLab credits.

Artwork uses a shared square canvas, at least 64 px and up to 256 px. Larger transparent padding can be cropped only when no visible pixels are lost; artwork is never rescaled. Existing clothes and hair in a PixelLab character are part of its base and cannot be removed as separate items, because PixelLab's character API and its character ZIP only contain composited artwork.

When you are connected, a character picked in **Import from PixelLab** also brings the equipment of every State it imports: PixelDoll downloads it free with your token and adds every item as a separate layer, on the standing views, State poses and every move it was drawn on. The standing State's outfit is worn as on PixelLab. PixelLab draws each State's gear separately: a piece with the same slot and the same name in two States becomes one item with each State's drawing; any other piece comes in as an item of its own, not worn, with the State's name added if its name is taken. A move only the equipment has comes in too. If that download fails, the character still comes in without its items, and **Try again** fetches them. If only another State's download fails or doesn't fit, only that State's items are left out, with a note. Without a connection, or for a character another PixelLab account made (PixelLab shares equipment only with its maker), only the body comes in. A paper doll's equipment ZIP (the website's **Export → Equipment spritesheets (ZIP)** or the API's equipment export) also imports on its own from this device, or adds its items to a character with **Import items**. Its base body becomes the character, and every slot variant becomes a wearable item in a matching category, drawn in PixelLab's order. The **Outfit** preset wears what the download shows the character wearing, and a headwear that PixelLab draws over whole hair (a crown) comes in with **Show all of Hair under it** turned on; **Base** shows the bare body. Only the base pose is imported, and a variant without artwork in the download is left out with a note. Standalone images import as a standing character only (see above); moves come from a ZIP or are added afterward.

If a move has different frame counts by direction, those direction groups appear as separate moves so no frames are dropped or repeated. Missing directions stay unavailable. PixelLab ZIPs do not provide playback speed, so imported animation frames default to 100 ms. Move names display spaces instead of underscores or hyphens; distinct moves remain separate even when their readable names match.

For a saved character, open its menu and choose **Directions…**. Turn off views on the compass, then choose **Review removal** to see what will be deleted. You can download a backup before confirming. This removes playable views from all moves and equipment, but keeps any original standing references needed for pose setup. Keep artwork for each move and item, and keep the original partner for any mirror you keep. This does not generate new views or replace artwork on saved characters.

Imports open directly in Customize. Items, Moves, and States that can check missing joints include the cost in their generation estimate. For optional full setup, open the character name menu and choose **Set up character…**. Setup finds missing joints (0.1 gen per unique check) and registers the standing views with your PixelLab account (0.25 gen). It keeps existing pixels, layers, colors, and outfits intact. The Cost estimate lists recorded setup spend.

Each character has its own fitted equipment layers. Imported and created characters use the same tools to make those layers, and can [use items from your other characters](#use-items-from-your-other-characters) when their bodies match.

Setup supports square 32–256 px humanoid frames with all four cardinal views or saved original views for reconnection. Missing views and empty frames are reported before spending. Little space above the head produces a warning about tall hair or hats, without rejecting a contained body. Clothes and hair baked into an imported base remain part of it, and must be described as such. After setup, new equipment uses the shared chroma-key, skeleton posing, quality checks and oversize weapon pipeline; new moves use the existing appearance and camera view. Original clips retain their measured joints; pose adherence is unavailable because those frames have no original requested pose to compare against.

Editable PixelDoll ZIPs carry the original rig, equipment keyframes, layers, colors and outfits. If a ZIP contains only game assets, export again with **Include PixelDoll project** to reopen it in Studio. Unknown or failed setup requests stop for review in **Activity** instead of being sent again after reload.

## Delete a character

Open the character, then character menu → **Delete character…**. The confirmation names the local character and offers **Export a copy** before deletion. Deletion removes its local items, outfits and changes permanently; its PixelLab original remains in your account. Pending generation work must finish or be dismissed first. The demo cannot be deleted.

## Add items

In **Wardrobe**, pick a category (Head, Hair, Body, or **More** for Face, Legs, Feet, Back, Main hand and Off hand), then
press **New <category> item**. Items of your other characters are listed after your own, marked with the people icon.
**Main hand** is the character's right hand (a sword or staff) and **Off hand** the left hand (a shield, lantern or bow);
one item of each can be worn together.

- **Two-handed items.** Turn on **Two-handed** in an item's ⋮ menu (free) for a greatsword, spear, staff or bow. A two-handed
  item takes both hands: wearing it takes off the other hand's item, and wearing something in the other hand takes the
  two-handed item off. The body is never redrawn, so the item stays drawn in its own hand; both hands hold it only in frames
  where the move brings the hands together (a slash, for example). In idle and walk it is carried in one hand.
- **Dual wielding.** Wear one item in each hand. To get a matching weapon for the other hand, choose **Make one for the Off
  hand…** (or **…the Main hand…**) in the item's ⋮ menu: it opens New item with the same description for the other hand, at
  the usual price. It is drawn again, so small details can differ.

1. In **Appearance**, describe the item, for example "leather hat", or tap an idea.
   **Item name** shows the suggested name until you type your own.
2. To guide the design with artwork, optionally drop one image on **Reference** or choose **Add image**. Use an image of
   the item by itself. Uploads bigger than the shown canvas are downscaled proportionally with a notice.
   To make a matching set, choose **Your items** beside **Reference** and pick something this character already has,
   for example the armor for new boots. It is used as you see it, with its current colors.
   A reference can change the estimate if it requires an extra batch.
3. Choose a **Slot**. Scroll the row for more choices. For held items, check the hand in the slot picker.
   When space and pose information allow, a subtle mark on the character shows the target area. Use the facing buttons to check other views.
   On a small stage, tap the direction letter to cycle through them.
4. Add an optional **Color**. Review your selections and the estimate on **Make item**. Check the actual fit after generation.

References accept PNG, JPEG or WebP up to 8 MB and the dimensions shown in the form. PixelDoll sends the image to PixelLab
when you generate. Removing an attachment from the form does not erase a previously submitted request.

Items are drawn for your own character. On the demo, use **Copy the demo body** to get an editable copy first.

**Make item** generates only the standing design, even if the character already has many moves. After reviewing the design,
open the item's **details**, choose **Generate item for move** when several moves are missing, and press **Make for …**
at its displayed estimate. The choices come from that character's actual moves, including imported and custom names.
There is no requirement for Idle or Walk. With no animated moves, there is nothing extra to generate.

The saved standing design is reused; the body is never regenerated by this action. Rigged characters pose the item with
the stored joints. Before rig setup, imported characters can instead edit the chosen frozen frames with the saved design
as a reference, including characters with only two or diagonal views. This can cost more than skeleton posing, and its
price is shown before spending. If a character has no identifiable complete standing move, creation stops before spending
and asks for standing views. Missing item frames stay hidden in preview and empty in exports, with a notice.

### Try on looks

In Preview, open **Wardrobe → Try on** next to **Equipped**, then choose **New try on** (**New** on narrow tiles).
The creator takes over the stage and sidebar, just like **New item**. Use **Back to Try on** to return to Wardrobe.
Reopen **New try on** for the same character to resume your draft before you reload or close the tab.

1. In **Appearance**, describe the item and optionally attach a reference image or pick one of **Your items**. Then pick a
   **Slot**.
   **Item name** follows the description unless you type your own. A batch numbers its individual looks.
2. Scroll to **Looks** or select its section link. Use the slider to choose how many previews to make.
   A 64 × 64 character starts with 16 looks for about 10 gens without a reference. **Advanced** lets you choose the AI
   model: Pro and Pro Flash make up to 9 looks in one request, fewer with a reference picture or a large character.
3. Check the model, look count and direction beside **Create looks** and the estimate on the button. All previews use
   that standing direction, even if you turn the character on the stage. Finishing a favorite in other directions can
   cost extra.

The looks arrive in a suitcase. Select it to open it beneath its row, and select it again to close it. Try on a look,
or use the equipped item and **Empty** to compare. You can move a look or an entire suitcase to Trash from its ⋮ menu.
Bring either back from **Settings → Trash**. If both are there, restore the suitcase first.

While the open suitcase is in view, Preview frames the look or equipped item you’re comparing.
**Empty** shows the slot when the character has landmarks for it. Click or tap outside to hide the
choices and keep trying the look. Tap the look on the character to return to its tile without adding
it to Wardrobe. To close the open suitcase and restore the outfit, press Escape or select the suitcase again.

Use **Random look** to try a look from any group. **Take off** restores the saved outfit. To make another group,
use **+** in the Try on header.

Choose **Add to Wardrobe** for your favorite. If PixelDoll needs to draw other standing angles, you’ll see the cost
before you commit. You can add the look to moves and other States from the saved item in Wardrobe. If the standing
angles are ready, **Add to Wardrobe · Free** saves it right away. The other looks stay in the suitcase.

### While it generates

The item's card fills in as PixelLab answers with its standing views, with a spinner on the
views still loading. Tap the item's tile in the wardrobe (or **Wear** on its card) to wear it while it loads; Preview,
Top-down and Side-scroller say "<item> loading — <directions>" until the rest arrives. A worn draft is only shown: it is not
saved, undone, put in outfits or exported until it becomes an item. Wearing another item or **None** in that slot takes it off.

### Review: Clean or Needs a look

Review is optional. A **Clean** item saves itself when it finishes; if you were wearing it, it stays on.
An item that **Needs a look** stays a draft with a badge until you decide. Use **Preview move** to inspect every generated
move and direction, including frame edges and the grip of held items.

- **Clean**: the generated coverage passed PixelDoll's automatic checks. This is not a guarantee of correct artwork.
- **Needs a look**: a check flagged something. The reason is listed, for example "The item touches the frame edge (may be
  cut off)", "The grip side is unclear; check the intended hand" or "Some body pixels were changed by the model". Play each move and inspect the
  flagged frames before deciding. Missing or malformed frame batches cannot be kept; complete artwork with appearance
  warnings can be kept explicitly, and those warnings remain visible on the saved item.

Then choose **Keep it**, **Try again** (starts another paid attempt, in gens or dollars) or **Discard**. These stay
available on any draft that has not saved itself.

Held-item **Details** also report raw body differences before alignment. Ordinary redraw shifts can cause them, so
this information does not change automatic saving or start another paid attempt. When inspecting a suspicious grip,
compare the weapon on the original body: removing the model's temporary body colors can leave the weapon detached.

## Dress up

- Tap an item in the wardrobe to wear it. One item per slot: wearing a new hat takes the old one off. Tap **None** to empty
  a slot.
- **Random look** (shuffle icon) picks a random outfit.
- **Details** in an item's ⋮ menu opens the item window. Pick a move and facing at the top; tap any facing to see it full
  size. **Moves & States** draws the item for missing moves (tick several to generate them together), **Quality** shows
  what the checks found and fixes one view, and **Outfit** sets its layer order and which categories it hides while worn,
  with a preview of the outfit beside them. Headwear trims the hair under it to what hangs below its edge; turn on
  **Show all of Hair under it** for a crown or circlet that should leave the hair whole. Its own ⋮ has Recolor, Rename, Create a variant and Move to Trash.
- **Moves without an item's frames:** instead of hiding there, an item can show its Standing frame moved with its joint
  (**Follow**), and held items also turn with the forearm. Weapons, shields, headwear, hair, face and neck accessories and
  back items follow by default; set **Hide** or **Follow** under **Moves & States** in Details. Followed frames are approximate
  and exported as they look in Play mode; generate the move for exact frames. A move without joints still hides the item.
- **Undo** and **Redo** are in the toolbar (Ctrl+Z, Ctrl+Shift+Z). Besides dressing, they cover renames, moving an item to
  another slot, the move description, Adjust frame, Directions, Fix frames and Match item colors. Each character keeps its
  own history while the page is open. A step that something newer has changed since (in this tab or another) is refused
  and stays, rather than overwriting that change.
- **Outfits**: press **Save current look** and give it a name. Outfits are exported too, so your game can switch between them.

Changes save automatically in this browser on this device. If storage fails, follow the visible error and retry. Export
a copy for backup; clearing browser data removes local projects.

## Recolor

Open the **Colors** tab. Pick a swatch for each color of the item (or of **Character colors**), or **Pick any color**.
A bare body has **Skin**. A character drawn in a gray or white shirt and shorts also has **Shirt** and **Shorts** (PixelDoll
splits a single shared gray when you first open it; nothing is regenerated), and **Details** for the grays that are not
clothes, such as the eyes and gray hair. Characters first opened before **Details** was added keep only the two.
**Original** restores one color and **Reset** restores them all. Recoloring swaps exact colors,
so pixel art stays crisp, and it is free.

If a saved item's new frames contain nearby steel shades outside its existing palette, the **Item** sheet may offer
**Match item colors · Free**. Select the move and facing view first, then review the displayed pixel and frame counts.
It matches only small, unambiguous neutral color differences to that item's existing palette. Other views and moves,
body pixels, existing palette colors, material ramps, saved recolors and quality warnings stay intact. Larger or ambiguous differences
remain unchanged. This runs locally and makes no PixelLab call; export a backup before editing artwork.

## Fix frames

Any frame can be fixed by hand in your own pixel editor (Aseprite, Pixelorama, Piskel or similar). Open **Fix frames…**
from an item's ⋮ menu or its **Item** sheet, or from a move's ⋮ menu in **Moves** for the body. Pick the body or an item
and a move, then **Download PNG** (a ZIP with one PNG per layer for items drawn in front of and behind the body). Rows are
directions and columns are frames; keep the size and grid, and the file names of a ZIP. The colors are the original
colors, so Recolor keeps working. **Import edited PNG** shows what changed before anything is saved, then
**Replace · Free** saves it. The toast offers **Undo**, and **Restore originals** puts every edited frame back later.

A direction that mirrors another follows it: edit the source direction, or turn off mirroring in **Directions** to edit
it on its own. Items fitted to the body stay worn after a body fix; check them on the changed frames. Checks are not run
on edited frames, so the item shows **Edited by you**. This runs locally and makes no PixelLab call.

## Add a move

Open **Moves → New move…**. Describe a motion, such as "jumping in place", or choose a ready-made **Action** below the
description. Ready-made actions such as **Walk**, **Jump** or **High kick** are grouped by type and show their frame count;
the list depends on the character's body. They use PixelLab's own motion and starting pose, so there is nothing to set up
first. An action the character already has is redrawn. **Use as custom action** turns the chosen action into text you can
edit. **Advanced** has the AI model and, for some actions, optional extra wording.

Some attack actions can paint effects or distort limbs. The form says so before you generate, and you review every move
before saving it.

When **Motion example** appears, press Play to see a sample. The stage shows the starting pose. Check the frame count
and whether it loops in **Timing**. Your animation becomes available for review after generation.

Choose **⋮ → Make copy with new motion…** on a saved Move to start with its motion prompt and its saved starting frame when available. Give the copy a name, adjust the motion, and review the generation before saving it as a separate Move. To replace directions on the original, open **View and edit… → Frames & quality → Redraw**.

The starting frame settings below apply to custom actions.

**Start from** normally uses Standing. Pick a State to use its still, or a Move to use its last saved playback frame.
Select a thumbnail to change frames. On a wide screen, select the source on the stage to return to the picker. The selected frame
needs artwork and measured joints in every requested facing. PixelLab may change the pose slightly in the first
generated frame. Redraw keeps the saved source views unless you select another source.

When a description opens in a pose, such as "While seated, wave", New move may suggest a saved State with that pose, or ask which pose to start in. The suggestion is free, changes nothing until you choose it, and reads common English opening phrases only. In another language, or with other wording, pick the State under **Start from** yourself.

For a newly generated State with no joint measurements, select it under **Start from** in New move. Choose **Check joint fitting cost**, then **Measure joints** if you want to proceed. Check the marks on each view before choosing **Save joints**. This is a separate charge from generating the Move. Saving joints doesn't change the State's artwork or fit equipment.

Check the move name and estimate on **Generate**. For a custom motion, the name follows your description.
This purchase covers only the character's motion. In **Review move**, play or step through the new frames and check
each direction. Choose **Save move** or **Replace move** when it looks right. If any items can be animated, the optional
item picker opens with nothing selected. Each item has its own estimate, and the total updates as you select items.
Click **Animate** with the selected count to request those frames, or **Done** to finish without spending more.
Items you leave out stay hidden in that move until you make them. A worn item without
frames for the current move shows a note on the stage with **Make it** and its price.

**Queue another move** lets you set up the next move while one is running. Moves run one at a time. Completed reviews
stay in **Moves**, even after reloading, and don't hold up the queue. If a move fails, the queue waits: **Try again**
continues with the queued moves, **Start over** drops them.

Moves are added to your own characters (not the demo), using their existing direction policy. Older mirrored characters
stay mirrored; the new-character setting does not rebuild their frozen artwork.

To repair an existing move, choose **Redraw** from its menu in **Moves**, then use the **Directions to redraw** compass. Views with failed body
checks are selected initially. The current move and its fitted equipment stay in place until you accept the replacement.
Only the replaced views lose their old equipment frames. Animate selected items there or use **Make it** later.
Visual warnings don't stop you from saving or replacing a move. Missing frames or invalid joints still prevent saving.

## Save or edit a pose

Choose **⋮ → Make copy with new pose…** on a saved State to use that pose as the source for a new one. Leave the description and reference empty to redraw the same pose, or describe a new one. Check the estimate, generate, and review the result before saving. For Standing artwork, use the character's **Make copy with new look…** action.

Choose **States → New state**, or use **Create state from…** in a Move's menu to start with that Move.
The description decides what happens: leave it empty to save the starting pose as it is, or fill it in to draw a new one.
Under **Start from**, pick the starting pose and, for a Move, choose a frame by thumbnail or use the stage arrows on wide screens. Check the facings. The optional **State name** previews an available name based on the source,
pose idea or description. Enter a different unique name to override it.

- **Left empty**, it saves the selected body frame locally with **Create state**. This is free. Studio switches to
  **States** and previews the saved pose. Equipment isn't copied or borrowed from Standing.
- **With a description, a pose idea or a reference**, PixelLab draws a new pose and charges for it. It saves a new state and leaves the original alone.
  **Advanced** offers **Consistent pose changes** (Pro), **Clean pose edits** (Pro Flash) and **Rough pose drafts** (Pixen).
  Pro Flash uses an attached reference in place of written instructions. Pixen does not take a reference.
  Connect to see the estimate. Check the source, model, any joint checks and price before **Generate state**.
  Pro can create a State in your PixelLab account when it can verify the managed source and you provide no reference.
  Check the planned route shown for your selection. Review the generated views before saving.

If a request stops, check **Activity** before trying again. For a partial local edit, use the original PixelLab key and
choose **Check remaining cost** when offered. **Generate remaining views** keeps completed views and sends only those
that haven't been queued. This option requires a verifiable submission history. PixelDoll won't switch to another
paid route after submitting. Discarding does not refund generations or delete a State from PixelLab.

Deleting a State removes its own frames and fits. Finished Moves that used it stay available. Generic runtime exports
include States and Moves. Engine formats limited to specific animations may omit additional States.

## Repair an item

For an accepted item that has bad frames, pick the move and facing at the top of the item window, then use **Repair this
view** (keeps the design) or **Redraw this view** (a new attempt you compare before keeping) under **Quality**. Both
redraw that item's frames on the frozen body, leaving the other views and moves alone. Review the displayed estimate before starting. Failed quality checks keep the previous item frames;
successful generation still needs a visual check for grip, missing parts and extra blades. Grid estimates include
protected design references and the actual submitted canvas size; large 96px grids can cost more than small 64px grids.

If a body render finished but its joint measurements failed, the failed move may offer **Retry joint checks**. This
reuses the exact completed body images and runs only unfinished measurements, sequentially. Review the count and cost:
an unknown earlier request may already have charged. Each click records a separate explicit recovery attempt; reloading
does not grant another retry of an unknown result. **Generate new frames** instead starts a new body attempt.

A failed repair with otherwise valid poses may offer **Match body colors**. It reuses completed renders and makes only
small, unambiguous changes to nearby colors from the standing reference. It preserves shapes, leaves larger or
different-hue changes alone, and measures changed images again. The displayed cost includes those measurements and
selected equipment posing. The previous body remains if any quality check still fails.

## Library backups

Choose **Settings → Library → Back up library** to download saved characters and their artwork. The ZIP can contain
personal artwork and prompts, so share it only with someone you trust. Preferences, jobs, and drafts are not restored.
Use **Restore from backup** to review what will be added or skipped before confirming. Restore never replaces or deletes
existing characters. If a character with the same ID has changed, its backup becomes a separate copy. A character missing
artwork it shows is skipped while the rest restore, and undo history the file lacks is left out.

**Download archived data** preserves records this version cannot edit. You can also include it in a library backup.
Archives retained from other backups can be downloaded one at a time, even when they cannot fit in a single library backup.
When restoring, choose **Keep archived data for future downloads** to retain it without adding it to the editable library.
Treat the archive as private: it preserves old records as stored and cannot identify every credential they might contain.

To troubleshoot with an isolated copy, enable **Developer mode** in **Settings → Developer** and open the backup-copy
picker there. Drop the ZIP in the box or click the box to choose it. The
`?workspace-copy` address also opens the picker when Developer mode is enabled. You can inspect or change the temporary copy
without changing your own library. PixelLab starts disconnected, and no jobs from the ZIP restart. To reproduce a PixelLab
issue, choose **More options → Connect PixelLab** and enter your own key or select **Use saved key** if this browser
already has a remembered PixelLab key for this site. Pages hosted at the same web address (origin) share that saved key.
Either choice connects only this tab and does not change the saved
key. You need to connect again each time you open or reload a copy. Any new generations use the account you connected.
Choose **Forget key** in the copy to disconnect without changing your saved key.
Forgetting your key in the main Studio also disconnects the copy. To test with another account, open a fresh copy
so pending work cannot carry over to the other key.
Wait for generations to finish and export any results you want to keep before closing or reloading. Leaving discards
the copy, its edits, its jobs, and its key, but does not cancel or refund work submitted to PixelLab. If a tab closes
mid-generation, check your PixelLab account before manually retrying: the original job may still count against your
usage. Your browser may warn you before leaving while jobs are in progress. This is not a backup restore or merge.
Unreadable ZIPs cannot be opened. Backups are limited to 64 MB, 5,000 files, and additional artwork and record limits;
for larger libraries, export individual character ZIPs. Uncommitted edits outside the current character are not included.

### Keep library backups in a synced folder

1. Choose **Back up library** and save or move the downloaded ZIP into a folder shared by
   [Syncthing](https://syncthing.net/) or another file sync tool. Give each backup a distinct date or time in its filename
   so it stays separate from older copies.
2. On the other device, wait for the ZIP to finish syncing. In PixelDoll, choose **Settings → Library → Restore from backup**
   and review what will be added before confirming.

Share the ZIPs only with devices you trust. Keep another copy outside the synced folder because deletions can spread to
every device, including [receive-only Syncthing folders](https://docs.syncthing.net/users/foldertypes.html#receive-only-folder).

Use **[Project folder](#publish-to-a-project-folder)** to keep exported game assets up to date in a local folder, including
one managed by a file sync tool. For automatic syncing of the editable PixelDoll library, use [Cloud Sync](#cloud-sync).

## Cloud Sync

Cloud Sync keeps a copy of your saved characters in Google Drive, Dropbox, or a private GitHub team library. It is
optional. PixelDoll saves on your device and syncs while the app is open.

Cloud Sync sign-in is available in the browser and installed PWA. To move characters between PixelDoll Desktop and your browser library, use a Library backup.

1. Choose **Settings → Cloud Sync → Connect Google Drive** (or **Connect Dropbox**).
2. Sign in on Google's or Dropbox's own page and allow access. PixelDoll can use only its own folder: **PixelDoll** in
   Google Drive, or **Apps/PixelDoll** in Dropbox.
3. Back in PixelDoll, your library uploads by itself. On another device, connect the same account and it downloads.

If browser storage was cleared, open **More options → Settings → Cloud Sync** and reconnect the same account or team
repository. You can also use **Import a downloaded copy** there.

With PixelDoll open, saved edits usually sync after five seconds. It checks for remote changes on open and then
every one to five minutes, depending on activity. Offline work syncs when you return online. If the same item was
changed on two devices, the section shows **Needs your attention**. Choose **Keep this one**, **Keep the other** or
**Keep both**. A saved edit wins over a concurrent deletion. **Restore an earlier version** lists earlier saves with
available artwork for a character in your library. For characters deleted on this device, use Trash while the entry is
available. A remote deletion waits while the character is open in another tab on this device.

**Disconnect this device** stops syncing here and keeps the cloud copy. To withdraw access from every device, open
**Manage connected apps** and remove PixelDoll in your provider account. **Delete cloud copy** removes the Cloud Sync files
from the active cloud folder. Your provider applies its own retention rules. Work on your devices stays. Other connected
devices may upload it again. If you ever lose
access to the connection, download the PixelDoll folder from your cloud storage and use **Import a downloaded copy**.
Drafts, PixelLab keys, settings and the generation history stay on each device. See the
[privacy policy](https://pixeldoll.app/privacy.html).

### GitHub

Choose a private dedicated GitHub repository in **Settings → Cloud Sync → GitHub team library**. Install the PixelDoll GitHub App only on the repositories you intend to use. Confirm the destination before connecting. Existing local characters can be uploaded to the team library when you have write access. Read-only access downloads the library and keeps your edits on this device. A teammate with write access can resolve team conflicts, restore earlier versions, and rebuild a missing library after confirming the repository. Use separate browser profiles to keep a personal library and a team library separate. The first upload can take several minutes for a large library. To remove it, disconnect all collaborators and remove the PixelDoll App's access to the repository before deleting the `pixeldoll-sync` directory in GitHub. Earlier copies remain in Git history. To recover from a repository ZIP, choose **Import a downloaded copy** in Cloud Sync. After disconnecting the team library, **Sign out of GitHub** removes this browser's GitHub grant. Keep the grant to continue exporting to GitHub.

Connect GitHub once in **Settings → Cloud Sync**. From **Export**, choose the desired game format and **Commit to GitHub**. Select a repository, branch and folder, then review the destination. The commit contains the game export files. Choose **Include PixelDoll project** to add the editable project to a downloaded ZIP. If the folder exists, the new export replaces its contents. A protected target can use a pull request, and GitHub handles review and merge. The Project folder and Download ZIP destinations are also available.

## Export

Open **Export** from the toolbar or **More options**, choose an **Export format**, and download the ZIP.
**Game engines** lists Godot, Unity, GDevelop and RPG Maker. **JavaScript frameworks** lists Phaser, PixiJS and JavaScript.
**Assets** lists Aseprite and PNG + JSON.
Export is free and runs on your device. Select **Include PixelDoll project** when you want to import the ZIP back into PixelDoll later.
In **Settings → Export**, **Include direction strips** adds horizontal PNGs to PNG + JSON ZIPs and linked project folders for importers such as GameMaker.
In Export settings, **Include dressed character sheets** adds a ready-made sheet per outfit and clip.
Linked project folders publish the same character asset paths and omit editable PixelDoll source.

A layered ZIP holds `manifest.json`, a `README.txt` quick start, `AGENTS.md` for AI coding agents and these folders:

- `layers/<item>/<move>.png`: one sheet per item and move. Rows are facing directions and columns are frames.
  `layers/base/` is the character's body, and a part drawn behind the body ends in `.behind.png`.
- `outfits/<outfit>/<move>.png`: the finished character per outfit, with **Include dressed character sheets**.
- `strips/<item>/`: one PNG per direction row, with **Include direction strips**. GameMaker names sprites after these
  files, such as `knight_red_cape_walk_south_c6e2_strip6.png`; the short code before `_strip6` belongs to the
  character, so several characters can share one GameMaker project.
- `.pixeldoll/`: the editable copy, with **Include PixelDoll project**.
- A folder for the chosen engine, such as `godot/` or `unity/`.

Folder and file names use the **Export ID** of each character, item, outfit and move, which starts as a readable form of
its name. Change it in **Rename**; a game that already uses the old ID needs the new one. The body is always `base`,
so an item you name Base exports as `base_2`. The downloaded ZIP is named after the display name, such as
`Jorge.pixeldoll.zip`.

Shared equipment used in the current look or a saved outfit ships with the ZIP.
The Export sheet lists that artwork. Saving a look keeps the previewed artwork with the outfit so it can be worn after the
source is removed. Save an outfit or add the item to Wardrobe to include it in linked project updates.
Unused shared offers stay out of the export. Layered exports also include saved wardrobe items for equipment swaps.

If some frames or equipment are missing, check **Export notes** for what was left out. Build warnings also appear in
`README.txt` inside the ZIP and the published Project folder. Accepted artwork findings name the item, move and
facing to inspect.
If the selected format cannot be built, or the export is too large, **Download artwork ZIP** saves the source PNGs
PixelDoll can read, along with a frame list. It does not include full alignment or game settings and is not a game-ready
export or an editable PixelDoll copy. If there is no readable artwork, there is no ZIP to download.

Each format ZIP has a `README.txt` with a quick start for that engine. Copy the whole folder into your project (for RPG Maker, only
the PNG files go into the characters folder).

Godot includes a native scene, animation resources and an equipment runtime. Unity includes an Editor importer that creates
a layered prefab, sliced sprites and animation assets. Follow its package requirements before importing.
GDevelop includes an editable project with registered Sprite frames and an embedded
controller event: open `gdevelop/game.json` and Preview, or follow its README to copy the objects and event into your project.
These integrations keep the layers synchronized and expose equipment and outfit controls.

Use the version button on the **Phaser** card to choose your integration:

- **3 & 4** includes shared PNG sheets and a Container runtime that builds atlases in memory for Phaser 3.80 or later and Phaser 4. Serve your game over HTTP.
  Follow `phaser/README.txt` to load the character.
- **AE** is the default. It includes layer sheets and a runtime for Phaser Game Agent projects. Follow
  `phaser-ae/README.txt` to register the assets in `game/manifest.json` and load the character.
- **JavaScript:** Serve the exported files over HTTP and open `javascript/example.html`. Import `javascript/paperdoll.mjs`
  in your game for equipment, palettes and playback with any renderer. See `javascript/README.txt` for the API.

### Try the runtime in Godot

To try the bundled Adventurer in a blank Godot 4 project, extract its Godot ZIP into `res://characters/Adventurer/`.
Attach this script to the root of a new Node2D scene and run it with **Run Current Scene** (F6).

```gdscript
extends Node2D

func _ready():
    var doll = preload("res://characters/Adventurer/godot/Paperdoll.tscn").instantiate()
    doll.position = Vector2(160, 120)
    add_child(doll)
    doll.play_anim("walk", "south")
    doll.set_preset("base-only")
    doll.equip("main_hand", "sword_steel")
```

Change `"sword_steel"` to `""` and run the scene again to see the same walk with an empty main hand. For your own export,
look up the IDs in `manifest.json`. Use nearest-neighbor texture filtering and place sprites at whole-pixel positions
to keep the art crisp.

![A helmet-and-sword outfit in four directions during a slash animation rendered in Godot 4](media/godot-render-slash.png)

_A separate Adventurer outfit playing Slash in Godot._

To support attacking while walking, turn on **Moving attack layers** in Export for a supported engine, then enable
layered playback in your game. See the [action-layer runtime options](architecture/javascript-runtime.md#one-shot-actions-over-a-loop)
for the API and artwork requirements. The runtime layers only over a walk playing in the attack's facing, with
matching art and no blocking gear. Your game decides the rest, such as whether the character is grounded, unmounted
and actually moving.

### Play your Play mode animations in a game

The **Play mode** settings in Top-down and Side-scroller choose which animation the character uses to stand, walk, run,
jump and attack. They are saved in the character, with **Walk while attacking**, **Riding pose** and
**Attack with**, so its copies, editable ZIPs, backups and Cloud Sync keep them. A demo's choices stay on this device,
because backups and Cloud Sync leave the demos out. Exports for Godot, Unity, Phaser, Phaser AE, GDevelop, JavaScript
and PixiJS carry the animation choices, so the game can play an action the same way Play mode does, with the same code.
Ask for the action and a direction or the movement itself:

```gdscript
doll.play_role("walk", "north-east")
doll.play_role("walk", input_vector)
doll.play_role("idle", Vector2.ZERO)
```

A character without an Idle can still breathe: choose **Gentle breathing** for Idle. It is free and made from Standing,
with whole rows of pixels moving down by 1 px, and exported games play it as an animation named `standing-breathing`.
A character that rides stands still instead, and RPG Maker sheets do not hold it.

The runtime uses your choice, or its fallback when the character has no such animation (Run uses Walk, for example),
and turns to the nearest view that has art, so a character with only east and west views walks east when asked for
north-east. For a side-scroller, turn on `side_scroller` so attacks show only side views, as the Side-scroller does.
The other engines use `playRole` and `sideScroller` (`PlayRole` in Unity). Play mode's run speed and jump timing
stay in PixelDoll. A full export includes the mount's placement in `mount.json` when it can be read, except for RPG
Maker; your game implements riding itself. Each export's README and AGENTS.md give the details.

Ask for an attack again in a new facing and it starts over. To steer an attack played with `play_role` without losing
its progress, resolve the role and turn with `set_direction` when the pick is the clip already playing; a different clip
starts over. An attack played over the walk with `play_action` keeps the facing it started with. Gear that
lacks art for part of a clip in a facing is hidden for that whole clip in that facing, so it never blinks, and it shows
again where it is complete.

### Export finished sheets or editable artwork

RPG Maker has no equipment layers, so it gets one finished walking sheet per outfit (current look and saved outfits), at your
character's own size: the standing view and the walk steps picked from your walk move. Choose **RPG Maker**; it uses **Standard**
(one file works in MZ, MV, VX Ace and VX). For RPG Maker XP or Pokémon Essentials, open the version button on the card and
choose **XP**. If more than one walk is available, use **Walk move** to choose the steps for this export. **Export notes** lists the Moves and States that don't contribute any frames to the sheet.
Copy the PNG files into your project's characters folder; the zip's README names it. It needs front, side and back views and does not include diagonal views. RPG Maker 2000/2003 need 24 × 32 cells, which would mean
scaling, so they are not supported.

The selected format's description stays visible; hover a card for more detail. Arrow keys move between native radio choices.
GameMaker is deferred until native runtime verification is available. Unreal is not currently an export option.

Use Aseprite for an editable layered animation, or PNG + JSON for other engines and custom runtimes such as MonoGame.
The JSON records each layer's size and pivot, frame timing, direction order and equipment rules. Your integration must read
those rules to preserve the paperdoll; importing images alone does not reproduce equipment behavior. Finished character
sheets are useful when your game does not need to swap equipment. See the [2026 target review](research/export-targets-2026-10-23.md)
for why there are dedicated exports for these engines and when more would be useful.

### Publish to a project folder

On supported desktop browsers such as Chrome or Edge, open **Export** and choose your engine or asset format first.
Then open **Project folder → Choose folder…** and grant access to your game's asset folder. You can also reach
**Project folder** under **Settings → Export**. Linking publishes the selected format into a character subfolder.
With **Update automatically** on, saved changes publish there as you work. Follow any engine-specific steps shown
under **Project folder** to bring those updates into your game.

In PixelDoll Desktop on Windows, **Choose folder…** opens the system folder window. Desktop remembers that folder
across restarts, so it never asks you to Reconnect. An AI app can also ask you to link one: answer in the AI app by
opening the folder window or typing the folder's full path.

If files change outside PixelDoll, open **Review** to see which files need attention before publishing. Download a ZIP
on browsers without folder access.

Publishing keeps existing files. Turning off a file option stops publishing those files. Copies already on disk stay
there, including older strips, sheets or editable copies. To reopen the current character in PixelDoll, download a ZIP
with **Include PixelDoll project**.

## Good to know

- **Activity** (toolbar) lists running jobs with **Stop** and **Cancel**, and your balance.
- **Report a problem:** **More options > Help > Report a problem** opens the public GitHub issue form in a new tab.
  A GitHub account is required to post. PixelDoll does not send app data or add anything to your clipboard or report.
  Describe what happened and how to reproduce it, but leave out API keys and private information.
- **Report** beside an error previews a public report with only app, browser and error facts. Under **Add private
  details** you can tick what would help with that error, such as the prompt, request settings, full error text or images
  sent to PixelLab; nothing private is added unless you tick it, and your PixelLab key is always removed. Images cannot
  travel in the link: save them and drag them into the GitHub issue.
- Failed character creation, moves and setup stay stopped after reload. Open their progress sheet to review the error;
  use the explicit retry/resume action or dismiss it. Reloading does not retry a recorded failure.
- With PixelDoll open in two tabs, one tab runs the jobs (the other shows "Other tab" beside Activity). Keys are not passed between tabs.
  Connect in the active queue tab, or close it to let this tab take over. A blocked generation action opens **Activity**
  with this guidance and keeps the form draft.
- Parallel jobs use maintained plan defaults: Free/Trial 1, Tier 1 8, Tier 2 10, and Tier 3+ 20. Unknown plans use a
  fallback of 3. Activity shows a short “jobs at once” footnote; there is no setting to change.
  If PixelLab is busy with work from its website, Aseprite or another app, your requests stay queued and retry after a
  wait. Accepted generations keep running; unknown outcomes are not automatically resent, to avoid duplicate charges.
- A Free/Trial key is valid. You can create characters and body moves with Animations V3 or the built-in Skeleton V3 motions, subject to
  generation limits and availability. With sufficient balance, you can also use reviewed Pro edits for local States
  and appearance, item sheets for existing equipment, and **Redraw item**. New equipment, outfit transfer, masked inpainting and
  standalone PixMiniMax (including described Skeleton V3 motions that use it) need Tier 1 or higher. Described motion
  that PixelLab runs on a registered character is not limited by that PixMiniMax rule. Dressing with existing artwork, recoloring and exporting work locally. A workflow that requires a
  higher tier is blocked before its first paid request.
- Keys: Space play/pause · 1–4 face south/east/north/west (1–8 on 8-direction characters, in the order of the direction
  buttons) · 0 all directions · , and . step one frame.
- **Offline?** The offline banner pauses new submissions and polling until the connection returns. Requests already sent
  to PixelLab may finish and charge while you are offline. Known jobs can resume; unknown paid outcomes stop for review
  rather than being sent again. Once the app files are downloaded and you relaunch, saved characters, the demo,
  dressing, recoloring, outfits, device import and export also work after an offline reload. PixelLab generation,
  account information, its library and remote artwork need a connection. Imported characters are local snapshots.
- **Install:** on a computer, **More options > Get PixelDoll Desktop** opens **Settings > AI apps**, which offers the download
  for your system when one is available. Desktop is the app AI apps such as Claude Code and Codex connect to. A browser with
  WebMCP turned on shows **More options > AI apps** instead, where AI in that browser can use the open tab. **More options > Install web app**
  appears when your browser offers an install prompt and installs this browser app; on a computer browser without WebMCP
  it notes that AI apps need PixelDoll Desktop.
  **More options > Help > Web app installation help** explains manual installation and reports offline-file readiness.
  On iPhone or iPad, use Safari's **Share > Add to Home Screen** and enable **Open as Web App** if offered; Safari on
  Mac offers **Add to Dock**. Install promotion hides once installation is confirmed or PixelDoll launches as an
  installed app. A used or dismissed prompt stays unavailable until the browser offers another one.
- **Updates:** when you open PixelDoll online, it can reload automatically if an update is ready within 15 seconds of
  the app appearing. You can use the app immediately. Starting to use it, switching away, or going offline ends automatic
  reloading for that launch. Updates that need your approval show an **Update to v…** notice for 15 seconds. Hovering or
  keyboard focus keeps it open; it remains available from **More options** after the notice closes. Click when ready;
  only this tab reloads. Finish and close panels, save or cancel an outfit name, and finish or dismiss pending generation
  work first. Saved characters and outfits stay; the view and undo history reset. A session-only PixelLab connection
  needs reconnecting. Failed saves or incomplete downloads prevent the reload. PixelDoll checks for updates when it
  opens, returns to the foreground, or reconnects, and once an hour while visible. A pushed commit must finish
  deployment before it can be detected.
  If **Update paused** persists, choose **Update now** in the dialog. It opens the verified release in a new tab and
  keeps your work open in the original tab. If the browser needs another click, choose **Open updated app**.
  On older versions, once the update says **Available**, finish any work,
  close every PixelDoll tab and installed window, then reopen PixelDoll in the same browser profile.
  If an immediate reopen still shows the old version, quit and reopen the browser.
  If a download keeps failing while connected, finish your work, then close every PixelDoll window and reopen.
  More device storage may be needed; clearing PixelDoll site data also deletes its local characters.
- PixelLab may decline some descriptions. Try different words.
