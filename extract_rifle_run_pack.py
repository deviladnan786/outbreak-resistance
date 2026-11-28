"""Extract the 8 Mixamo Rifle Run clips (Rifle 8-Way Locomotion Pack,
character Leonard = game Leon) into game-ready FBX clips.

Pipeline copied from extract_combat_pack.py:
- import FBX, delete all meshes, keep the armature
- strip any numbered mixamorigN: namespace from bone names (breaks
  three.js FBXLoader name matching -> clips load empty)
- Mixamo dual-take: pick the action with the most fcurves excluding
  'Take 001', delete all other actions, clear NLA
- FPS 30 AFTER import, scene range = action frame_range (no frozen tail)
- export FBX bake_anim=True, bake_anim_use_all_bones=True,
  bake_anim_force_startend_keying=True, embed_textures=False, path_mode=COPY
- strip ALL Hips location fcurves (Mixamo cm read as meters = sinking;
  the runtime ground clamp covers vertical placement).

Usage: blender -b --factory-startup -noaudio --python extract_rifle_run_pack.py
Optional argv after -- : single job key (fwd|back|left|right|fwl|fwr|bwl|bwr)
"""
import bpy
import os
import re
import sys

SRC = "/home/hatch/workspace/browser_downloads/sess-2670834167"
OUT = "/home/hatch/workspace/games/crazygame5/crazygame/assets/Rifle Run"

# (source filename, output clip name)
JOBS = [
    ("browser-download-20261128T064825.250125378Z-0-Run_Forward.fbx", "run forward.fbx"),
    ("browser-download-20261128T070925.976699172Z-1-Run_Backward.fbx", "run backward.fbx"),
    ("browser-download-20261128T071032.625766317Z-2-Run_Left.fbx", "run left.fbx"),
    ("browser-download-20261128T071130.968184144Z-3-Run_Right.fbx", "run right.fbx"),
    ("browser-download-20261128T071320.476451369Z-4-Run_Forward_Left.fbx", "run forward left.fbx"),
    ("browser-download-20261128T071424.810468775Z-5-Run_Forward_Right.fbx", "run forward right.fbx"),
    ("browser-download-20261128T071549.206559805Z-6-Run_Backward_Left.fbx", "run backward left.fbx"),
    ("browser-download-20261128T071708.205926267Z-7-Run_Backward_Right.fbx", "run backward right.fbx"),
]

KEYS = {"fwd": 0, "back": 1, "left": 2, "right": 3,
        "fwl": 4, "fwr": 5, "bwl": 6, "bwr": 7}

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
