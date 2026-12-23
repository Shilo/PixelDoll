# Mounted Play

Top-down, Side-scroller and scripted Play use the same rules. Travel controls the mount's facing and gait. Aim controls the rider's attack. Every sampled mount frame supplies the seat for the rider.

| Input or state | Mount | Rider |
| --- | --- | --- |
| Grounded and still | Its Idle choice, then Standing | Riding pose |
| Grounded and moving | Its Walk choice and ground travel pace | Riding pose |
| Grounded and sprinting | Its Run choice at its authored pace, or Walk at sprint pace | Riding pose |
| Jumping with flight off | Its Jump choice for the ground facing, then the same derived Jump fallbacks as solo Play. Fit the frames to the jump arc and keep the gait clock running underneath. Hold the gait frame if no Jump can play. | Riding pose |
| Flying, still or moving | Keep the Fly loop through hovering and travel. Fly art has priority during a scripted jump. If flight art cannot play, use the ground rules. | Riding pose |
| Attacking during any of these | Continue the mount state and its clock | Attack toward the aim, then resume the riding pose |

Use separate clocks. Start a new gait at its first frame and carry the phase through a turn within the same gait. Use the existing jump arc and flight lift. Resolve authored and automatic roles against the mount's own artwork. Explicit ground choices count even if the clip name suggests flight.

The existing Fly control still takes off and lands when riding a character that can fly, including the default Griffin. Select **Don't fly** in its Fly setting to use the Jump control with that mount. This per-character choice applies to all its riders. A scripted Jump always makes a hop. A grounded mount plays Jump during that hop, and a flying mount keeps playing Fly.

Keep one Attack control across keyboard, pointer and touch. A second control would compete for space on small touch screens. A shared Attack would make the mount interrupt travel and could trigger a derived attack even when the mount has no authored one. Opening the mount as a character gives its attacks the standard solo controls. Preview and engine export keep their existing controls and formats.

Place a 44 px icon button beside the Mount selector when a different character is available. Its accessible name identifies the destination. Hide it for No mount, self-mounts and unavailable characters. Ask for confirmation with Cancel focused and name the destination. Cancel restores focus. Confirm uses the normal character-opening path and closes Settings after a successful switch. The shared Show mount preference still applies to the destination. [W3C target sizing](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html), [W3C confirmation dialog pattern](https://www.w3.org/WAI/ARIA/apg/patterns/alertdialog/).

Verify ground and flight combinations with distinct clips and frame samples, including attack against the direction of travel, authored and derived Jump, sprint fallback and landing. Compare interactive and scripted results. Check confirmation, cancel, focus and the hidden icon state in the T3 browser at desktop and phone sizes.
