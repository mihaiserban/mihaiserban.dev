import { describe, it } from 'node:test';
import assert from 'node:assert';
import { createSimulator } from './simulator.js';
import { makeTemplate, TEMPLATES } from './templates.js';
import { rho, CP, mu, frictionFactor } from './physics.js';
import { TYPES, paramsOf, portsOf } from './catalog.js';

const comp = (id, type, p = {}) => ({ id, type, x: 0, y: 0, rot: 0, name: '', p });
let pn = 0;
const pipe = (from, to, o = {}) => {
  const [fc, fp] = from.split('.');
  const [tc, tp] = to.split('.');
  pn += 1;
  return { id: `t${pn}`, from: { c: fc, p: fp }, to: { c: tc, p: tp }, mat: 'pex', size: '40x3.5', len: 0.05, ins: 100, elbows: 0, env: 'tech', ...o };
};
const env = { tOut: 0, tTech: 18, building: { mode: 'fixed', tRoom: 20 } };
const setP = (model, id, patch) => ({
  ...model,
  comps: model.comps.map((c) => (c.id === id ? { ...c, p: { ...c.p, ...patch } } : c)),
});
const netFlowErrors = (sim) => {
  const { nodes, edges } = sim.net;
  const F = new Float64Array(nodes.length);
  edges.forEach((e) => {
    if (!e.active) return;
    F[e.a] += e.Q;
    F[e.b] -= e.Q;
  });
  let worst = 0;
  nodes.forEach((n, i) => {
    if (!n.fixedP) worst = Math.max(worst, Math.abs(F[i]));
  });
  return worst;
};

describe('physics', () => {
  it('water properties match reference values', () => {
    assert.ok(Math.abs(rho(20) - 998.2) < 0.2);
    assert.ok(Math.abs(rho(60) - 983.2) < 0.3);
    assert.ok(Math.abs(mu(20) - 1.002e-3) < 2e-5);
  });
  it('friction factor is continuous and sane', () => {
    assert.ok(Math.abs(frictionFactor(1000, 0) - 0.064) < 1e-9);
    const f = frictionFactor(1e5, 0);
    assert.ok(f > 0.017 && f < 0.019, `smooth pipe f(1e5)=${f}`);
    assert.ok(Math.abs(frictionFactor(1999.9, 1e-4) - frictionFactor(2000.1, 1e-4)) < 1e-4);
  });
});

describe('catalogue', () => {
  it('every type builds, has ports and resolves its parameters', () => {
    Object.keys(TYPES).forEach((type) => {
      const c = comp('x', type);
      const p = paramsOf(c);
      Object.keys(p).forEach((k) => assert.notStrictEqual(p[k], undefined, `${type}.${k}`));
      assert.ok(portsOf(c).length >= 1, type);
      const sim = createSimulator({ comps: [c], pipes: [], env });
      sim.advance(10, 1);
      const rt = sim.net.rts.x;
      if (rt.def.read) rt.def.read(rt, sim).forEach(([l, v]) => assert.ok(l && v !== undefined, type));
      if (rt.def.badge) rt.def.badge(rt, sim);
    });
  });
});

describe('hydraulics', () => {
  it('pump against a known resistance lands on the analytic duty point', () => {
    const model = {
      comps: [comp('p', 'pump', { h0: 6, qmax: 3.4 }), comp('v', 'valve_bal', { kv: 2 })],
      pipes: [pipe('p.b', 'v.a'), pipe('v.b', 'p.a')],
      env,
    };
    const sim = createSimulator(model);
    const r = rho(18);
    const h = r * 9.80665 * 6;
    const expected = Math.sqrt(h / (h / 3.4 ** 2 + (1e5 / 4) * (r / 1000)));
    const got = Math.abs(sim.net.rts.p.edges.main.Q) * 3600;
    assert.ok(Math.abs(got - expected) / expected < 0.01, `got ${got}, expected ${expected}`);
    assert.strictEqual(sim.info.converged, true);
  });

  it('long pipe pressure drop follows Darcy-Weisbach', () => {
    const model = {
      comps: [comp('m', 'mains', { pBar: 1 }), comp('t', 'tap', { open: 100, kv: 5 })],
      pipes: [pipe('m.out', 't.in', { mat: 'pex', size: '20x2', len: 30 })],
      env,
    };
    const sim = createSimulator(model);
    const e = sim.net.pipeEdges[model.pipes[0].id];
    const q = Math.abs(e.Q);
    const d = 0.016;
    const A = (Math.PI * d * d) / 4;
    const v = q / A;
    const Re = (rho(18) * v * d) / mu(18);
    const dp = frictionFactor(Re, 7e-6 / d) * (30 / d) * rho(18) * v * v * 0.5;
    const got = sim.net.nodes[e.a].p - sim.net.nodes[e.b].p;
    assert.ok(Re > 4000);
    assert.ok(Math.abs(got - dp) / dp < 0.01, `dp ${got} vs ${dp}`);
  });

  it('conserves mass at every node of the house template', () => {
    const sim = createSimulator(makeTemplate('mine'));
    sim.advance(120, 2);
    assert.ok(netFlowErrors(sim) < 1e-8);
    assert.strictEqual(sim.info.converged, true);
  });

  it('splits flow evenly between identical parallel branches', () => {
    const sim = createSimulator(makeTemplate('mine'));
    const q1 = sim.net.rts.ufh1.edges.main.Q;
    const q2 = sim.net.rts.ufh2.edges.main.Q;
    assert.ok(q1 > 1e-4 && Math.abs(q1 - q2) / q1 < 0.03, `${q1} vs ${q2}`);
  });

  it('check valve blocks reverse flow and passes forward flow', () => {
    const mk = (rev) => ({
      comps: [comp('m', 'mains'), comp('c', 'check'), comp('t', 'tap', { open: 100 })],
      pipes: rev
        ? [pipe('m.out', 'c.b'), pipe('c.a', 't.in')]
        : [pipe('m.out', 'c.a'), pipe('c.b', 't.in')],
      env,
    });
    const fwd = createSimulator(mk(false));
    const rev = createSimulator(mk(true));
    assert.ok(Math.abs(fwd.net.rts.t.edges.main.Q) * 60000 > 5);
    assert.ok(Math.abs(rev.net.rts.t.edges.main.Q) * 60000 < 0.001);
  });

  it('swing check valve blocks reverse flow and opens with less pressure than a spring one', () => {
    const mk = (type, rev) => ({
      comps: [comp('m', 'mains', { pBar: 0.02 }), comp('c', type), comp('t', 'tap', { open: 100, kv: 5 })],
      pipes: rev ? [pipe('m.out', 'c.b'), pipe('c.a', 't.in')] : [pipe('m.out', 'c.a'), pipe('c.b', 't.in')],
      env,
    });
    const flow = (type, rev) => Math.abs(createSimulator(mk(type, rev)).net.rts.t.edges.main.Q) * 60000;
    assert.ok(flow('check_swing', true) < 0.001);
    // 2 kPa of supply: exactly the spring valve's cracking pressure, well above the flap's
    assert.ok(flow('check_swing', false) > 5 * Math.max(0.01, flow('check', false)), `${flow('check_swing', false)} vs ${flow('check', false)}`);
  });

  it('gauges read the pressure and temperature of the line they sit in', () => {
    const model = {
      comps: [comp('m', 'mains', { pBar: 2.5, tC: 12 }), comp('g', 'thermomanometer'), comp('mn', 'manometer'), comp('t', 'tap', { open: 0 }), comp('av', 'airvent'), comp('te', 'tee')],
      pipes: [pipe('m.out', 'g.a'), pipe('g.b', 'mn.a'), pipe('mn.b', 'te.a'), pipe('te.b', 't.in'), pipe('te.c', 'av.in')],
      env,
    };
    const sim = createSimulator(model);
    sim.advance(5, 1);
    assert.ok(Math.abs(sim.net.rts.g.st.pBar - 2.5) < 0.01);
    assert.ok(Math.abs(sim.net.rts.mn.st.pBar - 2.5) < 0.01);
    assert.ok(Math.abs(sim.net.rts.av.st.pBar - 2.5) < 0.01);
    assert.strictEqual(sim.net.rts.av.st.on, true);
    assert.ok(!sim.warnings.some((w) => w.comp === 'av'));
  });

  it('a shut ball valve stops the circuit and the pump warns', () => {
    const model = {
      comps: [comp('p', 'pump'), comp('v', 'valve_ball', { open: 0 })],
      pipes: [pipe('p.b', 'v.a'), pipe('v.b', 'p.a')],
      env,
    };
    const sim = createSimulator(model);
    sim.advance(4, 1);
    assert.ok(Math.abs(sim.net.rts.p.edges.main.Q) < 1e-9);
    assert.ok(sim.warnings.some((w) => w.comp === 'p'));
  });

  it('constant-pressure pump holds its head setpoint', () => {
    const model = {
      comps: [comp('p', 'pump', { h0: 6, qmax: 3.4, mode: 'cp', hset: 3 }), comp('v', 'valve_bal', { kv: 2 })],
      pipes: [pipe('p.b', 'v.a'), pipe('v.b', 'p.a')],
      env,
    };
    const sim = createSimulator(model);
    sim.advance(30, 1);
    const e = sim.net.rts.p.edges.main;
    const head = (sim.net.nodes[e.b].p - sim.net.nodes[e.a].p) / (rho(18) * 9.80665);
    assert.ok(Math.abs(head - 3) < 0.05, `head ${head}`);
  });
});

describe('thermal', () => {
  it('conserves energy in a heated closed loop', () => {
    const model = {
      comps: [comp('p', 'pump'), comp('h', 'heater', { pMaxKW: 3, tSet: 80 }), comp('b', 'buffer', { vol: 100, tInit: 18, uaLoss: 0 })],
      pipes: [pipe('p.b', 'h.a', { len: 5 }), pipe('h.b', 'b.tl', { len: 5 }), pipe('b.bl', 'p.a', { len: 5 })],
      env,
    };
    const sim = createSimulator(model);
    const energy = () => {
      let E = 0;
      sim.net.edges.forEach((e) => {
        if (!e.virtual) for (let i = 0; i < e.n; i += 1) E += rho(e.cells[i]) * CP * (e.V / e.n) * e.cells[i];
      });
      sim.net.tanks.forEach((tk) => {
        for (let k = 0; k < tk.n; k += 1) E += rho(tk.T[k]) * CP * (tk.V / tk.n) * tk.T[k];
      });
      return E;
    };
    const E0 = energy();
    let input = 0;
    let loss = 0;
    for (let i = 0; i < 1800; i += 1) {
      sim.step(1);
      input += sim.net.rts.h.st.P;
      loss += sim.net.acc.pipeLoss + sim.net.acc.tankLoss;
    }
    const dE = energy() - E0;
    assert.ok(input > 4e6);
    assert.ok(Math.abs(dE - (input - loss)) / input < 0.02, `stored ${dE}, in ${input}, loss ${loss}`);
  });

  it('cylinder stays stratified while hot water is drawn', () => {
    const model = {
      comps: [comp('m', 'mains'), comp('b', 'boiler', { vol: 200, tInit: 50, heatOn: false }), comp('t', 'tap', { open: 100, kv: 0.4 })],
      pipes: [pipe('m.out', 'b.cold'), pipe('b.hot', 't.in')],
      env,
    };
    const sim = createSimulator(model);
    let drawn = 0;
    while (drawn < 0.1) {
      sim.step(1);
      drawn += Math.abs(sim.net.rts.t.edges.main.Q);
    }
    const { T } = sim.net.rts.b.tank;
    assert.ok(T[T.length - 1] > 48.5, `top ${T[T.length - 1]}`);
    assert.ok(T[0] < 13, `bottom ${T[0]}`);
    for (let k = 1; k < T.length; k += 1) assert.ok(T[k] >= T[k - 1] - 1e-9);
  });

  it('cylinder heater warms the water at the expected rate', () => {
    const model = { comps: [comp('b', 'boiler', { vol: 200, tInit: 20, heaterKW: 2, tSet: 60, uaLoss: 0 })], pipes: [], env };
    const sim = createSimulator(model);
    sim.advance(3600, 2);
    const { T } = sim.net.rts.b.tank;
    const mean = T.reduce((a, b) => a + b, 0) / T.length;
    const expected = 20 + (2000 * 3600) / (rho(24) * 0.2 * CP);
    assert.ok(Math.abs(mean - expected) < 0.3, `mean ${mean} vs ${expected}`);
  });

  it('thermostatic mixing valve delivers its setpoint at the tap', () => {
    let model = makeTemplate('mine');
    const sim = createSimulator(model);
    model = setP(model, 'tap2', { open: 60 });
    sim.setModel(model);
    sim.advance(240, 1);
    const t = sim.net.rts.tap2.edges.main.cells[0];
    assert.ok(Math.abs(t - 45) < 1.5, `tap at ${t}`);
    assert.ok(sim.net.rts.tap2.edges.main.Q * 60000 > 3);
  });

  it('expansion vessel pressure rises as the heating water warms up', () => {
    const sim = createSimulator(makeTemplate('mine'));
    const node = () => sim.net.nodes[sim.net.rts.ev.edges.main.a].p;
    const p0 = node();
    sim.advance(3 * 3600, 2);
    assert.ok(node() > p0 + 2000, `${p0} -> ${node()}`);
    assert.ok(node() < 2.5e5);
  });
});

describe('house template', () => {
  it('templates never reuse a part id (ids name the hydraulic nodes)', () => {
    TEMPLATES.forEach((t) => {
      const ids = makeTemplate(t.id).comps.map((c) => c.id);
      assert.strictEqual(new Set(ids).size, ids.length, t.id);
    });
  });

  it('as first plumbed: recirculation is blocked while no tap is open', () => {
    const sim = createSimulator(makeTemplate('mine-asbuilt'));
    sim.advance(1800, 2);
    assert.ok(Math.abs(sim.net.rts.pr.edges.main.Q) * 60000 < 0.1);
    assert.ok(sim.warnings.some((w) => w.comp === 'pr'));
    assert.ok(sim.net.rts.mx.edges.mix.cells[0] < 25);
  });

  it('recirculation through the ESBE valve: the loop holds the set temperature with no draw', () => {
    const sim = createSimulator(makeTemplate('mine'));
    sim.advance(1800, 2);
    const r = sim.net.rts;
    const lpm = (e) => e.Q * 60000;
    assert.ok(lpm(r.pr.edges.main) > 1, `pump ${lpm(r.pr.edges.main)}`);
    assert.ok(Math.abs(r.mx.edges.mix.cells[0] - 45) < 1, `mix ${r.mx.edges.mix.cells[0]}`);
    assert.ok(r.pr.edges.main.Tm > 38, `return ${r.pr.edges.main.Tm}`);
    // the return splits between the valve's cold port and the bridge to the cylinder
    assert.ok(lpm(r.mx.edges.cold) > 0.2 && Math.abs(lpm(r.vb.edges.main)) > 0.2);
    assert.ok(Math.abs(lpm(r.pr.edges.main) - lpm(r.mx.edges.cold) - Math.abs(lpm(r.vb.edges.main))) < 0.02);
    // nothing is drawn from, or pushed back into, the mains; both check valves stay shut
    assert.ok(Math.abs(lpm(r.m.edges.main)) < 0.05, `mains ${lpm(r.m.edges.main)}`);
    assert.ok(!sim.warnings.some((w) => ['pr', 'svd', 'evd', 'sv'].includes(w.comp)), JSON.stringify(sim.warnings));
  });

  it('recirculation through the ESBE valve: a draw is not throttled by the bridge valve', () => {
    let model = setP(makeTemplate('mine'), 'tap2', { open: 100 });
    const open = createSimulator(model);
    open.advance(120, 1);
    model = setP(model, 'vb', { kv: 0.1 });
    const pinched = createSimulator(model);
    pinched.advance(120, 1);
    const q = (s) => s.net.rts.tap2.edges.main.Q * 60000;
    assert.ok(q(open) > 8, `draw ${q(open)}`);
    assert.ok(Math.abs(q(open) - q(pinched)) / q(open) < 0.05, `${q(open)} vs ${q(pinched)}`);
    assert.ok(Math.abs(open.net.rts.tap2.edges.main.cells[0] - 45) < 1.5);
  });

  it('heat pump reaches a plausible duty with both floor zones', () => {
    const sim = createSimulator(makeTemplate('mine'));
    sim.advance(6 * 3600, 2);
    const hp = sim.net.rts.hp;
    assert.ok(hp.st.P > 3000 && hp.st.P <= 14000);
    assert.ok(hp.st.cop > 2 && hp.st.cop < 6);
    const flow = Math.abs(hp.edges.main.Q) * 3600;
    assert.ok(flow > 1.2 && flow < 4, `flow ${flow}`);
    assert.ok(sim.net.building.T > 18 && sim.net.building.T < 24);
  });

  it('DHW priority example switches the 3-way valve and heats the cylinder', () => {
    const sim = createSimulator(makeTemplate('hp-dhw'));
    sim.advance(600, 2);
    assert.strictEqual(sim.net.rts.hp.st.dhw, true);
    assert.ok(sim.net.rts.dv.st.pos > 0.95);
    sim.advance(3000, 2);
    assert.strictEqual(sim.net.rts.hp.st.dhw, false);
    assert.ok(sim.net.rts.tc.tank.T[5] >= 47);
    assert.ok(sim.net.rts.dv.st.pos < 0.05);
  });
});
