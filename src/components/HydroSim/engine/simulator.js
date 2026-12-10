// Ties the model, the hydraulic solver, the thermal model and the component
// controllers together and exposes a small API for the editor.

import { solveHydraulics } from './hydraulics.js';
import { stepThermal } from './thermal.js';
import { buildNetwork, createStore, saveState, normalizeEnv } from './network.js';
import { rho } from './physics.js';
import { L } from './catalog.js';

export class Simulator {
  constructor(model) {
    this.store = createStore();
    this.time = 0;
    this.net = null;
    this.warnings = [];
    this.stats = { pHeat: 0, pEl: 0, pRoom: 0, pLoss: 0 };
    this.info = { converged: true, iterations: 0, floating: [] };
    this.setModel(model);
  }

  setModel(model) {
    saveState(this.net, this.store);
    this.model = model;
    this.env = normalizeEnv(model.env);
    this.net = buildNetwork(model, this.store, this.env);
    if (this.env.building.mode !== 'dynamic') this.net.building.T = this.env.building.tRoom;
    // Drop state of parts that no longer exist.
    const alive = new Set((model.comps || []).map((c) => c.id));
    [...this.store.comps.keys()].forEach((k) => {
      if (!alive.has(k)) this.store.comps.delete(k);
    });
    this.dirty = 4;
    // Settle pump speed controllers and friction factors without advancing time.
    for (let i = 0; i < 6; i += 1) {
      this.control(0);
      this.solve(0, 2);
    }
    this.collectWarnings();
  }

  // Forget all temperatures and controller state (keeps the model).
  reset() {
    this.store = createStore();
    this.net = null;
    this.time = 0;
    this.setModel(this.model);
  }

  solve(dt, rounds) {
    this.info = solveHydraulics(this.net, { dt, rounds });
  }

  control(dt) {
    let dirty = false;
    const list = this.net.rtList;
    for (let i = 0; i < list.length; i += 1) {
      const rt = list[i];
      if (rt.def.control && rt.def.control(rt, this, dt)) dirty = true;
    }
    return dirty;
  }

  step(dt) {
    if (!(dt > 0)) return;
    const { net, env } = this;
    if (this.control(dt)) this.dirty = Math.max(this.dirty, 2);
    if (this.dirty > 0) {
      this.solve(dt, this.dirty > 2 ? 2 : 1);
      this.dirty -= 1;
    }
    net.acc.toRoom = 0;
    net.acc.pipeLoss = 0;
    net.acc.tankLoss = 0;
    stepThermal(net, env, dt);

    // Thermal expansion of the water pushes volume into the expansion vessels.
    const expand = new Map();
    for (let i = 0; i < net.edges.length; i += 1) {
      const e = net.edges[i];
      if (e.virtual) continue;
      const r = rho(e.Tm);
      const m = r * e.V;
      if (e.m != null) {
        const isl = net.nodes[e.a].island;
        expand.set(isl, (expand.get(isl) || 0) + (e.m - m) / r);
      }
      e.m = m;
    }
    for (let i = 0; i < net.tanks.length; i += 1) {
      const tk = net.tanks[i];
      let tm = 0;
      for (let k = 0; k < tk.n; k += 1) tm += tk.T[k];
      tm /= tk.n;
      const r = rho(tm);
      const m = r * tk.V;
      if (tk.m != null && tk.ports.length) {
        const isl = net.nodes[tk.ports[0].edge.b].island;
        expand.set(isl, (expand.get(isl) || 0) + (tk.m - m) / r);
      }
      tk.m = m;
    }
    const vessels = net.rtList.filter((rt) => rt.def.type === 'exp');
    if (vessels.length) {
      const count = new Map();
      vessels.forEach((rt) => {
        const isl = net.nodes[rt.edges.main.a].island;
        count.set(isl, (count.get(isl) || 0) + 1);
      });
      vessels.forEach((rt) => {
        const isl = net.nodes[rt.edges.main.a].island;
        rt.expand = (expand.get(isl) || 0) / count.get(isl);
      });
    }

    let pHeat = 0;
    let pEl = 0;
    const list = net.rtList;
    for (let i = 0; i < list.length; i += 1) {
      const rt = list[i];
      if (rt.def.post) rt.def.post(rt, this, dt);
      if (rt.def.type === 'hp' || rt.def.type === 'heater') pHeat += rt.st.P || 0;
      if (rt.tank) pHeat += rt.tank.heaterW;
      pEl += rt.st.pEl || 0;
    }

    const b = net.building;
    const be = env.building;
    if (be.mode === 'dynamic') {
      b.T += (net.acc.toRoom + (be.gains - be.hLoss * (b.T - env.tOut)) * dt) / (be.capMJ * 1e6);
    } else b.T = be.tRoom;

    this.stats = {
      pHeat,
      pEl,
      pRoom: net.acc.toRoom / dt,
      pLoss: (net.acc.pipeLoss + net.acc.tankLoss) / dt,
      pBuilding: be.hLoss * (b.T - env.tOut) - be.gains,
    };
    this.time += dt;
    this.collectWarnings();
  }

  // Advance by a larger span using sub-steps that keep the controllers stable.
  advance(span, maxDt = 2) {
    if (!(span > 0)) return;
    const n = Math.max(1, Math.ceil(span / maxDt));
    const dt = span / n;
    for (let i = 0; i < n; i += 1) this.step(dt);
  }

  collectWarnings() {
    const { net } = this;
    const out = [];
    const list = net.rtList;
    for (let i = 0; i < list.length; i += 1) {
      const rt = list[i];
      if (rt.def.warn) {
        rt.def.warn(rt, this, (level, msg) => out.push({ level, msg, comp: rt.comp.id }));
      }
    }
    Object.keys(net.pipeEdges).forEach((id) => {
      const e = net.pipeEdges[id];
      const v = Math.abs(e.Q) / e.area;
      if (v > 1.5) {
        out.push({
          level: 'warn',
          pipe: id,
          msg: L(
            `Viteză mare în țeavă: ${v.toFixed(2)} m/s (zgomot, uzură). Mărește diametrul.`,
            `High velocity in pipe: ${v.toFixed(2)} m/s (noise, wear). Use a larger diameter.`
          ),
        });
      }
    });
    const seen = new Set();
    (this.info.floating || []).forEach((ni) => {
      const isl = net.nodes[ni].island;
      if (seen.has(isl)) return;
      // Only worth mentioning if something actually moves in that circuit.
      const moving = net.edges.some(
        (e) => e.active && net.nodes[e.a].island === isl && (e.kind === 'pump' || Math.abs(e.Q) > 1e-7)
      );
      if (moving) {
        seen.add(isl);
        const key = net.nodes[ni].key.split(':')[0];
        out.push({
          level: 'info',
          comp: key,
          msg: L(
            'Circuit închis fără vas de expansiune: presiunea afișată e doar relativă.',
            'Closed circuit without an expansion vessel: displayed pressure is only relative.'
          ),
        });
      }
    });
    if (!this.info.converged) {
      out.push({
        level: 'warn',
        msg: L('Calculul hidraulic nu a convers complet.', 'The hydraulic solution did not fully converge.'),
      });
    }
    this.warnings = out;
  }
}

export function createSimulator(model) {
  return new Simulator(model);
}
