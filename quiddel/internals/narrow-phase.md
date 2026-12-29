# Narrow phase

How `RigidCompoundSimulator` finds contacts between convex pieces. All stages run
on the GPU for all envs at once. The entry point is
`RigidCompoundSimulator::detect_contacts`.

## Stages

| # | Stage | Launcher |
|---|---|---|
| 1 | World boxes, inflated by the margin: loose ones of the bodies, then exact ones of the pieces near a body they may touch | `launch_compute_world_piece_aabbs` |
| 2 | Candidate pairs: each piece against the other body's box, then its pieces | `launch_find_piece_pair_candidates_bruteforce` |
| 3 | Clamp counts to the arena, prefix-sum them | `launch_clamp_and_pairbase` |
| 4 | Sort each env's pairs by piece ids | `launch_sort_active_piece_pairs_batched` |
| 5 | Reuse last step's contacts where they are still valid | `launch_stage1_refresh_batched` |
| 6 | Collect the pairs that need new contacts | `launch_compact_regen_pairs_batched` |
| 7 | GJK, EPA and face clipping for those pairs | `launch_narrow_phase_gjk_batched` |
| 8 | Number the pairs that have contacts, and count the contacts | `launch_pack_manifolds_count` |
| 9 | Pack those pairs of all envs into one contact list and inherit last step's multipliers | `launch_pack_manifolds_fill` |
| 10 | Build the body-to-pair index, `contact_counts` and the coloring | `launch_index_contacts` |

Sorting (stage 4) makes the result independent of the order in which threads emit
pairs. That is what makes runs reproducible bit for bit.

## Recorded launches

The GPU waits one to two microseconds between two kernels, which adds up over the
forty of a step. With several envs, a step therefore replays its launches as two
CUDA graphs (`RecordedLaunches`): stages 1 to 8, and stage 10 with the whole solve.
Between them the host reads the counts and launches stage 9, whose size depends
on them.

- A graph repeats the pointers and parameters of its recording. The key passed to
  `run` must hold **every** one that its launches use. With a missing one, a
  changed parameter is ignored (`tests/test_recorded_launches.py`).
- A launch inside a recording must not depend on a host-side count, or change host
  state: a replay does not run the C++ code.
- Previous and current buffers swap every step, so each graph exists twice.
- Do not use `cudaMemsetAsync` or a device copy in a step. The GPU waits 0.5 to 1 µs
  before and after each, but only 0.2 µs between two kernels of a graph. Let the
  kernel that fills an array also clear it; `launch_reset_detection_counts` clears
  the counters.

`set_recorded_launches(False)` launches everything directly, bit-identical.

## Growing the arena

Each env has room for a fixed number of candidate pairs, 64 at first. The host
learns the largest count only at stage 8. If an env overflowed, the arena grows
and stages 1 to 8 run again, so no contact is lost. Nothing before the end of
detection writes the previous step's cache, so the rerun sees the same inputs.

## When contacts are reused

Stage 5 keeps a pair's contacts only if **every** one of them

- was sticking, and
- is still within 4 × `collision_margin`.

One sliding contact sends the whole pair to stage 7. A sliding contact has moved
along the other surface, so its cached anchor there is out of date.

## GJK, EPA and clipping

- **GJK** decides whether two pieces overlap. It starts from last step's simplex.
- **EPA** finds the depth and normal of an overlapping pair.
- **Clipping** cuts the incident face against the reference face and keeps up to
  4 points.

GJK and EPA use one thread per pair ([why](../decisions/0001-thread-per-pair.md)).

Some answers are not unique, and small changes can flip them: the normal of a pair
that barely touches, the exact point on two flat faces, and the reference face
when two faces are equally good. Do not take such a difference for a bug, and do
not hide it by loosening tolerances for all pairs.

## Limits

| Limit | Value | Defined in |
|---|---|---|
| Contacts per piece pair | 4 | `piece_pair_cache.h` |
| EPA vertices / faces | 32 / 96 | `piece_pair_cache.h` |
| Pieces per body | 1024 | `gjk_epa_device.cuh` |
| Faces per piece | 512 | `gjk_epa_device.cuh` |
| Edges per piece | 65536 | `gjk_epa_device.cuh` |
| Edges per face | 24 | `gjk_epa_device.cuh` |

Feature keys are packed in one place, `gjk_epa_device.cuh`. Host and device both
call it.

## Finding a divergence

Dump the solver state before and after a change, then compare:

```bash
python examples/rigid_demo.py compound --headless --scene Stack --steps 50 --dump before/
python scripts/compare_states.py before/ after/
```

`compare_states.py` matches contacts by feature key, so their order does not
matter.
