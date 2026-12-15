# PixelDoll brand assets

Use these logos and icons to link to PixelDoll, feature it on your site, or write about it. Every download link opens the
file from [pixeldoll.app](https://pixeldoll.app/). Save a copy to your own site instead of hot-linking it.

## Logos

The logos have transparent backgrounds. Choose the file that matches the surface behind it: the `-light` files are for
light backgrounds. The previews below follow your GitHub theme.

| Logo | Best for | Download |
| --- | --- | --- |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../app/public/brand/inline.svg"><img src="../app/public/brand/inline-light.svg" width="186" alt="PixelDoll inline logo"></picture> | Headers, footers, sponsor rows and text links | [Dark background](https://pixeldoll.app/brand/inline.svg) · [Light background](https://pixeldoll.app/brand/inline-light.svg) |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../app/public/brand/stacked.svg"><img src="../app/public/brand/stacked-light.svg" width="140" alt="PixelDoll stacked logo"></picture> | Centered placements, cards and README headers | [Dark background](https://pixeldoll.app/brand/stacked.svg) · [Light background](https://pixeldoll.app/brand/stacked-light.svg) |

## Icons

The icons carry their own charcoal background, so they work on any surface.

| Icon | Best for | Download |
| --- | --- | --- |
| <img src="../app/public/brand/icon.svg" width="80" alt="PixelDoll icon"> | Avatars, app tiles and square links at 32 px and larger | [SVG](https://pixeldoll.app/brand/icon.svg) · [PNG, 1240 px](https://pixeldoll.app/brand/icon.png) · [PNG, 512 px](https://pixeldoll.app/icons/pwa/icon-512.png) · [PNG, 192 px](https://pixeldoll.app/icons/pwa/icon-192.png) |
| <img src="../app/public/favicon.svg" width="32" alt="PixelDoll small icon"> | Favicons and inline icons from 16 to 24 px, drawn with heavier details | [SVG](https://pixeldoll.app/favicon.svg) · [ICO, 16 to 48 px](https://pixeldoll.app/icons/pwa/favicon.ico) · [PNG, 16 px](https://pixeldoll.app/icons/pwa/favicon-16.png) · [32 px](https://pixeldoll.app/icons/pwa/favicon-32.png) · [48 px](https://pixeldoll.app/icons/pwa/favicon-48.png) |
| <img src="../app/public/icons/pwa/maskable-192.png" width="64" alt="PixelDoll maskable icon"> | Home-screen and launcher icons that the platform crops | [Apple touch, 180 px](https://pixeldoll.app/icons/pwa/apple-touch-icon.png) · [Maskable, 512 px](https://pixeldoll.app/icons/pwa/maskable-512.png) · [192 px](https://pixeldoll.app/icons/pwa/maskable-192.png) |

## Social preview

<img src="../app/public/og.png" width="480" alt="PixelDoll's Adventurer in three outfits below the PixelDoll logo">

A 1280 × 640 banner for articles, link cards and announcements. [Download PNG](https://pixeldoll.app/og.png).

## Colors

| Color | Hex | Use |
| --- | --- | --- |
| Charcoal | `#111317` | Icon background |
| Ivory | `#FFF3D9` | P and "Pixel" on dark backgrounds |
| Copper | `#BE6C32` | Character and "Doll" on dark backgrounds |
| Espresso | `#241D1B` | P and "Pixel" on light backgrounds |
| Bronze | `#AD723A` | Character and "Doll" on light backgrounds |

## Link to PixelDoll

Save both inline logos to your site's `/brand/` folder. This example follows the visitor's system theme. If your site
has its own theme switch, use the file that matches the actual background instead.

```html
<a href="https://pixeldoll.app/">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="/brand/inline.svg" />
    <img src="/brand/inline-light.svg" alt="PixelDoll" width="155" height="44" />
  </picture>
</a>
```

When you don't know the background, use the icon:

```html
<a href="https://pixeldoll.app/"><img src="/brand/icon.svg" alt="PixelDoll" width="48" height="48" /></a>
```

## Usage guidelines

- Write the name as **PixelDoll**: one word, capital P and D.
- Leave clear space around the logo at least as wide as the cap's bill.
- Scale the files evenly. Don't stretch, rotate, outline, shadow or recolor them.
- The inline and stacked logos already spell the name, so don't add it again beside them.
- Place logos on plain backgrounds where they stay readable, not on busy photos or patterns.
- Don't suggest that PixelDoll sponsors, endorses or is part of your product, and don't use these marks as your own
  logo.

PixelDoll is [MIT-licensed](../LICENSE). Questions about using the brand? [Open an issue](https://github.com/Shilo/PixelDoll/issues).

---

## Maintaining the brand artwork

This section is for contributors. B03 Tall is the final approved design. The earlier
[design studies](design/branding/README.md) are historical.

### How the final artwork was made

- **Icon.** The third Dugout cap study became B03 Tall. On a 256-unit square, a curled P frames a solid face with two pill-shaped eyes. The face and short torso share a centerline at x=144. Broad arms and separated feet keep the silhouette readable. The higher crown meets the bill at (197, 38), moved from (185, 27). The rounded bill still slopes 15° to the right and projects 39 horizontal units instead of 50.
- **Inline.** The illustrated P starts the word. The remaining letters are outlined paths, so the dot clears the bill without depending on an installed font. The feet end at y=162.4 and the rounded letter ends at y=162.5. The i starts at x=165 in the 620 × 176 viewBox. Studio uses that position to align the lettering with the character name on Customize and centers the entire logo vertically.
- **Stacked.** Center the symbol above the full outlined name on a 560 × 426 canvas. In both layouts, Doll uses the character color.
- **Small optical drawing.** The bill projects six units farther and its lower edge sits higher. Heavier eyes and more space between the legs protect the smallest details. At 16 px, row five retains eight consecutive solid ivory pixels between cap and face.

The transparent logos use the dark-background inks from [Colors](#colors). Their `-light` copies switch to espresso and
bronze; the suffix describes the background.

### Rebuild the exports

The four SVG masters are [icon](../app/public/brand/icon.svg), [small](../app/public/favicon.svg), [inline](../app/public/brand/inline.svg) and [stacked](../app/public/brand/stacked.svg). Edit these directly, keeping the shared symbol paths in sync. The approved outlines are embedded in each file. No design study, font or image service is required.

With Node.js 24 and ImageMagick 7 with librsvg on the path, run the [generator](../app/scripts/generate-pwa-icons.mjs) from the repository root.

```sh
cd app
node scripts/generate-pwa-icons.mjs
```

The script recolors the transparent logos and renders each raster size from SVG. Commit the generated files with the masters. Normal builds use the checked-in assets.

- [Web and mobile](../app/public/icons/pwa/) include 16, 32 and 48 px favicons, a multi-size ICO, a 180 px Apple touch icon and 192 and 512 px regular and maskable PWA icons. The maskable artwork stays within the central 80% diameter circle so Android launchers can crop it.
- [Tauri](../desktop/src-tauri/icons/) uses a 512 px RGBA PNG, a Windows ICO with 16, 20, 24, 32, 40, 48, 64, 96, 128 and 256 px frames, and an ICNS through 1024 px. The Windows tray shares the app icon. The 16, 20 and 24 px frames use the small drawing.

Check at actual size on white and charcoal, then squint at 16 and 32 px. Look for the projecting bill, the ivory gap, two distinct eyes and separated feet. Verify both Studio themes independently of the browser theme.

### Recreate the social preview

[og.png](../app/public/og.png) is a 1280 × 640 PNG. The [homepage](../app/index.html) points Discord and other link crawlers to this file. It stays outside the offline app cache. GitHub stores a separate copy, so changing the file in Git does not update the repository preview.

1. Open [generate-social-preview.mjs](../app/scripts/generate-social-preview.mjs). It crops the [Obsidian stage](../app/public/worlds/obsidian-stage.png), draws three soft shadows, composites the sprites and places the approved inline SVG above them.
2. Change the three `outfit(centerX, frame, layers)` calls. The current centers are 316, 640 and 964 px. The first character wears the base outfit and hair. The knight and mage add a cape, vest and different headgear. Layers draw from back to front. For example, `[body, vest, hair]` restores the first character's vest.
3. For new characters, point the sprite paths in `outfit` to their exported PNGs. Keep the original demo files intact. Each input uses transparent, aligned 64 × 64 cells with south-facing frames in the top row. Frame numbers start at zero. A single precomposed 64 × 64 sprite works as the only layer at frame 0. For other sizes, adjust the crop and frame stride together. Keep nearest-neighbor sampling and check that feet meet the shadows and hats clear the wordmark.
4. From `app/`, run `node scripts/generate-social-preview.mjs` with ImageMagick 7 and librsvg. The generator softens only the stage and exports one opaque, compressed RGB PNG under 1 MB. Leave 64 px at each side and 32 px above and below the important artwork for cropping. Check at thumbnail size. Commit the file with the generator and any new source art. Update the image alt text if the subject changes.
5. After deployment, verify [the hosted PNG](https://pixeldoll.app/og.png). Upload the same file to [repository settings](https://github.com/Shilo/PixelDoll/settings) under **General → Social preview → Edit**. If a sharing service still shows an older cached image, give the image URL in both social tags a new version query.

### Windows setup

The [Windows bundle settings](../desktop/src-tauri/tauri.windows.conf.json) explicitly select the application ICO for setup and uninstall. Welcome and Finish use a separate [164 × 314 sidebar](../desktop/src-tauri/windows/sidebar.bmp). The stacked logo sits above the same knight as the share card. From `app/`, use this PowerShell command with ImageMagick 7 to rebuild the uncompressed 24-bit bitmap. Replace the four walk sheets in drawing order to change the character. The crop selects frame 0, and nearest-neighbor sampling doubles each pixel.

```powershell
magick public/worlds/obsidian-stage.png -resize x360 -gravity center -crop 164x314+0-12 +repage -gravity northwest `
  "(" -size 164x314 xc:none -fill '#090607d0' -draw 'ellipse 82,267 41,6 0,360' -blur 0x3 ")" -composite `
  "(" -background none public/fixtures/s2/layers/back/cape_red/main/walk.png public/fixtures/s2/layers/body/base/main/walk.png public/fixtures/s2/layers/torso_inner/vest_leather/main/walk.png public/fixtures/s2/layers/head/helmet_steel/main/walk.png -flatten -crop 64x64+0+0 +repage -sample 128x128 ")" -geometry +18+141 -composite `
  "(" -background none public/brand/stacked.svg -resize 126x ")" -geometry +19+34 -composite `
  -alpha off -depth 8 -strip -compress none BMP3:../desktop/src-tauri/windows/sidebar.bmp
```
