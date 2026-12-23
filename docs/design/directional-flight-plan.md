# Directional flight in Side-scroller

**Proposed, not approved.** After [Play flight](play-actions-plan.md), steer freely in Side-scroller with WASD, arrows, or the 2D Move stick. Release to hover at the current height. Left-click flies toward the pointer. Space and the Jump button still hop. Restart the touch gesture at takeoff and landing to clear the jump lane. Top-down keeps ground-plane steering and a fixed flight height.

Keep altitude separate from floor depth. Prototype a fixed vertical camera. Set the ceiling from the usable stage top and actor bounds. Clamp clicks and hops, normalize diagonals, and descend from the current height when Fly is toggled off. Add a floor cue for solo and mounted flight. Mounted pairs have no floor reflection today, and the solo reflection fades out. Test camera fit and cue visibility on phones with a large mount, including hover, landing, mouse targets, and simultaneous touch steering and attack.

Terraria’s UFO mount sustains directional flight and hover. Some wings use Down plus Jump to hover. [Cosmic Car Key](https://terraria.wiki.gg/wiki/Cosmic_Car_Key) · [Wings](https://terraria.wiki.gg/wiki/Wings)
