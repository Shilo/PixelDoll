# PixMiniMax as the default move model (2026-12-22)

Question: do Walk, Run, Idle and an attack made with PixMiniMax pass often enough to replace Skeleton V3 as the default model
in New move, and which wording makes described moves pass?

**Result: Skeleton V3 stays the default.** The PixMiniMax Walk template is as reliable as today's Walk, but its motion is not
better, and Run, Idle and attacks did not qualify. Described Run and Idle moves now use a clearer wording. The study also
found that shirt and shorts could not be recolored apart on PixMiniMax frames, and on many Skeleton V3 frames; that is fixed.

The runs cost 805.4 generations and no credits (the receipts of 1,260 requests on a Tier 3 account).

## Setup

- Characters: `four` (92 px frame, shirt and shorts, 4 drawn views), `dwarf` (80 px frame, 8 views, seed 101 only) and
  `braid` (8 views, seeds 202 and 303). `dwarf` was replaced because PixelLab had drawn a hammer in its hand.
- Every clip has 8 frames. Requests were built by the app's own functions and sent once.
- Review: one sheet per character, action and arm, under a random name, with the standing picture beside each row. Three
  independent reviewers judged each row blind: does it read as the action, does it keep its facing, is there a critical
  defect. A clip passes when two of the three say yes to both and name no critical defect.
- Rule, written first: an action qualifies when at least 90 % of its clips at seeds 202 and 303 pass, with no more critical
  defects than Skeleton V3. The default changes only if Walk, Run, Idle and an attack all qualify.

## Wording at seed 101 (passed clips of 12, PixMiniMax)

| Action | PixelLab template | Wording until now | New wording |
| ------ | ----------------- | ----------------- | ----------- |
| Walk   | 11                | 9                 | 10          |
| Run    | 9                 | 2                 | 12          |
| Idle   | 10                | 1                 | 10          |
| Punch  | 9                 | not tested        | not tested  |
| Attack | none exists       | 0                 | 4           |

Described attacks draw a weapon or a slash effect even when the request asks for empty hands, so they stopped here.

The wordings, each followed by the app's ", unarmed, no weapon, no props, no other people, no effects":

- Walk: "walking, continuous even strides, no stopping or settling into a standing pose". Tested against "walking, legs
  alternating in an even stride, arms swinging opposite the legs, head level, …": 9 against 10, so it is unchanged.
- Run: "running, continuous even strides, …" against "running fast, long strides, bent arms pumping opposite the legs,
  continuous even strides, no stopping or settling into a standing pose".
- Idle: "idle" against "standing relaxed and breathing, chest and shoulders gently rising and falling".
- Attack: "slash" against "swinging the right fist down from overhead in one strong strike, then returning to the starting
  stance".

Text V3 takes the same texts, so it was tested too (seed 101, `four` and `braid`, 12 clips each): Idle 10 with the new
wording against 1, Run 6 against 5. With "idle", 10 of the 12 clips drew objects that the character does not have.

## Confirmation at seeds 202 and 303 (24 clips each)

| Action        | Passed | Critical defects  | Loop closes | Qualifies |
| ------------- | ------ | ----------------- | ----------- | --------- |
| Walk template | 24     | 0                 | 24          | yes       |
| Run, new text | 21     | 3 (shoes appear)  | 12          | no        |
| Idle template | 20     | 4 (loose specks)  | 24          | no        |
| Punch         | 12     | 3 (slash effects) | 24          | no        |

Skeleton V3's own Idle passed 10 of 12 at seed 202.

## Walk against today's default

New move's Walk is PixelLab's skeleton template `walking-8-frames`. At seed 202, on both characters, new reviewers judged
both Walks mixed together:

| Walk                         | Passed   | Loop closes | Rating (`four`, `braid`) | Generations for 4 views |
| ---------------------------- | -------- | ----------- | ------------------------ | ----------------------- |
| Skeleton V3 template (today) | 12 of 12 | 12 of 12    | 3.0, 3.8                 | 30.4                    |
| PixMiniMax template          | 12 of 12 | 9 of 12     | 3.0, 2.8                 | 7.2                     |

In three `braid` views the PixMiniMax body drifts sideways and jumps back when the loop repeats. The first reviewers had
accepted the loop of the same clips, so take it as a small defect, not a failure.

Equipment: the app fitted a beanie and a backpack to saved Walks of `four` (4 views, seeds 202 and 303, 16 item clips each).
The app's checks passed 16 PixMiniMax and 15 Skeleton V3 clips.

So PixMiniMax is a good cheaper choice for Walk, and Skeleton V3 is the better default.

## A correction made during the study

The first Skeleton V3 Walk and Run clips were requested as moves without a registered character. That draws the motion from a
described PixMiniMax request and is not what New move does. Their numbers (7 of 12 each) are not used here; the Walk row
above comes from the real default. Run and Idle do not qualify on their own numbers, whatever the baseline.

## Recolor

On saved PixMiniMax Walks the shorts carried the shirt's mark: 6 % of the garment pixels belonged to Shorts, against 19 to
20 % on standing frames. The split skipped these frames, and on other frames a color vote could move the line off the waist.
In the demo character 25 of 42 body frames had shorts that kept the shirt's color. The line now goes where it cuts the
least garment near the hip ([architecture](../architecture.md), Color model). Old and new marks were compared by eye on
every stored frame of five characters.

## Limits

One account, three characters and one to three seeds per arm. The reviewers were AI models. No result here says anything about
bodies that are not humanoid.
