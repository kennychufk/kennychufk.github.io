# View and share a simulation

Pictures come from [rillfacet](https://kennychufk.github.io/rillfacet/), a separate
package: `pip install -e ".[vis]"`. Stepping without a viewer does not need it.

[3D clip: Boxes fall onto a hanging bridge of planks, which sags and swings.](https://raw.githubusercontent.com/kennychufk/public-assets/main/quiddel/bridge.rfclip)

## Run a demo

```bash
python examples/cloth_demo.py                          # a window
python examples/cloth_demo.py --scene Curtain          # a scene by name or number
python examples/rigid_demo.py compound --num-envs 16 --hetero    # a grid of different envs
```

| Demo | Shows |
|---|---|
| `cloth_demo.py` | Cloth: draping, waving, wind, stacks, twisting |
| `rope_demo.py` | Ropes and rods, a braid |
| `soft_body_demo.py` | Soft bodies of tetrahedra. `--slice` cuts them open |
| `rigid_demo.py {box,sdf,compound}` | Boxes, joints and springs on any of the three rigid simulators |
| `mixed_convex_demo.py` | Cylinders, spheres, wedges and compound bodies |

| | Cloth, ropes, soft bodies | Rigid bodies |
|---|---|---|
| Pause | Space | P |
| One step | Step button | Right arrow, while paused |
| Pull | Ctrl + left drag | Ctrl + left drag |
| Restart | R | Reset button |
| Shoot a box | | Space |

## Save a run

With `--headless` there is no window. The suffix of `--out` says what to write:

```bash
python examples/cloth_demo.py --headless --scene Curtain --steps 1000 --out curtain.html
python examples/cloth_demo.py --headless --scene Curtain --steps 1000 --out curtain.png
```

| Suffix | Result |
|---|---|
| `.html` | The whole run as one page, to orbit and scrub. It opens with a double-click, without a server, a network or a GPU, so you can mail it. |
| `.rfclip` | The same recording for a `<rillfacet-clip>` in your own web page |
| `.png` | A picture of the last step. Needs a Vulkan driver |

Recordings show bodies in their colors, and cloth, ropes and soft bodies with the quantity
of the scene, such as stretch. They leave out contact points and labels.

## Record from your own code

The recorders behind `--out` are in `quiddel.vis.record`. They step a list of scenes in the
form the demos use:

```python
from quiddel import RigidCompoundSimulator
from quiddel.vis.record import BodyRecorder

def drop(sim):
    sim.clear()
    sim.add_box([100, 100, 1], density=0.0, position=[0, 0, -0.5])
    sim.add_box([1, 1, 1], density=1.0, position=[0, 0, 3], rotation=[0.383, 0, 0, 0.924])
    sim.finalize()

sim = RigidCompoundSimulator(0)
sim.set_gravity(0, 0, -9.81)
recorder = BodyRecorder(sim, [("Drop", drop)])
recorder.load_scene(0)
for _ in range(300):
    recorder.step()
recorder.save("drop.html")
```

`SimulatorRecorder` does the same for `Simulator` scenes. For a loop that is not a demo
scene, such as a policy rollout, record with rillfacet directly. The
[agent guide](../agents.md#show-the-result) has a recipe that you can paste.

Training on a server? rillfacet can also stream a running simulation to a browser: see
[its docs](https://kennychufk.github.io/rillfacet/).

## Add a scene to a demo

- **Rigid demos:** a scene is a function `f(sim)` that calls `sim.clear()`, adds bodies and
  calls `sim.finalize()`.
- **`Simulator` demos:** a scene is a function that returns
  `app.Scene(sim, dt, iterations, steps_per_frame, views)`. `views(v)` returns the views
  from `quiddel.vis.views` to show, such as `ClothView`. Give each the first vertex of its
  mesh. Optional: `pre_step(t)` moves pinned vertices, `gui(imgui)` adds controls,
  `report()` adds text to the progress line.

Append `(name, function)` to the demo's `SCENES`. z is up in all demos.
