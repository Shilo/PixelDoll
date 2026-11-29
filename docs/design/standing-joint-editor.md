# Standing joint editor

PixelDoll should let people correct the standing joints that guide future moves and item fitting. Open **Edit standing joints** from **View and edit** under **Frame & directions**. Setup still provides the initial joint estimates. Editing and saving are local and free.

## Alternatives considered

| Approach | Decision |
| --- | --- |
| Inspect estimates only | A useful diagnostic, but a visible mistake would still require redrawing or repeating setup. |
| Correct joints on the frozen standing sprite | Ship. The user can judge alignment against the source pixels. Future jobs already read this pose, and Undo can restore the saved coordinates. |
| Correct joints on individual move frames | Revisit for a concrete failure. Requested poses, measured poses, patch-tracked anchors and existing gear each have a different role. Replacing all of them with one value would erase provenance and could make a fitted item worse. |
| Author motions or arbitrary bone hierarchies | The dev-only Motion Lab already demonstrates pose authoring. Studio's renderer consumes a fixed set of humanoid landmarks and a sequence of poses. Production motion authoring needs separate quality and cost validation. |
| Deform the sprite with bones | Spine, Unity and Godot bind pieces or mesh vertices to bones. PixelDoll's frozen sprites have no equivalent bind data. A cutout tool would produce a different kind of asset. |

The editor pairs a native-pixel sprite with a joint overlay and a small set of controls. Points follow the user's drag, tap or nudge and the connected lines follow the points. The joint picker also reaches points that overlap. Left and right refer to the character. A mirrored facing derives its pose from the drawn facing and directs the user there for changes. Saving is one Undo step.

Bone lengths and symmetry are deliberately unconstrained. Foreshortening, occlusion and exaggerated pixel art make them weak validation rules. The editor validates the API's joint labels and coordinate bounds and preserves depth and draw-order hints. Existing body and item images stay frozen. A standing frame that shares the reference inherits the corrected joints and attachment anchors, while raw generated move inputs remain attached to their original requests.

Manual correction can fix a mislocated landmark on an existing pose. It cannot measure an occluded joint from the artwork alone or guarantee a better rendered frame. A character with no saved standing poses still needs setup.

An offline check of the 48 stored S4 walk and slash frames found that all 192 requested wrist and ankle positions were within two pixels of visible artwork. This is a silhouette check on those renders, so it can miss a joint attached to the wrong body part. The result supports leaving setup automatic and offering the editor when someone can see a specific placement error.

## References

- [PixelLab skeleton workflow and its manual correction step](https://www.pixellab.ai/docs/tools/animate-with-skeleton)
- [PixelLab REST v2 skeleton contract](https://api.pixellab.ai/v2/docs)
- [Spine bones, hierarchy and attachments](https://esotericsoftware.com/spine-basic-concepts)
- [Unity Skinning Editor tools](https://docs.unity3d.com/Packages/com.unity.2d.animation@10.0/manual/SkinEdToolsShortcuts.html)
- [Godot 2D skeletal deformation](https://docs.godotengine.org/en/stable/tutorials/animation/2d_skeletons.html)
- [Blender bone endpoints](https://docs.blender.org/manual/en/latest/animation/armatures/bones/structure.html) and [Pixelorama's frame and layer editing](https://pixelorama.org/user_manual/user_interface/timeline/)
- [W3C alternatives to dragging](https://www.w3.org/WAI/WCAG22/Understanding/dragging-movements.html)
- [PixelDoll Motion Lab](skeleton-pose-lab.md) and [custom Skeleton v3 qualification](../research/2026-11-01-custom-skeleton-v3.md)
