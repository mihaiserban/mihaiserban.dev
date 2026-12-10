// Transient temperature transport through the solved flow field.
//
// Pipes and components are chains of well-mixed cells updated with an implicit
// upwind step (energy conserving, unconditionally stable). Nodes are ideal
// mixers. Storage tanks are stratified layer models. Cells may exchange heat
// with a "sink": plant room, outdoors, the heated room, a floor slab or a tank
// layer (coil).

import { rho, CP } from './physics.js';

const Q_EPS = 1e-9;

export function edgeMeanT(e) {
  if (e.virtual) return e.Tm;
  let s = 0;
  for (let i = 0; i < e.n; i += 1) s += e.cells[i];
  return s / e.n;
}

function sinkTemp(net, env, e, i) {
  const s = e.sink;
  switch (s.kind) {
    case 'tech':
      return env.tTech;
    case 'out':
      return env.tOut;
    case 'room':
      return net.building.T;
    case 'slab':
      return s.ref.slabT;
    case 'tank':
      return net.tanks[s.tank].T[s.layers[i]];
    default:
      return 0;
  }
}

function sinkAdd(net, e, i, joules) {
  const s = e.sink;
  switch (s.kind) {
    case 'tech':
    case 'out':
      net.acc.pipeLoss += joules;
      break;
    case 'room':
      net.acc.toRoom += joules;
      break;
    case 'slab':
      s.ref.slabIn += joules;
      break;
    case 'tank':
      net.tanks[s.tank].coilIn[s.layers[i]] += joules;
      break;
    default:
      break;
  }
}

// Advance one chain edge. Tin is only used when there is flow.
function advect(net, env, e, Tin, dt, forward) {
  const { n, cells } = e;
  const Vc = e.V / n;
  const rc = rho(e.Tm) * CP * Vc; // J/K per cell
  const q = e.Q < 0 ? -e.Q : e.Q;
  const r = q > Q_EPS ? (q * dt) / Vc : 0;
  const hasSink = e.sink && e.uaCell > 0;
  const s = hasSink ? (e.uaCell * dt) / rc : 0;
  const src = e.power ? (e.power / n) * dt / rc : 0;
  let Tprev = Tin;
  let sum = 0;
  for (let k = 0; k < n; k += 1) {
    const i = forward ? k : n - 1 - k;
    const Ta = hasSink ? sinkTemp(net, env, e, i) : 0;
    const Tn = (cells[i] + r * Tprev + s * Ta + src) / (1 + r + s);
    if (hasSink) sinkAdd(net, e, i, e.uaCell * (Tn - Ta) * dt);
    cells[i] = Tn;
    Tprev = Tn;
    sum += Tn;
  }
  e.Tm = sum / n;
  e.stamp = net.stamp;
}

function updateTank(net, env, tk, node, dt) {
  const N = tk.n;
  const Vl = tk.V / N;
  const { T } = tk;
  const s = tk.src; // net volumetric source per layer
  const hin = tk.hin; // inflow enthalpy flux per layer (Q*T)
  const qout = tk.qout;
  s.fill(0);
  hin.fill(0);
  qout.fill(0);
  let qmax = 0;
  for (let i = 0; i < tk.ports.length; i += 1) {
    const pt = tk.ports[i];
    const e = pt.edge;
    if (!e.active) continue;
    // edge goes port node (a) -> tank node (b); Q > 0 means into the tank
    const q = e.Q;
    if (q > Q_EPS) {
      s[pt.layer] += q;
      hin[pt.layer] += q * net.nodes[e.a].T;
      if (q > qmax) qmax = q;
    } else if (q < -Q_EPS) {
      s[pt.layer] += q;
      qout[pt.layer] -= q;
      if (-q > qmax) qmax = -q;
    }
  }
  const rc = rho(tk.T[N >> 1]) * CP * Vl;
  const nsub = Math.max(1, Math.ceil((dt * qmax) / (0.4 * Vl)));
  const h = dt / nsub;
  const F = tk.F;
  let acc = 0;
  for (let k = 0; k < N; k += 1) {
    acc += s[k];
    F[k] = acc; // upward flow across the top of layer k
  }
  F[N - 1] = 0;
  const uaL = tk.uaLoss / N;
  const cond = tk.uaLayer;
  const dT = tk.dT;
  for (let it = 0; it < nsub; it += 1) {
    for (let k = 0; k < N; k += 1) {
      let dq = hin[k] - qout[k] * T[k];
      if (k > 0) {
        const f = F[k - 1];
        dq += f > 0 ? f * T[k - 1] : f * T[k];
      }
      if (k < N - 1) {
        const f = F[k];
        dq -= f > 0 ? f * T[k] : f * T[k + 1];
      }
      let w = -uaL * (T[k] - env.tTech);
      if (k > 0) w += cond * (T[k - 1] - T[k]);
      if (k < N - 1) w += cond * (T[k + 1] - T[k]);
      if (k === tk.heaterLayer) w += tk.heaterW;
      dT[k] = (dq * h) / Vl + (w * h) / rc;
    }
    for (let k = 0; k < N; k += 1) T[k] += dT[k];
  }
  for (let k = 0; k < N; k += 1) {
    if (tk.coilIn[k]) {
      T[k] += tk.coilIn[k] / rc;
      tk.coilIn[k] = 0;
    }
  }
  net.acc.tankLoss += uaL * N * (tk.T[N >> 1] - env.tTech) * dt;
  // Buoyancy: a warmer layer below a colder one mixes with it.
  for (let pass = 0; pass < N; pass += 1) {
    let swapped = false;
    for (let k = 0; k < N - 1; k += 1) {
      if (T[k] > T[k + 1] + 1e-9) {
        const m = (T[k] + T[k + 1]) / 2;
        T[k] = m;
        T[k + 1] = m;
        swapped = true;
      }
    }
    if (!swapped) break;
  }
  node.T = T[N - 1];
}

// Temperature of the water leaving edge e into node n.
function outTemp(net, e, n) {
  if (e.virtual) {
    if (e.tank >= 0 && n === e.a) return net.tanks[e.tank].T[e.layer];
    return net.nodes[n === e.a ? e.b : e.a].T;
  }
  return n === e.b ? e.cells[e.n - 1] : e.cells[0];
}

export function stepThermal(net, env, dt) {
  const { nodes, edges, inc } = net;
  const N = nodes.length;
  net.stamp = (net.stamp || 0) + 1;
  const indeg = net.tmpIn && net.tmpIn.length === N ? net.tmpIn : (net.tmpIn = new Int32Array(N));
  const done = net.tmpDone && net.tmpDone.length === N ? net.tmpDone : (net.tmpDone = new Uint8Array(N));
  indeg.fill(0);
  done.fill(0);
  for (let i = 0; i < edges.length; i += 1) {
    const e = edges[i];
    if (e.active && (e.Q > Q_EPS || e.Q < -Q_EPS)) {
      e.up = e.Q > 0 ? e.a : e.b;
      e.dn = e.Q > 0 ? e.b : e.a;
      indeg[e.dn] += 1;
    } else {
      e.up = -1;
      e.dn = -1;
    }
  }
  const queue = [];
  for (let i = 0; i < N; i += 1) if (indeg[i] === 0) queue.push(i);
  let processed = 0;
  let scan = 0;
  while (processed < N) {
    let n;
    if (queue.length) n = queue.pop();
    else {
      // Closed loop: break it at the lowest-index unprocessed node.
      while (done[scan]) scan += 1;
      n = scan;
    }
    if (done[n]) continue;
    done[n] = 1;
    processed += 1;
    const node = nodes[n];
    const list = inc[n];
    if (node.tank >= 0) {
      updateTank(net, env, net.tanks[node.tank], node, dt);
    } else if (node.fixedT != null) {
      node.T = node.fixedT;
    } else {
      let sq = 0;
      let sqt = 0;
      for (let k = 0; k < list.length; k += 1) {
        const e = list[k];
        if (e.dn === n) {
          const q = e.Q < 0 ? -e.Q : e.Q;
          sq += q;
          sqt += q * outTemp(net, e, n);
        }
      }
      if (sq > 0) node.T = sqt / sq;
      else node.stale = true;
    }
    for (let k = 0; k < list.length; k += 1) {
      const e = list[k];
      if (e.up === n) {
        if (!e.virtual) advect(net, env, e, node.T, dt, e.a === n);
        else e.Tm = node.T;
        indeg[e.dn] -= 1;
        if (indeg[e.dn] === 0 && !done[e.dn]) queue.push(e.dn);
      }
    }
  }
  // Stagnant edges only exchange heat with their surroundings.
  for (let i = 0; i < edges.length; i += 1) {
    const e = edges[i];
    if (!e.virtual && e.stamp !== net.stamp) advect(net, env, e, 0, dt, true);
  }
  // Stagnant nodes show the mean of what touches them.
  for (let n = 0; n < N; n += 1) {
    const node = nodes[n];
    if (!node.stale) continue;
    node.stale = false;
    if (node.tank >= 0 || node.fixedT != null) continue;
    let s = 0;
    let c = 0;
    const list = inc[n];
    for (let k = 0; k < list.length; k += 1) {
      const e = list[k];
      if (e.virtual) {
        if (e.tank >= 0 && n === e.a) {
          s += net.tanks[e.tank].T[e.layer];
          c += 1;
        }
      } else {
        s += n === e.a ? e.cells[0] : e.cells[e.n - 1];
        c += 1;
      }
    }
    if (c) node.T = s / c;
  }
}
