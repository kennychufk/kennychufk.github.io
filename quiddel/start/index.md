# Start

You need Linux, an NVIDIA GPU, a CUDA toolkit, and PyTorch with CUDA.

```bash
conda activate <your env>          # one with torch and nanobind
mkdir -p build && cd build && cmake .. && make -j
cd .. && pip install -e .
```

`docker/verify.sh` builds and tests quiddel from a bare CUDA image. It is the
reference for what a fresh machine needs.

## A first scene

Two envs of a box falling on the ground, with a different friction in each:

```python
from quiddel import RigidCompoundSimulator

sim = RigidCompoundSimulator(device_id=0, num_envs=2)
sim.set_gravity(0, 0, -9.81)
sim.add_box([10, 10, 1], density=0.0, position=[0, 0, -0.5], pinned=True)
box = sim.add_box([1, 1, 1], density=1000.0, position=[0, 0, 1.0])
sim.finalize()

sim.friction[1, box] = 0.1             # per-env parameter, [E, B]
for _ in range(200):
    sim.step(0.01, 10)                 # dt [s], solver iterations

height = sim.translations.view(2, -1, 3)[:, box, 2]   # CUDA tensor, no copy
```

The box comes to rest slightly below 0.5 m.
[Contacts](../concepts/contacts.md) explains why.

## Which simulator

| Simulator | Use it for |
|---|---|
| `RigidCompoundSimulator` | Robots and rigid bodies in many parallel envs |
| `Simulator` | Cloth, ropes, soft bodies, and mixtures with rigid meshes |
| `RigidSDFSimulator` | Watertight rigid triangle meshes, one env |
| `RigidBoxSimulator` | Boxes only, one env |

## Next

- [Build a batched RL environment](../guides/rl-environments.md)
- [Cloth, ropes and soft bodies](../guides/deformable-scenes.md)
- [View and share a simulation](../guides/viewing.md)
- Working with a coding agent? Point it to `python -m quiddel.guide`, the [agent guide](../agents.md).
