# Robes on Pro Flash

Date: 2026-12-23. 157 live PixelLab item requests, 875 generations, plus 6 for three test bodies.

## Question

The [frame size benchmark](../2026-12-04-pro-flash-sizes/README.md) found that robes fail the item checks on Pro Flash about one time in four. The review of a flagged robe lets the player keep it, but each new try is paid. Is the cause the wording, the model or a check that is too strict? Should robes go to Pro?

## Method

Studio's own request builders (`itemRoute.flash`, `itemRoute.edit`), extraction (`extractCell`) and checks (`itemQa`) ran on the standing east view. Three robes: a purple wizard robe, a hooded brown monk robe and a white priest robe. Each comparison uses the same bodies, robes and seeds.

A second measure looks for a body that the model redrew: visible mannequin pixels whose brightness differs by more than 0.12 from the mannequin that was sent. A connected patch of 7 px or more counts as moved.

## Result

| Request                                                                                              | Tries | Failed checks | Body moved | Generations each |
| ---------------------------------------------------------------------------------------------------- | ----: | ------------: | ---------: | ---------------: |
| Pro Flash, robes, 3 side-scroller bodies                                                             |    18 |             5 |         11 |                5 |
| Pro, robes, 3 side-scroller bodies                                                                   |     9 |             2 |          0 |               10 |
| Pro Flash, robes, east view of 4 top-down bodies                                                     |    40 |             4 |         16 |                5 |
| Pro, robes, east view of 3 top-down bodies                                                           |     9 |             0 |          0 |               10 |
| Pro Flash, shirt, coat, chest plate, gloves, trousers, belt, boots, cape and helmet, 3 of the bodies |    27 |             0 |          1 |                5 |

- **Failed checks.** All five side-scroller failures are on one broad orc body: G3 four times and G2 twice, because one robe failed both. Four of the five really show body pixels beside the robe, so the checks are not too strict.
- **Moved hand.** With a robe, Pro Flash draws the hand in a relaxed place. The opening of the robe then shows what is under it. About 5 of the 18 side-scroller robes have a hand that is partly dark. On a body with its arm bent forward, 4 of 6 robes show gray shorts in place of the hand. Pro keeps the hand where it is.
- **Cost of a robe that passes.** On the side-scroller bodies about 7 generations on Pro Flash and 13 on Pro. Including the top-down bodies, about 6 and 11.

Three added wordings, 18 pairs each on the top-down bodies. The 18 tries of "Nothing (today)" are part of the 40 above:

| Added to the Pro Flash request                                                                                                                 | Failed checks | Body moved |
| ---------------------------------------------------------------------------------------------------------------------------------------------- | ------------: | ---------: |
| Nothing (today)                                                                                                                                |             2 |         12 |
| "The arms and hands stay exactly where they are: fit the item around them."                                                                    |             4 |          8 |
| "Paint over the character without redrawing it: each hand stays at the same pixels in the mannequin color, and the sleeves end at the wrists." |             2 |         14 |
| "Do not move the arms or hands, even when the item has long sleeves."                                                                          |             6 |          8 |

![Pro Flash on the left and Pro on the right of each pair: wizard, monk and priest robe on the man, the elf, the orc and a body with its arm bent forward](robes.png)

## Decision

No change of model, wording or checks. Pro costs twice as much and also fails, so a forced switch would make players pay more. A check for a moved body would flag about half of the Pro Flash robes (27 of 58), and most of the flagged robes look right.

## Limits

- All five side-scroller failures are on one body, the broad orc. "One in four" is mostly about broad bodies.
- 18 and 9 tries are few. 5 of 18 against 2 of 9 does not prove a difference between the models.
- One agent alone judged by eye which frames look right.
- One or two seeds per body and robe, one view, and no posed moves.

## Trying again in the app

The review of a new item names the failed checks and offers **Generate again** with its price. It does not say which model drew the item, and it always uses the same one. To try the other model, the player opens New item again, enters the prompt and chooses the model under Advanced. A board card tracks this.
