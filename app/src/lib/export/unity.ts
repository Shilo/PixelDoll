// Unity 2022.3 / Unity 6 export (manifest-spec §6.3): an Editor importer (no hand-written .meta) + one runtime component.
// unity/pixeldoll_unity.json is the manifest flattened for JsonUtility (no dictionaries).
import type { Manifest } from '../store/manifest.ts';
import type { OutFile } from './generic.ts';
import { handHides, hidesOf, layerFrame, variantCovers } from '../compose/compose.ts';
import { portableAssetName } from './paths.ts';
import { exportUnit } from '../rig/rig.ts';
import { ownValue } from '../runtime/paperdoll.js';

const UNITY_RUNTIME_REVISION = 11;
const UNITY_RUNTIME_FORMAT = 3;

function exportId(m: Manifest): string {
	// Namespace + assembly identity: importing different characters must not define duplicate C# types.
	let h = 0xcbf29ce484222325n;
	for (const c of m.exportId ?? `${m.name}\0${m.rig.baseHash}`)
		h = BigInt.asUintN(64, (h ^ BigInt(c.codePointAt(0)!)) * 0x100000001b3n);
	return `Character_${h.toString(16).padStart(16, '0')}`;
}

export function unityJson(m: Manifest, folder = false) {
	const { rig } = m;
	const anchors = (clip: string, part: 'lower' | 'upper', direction: string) =>
		m.actionLayers?.planes
			.find((plane) => plane.clip === clip && plane.part === part)
			?.anchors.find((row) => row.direction === direction)
			?.cells.map((point) =>
				point ? { x: point[0], y: point[1], present: true } : { present: false }
			) ?? [];
	return {
		name: m.exportId ?? portableAssetName(m.name.replace(/[^A-Za-z0-9_-]/g, '_') || 'Paperdoll'),
		...(folder ? { runtimeFormat: UNITY_RUNTIME_FORMAT } : { exportId: exportId(m) }),
		cellW: rig.cell.w,
		cellH: rig.cell.h,
		pivotX: rig.pivot.x,
		pivotY: rig.pivot.y,
		ppu: m.export?.pixelsPerUnit ?? exportUnit(rig),
		baseItem: rig.baseItem,
		omissions: m.export?.omissions ?? [],
		actionPairs:
			m.actionLayers?.pairs.map((pair) => ({
				...pair,
				lowerHip: anchors(pair.walk, 'lower', pair.direction),
				upperHip: anchors(pair.action, 'upper', pair.direction),
				cells: pair.cells.map((cell) => (cell ? { ...cell, eligible: true } : { eligible: false }))
			})) ?? [],
		directions: rig.directions.map((d) => d.id),
		rows: m.export?.rows ?? rig.directions.map((d) => d.id),
		mirrorOf: rig.directions.map((d) => d.mirrorOf ?? ''),
		roles: Object.entries(m.export?.roles ?? {}).flatMap(([role, candidates]) =>
			(candidates ?? []).map(({ clip, directions }) => ({ role, clip, directions }))
		),
		animations: rig.animations.map((a) => ({
			id: a.id,
			loop: a.loop,
			cells: a.cells,
			frames: a.frames,
			directions:
				(a as typeof a & { directions?: string[] }).directions ?? rig.directions.map((d) => d.id)
		})),
		materials: (m.materials ?? []).map((mat) => ({
			...mat,
			variants: Object.entries(mat.variants).map(([id, ramp]) => ({ id, ramp }))
		})),
		presets: m.presets.map((p) => ({
			id: p.id,
			items: Object.entries(p.items).map(([slot, item]) => ({ slot, item: item ?? '' })),
			variants: Object.entries(p.variants ?? {}).map(([id, variant]) => ({ id, variant }))
		})),
		slots: m.slots.map((s) => ({
			id: s.id,
			z: s.z,
			// Stowing reads the slot class; only held slots carry the flag, so other slots' data stays unchanged.
			...(s.class === 'held' ? { held: true } : {}),
			hides: handHides(m, s.id, s.hides ?? []),
			zOverrides: (s.zOverrides ?? []).map((o) => ({
				layer: o.layer,
				z: o.z,
				dir: o.dir ?? '',
				anim: o.anim ?? '',
				cell: o.cell ?? -1
			}))
		})),
		items: m.items.map((it) => ({
			id: it.id,
			slot: it.slot,
			variantOf: it.variantOf ?? '',
			...(it.stowed ? { stowed: true } : {}),
			underAll: variantCovers(it),
			materials: it.materials ?? [],
			hasHides: !!it.hides,
			hides: it.hides ? hidesOf(m, it) : [],
			layers: it.layers.map((l) => {
				const f = layerFrame(rig, l); // oversize layers: own cell + pivot; PPU stays the base's, so world scale matches
				return {
					id: l.id,
					role: l.role,
					z: l.z,
					cellW: f.w,
					cellH: f.h,
					pivotX: f.x,
					pivotY: f.y,
					sheets: rig.animations.map((a) => l.sheets![a.id]),
					sourceSheets: rig.animations.map(
						(a) => ownValue(l.sourceSheets, a.id) ?? l.sheets![a.id]
					),
					lowerSheets: rig.animations.map((a) => ownValue(l.actionSheets?.lower, a.id) ?? ''),
					upperSheets: rig.animations.map((a) => ownValue(l.actionSheets?.upper, a.id) ?? '')
				};
			})
		})),
		preset: Object.entries(m.presets[0]?.items ?? {}).map(([slot, item]) => ({
			slot,
			item: item ?? ''
		}))
	};
}

export const PAPERDOLL_CS = `using System;
using System.Collections.Generic;
using UnityEngine;

namespace PixelDoll
{
    [Serializable] public class PdActionHip { public int x, y; public bool present; }
    [Serializable] public class PdActionCell { public bool eligible; public int x, y; }
    [Serializable] public class PdOmission { public string clip, direction; public string[] items; }
    [Serializable] public class PdActionPair { public string walk, action, direction; public int upperCells; public string[] blocked; public PdActionCell[] cells; public PdActionHip[] lowerHip, upperHip; }
    [Serializable] public class PdFrame { public int cell; public int ms; }
    [Serializable] public class PdAnim { public string id; public bool loop; public int cells; public PdFrame[] frames; public string[] directions; }
    [Serializable] public class PdZOverride { public string layer; public int z; public string dir; public string anim; public int cell = -1; }
    [Serializable] public class PdSlot { public string id; public int z; public bool held; public string[] hides; public PdZOverride[] zOverrides; }
    [Serializable] public class PdLayer { public string id; public string role; public int z, cellW, cellH, pivotX, pivotY; public string[] sheets, sourceSheets, lowerSheets, upperSheets; }
    [Serializable] public class PdItem { public string id, slot, variantOf; public bool hasHides, stowed; public string[] hides, materials, underAll; public PdLayer[] layers; }
    [Serializable] public class PdEquip { public string slot; public string item; }
    [Serializable] public class PdSprites { public string item; public string layer; public Sprite[] sprites, sources, lower, upper; }
    [Serializable] public class PdNode { public string slot; public string role; public SpriteRenderer renderer; }
    [Serializable] public class PdVariant { public string id; public string variant; }
    [Serializable] public class PdRamp { public string id; public string[] ramp; }
    [Serializable] public class PdMaterial { public string id, owner, linkTo, defaultVariant; public string[] ramp; public PdRamp[] variants; }
    [Serializable] public class PdPreset { public string id; public PdEquip[] items; public PdVariant[] variants; }
    /// One clip a Play mode action can play and the facings it has art for; a role's entries are in fallback order.
    [Serializable] public class PdRole { public string role, clip; public string[] directions; }
    [Serializable]
    public class PaperdollData
    {
        public string name, baseItem, exportId;
        public int cellW, cellH, pivotX, pivotY;
        public float ppu;
        public string[] directions;
        /// Sheet rows top to bottom (export.rows), and each direction's mirror source ("" for none).
        public string[] rows, mirrorOf;
        public PdRole[] roles;
        public PdAnim[] animations;
        public PdActionPair[] actionPairs;
        public PdOmission[] omissions;
        public PdSlot[] slots;
        public PdItem[] items;
        public PdEquip[] preset;
        public PdMaterial[] materials;
        public PdPreset[] presets;

        /// Sheet rows; earlier exports store every direction.
        public int RowCount => rows != null && rows.Length > 0 ? rows.Length : directions.Length;

        /// The sheet row that stores a direction. A mirrored direction the sheets do not store is its source's row,
        /// drawn flipped about the pivot (compact exports keep every pivot on its cell's center).
        public int Row(string dir, out bool flip)
        {
            var stored = rows != null && rows.Length > 0 ? rows : directions;
            int row = Array.IndexOf(stored, dir);
            flip = row < 0;
            if (!flip) return row;
            int i = Array.IndexOf(directions, dir);
            return i >= 0 && mirrorOf != null && i < mirrorOf.Length ? Array.IndexOf(stored, mirrorOf[i]) : -1;
        }
    }

    /// The Animator drives a hidden clock; visible layers follow its frame name so recoloring cannot disturb playback.
    [DisallowMultipleComponent]
    public class Paperdoll : MonoBehaviour
    {
        public PaperdollData data;
        public List<PdSprites> library = new List<PdSprites>();
        public List<PdNode> nodes = new List<PdNode>();
        public List<PdEquip> equipped = new List<PdEquip>();
        public List<PdVariant> variants = new List<PdVariant>();
        public SpriteRenderer clock;
        Dictionary<string, Dictionary<string, Sprite>> maps;
        readonly Dictionary<string, Texture2D> textures = new Dictionary<string, Texture2D>();
        readonly Dictionary<string, Sprite> colored = new Dictionary<string, Sprite>();
        Sprite last;
        bool dirty = true;
        bool layerActions, actionLayered, stowed;
        PdAnim action;
        string actionDirection, actionWalk;
        int actionLowerCell;
        double actionElapsed, actionDuration;
        string shownFacing = "", shownClip = "", roleIntended = "";
        int roleMoving = -1; // what the last PlayRole left: 1 moving, 0 standing, -1 neither
        /// Plays attacks only in side profiles, as PixelDoll's Side-scroller does.
        public bool sideScroller;
        readonly List<SpriteRenderer> upperNodes = new List<SpriteRenderer>();

        /// The frozen item's category in the manifest.
        public string BaseSlot => Item(data.baseItem)?.slot ?? throw new InvalidOperationException("PixelDoll: missing base item " + data.baseItem);
        public SpriteRenderer Body => nodes.Find(n => n.slot == BaseSlot && n.role == "fg")?.renderer;

        /// Selects the generated state, preserving active playback and replaying a completed non-looping clip.
        public bool Play(string anim, string dir, bool restart = false)
        {
            var move = Array.Find(data.animations, a => a.id == anim);
            if (move == null || Array.IndexOf(move.directions, dir) < 0) { Debug.LogWarning("PixelDoll: unavailable move/direction " + anim + "/" + dir, this); return false; }
            action = null;
            dirty = true;
            shownFacing = dir;
            shownClip = anim;
            roleMoving = -1;
            var animator = GetComponent<Animator>();
            var stateName = anim + "_" + dir;
            var current = animator.GetCurrentAnimatorStateInfo(0);
            if (restart || (!move.loop && current.shortNameHash == Animator.StringToHash(stateName) && current.normalizedTime >= 1f)) animator.Play(stateName, 0, 0f);
            else animator.Play(stateName);
            return true;
        }

        /// The facing of the last Play, PlayRole or SetDirection; "" before the first.
        public string Direction => shownFacing;

        // Facing rules shared with PixelDoll's Play mode and the JavaScript runtimes (runtime/facing.js); keep them aligned.
        const double FacingDiagonal = 0.7071067811865476;
        static readonly string[] FacingIds = { "south", "east", "north", "west", "south-east", "north-east", "south-west", "north-west" };
        static readonly double[] FacingX = { 0, 1, 0, -1, FacingDiagonal, FacingDiagonal, -FacingDiagonal, -FacingDiagonal };
        static readonly double[] FacingY = { -1, 0, 1, 0, -FacingDiagonal, FacingDiagonal, -FacingDiagonal, FacingDiagonal };
        /// An exact tie with no remembered facing turns to a side view first, then front, then back.
        static readonly string[] FacingTies = { "east", "west", "south", "north", "south-east", "north-east", "south-west", "north-west" };

        static string Compass(string id)
        {
            if (id == null) return "";
            var key = id.ToLowerInvariant().Replace("-", "");
            foreach (var f in FacingIds) if (f.Replace("-", "") == key) return f;
            return "";
        }

        static bool FacingVector(string id, out double x, out double y)
        {
            int i = Array.IndexOf(FacingIds, Compass(id));
            x = i < 0 ? 0 : FacingX[i];
            y = i < 0 ? 0 : FacingY[i];
            return i >= 0;
        }

        static string NearestFacing(IList<string> directions, double vx, double vy, params string[] history)
        {
            var valid = new List<string>();
            foreach (var d in directions) if (Compass(d) != "" && !valid.Contains(d)) valid.Add(d);
            if (valid.Count == 0 || double.IsNaN(vx) || double.IsInfinity(vx) || double.IsNaN(vy) || double.IsInfinity(vy)) return "";
            double length = Math.Sqrt(vx * vx + vy * vy), ux = length > 0 ? vx / length : 0, uy = length > 0 ? vy / length : 0;
            var scores = new double[valid.Count];
            double best = double.NegativeInfinity;
            for (int i = 0; i < valid.Count; i++)
            {
                FacingVector(valid[i], out var fx, out var fy);
                scores[i] = ux * fx + uy * fy;
                best = Math.Max(best, scores[i]);
            }
            var ties = new List<string>();
            for (int i = 0; i < valid.Count; i++) if (best - scores[i] <= 1e-8) ties.Add(valid[i]);
            foreach (var preference in history)
            {
                var wanted = Compass(preference);
                if (wanted == "") continue;
                foreach (var t in ties) if (Compass(t) == wanted) return t;
            }
            var pick = ties[0];
            foreach (var t in ties) if (Array.IndexOf(FacingTies, Compass(t)) < Array.IndexOf(FacingTies, Compass(pick))) pick = t;
            return pick;
        }

        static string RoleRule(string role) =>
            role == "idle" || role == "walk" || role == "run" ? "gait"
            : role == "jump" ? "exact"
            : role == "attack" || role == "attackUp" || role == "attackDown" ? "attack" : "";

        static bool UnitAim(double x, double y, out double ux, out double uy)
        {
            ux = uy = 0;
            if (double.IsNaN(x) || double.IsInfinity(x) || double.IsNaN(y) || double.IsInfinity(y)) return false;
            double length = Math.Sqrt(x * x + y * y);
            if (length > 1e-6) { ux = x / length; uy = y / length; }
            return true;
        }

        /// The facing a character starts in: south, else east, else its first facing.
        static string StartFacing(IList<string> declared)
        {
            foreach (var wanted in new[] { "south", "east" }) foreach (var id in declared) if (Compass(id) == wanted) return id;
            return declared.Count > 0 ? declared[0] : "";
        }

        /// The character's own facing for a gait: the declared facing nearest the travel, or, standing still, the first
        /// of history it declares, else its starting facing.
        static string GaitIntent(IList<string> declared, double x, double y, params string[] history)
        {
            if (!UnitAim(x, y, out var ux, out var uy)) return "";
            if (ux != 0 || uy != 0) return NearestFacing(declared, ux, uy, history);
            foreach (var preference in history)
            {
                var wanted = Compass(preference);
                if (wanted == "") continue;
                foreach (var id in declared) if (Compass(id) == wanted) return id;
            }
            return StartFacing(declared);
        }

        static bool RoleFacing(IList<PdRole> candidates, string rule, double tx, double ty, string intended, string[] history, out string clip, out string direction)
        {
            clip = direction = "";
            if (!FacingVector(intended, out var fx, out var fy)) { fx = 0; fy = -1; }
            foreach (var candidate in candidates)
            {
                if (candidate == null || candidate.directions == null) continue;
                if (rule == "exact")
                {
                    if (intended != "" && Array.IndexOf(candidate.directions, intended) >= 0) { clip = candidate.clip; direction = intended; return true; }
                    continue;
                }
                var eligible = new List<string>();
                foreach (var d in candidate.directions)
                    if (FacingVector(d, out var vx, out var vy) && (rule == "attack" ? vx * tx + vy * ty > 1e-6 : vx * fx + vy * fy >= -1e-8)) eligible.Add(d);
                var pick = rule == "gait" && intended != "" && eligible.Contains(intended) ? intended : NearestFacing(eligible, tx, ty, history);
                if (pick != "") { clip = candidate.clip; direction = pick; return true; }
            }
            return false;
        }

        /// Resolves a role for an aim in ground coordinates (x east, y north): a compass id's vector or a Vector2.
        bool Resolve(string role, bool hasAim, double ax, double ay, out string clip, out string direction, out string intended)
        {
            clip = direction = intended = "";
            var rule = RoleRule(role);
            if (rule == "" || data.roles == null || !hasAim || !UnitAim(ax, ay, out var ux, out var uy)) return false;
            var candidates = new List<PdRole>();
            foreach (var c in data.roles) if (c != null && c.role == role) candidates.Add(c);
            var declared = data.directions ?? new string[0];
            if (rule == "attack")
            {
                // A zero aim attacks along the facing shown; a side-scroller shows only side profiles.
                if (!FacingVector(shownFacing, out var fx, out var fy)) { fx = 0; fy = -1; }
                bool aimed = ux != 0 || uy != 0;
                double tx = aimed ? ux : fx, ty = aimed ? uy : fy;
                if (sideScroller)
                {
                    tx = Math.Abs(tx) > 0.25 ? Math.Sign(tx) : (fx != 0 ? Math.Sign(fx) : 1);
                    ty = 0;
                    var side = new List<PdRole>();
                    foreach (var c in candidates)
                    {
                        if (c.directions == null) continue;
                        var kept = new List<string>();
                        foreach (var d in c.directions) if (FacingVector(d, out var vx, out var vy) && vx == tx && vy == 0) kept.Add(d);
                        side.Add(new PdRole { role = c.role, clip = c.clip, directions = kept.ToArray() });
                    }
                    candidates = side;
                }
                return RoleFacing(candidates, "attack", tx, ty, "", new[] { shownFacing }, out clip, out direction);
            }
            var history = new[] { shownFacing, roleIntended };
            intended = GaitIntent(declared, ax, ay, history);
            if (rule == "exact") return RoleFacing(candidates, "exact", ax, ay, intended, history, out clip, out direction);
            double gx = ux, gy = uy;
            if (gx == 0 && gy == 0 && !FacingVector(intended, out gx, out gy)) { gx = ax; gy = ay; }
            return RoleFacing(candidates, "gait", gx, gy, intended, history, out clip, out direction);
        }

        /// The clip a Play mode action (idle, walk, run, jump, attack, attackUp, attackDown) plays when asked to face dir,
        /// and the facing it plays in, as PixelDoll's Play mode picks them: the character's choices and fallbacks, turned
        /// to the nearest facing with art. False when the action has nothing to play.
        public bool ResolveRole(string role, string dir, out string clip, out string direction)
        {
            bool known = FacingVector(dir, out var x, out var y);
            return Resolve(role, known, x, y, out clip, out direction, out _);
        }

        /// ResolveRole for a movement or aim vector (x right, y up); Vector2.zero keeps the facing shown.
        public bool ResolveRole(string role, Vector2 aim, out string clip, out string direction) =>
            Resolve(role, true, aim.x, aim.y, out clip, out direction, out _);

        /// Plays ResolveRole(role, dir); warns and returns false without changing state when there is nothing to play. A
        /// gait that keeps its clip keeps its progress through a turn, and starts over when it starts or stops moving.
        public bool PlayRole(string role, string dir, bool restart = false)
        {
            bool known = FacingVector(dir, out var x, out var y);
            return PlayResolved(role, known, x, y, dir, restart);
        }

        /// PlayRole for a movement or aim vector (x right, y up); Vector2.zero keeps the facing shown.
        public bool PlayRole(string role, Vector2 aim, bool restart = false) =>
            PlayResolved(role, true, aim.x, aim.y, aim.ToString(), restart);

        bool PlayResolved(string role, bool hasAim, double x, double y, string ask, bool restart)
        {
            if (!Resolve(role, hasAim, x, y, out var clip, out var direction, out var intended))
            {
                Debug.LogWarning("PixelDoll: no clip for role/direction " + role + "/" + ask, this);
                return false;
            }
            // An attack takes stowed items back out first, as Play mode does.
            if (RoleRule(role) == "attack") SetStowed(false);
            bool gait = RoleRule(role) == "gait";
            int moving = gait ? (role == "idle" ? 0 : 1) : -1;
            bool same = gait && clip == shownClip && roleMoving >= 0;
            if (same && moving == roleMoving && !restart && direction != shownFacing)
            {
                action = null;
                if (!SetDirection(direction)) return false;
            }
            else if (!Play(clip, direction, restart || (same && moving != roleMoving))) return false;
            roleMoving = moving;
            if (intended != "") roleIntended = intended;
            return true;
        }

        /// Turns the active move to dir without restarting it: playlist entry, time, loop count and completion are kept.
        public bool SetDirection(string dir)
        {
            var animator = GetComponent<Animator>();
            animator.Update(0f); // applies a Play requested earlier this frame before reading the active state
            var current = animator.GetCurrentAnimatorStateInfo(0);
            PdAnim move = null;
            string active = null;
            foreach (var a in data.animations) foreach (var d in a.directions) if (current.shortNameHash == Animator.StringToHash(a.id + "_" + d)) { move = a; active = d; }
            if (move == null) { Debug.LogWarning("PixelDoll: no active move", this); return false; }
            if (Array.IndexOf(move.directions, dir) < 0) { Debug.LogWarning("PixelDoll: unavailable move/direction " + move.id + "/" + dir, this); return false; }
            shownFacing = dir;
            if (dir == active) return true;
            if (action != null && actionLayered && active == actionDirection) Sync();
            // Directions of one move share their timeline, so the normalized time (whole loops included) carries over.
            animator.Play(move.id + "_" + dir, 0, current.normalizedTime);
            animator.Update(0f);
            dirty = true;
            Sync();
            return true;
        }

        public bool IsActionPlaying => action != null;

        public void SetActionLayering(bool enabled)
        {
            layerActions = enabled;
        }

        public bool CanLayerAction(string anim, string dir)
        {
            var move = Array.Find(data.animations, a => a.id == anim);
            if (move == null || Array.IndexOf(move.directions, dir) < 0 || !clock || clock.sprite == null) return false;
            ParsePose(clock.sprite.name, out var walk, out var facing, out _);
            return facing == dir && ActionOutfitSupported(walk, dir, anim);
        }

        bool ActionOutfitSupported(string walk, string dir, string anim)
        {
            var pair = ActionPair(walk, dir, anim);
            if (pair == null) return false;
            // The outfit the action draws: gear its frames leave out neither shows nor hides other slots.
            var (outfit, hidden) = DrawOutfit(anim, dir);
            return !outfit.Exists(e => !hidden.Contains(e.slot) && Array.IndexOf(pair.blocked, Shown(e.item, outfit)) >= 0);
        }

        public string PlayAction(string anim, string dir)
        {
            var move = Array.Find(data.animations, a => a.id == anim);
            if (move == null || Array.IndexOf(move.directions, dir) < 0)
            {
                Debug.LogWarning("PixelDoll: unavailable move/direction " + anim + "/" + dir, this);
                return "";
            }
            GetComponent<Animator>().Update(0f); // applies a Play requested earlier this frame before reading the gait it layers over
            actionLayered = layerActions && CanLayerAction(anim, dir);
            action = move;
            actionDirection = dir;
            actionElapsed = actionDuration = 0;
            foreach (var frame in move.frames) actionDuration += frame.ms;
            dirty = true;
            Sync();
            return actionLayered ? "layered" : "full";
        }

        /// Puts held items away (default off): each draws its stowed look ("<item>@stowed"), or hides when it has none.
        /// Redraws now without restarting playback; Equip and ApplyPreset keep it.
        public void SetStowed(bool on)
        {
            if (on == stowed) return;
            stowed = on;
            CheckActionOutfit();
            dirty = true;
            Sync();
        }

        public bool IsStowed() => stowed;

        PdActionPair ActionPair(string walk, string dir, string move) =>
            Array.Find(data.actionPairs ?? Array.Empty<PdActionPair>(), p => p.walk == walk && p.action == move && p.direction == dir);

        void CheckActionOutfit()
        {
            if (action != null && actionLayered) actionLayered = ActionOutfitSupported(actionWalk, actionDirection, action.id);
        }

        Vector2Int? PairOffset(string walk, string dir, int lower, string move, int upper)
        {
            var pair = ActionPair(walk, dir, move);
            if (pair == null) return null;
            var cell = pair.cells[lower * pair.upperCells + upper];
            if (cell == null || !cell.eligible) return null;
            var lo = pair.lowerHip[lower];
            var hi = pair.upperHip[upper];
            return lo.present && hi.present ? new Vector2Int(lo.x - hi.x + cell.x, lo.y - hi.y + cell.y) : (Vector2Int?)null;
        }

        /// Equips itemId in slot (null or "" = empty); hides are re-applied on the next LateUpdate.
        public bool Equip(string slot, string itemId)
        {
            var item = Item(itemId);
            if (slot == BaseSlot || Slot(slot) == null || (!string.IsNullOrEmpty(itemId) && (item == null || item.slot != slot || !string.IsNullOrEmpty(item.variantOf)))) { Debug.LogWarning("PixelDoll: invalid equipment for " + slot, this); return false; }
            var e = equipped.Find(x => x.slot == slot);
            if (e == null) equipped.Add(e = new PdEquip { slot = slot });
            e.item = itemId ?? "";
            CheckActionOutfit();
            dirty = true;
            return true;
        }

        /// Uses exported exact palette ramps. null removes an explicit selection and restores the material default.
        public bool SetVariant(string id, string variant)
        {
            if (Array.Find(data.materials, m => m.id == id) == null) { Debug.LogWarning("PixelDoll: unknown material " + id, this); return false; }
            variants.RemoveAll(v => v.id == id);
            if (variant != null) variants.Add(new PdVariant { id = id, variant = variant });
            dirty = true;
            return true;
        }

        public bool ApplyPreset(string id)
        {
            var p = Array.Find(data.presets, x => x.id == id);
            if (p == null) { Debug.LogWarning("PixelDoll: unknown outfit " + id, this); return false; }
            equipped = new List<PdEquip>();
            foreach (var e in p.items) if (e.slot != BaseSlot) equipped.Add(new PdEquip { slot = e.slot, item = e.item });
            equipped.Add(new PdEquip { slot = BaseSlot, item = data.baseItem });
            variants = new List<PdVariant>();
            foreach (var v in p.variants) variants.Add(new PdVariant { id = v.id, variant = v.variant });
            CheckActionOutfit();
            dirty = true;
            return true;
        }

        void LateUpdate()
        {
            if (action != null)
            {
                actionElapsed += Time.deltaTime * 1000.0;
                if (actionElapsed >= actionDuration) action = null;
                dirty = true;
            }
            Sync();
        }
        void OnEnable() { maps = null; last = null; dirty = true; }

        public void Sync()
        {
            var s = clock ? clock.sprite : null;
            if (s == null || (s == last && !dirty)) return;
            last = s;
            dirty = false;
            if (maps == null)
            {
                maps = new Dictionary<string, Dictionary<string, Sprite>>();
                foreach (var l in library)
                {
                    var d = new Dictionary<string, Sprite>();
                    foreach (var sp in Application.isPlaying ? l.sources : l.sprites) d[sp.name] = sp;
                    maps[l.item + "/" + l.layer] = d;
                    AddPlane("lower", l.lower);
                    AddPlane("upper", l.upper);
                    void AddPlane(string part, Sprite[] sprites)
                    {
                        if (sprites == null || sprites.Length == 0) return;
                        var plane = new Dictionary<string, Sprite>();
                        foreach (var sp in sprites) plane[sp.name] = sp;
                        maps[part + ":" + l.item + "/" + l.layer] = plane;
                    }
                }
            }
            ParsePose(s.name, out var anim, out var dir, out var cell);
            var (outfit, hidden) = DrawOutfit(action?.id ?? anim, action == null ? dir : actionDirection);
            foreach (var renderer in upperNodes) renderer.enabled = false;
            var visible = new List<(SpriteRenderer renderer, int z, int order)>();
            if (action == null) RenderStack(visible, anim, dir, cell, "", outfit, hidden, false, Vector3.zero);
            else
            {
                var elapsed = actionElapsed;
                int index = 0;
                while (index + 1 < action.frames.Length && elapsed >= action.frames[index].ms)
                {
                    elapsed -= action.frames[index].ms;
                    index++;
                }
                int upperCell = action.frames[index].cell;
                if (actionLayered && dir == actionDirection)
                {
                    actionWalk = anim;
                    actionLowerCell = cell;
                }
                var offset = actionLayered
                    ? PairOffset(actionWalk, actionDirection, actionLowerCell, action.id, upperCell) : null;
                if (offset == null) RenderStack(visible, action.id, actionDirection, upperCell, "", outfit, hidden, false, Vector3.zero);
                else
                {
                    RenderStack(visible, actionWalk, actionDirection, actionLowerCell, "lower", outfit, hidden, false, Vector3.zero);
                    RenderStack(visible, action.id, actionDirection, upperCell, "upper", outfit, hidden, true,
                        new Vector3(offset.Value.x / data.ppu, -offset.Value.y / data.ppu));
                }
            }
            visible.Sort((a, b) => a.z != b.z ? a.z.CompareTo(b.z) : a.order.CompareTo(b.order));
            for (int i = 0; i < visible.Count; i++) visible[i].renderer.sortingOrder = i;
        }

        static void ParsePose(string name, out string anim, out string dir, out int cell)
        {
            int c2 = name.LastIndexOf('_'), c1 = name.LastIndexOf('_', c2 - 1);
            anim = name.Substring(0, c1);
            dir = name.Substring(c1 + 1, c2 - c1 - 1);
            cell = int.Parse(name.Substring(c2 + 1));
        }

        PaperdollData drawnData;
        string drawnAnim, drawnDir;
        bool drawnStowed;
        readonly List<PdEquip> drawnFor = new List<PdEquip>();
        (List<PdEquip> outfit, HashSet<string> hidden) drawn;

        /// The outfit a clip and facing draw and the slots it hides, kept until the clip, facing or equipment changes.
        (List<PdEquip> outfit, HashSet<string> hidden) DrawOutfit(string anim, string dir)
        {
            // equipped is public and the Inspector edits it in place, so its contents (not a version) key the result.
            // Omission rows name the shown item, which depends on the stowed flag.
            bool same = drawn.outfit != null && drawnData == data && anim == drawnAnim && dir == drawnDir && stowed == drawnStowed && drawnFor.Count == equipped.Count;
            for (int i = 0; same && i < equipped.Count; i++)
                same = drawnFor[i].slot == equipped[i].slot && drawnFor[i].item == equipped[i].item;
            if (same) return drawn;
            drawnData = data;
            drawnAnim = anim;
            drawnDir = dir;
            drawnStowed = stowed;
            drawnFor.Clear();
            foreach (var e in equipped) drawnFor.Add(new PdEquip { slot = e.slot, item = e.item });
            var omitted = data.omissions == null ? null :
                Array.Find(data.omissions, row => row.clip == anim && row.direction == dir)?.items;
            // The item shown in the slot (a tuck variant has its own art) decides, as in Play mode.
            var outfit = omitted == null || omitted.Length == 0
                ? new List<PdEquip>(drawnFor)
                : drawnFor.FindAll(e => Array.IndexOf(omitted, Shown(e.item, drawnFor)) < 0);
            drawn = (outfit, HiddenSlots(outfit));
            return drawn;
        }

        HashSet<string> HiddenSlots(List<PdEquip> outfit)
        {
            var hidden = new HashSet<string>();
            var baseItem = Item(data.baseItem);
            if (baseItem != null)
                foreach (var h in baseItem.hasHides ? baseItem.hides : Slot(BaseSlot)?.hides ?? Array.Empty<string>()) hidden.Add(h);
            var worn = new List<PdItem>();
            foreach (var e in outfit)
            {
                if (e.slot == BaseSlot) continue;
                var it = Item(e.item);
                if (it != null) worn.Add(it);
            }
            string[] HidesOf(PdItem it) => it.hasHides ? it.hides : Slot(it.slot)?.hides ?? Array.Empty<string>();
            int At(string slot) => Array.FindIndex(data.slots, x => x.id == slot);
            foreach (var it in worn)
            {
                // Of two worn items that hide each other's slot (two two-handed items), the later slot stays visible.
                if (worn.Exists(o => o != it && Array.IndexOf(HidesOf(it), o.slot) >= 0 && Array.IndexOf(HidesOf(o), it.slot) >= 0 && At(o.slot) > At(it.slot))) continue;
                foreach (var h in HidesOf(it)) hidden.Add(h);
            }
            return hidden;
        }

        void RenderStack(List<(SpriteRenderer renderer, int z, int order)> visible, string anim, string dir, int cell, string part, List<PdEquip> outfit, HashSet<string> hidden, bool upper, Vector3 offset)
        {
            string name = anim + "_" + dir + "_" + cell;
            for (int i = 0; i < nodes.Count; i++)
            {
                var n = nodes[i];
                var it = Item(Shown(n.slot == BaseSlot ? data.baseItem : outfit.Find(x => x.slot == n.slot)?.item, outfit));
                var layer = it == null ? null : Array.Find(it.layers, l => l.role == n.role);
                var renderer = upper ? UpperNode(i) : n.renderer;
                renderer.enabled = false;
                if (layer == null || hidden.Contains(n.slot)) continue;
                var key = (part.Length == 0 ? "" : part + ":") + it.id + "/" + layer.id;
                if (!maps.TryGetValue(key, out var m) || !m.TryGetValue(name, out var sp)) continue;
                renderer.sprite = Recolor(it, sp);
                data.Row(dir, out var flip);
                renderer.flipX = flip;
                if (upper) renderer.transform.localPosition = offset;
                renderer.enabled = true;
                visible.Add((renderer, Z(Slot(n.slot), layer, anim, dir, cell), i * 2 + (upper ? 1 : 0)));
            }
        }

        SpriteRenderer UpperNode(int i)
        {
            while (upperNodes.Count <= i)
            {
                var child = new GameObject("action_upper_" + upperNodes.Count);
                child.transform.SetParent(transform, false);
                upperNodes.Add(child.AddComponent<SpriteRenderer>());
            }
            return upperNodes[i];
        }

        string Variant(PdMaterial mat, HashSet<string> seen)
        {
            if (mat == null || !seen.Add(mat.id)) return null;
            if (!string.IsNullOrEmpty(mat.linkTo)) return Variant(Array.Find(data.materials, x => x.id == mat.linkTo), seen);
            return variants.Find(v => v.id == mat.id)?.variant ?? mat.defaultVariant;
        }

        static int RGB(string hex) => Convert.ToInt32(hex.Substring(1), 16);

        Sprite Recolor(PdItem item, Sprite source)
        {
            if (!Application.isPlaying) return source; // prefab preview uses persistent canonical sprites
            var swaps = new Dictionary<int, int>();
            foreach (var id in item.materials)
            {
                var mat = Array.Find(data.materials, x => x.id == id && (x.owner == item.id || x.owner == item.variantOf));
                if (mat == null) continue;
                string choice = Variant(mat, new HashSet<string>());
                var ramp = Array.Find(mat.variants, x => x.id == choice)?.ramp;
                if (ramp == null || ramp.Length != mat.ramp.Length) continue;
                for (int i = 0; i < ramp.Length; i++) swaps[RGB(mat.ramp[i])] = RGB(ramp[i]);
            }
            if (swaps.Count == 0) return source;
            string signature = "";
            foreach (var swap in swaps) signature += swap.Key + ":" + swap.Value + ",";
            string textureKey = item.id + "/" + source.texture.GetInstanceID() + "/" + signature;
            string spriteKey = textureKey + "/" + source.name;
            if (colored.TryGetValue(spriteKey, out var cached)) return cached;
            if (!textures.TryGetValue(textureKey, out var texture))
            {
                var pixels = source.texture.GetPixels32();
                for (int i = 0; i < pixels.Length; i++)
                {
                    var c = pixels[i];
                    if (c.a != 0 && swaps.TryGetValue((c.r << 16) | (c.g << 8) | c.b, out var rgb))
                        pixels[i] = new Color32((byte)(rgb >> 16), (byte)(rgb >> 8), (byte)rgb, c.a);
                }
                texture = new Texture2D(source.texture.width, source.texture.height, TextureFormat.RGBA32, false) { filterMode = FilterMode.Point, wrapMode = TextureWrapMode.Clamp };
                texture.SetPixels32(pixels);
                texture.Apply(false, true);
                textures[textureKey] = texture;
            }
            var sprite = Sprite.Create(texture, source.rect, new Vector2(source.pivot.x / source.rect.width, source.pivot.y / source.rect.height), source.pixelsPerUnit, 0, SpriteMeshType.FullRect);
            sprite.name = source.name;
            colored[spriteKey] = sprite;
            return sprite;
        }

        void OnDestroy()
        {
            foreach (var sprite in colored.Values) Destroy(sprite);
            foreach (var texture in textures.Values) Destroy(texture);
        }

        /// Most specific zOverride (cell > anim > dir > none, later wins on ties), else the layer's z.
        public static int Z(PdSlot slot, PdLayer layer, string anim, string dir, int cell)
        {
            int z = layer.z, best = -1;
            if (slot?.zOverrides != null)
                foreach (var o in slot.zOverrides)
                {
                    bool hasDir = !string.IsNullOrEmpty(o.dir), hasAnim = !string.IsNullOrEmpty(o.anim);
                    if (o.layer != layer.role || (hasDir && o.dir != dir) || (hasAnim && o.anim != anim) || (o.cell >= 0 && o.cell != cell)) continue;
                    int rank = o.cell >= 0 ? 3 : hasAnim ? 2 : hasDir ? 1 : 0;
                    if (rank >= best) { best = rank; z = o.z; }
                }
            return z;
        }

        PdItem Item(string id) => string.IsNullOrEmpty(id) ? null : Array.Find(data.items, i => i.id == id);
        /// The item drawn for an equipped id: "<item>~<other>" (baked: hair tucked under a worn helmet, slots[].clips) when it exists.
        /// While stowed, a held slot's item draws its stowed variant (variantOf plus stowed), or nothing ("").
        string Shown(string id, List<PdEquip> outfit)
        {
            if (string.IsNullOrEmpty(id)) return id;
            if (stowed && Slot(Item(id)?.slot)?.held == true)
                return Array.Find(data.items, v => v.variantOf == id && v.stowed)?.id ?? "";
            string shown = id;
            int count = 0;
            foreach (var variant in data.items)
            {
                var required = variant.underAll ?? Array.Empty<string>();
                if (variant.variantOf == id && required.Length > count && Array.TrueForAll(required, cover => outfit.Exists(e => e.item == cover)))
                {
                    shown = variant.id;
                    count = required.Length;
                }
            }
            return shown;
        }
        PdSlot Slot(string id) => Array.Find(data.slots, s => s.id == id);
    }
}
`;

const SHARED_IMPORT_HOOKS = `        const int RuntimeFormat = ${UNITY_RUNTIME_FORMAT};
        const int RuntimeRevision = ${UNITY_RUNTIME_REVISION};
        static readonly HashSet<string> Pending = new HashSet<string>();

        static void OnPostprocessAllAssets(string[] imported, string[] deleted, string[] moved, string[] movedFrom, bool didDomainReload)
        {
            foreach (var path in imported.Concat(moved)) Queue(path);
            const string generated = "/unity/Generated";
            foreach (var path in deleted.Concat(movedFrom))
            {
                // Unity can report only the children when a folder is deleted outside the editor.
                int start = path.EndsWith(generated, System.StringComparison.Ordinal)
                    ? path.Length - generated.Length
                    : path.LastIndexOf(generated + "/", System.StringComparison.Ordinal);
                if (start >= 0) Queue(path.Substring(0, start) + Json);
            }
            if (!didDomainReload) return;
            foreach (var guid in AssetDatabase.FindAssets("pixeldoll_unity t:TextAsset", new[] { "Assets" }))
                Queue(AssetDatabase.GUIDToAssetPath(guid));
        }

        static void Queue(string path)
        {
            if (!path.StartsWith("Assets/") || !path.EndsWith(Json) || !Pending.Add(path)) return;
            EditorApplication.delayCall += () =>
            {
                Pending.Remove(path);
                if (!File.Exists(path)) return;
                try { Import(path); }
                catch (System.Exception error) { Debug.LogError("PixelDoll: could not import " + path + ": " + error.Message); }
            };
        }

        static bool Supports(string json)
        {
            // JsonUtility alone does not distinguish an omitted field from one explicitly set to its default.
            using (var reader = JsonReaderWriterFactory.CreateJsonReader(Encoding.UTF8.GetBytes(json), XmlDictionaryReaderQuotas.Max))
            {
                reader.MoveToContent();
                if (reader.GetAttribute("type") != "object") return false;
                reader.ReadStartElement("root");
                int format = 0;
                while (reader.MoveToContent() == XmlNodeType.Element)
                {
                    if (reader.Name == "exportId") return false;
                    if (reader.Name != "runtimeFormat") { reader.Skip(); continue; }
                    if (format != 0 || reader.GetAttribute("type") != "number" ||
                        !int.TryParse(reader.ReadElementContentAsString(), NumberStyles.None, CultureInfo.InvariantCulture, out format) ||
                        format < 1 || format > RuntimeFormat) return false;
                }
                return format != 0;
            }
        }

        static void CheckAssetPath(string path, HashSet<string> checkedPaths)
        {
            if (!checkedPaths.Add(path)) return;
            foreach (var segment in path.Split('/'))
                if (segment.Length == 0 || segment.TrimEnd(' ', '.') != segment ||
                    segment.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0 || segment.Contains(":") || segment.Contains("\\\\"))
                    throw new InvalidDataException("Unsafe asset path: " + path);
            // Unity may write the asset's sidecar too. Reject junctions and symlinks on either path.
            var directory = Path.GetDirectoryName(path).Replace('\\\\', '/');
            if (directory.Length != 0) CheckAssetPath(directory, checkedPaths);
            CheckLink(path);
            CheckLink(path + ".meta");
        }

        static void CheckLink(string path)
        {
            FileAttributes attributes;
            try { attributes = File.GetAttributes(path); }
            catch (FileNotFoundException) { return; }
            catch (DirectoryNotFoundException) { return; }
            if ((attributes & FileAttributes.ReparsePoint) != 0)
                throw new InvalidDataException("Linked asset path: " + path);
        }

        static (string[] outputs, HashSet<string> sheets) ValidatePaths(string root, string outDir, PaperdollData data, HashSet<string> checkedPaths)
        {
            var generated = new List<string>();
            var sheets = new HashSet<string>(System.StringComparer.OrdinalIgnoreCase);
            void Output(string stem, string ext)
            {
                if (string.IsNullOrEmpty(stem) || stem.Contains("/"))
                    throw new InvalidDataException("Invalid generated asset name: " + stem);
                var path = outDir + "/" + stem + ext;
                CheckAssetPath(path, checkedPaths);
                generated.Add(path);
            }
            Output(data.name, ".controller");
            Output(data.name, ".prefab");
            foreach (var anim in data.animations)
                foreach (var dir in anim.directions) Output(anim.id + "_" + dir, ".anim");

            foreach (var item in data.items)
                foreach (var layer in item.layers)
                {
                    void Sheets(string[] paths, bool required)
                    {
                        if (paths == null && !required) return;
                        if (paths == null || paths.Length != data.animations.Length)
                            throw new InvalidDataException("Sheets must match the animations.");
                        foreach (var sheet in paths)
                        {
                            if (!required && string.IsNullOrEmpty(sheet)) continue;
                            if (string.IsNullOrEmpty(sheet) || !sheet.EndsWith(".png", System.StringComparison.OrdinalIgnoreCase))
                                throw new InvalidDataException("Expected a relative PNG path: " + sheet);
                            var path = root + "/" + sheet;
                            CheckAssetPath(path, checkedPaths);
                            if (!(AssetImporter.GetAtPath(path) is TextureImporter))
                                throw new InvalidDataException("Missing texture: " + path);
                            sheets.Add(sheet);
                        }
                    }
                    Sheets(layer.sheets, true);
                    Sheets(layer.sourceSheets, true);
                    Sheets(layer.lowerSheets, false);
                    Sheets(layer.upperSheets, false);
                }
            return (generated.Distinct().ToArray(), sheets);
        }

        [System.Serializable]
        sealed class GeneratedAsset
        {
            public string name;
            public string hash;
        }

        [System.Serializable]
        sealed class GeneratedAssets
        {
            public GeneratedAsset[] entries;
            public GeneratedAsset[] sheets;
        }

        static string Fingerprint(string path)
        {
            // Hash serialized object data instead of Unity's on-disk YAML or binary representation.
            IEnumerable<Object> assets = AssetDatabase.LoadAllAssetsAtPath(path);
            if (AssetDatabase.LoadMainAssetAtPath(path) is GameObject prefab)
                assets = prefab.GetComponentsInChildren<Transform>(true)
                    .SelectMany(child => child.GetComponents<Component>().Cast<Object>().Prepend(child.gameObject));
            var data = new StringBuilder();
            var importer = AssetImporter.GetAtPath(path);
            if (importer != null) data.Append(EditorJsonUtility.ToJson(importer)).Append('\\n');
            foreach (var entry in assets.Where(asset => asset != null)
                .Select(asset => (id: GlobalObjectId.GetGlobalObjectIdSlow(asset).ToString(), asset))
                .OrderBy(entry => entry.id, System.StringComparer.Ordinal))
                data.Append(entry.id).Append('\\n').Append(EditorJsonUtility.ToJson(entry.asset)).Append('\\n');
            return Hash128.Compute(data.ToString()).ToString();
        }

        // Unity stores all texture import settings, including the importer platform overrides and sprite slicing, in the sidecar.
        static string SheetFingerprint(string path) => Hash128.Compute(File.ReadAllText(path + ".meta")).ToString();

        // A PNG nobody has configured still has everything Slice replaces at the values of a fresh import in a 3D-mode or 2D-mode
        // project: the import settings, the sprite rects and the Sprite Editor data stored with them.
        static bool StockSheet(string path)
        {
            var ti = (TextureImporter)AssetImporter.GetAtPath(path);
            var settings = new TextureImporterSettings();
            ti.ReadTextureSettings(settings);
            if (ti.filterMode != FilterMode.Bilinear || ti.textureCompression != TextureImporterCompression.Compressed || ti.crunchedCompression ||
                ti.maxTextureSize != 2048 || ti.isReadable || ti.spritePixelsPerUnit != 100 || settings.spriteMeshType != SpriteMeshType.Tight ||
                ti.wrapModeV != ti.wrapModeU || ti.wrapModeW != ti.wrapModeU)
                return false;
            bool sprite = ti.textureType == TextureImporterType.Sprite;
            if (sprite
                ? ti.spriteImportMode != SpriteImportMode.Multiple || ti.npotScale != TextureImporterNPOTScale.None ||
                    ti.wrapModeU != TextureWrapMode.Clamp || ti.mipmapEnabled || !ti.alphaIsTransparency
                : ti.textureType != TextureImporterType.Default || ti.spriteImportMode != SpriteImportMode.None ||
                    ti.npotScale != TextureImporterNPOTScale.ToNearest || ti.wrapModeU != TextureWrapMode.Repeat || !ti.mipmapEnabled ||
                    ti.alphaIsTransparency)
                return false;
            // A fresh import has one full-sheet sprite in 2D mode and none in 3D mode, with no outlines, physics shapes,
            // skinning, custom data, metadata or secondary textures.
            var stockName = Path.GetFileNameWithoutExtension(path) + "_0";
            int sprites = sprite ? 1 : 0;
            var sheet = new SerializedObject(ti).FindProperty("m_SpriteSheet");
            var end = sheet.GetEndProperty();
            var p = sheet.Copy();
            for (bool enter = true; p.Next(enter) && !SerializedProperty.EqualContents(p, end); enter = p.propertyType != SerializedPropertyType.String)
            {
                if (p.propertyType == SerializedPropertyType.String)
                {
                    if (p.stringValue.Length != 0 && p.name != "m_SpriteID" && p.stringValue != stockName) return false;
                }
                else if (p.isArray && p.name != "Array")
                {
                    bool listed = p.propertyPath == "m_SpriteSheet.m_Sprites" || p.propertyPath == "m_SpriteSheet.m_NameFileIdTable";
                    if (p.arraySize != (listed ? sprites : 0)) return false;
                }
                else if (p.name == "m_TessellationDetail" && p.floatValue != -1) return false;
            }
            if (!sprite) return true;
            var factories = new SpriteDataProviderFactories();
            factories.Init();
            var dp = factories.GetSpriteEditorDataProviderFromObject(ti);
            dp.InitSpriteEditorDataProvider();
            var rects = dp.GetSpriteRects();
            ti.GetSourceTextureWidthAndHeight(out var width, out var height);
            return rects.Length == 1 && rects[0].name == stockName && rects[0].rect == new Rect(0, 0, width, height) &&
                rects[0].alignment == SpriteAlignment.Center && rects[0].pivot == new Vector2(0.5f, 0.5f) && rects[0].border == Vector4.zero;
        }

        // Sheets that leave the manifest keep their records, so their settings are still checked if they return.
        static string[] PriorOutputs(string outDir, string index, string[] outputs, HashSet<string> checkedPaths, string root, HashSet<string> sheets, out GeneratedAsset[] keptSheets)
        {
            keptSheets = System.Array.Empty<GeneratedAsset>();
            if (File.Exists(outDir)) return null;
            if (!Directory.Exists(outDir)) return System.Array.Empty<string>();
            if (!File.Exists(index))
                return Directory.EnumerateFileSystemEntries(outDir).Any() ? null : System.Array.Empty<string>();
            var saved = JsonUtility.FromJson<GeneratedAssets>(File.ReadAllText(index));
            if (saved?.entries == null || saved.entries.Length == 0 || saved.sheets == null || saved.sheets.Length == 0) return null;
            var recorded = new HashSet<string>(System.StringComparer.OrdinalIgnoreCase);
            foreach (var entry in saved.sheets)
                if (entry == null || string.IsNullOrEmpty(entry.name) || !recorded.Add(entry.name) ||
                    (sheets.TryGetValue(entry.name, out var sheet) && SheetFingerprint(root + "/" + sheet) != entry.hash))
                    return null;
            // Without a baseline, only a sheet still at Unity's import defaults is safe to configure.
            foreach (var sheet in sheets)
                if (!recorded.Contains(sheet) && !StockSheet(root + "/" + sheet)) return null;
            keptSheets = saved.sheets.Where(entry => !sheets.Contains(entry.name) && File.Exists(root + "/" + entry.name + ".meta")).ToArray();
            var known = new HashSet<string>(System.StringComparer.OrdinalIgnoreCase);
            foreach (var entry in saved.entries)
            {
                if (entry == null || string.IsNullOrEmpty(entry.name) || entry.name.Contains("/") || !known.Add(entry.name))
                    return null;
                var path = outDir + "/" + entry.name;
                CheckAssetPath(path, checkedPaths);
                if (!File.Exists(path) || Fingerprint(path) != entry.hash) return null;
            }
            foreach (var path in outputs)
                if (!known.Contains(Path.GetFileName(path)) &&
                    (File.Exists(path) || Directory.Exists(path) || File.Exists(path + ".meta") || Directory.Exists(path + ".meta")))
                    return null;
            return saved.entries.Select(entry => outDir + "/" + entry.name).ToArray();
        }

        static void RecordGenerated(string index, IEnumerable<string> outputs, string root, HashSet<string> sheets, GeneratedAsset[] keptSheets)
        {
            var state = new GeneratedAssets
            {
                entries = outputs.Select(path => new GeneratedAsset { name = Path.GetFileName(path), hash = Fingerprint(path) }).ToArray(),
                sheets = sheets.Select(sheet => new GeneratedAsset { name = sheet, hash = SheetFingerprint(root + "/" + sheet) }).Concat(keptSheets).ToArray()
            };
            File.WriteAllText(index, JsonUtility.ToJson(state, true));
        }
`;

function importerSource(folder = false) {
	return `using System.Collections.Generic;
using System.IO;
using System.Linq;${folder ? '\nusing System.Globalization;\nusing System.Runtime.Serialization.Json;\nusing System.Text;\nusing System.Xml;' : ''}
using UnityEditor;
using UnityEditor.Animations;
using UnityEditor.U2D.Sprites;
using UnityEngine;
using UnityEngine.Rendering;

namespace PixelDoll.Editor
{
    /// Imports a PixelDoll export folder placed anywhere under Assets/: slices every layer sheet (Point, uncompressed, PPU,
    /// custom pivot), builds body clips + an Animator Controller + a prefab (Sorting Group, Paperdoll, one SpriteRenderer per
    /// slot/role). Requires only the 2D Sprite package, no 2D Animation package.
    /// Output: <export>/unity/Generated/. Runs on import of unity/pixeldoll_unity.json and ${folder ? 'after scripts reload.' : 'from Tools > PixelDoll.'}
    public class PixelDollImporter : AssetPostprocessor
    {
        const string Json = "/unity/pixeldoll_unity.json";
${
	folder
		? SHARED_IMPORT_HOOKS
		: `        const string ExportId = "__EXPORT_ID__";

        static void OnPostprocessAllAssets(string[] imported, string[] deleted, string[] moved, string[] movedFrom)
        {
            foreach (var p in imported.Where(p => p.EndsWith(Json)))
                EditorApplication.delayCall += () => Import(p);
        }

        [MenuItem("Tools/PixelDoll/__EXPORT_ID__/Import")]
        public static void ImportAll()
        {
            foreach (var p in AssetDatabase.FindAssets("pixeldoll_unity").Select(AssetDatabase.GUIDToAssetPath).Where(p => p.EndsWith(Json)))
                Import(p);
        }
`
}
        ${folder ? 'static' : 'public static'} void Import(string jsonPath)
        {
            var unityDir = Path.GetDirectoryName(jsonPath).Replace('\\\\', '/');
            var root = Path.GetDirectoryName(unityDir).Replace('\\\\', '/');${
							folder
								? `
            if (!root.StartsWith("Assets/")) return;
            var checkedPaths = new HashSet<string>();
            CheckAssetPath(jsonPath, checkedPaths);
            var json = File.ReadAllText(jsonPath);
            if (!Supports(json)) return;
            var d = JsonUtility.FromJson<PaperdollData>(json);
            var outDir = unityDir + "/Generated";
            var (outputs, sheets) = ValidatePaths(root, outDir, d, checkedPaths);
            var digest = Hash128.Compute(RuntimeRevision + ":" + json).ToString();
            var prefab = AssetDatabase.LoadAssetAtPath<GameObject>(outDir + "/" + d.name + ".prefab");
            if (prefab != null && prefab.GetComponent<Paperdoll>()?.importDigest == digest && outputs.All(File.Exists)) return;
            var index = outDir + "/.pixeldoll-generated.json";
            CheckAssetPath(index, checkedPaths);
            var prior = PriorOutputs(outDir, index, outputs, checkedPaths, root, sheets, out var keptSheets);
            if (prior == null)
            {
                Debug.LogWarning("PixelDoll: skipped updating " + jsonPath + " because generated assets or sheet import settings have changed, have no recorded baseline, or were customized before PixelDoll used the sheet. Delete " + outDir + "/ to rebuild the assets and reapply PixelDoll's sheet settings.");
                return;
            }`
								: `
            var d = JsonUtility.FromJson<PaperdollData>(File.ReadAllText(jsonPath));
            if (d.exportId != ExportId) return; // other exported characters have independent assemblies/importers
            var outDir = unityDir + "/Generated";`
						}
            if (!AssetDatabase.IsValidFolder(outDir)) AssetDatabase.CreateFolder(unityDir, "Generated");

            var library = new List<PdSprites>();
            foreach (var it in d.items)
                foreach (var l in it.layers)
                {
                    var sprites = new List<Sprite>();
                    var sources = new List<Sprite>();
                    var lower = new List<Sprite>();
                    var upper = new List<Sprite>();
                    for (int a = 0; a < d.animations.Length; a++)
                    {
                        var sliced = Slice(root + "/" + l.sheets[a], d, l, d.animations[a]);
                        sprites.AddRange(sliced);
                        sources.AddRange(l.sourceSheets[a] == l.sheets[a] ? sliced : Slice(root + "/" + l.sourceSheets[a], d, l, d.animations[a]));
                        if (l.lowerSheets != null && !string.IsNullOrEmpty(l.lowerSheets[a])) lower.AddRange(Slice(root + "/" + l.lowerSheets[a], d, l, d.animations[a]));
                        if (l.upperSheets != null && !string.IsNullOrEmpty(l.upperSheets[a])) upper.AddRange(Slice(root + "/" + l.upperSheets[a], d, l, d.animations[a]));
                    }
                    library.Add(new PdSprites { item = it.id, layer = l.id, sprites = sprites.ToArray(), sources = sources.ToArray(), lower = lower.ToArray(), upper = upper.ToArray() });
                }

            var bodyLayer = d.items.First(i => i.id == d.baseItem).layers.First(l => l.role == "fg");
            var body = library.Find(x => x.item == d.baseItem && x.layer == bodyLayer.id).sprites.ToDictionary(s => s.name);
            var ctrlPath = outDir + "/" + d.name + ".controller";
            var controller = AssetDatabase.LoadAssetAtPath<AnimatorController>(ctrlPath);
            if (controller == null) controller = AnimatorController.CreateAnimatorControllerAtPath(ctrlPath);
            var machine = controller.layers[0].stateMachine;
            foreach (var state in machine.states) machine.RemoveState(state.state);
            bool firstState = true;
            foreach (var a in d.animations)
                foreach (var dir in a.directions)
                {
                    int gcd = a.frames.Aggregate(0, (g, f) => Gcd(g, f.ms));
                    var clip = new AnimationClip { name = a.id + "_" + dir, frameRate = 1000f / gcd };
                    var keys = new List<ObjectReferenceKeyframe>();
                    long elapsedMs = 0;
                    foreach (var f in a.frames)
                    {
                        keys.Add(new ObjectReferenceKeyframe { time = elapsedMs / 1000f, value = body[a.id + "_" + dir + "_" + f.cell] });
                        elapsedMs += f.ms;
                    }
                    // Unity includes one sample after the final object-reference key.
                    if (a.frames.Last().ms > gcd) keys.Add(new ObjectReferenceKeyframe { time = (elapsedMs - gcd) / 1000f, value = keys[keys.Count - 1].value });
                    AnimationUtility.SetObjectReferenceCurve(clip, EditorCurveBinding.PPtrCurve("clock", typeof(SpriteRenderer), "m_Sprite"), keys.ToArray());
                    var settings = AnimationUtility.GetAnimationClipSettings(clip);
                    settings.loopTime = a.loop;
                    AnimationUtility.SetAnimationClipSettings(clip, settings);
                    clip = Save(clip, outDir + "/" + clip.name + ".anim");
                    controller.AddMotion(clip);
                    if (firstState) { machine.defaultState = machine.states.Last().state; firstState = false; }
                }

            var go = new GameObject(d.name);
            go.AddComponent<SortingGroup>();
            go.AddComponent<Animator>().runtimeAnimatorController = controller;
            var doll = go.AddComponent<Paperdoll>();
            doll.data = d;
            doll.library = library;${folder ? '\n            doll.importDigest = digest;' : ''}
            if (d.presets.Length > 0) doll.ApplyPreset(d.presets[0].id);
            else doll.equipped.Add(new PdEquip { slot = doll.BaseSlot, item = d.baseItem });
            var clock = new GameObject("clock");
            clock.transform.SetParent(go.transform, false);
            doll.clock = clock.AddComponent<SpriteRenderer>();
            doll.clock.enabled = false;
            // One node per slot and layer role the data uses, in the tie order bg, fg, then any other role (stow_back).
            var roles = d.items.SelectMany(i => i.layers.Select(l => l.role)).Distinct()
                .OrderBy(r => r == "bg" ? 0 : r == "fg" ? 1 : 2).ThenBy(r => r, System.StringComparer.Ordinal).ToArray();
            foreach (var s in d.slots)
                foreach (var role in roles)
                {
                    if (!d.items.Any(i => i.slot == s.id && i.layers.Any(l => l.role == role))) continue;
                    var child = new GameObject(s.id + "_" + role);
                    child.transform.SetParent(go.transform, false);
                    doll.nodes.Add(new PdNode { slot = s.id, role = role, renderer = child.AddComponent<SpriteRenderer>() });
                }
            var initial = d.animations.First(a => a.directions.Length > 0);
            doll.clock.sprite = body[initial.id + "_" + initial.directions[0] + "_" + initial.frames[0].cell];
            doll.Sync();
            PrefabUtility.SaveAsPrefabAsset(go, outDir + "/" + d.name + ".prefab");
            Object.DestroyImmediate(go);
            ${
							folder
								? `foreach (var output in outputs) AssetDatabase.SaveAssetIfDirty(AssetDatabase.GUIDFromAssetPath(output));
            RecordGenerated(index, outputs.Union(prior, System.StringComparer.OrdinalIgnoreCase), root, sheets, keptSheets);`
								: 'AssetDatabase.SaveAssets();'
						}
            Debug.Log("PixelDoll: imported " + d.name + ": " + library.Sum(l => l.sprites.Length) + " sprites in " + library.Count + " layers, " + d.animations.Length * d.directions.Length + " clips -> " + outDir);
        }

        /// Each layer is sliced by its own cell (oversize layers, e.g. 96x96) with its own pivot; PPU is the base's for all.
        static Sprite[] Slice(string png, PaperdollData d, PdLayer l, PdAnim a)
        {
            int size = Mathf.Max(a.cells * l.cellW, d.RowCount * l.cellH);
            if (size > 16384) throw new System.InvalidOperationException("PixelDoll sheet exceeds Unity's 16384-pixel import limit: " + png);
            var ti = (TextureImporter)AssetImporter.GetAtPath(png);
            ti.textureType = TextureImporterType.Sprite;
            ti.spriteImportMode = SpriteImportMode.Multiple;
            ti.filterMode = FilterMode.Point;
            ti.textureCompression = TextureImporterCompression.Uncompressed;
            ti.crunchedCompression = false;
            ti.npotScale = TextureImporterNPOTScale.None;
            ti.wrapMode = TextureWrapMode.Clamp;
            ti.maxTextureSize = Mathf.Max(32, Mathf.NextPowerOfTwo(size));
            ti.isReadable = true; // exact source-ramp swaps, cached per item/selection at runtime
            ti.mipmapEnabled = false;
            ti.alphaIsTransparency = true;
            ti.spritePixelsPerUnit = d.ppu;
            var textureSettings = new TextureImporterSettings();
            ti.ReadTextureSettings(textureSettings);
            textureSettings.spriteMeshType = SpriteMeshType.FullRect;
            ti.SetTextureSettings(textureSettings);
            var factories = new SpriteDataProviderFactories();
            factories.Init();
            var dp = factories.GetSpriteEditorDataProviderFromObject(ti);
            dp.InitSpriteEditorDataProvider();
            var old = new Dictionary<string, GUID>();
            foreach (var r in dp.GetSpriteRects()) old[r.name] = r.spriteID; // keep sprite ids stable across re-imports
            int texH = d.RowCount * l.cellH;
            var rects = new List<SpriteRect>();
            // Every direction gets named sprites; a mirrored one the sheet does not store shares its source's rects.
            foreach (var direction in d.directions)
                for (int c = 0; c < a.cells; c++)
                {
                    int row = d.Row(direction, out _);
                    var name = a.id + "_" + direction + "_" + c;
                    rects.Add(new SpriteRect
                    {
                        name = name,
                        rect = new Rect(c * l.cellW, texH - (row + 1) * l.cellH, l.cellW, l.cellH), // Unity rects start bottom-left
                        alignment = SpriteAlignment.Custom,
                        pivot = new Vector2((float)l.pivotX / l.cellW, 1f - (float)l.pivotY / l.cellH),
                        spriteID = old.TryGetValue(name, out var id) ? id : GUID.Generate(),
                    });
                }
            dp.SetSpriteRects(rects.ToArray());
            dp.GetDataProvider<ISpriteNameFileIdDataProvider>()?.SetNameFileIdPairs(rects.Select(r => new SpriteNameFileIdPair(r.name, r.spriteID)));
            dp.Apply();
            ti.SaveAndReimport();
            return AssetDatabase.LoadAllAssetsAtPath(png).OfType<Sprite>().ToArray();
        }

        static T Save<T>(T asset, string path) where T : Object
        {
            var existing = AssetDatabase.LoadAssetAtPath<T>(path);
            if (existing == null) { AssetDatabase.CreateAsset(asset, path); return asset; }
            EditorUtility.CopySerialized(asset, existing);
            EditorUtility.SetDirty(existing);
            Object.DestroyImmediate(asset);
            return existing;
        }

        static int Gcd(int a, int b) => b == 0 ? a : Gcd(b, a % b);
    }
}
`;
}

export const IMPORTER_CS = importerSource();

const asmdef = (o: object) => JSON.stringify(o, null, 2) + '\n';

function unityRuntimeFiles(ns: string, runtime: string, importer: string) {
	return [
		{ name: 'Runtime/Paperdoll.cs', data: runtime },
		{ name: 'Runtime/PixelDoll.Runtime.asmdef', data: asmdef({ name: `${ns}.Runtime` }) },
		{ name: 'Editor/PixelDollImporter.cs', data: importer },
		{
			name: 'Editor/PixelDoll.Editor.asmdef',
			data: asmdef({
				name: `${ns}.Editor`,
				references: [`${ns}.Runtime`, 'Unity.2D.Sprite.Editor'],
				includePlatforms: ['Editor']
			})
		}
	];
}

export const unityRuntime = {
	revision: UNITY_RUNTIME_REVISION,
	files: unityRuntimeFiles(
		'PixelDoll',
		PAPERDOLL_CS.replace(
			'        public PaperdollData data;',
			'        public PaperdollData data;\n        [HideInInspector] public string importDigest;'
		),
		importerSource(true)
	)
};

export function unityFiles(m: Manifest, folder = false): OutFile[] {
	const identity = exportId(m);
	const ns = folder ? 'PixelDoll' : `PixelDoll.${identity}`;
	const data = unityJson(m, folder);
	const embedded = folder
		? []
		: unityRuntimeFiles(
				ns,
				PAPERDOLL_CS.replace('namespace PixelDoll', `namespace ${ns}`),
				IMPORTER_CS.replace('namespace PixelDoll.Editor', `namespace ${ns}.Editor`).replaceAll(
					'__EXPORT_ID__',
					identity
				)
			).map((f) => ({ ...f, name: 'unity/' + f.name }));
	return [
		{ name: 'unity/pixeldoll_unity.json', data: JSON.stringify(data, null, 1) + '\n' },
		...embedded,
		{
			name: 'unity/README.txt',
			data: `${
				folder
					? `Unity 2022.3 / Unity 6. Install com.unity.2d.sprite (2D Sprite) with Package Manager and keep the character under Assets/.
The shared runtime is ../pixeldoll-unity/Runtime/Paperdoll.cs and its importer is ../pixeldoll-unity/Editor/PixelDollImporter.cs
relative to this character folder. When copying the character, copy pixeldoll-unity too and keep them in the same parent folder.
Use a single Unity export destination under Assets/ in each project. A second destination, even a sibling, would install
duplicate PixelDoll assemblies. Unity imports the character automatically when its JSON is imported or scripts reload.
Unity skips updates and logs a warning if you edit the generated prefab, controller, animation clips, or sheet import settings.
Delete unity/Generated/ to rebuild the assets and reapply PixelDoll's sheet settings.
Customize a prefab variant outside that folder to keep receiving updates.`
					: `Unity 2022.3 / Unity 6. Install com.unity.2d.sprite (2D Sprite) with Package Manager, then copy the whole export folder
under Assets/. No 2D Animation package is required. Keep this character in one folder: re-export into that same folder.
Different characters use independent namespaces and assemblies; do not import two copies of the same character.
If replacing an older PixelDoll exporter, remove its unity/Runtime and unity/Editor scripts first to avoid stale assembly definitions.
The importer runs on unity/pixeldoll_unity.json import. After scripts finish compiling, use
Tools > PixelDoll > ${identity} > Import if no prefab appeared.`
			}
The importer slices the layer sheets in place: their import settings become Point, no compression,
PPU ${m.export?.pixelsPerUnit ?? exportUnit(m.rig)} and pivot at the feet. Output in unity/Generated/: <anim>_<dir>.anim clips for supported views,
${data.name}.controller and ${data.name}.prefab
(Sorting Group + Paperdoll + one SpriteRenderer per slot/role and a hidden animation clock).
Use the prefab (or a prefab variant), not sprites of the layer sheets: the importer slices those sheets itself.
Runtime namespace: ${ns}. Paperdoll.Play(anim, dir, restart = false), PlayRole(role, dir, restart = false), ResolveRole(role, dir, out clip, out facing), Direction, SetDirection(dir), Equip(slot, itemId), ApplyPreset(presetId), SetVariant(materialId, variantName), SetStowed(on), IsStowed().
SetStowed(true) puts held items away: each draws its stowed look on the back, or hides when it has none. It starts off, redraws at once without restarting playback, and Equip and ApplyPreset keep it. PlayRole with an attack role takes the items back out first (SetStowed(false)), as Play mode does; Play and PlayAction leave it to your game, so an attack played with them while stowed swings empty handed with the weapon on the back.
PlayRole(role, dir) plays a Play mode action (idle, walk, run, jump, attack, attackUp or attackDown) the way PixelDoll's Play mode does, with the character's Play mode choices and fallbacks (Run uses Walk when there is no run clip, for example). Pass a compass direction or the movement or aim vector itself (a Vector2, x right and y up): the doll turns to the nearest facing that has art (a character drawn only facing east and west walks east when asked for north-east), and a stick vector picks exactly what Play mode picks. Vector2.zero keeps the facing shown, for idle or an unaimed attack. Turning while walking keeps the walk's frame; starting or stopping on the same clip starts it over. It warns and returns false without changing playback when the action has nothing to play. Set sideScroller = true for a side-scroller: attacks then show only side profiles, as the Side-scroller does. ResolveRole(role, dir, out clip, out facing) returns the same choice without playing, for example to attack over the walk: ResolveRole(role, aim, out clip, out facing), then PlayAction(clip, facing).
Call SetActionLayering(true) to enable moving attacks when the ${folder ? 'character export' : 'ZIP'} contains precut fragments. CanLayerAction(move, direction) checks the whole action set and equipped gear. Invalid PlayAction calls warn and return an empty string without changing playback. PlayAction(move, direction) returns "layered" or "full", plays once and leaves the gait clock running. Read IsActionPlaying for completion. Calling Play cancels the action. An outfit that cannot be layered switches the action to full once; it stays full until the next action. A layered action holds the last gait cell in the action's direction when the gait faces away. Turning back resumes drawing the current gait cell. Both clocks keep running.
Play preserves an active clip's progress. Calling it again after the same non-looping clip completes replays that clip.
Changed moves/directions start at the beginning. Pass true as Play's third argument to restart explicitly.
SetDirection turns the active move (e.g. an aimed attack) and keeps its frame, time, loop count and completion without replaying it; the current direction is a no-op.
These methods return true on success; invalid move/direction, equipment, outfit or material IDs, or SetDirection without an active move, return false and log an engine warning before changing state. Unequip with null or "".
SetVariant changes one explicit selection using exported exact ramps; null restores the default, while "" uses source colors. Linked materials follow their target's selection.
Palettes are owner-local, use the original source sheets and cache recolored textures/sprites per doll until it is destroyed.
Source textures are readable for these swaps. Do not put them in a Sprite Atlas (packing/rotation changes their source coordinates).
Default preview colors are persistent sprite assets; changing presets/colors is applied during Play Mode.
Use a Pixel Perfect Camera and a sprite-compatible material for your render pipeline (including URP 2D).
Verify target platform texture overrides preserve full sheet dimensions, RGBA color and uncompressed pixels.
`
		}
	];
}

export function selfTest() {
	const m = {
		name: 'my hero',
		rig: {
			cell: { w: 64, h: 64 },
			pivot: { x: 32, y: 60 },
			baseItem: 'base',
			directions: [{ id: 'south' }],
			animations: [{ id: 'walk', cells: 1, loop: true, frames: [{ cell: 0, ms: 100 }] }]
		},
		slots: [{ id: 'head', z: 130, zOverrides: [{ layer: 'fg', z: 5, dir: 'north' }] }],
		items: [
			{
				id: 'helm',
				slot: 'head',
				hides: ['hair'],
				layers: [{ id: 'main', role: 'fg', z: 130, sheets: { walk: 'w.png' } }]
			}
		],
		presets: [{ items: { head: 'helm', hair: null } }]
	} as unknown as Manifest;
	const u = unityJson(m);
	console.assert(
		u.name === 'my_hero' &&
			u.ppu === 64 &&
			u.items[0].layers[0].sheets[0] === 'w.png' &&
			u.items[0].hasHides,
		'unity json flattening'
	);
	console.assert(
		u.slots[0].zOverrides[0].cell === -1 &&
			u.slots[0].zOverrides[0].anim === '' &&
			u.preset[1].item === '',
		'unity json: absent = -1 / ""'
	);
	console.assert(
		u.items[0].layers[0].cellW === 64 && u.items[0].layers[0].pivotY === 60,
		'unity json: per-layer cell/pivot default = rig'
	);
	Object.assign(m.items[0].layers[0], { cell: { w: 96, h: 96 }, pivot: { x: 48, y: 76 } });
	const u2 = unityJson(m).items[0].layers[0];
	console.assert(
		u2.cellW === 96 && u2.pivotY === 76 && unityJson(m).ppu === 64,
		'unity json: oversize layer keeps the base PPU'
	);
	console.assert(
		IMPORTER_CS.includes(".Replace('\\\\', '/')"),
		'C# backslash literal survives the template string'
	);
}
