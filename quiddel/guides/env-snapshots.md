# Save and load envs

`save_state` copies complete envs out of a running `RigidCompoundSimulator`, and
`load_state` puts them back into any env. An episode can then start in the middle of a
task: at a later stage, or at a hard phase over and over.

```python
from quiddel import env_state

snapshot = sim.save_state(ids)                      # one row per env in ids; None = all
sim.load_state(snapshot, ids)                       # rewind them

pool = env_state.cat([snapshot, other_snapshot])
sim.load_state(env_state.select(pool, rows), ids)   # any rows into any envs
torch.save(env_state.to(pool, "cpu"), path)
```

`ids` are distinct env numbers or an `[E]` bool mask. A snapshot is a plain dict of
tensors that own their memory.

**Do not call `reset_envs` for a loaded env.** It would clear what was just loaded.

## What you can rely on

Given the same actions and `dt`, a loaded env goes on **bit for bit** as the saved one
did: in any env, and in any simulator of the same scene, whatever its number of envs.
The other envs are not touched, and saving changes nothing. Contact readouts and joint
angles are right straight after the load, without a step.

## What is in a snapshot

| Included | Not included |
|---|---|
| Poses, velocities | Solver settings (`set_…`) and gravity |
| Friction, density scale, forces, and all per-env joint, spring, gear and transmission parameters and targets | `set_mass_properties`, which all envs share |
| Multipliers, penalties, contacts, broken joints, unwrapped joint angles | Your own state: filters, delays, episode counters |

- The parameters come along, so a loaded env keeps the randomization it was saved with.
  To draw new values, write them after the load.
- `load_state` refuses a snapshot of another scene. It compares bodies, hull sizes and
  joints, but not hull coordinates, ignored pairs or solver settings. Set those up the
  same way yourself.

## Cost

Both calls wait for the GPU and allocate memory. Use them when episodes end, not in
every step. Measured on an arm and hand with 7 contacts and 25 KB per env (RTX 5070 Ti):

| Envs | `save_state` | `load_state` | One `step` |
|---|---|---|---|
| 16 of 16 | 1.1 ms | 2.8 ms | 0.9 ms |
| 16 of 1024 | 1.3 ms | 1.8 ms | 2.6 ms |
| 1024 of 1024 | 1.6 ms | 3.2 ms | 2.6 ms |

How the contact list is moved between envs is described in
[Multi-env layout](../internals/multi-env.md#snapshots).
