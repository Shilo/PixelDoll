# Where an item reference goes in a Pro edit

Date: 2026-12-23. Live PixelLab requests on a 92 px, four-direction character, 10 generations each.

## Question

New item and Try on looks (Pro) can take a picture as a reference. PixelDoll sent it as the first frame of `edit-animation-v2`, before the chroma-keyed character. Now that a reference can be one of the character's own items, it is often another kind of item: boots in the colors of a robe. Does that work?

## Result

No. With the reference as the first frame, PixelLab painted the whole character in the reference's colors, even when the reference was the same kind of item. The color key is gone, so the item cannot be cut out. As the last frame it works.

| Reference                                | Request                                       | Correct        |
| ---------------------------------------- | --------------------------------------------- | -------------- |
| First frame (before)                     | New item, 3 views                             | 1 of 6         |
| Last frame, wording A                    | New item, 3 views                             | 11 of 12       |
| Worn by the character in the first frame | New item, 3 views                             | 3 of 3         |
| Last frame, final wording                | New item, 3 views                             | 8 of 8         |
| First frame (before)                     | Pro looks, 3 per request                      | 0 of 6 looks   |
| Last frame, final wording                | Pro looks, 3 per request                      | 12 of 12 looks |
| First cell of the grid                   | Automatic looks (`inpaint-v3`), 3 per request | 6 of 6 looks   |

- Correct means that the character stays in the key color, only the requested item is added, and the item has the reference's colors. Judged by eye.
- Two of the six first-frame results came from the app itself (boots and a hat from a robe). They are not on the sheet below.
- Wording A only said "the reference item". Once it drew the robe together with the boots. The final wording names the requested item and excludes "any other item it shows".
- Made in the app with the new order, a short sword from a crystal staff was correct in all four views: a held item in a 124 px frame, sent as two requests.
- A reference worn by the character also works, but it needs art that is already fitted to the character, so it cannot serve an uploaded picture.
- Automatic looks keep the reference in the grid's first cell. The mask protects the rest of each cell, so the body cannot be painted.

![New item results: the reference as the first frame, as the last frame and worn](new-item.png)

![Pro looks: the reference as the first frame above, as the last frame below](pro-looks.png)

## Decision

- `edit-animation-v2` requests send the reference as the last frame, with `lastFrameReference` (`app/src/lib/items/items.ts`) as the wording.
- A draft or a set of Pro looks that an earlier version requested with a reference no longer matches. It reports a missing or malformed frame instead of showing the wrong frame.

## Limits

One character and six items. No diagonal views or uploaded photos were tested with the new order.
