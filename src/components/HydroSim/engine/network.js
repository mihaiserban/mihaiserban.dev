// Compiles the editable model (components + pipes) into a flat hydraulic /
// thermal network, carrying simulation state over from the previous network.

import { TYPES, paramsOf, portsOf } from './catalog.js';
import { pipeDims, pipeUaPerM, BAR } from './physics.js';

export const DEFAULT_ENV = {
  tOut: -5,
  tTech: 18,
  pStatic: 1.5,
  building: { mode: 'dynamic', tRoom: 20, hLoss: 180, capMJ: 60, gains: 400 },
};

export function normalizeEnv(env = {}) {
  return {
    ...DEFAULT_ENV,
    ...env,
    building: { ...DEFAULT_ENV.building, ...(env.building || {}) },
  };
}

export function createStore() {
  return { nodes: new Map(), edges: new Map(), comps: new Map(), building: null };
}

// Copy the live state of a network back into the store before rebuilding.
export function saveState(net, store) {
  if (!net) return;
  net.nodes.forEach((n) => store.nodes.set(n.key, { p: n.p, T: n.T }));
  net.edges.forEach((e) => store.edges.set(e.key, { Q: e.Q, cells: e.cells, Tm: e.Tm }));
  store.building = net.building;
}

const ELBOW_K = 1.0;

function resample(old, n, T0) {
  const c = new Float64Array(n);
  if (!old || !old.length) return c.fill(T0);
  if (old.length === n) return old;
  for (let i = 0; i < n; i += 1) c[i] = old[Math.min(old.length - 1, Math.floor(((i + 0.5) / n) * old.length))];
  return c;
}

export function buildNetwork(model, store, env) {
  const net = {
    nodes: [],
    edges: [],
    tanks: [],
    rts: {},
    rtList: [],
    pipeEdges: {},
    inc: [],
    building: store.building || { T: env.building.tRoom },
    acc: { toRoom: 0, pipeLoss: 0, tankLoss: 0 },
    stamp: 0,
  };
  const nodeIdx = new Map();

  const addNode = (key, o = {}) => {
    if (nodeIdx.has(key)) return nodeIdx.get(key);
    const saved = store.nodes.get(key);
    const n = {
      key,
      p: o.fixedP ? o.p : saved ? saved.p : env.pStatic * BAR,
      T: o.fixedT != null ? o.fixedT : saved ? saved.T : (o.T ?? env.tTech),
      fixedP: !!o.fixedP,
      fixedT: o.fixedT != null ? o.fixedT : null,
      tank: o.tank != null ? o.tank : -1,
      island: -1,
      stale: false,
    };
    nodeIdx.set(key, net.nodes.length);
    net.nodes.push(n);
    return net.nodes.length - 1;
  };

  const addEdge = (key, a, b, spec) => {
    const saved = store.edges.get(key);
    const T0 = spec.T0 ?? env.tTech;
    const e = {
      key,
      a,
      b,
      kind: 'res',
      Q: saved ? saved.Q : 0,
      active: true,
      closed: false,
      L: 0,
      d: 0.02,
      eps: 7e-6,
      K: 0,
      dK: 0.025,
      kv: 0,
      par: 1,
      crack: 0,
      h0: 0,
      qmax: 1,
      speed: 0,
      on: false,
      cap: 0,
      virtual: false,
      tank: -1,
      layer: 0,
      V: 1e-5,
      n: 1,
      cells: null,
      Tm: saved && saved.Tm != null ? saved.Tm : T0,
      sink: null,
      uaCell: 0,
      power: 0,
      la: 1e3,
      lb: 0,
      lh: 0,
      crackPa: 0,
      g: 0,
      Qt: 0,
      stamp: 0,
      up: -1,
      dn: -1,
      m: null,
      ...spec,
    };
    if (!e.virtual) {
      e.cells = resample(saved && saved.cells, e.n, T0);
      let s = 0;
      for (let i = 0; i < e.n; i += 1) s += e.cells[i];
      e.Tm = s / e.n;
    }
    net.edges.push(e);
    return e;
  };

  (model.comps || []).forEach((comp) => {
    const d = TYPES[comp.type];
    if (!d) return;
    const p = paramsOf(comp);
    let st = store.comps.get(comp.id);
    if (!st) {
      st = d.init ? d.init(p, env) : {};
      store.comps.set(comp.id, st);
    }
    const rt = { comp, def: d, p, st, edges: {}, nodes: {}, tank: null, portNodes: {} };
    const B = {
      net,
      env,
      port: (id) => {
        const i = addNode(`${comp.id}:${id}`);
        rt.portNodes[id] = i;
        return i;
      },
      node: (name, o) => addNode(`${comp.id}:${name}`, o),
      edge: (name, a, b, spec) => {
        const e = addEdge(`${comp.id}:${name}`, a, b, spec);
        e.owner = comp.id;
        if (!rt.edges[name]) rt.edges[name] = e;
        return e;
      },
      tank: (tk) => {
        net.tanks.push(tk);
        return net.tanks.length - 1;
      },
    };
    // Make sure every declared port has a node, even if the model leaves it unused.
    portsOf(comp).forEach((pt) => B.port(pt.id));
    d.build(B, p, rt);
    net.rts[comp.id] = rt;
    net.rtList.push(rt);
  });

  (model.pipes || []).forEach((pipe) => {
    const a = nodeIdx.get(`${pipe.from.c}:${pipe.from.p}`);
    const b = nodeIdx.get(`${pipe.to.c}:${pipe.to.p}`);
    if (a == null || b == null) return;
    const dim = pipeDims(pipe);
    const len = Math.max(0.05, Number(pipe.len) || 1);
    const A = (Math.PI * dim.d * dim.d) / 4;
    const n = Math.max(1, Math.min(12, Math.round(len / 1.5)));
    const e = addEdge(`P:${pipe.id}`, a, b, {
      kind: 'res',
      L: len,
      d: dim.d,
      eps: dim.eps,
      K: (Number(pipe.elbows) || 0) * ELBOW_K,
      dK: dim.d,
      V: A * len,
      n,
      sink: { kind: pipe.env === 'out' ? 'out' : pipe.env === 'room' ? 'room' : 'tech' },
      uaCell: (pipeUaPerM(dim.od, Number(pipe.ins) || 0) * len) / n,
    });
    e.pipe = pipe.id;
    e.area = A;
    net.pipeEdges[pipe.id] = e;
  });

  net.inc = net.nodes.map(() => []);
  net.edges.forEach((e) => {
    net.inc[e.a].push(e);
    if (e.b !== e.a) net.inc[e.b].push(e);
  });
  return net;
}
