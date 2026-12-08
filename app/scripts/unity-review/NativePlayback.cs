using System;
using System.Collections;
using System.Collections.Generic;
using System.Linq;
using UnityEngine;
namespace PixelDollNativeReview
{
    [Serializable] public class Input { public string label, root, json; }
    [Serializable] public class Inputs { public Input[] exports; }
    [Serializable] public class Frame { public int cell, ms; }
    [Serializable] public class Move { public string id; public bool loop; public int cells; public Frame[] frames; public string[] directions; }
    [Serializable] public class Layer { public string id, role; public int cellW, cellH, pivotX, pivotY; public string[] sheets; }
    [Serializable] public class Item { public string id, slot; public Layer[] layers; }
    [Serializable] public class MaterialRef { public string id, owner; }
    [Serializable] public class Data { public string name, exportId, baseItem; public float ppu; public Move[] animations; public Item[] items; public MaterialRef[] materials; }
    [Serializable] public class Observation { public string name, detail; public bool passed; }
    [Serializable] public class Report { public string editor; public bool passed; public List<Observation> checks = new List<Observation>(); }
    [Serializable] public class DurationResult { public string sample, variant; public float length, stopTime, expected; public float[] keyTimes; }
    [Serializable] public class DurationResults { public List<DurationResult> results = new List<DurationResult>(); }

    public static class NativePlayback
    {
        public static Report report = new Report();
        public static void Check(bool ok, string name, string detail = "") { report.checks.Add(new Observation { name = name, passed = ok, detail = detail }); }
        public static object Field(object instance, string name) => instance.GetType().GetField(name).GetValue(instance);
        // The base's slot as the runtime resolves it: base in current exports, body in exports before English category names.
        public static string BaseSlotOf(object doll) => (string)doll.GetType().GetProperty("BaseSlot").GetValue(doll);
        public static object Invoke(object instance, string name, params object[] args)
        {
            var method = instance.GetType().GetMethod(name);
            var parameters = method.GetParameters();
            int supplied = args.Length;
            Array.Resize(ref args, parameters.Length);
            for (int index = supplied; index < parameters.Length; index++) args[index] = parameters[index].DefaultValue;
            return method.Invoke(instance, args);
        }
        public static void VerifyPlayback(string label, GameObject prefab, Data data)
        {
            var instance = UnityEngine.Object.Instantiate(prefab);
            var doll = instance.GetComponents<MonoBehaviour>().First(component => component.GetType().FullName == "PixelDoll." + data.exportId + ".Paperdoll");
            var animator = instance.GetComponent<Animator>(); animator.cullingMode = AnimatorCullingMode.AlwaysAnimate;
            var clock = (SpriteRenderer)Field(doll, "clock");
            foreach (var move in data.animations) foreach (var direction in move.directions)
            {
                var state = move.id + "_" + direction;
                Invoke(doll, "Play", move.id, direction); animator.Update(0); Invoke(doll, "Sync");
                Check(clock.sprite != null && clock.sprite.name == state + "_" + move.frames[0].cell, label + ": exported Play starts " + state);
                animator.Update(move.frames[0].ms / 2000f);
                Invoke(doll, "Play", move.id, direction, true); animator.Update(0); Invoke(doll, "Sync");
                Check(animator.GetCurrentAnimatorStateInfo(0).normalizedTime == 0f && clock.sprite.name == state + "_" + move.frames[0].cell, label + ": explicit restart resets active playback " + state);
                // Reset only the measurement setup; the exported Play wrapper is independently checked above and below.
                animator.Play(state, 0, 0f); animator.Update(0); Invoke(doll, "Sync");
                animator.Update(move.frames[0].ms / 2000f); Invoke(doll, "Sync");
                var activeTime = animator.GetCurrentAnimatorStateInfo(0).normalizedTime;
                var activeSprite = clock.sprite;
                Invoke(doll, "Play", move.id, direction); animator.Update(0); Invoke(doll, "Sync");
                Check(Math.Abs(animator.GetCurrentAnimatorStateInfo(0).normalizedTime - activeTime) < .0001f && clock.sprite == activeSprite, label + ": active playback continues " + state);
                animator.Play(state, 0, 0f); animator.Update(0); Invoke(doll, "Sync");
                var total = move.frames.Sum(frame => (long)frame.ms) / 1000f;
                var times = new SortedSet<float> { 0, total * 3 + .01f };
                for (var cycle = 0; cycle < 3; cycle++)
                {
                    float boundary = cycle * total;
                    foreach (var frame in move.frames) { boundary += frame.ms / 1000f; if (boundary > .002f) times.Add(boundary - .002f); times.Add(boundary + .002f); }
                }
                float previous = 0;
                foreach (var time in times)
                {
                    animator.Update(time - previous); previous = time; Invoke(doll, "Sync");
                    float local = move.loop ? time % total : Math.Min(time, total - .00001f);
                    int index = 0; while (index < move.frames.Length - 1 && local >= move.frames[index].ms / 1000f) local -= move.frames[index++].ms / 1000f;
                    var expected = state + "_" + move.frames[index].cell;
                    Check(clock.sprite != null && clock.sprite.name == expected, label + ": Animator clock " + state + " at " + time, (clock.sprite ? clock.sprite.name : "null") + " / " + expected);
                    foreach (var node in (IEnumerable)Field(doll, "nodes"))
                    {
                        var renderer = (SpriteRenderer)Field(node, "renderer");
                        if (renderer.enabled)
                        {
                            Check(renderer.sprite != null && renderer.sprite.name == expected, label + ": synchronized layer " + state + " at " + time);
                            var slot = (string)Field(node, "slot");
                            var equipped = ((IEnumerable)Field(doll, "equipped")).Cast<object>().FirstOrDefault(entry => (string)Field(entry, "slot") == slot);
                            var equippedId = slot == BaseSlotOf(doll) ? data.baseItem : (string)Field(equipped, "item");
                            var shownId = (string)doll.GetType().GetMethod("Shown", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic).Invoke(doll, new object[] { equippedId, Field(doll, "equipped") });
                            var item = data.items.First(entry => entry.id == shownId);
                            var layer = item.layers.First(entry => entry.role == (string)Field(node, "role"));
                            Check(renderer.sprite.rect.width == layer.cellW && renderer.sprite.rect.height == layer.cellH && Math.Abs(renderer.sprite.pivot.x - layer.pivotX) < .0001f && Math.Abs(renderer.sprite.pivot.y - (layer.cellH - layer.pivotY)) < .0001f && Math.Abs(renderer.bounds.size.x - layer.cellW / data.ppu) < .0001f && Math.Abs(renderer.bounds.size.y - layer.cellH / data.ppu) < .0001f, label + ": runtime layer geometry " + item.id);
                        }
                    }
                }
                Check(animator.GetCurrentAnimatorStateInfo(0).loop == move.loop, label + ": native state loop flag " + state);
                var completedTime = animator.GetCurrentAnimatorStateInfo(0).normalizedTime;
                var completedSprite = clock.sprite;
                Invoke(doll, "Play", move.id, direction); animator.Update(0); Invoke(doll, "Sync");
                if (!move.loop) Check(clock.sprite != null && clock.sprite.name == state + "_" + move.frames[0].cell && animator.GetCurrentAnimatorStateInfo(0).normalizedTime < .01f, label + ": replay completed once " + state, "normalizedTime=" + animator.GetCurrentAnimatorStateInfo(0).normalizedTime);
                else Check(Math.Abs(animator.GetCurrentAnimatorStateInfo(0).normalizedTime - completedTime) < .0001f && clock.sprite == completedSprite, label + ": repeated Play preserves active loop " + state);
            }
            foreach (var move in data.animations) VerifyTurn(label, doll, animator, clock, move);
            if (label == "LayeredTiming")
            {
                VerifyEquipmentAndPalette(label, prefab, doll, clock, data);
                VerifyAction(label, doll, animator, clock);
            }
            UnityEngine.Object.DestroyImmediate(instance);
            if (label == "LayeredTiming") VerifyState(label, prefab, data);
        }

        /// Turns mid-entry on the final playlist entry. LayeredTiming's last entry repeats the first cell with its own duration,
        /// so the kept normalized time, not the shown cell alone, distinguishes a preserved position from a restart.
        static void VerifyTurn(string label, object doll, Animator animator, SpriteRenderer clock, Move move)
        {
            if (move.directions.Length < 2) return;
            string from = move.directions[0], to = move.directions[1], state = move.id + "_" + to;
            int entry = move.frames.Length - 1;
            float total = move.frames.Sum(frame => (long)frame.ms) / 1000f, entryStart = move.frames.Take(entry).Sum(frame => (long)frame.ms) / 1000f, entryLength = move.frames[entry].ms / 1000f;
            Func<string, bool> shows = frame => clock.sprite != null && clock.sprite.name == frame && ((IEnumerable)Field(doll, "nodes")).Cast<object>().Select(node => (SpriteRenderer)Field(node, "renderer")).Where(renderer => renderer.enabled).All(renderer => renderer.sprite != null && renderer.sprite.name == frame);
            Invoke(doll, "Play", move.id, from, true); animator.Update(0); Invoke(doll, "Sync");
            if (move.loop) animator.Update(total); // a completed loop, so the turn must keep the loop count too
            animator.Update(entryStart + entryLength / 3); Invoke(doll, "Sync");
            var before = animator.GetCurrentAnimatorStateInfo(0).normalizedTime;
            var expected = state + "_" + move.frames[entry].cell;
            Check((bool)Invoke(doll, "SetDirection", to), label + ": SetDirection succeeds " + move.id);
            var info = animator.GetCurrentAnimatorStateInfo(0);
            Check(info.IsName(state) && Math.Abs(info.normalizedTime - before) < .0001f && shows(expected), label + ": SetDirection keeps the playlist entry, time and loop count and redraws every layer " + move.id, "normalizedTime=" + info.normalizedTime + " / " + before + ", " + (clock.sprite ? clock.sprite.name : "null"));
            Check((bool)Invoke(doll, "SetDirection", to) && Math.Abs(animator.GetCurrentAnimatorStateInfo(0).normalizedTime - before) < .0001f, label + ": SetDirection to the current direction is a no-op " + move.id);
            animator.Update(entryLength * 2 / 3 - .002f); Invoke(doll, "Sync");
            Check(shows(expected), label + ": the turned entry keeps its remaining duration " + move.id);
            animator.Update(.004f); Invoke(doll, "Sync");
            Check(shows(state + "_" + move.frames[move.loop ? 0 : entry].cell) && (move.loop || animator.GetCurrentAnimatorStateInfo(0).normalizedTime >= 1f), label + ": the turned clip continues its timeline " + move.id);
            if (move.loop) return;
            Check((bool)Invoke(doll, "SetDirection", from) && animator.GetCurrentAnimatorStateInfo(0).normalizedTime >= 1f && shows(move.id + "_" + from + "_" + move.frames[entry].cell), label + ": turning a completed once-only clip holds its final entry " + move.id);
            Invoke(doll, "Play", move.id, from); animator.Update(0); Invoke(doll, "Sync");
            Check(animator.GetCurrentAnimatorStateInfo(0).normalizedTime < .01f && shows(move.id + "_" + from + "_" + move.frames[0].cell), label + ": a turned completed clip still replays " + move.id);
        }

        static void VerifyAction(string label, object doll, Animator animator, SpriteRenderer clock)
        {
            var state = doll.GetType().GetProperty("IsActionPlaying");
            bool Playing() => (bool)state.GetValue(doll);
            Invoke(doll, "Play", "walk", "south", true);
            animator.Update(0);
            Invoke(doll, "Sync");
            Check((bool)Invoke(doll, "CanLayerAction", "jump", "south"), label + ": action can use exported anchors");
            Check((string)Invoke(doll, "PlayAction", "jump", "south") == "full" && Playing(), label + ": action layering defaults off");
            animator.Update(.1f);
            Invoke(doll, "Sync");
            Check(clock.sprite.name == "walk_south_1", label + ": native loop advances during a full action");
            Invoke(doll, "SetActionLayering", true);
            Check((string)Invoke(doll, "PlayAction", "jump", "south") == "layered", label + ": enabled action uses precut textures");
            var renderers = ((Component)doll).GetComponentsInChildren<SpriteRenderer>();
            Check(renderers.Any(r => r.enabled && r.name.StartsWith("action_upper_") && r.sprite.name == "jump_south_0"), label + ": upper renderers display the action");
            Check(renderers.Any(r => r.enabled && r.name == BaseSlotOf(doll) + "_fg" && r.sprite.name == "walk_south_1"), label + ": lower renderer displays the current gait");
            Check((string)Invoke(doll, "PlayAction", "missing", "south") == "" && Playing(), label + ": invalid action preserves playback");
            Invoke(doll, "SetActionLayering", false);
            var elapsed = doll.GetType().GetField("actionElapsed", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic);
            string Lower() => renderers.Single(r => r.name == BaseSlotOf(doll) + "_fg").sprite.name;
            bool UsesUpper(string frame = null) => renderers.Any(r => r.enabled && r.name.StartsWith("action_upper_") && (frame == null || r.sprite.name == frame));
            var held = Lower();
            var normalized = animator.GetCurrentAnimatorStateInfo(0).normalizedTime;
            Check((bool)Invoke(doll, "SetDirection", "west"), label + ": can turn the gait away from the attack");
            Check(Mathf.Approximately(animator.GetCurrentAnimatorStateInfo(0).normalizedTime, normalized), label + ": turning preserves the gait clock");
            elapsed.SetValue(doll, 84d);
            animator.Update(.18f);
            Invoke(doll, "Sync");
            Check(clock.sprite.name == "walk_west_0" && Lower() == held && UsesUpper("jump_south_1"), label + ": turn holds the lower cell while the upper clock advances");
            Check((bool)Invoke(doll, "SetDirection", "south"), label + ": can turn the gait back to the action");
            Check(clock.sprite.name == "walk_south_0" && Lower() == clock.sprite.name && UsesUpper("jump_south_1") && (double)elapsed.GetValue(doll) == 84d, label + ": returning resumes the gait and keeps the action time");
            var phases = new HashSet<string>();
            foreach (var ms in new[] { 84, 174, 265, 359 })
            {
                elapsed.SetValue(doll, (double)ms);
                animator.Update(.09f);
                Invoke(doll, "Sync");
                phases.Add(clock.sprite.name);
                Check(Playing() && renderers.Any(r => r.enabled && r.name.StartsWith("action_upper_") && r.sprite.name.StartsWith("jump_south_")), label + ": layered throughout action at " + ms);
                Check(renderers.Any(r => r.enabled && r.name == BaseSlotOf(doll) + "_fg" && r.sprite.name == clock.sprite.name), label + ": gait still displayed at " + ms);
            }
            Check(phases.Count > 1, label + ": layered action crosses gait cells");
            var walkFrame = clock.sprite.name;
            var duration = doll.GetType().GetField("actionDuration", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic);
            elapsed.SetValue(doll, duration.GetValue(doll));
            doll.GetType().GetMethod("LateUpdate", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic).Invoke(doll, null);
            Check(!Playing() && clock.sprite.name == walkFrame, label + ": layered action completes without resetting the walk");
            Invoke(doll, "SetActionLayering", true);
            Check((string)Invoke(doll, "PlayAction", "jump", "south") == "layered", label + ": starts another layered action");
            double actionTime = 84;
            elapsed.SetValue(doll, actionTime);
            Check((bool)Invoke(doll, "SetDirection", "west"), label + ": can turn before equipping");
            Check((bool)Invoke(doll, "Equip", "head", "walk_only_hat"), label + ": equips walk-only hat");
            Invoke(doll, "Sync");
			Check(Playing() && UsesUpper() && (double)elapsed.GetValue(doll) == actionTime, label + ": walk-only hat does not downgrade or reset the action");
			Check((bool)Invoke(doll, "Equip", "legs", "attack_only_legs"), label + ": equips attack-only legs");
			Invoke(doll, "Sync");
            Check(Playing() && !UsesUpper() && (double)elapsed.GetValue(doll) == actionTime, label + ": unsupported outfit downgrades without resetting action time");
            Check((bool)Invoke(doll, "Equip", "head", "hat"), label + ": restores supported hat");
			Check((bool)Invoke(doll, "Equip", "legs", ""), label + ": removes attack-only legs");
            Check((bool)Invoke(doll, "SetDirection", "south"), label + ": can turn back after the outfit downgrade");
            Check((bool)Invoke(doll, "CanLayerAction", "jump", "south") && Playing() && !UsesUpper() && (double)elapsed.GetValue(doll) == actionTime, label + ": restoring outfit does not upgrade an active action");
            Invoke(doll, "Play", "walk", "south");
            Invoke(doll, "Sync");
            Check(!Playing() && clock.sprite.name == walkFrame, label + ": Play cancels the action without resetting the walk");
            // no Animator.Update between the calls: the action must see the gait the same frame turned to
            Invoke(doll, "Play", "walk", "west");
            Check((string)Invoke(doll, "PlayAction", "jump", "south") == "full", label + ": an action started the frame the gait turned away plays full");
            Invoke(doll, "Play", "walk", "south");
            animator.Update(0);
            Invoke(doll, "Sync");
        }

        /// The fixture's one-cell State has a magenta center block that no Move cell has; the hat layer is read because it is not recolored.
        static void VerifyState(string label, GameObject prefab, Data data)
        {
            var state = data.animations.FirstOrDefault(move => move.id == "ready-stance");
            Check(state != null && state.cells == 1 && state.frames.Length == 1 && !state.loop, label + ": non-default State exports as one non-looping cell");
            if (state == null) return;
            var instance = UnityEngine.Object.Instantiate(prefab);
            var doll = instance.GetComponents<MonoBehaviour>().First(component => component.GetType().FullName == "PixelDoll." + data.exportId + ".Paperdoll");
            var animator = instance.GetComponent<Animator>(); animator.cullingMode = AnimatorCullingMode.AlwaysAnimate;
            var clock = (SpriteRenderer)Field(doll, "clock");
            var head = (SpriteRenderer)Field(((IEnumerable)Field(doll, "nodes")).Cast<object>().First(node => (string)Field(node, "slot") == "head"), "renderer");
            Action<float> step = seconds => { animator.Update(seconds); Invoke(doll, "Sync"); };
            Func<string, bool> shows = frame => clock.sprite != null && clock.sprite.name == frame && head.enabled && head.sprite != null && head.sprite.name == frame;
            Func<bool> marked = () =>
            {
                var sprite = head.sprite;
                var pixel = (Color32)sprite.texture.GetPixel((int)(sprite.rect.x + sprite.rect.width / 2), (int)(sprite.rect.y + sprite.rect.height / 2) - 1);
                return pixel.r == 255 && pixel.g == 0 && pixel.b == 255 && pixel.a == 255;
            };
            Func<AnimatorStateInfo> info = () => animator.GetCurrentAnimatorStateInfo(0);
            Invoke(doll, "Play", "walk", "south", true); step(0); step(.1f);
            Check(shows("walk_south_1") && !marked(), label + ": Move animates without State pixels", head.sprite ? head.sprite.name : "null");
            Check((bool)Invoke(doll, "Play", "ready-stance", "south"), label + ": explicit State selection succeeds");
            step(0);
            Check(shows("ready-stance_south_0") && marked() && info().IsName("ready-stance_south") && info().normalizedTime < .01f, label + ": selecting a State during a Move shows the State cell from its start", "normalizedTime=" + info().normalizedTime);
            step(.5f);
            Check(shows("ready-stance_south_0") && marked() && info().normalizedTime >= 1f && !info().loop, label + ": completed non-looping State holds its one cell", "normalizedTime=" + info().normalizedTime);
            Invoke(doll, "Play", "walk", "south"); step(0);
            Check(shows("walk_south_0") && !marked() && info().IsName("walk_south") && info().normalizedTime < .01f, label + ": selecting a Move after a State starts the Move", "normalizedTime=" + info().normalizedTime);
            step(.1f);
            Check(shows("walk_south_1") && !marked(), label + ": Move animates after a State");
            UnityEngine.Object.DestroyImmediate(instance);
        }

        /// The fixture's two-handed weapon_extra has a stowed look (weapon_extra@stowed, role stow_back); shield_extra has none.
        static void VerifyStow(string label, object doll, object[] nodes, SpriteRenderer clock, Animator animator)
        {
            Func<string, string, SpriteRenderer> node = (slot, role) => (SpriteRenderer)Field(nodes.First(n => (string)Field(n, "slot") == slot && (string)Field(n, "role") == role), "renderer");
            var hand = node("weapon_extra", "fg");
            var back = node("weapon_extra", "stow_back");
            var shield = node("shield_extra", "fg");
            var hair = node("hair", "fg").enabled;
            var frame = clock.sprite.name;
            var time = animator.GetCurrentAnimatorStateInfo(0).normalizedTime;
            Check(!(bool)Invoke(doll, "IsStowed") && !back.enabled, label + ": stowing starts off and the stow_back node exists");
            Invoke(doll, "Equip", "weapon_extra", "weapon_extra"); Invoke(doll, "Sync");
            Invoke(doll, "SetStowed", true);
            Check((bool)Invoke(doll, "IsStowed") && back.enabled && !hand.enabled && back.sprite != null && back.sprite.name == frame, label + ": stowing draws the stowed look in place of the hand art");
            Check(node("hair", "fg").enabled == hair && clock.sprite.name == frame && animator.GetCurrentAnimatorStateInfo(0).normalizedTime == time, label + ": stowing leaves other slots and playback unchanged");
            Invoke(doll, "Equip", "shield_extra", "shield_extra"); Invoke(doll, "Sync");
            Check(!shield.enabled, label + ": a stowed two-hander still hides the off hand");
            Invoke(doll, "Equip", "weapon_extra", null); Invoke(doll, "Sync");
            Check((bool)Invoke(doll, "IsStowed") && !shield.enabled && !back.enabled, label + ": a held item without a stowed look hides while stowed");
            Invoke(doll, "Equip", "shield_extra", null);
            Invoke(doll, "Equip", "weapon_extra", "weapon_extra"); Invoke(doll, "Sync");
            Check((bool)Invoke(doll, "IsStowed") && back.enabled && !hand.enabled, label + ": equipment changes keep the stowed flag");
            Invoke(doll, "SetActionLayering", true);
            Invoke(doll, "Play", "walk", "south", true); animator.Update(0); Invoke(doll, "Sync");
            Check((string)Invoke(doll, "PlayAction", "jump", "south") == "layered", label + ": a stowed outfit can layer an action");
            // An upper renderer is named for the index of the node whose layer it draws.
            Func<string, string, bool> upper = (slot, role) => ((Component)doll).GetComponentsInChildren<SpriteRenderer>().Any(r => r.enabled && r.name == "action_upper_" + Array.IndexOf(nodes, nodes.First(n => (string)Field(n, "slot") == slot && (string)Field(n, "role") == role)));
            Check(upper("weapon_extra", "stow_back") && !upper("weapon_extra", "fg") && !hand.enabled, label + ": a layered action while stowed keeps the weapon on the back");
            Invoke(doll, "Play", "walk", "south"); Invoke(doll, "SetActionLayering", false);
            Invoke(doll, "SetStowed", false);
            Check(!(bool)Invoke(doll, "IsStowed") && hand.enabled && !back.enabled, label + ": unstowing restores the hand art");
            Invoke(doll, "Equip", "weapon_extra", null); Invoke(doll, "Sync");
        }

        static void VerifyEquipmentAndPalette(string label, GameObject prefab, object doll, SpriteRenderer clock, Data data)
        {
            var animator = ((Component)doll).GetComponent<Animator>();
            var nodes = ((IEnumerable)Field(doll, "nodes")).Cast<object>().ToArray();
            Func<string, SpriteRenderer> renderer = slot => (SpriteRenderer)Field(nodes.First(node => (string)Field(node, "slot") == slot), "renderer");
            Check(!renderer("hair").enabled && renderer("head").enabled, label + ": equipped hat hides hair");
            var frame = clock.sprite.name;
            Invoke(doll, "Equip", "head", null); Invoke(doll, "Sync");
            Check(renderer("hair").enabled && !renderer("head").enabled && clock.sprite.name == frame, label + ": unequip restores hair without moving clock");
            Invoke(doll, "Equip", "head", "hat"); Invoke(doll, "Sync");
            Check(!renderer("hair").enabled && renderer("head").enabled && clock.sprite.name == frame, label + ": re-equip restores hides without moving clock");
            Invoke(doll, "Equip", "head", "hat_small"); Invoke(doll, "Sync");
            Check(renderer("head").sprite.rect.width == 64 && Math.Abs(renderer("head").sprite.pivot.x - 32) < .0001f && renderer("hair").enabled && clock.sprite.name == frame, label + ": alternate same-slot item uses its own geometry");
            Invoke(doll, "Equip", "head", "hat"); Invoke(doll, "Sync");
            Check(renderer("head").sprite.rect.width == 96 && Math.Abs(renderer("head").sprite.pivot.x - 48) < .0001f && !renderer("hair").enabled && clock.sprite.name == frame, label + ": original same-slot item restores its own geometry");
            Invoke(doll, "Equip", "shield_extra", "shield_extra"); Invoke(doll, "Sync");
            Check(renderer("shield_extra").enabled, label + ": custom off-hand slot equips");
            Invoke(doll, "Equip", "weapon_extra", "weapon_extra"); Invoke(doll, "Sync");
            Check(!renderer("shield_extra").enabled && renderer("weapon_extra").enabled, label + ": custom two-handed weapon hides copied off-hand slot");
            Invoke(doll, "Equip", "weapon_extra", null); Invoke(doll, "Sync");
            Check(renderer("shield_extra").enabled, label + ": removing custom weapon restores copied off-hand slot");
            Invoke(doll, "Equip", "shield_extra", null); Invoke(doll, "Sync");
            VerifyStow(label, doll, nodes, clock, animator);
            var original = renderer(BaseSlotOf(doll)).sprite.texture;
            var peerInstance = UnityEngine.Object.Instantiate(prefab);
            var peer = peerInstance.GetComponents<MonoBehaviour>().First(component => component.GetType() == doll.GetType());
            peerInstance.GetComponent<Animator>().Update(0); Invoke(peer, "Sync");
            var peerBody = (SpriteRenderer)peer.GetType().GetProperty("Body").GetValue(peer);
            var peerTexture = peerBody.sprite.texture;
            var baseMaterial = data.materials.Single(material => material.owner == data.baseItem).id;
            Invoke(doll, "SetVariant", baseMaterial, "red"); Invoke(doll, "Sync");
            Check(renderer(BaseSlotOf(doll)).sprite.texture != original && renderer(BaseSlotOf(doll)).sprite.name == frame, label + ": palette replaces native texture without moving frame");
            Check(peerBody.sprite.texture == peerTexture, label + ": palette stays instance-local");
            Invoke(doll, "SetVariant", baseMaterial, null); Invoke(doll, "Sync");
            Check(renderer(BaseSlotOf(doll)).sprite.texture == original, label + ": default palette restores cached texture");
            Invoke(doll, "SetVariant", baseMaterial, ""); Invoke(doll, "Sync");
            Check(renderer(BaseSlotOf(doll)).sprite.texture != original && clock.sprite.name == frame, label + ": empty selection restores source colors without moving frame");
            Invoke(doll, "SetVariant", baseMaterial, null); Invoke(doll, "Sync");
            Check(renderer(BaseSlotOf(doll)).sprite.texture == original, label + ": null restores default after source colors");
            var unchanged = JsonUtility.ToJson(doll);
            var unchangedFrame = clock.sprite;
            var unchangedTime = animator.GetCurrentAnimatorStateInfo(0).normalizedTime;
            var warnings = new List<string>();
            Application.LogCallback capture = (message, stack, type) => { if (type == LogType.Warning && message.StartsWith("PixelDoll: ")) warnings.Add(message); };
            Application.logMessageReceived += capture;
            try
            {
                Check(!(bool)Invoke(doll, "Play", "missing", "south"), label + ": unavailable animation reports failure");
                Check(!(bool)Invoke(doll, "Play", data.animations[0].id, "missing"), label + ": unavailable direction reports failure");
                Check(!(bool)Invoke(doll, "SetDirection", "missing"), label + ": unavailable turn reports failure");
                Check(!(bool)Invoke(doll, "Equip", BaseSlotOf(doll), null), label + ": base mutation reports failure");
                Check(!(bool)Invoke(doll, "Equip", "head", data.baseItem), label + ": wrong-slot equipment reports failure");
                Check(!(bool)Invoke(doll, "ApplyPreset", "missing"), label + ": unknown outfit reports failure");
                Check(!(bool)Invoke(doll, "SetVariant", "missing", "red"), label + ": unknown material reports failure");
            }
            finally { Application.logMessageReceived -= capture; }
            Check(warnings.Count == 7, label + ": rejected API calls surface seven engine warnings");
            Invoke(doll, "Sync");
            Check(JsonUtility.ToJson(doll) == unchanged && clock.sprite == unchangedFrame && animator.GetCurrentAnimatorStateInfo(0).normalizedTime == unchangedTime, label + ": rejected calls leave equipment, colors and playback unchanged");
            UnityEngine.Object.DestroyImmediate(peerInstance);
        }

    }
}
