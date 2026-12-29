# Cloth, ropes and soft bodies

`Simulator` steps one scene of deformable meshes, which may touch each other, themselves
and rigid bodies. [Deformables](../concepts/deformables.md) explains the method.

[3D clip: A soft knot falls onto a cloth that hangs by its four corners, and swings with it.](https://raw.githubusercontent.com/kennychufk/public-assets/main/quiddel/knot-on-cloth.rfclip)

## Build a scene

A cloth hanging over a ball:

```python
import torch
from quiddel import Simulator
from quiddel.utils import create_cloth_mesh, create_icosphere

cloth, triangles = create_cloth_mesh(1.0, 1.0, 31, 31, plane="xy", center=True, elevation=0.3)
ball, ball_triangles = create_icosphere(0.25, 3)
n = len(cloth)
pinned = torch.zeros(n, dtype=torch.bool)
pinned[[0, 30, n - 31, n - 1]] = True

sim = Simulator(n + len(ball))
sim.add_cloth(torch.from_numpy(cloth), torch.full((n,), 0.1 / n), pinned, torch.from_numpy(triangles),
              mu=1000.0, lambda_=1000.0, bending_stiffness=1e-4)
sim.add_static_obstacle(torch.from_numpy(ball), torch.from_numpy(ball_triangles))
sim.finalize()
sim.enable_contacts(contact_radius=0.01, barrier_stiffness=1e4)
sim.set_gravity(0, 0, -9.81)

for _ in range(200):
    sim.step(0.005, 20)
```

- `Simulator(num_vertices)` takes the vertices of **all** meshes together. They follow each
  other in `positions` in the order you add them: the cloth is `sim.positions[:n]`.
- Indices of a mesh count from 0 in its own vertices.
- The staged positions are the rest shape.

## Materials

| Mesh | Call | Parameters |
|---|---|---|
| Rope or rod | `add_rope` | `stiffnesses` per edge [N/m] |
| Cloth | `add_cloth` | `mu`, `lambda_` [N/m]: Lamé parameters times thickness; `bending_stiffness` [N·m] |
| Soft body | `add_tetmesh` | `mu`, `lambda_` [Pa] |
| Rigid body | `add_rigid_body` | `density` [kg/m³]; a closed triangle mesh |
| Obstacle | `add_static_obstacle` | None |

- **One material per kind.** All cloth in a scene shares the parameters of the last
  `add_cloth`, and all soft bodies those of the last `add_tetmesh`.
- Light cotton is around `mu = lambda_ = 1000` to 2000 with `bending_stiffness` 0.0005 to
  0.001, at 0.1 kg/m². Canvas is around 5000 to 10,000 and 0.005 to 0.01.
- From Young's modulus $E$ and Poisson's ratio $\nu$:
  $\mu = \frac{E}{2(1+\nu)}$, $\lambda = \frac{E \nu}{(1+\nu)(1-2\nu)}$.
- `quiddel.utils.tetrahedralize` fills a closed surface with tetrahedra. It needs
  `pip install -e ".[tet]"`.

## Contacts

`enable_contacts(contact_radius, barrier_stiffness)` turns on contacts between all meshes,
self-contact included. Call it after `finalize()`.

- **`contact_radius`** is the gap at which surfaces start to push [m]. They look that far
  apart. Keep it well below the edge length, 2 to 10 mm for a cloth of 1 m.
- **`barrier_stiffness`** [N/m] sets how much of that gap a load closes: 1e4 for light
  cloth, 1e5 for soft bodies.
- **There is no friction.** A cloth slides off a ball unless it is pinned or balanced.

Start scenes without meshes that cross. Contacts keep surfaces apart. They cannot untangle
them.

## Move things

Write the new place of pinned vertices before a step. Obstacles are pinned vertices too:

```python
top = slice(n, n + len(ball))
sim.positions[top, 2] += 0.002             # lift the ball by 2 mm per step
sim.step(0.005, 20)
```

With contacts on, the step sweeps them there in up to 32 substeps, so that a fast obstacle
does not jump through the cloth. If that is not enough, it stops short, and
`sim.kinematic_lag` says by how much. So write where the obstacle should be, not how far it
should move, if it is fast.

`reset()` goes back to the state of `finalize()`.

## Wind and other forces

```python
from quiddel.utils import compute_wind_forces

wind = compute_wind_forces(sim.positions[:n].cpu().numpy(), triangles, wind_velocity=(0, 3, 0))
forces = torch.zeros(sim.num_vertices, 3)
forces[:n] = torch.from_numpy(wind)
sim.set_external_forces(forces)            # stays until replaced or cleared
```

## Step size and iterations

| Scene | dt | Iterations |
|---|---|---|
| Soft cloth, ropes | 5 ms | 10 to 20 |
| Stiff cloth, soft bodies on impact | 2 ms | 30 to 40 |

Damping is a share of the velocity **per step**, 0.01 by default. The same value damps more
at a smaller dt. [Tuning](tuning.md) lists what to change when something looks wrong.
