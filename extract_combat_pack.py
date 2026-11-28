"""Extract the 6 Mixamo combat clips (Boxing/Cross/Hook/Kicking/Roundhouse/
Punch Combo, character Leonard = game Leon) into game-ready FBX clips.

Pattern copied from extract_pack_clips.py / extract_individuals.py:
- import FBX, delete all meshes, keep the armature
- Mixamo dual-take: pick the action with the most fcurves excluding
  'Take 001', delete all other actions, clear NLA
- FPS 30 AFTER import, scene range = action frame_range (no frozen tail)
- export FBX bake_anim=True, bake_anim_use_all_bones=True,
  bake_anim_force_startend_keying=True, embed_textures=False, path_mode=COPY
- PLUS (task requirement): strip ALL Hips location fcurves from the
  action before export (Mixamo cm read as meters = sinking in-game;
  the runtime ground clamp covers vertical placement).

NOTE: optimize_animation_size is a GLTF-export option, not an FBX one;
the FBX exporter has no such parameter, so it is intentionally not passed.
The existing scripts never passed it and the 47 wired clips are fine.

Usage: blender -b --factory-startup -noaudio --python extract_combat_pack.py
Optional argv after -- : single job key (jab|cross|hook|front|roundhouse|combo)
"""
import bpy
import os
import re
import sys

SRC = "/home/hatch/workspace/browser_downloads/sess-644130106"
OUT = "/home/hatch/workspace/games/crazygame5/crazygame/assets/Combat Pack"

# (source filename, output clip name)
JOBS = [
    ("browser-download-20261127T155215.232163656Z-0-Boxing.fbx", "punch jab.fbx"),
    ("browser-download-20261127T155358.286002060Z-1-Cross_Punch.fbx", "punch cross.fbx"),
    ("browser-download-20261127T155525.071178503Z-2-Hook_Punch.fbx", "punch hook.fbx"),
    ("browser-download-20261127T155658.027359367Z-3-Kicking.fbx", "kick front.fbx"),
    ("browser-download-20261127T155840.512513767Z-4-Roundhouse_Kick.fbx", "kick roundhouse.fbx"),
    ("browser-download-20261127T160058.578439352Z-5-Punch_Combo.fbx", "punch combo.fbx"),
]

KEYS = {"jab": 0, "cross": 1, "hook": 2, "front": 3, "roundhouse": 4, "combo": 5}

only = None
argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
if argv:
    only = KEYS[argv[0]]

os.makedirs(OUT, exist_ok=True)

HIPS_LOC_RE = re.compile(r'pose\.bones\["([^"]*Hips)"\]\.location$')


def clear_scene():
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    for coll in (bpy.data.actions, bpy.data.meshes, bpy.data.materials,
                 bpy.data.images, bpy.data.armatures, bpy.data.cameras,
                 bpy.data.lights):
        for block in list(coll):
            try:
                coll.remove(block)
            except Exception:
                pass


results = []
for idx, (src_name, out_name) in enumerate(JOBS):
    if only is not None and idx != only:
        continue
    out_path = os.path.join(OUT, out_name)
    src = os.path.join(SRC, src_name)
    if os.path.exists(out_path):
        print(f"SKIP exists {out_name}", flush=True)
        results.append((out_name, "skip"))
        continue
    if not os.path.exists(src):
        print(f"FAIL no source {src_name}", flush=True)
        results.append((out_name, "no-source"))
        continue
    try:
        clear_scene()
        bpy.ops.import_scene.fbx(filepath=src)
        for o in list(bpy.context.scene.objects):
            if o.type == "MESH":
                bpy.data.objects.remove(o, do_unlink=True)
        arm = next((o for o in bpy.context.scene.objects if o.type == "ARMATURE"), None)
        if arm is None:
            print(f"FAIL no armature in {src_name}", flush=True)
            results.append((out_name, "no-armature"))
            continue
        # v3.29 FIX: strip the numbered Mixamo namespace from bone names.
        # These downloads came in as 'mixamorig9:RightUpLeg' (etc.); the
        # game's three.js FBXLoader sanitizeNodeName() drops the ':' but
        # KEEPS the '9' -> 'mixamorig9RightUpLeg', which is NOT in the
        # game's LEON_BONES set, so the bone filter removed EVERY track
        # and the clips loaded empty (0 tracks, T-pose). Renaming to
        # 'mixamorigRightUpLeg' here makes the loader produce names that
        # match LEON_BONES. Rename the bones AND rewrite any fcurve
        # data_path that still carries the numbered prefix (belt & braces
        # — Blender normally rewrites paths on rename, but the explicit
        # pass guarantees it).
        renamed = 0
        for pb in arm.pose.bones:
            m = re.match(r'^mixamorig\d+:(.+)$', pb.name)
            if m:
                pb.name = 'mixamorig' + m.group(1)
                renamed += 1
        fixed_paths = 0
        for a in bpy.data.actions:
            for fc in a.fcurves:
                new_dp = re.sub(r'mixamorig\d+:', 'mixamorig', fc.data_path)
                if new_dp != fc.data_path:
                    fc.data_path = new_dp
                    fixed_paths += 1
        print(f"  {out_name}: renamed {renamed} bones, fixed {fixed_paths} fcurve paths", flush=True)
        # Mixamo dual-take gotcha: 'Take 001' is a generic placeholder;
        # the real clip is 'Armature|mixamo.com|Layer0'.
        cands = [a for a in bpy.data.actions if "Take 001" not in a.name]
        if not cands:
            cands = list(bpy.data.actions)
        action = max(cands, key=lambda a: len(a.fcurves))
        print(f"  {out_name}: actions={[a.name for a in bpy.data.actions]} "
              f"picked={action.name} fcurves={len(action.fcurves)}", flush=True)
        if arm.animation_data is None:
            arm.animation_data_create()
        arm.animation_data.action = action
        for a in list(bpy.data.actions):
            if a is not action:
                try:
                    bpy.data.actions.remove(a)
                except Exception:
                    pass
        if arm.animation_data:
            for track in list(arm.animation_data.nla_tracks):
                arm.animation_data.nla_tracks.remove(track)
        # Strip ALL Hips location fcurves (cm-as-meters sinking).
        stripped = 0
        for fc in list(action.fcurves):
            if HIPS_LOC_RE.match(fc.data_path):
                action.fcurves.remove(fc)
                stripped += 1
        print(f"  {out_name}: stripped {stripped} Hips location fcurves", flush=True)
        f0, f1 = action.frame_range
        bpy.context.scene.render.fps = 30
        bpy.context.scene.frame_start = int(round(f0))
        bpy.context.scene.frame_end = int(round(f1))
        bpy.ops.object.select_all(action="DESELECT")
        arm.select_set(True)
        bpy.context.view_layer.objects.active = arm
        bpy.ops.export_scene.fbx(
            filepath=out_path,
            use_selection=True,
            bake_anim=True,
            bake_anim_use_all_bones=True,
            bake_anim_force_startend_keying=True,
            embed_textures=False,
            path_mode="COPY",
            use_mesh_modifiers=False,
            add_leaf_bones=False,
        )
        size = os.path.getsize(out_path)
        print(f"OK {out_name} frames {int(round(f0))}-{int(round(f1))} "
              f"({(int(round(f1)) - int(round(f0)) + 1) / 30:.2f}s) size {size}",
              flush=True)
        results.append((out_name, f"ok {size}"))
    except Exception as e:
        print(f"FAIL {out_name}: {e}", flush=True)
        results.append((out_name, f"error {e}"))

print("SUMMARY:", flush=True)
for r in results:
    print("  ", r, flush=True)
