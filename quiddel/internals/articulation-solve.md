# Joint residual and articulation solve

Bodies in a jointed chain are free 6-DOF bodies that joints pull together. Two things can go
wrong: the joints give way under load, or a stiff chain does not settle. They have different
causes and different settings.

## Residual under load

A loaded hinge tilts a little. The joint angles do not show it, but the tip of an arm is lower
than forward kinematics says. The cause is the same as for
[overlap at rest](../concepts/contacts.md#why-some-overlap-remains): each step gives up a
part of the multiplier, and the penalty has to win it back from an error.

More iterations help, and so do stiffer rows. Solving the chain as one system does **not**:
each step already converges, and the residual comes from the update of the multiplier.

Joint rows therefore have their own settings, so that contacts stay as they are:

| Call | Replaces for joints |
|---|---|
| `set_joint_beta(lin, ang)` | `set_beta`: how fast the penalty grows |
| `set_joint_alpha(a)` | `set_alpha`: share of the error, and of the multiplier, that is kept |
| `set_joint_gamma(g)` | `set_gamma`: share of the penalty that is kept |
| `set_joint_full_lambda_warm_start(True)` | Keeps all of the multiplier. Needs `set_joint_gamma(1)` |

A negative value goes back to the shared setting. Drives, limits and gears keep their own ramps.

Error at the tool of a UR5e stretched out level, beyond the droop of its servos (dt = 2 ms, 10
iterations, from a fresh build):

| Joint β (lin, ang) | α, γ | After 2 s | After 10 s | Peak in a 180°/s sweep |
|---|---|---|---|---|
| 1e4, 1e6 | shared | 15 mm | 16 mm | 34 mm |
| 1e6, 1e8 | shared | 1.6 mm | 1.5 mm | 3.7 mm |
| 1e6, 1e8 | 0.95, 1 | 0.40 mm | **0.15 mm** | 2.5 mm |
| 1e6, 1e8, full multiplier | 0.95, 1 | < 1 µm | 0.2 µm | 1.5 mm |

The third row is the recommended setting. Going further has a price:

- **β_ang ≥ 1e10** drowns the motor torque in float32 rounding. The shoulder drifts by
  0.6 rad in fast sweeps.
- **β_lin ≥ 1e7** and the **full multiplier** make joints so rigid that links which overlap by
  mistake turn the joints instead of tilting them: a wrist ended 0.1 rad off.
- The full multiplier also shakes for 2.5 s after a cold start if β is 1e4, 1e6.

Tests: `tests/test_joint_beta.py`, `tests/test_joint_warmstart.py`.

## Chains that do not settle

With **very stiff** joints, solving one body at a time lets a long chain swing forever, at any
number of iterations. `set_articulation_solve(True)` solves every jointed tree as one system
instead. Range of the error in the last second of 6 s, at joint β 1e10, 1e12 and dt = 5 ms:

| Scene | One body at a time, 10 iterations | Tree, 1 iteration | Tree, 10 iterations |
|---|---|---|---|
| 20 welded links, 10 m, sag at the tip | −13 to 5 mm | 3.9 to 4.0 mm | 0.30 mm |
| 30 links on ball joints, 1000 times the mass at the end, stretch | −7.5 to −1.9 mm | 5.7 to 6.1 mm | 0.56 mm |

It costs more: a UR5e at 4096 envs takes 2.9 ms per step instead of 1.0 ms at 10 iterations, and
1.0 ms instead of 0.6 ms at 2 (RTX 5070 Ti). On a UR5e with the recommended settings above it
changes nothing measurable, so it is off by default.

### How it works

At `finalize()`, `build_articulations` cuts the joints between dynamic bodies into trees of two or
more. In each iteration, before the colors, `rsim_articulation_solve` does this per tree:

1. Build the 6×6 block and the right-hand side of each body, as the normal solve does.
2. Add the coupling block $J_a^T K J_b$ of each joint in the tree: ball, weld and hinge
   lock rows, drives and limits.
3. Eliminate from the leaves to the root (block LDLᵀ), then substitute back. This is the exact
   minimum over the tree while everything else is held still.

What is not in the tree acts on each body alone, as in the normal solve: joints that close a loop,
gears, tendons, springs, contacts, and joints to the world or a pinned body. With gears or tendons
on [very light links](joint-rows.md#very-light-links), leave it off: it can diverge.

Scenes without it run exactly the same code as if it did not exist, because it is a separate
instantiation of the kernel. Tests: `tests/test_articulation_solve.py`.
