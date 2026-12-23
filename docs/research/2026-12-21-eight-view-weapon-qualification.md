# Eight-view weapon qualification

The December 21, 2026 pilot verified the eight-view standing rig. The new bare-body Slash failed visual review, so the right-hand weapon, off-hand item, and equipped export remain unqualified. No equipment jobs were submitted.

## Standing rig

The [experimental starter archive](artifacts/2026-11-02-eight-direction-starter.pixeldoll.zip) uses the older `pixeldoll/2` manifest, which the current Studio rejected. Studio imported the eight placed 112 × 112 standing images through **Import from file**. All eight stored image hashes matched the archive. The imported rig used a 112 × 112 pixel canvas and a pivot at (56, 91), with eight independent views and no mirror mappings.

Studio's **Set up rig** measured 18 finite joints per view and registered the standing character. The app's managed-move verifier downloaded the new PixelLab registration and matched all eight standing views. PixelLab reported a 112 × 112 pixel canvas. All eight placed standing image hashes stayed the same after setup.

## Bare-body Slash

Studio generated the built-in **Slash** with **Pose-guided motion · Skeleton V3**. The eight independent calls each supplied eight authored poses. PixelLab measured all 64 output frames with 18 joints per frame. The raw body request used `slash, empty hands, no weapon, no props, no effects`.

All 64 images were visually inspected from the saved review candidate in T3 Code Browser. Frame numbers below start at 1.

| View | Result |
| --- | --- |
| East | Frames 4–6 contain a curved sword. The automatic check flagged palette similarity of 0.927. |
| Southeast | Frame 5 shows a detached streak. The automatic check counted 17 disconnected pixels. |
| Southwest | The automatic check flagged a 2.18 px arm-joint difference from the requested pose. |
| West | No blade was visible on the bare body. Pose adherence was 0.60 px. |

Studio reported no structural hard failures. The visible sword and detached streak still failed the bare-body gate. The Slash remains a review draft, and the saved character still has only the standing pose. This confirms the [older east-facing Slash artifact](2026-11-07-paperdoll-cycle/prompt-trim-ab.md) on an independent eight-view 112 px rig, with a sword in three east frames.

## Provider receipts

| Stage | Completed requests | USD | Generations |
| --- | ---: | ---: | ---: |
| Standing joint checks | 8 | $0.040453 | 0 |
| Standing registration | 1 | $0 | 0.25 |
| Slash body renders | 8 | $0.058411 | 6 |
| Slash joint checks | 64 | $0.321431 | 0 |
| Total | 81 | $0.420296 | 6.25 |

USD rows are rounded. The provider reported a mix of USD and generation charges. All requests are settled. Registration job `80c59982-5e0c-44f0-b836-3e4dcdf44842`; Slash jobs `66fd34af-91b2-4f95-8d35-c1307b6635fe`, `4dd3adae-d7a8-4f67-8829-3a23b01edbc2`, `11b3a6cf-1557-4475-a78d-4fb218620cc5`, `c6fc5942-7f5c-4bd6-a416-9fe37f4e5dcf`, `56320770-7a0f-4d5a-83bd-bfbe7fc0abc3`, `b1669511-b7f4-4a48-8279-bd5cf34621d3`, `0cf92382-1fc2-459c-aecd-200c79caf304`, and `575d914d-66cd-4b32-a38e-ea601f437ff3`.
