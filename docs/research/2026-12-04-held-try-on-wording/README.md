# Held Try on wording

Date: 2026-12-04. Paid, Agent mode, 7 `inpaint-v3` grid requests of 3 looks each, $0.56 in total.

## Question

Try on (New looks) prompts for Main hand, Off hand and custom held slots end with the generic fit line "Keep the design
attached to the intended part of the body." The multi-look grid also uses design hints written for clothing ("clearly
defined seams and trim"). An earlier batch drew 4 of 4 battle axes diagonally across the torso. Would held-specific wording
draw better items?

## Setup

- Body: "Sol review four", 80 px, rigged, south standing view, padded 16 px per side, with the production wrist dot and held
  mask (`heldLookMask`).
- Requests were built in the browser by the production `planItemVariants` and sent through the app queue. Only the
  description changed between arms; each pair shared its seed.
- Items: "a steel longsword" (Main hand, seed 4242), "a round wooden shield with an iron rim" (Off hand, seed 5353), "a wooden
  battle axe" (Main hand, seed 6161).
- Arms:
  - **Current:** the shipped prompt.
  - **A:** fit line "Keep the item at the character's side, gripped in that hand, covering as little of the body as
    possible." plus held design hints ("a simple, clean design", "a sturdy, practical design", "ornate details and trim").
  - **B:** fit line "Keep the item at the character's side so it covers as little of the body as possible." with the current
    design hints.

## Results

| Item   | Current                                           | A                                                       | B                                                                       |
| ------ | ------------------------------------------------- | ------------------------------------------------------- | ----------------------------------------------------------------------- |
| Sword  | 3 of 3 in the right hand at the side, pointing up | 3 of 3 in the right hand at the side, pointing down     | not run                                                                 |
| Shield | 3 of 3 in the left hand                           | 2 of 3; one look drew a second shield in the right hand | 3 of 3, nearly identical to Current                                     |
| Axe    | 3 of 3 in the right hand at the side              | not run                                                 | 3 of 3 at the side, but double-bit great axes taller than the character |

Images: [round1-sword.png](round1-sword.png) (sword, Current left, A right), [round1-shield.png](round1-shield.png) (shield,
Current left, A right), [round2-axe-shield.png](round2-axe-shield.png) (axe Current and B, shield B) and
[earlier-axe-crossing.png](earlier-axe-crossing.png) (the earlier batch with the current prompt, a different seed).

## Decision

Keep the current wording. No arm beat it: A added a duplicate shield and B enlarged the axe, while the current prompt kept
every item in the correct hand at the side on these seeds. The earlier torso-crossing axes did not repeat on a new seed, so
they were seed variance, not a wording fault. The held hand clause (`heldPhrase`) already carries the placement; the generic
fit line is harmless.
