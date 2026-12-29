// Interactive demo of one contact row: a block resting on the ground, solved with
// the AVBD loop of rsim_primal_body / rsim_contact_dual_row reduced to one
// dimension. tests/test_docs_demo.py checks it against RigidCompoundSimulator.

export const DEFAULTS = {
  mass: 250, gravity: 9.81, dt: 0.01, iterations: 10, steps: 400,
  alpha: 0.99, beta: 1e4, gamma: 0.999, margin: 0.01,
  penaltyMin: 1, penaltyMax: 1e10,
};

// Returns per-step arrays: overlap [m], force [N] and penalty [N/m].
export function simulate(options = {}) {
  const p = { ...DEFAULTS, ...options };
  const inertia = p.mass / (p.dt * p.dt);
  const clampK = (k) => Math.min(Math.max(k, p.penaltyMin), p.penaltyMax);
  let gap = 0, velocity = 0, lambda = 0, penalty = p.penaltyMin;
  const out = { overlap: [], force: [], penalty: [] };
  for (let step = 0; step < p.steps; step++) {
    lambda *= p.alpha * p.gamma;                       // Eq. 19
    penalty = clampK(penalty * p.gamma);
    const start = gap;
    const C0 = start + p.margin;
    const predicted = start + velocity * p.dt - p.gravity * p.dt * p.dt;
    gap = predicted;
    const row = () => {
      const C = (1 - p.alpha) * C0 + (gap - start);    // Eq. 18
      return [C, Math.min(penalty * C + lambda, 0)];   // Eq. 9, 13
    };
    for (let i = 0; i < p.iterations; i++) {
      let [, F] = row();
      gap -= (inertia * (gap - predicted) + F) / (inertia + penalty);
      let C;
      [C, F] = row();
      lambda = F;                                      // Eq. 11
      if (F < 0) penalty = clampK(penalty + p.beta * Math.abs(C));  // Eq. 12
    }
    velocity = (gap - start) / p.dt;
    out.overlap.push(-gap);
    out.force.push(-lambda);
    out.penalty.push(penalty);
  }
  return out;
}

function chart(canvas, title, unit, series, reference) {
  const ratio = window.devicePixelRatio || 1;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  canvas.width = w * ratio;
  canvas.height = h * ratio;
  const g = canvas.getContext("2d");
  g.scale(ratio, ratio);
  const style = getComputedStyle(canvas);
  const ink = style.color, line = style.getPropertyValue("--row-line").trim();
  const left = 52, right = 10, top = 26, bottom = 24;
  const max = Math.max(...series, reference.value) * 1.15 || 1;
  const x = (i) => left + (i / (series.length - 1)) * (w - left - right);
  const y = (v) => h - bottom - (Math.max(v, 0) / max) * (h - top - bottom);
  g.font = "12px sans-serif";
  g.fillStyle = ink;
  g.fillText(`${title} [${unit}]`, 6, 14);
  g.textAlign = "right";
  for (const v of [0, max / 2, max]) {
    g.fillText(v.toPrecision(2), left - 6, y(v) + 4);
    g.globalAlpha = 0.15;
    g.fillRect(left, y(v), w - left - right, 1);
    g.globalAlpha = 1;
  }
  g.fillText(`step ${series.length}`, w - right, h - 6);
  g.strokeStyle = ink;
  g.setLineDash([4, 4]);
  g.beginPath();
  g.moveTo(left, y(reference.value));
  g.lineTo(w - right, y(reference.value));
  g.stroke();
  g.fillText(reference.label, w - right, y(reference.value) - 5);
  g.setLineDash([]);
  g.strokeStyle = line;
  g.lineWidth = 2;
  g.beginPath();
  series.forEach((v, i) => (i ? g.lineTo(x(i), y(v)) : g.moveTo(x(i), y(v))));
  g.stroke();
}

function mount(root) {
  const inputs = [...root.querySelectorAll("input")];
  const update = () => {
    const options = {};
    for (const input of inputs) {
      const value = input.dataset.log !== undefined ? 10 ** Number(input.value) : Number(input.value);
      options[input.name] = value;
      const output = root.querySelector(`output[for="${input.id}"]`);
      if (output) output.textContent = Number(value.toPrecision(3)).toLocaleString("en");
    }
    const p = { ...DEFAULTS, ...options };
    const r = simulate(p);
    const [overlap, force] = root.querySelectorAll("canvas");
    chart(overlap, "Overlap", "mm", r.overlap.map((v) => v * 1e3),
          { value: p.margin * 1e3, label: "margin" });
    chart(force, "Contact force", "N", r.force,
          { value: p.mass * p.gravity, label: "weight" });
    root.querySelector(".row-result").textContent =
      `After ${p.steps} steps: overlap ${(r.overlap.at(-1) * 1e3).toFixed(1)} mm, ` +
      `force ${(100 * r.force.at(-1) / (p.mass * p.gravity)).toFixed(1)} % of the weight, ` +
      `K = ${r.penalty.at(-1).toExponential(1)} N/m.`;
  };
  inputs.forEach((input) => input.addEventListener("input", update));
  new ResizeObserver(update).observe(root);
  new MutationObserver(update).observe(document.body, { attributeFilter: ["data-theme"] });
  update();
}

if (typeof document !== "undefined")
  document.querySelectorAll(".contact-row-demo").forEach(mount);
