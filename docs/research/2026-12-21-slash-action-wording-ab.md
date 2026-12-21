# Bare-body Slash action wording comparison

The [eight-view weapon pilot](2026-12-21-eight-view-weapon-qualification.md) found a sword in three east-facing body frames and a detached streak in one southeast frame. The move was unarmed, and its render request already told PixelLab to leave the hands empty. The issue also appeared in [an earlier side-facing Slash](2026-11-07-paperdoll-cycle/prompt-trim-ab.md).

## Method

The December 21, 2026 comparison used the saved production requests for East, Southeast, and West. It reconstructed all three original request identities through the app's request builder before dispatch. Both arms used the same eight authored poses per view, standing reference, measured standing joints, body description, camera, and seed 53481. The historical controls and two original-seed neutral renders used seed 53480. The changed seed makes the fresh control a live request instead of a replay of the original.

Within each pair only the raw body renderer's `action` changed:

- Control: `slash, empty hands, no weapon, no props, no effects`
- Neutral: `moving, empty hands, no weapon, no props, no effects`

The normal PixelLab queue submitted eight distinct `/animate-with-skeleton-v3` requests, six at the fresh seed and two at the original seed. The comparison screened the body outputs for props and detached parts. It did not measure joints or validate Slash motion quality.

## Fresh-seed comparison

All six jobs completed and returned eight frames each. Visual inspection in T3 Code Browser found no sword or detached streak in either arm, including the live control. The review was not blinded. This seed did not show an advantage for either wording. West was also clean in the pilot.

| Direction | Control job | Neutral job |
| --- | --- | --- |
| East | `846010db-a57f-43ec-b467-243e47e0fec4` | `7e30b8ca-e948-4852-a15b-e2c6fa5e3b1f` |
| Southeast | `fbbda273-843a-4339-8b22-522a809f4df1` | `4579b85e-ab47-4570-9a39-43e9077e3809` |
| West | `08857d31-433e-4ce0-9c4b-9f4b786f994a` | `6e6fab6f-5f87-4675-86be-04ed2eb414a1` |

The six jobs billed $0.057249. None reported a generation charge.

## Original-seed comparison

For the two originally defective views, two more live jobs kept the original seed 53480 and changed only `action`. The controls were historical renders from the pilot. The exact-request cache returns those saved results instead of submitting fresh controls with seed 53480.

| Direction | Saved control | New neutral render |
| --- | --- | --- |
| East | Sword in frames 4–6 | All eight frames show empty hands. Job `14d998f2-ab19-4410-a5be-dfefc205545b` |
| Southeast | Detached streak in frame 5 | No visible streak. Job `867a2c09-5343-472c-bdad-8b73a0a1d89b` |

All 64 new raw frames were inspected. The app's body-component check found zero detached pixels. That check detects disconnected pixels and can miss a sword attached to a hand. The two targeted neutral renders billed $0.022295. All eight experiment requests settled for **$0.079544 and 0 generations**. Combined with the weapon pilot, the reported spend was **$0.499840 and 6.25 generations**. All 6.25 generations came from the pilot. USD subtotals are rounded.

The neutral-wording renders for the two previously defective inputs were clean. The fresh-seed control was also clean. The experiment covered one rig, one move, and three of eight views. A production change still needs replicated results, measured joints, and review of all eight views. Equipment and export remain unverified.

## Frame evidence

After reconnecting to the same local library in regular, keyless Studio, all 64 raw frames decoded successfully from saved queue results. Each digest is the SHA-256 of the JSON array of `[width, height, SHA-256(RGBA bytes)]` tuples in animation order. The digests identify the reviewed pixels independently of PNG encoding.

| Render | Ordered frame digest |
| --- | --- |
| east · control | `08169c96a5d76da3584b54d3bbfbaa0afa4b51e5ec63c40824986b11799c79f4` |
| east · neutral | `160b850c338f6665e92fd7f8b13da91d403753c184d542882cd93f98fbe3554e` |
| southeast · control | `a9f97f24ddaf023a51acc76de4232fdedd5cba2ad9c02a3d5f474f22db84e722` |
| southeast · neutral | `b4a6207bc9bc39e9d62c796c9966ec7b7e9fc567f8b98dde57e36d7a756d8dc8` |
| west · control | `9aae182bd67b7913a5c219b3566c17742c51ebbd187cd66969b6ca30b89a9e1b` |
| west · neutral | `b962c69d3a75b57e8a2c1ff54a55735942ed6838a7f18ba611682808003a020d` |
| east · original-seed neutral | `9decbc6e92c9cc7070848bf6526a2615fc0515fd00071e8baa184a6b96c5006d` |
| southeast · original-seed neutral | `615a89b3e87cf46006a1ef8761c46837a623c87c0b51e50ec85934f84b546439` |

## Offline warning check

Regular keyless Studio decoded the stored renders and applied the same canvas normalization, palette similarity, and detached-pixel calculation as the production body renderer. This comparison used no additional requests. The existing palette threshold of 0.970 flagged the pilot East sword, and the existing detached-pixel warning flagged the Southeast streak. Neither warning fired on the nine visually clean samples. This narrow check does not establish accuracy on other bodies, lighting, or attached props whose colors already appear on the body.

| Render | Seed | Palette similarity | Detached pixels | Local request identity |
| --- | ---: | ---: | ---: | --- |
| east · original-seed neutral | 53480 | 1.000 | 0 | `889f1cff0b205e871cce0e369309a81b3b4d5e7d288c39969fd768d2e3c4d4a7` |
| pilot · east | 53480 | 0.927 | 0 | `cb3e8e52d456f570537c1b50692d135ef44d8be290b0577782f2401f36d3ff72` |
| pilot · south-east | 53480 | 0.995 | 17 | `da573cf4be5bb5ffa26b6da1af942fe35d4c8d38bc4b37350852386738f6e5df` |
| south-east · original-seed neutral | 53480 | 1.000 | 0 | `53591c19b5e9904dd1256b4fc1c3419bf64246a449925ae40542581133f00b73` |
| pilot · west | 53480 | 0.978 | 0 | `bc4c66c8b35aa7fd1a23945fce9ad44e293fc09b23201e039dd60b954eb9652b` |
| east · control | 53481 | 1.000 | 0 | `5676556d44830f2f0877bdbc8ba76505ab2d8f55ef702714279c824880a834d7` |
| east · neutral | 53481 | 1.000 | 0 | `4bc6d825ad5cf577382542165e7142c5ea67d1ec54f1e982700cff36e028aa13` |
| south-east · control | 53481 | 1.000 | 0 | `383876c98b46d705484e82e6c71a73712eaea891808b06c4f39b76b74e7ea96d` |
| south-east · neutral | 53481 | 1.000 | 0 | `f7fa740be62ec8895b960684561996541ef6b32231289bd2097a1174e64e1b53` |
| west · control | 53481 | 0.976 | 0 | `43fe59b038f75ec5a2b34fb4b0030150b1ddb1e6a7f020e60a1669e56a50ec8f` |
| west · neutral | 53481 | 0.973 | 0 | `e6ee823db50f5e01abf1dcaf35c44ca7e7d2624968b4d5273bae674b93875326` |

The provider requests and frames remain in the local Studio library. The report records their identifiers and digests.
