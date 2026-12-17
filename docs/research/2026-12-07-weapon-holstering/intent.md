# Stow (holstering) intent, owner's words condensed

- A held item (sword, shield, bow, staff) can be put away on the character's back. Its slot never changes; stowing is a plain on/off state of the doll (Studio Preview/Play toggle, R key, touch button; runtime setStowed/isStowed in every engine export), with no per-frame logic.
- MVP art: one generated "stowed look" per facing, Standing pose only. It auto-attaches to a derived back joint (built in, not optional) for every other move and frame. The back slot uses the same back joint.
- Items without a stowed look hide while stowed. Stowed items draw over a cape when seen from behind and under it from other facings.
- Never block on quality: generation problems are flagged, never gate use. Users must be able to use the feature regardless; manual editing (Image Editor) is the fix path.
- Reference images supported (held art as a sidecar panel, Pro Flash text mode). Budget matters: few generations.
- Stow targets are modular (back now; waist or leg later).
- Stow is independent of combat: attacking never draws the weapon. With Stow on, an attack plays with the held item put
  away; only the Stow controls (and the runtime's setStowed) change it (round 5, 2026-12-08, replacing "Attack draws the
  weapon"). Torch/lantern keep-in-hand is deferred.
- Product bar: Apple-like simplicity, casual users, every screen size, dark and light, localized copy, paid costs disclosed before spending, no lost paid work, accurate and consistent output across Studio and all engine exports.
