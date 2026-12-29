# Multi-env layout

How one `RigidCompoundSimulator` steps E environments together.

## Same structure, different values

All envs share the scene's **structure**. Everything that can differ between envs
is a **value** with one entry per env.

| Shared by all envs | One per env |
|---|---|
| Body, joint, spring and row counts | Poses and velocities |
| Piece meshes, render topology | Friction, density scale, mass, inertia |
| Joint topology and ignored pairs | Joint stiffness, drives, limits, armature |
| Gravity and solver parameters, `damping` | Forces and torques applied by the agent |
| Joint anchors and axes, by default | Multipliers, penalties, contacts, coloring |

`enable_joint_geometry_per_env()` moves the anchors and axes to the right-hand
column. Different body counts per env are not supported: the arrays are
rectangular.

## Indexing

Per-env arrays are env-major: entry `(e, b)` is at `bidx(e, b, B) = e * B + b`.
Use the helper (`types.h`) instead of a bare `[b]`. Reading `x[b]` where
`x[bidx(e, b, B)]` is needed is the typical bug here: it gives every env the
values of env 0, and nothing crashes.

Contacts are one flat list over all envs, with **global** body ids. Contact
kernels therefore need no env index, and a pair of body ids is unique across
envs, which the warm start relies on.

## Rules for the step path

- **No allocation.** Buffers are sized at `finalize()`. The candidate and contact
  arrays are the exception: they only grow.
- **No host round trips to size a launch.** Launch over the capacity and let extra
  threads return. Reading a count back stalls the GPU.
- **One launch for all envs**, never a loop over envs.
- **Env on the grid's X axis.** Size a per-env launch with `env_grid()` (`types.h`): CUDA
  caps Y at 65,535 blocks.
- **`CHECK_LAUNCH()` after every launch.** A refused launch is silent otherwise.
- **New per-env state** that `step()` reads must be added to `state_fields()`
  (`rigid_compound_state.cpp`), or snapshots lose it.

## The oracle

E copies of a scene must each reproduce the single-env run **bit for bit**, and
must equal one another. `tests/test_multienv_oracle.py` checks this, also with
different start poses and parameters. It catches kernels that mix up envs.

`E = 1` is not a special case in the code. `RigidBoxSimulator` and
`RigidSDFSimulator` use the same solver kernels with one env.

## Resetting

`reset_envs` clears an env's history but keeps its body ids. Its new contacts
would then match the old ones and inherit their forces, so a per-env flag
(`d_reset_cold_`) blocks the warm start for one step.

## Snapshots

`save_state` and `load_state` (`rigid_compound_state.cpp`) copy
[complete envs](../guides/env-snapshots.md). Most arrays are `[E, ...]`, so a load is an
indexed copy. The contact list needs more: it is one dense array with global body ids.
Ids are therefore saved local to the env. A load splices the env's contacts in and links
its cached pairs to them, because the next warm start follows those links. The candidate
arena grows if a snapshot needs more pairs than it holds.

- State that a step reads must be in `state_fields()`. `kStateVersion` goes up when a field
  changes its meaning. `tests/test_env_state.py` compares whole snapshots.
- The cached manifolds of the pieces are not saved. The narrow phase never marks their
  contacts as sticking, so the first step rebuilds every pair from its simplex. If that
  changes, they must join the snapshot.
- Parts of varying length are padded to the widest row. `env_state.select` trims them and
  `cat` pads them.
