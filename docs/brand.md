# PixelDoll brand assets

**B03 Tall is the final approved design.** Use the icon, inline logo or stacked logo below. The earlier [design studies](design/branding/README.md) are historical.

| Artwork | Use | Files |
| --- | --- | --- |
| <img src="../app/public/brand/icon.svg" width="80" alt="PixelDoll icon"> | App icon, square link or avatar on any background | [SVG](../app/public/brand/icon.svg) · [1240 px PNG](../app/public/brand/icon.png) · [small SVG](../app/public/favicon.svg) |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../app/public/brand/inline.svg"><img src="../app/public/brand/inline-light.svg" width="155" alt="PixelDoll inline"></picture> | Headers, About and compact website links | [Dark surface](../app/public/brand/inline.svg) · [Light surface](../app/public/brand/inline-light.svg) |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../app/public/brand/stacked.svg"><img src="../app/public/brand/stacked-light.svg" width="140" alt="PixelDoll stacked"></picture> | Startup screen, README and centered placements | [Dark surface](../app/public/brand/stacked.svg) · [Light surface](../app/public/brand/stacked-light.svg) |

## Link to PixelDoll

Download both inline SVGs into your site's `/brand/` folder. This example follows the visitor's system theme. If your site has its own switch, select the file for the actual background instead.

```html
<a href="https://pixeldoll.app/">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="/brand/inline.svg">
    <img src="/brand/inline-light.svg" alt="PixelDoll" width="155" height="44">
  </picture>
</a>
```

For a single asset on an unknown background, download the square icon and use
`<a href="https://pixeldoll.app/"><img src="/brand/icon.svg" alt="PixelDoll" width="48" height="48"></a>`.
Use the small drawing at 16 to 24 px. Keep the proportions and leave space around the cap. The inline artwork already spells PixelDoll.

## How the final artwork was made

- **Icon.** The third Dugout cap study became B03 Tall. On a 256-unit square, a curled P frames a solid face with two pill-shaped eyes. The face and short torso share a centerline at x=144. Broad arms and separated feet keep the silhouette readable. The higher crown meets the bill at (197, 38), moved from (185, 27). The rounded bill still slopes 15° to the right and projects 39 horizontal units instead of 50.
- **Inline.** The illustrated P starts the word. The remaining letters are outlined paths, so the dot clears the bill without depending on an installed font. The feet end at y=162.4 and the rounded letter ends at y=162.5. The i starts at x=165 in the 620 × 176 viewBox. Studio uses that position to align the lettering with the character name on Customize and centers the entire logo vertically.
- **Stacked.** Center the symbol above the full outlined name on a 560 × 426 canvas. In both layouts, Doll uses the character color.
- **Small optical drawing.** The bill projects six units farther and its lower edge sits higher. Heavier eyes and more space between the legs protect the smallest details. At 16 px, row five retains eight consecutive solid ivory pixels between cap and face.

The universal icon carries its own charcoal background (`#111317`), ivory P (`#FFF3D9`) and copper character (`#BE6C32`). Transparent name logos use those inks on dark surfaces. On light surfaces the P and Pixel lettering become espresso (`#241D1B`) and the character and Doll become bronze (`#AD723A`). The `-light` suffix describes the background.

## Rebuild the exports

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
