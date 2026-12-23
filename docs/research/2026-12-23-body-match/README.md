# Body match: gear that follows the body's own pixels (2026-12-23)

Question: can a worn item without drawn frames follow a body that has no joints (a horse, a griffin), and does the same idea
place it better than the joint on a humanoid? Yes to both. It costs no generation. How it works and where it applies:
[joint follow, Body match](../../architecture/joint-follow.md#body-match-2026-12-23).

## Humanoid bodies, against drawn frames

`app/scripts/follow-bench.ts` hides each bench item's drawn walk and slash frames, lets the item follow and compares the
result with what was hidden. "Joint only" is the same run with the body match switched off.
"No joints" removes every joint first, so only the body's pixels place the item.

| Slot        | Frames | Overlap, joint only | Overlap, body match | Overlap, no joints | Mean error, joint only | Mean error, body match |
| ----------- | ------ | ------------------- | ------------------- | ------------------ | ---------------------- | ---------------------- |
| Head        | 152    | 0.964               | 0.973               | 0.973              | 0.19 px                | 0.14 px                |
| Hair        | 48     | 0.927               | 0.962               | 0.962              | 0.30 px                | 0.15 px                |
| Torso outer | 88     | 0.801               | 0.822               | 0.851 (80 frames)  | 0.74 px                | 0.70 px                |
| Back        | 112    | 0.746               | 0.757               | 0.758              | 1.76 px                | 1.74 px                |
| Feet        | 48     | 0.700               | 0.700               | 0.963 (24 frames)  | 1.88 px                | 1.88 px                |

Capes swing, so their overlap stays low wherever they are placed. Without joints a facing hides when the body under the item
changes, which is why boots show only in the slash, where the feet stand still.

Six generated walks of one character, with a hat and a backpack drawn on every frame (192 frames each):

| Item     | Overlap, joint only | Overlap, body match | Mean error |
| -------- | ------------------- | ------------------- | ---------- |
| Beanie   | 0.93                | 0.983               | 0.08 px    |
| Backpack | 0.75                | 0.911               | 0.29 px    |

On a walk without joints, the body outline had placed the same backpack up to 22 px away (overlap 0.10). The body match gives
0.827 and 0.59 px.

**The limit of 80.** Over 438 frames, a match with a mean color difference of 0 to 10 was 0.18 px off, against 0.24 px for the
joint. Up to 80 it was as good as the joint or better. Above 90 it was wrong.

## Four-legged bodies, live

Two characters on PixelLab's `lion` template, which has no joints. Their items were drawn on the Standing pose only.

| Body                     | Item (slot)       | Walk                          | Fly                                                        |
| ------------------------ | ----------------- | ----------------------------- | ---------------------------------------------------------- |
| Horse, 96 px, generated  | Saddle (Back)     | Follows, all facings          |                                                            |
|                          | Blanket (Body)    | Follows, all facings          |                                                            |
|                          | Head armor (Head) | Follows, all facings          |                                                            |
|                          | Leg wraps (Feet)  | Hidden: legs swing under them |                                                            |
| Griffin, 152 px, bundled | Saddle (Back)     | Follows, all facings          | Follows facing sideways and away; hidden facing the camera |
|                          | Helmet (Head)     | Follows, all facings          | Hidden: the head turns forward                             |

![A horse walking with a saddle, blanket and head armor](horse-walk.png)

![A griffin walking and flying with a saddle, and a helmet while it walks](griffin.png)

What the live test changed:

- **The outline is for upright bodies.** It reads the top of the body as head and shoulders. On the flying griffin that was a
  wing, so the saddle floated behind the tail. A four-legged body never uses it.
- **Frames are placed together.** Dark feathers look alike everywhere, so placing each frame alone moved the saddle 9 px
  forward for three frames of the walk. Each clip is now one path: where several places look alike, the item glides.
- **States stay out.** A State is one redrawn pose, so nothing confirms a match. The saddle stays hidden in Flying.

Known limit: a loose piece can float when the part of the body beside it moves away. On the griffin flying away from the
camera, the stirrups that hung on the folded wings do. Pose the move (paid) or choose Hide for such an item.

## Reproduce

`node --experimental-transform-types scripts/follow-bench.ts` from `app/` prints the bench rows, including "move, no joints".
It reads stored frames and cannot spend. The live part cost 30 generations for the griffin's two items; the horse and its
four items came from an earlier study.
