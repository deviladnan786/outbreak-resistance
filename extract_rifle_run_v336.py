"""Extract the 2 NEW Mixamo Rifle Run clips for OUTBREAK v3.36.

Sources (sess-1996368279, both named "Rifle Run" - distinguished by frame count):
  - ...T143608...-0-Rifle_Run.fbx  23f "Running With Rifle Aimed"   -> assets/Rifle Run Aimed/run rifle aimed.fbx
  - ...T143736...-1-Rifle_Run.fbx  21f "Running With Rifle Down"    -> assets/Rifle Run Down/run rifle down.fbx

Pipeline copied from extract_rifle_run_pack.py, with ONE difference:
  HIPS Y IS KEPT (v3.35 stripped it -> ~0.25 m foot float).
  - Strip Hips location axes 0 (lateral sway) and 2 (forward root motion,
    0 -> ~213/266 cm ramp - these clips are NOT in-place, they travel).
  - Keep axis 1 (vertical bob): measured at import it is ALREADY a relative
    offset in cm (values -16..-6, mean ~-12/-7, vs rest head Y 95.93 cm;
    absolute heights would read ~96). Subtracting rest height again would
    shift the character ~0.96 m down - the v3.23 bug. Do NOT rescale the
    fcurve in Blender: the armature object scale is 0.01 (cm -> m) and the
    FBX exporter bakes that, exactly as for every other bone's location
    fcurves in the working 8-way clips.
  - Everything else identical: delete meshes, FPS 30 after import, scene
    range = action frame_range, pick most-fcurve action excl 'Take 001',
    delete other actions, clear NLA, strip mixamorigN: namespaces from bone
    names AND fcurve data_paths, export bake_anim=True,
    bake_anim_use_all_bones=True, bake_anim_force_startend_keying=True,
    embed_textures=False, path_mode='COPY'.

Usage: blender -b --factory-startup -noaudio --python extract_rifle_run_v336.py
"""
import bpy
import os
import re
import sys

SRC = "/home/hatch/workspace/browser_downloads/sess-1996368279"
GAME = "/home/hatch/workspace/games/crazygame5/crazygame"

# (source filename, output dir, output clip name, expected frames)
JOBS = [
    ("browser-download-20261128T143608.757186067Z-0-Rifle_Run.fbx",
     "Rifle Run Aimed", "run rifle aimed.fbx", 23),
    ("browser-download-20261128T143736.061352650Z-1-Rifle_Run.fbx",
     "Rifle Run Down", "run rifle down.fbx", 21),
]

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
for src_name, out_dir, out_name, expect_frames in JOBS:
    out_path = os.path.join(GAME, "assets", out_dir, out_name)
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    src = os.path.join(SRC, src_name)
    try:
        clear_scene()
        bpy.ops.import_scene.fbx(filepath=src)
        for o in list(bpy.context.scene.objects):
            if o.type == "MESH":
                bpy.data.objects.remove(o, do_unlink=True)
        arm = next((o for o in bpy.context.scene.objects if o.type == "ARMATURE"), None)
        assert arm is not None, "no armature"
        print(f"== {out_name} == arm scale={tuple(round(v, 4) for v in arm.scale)}", flush=True)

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
        print(f"  renamed {renamed} bones, fixed {fixed_paths} fcurve paths", flush=True)

        cands = [a for a in bpy.data.actions if "Take 001" not in a.name]
        if not cands:
            cands = list(bpy.data.actions)
        action = max(cands, key=lambda a: len(a.fcurves))
        print(f"  actions={[a.name for a in bpy.data.actions]} picked={action.name} "
              f"fcurves={len(action.fcurves)}", flush=True)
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

        # --- HIPS measurement + rebase decision ---
        hips_rest_y = arm.data.bones['mixamorigHips'].head_local.y
        print(f"  Hips rest head_local={tuple(round(v, 4) for v in arm.data.bones['mixamorigHips'].head_local)}", flush=True)
        hips_fcs = {}
        for fc in action.fcurves:
            if HIPS_LOC_RE.match(fc.data_path):
                vals = [kp.co.y for kp in fc.keyframe_points]
                hips_fcs[fc.array_index] = fc
                print(f"  Hips loc axis {fc.array_index}: n={len(vals)} "
                      f"min={min(vals):.3f} max={max(vals):.3f} mean={sum(vals)/len(vals):.3f} "
                      f"first={vals[0]:.3f} last={vals[-1]:.3f} (cm, armature-local)", flush=True)
        assert 1 in hips_fcs, "no Hips Y fcurve"
        y_vals = [kp.co.y for kp in hips_fcs[1].keyframe_points]
        # Already-relative check: absolute heights would be ~rest (95.9); these are small negatives.
        assert max(abs(v) for v in y_vals) < 0.5 * abs(hips_rest_y), \
            "Hips Y does not look like a relative offset - ABORT, do not guess"
        print(f"  DECISION: axis 1 is already a relative offset in cm "
              f"(mean {sum(y_vals)/len(y_vals):.2f} cm = crouch, range "
              f"{min(y_vals):.2f}..{max(y_vals):.2f}); kept AS-IS, no subtraction, "
              f"no rescale (arm scale 0.01 handles cm->m)", flush=True)
        stripped = []
        for ax in (0, 2):
            if ax in hips_fcs:
                action.fcurves.remove(hips_fcs[ax])
                stripped.append(ax)
        print(f"  stripped Hips loc axes {stripped} (lateral sway + forward root motion)", flush=True)

        f0, f1 = action.frame_range
        n_frames = int(round(f1)) - int(round(f0)) + 1
        print(f"  frame_range {int(round(f0))}-{int(round(f1))} = {n_frames} frames "
              f"(expected {expect_frames})", flush=True)
        assert n_frames == expect_frames, f"FRAME COUNT MISMATCH: {n_frames} != {expect_frames}"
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
        print(f"OK {out_name} frames {int(round(f0))}-{int(round(f1))} size {size}", flush=True)
        results.append((out_name, f"ok {size}"))
    except Exception as e:
        print(f"FAIL {out_name}: {e}", flush=True)
        results.append((out_name, f"error {e}"))

print("SUMMARY:", flush=True)
for r in results:
    print("  ", r, flush=True)
