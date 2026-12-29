# Tune and debug a scene

## Rigid bodies

Defaults: 10 iterations, `set_collision_margin(0.01)`, `set_beta(1e4, 100)`,
`set_alpha(0.99)`, `set_gamma(0.999)`.

| Symptom | Change |
|---|---|
| Bodies rest visibly inside each other | `set_collision_margin(0.001)` to 0.002 for objects of a few cm. Fast small objects then need a smaller dt. |
| Heavy bodies sink on impact, or stacks compress | `set_beta(1e5, ...)` or more iterations |
| A loaded arm sags, but its joint angles are right | `set_joint_beta(1e6, 1e8)`, `set_joint_alpha(0.95)`, `set_joint_gamma(1.0)` |
| Joint angles are off by torque / kp | That is the servo: [Motors](joints-and-drives.md#motors) |
| A long chain with very stiff joints keeps shaking, at any iteration count | `set_articulation_solve(True)`, if there are no gears or tendons on light links |
| Finger links shake at a limit | Negative `joint_limit_beta`: a soft stop |
| Bodies fly apart after a reset | Write poses that do not overlap, then call `reset_envs`. Look for deep overlaps with `query_clearance`. |

## Cloth and soft bodies

| Symptom | Change |
|---|---|
| Cloth stretches like rubber | More iterations, a smaller dt, then larger `mu` and `lambda_` |
| Wrinkles are too fine or too sharp | Larger `bending_stiffness` |
| Motion looks as if under water | Smaller `set_damping`; it acts per step |
| A step takes long | `ogc_redetections_last_step` and `kinematic_substeps_last_step` count the extra work. Fast motion near contacts causes both. |
| Many iterations for a scene at rest | `set_ogc_convergence_tol(1e-2)` ends a step early [N] |
| Soft bodies turn inside out on impact | Smaller dt, or coarser tetrahedra |

`quiddel.utils.check_penetration` finds triangles that cross, for a test.

## Find where two runs part

The rigid simulators are deterministic: the same build, GPU model, scene and actions give the
same bits. So if a change should not alter the physics, compare the runs bit for bit:

```bash
python -m scripts.bitexact_check dump before/      # a fixed set of scenes, about 5 s
# ... change the code and rebuild ...
python -m scripts.bitexact_check dump after/
python -m scripts.bitexact_check cmp before/ after/
```

If they differ, dump the solver's state at every stage of each step and look for the first
difference:

```bash
python examples/rigid_demo.py compound --headless --scene Stack --steps 5 --dump before/
python scripts/compare_states.py before/ after/ --verbose
python scripts/query_state.py before/step0002_after-dual-iter00_contacts.bin \
                              after/step0002_after-dual-iter00_contacts.bin
```

In your own code, `enable_profuse_save(dir)` after `finalize()` writes the same files. It
is slow. The rigid simulators have it, with these stages: `after-init`,
`after-primal-iterNN`, `after-dual-iterNN`, `after-velocity`.

To look at the contacts of a single pose without stepping, use a contact detector:
`CompoundContactDetector`, `BoxContactDetector` or `SDFContactDetector`. They have the same
`add_…` calls, and `detect()` in place of `step()`.

## Find what is slow

```bash
python -m examples.bench_multienv --scene cup --envs 1024,4096 --warmup 150
python scripts/kernel_times.py --reps 3 --per 50 -- \
    python -m examples.bench_multienv --scene cup --envs 4096 --warmup 150 --steps 50 --profile
```

The first prints the time per step, the second the time of each kernel (it needs Nsight
Systems). In your own loop, call `torch.cuda.synchronize()` before you read a clock: `step()`
returns before the GPU is done.
