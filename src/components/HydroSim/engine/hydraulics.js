// Steady-state hydraulic network solver.
//
// Every edge is a monotone pressure/flow element:
//   p_a - p_b = a*Q + b*Q|Q| - h        (h = pump head, 0 for passive parts)
// Unknowns are the node pressures; mass balance at every node is solved with a
// damped Newton iteration (the Jacobian is a weighted graph Laplacian).

import { rho, mu, frictionFactor, kvToB, G } from './physics.js';

const LEAK = 1e-14; // m3/(s Pa) through a shut check valve
const SOFT = 20; // Pa, width of the check valve opening transition
const Q_REG = 2e-6; // m3/s below which quadratic laws are linearised

function flowStd(a, b, x) {
  if (b < 1e-30) return x / a;
  const ax = x < 0 ? -x : x;
  const q = (2 * ax) / (a + Math.sqrt(a * a + 4 * b * ax));
  return x < 0 ? -q : q;
}

// Refresh the (a, b, h) coefficients of an edge from its current state.
export function updateLaw(e, dt) {
  e.active = true;
  e.lh = 0;
  e.crackPa = 0;
  const T = e.Tm;
  const r = rho(T);
  let a = 0;
  let b = 0;
  switch (e.kind) {
    case 'res':
    case 'check': {
      if (e.closed) {
        e.active = false;
        return;
      }
      const par = e.par || 1;
      const q = Math.abs(e.Q) / par;
      if (e.L > 0) {
        const A = (Math.PI * e.d * e.d) / 4;
        const m = mu(T);
        const Re = (r * (q / A) * e.d) / m;
        if (Re < 2000) a += (128 * m * e.L) / (Math.PI * e.d ** 4);
        else b += (frictionFactor(Re, e.eps / e.d) * (e.L / e.d) * r) / (2 * A * A);
      }
      if (e.K > 0) {
        const A = (Math.PI * e.dK * e.dK) / 4;
        b += (e.K * r) / (2 * A * A);
      }
      if (e.kv > 0) b += (kvToB(e.kv) * r) / 1000;
      a /= par;
      b /= par * par;
      if (e.kind === 'check') e.crackPa = e.crack || 0;
      break;
    }
    case 'pump': {
      const k = (r * G * e.h0) / (e.qmax * e.qmax);
      b = k;
      if (e.on && e.speed > 0) e.lh = r * G * e.h0 * e.speed * e.speed;
      break;
    }
    case 'cap': {
      // Expansion vessel: backward-Euler capacitor. C = dV/dp of the gas cushion.
      a = dt > 0 && e.cap > 0 ? dt / e.cap : 0;
      break;
    }
    default:
      break;
  }
  e.la = Math.max(a, b * Q_REG, 1e3);
  e.lb = b;
}

// Flow through an edge for a given pressure difference x = p_a - p_b.
// Returns Q and stores the conductance dQ/dx in e.g.
function edgeFlow(e, x) {
  if (e.kind === 'check') {
    // Forward flow starts at the cracking pressure. The opening is blended over
    // +-SOFT pascal with a C1 kernel so Newton sees a continuous derivative,
    // while a shut valve stays exactly shut.
    const y = x - e.crackPa;
    let ys = 0;
    let dys = 0;
    if (y >= SOFT) {
      ys = y;
      dys = 1;
    } else if (y > -SOFT) {
      ys = ((y + SOFT) * (y + SOFT)) / (4 * SOFT);
      dys = (y + SOFT) / (2 * SOFT);
    }
    const qf = ys > 0 ? flowStd(e.la, e.lb, ys) : 0;
    e.g = LEAK + dys / (e.la + 2 * e.lb * qf);
    return x * LEAK + qf;
  }
  const q = flowStd(e.la, e.lb, x + e.lh);
  e.g = 1 / (e.la + 2 * e.lb * (q < 0 ? -q : q));
  return q;
}

function solveDense(A, rhs, n) {
  // Gaussian elimination with partial pivoting, in place. A is row-major n*n.
  for (let k = 0; k < n; k += 1) {
    let piv = k;
    let max = Math.abs(A[k * n + k]);
    for (let i = k + 1; i < n; i += 1) {
      const v = Math.abs(A[i * n + k]);
      if (v > max) {
        max = v;
        piv = i;
      }
    }
    if (max < 1e-300) return false;
    if (piv !== k) {
      for (let j = k; j < n; j += 1) {
        const t = A[k * n + j];
        A[k * n + j] = A[piv * n + j];
        A[piv * n + j] = t;
      }
      const t = rhs[k];
      rhs[k] = rhs[piv];
      rhs[piv] = t;
    }
    const d = A[k * n + k];
    for (let i = k + 1; i < n; i += 1) {
      const f = A[i * n + k] / d;
      if (f !== 0) {
        for (let j = k + 1; j < n; j += 1) A[i * n + j] -= f * A[k * n + j];
        rhs[i] -= f * rhs[k];
      }
    }
  }
  for (let i = n - 1; i >= 0; i -= 1) {
    let s = rhs[i];
    for (let j = i + 1; j < n; j += 1) s -= A[i * n + j] * rhs[j];
    rhs[i] = s / A[i * n + i];
  }
  return true;
}

function find(parent, i) {
  let r = i;
  while (parent[r] !== r) r = parent[r];
  let c = i;
  while (parent[c] !== r) {
    const nx = parent[c];
    parent[c] = r;
    c = nx;
  }
  return r;
}

// Solve node pressures and edge flows. Mutates nodes[].p and edges[].Q.
// Returns { iterations, residual, converged, floating: [node indices pinned] }.
export function solveHydraulics(net, opts = {}) {
  const { nodes, edges } = net;
  const dt = opts.dt || 0;
  const rounds = opts.rounds || 1;
  const N = nodes.length;
  const info = { iterations: 0, residual: 0, converged: true, floating: [] };
  if (!N) return info;

  for (let round = 0; round < rounds; round += 1) {
    for (let i = 0; i < edges.length; i += 1) updateLaw(edges[i], dt);

    // Islands of hydraulically connected nodes.
    const parent = new Int32Array(N);
    for (let i = 0; i < N; i += 1) parent[i] = i;
    const deg = new Int32Array(N);
    for (let i = 0; i < edges.length; i += 1) {
      const e = edges[i];
      if (!e.active) {
        e.Q = 0;
        continue;
      }
      deg[e.a] += 1;
      deg[e.b] += 1;
      const ra = find(parent, e.a);
      const rb = find(parent, e.b);
      if (ra !== rb) parent[ra] = rb;
    }
    const hasFixed = new Uint8Array(N);
    for (let i = 0; i < N; i += 1) if (nodes[i].fixedP) hasFixed[find(parent, i)] = 1;
    const pinned = new Uint8Array(N);
    const floating = [];
    for (let i = 0; i < N; i += 1) {
      nodes[i].island = find(parent, i);
      if (deg[i] > 0 && parent[i] === i && !hasFixed[i]) {
        pinned[i] = 1;
        floating.push(i);
      }
    }
    info.floating = floating;

    const idx = new Int32Array(N).fill(-1);
    let n = 0;
    for (let i = 0; i < N; i += 1) {
      if (deg[i] > 0 && !nodes[i].fixedP && !pinned[i]) {
        idx[i] = n;
        n += 1;
      }
    }
    const p = new Float64Array(N);
    for (let i = 0; i < N; i += 1) p[i] = nodes[i].p;

    const F = new Float64Array(n);
    const J = new Float64Array(n * n);
    const trial = new Float64Array(N);

    const residual = (pp, assemble) => {
      F.fill(0);
      if (assemble) J.fill(0);
      let qmax = 0;
      for (let i = 0; i < edges.length; i += 1) {
        const e = edges[i];
        if (!e.active) continue;
        const q = edgeFlow(e, pp[e.a] - pp[e.b]);
        e.Qt = q;
        const aq = q < 0 ? -q : q;
        if (aq > qmax) qmax = aq;
        const ia = idx[e.a];
        const ib = idx[e.b];
        if (ia >= 0) F[ia] += q;
        if (ib >= 0) F[ib] -= q;
        if (assemble) {
          const { g } = e;
          if (ia >= 0) {
            J[ia * n + ia] += g;
            if (ib >= 0) J[ia * n + ib] -= g;
          }
          if (ib >= 0) {
            J[ib * n + ib] += g;
            if (ia >= 0) J[ib * n + ia] -= g;
          }
        }
      }
      let s = 0;
      let m = 0;
      for (let i = 0; i < n; i += 1) {
        s += F[i] * F[i];
        const af = F[i] < 0 ? -F[i] : F[i];
        if (af > m) m = af;
      }
      return { norm2: s, max: m, qmax };
    };

    let res = residual(p, true);
    let it = 0;
    const maxIt = opts.maxIt || 80;
    while (it < maxIt) {
      const tol = 1e-10 + 1e-7 * res.qmax;
      if (res.max < tol || n === 0) break;
      const d = Float64Array.from(F);
      const A = Float64Array.from(J);
      if (!solveDense(A, d, n)) break;
      // Backtracking line search. A full Newton step on a square-root-like
      // element can land on the mirror image of the current point (same
      // residual, opposite sign), so a step that fails to at least halve the
      // residual is compared against shorter ones and the best is taken.
      let lambda = 1;
      let next = null;
      let bestLambda = 0;
      for (let ls = 0; ls < 24; ls += 1) {
        for (let i = 0; i < N; i += 1) trial[i] = idx[i] >= 0 ? p[i] - lambda * d[idx[i]] : p[i];
        const r2 = residual(trial, false);
        if (r2.max < tol) {
          next = r2;
          bestLambda = lambda;
          break;
        }
        const improves = r2.norm2 < res.norm2 * (1 - 1e-4 * lambda);
        if (improves && (!next || r2.norm2 < next.norm2)) {
          next = r2;
          bestLambda = lambda;
        } else if (next) break; // shorter steps stopped helping
        if (next && next.norm2 < 0.25 * res.norm2) break;
        lambda *= 0.5;
      }
      if (next) for (let i = 0; i < N; i += 1) trial[i] = idx[i] >= 0 ? p[i] - bestLambda * d[idx[i]] : p[i];
      if (!next) {
        residual(p, false);
        break;
      }
      p.set(trial);
      res = residual(p, true);
      it += 1;
    }
    info.iterations += it;
    info.residual = res.max;
    info.converged = res.max < 1e-8 + 1e-5 * res.qmax;
    for (let i = 0; i < N; i += 1) if (deg[i] > 0) nodes[i].p = p[i];
    for (let i = 0; i < edges.length; i += 1) {
      const e = edges[i];
      if (e.active) e.Q = e.Qt;
    }
    // Dead-end nodes without any open connection keep their last pressure.
  }
  return info;
}
