# Cost estimate receipts (2026-12-04)

The Cost estimate's Plan rose from $25.50 to $34.50 and then fell to $25.77 as the body size grew. This audit priced every endpoint the estimate uses against live charges on the agent account (`usage.generations` per job, matched by balance deltas). About 550 generations were spent. GPT Sol 6.2 and DeepSeek 4.1 Flash reviewed the findings before the fixes and challenged the fixes afterward.

## Receipts

| Endpoint                                           | Input                                                              | Billed (gens) |
| -------------------------------------------------- | ------------------------------------------------------------------ | ------------- |
| estimate-skeleton                                  | any image, repeats included                                        | 0.1 each      |
| animate-pixminimax                                 | 72, 92, 100, 120, 136 and 200 px, 8 frames                         | 1             |
| animate-pixminimax                                 | 92 px, 16 frames / 100 px, 16 frames                               | 1 / 2         |
| animate-pixminimax                                 | 100 px 24f / 120 px 28f / 176 px 20f / 200 px 24f                  | 2 / 4 / 2 / 2 |
| animate-with-skeleton-v3                           | 4, 12, 13, 14 frames / 15 frames                                   | 3 / 4         |
| edit-image-pro-flash (text)                        | 48, 64 and 80 px                                                   | 5             |
| GET /pro-flash/cost (edit)                         | to 96 px / 112-208 px / 224-256 px                                 | 5 / 6 / 9     |
| edit-animation-v2 (2 frames)                       | 64 / 144 / 176 px                                                  | 10 / 15 / 25  |
| edit-images-v2 (1 image)                           | 64, 80, 96 and 128 px                                              | 10            |
| create-character-v3 (from text)                    | body 48, 68, 72, 76, 84 / 92, 100, 104, 112, 120                   | 2 / 3         |
| create-character-v3 (registration with every view) | 64, 80 and 96 px                                                   | 0.25          |
| create-character-pro                               | 32, 48, 64, 72, 80, 84 / 88, 96, 104, 112 / 116, 120, 128, 168 px  | 10 / 15 / 25  |
| create-character-state                             | parents drawn at body 48, 68, 72 / 76, 84, 92, 100 / 104, 112, 120 | 10 / 15 / 25  |
| create-character-state                             | registered 64, 80 and 96 px parents with 68 px artwork             | 10            |

V3 stores a character at its body size. Its artwork's longest side measured 92-100% of the body.

## Rules the estimate now uses

- **Pro and managed States** share one step price: 10 gens to 84 px, 15 to 112 px, then 25 (`proImageGens`). Pro is priced by body size. A managed State is priced by the longest side of the parent's artwork plus 20%. The State sheet measures that artwork; a forecast uses 93% of the body, the only ratio that prices all ten State receipts.
- **Skeleton poses**: 2 gens to 3 frames, 3 to 14, then 4.
- **PixMiniMax** at an unlisted size interpolates between the listed sizes of its upscale band (to 64, 65-128, 129-256 px) and rounds. That matched 11 of 12 receipts; 92 px at 16 frames billed 1 where it predicts 2. Rounding up to the next listed size matched 9, and rounding down contradicted two.
- **Pro Flash** edits price by the quote bands above, for standing items and Pro Flash States.
- **edit-images-v2 State sheets** price by mean side, like item sheets.
- **Registration** (0.25) is paid once by a drawn character's first template move, outside retries. Templates are planned only where Studio could register the character: a square frame of 32-256 px, the mannequin template, no slight turn, and only south, east and north drawn (west mirrored). Otherwise moves use the standalone route and an added State is a local Pro edit.
- **Saved riding and Pro Flash States** price by their own routes, and a keyless saved item's remake is priced as a new design with skeleton fits.
- **All characters** counts a provider job kept by a restored copy once.
- **State joint checks**: every generated State except a riding one adds 0.1 gens per drawn facing, measured once after it is saved ([joint follow](../architecture/joint-follow.md)), outside retries.
- **Retries** default to 1 (one full repeat budgeted), down from 2.
- **Recorded spend** now keeps the joint checks of each move's motion and rendered frames as receipts (one per distinct frame), so Spent matches the bill.

## Remaining known gaps

- Start checks are multiplied by retries (at most 0.1 gens per uncached facing per retry, only when Standing lacks joints).
- Registration eligibility ignores a pending move review and a multi-layer base, which Studio also requires.
- A saved Pro Flash State made with a reference is re-planned without it.

The Plan's remaining jump at an 80 px frame was product behavior, not math: standing items used Pro Flash (5 gens) only at 32, 64, 96 and 128 px frames. A follow-up benchmark ([Pro Flash sizes](2026-12-04-pro-flash-sizes/README.md)) allowed Pro Flash at every square frame of 32-256 px.
