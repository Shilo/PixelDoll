# Moves and poses for four-legged characters (2026-12-23)

Question: which ready-made moves and poses can a four-legged character get, with which wording and which model?

**Result: PixMiniMax becomes the automatic move model for a body that Skeleton V3 cannot pose. New move offers animal actions
in place of a person's punches and kicks, and New state offers animal poses.** One reviewer looked at every frame of one take
per action (Walk: several), so this is a wording check, not a blind study.

## Setup

- Two characters made in PixelDoll on the `lion` template, a wolf and a horse: 4 facings (west mirrors east), about 60 px tall.
- 8 frames per move, from Standing. A move cost 3 generations with PixMiniMax and 6 with Text V3.
- The app added its usual ending to every text (", unarmed, no weapon, no props, no other people, no effects").

## Moves

| Action     | Text                                                                                 | PixMiniMax                   | Text V3                                             |
| ---------- | ------------------------------------------------------------------------------------ | ---------------------------- | --------------------------------------------------- |
| Run        | the app's text                                                                       | good on both                 | a slow walk, a stray blob above the head            |
| Idle       | the app's text                                                                       | good, subtle                 | a stray drop above the head                         |
| Jump       | leaping up with all four legs off the ground, then landing                           | good on both                 | hind legs stay down, a stray effect                 |
| Pounce     | crouching low, then pouncing forward with both front legs reaching out, and landing  | good                         | acceptable                                          |
| Bite       | lunging the head forward and biting, jaws open then snapping shut                    | good                         | good, with a stray arc in one view                  |
| Claw swipe | raising one front paw and swiping it forward, then setting it down                   | good                         | good                                                |
| Rear up    | rearing up on the hind legs, front legs kicking the air, then landing                | good (horse)                 | not tested                                          |
| Hind kick  | kicking back hard with both hind legs, then landing                                  | good (horse)                 | not tested                                          |
| Hurt       | recoiling backward in pain with the head pulled low, then standing up straight again | good on both                 | not tested; "flinching from a hit" was good         |
| Death      | legs giving way, falling onto its side and lying still                               | good on both                 | lies on the belly with the legs spread              |
| Howl       | tilting the head back and howling at the sky with all four paws on the ground        | good                         | not tested; "lifting the head up high" raised a paw |
| Eating     | lowering the head to the ground and eating                                           | good (horse), ends head down | not tested                                          |

With PixMiniMax, "flinching from a hit" drew blood and impact marks, so the text of Hurt does not name a hit.

### Walk

With the app's text ("walking, continuous even strides, …") two of three PixMiniMax takes of the horse had one view that stood
still; the wolf walked in its one take. "walking forward, lifting and placing each leg in turn, continuous even strides, …"
walked in every view of all three takes (two of the horse, one of the wolf), so a four-legged body gets that text. Text V3
walked with the app's text, with smaller steps.

#### Rising feet

In some described walks the lowest paw or hoof rises above its row in Standing. Measured in 30 raw views, eight frames each:

| Body, model       | Views | Rise per frame (mean) | Largest rise |
| ----------------- | ----- | --------------------- | ------------ |
| Horse, PixMiniMax | 15    | 0.6 px                | 3 px         |
| Wolf, PixMiniMax  | 9     | 1.0 px                | 7 px         |
| Horse, V3         | 6     | 1.3 px                | 4 px         |

Moving each frame so that the lowest row stays on the standing row is wrong. In most views the back stays level and only the
legs change, so the correction shakes the body by as much as the feet rise: up to 7 px in the wolf's largest case. Moving a
frame only as far as the back and the feet rise together never shook it noticeably, but it changed most frames of the default
model by 0 or 1 px. Walks therefore stay as drawn.

## Poses

New state, Pro, 10 generations per pose for all three drawn views. The wolf (Rear up: the horse), one take each; every view was looked at.

| Pose     | Text                                                                  | Result                                                    |
| -------- | --------------------------------------------------------------------- | --------------------------------------------------------- |
| Sit      | Sit back on the haunches with both front legs straight.               | very good                                                 |
| Lie down | Lie down on the belly, front legs stretched forward, head up.         | very good                                                 |
| Sleep    | Curl up asleep on the ground, eyes closed.                            | very good                                                 |
| Crouch   | Crouch low with the chest near the ground, ready to pounce.           | good                                                      |
| Rear up  | Rear up on the hind legs, both front legs bent in front of the chest. | very good (horse); "front legs raised" made the wolf wave |
| Howl     | Tilt the head back and howl at the sky.                               | very good                                                 |

A generated State used to add 0.1 generations per view for a joint check that fits only a humanoid. A four-legged body's
Standing has no joints, so nothing could follow the result. The check is no longer bought for such a body.
