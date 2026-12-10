// Component catalogue: geometry (ports), editable parameters, hydraulic and
// thermal model, control logic and live read-outs for every part type.

import { DN_D, rho, CP, clamp, ATM, BAR } from './physics.js';

export const L = (ro, en) => ({ ro, en });

const DN_OPTS = [15, 20, 25, 32, 40].map((v) => ({ v, l: L(`DN${v}`, `DN${v}`) }));
const pDn = (def = 25) => ({
  k: 'dn',
  t: 's',
  def,
  opts: DN_OPTS,
  l: L('Diametru nominal', 'Nominal size'),
});

// Typical Kvs values by size. Generic figures, not taken from a specific data sheet.
const KV = {
  ball: { 15: 16, 20: 30, 25: 45, 32: 75, 40: 110 },
  zone: { 15: 3.5, 20: 6, 25: 9, 32: 13, 40: 18 },
  check: { 15: 4, 20: 7.5, 25: 12, 32: 19, 40: 28 },
  swing: { 15: 6, 20: 11, 25: 18, 32: 28, 40: 42 },
  filterY: { 15: 3.5, 20: 6.5, 25: 10.5, 32: 16, 40: 24 },
  mag: { 15: 5, 20: 8, 25: 12, 32: 20, 40: 28 },
  airsep: { 15: 6, 20: 10, 25: 16, 32: 25, 40: 36 },
  open: { 15: 8, 20: 15, 25: 25, 32: 40, 40: 60 },
  div: { 15: 2.5, 20: 6.3, 25: 10, 32: 16, 40: 25 },
};
const autoKv = (tab) => (p) => KV[tab][p.dn] ?? KV[tab][25];
const pKv = (tab) => ({
  k: 'kv',
  t: 'n',
  u: 'm³/h',
  def: null,
  auto: autoKv(tab),
  min: 0.05,
  max: 500,
  step: 0.1,
  l: L('Kvs', 'Kvs'),
  typical: true,
});

const bodyVol = (dn, len = 0.08) => ((Math.PI * DN_D[dn] ** 2) / 4) * len;

// ---- formatting helpers for read-outs --------------------------------------
export const fmt = {
  lpm: (q) => `${(Math.abs(q) * 60000).toFixed(Math.abs(q) * 60000 < 10 ? 2 : 1)} L/min`,
  m3h: (q) => `${(Math.abs(q) * 3600).toFixed(2)} m³/h`,
  bar: (p) => `${(p / BAR).toFixed(2)} bar`,
  kpa: (p) => `${(p / 1000).toFixed(1)} kPa`,
  t: (t) => `${t.toFixed(1)} °C`,
  kw: (w) => `${(w / 1000).toFixed(2)} kW`,
  w: (w) => `${w.toFixed(0)} W`,
  pct: (x) => `${(x * 100).toFixed(0)} %`,
};

const flowRows = (rt, sim, e = rt.edges.main) => {
  const { nodes } = sim.net;
  return [
    [L('Debit', 'Flow'), `${fmt.lpm(e.Q)} · ${fmt.m3h(e.Q)}`],
    [L('Cădere de presiune', 'Pressure drop'), fmt.kpa(Math.abs(nodes[e.a].p - nodes[e.b].p))],
    [L('Temperatură', 'Temperature'), fmt.t(e.Tm)],
  ];
};

const edgeIn = (sim, e) => sim.net.nodes[e.Q >= 0 ? e.a : e.b];
const edgeOutT = (e) => (e.Q >= 0 ? e.cells[e.n - 1] : e.cells[0]);

// ---- generic two-port part -------------------------------------------------
const P2 = [
  { id: 'a', x: -20, y: 0, dir: 'W' },
  { id: 'b', x: 20, y: 0, dir: 'E' },
];

function inline(B, p, spec = {}) {
  return B.edge('main', B.port('a'), B.port('b'), {
    kind: 'res',
    kv: p.kv,
    V: bodyVol(p.dn || 25),
    dK: DN_D[p.dn || 25],
    ...spec,
  });
}

// ---- tanks -----------------------------------------------------------------
function makeTank(B, p, rt, ports, extra = {}) {
  const V = Math.max(1, p.vol) / 1000;
  const N = p.vol >= 100 ? 10 : 6;
  const st = rt.st;
  if (!st.T || st.T.length !== N) {
    const old = st.T;
    st.T = new Float64Array(N);
    for (let i = 0; i < N; i += 1) {
      st.T[i] = old ? old[Math.min(old.length - 1, Math.floor((i / N) * old.length))] : p.tInit;
    }
  }
  const D = ((4 * V) / (Math.PI * 2.8)) ** (1 / 3);
  const A = (Math.PI * D * D) / 4;
  const tk = {
    n: N,
    V,
    T: st.T,
    ports: [],
    heaterLayer: Math.max(0, Math.floor(0.1 * N)),
    sensorLayer: Math.floor(0.35 * N),
    heaterW: 0,
    uaLoss: p.uaLoss ?? 1.5,
    uaLayer: (1.5 * A) / ((2.8 * D) / N),
    coilIn: new Float64Array(N),
    src: new Float64Array(N),
    hin: new Float64Array(N),
    qout: new Float64Array(N),
    F: new Float64Array(N),
    dT: new Float64Array(N),
    ...extra,
  };
  const ti = B.tank(tk);
  const tn = B.node('#tank', { tank: ti, T: st.T[N - 1] });
  ports.forEach((pt) => {
    const layer = clamp(Math.floor(pt.h * N), 0, N - 1);
    const e = B.edge(`p_${pt.id}`, B.port(pt.id), tn, {
      kind: 'res',
      kv: 25,
      virtual: true,
      tank: ti,
      layer,
    });
    tk.ports.push({ edge: e, layer, id: pt.id });
  });
  rt.tank = tk;
  return tk;
}

function tankThermostat(rt) {
  const { p, st, tank } = rt;
  if (!p.heaterKW) {
    tank.heaterW = 0;
    st.heatOn = false;
    return;
  }
  const ts = tank.T[tank.sensorLayer];
  if (!p.heatOn) st.heatOn = false;
  else if (ts < p.tSet - p.hyst) st.heatOn = true;
  else if (ts >= p.tSet) st.heatOn = false;
  tank.heaterW = st.heatOn ? p.heaterKW * 1000 : 0;
}

const tankRows = (rt) => {
  const { tank, st, p } = rt;
  const N = tank.n;
  const rows = [
    [L('Temperatură sus', 'Top temperature'), fmt.t(tank.T[N - 1])],
    [L('Temperatură mijloc', 'Middle temperature'), fmt.t(tank.T[N >> 1])],
    [L('Temperatură jos', 'Bottom temperature'), fmt.t(tank.T[0])],
  ];
  if (p.heaterKW) {
    rows.push([
      L('Încălzire', 'Heating'),
      st.heatOn ? `ON · ${fmt.kw(tank.heaterW)}` : 'OFF',
    ]);
    if (st.heatOn && p.cop > 1) {
      rows.push([L('Consum electric', 'Electric input'), fmt.kw(tank.heaterW / p.cop)]);
    }
  }
  return rows;
};

const tankParams = (vol, tInit, heaterKW) => [
  { k: 'vol', t: 'n', u: 'L', def: vol, min: 5, max: 5000, step: 5, l: L('Volum', 'Volume') },
  {
    k: 'tInit',
    adv: true,
    t: 'n',
    u: '°C',
    def: tInit,
    min: 5,
    max: 90,
    step: 1,
    l: L('Temperatură inițială', 'Initial temperature'),
  },
  {
    k: 'uaLoss',
    adv: true,
    t: 'n',
    u: 'W/K',
    def: 1.5,
    min: 0,
    max: 20,
    step: 0.1,
    l: L('Pierderi staționare', 'Standing loss'),
    typical: true,
  },
  {
    k: 'heaterKW',
    t: 'n',
    u: 'kW',
    def: heaterKW,
    min: 0,
    max: 30,
    step: 0.1,
    l: L('Putere termică încălzire', 'Heating power (thermal)'),
  },
  { k: 'heatOn', t: 'b', def: true, l: L('Încălzire pornită', 'Heating enabled') },
  { k: 'tSet', t: 'n', u: '°C', def: 50, min: 20, max: 85, step: 1, l: L('Setpoint', 'Setpoint') },
  { k: 'hyst', t: 'n', u: 'K', def: 5, min: 1, max: 20, step: 1, l: L('Histerezis', 'Hysteresis') },
  {
    k: 'cop',
    adv: true,
    t: 'n',
    u: '',
    def: 1,
    min: 1,
    max: 6,
    step: 0.1,
    l: L('COP (1 = rezistență electrică)', 'COP (1 = electric element)'),
  },
];

// ---- the catalogue ---------------------------------------------------------
export const CATEGORIES = [
  { id: 'src', l: L('Surse de căldură', 'Heat sources') },
  { id: 'tank', l: L('Boilere și acumulare', 'Cylinders & storage') },
  { id: 'pump', l: L('Pompe', 'Pumps') },
  { id: 'valve', l: L('Robineți și vane', 'Valves') },
  { id: 'filter', l: L('Filtre și protecție', 'Filters & protection') },
  { id: 'fit', l: L('Fitinguri', 'Fittings') },
  { id: 'load', l: L('Consumatori', 'Loads') },
  { id: 'bound', l: L('Alimentare și instrumente', 'Supply & instruments') },
];

export const TYPES = {};
const def = (d) => {
  TYPES[d.type] = d;
};

// ---------------------------------------------------------------- heat pump
def({
  type: 'hp',
  cat: 'src',
  name: L('Pompă de căldură monobloc', 'Monobloc heat pump'),
  short: L('PC', 'HP'),
  w: 120,
  h: 80,
  ports: [
    { id: 'sup', x: 60, y: -20, dir: 'E', l: L('Tur', 'Flow') },
    { id: 'ret', x: 60, y: 20, dir: 'E', l: L('Retur', 'Return') },
  ],
  params: [
    { k: 'on', t: 'b', def: true, l: L('Pornită', 'Enabled') },
    { k: 'pMax', t: 'n', u: 'kW', def: 14, min: 1, max: 60, step: 0.5, l: L('Putere maximă (A7)', 'Max output (A7)') },
    { k: 'pMin', t: 'n', u: 'kW', def: 4.5, min: 0.5, max: 30, step: 0.1, l: L('Putere minimă (modulare)', 'Min output (modulation)') },
    {
      k: 'setMode',
      t: 's',
      def: 'curve',
      opts: [
        { v: 'fixed', l: L('Tur fix', 'Fixed flow temp') },
        { v: 'curve', l: L('Curbă climatică', 'Weather curve') },
      ],
      l: L('Reglaj tur', 'Flow temp control'),
    },
    { k: 'tSet', t: 'n', u: '°C', def: 30, min: 15, max: 65, step: 0.5, l: L('Temperatură tur', 'Flow setpoint'), show: (p) => p.setMode === 'fixed' },
    { k: 'cAo', t: 'n', u: '°C', def: -15, min: -30, max: 10, step: 1, l: L('Curbă: exterior rece', 'Curve: cold outdoor'), show: (p) => p.setMode === 'curve' },
    { k: 'cAf', t: 'n', u: '°C', def: 35, min: 20, max: 65, step: 0.5, l: L('Curbă: tur la rece', 'Curve: flow when cold'), show: (p) => p.setMode === 'curve' },
    { k: 'cBo', t: 'n', u: '°C', def: 15, min: 0, max: 25, step: 1, l: L('Curbă: exterior cald', 'Curve: mild outdoor'), show: (p) => p.setMode === 'curve' },
    { k: 'cBf', t: 'n', u: '°C', def: 25, min: 15, max: 50, step: 0.5, l: L('Curbă: tur la cald', 'Curve: flow when mild'), show: (p) => p.setMode === 'curve' },
    { k: 'hystOff', adv: true, t: 'n', u: 'K', def: 2, min: 0.5, max: 10, step: 0.5, l: L('Oprire la tur +', 'Stop at flow +') },
    { k: 'hystOn', adv: true, t: 'n', u: 'K', def: 3, min: 0.5, max: 15, step: 0.5, l: L('Repornire la tur −', 'Restart at flow −') },
    { k: 'minOff', adv: true, t: 'n', u: 's', def: 180, min: 0, max: 1800, step: 30, l: L('Pauză minimă compresor', 'Min compressor off time') },
    { k: 'minFlow', t: 'n', u: 'm³/h', def: 1.0, min: 0, max: 10, step: 0.1, l: L('Debit minim (flow switch)', 'Minimum flow (flow switch)') },
    { k: 'kv', adv: true, t: 'n', u: 'm³/h', def: 4.8, min: 0.5, max: 50, step: 0.1, l: L('Kv schimbător', 'Heat exchanger Kv') },
    { k: 'vol', adv: true, t: 'n', u: 'L', def: 3, min: 0.5, max: 50, step: 0.5, l: L('Volum apă intern', 'Internal water volume') },
    { k: 'eta', adv: true, t: 'n', u: '', def: 0.5, min: 0.2, max: 0.7, step: 0.01, l: L('Randament Carnot (COP)', 'Carnot fraction (COP)') },
    { k: 'intPump', adv: true, t: 'b', def: false, l: L('Pompă integrată', 'Built-in pump') },
    { k: 'ipH0', adv: true, t: 'n', u: 'm', def: 7, min: 1, max: 15, step: 0.5, l: L('Pompă: înălțime max', 'Pump: max head'), show: (p) => p.intPump },
    { k: 'ipQ', adv: true, t: 'n', u: 'm³/h', def: 3.5, min: 0.5, max: 10, step: 0.1, l: L('Pompă: debit max', 'Pump: max flow'), show: (p) => p.intPump },
    { k: 'dhwTank', adv: true, t: 'ref', def: '', types: ['tank_coil', 'boiler', 'buffer'], l: L('ACM: boiler comandat', 'DHW: controlled cylinder') },
    { k: 'dhwValve', adv: true, t: 'ref', def: '', types: ['div3'], l: L('ACM: vană 3 căi', 'DHW: 3-way valve'), show: (p) => !!p.dhwTank },
    { k: 'dhwSet', adv: true, t: 'n', u: '°C', def: 48, min: 30, max: 65, step: 1, l: L('ACM: setpoint boiler', 'DHW: cylinder setpoint'), show: (p) => !!p.dhwTank },
    { k: 'dhwHyst', adv: true, t: 'n', u: 'K', def: 5, min: 1, max: 20, step: 1, l: L('ACM: histerezis', 'DHW: hysteresis'), show: (p) => !!p.dhwTank },
    { k: 'dhwFlow', adv: true, t: 'n', u: '°C', def: 55, min: 35, max: 70, step: 1, l: L('ACM: temperatură tur', 'DHW: flow temperature'), show: (p) => !!p.dhwTank },
  ],
  presets: [
    {
      name: 'Hyundai R32 monobloc 14 kW',
      ver: false,
      note: L(
        'Doar puterea nominală de 14 kW e de la tine; puterea minimă, Kv, debitul minim și volumul sunt valori tipice, neverificate în fișa tehnică.',
        'Only the 14 kW rating comes from you; minimum output, Kv, minimum flow and volume are typical values, not checked against the data sheet.'
      ),
      p: { pMax: 14, pMin: 4.5, kv: 4.8, minFlow: 1.0, vol: 3 },
    },
  ],
  init: () => ({ running: false, P: 0, offT: 1e9, fault: '', dhw: false, tSet: 30, cop: 0 }),
  build(B, p, rt) {
    const ret = B.port('ret');
    const sup = B.port('sup');
    let from = ret;
    if (p.intPump) {
      const m = B.node('#m');
      rt.edges.ip = B.edge('ip', ret, m, {
        kind: 'pump',
        h0: p.ipH0,
        qmax: p.ipQ / 3600,
        speed: p.on ? 1 : 0,
        on: p.on,
        V: 2e-4,
      });
      from = m;
    }
    B.edge('main', from, sup, { kind: 'res', kv: p.kv, V: p.vol / 1000, n: 2 });
  },
  control(rt, sim, dt) {
    const { p, st } = rt;
    const e = rt.edges.main;
    const { env } = sim;
    const q = Math.abs(e.Q);
    const tSup = edgeOutT(e);
    const tRet = edgeIn(sim, e).T;
    let tSet =
      p.setMode === 'curve'
        ? clamp(
            p.cAf + ((env.tOut - p.cAo) * (p.cBf - p.cAf)) / (p.cBo - p.cAo || 1),
            Math.min(p.cAf, p.cBf),
            Math.max(p.cAf, p.cBf)
          )
        : p.tSet;
    let dirty = false;
    const tankRt = p.dhwTank ? sim.net.rts[p.dhwTank] : null;
    if (tankRt && tankRt.tank && p.on) {
      const tt = tankRt.tank.T[tankRt.tank.n >> 1];
      if (!st.dhw && tt < p.dhwSet - p.dhwHyst) st.dhw = true;
      else if (st.dhw && tt >= p.dhwSet) st.dhw = false;
    } else st.dhw = false;
    const valveRt = p.dhwValve ? sim.net.rts[p.dhwValve] : null;
    if (valveRt && valveRt.def.type === 'div3') valveRt.st.drive = tankRt ? (st.dhw ? 1 : 0) : null;
    if (st.dhw) tSet = p.dhwFlow;
    st.tSet = tSet;
    st.fault = '';
    let target = 0;
    if (!p.on) {
      st.running = false;
    } else if (q * 3600 < p.minFlow) {
      st.running = false;
      st.fault = 'flow';
    } else {
      const avail =
        p.pMax * 1000 * clamp(1 + 0.02 * (env.tOut - 7) - 0.005 * (tSet - 35), 0.4, 1.2);
      const need = rho(tRet) * q * CP * (tSet - tRet);
      if (st.running) {
        if (tSup > tSet + p.hystOff) {
          st.running = false;
          st.offT = 0;
        }
      } else {
        st.offT += dt;
        if (tSup < tSet - p.hystOn && st.offT >= p.minOff && need > 0) st.running = true;
      }
      if (st.running) target = clamp(need, Math.min(p.pMin * 1000, avail), avail);
    }
    st.P += (target - st.P) * Math.min(1, dt / 20);
    if (st.P < 1) st.P = 0;
    e.power = st.P;
    const tc = tSup + 3 + 273.15;
    const te = env.tOut - 8 + 273.15;
    st.cop = clamp((p.eta * tc) / Math.max(5, tc - te), 1, 8);
    st.pEl = st.P > 0 ? st.P / st.cop + 15 : p.on ? 15 : 0;
    if (rt.edges.ip) {
      const ip = rt.edges.ip;
      const s = p.on ? 1 : 0;
      if (ip.speed !== s) {
        ip.speed = s;
        ip.on = !!s;
        dirty = true;
      }
    }
    return dirty;
  },
  read(rt, sim) {
    const { st } = rt;
    const e = rt.edges.main;
    const state = !rt.p.on
      ? L('oprită', 'off')
      : st.fault === 'flow'
        ? L('eroare debit', 'flow fault')
        : st.running
          ? st.dhw
            ? L('funcționează (ACM)', 'running (DHW)')
            : L('funcționează', 'running')
          : L('în așteptare', 'standby');
    return [
      [L('Stare', 'State'), state],
      [L('Putere termică', 'Heat output'), fmt.kw(st.P)],
      [L('Putere electrică', 'Electric input'), fmt.kw(st.pEl || 0)],
      [L('COP (model)', 'COP (model)'), st.P > 0 ? st.cop.toFixed(2) : '–'],
      [L('Setpoint tur', 'Flow setpoint'), fmt.t(st.tSet)],
      [L('Tur', 'Flow'), fmt.t(edgeOutT(e))],
      [L('Retur', 'Return'), fmt.t(edgeIn(sim, e).T)],
      [L('Debit', 'Flow rate'), `${fmt.lpm(e.Q)} · ${fmt.m3h(e.Q)}`],
    ];
  },
  badge(rt) {
    const { st } = rt;
    if (!rt.p.on) return 'OFF';
    if (st.fault) return '⚠';
    return `${(st.P / 1000).toFixed(1)} kW`;
  },
  warn(rt, sim, push) {
    if (rt.st.fault === 'flow') {
      push('err', L(
        `Debit sub minim (${fmt.m3h(rt.edges.main.Q)} < ${rt.p.minFlow} m³/h): pompa de căldură nu pornește.`,
        `Flow below minimum (${fmt.m3h(rt.edges.main.Q)} < ${rt.p.minFlow} m³/h): heat pump will not start.`
      ));
    }
  },
});

// ------------------------------------------------------------ inline heater
def({
  type: 'heater',
  cat: 'src',
  name: L('Rezistență electrică în linie', 'Inline electric heater'),
  short: L('Rez.', 'Heater'),
  w: 80,
  h: 40,
  ports: [
    { id: 'a', x: -40, y: 0, dir: 'W' },
    { id: 'b', x: 40, y: 0, dir: 'E' },
  ],
  params: [
    { k: 'on', t: 'b', def: true, l: L('Pornită', 'Enabled') },
    { k: 'pMaxKW', t: 'n', u: 'kW', def: 6, min: 0.5, max: 30, step: 0.5, l: L('Putere', 'Power') },
    { k: 'tSet', t: 'n', u: '°C', def: 35, min: 10, max: 85, step: 1, l: L('Setpoint ieșire', 'Outlet setpoint') },
    pDn(25),
  ],
  init: () => ({ P: 0 }),
  build(B, p) {
    inline(B, p, { kv: 12, V: 0.001 });
  },
  control(rt, sim, dt) {
    const { p, st } = rt;
    const e = rt.edges.main;
    const q = Math.abs(e.Q);
    const tin = edgeIn(sim, e).T;
    const target = p.on && q > 1e-6 ? clamp(rho(tin) * q * CP * (p.tSet - tin), 0, p.pMaxKW * 1000) : 0;
    st.P += (target - st.P) * Math.min(1, dt / 5);
    e.power = st.P;
    st.pEl = st.P;
    return false;
  },
  read: (rt, sim) => [[L('Putere', 'Power'), fmt.kw(rt.st.P)], ...flowRows(rt, sim)],
  badge: (rt) => `${(rt.st.P / 1000).toFixed(1)} kW`,
});

// -------------------------------------------------------------------- tanks
def({
  type: 'boiler',
  cat: 'tank',
  name: L('Boiler ACM (electric / cu pompă de căldură)', 'DHW cylinder (electric / heat pump)'),
  short: L('Boiler', 'Cylinder'),
  w: 80,
  h: 160,
  ports: (p) => {
    const a = [
      { id: 'hot', x: 0, y: -80, dir: 'N', l: L('Apă caldă', 'Hot out') },
      { id: 'cold', x: 0, y: 80, dir: 'S', l: L('Apă rece', 'Cold in') },
    ];
    if (p.recPort) a.push({ id: 'rec', x: 40, y: -20, dir: 'E', l: L('Recirculare', 'Recirculation') });
    return a;
  },
  params: [
    ...tankParams(200, 50, 1.8),
    { k: 'recPort', t: 'b', def: false, l: L('Are ștuț de recirculare', 'Has recirculation port') },
  ],
  presets: [
    {
      name: 'Atlas ATHW-20a/200L',
      ver: false,
      note: L(
        '200 L, fără ștuț de recirculare și ~50 °C sunt de la tine. Puterea termică, COP-ul și pierderile sunt presupuneri: nu am găsit fișa tehnică.',
        '200 L, no recirculation port and ~50 °C come from you. Heating power, COP and standing loss are assumptions: I could not find the data sheet.'
      ),
      p: { vol: 200, heaterKW: 1.8, cop: 3, tSet: 50, hyst: 5, recPort: false, uaLoss: 1.5 },
    },
    {
      name: L('Boiler electric 80 L / 2 kW', 'Electric cylinder 80 L / 2 kW'),
      ver: false,
      p: { vol: 80, heaterKW: 2, cop: 1, tSet: 60, hyst: 5, recPort: false },
    },
  ],
  init: () => ({ heatOn: false }),
  build(B, p, rt) {
    const ports = [
      { id: 'hot', h: 0.99 },
      { id: 'cold', h: 0 },
    ];
    if (p.recPort) ports.push({ id: 'rec', h: 0.6 });
    makeTank(B, p, rt, ports);
  },
  control(rt) {
    tankThermostat(rt);
    rt.st.pEl = rt.tank.heaterW / (rt.p.cop || 1);
    return false;
  },
  read: tankRows,
  badge: (rt) => `${rt.tank.T[rt.tank.n - 1].toFixed(0)}°`,
});

def({
  type: 'tank_coil',
  cat: 'tank',
  name: L('Boiler indirect cu serpentină', 'Indirect cylinder with coil'),
  short: L('Boiler ind.', 'Ind. cyl.'),
  w: 80,
  h: 160,
  ports: [
    { id: 'hot', x: 0, y: -80, dir: 'N', l: L('Apă caldă', 'Hot out') },
    { id: 'cold', x: 0, y: 80, dir: 'S', l: L('Apă rece', 'Cold in') },
    { id: 'ci', x: -40, y: 0, dir: 'W', l: L('Serpentină tur', 'Coil in') },
    { id: 'co', x: -40, y: 40, dir: 'W', l: L('Serpentină retur', 'Coil out') },
    { id: 'rec', x: 40, y: -20, dir: 'E', l: L('Recirculare', 'Recirculation') },
  ],
  params: [
    ...tankParams(300, 45, 0),
    { k: 'coilUA', adv: true, t: 'n', u: 'W/K', def: 900, min: 50, max: 5000, step: 50, l: L('Serpentină UA', 'Coil UA'), typical: true },
    { k: 'coilKv', adv: true, t: 'n', u: 'm³/h', def: 5, min: 0.5, max: 30, step: 0.1, l: L('Serpentină Kv', 'Coil Kv'), typical: true },
    { k: 'coilVol', adv: true, t: 'n', u: 'L', def: 8, min: 1, max: 40, step: 0.5, l: L('Serpentină volum', 'Coil volume'), typical: true },
  ],
  init: () => ({ heatOn: false }),
  build(B, p, rt) {
    const tk = makeTank(B, p, rt, [
      { id: 'hot', h: 0.99 },
      { id: 'cold', h: 0 },
      { id: 'rec', h: 0.65 },
    ]);
    const top = Math.floor(0.45 * tk.n);
    const layers = [0, 1, 2, 3].map((i) => Math.max(0, top - i));
    rt.edges.coil = B.edge('coil', B.port('ci'), B.port('co'), {
      kind: 'res',
      kv: p.coilKv,
      V: p.coilVol / 1000,
      n: 4,
      sink: { kind: 'tank', tank: B.net.tanks.indexOf(tk), layers },
      uaCell: p.coilUA / 4,
      T0: p.tInit,
    });
  },
  control(rt) {
    tankThermostat(rt);
    rt.st.pEl = rt.tank.heaterW / (rt.p.cop || 1);
    return false;
  },
  read(rt, sim) {
    const e = rt.edges.coil;
    const tin = edgeIn(sim, e).T;
    const pw = rho(tin) * Math.abs(e.Q) * CP * (tin - edgeOutT(e));
    return [
      ...tankRows(rt),
      [L('Serpentină: debit', 'Coil: flow'), fmt.lpm(e.Q)],
      [L('Serpentină: putere', 'Coil: power'), fmt.kw(pw)],
    ];
  },
  badge: (rt) => `${rt.tank.T[rt.tank.n - 1].toFixed(0)}°`,
});

def({
  type: 'buffer',
  cat: 'tank',
  name: L('Puffer / butelie de egalizare', 'Buffer tank / low-loss header'),
  short: L('Puffer', 'Buffer'),
  w: 80,
  h: 120,
  ports: [
    { id: 'tl', x: -40, y: -40, dir: 'W' },
    { id: 'bl', x: -40, y: 40, dir: 'W' },
    { id: 'tr', x: 40, y: -40, dir: 'E' },
    { id: 'br', x: 40, y: 40, dir: 'E' },
  ],
  params: tankParams(50, 25, 0),
  init: () => ({ heatOn: false }),
  build(B, p, rt) {
    makeTank(B, p, rt, [
      { id: 'tl', h: 0.9 },
      { id: 'bl', h: 0.05 },
      { id: 'tr', h: 0.9 },
      { id: 'br', h: 0.05 },
    ]);
  },
  control(rt) {
    tankThermostat(rt);
    rt.st.pEl = rt.tank.heaterW / (rt.p.cop || 1);
    return false;
  },
  read: tankRows,
  badge: (rt) => `${rt.tank.T[rt.tank.n - 1].toFixed(0)}°`,
});

// --------------------------------------------------------------------- pump
def({
  type: 'pump',
  cat: 'pump',
  name: L('Pompă de circulație', 'Circulator pump'),
  short: L('Pompă', 'Pump'),
  w: 40,
  h: 40,
  flowDir: true,
  ports: [
    { id: 'a', x: -20, y: 0, dir: 'W', l: L('Aspirație', 'Inlet') },
    { id: 'b', x: 20, y: 0, dir: 'E', l: L('Refulare', 'Outlet') },
  ],
  params: [
    { k: 'on', t: 'b', def: true, l: L('Pornită', 'Running') },
    { k: 'h0', t: 'n', u: 'm', def: 6, min: 0.2, max: 20, step: 0.1, l: L('Înălțime maximă', 'Max head') },
    { k: 'qmax', t: 'n', u: 'm³/h', def: 3.4, min: 0.1, max: 30, step: 0.1, l: L('Debit maxim', 'Max flow') },
    {
      k: 'mode',
      t: 's',
      def: 'const',
      opts: [
        { v: 'const', l: L('Turație constantă', 'Constant speed') },
        { v: 'cp', l: L('Presiune constantă', 'Constant pressure') },
        { v: 'pp', l: L('Presiune proporțională', 'Proportional pressure') },
      ],
      l: L('Mod', 'Mode'),
    },
    { k: 'speed', t: 'n', u: '%', def: 100, min: 10, max: 100, step: 5, l: L('Turație', 'Speed'), show: (p) => p.mode === 'const' },
    { k: 'hset', t: 'n', u: 'm', def: 3, min: 0.2, max: 15, step: 0.1, l: L('Înălțime setată', 'Head setpoint'), show: (p) => p.mode !== 'const' },
    pDn(25),
  ],
  presets: [
    {
      name: 'Grundfos ALPHA2 25-60',
      ver: true,
      note: L('Înălțime max 6 m, debit max 3,4 m³/h (fișă produs). Curba e aproximată cu o parabolă.', 'Max head 6 m, max flow 3.4 m³/h (product listing). The curve is approximated by a parabola.'),
      p: { h0: 6, qmax: 3.4, dn: 25 },
    },
    {
      name: 'Grundfos ALPHA2 25-80',
      ver: true,
      note: L('Înălțime max 8 m, debit max 3,8 m³/h (broșură Grundfos ALPHA2). Curbă aproximată.', 'Max head 8 m, max flow 3.8 m³/h (Grundfos ALPHA2 booklet). Approximated curve.'),
      p: { h0: 8, qmax: 3.8, dn: 25 },
    },
    {
      name: 'Grundfos COMFORT 15-14 BA PM',
      ver: true,
      note: L('Înălțime max 1,2 m, debit max ~0,5–0,6 m³/h (documentație Grundfos COMFORT). Curbă aproximată.', 'Max head 1.2 m, max flow ~0.5–0.6 m³/h (Grundfos COMFORT literature). Approximated curve.'),
      p: { h0: 1.2, qmax: 0.6, dn: 15, mode: 'const', speed: 100 },
    },
  ],
  init: (p) => ({ speed: p.on ? (p.mode === 'const' ? p.speed / 100 : 0.7) : 0 }),
  build(B, p, rt) {
    B.edge('main', B.port('a'), B.port('b'), {
      kind: 'pump',
      h0: p.h0,
      qmax: p.qmax / 3600,
      speed: rt.st.speed,
      on: rt.st.speed > 0,
      V: bodyVol(p.dn, 0.15),
    });
  },
  control(rt) {
    const { p, st } = rt;
    const e = rt.edges.main;
    let s;
    if (!p.on) s = 0;
    else if (p.mode === 'const') s = p.speed / 100;
    else {
      const q = Math.abs(e.Q) * 3600;
      const c = p.h0 / (p.qmax * p.qmax);
      let hT = Math.min(p.hset, p.h0);
      if (p.mode === 'pp') {
        const qref = p.qmax * Math.sqrt(Math.max(0.05, 1 - hT / p.h0));
        hT *= 0.5 + 0.5 * Math.min(1.5, q / qref);
      }
      const target = Math.sqrt(clamp((hT + c * q * q) / p.h0, 0.04, 1));
      const cur = st.speed > 0 ? st.speed : target;
      s = cur + 0.5 * (target - cur);
    }
    if (Math.abs(s - e.speed) > 1e-3 || e.on !== s > 0) {
      st.speed = s;
      e.speed = s;
      e.on = s > 0;
      return true;
    }
    return false;
  },
  read(rt, sim) {
    const e = rt.edges.main;
    const { nodes } = sim.net;
    const head = (nodes[e.b].p - nodes[e.a].p) / (rho(e.Tm) * 9.80665);
    return [
      [L('Debit', 'Flow'), `${fmt.lpm(e.Q)} · ${fmt.m3h(e.Q)}`],
      [L('Înălțime de pompare', 'Head'), `${head.toFixed(2)} m`],
      [L('Turație', 'Speed'), fmt.pct(e.speed)],
      [L('Putere hidraulică', 'Hydraulic power'), fmt.w(Math.max(0, head * rho(e.Tm) * 9.80665 * e.Q))],
      [L('Temperatură', 'Temperature'), fmt.t(e.Tm)],
    ];
  },
  badge: (rt) => (rt.p.on ? fmt.lpm(rt.edges.main.Q) : 'OFF'),
  warn(rt, sim, push) {
    const e = rt.edges.main;
    if (rt.p.on && Math.abs(e.Q) * 3600 < 0.01 * rt.p.qmax) {
      push('warn', L('Pompa merge fără debit (circuit închis sau blocat).', 'Pump is running against a closed or blocked circuit.'));
    } else if (e.Q < -1e-7) {
      push('warn', L('Curgere inversă prin pompă.', 'Reverse flow through the pump.'));
    }
  },
});

// ------------------------------------------------------------------- valves
def({
  type: 'valve_ball',
  cat: 'valve',
  name: L('Robinet cu sferă', 'Ball valve'),
  short: L('Robinet', 'Valve'),
  w: 40,
  h: 40,
  ports: P2,
  params: [
    { k: 'open', t: 'n', u: '%', def: 100, min: 0, max: 100, step: 5, l: L('Deschidere', 'Opening'), slider: true },
    pDn(25),
    pKv('ball'),
  ],
  build(B, p) {
    const x = p.open / 100;
    inline(B, p, { kv: p.kv * x ** 2.2, closed: p.open < 1 });
  },
  read: flowRows,
  badge: (rt) => (rt.p.open < 100 ? `${rt.p.open}%` : ''),
});

def({
  type: 'valve_bal',
  cat: 'valve',
  name: L('Robinet de echilibrare', 'Balancing valve'),
  short: L('Echilibrare', 'Balancing'),
  w: 40,
  h: 40,
  ports: P2,
  params: [
    { k: 'kv', t: 'n', u: 'm³/h', def: 2.5, min: 0.05, max: 100, step: 0.05, l: L('Kv reglat', 'Kv setting') },
    pDn(25),
  ],
  build(B, p) {
    inline(B, p);
  },
  read: flowRows,
  badge: (rt) => `Kv ${rt.p.kv}`,
});

def({
  type: 'valve_zone',
  cat: 'valve',
  name: L('Vană 2 căi motorizată', 'Motorised 2-way valve'),
  short: L('Vană 2c', '2-way'),
  w: 40,
  h: 40,
  ports: P2,
  params: [{ k: 'open', t: 'b', def: true, l: L('Deschisă', 'Open') }, pDn(25), pKv('zone')],
  build(B, p) {
    inline(B, p, { closed: !p.open });
  },
  read: flowRows,
  badge: (rt) => (rt.p.open ? '' : L('închisă', 'closed')),
});

def({
  type: 'check',
  cat: 'valve',
  name: L('Supapă de sens (cu arc)', 'Spring check valve'),
  short: L('Sens', 'Check'),
  w: 40,
  h: 40,
  flowDir: true,
  ports: P2,
  params: [
    pDn(25),
    pKv('check'),
    { k: 'crack', t: 'n', u: 'kPa', def: 2, min: 0, max: 50, step: 0.5, l: L('Presiune de deschidere', 'Cracking pressure'), typical: true },
  ],
  build(B, p) {
    inline(B, p, { kind: 'check', crack: p.crack * 1000 });
  },
  read(rt, sim) {
    const e = rt.edges.main;
    return [[L('Stare', 'State'), e.Q > 1e-7 ? L('deschisă', 'open') : L('închisă', 'closed')], ...flowRows(rt, sim)];
  },
});

def({
  type: 'check_swing',
  cat: 'valve',
  name: L('Clapetă de sens', 'Swing check valve'),
  short: L('Clapetă', 'Swing check'),
  w: 40,
  h: 40,
  flowDir: true,
  ports: P2,
  params: [
    pDn(25),
    pKv('swing'),
    { k: 'crack', t: 'n', u: 'kPa', def: 0.3, min: 0, max: 10, step: 0.1, l: L('Presiune de deschidere', 'Cracking pressure'), typical: true },
  ],
  build(B, p) {
    inline(B, p, { kind: 'check', crack: p.crack * 1000 });
  },
  read(rt, sim) {
    const e = rt.edges.main;
    return [[L('Stare', 'State'), e.Q > 1e-7 ? L('deschisă', 'open') : L('închisă', 'closed')], ...flowRows(rt, sim)];
  },
});

def({
  type: 'mix3',
  cat: 'valve',
  name: L('Vană termostatică de amestec (3 căi)', 'Thermostatic mixing valve (3-way)'),
  short: L('Amestec', 'Mixing'),
  w: 40,
  h: 40,
  ports: [
    { id: 'hot', x: -20, y: 0, dir: 'W', l: L('Cald', 'Hot') },
    { id: 'cold', x: 0, y: 20, dir: 'S', l: L('Rece', 'Cold') },
    { id: 'mix', x: 20, y: 0, dir: 'E', l: L('Amestec', 'Mixed') },
  ],
  params: [
    { k: 'tSet', t: 'n', u: '°C', def: 45, min: 20, max: 70, step: 1, l: L('Temperatură setată', 'Set temperature'), slider: true },
    { k: 'kvs', t: 'n', u: 'm³/h', def: 1.5, min: 0.2, max: 30, step: 0.1, l: L('Kvs', 'Kvs') },
  ],
  presets: [
    {
      name: 'ESBE VTA322 35–60 °C G¾" (Kvs 1,5)',
      ver: true,
      note: L('Kvs 1,5 și domeniul 35–60 °C sunt din tabelul ESBE (art. 31100600).', 'Kvs 1.5 and the 35–60 °C range are from the ESBE table (art. 31100600).'),
      p: { kvs: 1.5 },
    },
    {
      name: 'ESBE VTA322 35–60 °C G1" (Kvs 1,6)',
      ver: true,
      note: L('Kvs 1,6 din tabelul ESBE (art. 31101000).', 'Kvs 1.6 from the ESBE table (art. 31101000).'),
      p: { kvs: 1.6 },
    },
  ],
  init: () => ({ pos: 0.5 }),
  build(B, p, rt) {
    const c = B.node('#c');
    const pos = clamp(rt.st.pos, 0, 1);
    const v = 1.5e-5;
    rt.edges.hot = B.edge('hot', B.port('hot'), c, { kind: 'res', kv: p.kvs * Math.max(pos, 0.004), V: v });
    rt.edges.cold = B.edge('cold', B.port('cold'), c, { kind: 'res', kv: p.kvs * Math.max(1 - pos, 0.004), V: v });
    rt.edges.mix = B.edge('mix', c, B.port('mix'), {
      kind: 'res',
      kv: p.kvs * 8,
      V: 3e-5,
      sink: { kind: 'tech' },
      uaCell: 0.15,
    });
  },
  control(rt, sim, dt) {
    const { p, st } = rt;
    const tm = rt.edges.mix.cells[0];
    const { nodes } = sim.net;
    const span = Math.max(8, Math.abs(nodes[rt.edges.hot.a].T - nodes[rt.edges.cold.a].T));
    const gain = Math.min(0.03, 0.5 / (dt * span));
    const pos = clamp(st.pos + gain * dt * (p.tSet - tm), 0, 1);
    if (Math.abs(pos - st.pos) > 5e-4) {
      st.pos = pos;
      rt.edges.hot.kv = p.kvs * Math.max(pos, 0.004);
      rt.edges.cold.kv = p.kvs * Math.max(1 - pos, 0.004);
      return true;
    }
    return false;
  },
  read(rt) {
    const { st } = rt;
    return [
      [L('Ieșire amestec', 'Mixed outlet'), fmt.t(rt.edges.mix.cells[0])],
      [L('Port cald deschis', 'Hot port open'), fmt.pct(st.pos)],
      [L('Port rece deschis', 'Cold port open'), fmt.pct(1 - st.pos)],
      [L('Debit cald', 'Hot flow'), fmt.lpm(rt.edges.hot.Q)],
      [L('Debit rece', 'Cold flow'), fmt.lpm(rt.edges.cold.Q)],
      [L('Debit amestec', 'Mixed flow'), fmt.lpm(rt.edges.mix.Q)],
    ];
  },
  badge: (rt) => `${rt.edges.mix.cells[0].toFixed(0)}°`,
});

def({
  type: 'div3',
  cat: 'valve',
  name: L('Vană 3 căi motorizată (deviatoare / amestec)', 'Motorised 3-way valve (diverting / mixing)'),
  short: L('Vană 3c', '3-way'),
  w: 40,
  h: 40,
  ports: [
    { id: 'ab', x: -20, y: 0, dir: 'W', l: 'AB' },
    { id: 'a', x: 20, y: 0, dir: 'E', l: 'A' },
    { id: 'b', x: 0, y: 20, dir: 'S', l: 'B' },
  ],
  params: [
    {
      k: 'mode',
      t: 's',
      def: 'manual',
      opts: [
        { v: 'manual', l: L('Manual / comandată de PC', 'Manual / driven by heat pump') },
        { v: 'thermo', l: L('Amestec cu setpoint (A cald, B rece)', 'Mixing to setpoint (A hot, B cold)') },
      ],
      l: L('Mod', 'Mode'),
    },
    { k: 'pos', t: 'n', u: '%', def: 0, min: 0, max: 100, step: 5, l: L('Poziție spre B', 'Position towards B'), slider: true, show: (p) => p.mode === 'manual' },
    { k: 'tSet', t: 'n', u: '°C', def: 30, min: 15, max: 70, step: 1, l: L('Setpoint AB', 'AB setpoint'), show: (p) => p.mode === 'thermo' },
    { k: 'travel', adv: true, t: 'n', u: 's', def: 30, min: 2, max: 240, step: 1, l: L('Timp de cursă', 'Travel time') },
    pDn(25),
    pKv('div'),
  ],
  init: (p) => ({ pos: (p.pos || 0) / 100, drive: null }),
  build(B, p, rt) {
    const c = B.node('#c');
    const pos = clamp(rt.st.pos, 0, 1);
    const v = bodyVol(p.dn, 0.04);
    rt.edges.ab = B.edge('ab', B.port('ab'), c, { kind: 'res', kv: p.kv * 8, V: v });
    rt.edges.a = B.edge('a', c, B.port('a'), { kind: 'res', kv: p.kv * Math.max(1 - pos, 0.001), closed: 1 - pos < 0.005, V: v });
    rt.edges.b = B.edge('b', c, B.port('b'), { kind: 'res', kv: p.kv * Math.max(pos, 0.001), closed: pos < 0.005, V: v });
  },
  control(rt, sim, dt) {
    const { p, st } = rt;
    let target;
    if (p.mode === 'thermo') {
      const tm = rt.edges.ab.cells[0];
      target = clamp(st.pos + 0.02 * dt * (tm - p.tSet), 0, 1);
    } else target = st.drive != null ? st.drive : p.pos / 100;
    const maxStep = dt / Math.max(1, p.travel);
    const pos = clamp(st.pos + clamp(target - st.pos, -maxStep, maxStep), 0, 1);
    if (Math.abs(pos - st.pos) > 1e-4) {
      st.pos = pos;
      rt.edges.a.kv = p.kv * Math.max(1 - pos, 0.001);
      rt.edges.a.closed = 1 - pos < 0.005;
      rt.edges.b.kv = p.kv * Math.max(pos, 0.001);
      rt.edges.b.closed = pos < 0.005;
      return true;
    }
    return false;
  },
  read(rt) {
    return [
      [L('Poziție spre B', 'Position towards B'), fmt.pct(rt.st.pos)],
      [L('Debit AB', 'AB flow'), fmt.lpm(rt.edges.ab.Q)],
      [L('Debit A', 'A flow'), fmt.lpm(rt.edges.a.Q)],
      [L('Debit B', 'B flow'), fmt.lpm(rt.edges.b.Q)],
      [L('Temperatură AB', 'AB temperature'), fmt.t(rt.edges.ab.cells[0])],
    ];
  },
  badge: (rt) => (rt.st.pos > 0.5 ? '→B' : '→A'),
});

// ------------------------------------------------------ filters & protection
const clogParam = { k: 'clog', t: 'n', u: '%', def: 0, min: 0, max: 95, step: 5, l: L('Grad de înfundare', 'Clogging'), slider: true };
const filterBuild = (B, p) => inline(B, p, { kv: p.kv * (1 - p.clog / 100), V: bodyVol(p.dn, 0.25) });

def({
  type: 'filter_y',
  cat: 'filter',
  name: L('Filtru Y (impurități)', 'Y strainer'),
  short: L('Filtru Y', 'Y strainer'),
  w: 40,
  h: 40,
  ports: P2,
  params: [pDn(25), pKv('filterY'), clogParam],
  build: filterBuild,
  read: flowRows,
});

def({
  type: 'filter_mag',
  cat: 'filter',
  name: L('Filtru de magnetită / separator nămol', 'Magnetic dirt separator'),
  short: L('Magnetită', 'Magnetic'),
  w: 40,
  h: 40,
  ports: P2,
  params: [pDn(25), pKv('mag'), clogParam],
  build: filterBuild,
  read: flowRows,
});

def({
  type: 'airsep',
  cat: 'filter',
  name: L('Separator de aer', 'Air separator'),
  short: L('Sep. aer', 'Air sep.'),
  w: 40,
  h: 40,
  ports: P2,
  params: [pDn(25), pKv('airsep')],
  build: (B, p) => inline(B, p, { V: bodyVol(p.dn, 0.2) }),
  read: flowRows,
});

def({
  type: 'airvent',
  cat: 'filter',
  name: L('Aerisitor automat', 'Automatic air vent'),
  short: L('Aerisitor', 'Air vent'),
  w: 40,
  h: 40,
  ports: [{ id: 'in', x: 0, y: 20, dir: 'S' }],
  params: [],
  init: () => ({ pBar: 0, T: 18, on: false }),
  build() {},
  control(rt, sim) {
    const ni = rt.portNodes.in;
    const n = sim.net.nodes[ni];
    rt.st.on = sim.net.inc ? (sim.net.inc[ni] || []).length > 0 : false;
    rt.st.pBar = n.p / BAR;
    rt.st.T = n.T;
    return false;
  },
  read: (rt) => [
    [L('Presiune', 'Pressure'), rt.st.on ? `${rt.st.pBar.toFixed(2)} bar` : '–'],
    [L('Temperatură', 'Temperature'), fmt.t(rt.st.T)],
  ],
  warn(rt, sim, push) {
    if (rt.st.on && rt.st.pBar < 0) {
      push('warn', L(
        'Presiune sub cea atmosferică la aerisitor: ar trage aer în instalație.',
        'Pressure below atmospheric at the air vent: it would draw air into the system.'
      ));
    }
  },
});

def({
  type: 'antifreeze',
  cat: 'filter',
  name: L('Supapă antiîngheț', 'Anti-freeze valve'),
  short: L('Antiîngheț', 'Anti-freeze'),
  w: 40,
  h: 40,
  ports: P2,
  params: [
    pDn(25),
    pKv('open'),
    { k: 'tOpen', t: 'n', u: '°C', def: 3, min: 0, max: 10, step: 0.5, l: L('Se deschide sub', 'Opens below') },
  ],
  build: (B, p) => inline(B, p, { sink: { kind: 'out' }, uaCell: 0.4 }),
  read: flowRows,
  warn(rt, sim, push) {
    if (rt.edges.main.Tm < rt.p.tOpen) {
      push('err', L(
        `Apa a ajuns la ${fmt.t(rt.edges.main.Tm)}: supapa antiîngheț s-ar deschide și ar goli circuitul.`,
        `Water reached ${fmt.t(rt.edges.main.Tm)}: the anti-freeze valve would open and drain the circuit.`
      ));
    }
  },
});

def({
  type: 'safety',
  cat: 'filter',
  name: L('Supapă de siguranță', 'Safety relief valve'),
  short: L('Siguranță', 'Relief'),
  w: 40,
  h: 40,
  ports: [{ id: 'in', x: 0, y: 20, dir: 'S' }],
  params: [{ k: 'pSet', t: 'n', u: 'bar', def: 3, min: 0.5, max: 10, step: 0.5, l: L('Presiune de deschidere', 'Set pressure') }],
  build(B, p, rt) {
    const atm = B.node('#atm', { fixedP: true, p: 0, fixedT: B.env.tTech });
    rt.edges.main = B.edge('main', B.port('in'), atm, { kind: 'check', kv: 2, crack: p.pSet * BAR, virtual: true });
  },
  read: (rt, sim) => [
    [L('Presiune', 'Pressure'), fmt.bar(sim.net.nodes[rt.edges.main.a].p)],
    [L('Evacuare', 'Discharge'), fmt.lpm(rt.edges.main.Q)],
  ],
  warn(rt, sim, push) {
    if (rt.edges.main.Q > 1e-7) {
      push('err', L('Supapa de siguranță evacuează apă (presiune peste prag).', 'Safety valve is discharging (pressure above set point).'));
    }
  },
});

// ----------------------------------------------------------------- fittings
def({
  type: 'tee',
  cat: 'fit',
  name: L('Teu', 'Tee'),
  short: L('Teu', 'Tee'),
  w: 40,
  h: 40,
  ports: [
    { id: 'a', x: -20, y: 0, dir: 'W' },
    { id: 'b', x: 20, y: 0, dir: 'E' },
    { id: 'c', x: 0, y: 20, dir: 'S' },
  ],
  params: [
    pDn(25),
    { k: 'kRun', adv: true, t: 'n', u: 'ζ', def: 0.3, min: 0, max: 5, step: 0.1, l: L('Pierdere pe trecere', 'Loss, run'), typical: true },
    { k: 'kBr', adv: true, t: 'n', u: 'ζ', def: 1.0, min: 0, max: 5, step: 0.1, l: L('Pierdere pe ramificație', 'Loss, branch'), typical: true },
  ],
  build(B, p, rt) {
    const c = B.node('#c');
    const v = bodyVol(p.dn, 0.03);
    const dK = DN_D[p.dn];
    rt.edges.a = B.edge('a', B.port('a'), c, { kind: 'res', K: p.kRun, dK, V: v });
    rt.edges.b = B.edge('b', B.port('b'), c, { kind: 'res', K: p.kRun, dK, V: v });
    rt.edges.c = B.edge('c', B.port('c'), c, { kind: 'res', K: p.kBr, dK, V: v });
  },
  read: (rt) => [
    [L('Debit A', 'Flow A'), fmt.lpm(rt.edges.a.Q)],
    [L('Debit B', 'Flow B'), fmt.lpm(rt.edges.b.Q)],
    [L('Debit ramificație', 'Flow branch'), fmt.lpm(rt.edges.c.Q)],
  ],
});

def({
  type: 'elbow',
  cat: 'fit',
  name: L('Cot 90° / 45°', 'Elbow 90° / 45°'),
  short: L('Cot', 'Elbow'),
  w: 40,
  h: 40,
  ports: [
    { id: 'a', x: -20, y: 0, dir: 'W' },
    { id: 'b', x: 0, y: 20, dir: 'S' },
  ],
  params: [
    pDn(25),
    {
      k: 'angle',
      t: 's',
      def: 90,
      opts: [
        { v: 90, l: L('90°', '90°') },
        { v: 45, l: L('45°', '45°') },
      ],
      l: L('Unghi', 'Angle'),
    },
    { k: 'K', t: 'n', u: 'ζ', def: null, auto: (p) => (p.angle === 45 ? 0.4 : 1.0), min: 0, max: 5, step: 0.1, l: L('Coeficient de pierdere', 'Loss coefficient'), typical: true },
  ],
  build: (B, p) => inline(B, p, { kv: 0, K: p.K, V: bodyVol(p.dn, 0.05) }),
  read: flowRows,
});

def({
  type: 'reducer',
  cat: 'fit',
  name: L('Reducție / racord', 'Reducer / union'),
  short: L('Reducție', 'Reducer'),
  w: 40,
  h: 40,
  ports: P2,
  params: [
    { ...pDn(20), l: L('Diametru mic', 'Small side') },
    { k: 'K', t: 'n', u: 'ζ', def: 0.4, min: 0, max: 5, step: 0.1, l: L('Coeficient de pierdere', 'Loss coefficient'), typical: true },
  ],
  build: (B, p) => inline(B, p, { kv: 0, K: p.K }),
  read: flowRows,
});

// -------------------------------------------------------------------- loads
def({
  type: 'ufh',
  cat: 'load',
  name: L('Încălzire în pardoseală (distribuitor + circuite)', 'Underfloor heating (manifold + loops)'),
  short: L('Pardoseală', 'UFH'),
  w: 160,
  h: 80,
  ports: [
    { id: 'in', x: -80, y: 0, dir: 'W', l: L('Tur', 'Flow') },
    { id: 'out', x: 80, y: 0, dir: 'E', l: L('Retur', 'Return') },
  ],
  params: [
    { k: 'circuits', t: 'n', u: '', def: 12, min: 1, max: 60, step: 1, l: L('Număr circuite', 'Number of loops') },
    { k: 'len', t: 'n', u: 'm', def: 1000, min: 10, max: 10000, step: 10, l: L('Lungime totală țeavă', 'Total pipe length') },
    {
      k: 'pd',
      t: 's',
      def: 12,
      opts: [
        { v: 10, l: L('14×2 (Ø int. 10)', '14×2 (ID 10)') },
        { v: 12, l: L('16×2 (Ø int. 12)', '16×2 (ID 12)') },
        { v: 13, l: L('17×2 (Ø int. 13)', '17×2 (ID 13)') },
        { v: 16, l: L('20×2 (Ø int. 16)', '20×2 (ID 16)') },
      ],
      l: L('Țeavă', 'Pipe'),
    },
    { k: 'area', t: 'n', u: 'm²', def: 100, min: 2, max: 2000, step: 1, l: L('Suprafață încălzită', 'Heated area') },
    { k: 'kvC', adv: true, t: 'n', u: 'm³/h', def: 1.1, min: 0.05, max: 5, step: 0.05, l: L('Kv robinet + debitmetru / circuit', 'Kv valve + flow meter per loop'), typical: true },
    { k: 'uaM', adv: true, t: 'n', u: 'W/mK', def: 4, min: 0.5, max: 10, step: 0.1, l: L('Transfer țeavă → șapă', 'Pipe → screed transfer'), typical: true },
    { k: 'screed', adv: true, t: 'n', u: 'cm', def: 5.5, min: 2, max: 15, step: 0.5, l: L('Grosime șapă', 'Screed thickness') },
    { k: 'rCover', adv: true, t: 'n', u: 'm²K/W', def: 0.07, min: 0, max: 0.3, step: 0.01, l: L('Rezistență finisaj (parchet)', 'Floor covering resistance'), typical: true },
    { k: 'rDown', adv: true, t: 'n', u: 'm²K/W', def: 5, min: 0.5, max: 12, step: 0.1, l: L('Izolație sub șapă', 'Insulation below') },
    { k: 'tGround', adv: true, t: 'n', u: '°C', def: 10, min: -5, max: 25, step: 1, l: L('Temperatură sub izolație', 'Temperature below insulation') },
  ],
  init: (p, env) => ({ slabT: env.building.tRoom, slabIn: 0, pIn: 0, pUp: 0 }),
  build(B, p, rt) {
    const d = p.pd / 1000;
    B.edge('main', B.port('in'), B.port('out'), {
      kind: 'res',
      L: p.len / p.circuits,
      d,
      eps: 7e-6,
      kv: p.kvC,
      par: p.circuits,
      V: ((Math.PI * d * d) / 4) * p.len,
      n: 6,
      sink: { kind: 'slab', ref: rt.st },
      uaCell: (p.uaM * p.len) / 6,
      T0: rt.st.slabT,
    });
  },
  post(rt, sim, dt) {
    const { p, st } = rt;
    const { net } = sim;
    const C = p.area * (p.screed / 100) * 2.0e6;
    const up = (p.area / (p.rCover + 0.093)) * (st.slabT - net.building.T);
    const down = (p.area / p.rDown) * (st.slabT - p.tGround);
    st.pIn = st.slabIn / dt;
    st.slabT += (st.slabIn - (up + down) * dt) / C;
    st.slabIn = 0;
    st.pUp = up;
    net.acc.toRoom += up * dt;
  },
  read(rt, sim) {
    const e = rt.edges.main;
    const { p, st } = rt;
    const tin = edgeIn(sim, e).T;
    const tout = edgeOutT(e);
    const v = Math.abs(e.Q) / p.circuits / ((Math.PI * (p.pd / 1000) ** 2) / 4);
    return [
      [L('Debit total', 'Total flow'), `${fmt.lpm(e.Q)} · ${fmt.m3h(e.Q)}`],
      [L('Debit / circuit', 'Flow per loop'), fmt.lpm(e.Q / p.circuits)],
      [L('Viteză în circuit', 'Velocity in loop'), `${v.toFixed(2)} m/s`],
      [L('Tur / retur', 'Flow / return'), `${tin.toFixed(1)} / ${tout.toFixed(1)} °C (ΔT ${(tin - tout).toFixed(1)} K)`],
      [L('Cădere de presiune', 'Pressure drop'), fmt.kpa(Math.abs(sim.net.nodes[e.a].p - sim.net.nodes[e.b].p))],
      [L('Putere cedată șapei', 'Power into screed'), fmt.kw(st.pIn)],
      [L('Temperatură șapă', 'Screed temperature'), fmt.t(st.slabT)],
      [L('Putere spre cameră', 'Power to room'), `${fmt.kw(st.pUp)} (${(st.pUp / p.area).toFixed(0)} W/m²)`],
    ];
  },
  badge: (rt) => `${(rt.st.pIn / 1000).toFixed(1)} kW`,
});

def({
  type: 'radiator',
  cat: 'load',
  name: L('Radiator / ventiloconvector', 'Radiator / fan coil'),
  short: L('Radiator', 'Radiator'),
  w: 120,
  h: 60,
  ports: [
    { id: 'in', x: -60, y: 0, dir: 'W', l: L('Tur', 'Flow') },
    { id: 'out', x: 60, y: 0, dir: 'E', l: L('Retur', 'Return') },
  ],
  params: [
    { k: 'pNom', t: 'n', u: 'W', def: 1500, min: 100, max: 20000, step: 50, l: L('Putere nominală (ΔT 50 K)', 'Rated output (ΔT 50 K)') },
    { k: 'nExp', adv: true, t: 'n', u: '', def: 1.3, min: 1, max: 1.6, step: 0.05, l: L('Exponent', 'Exponent') },
    { k: 'kv', t: 'n', u: 'm³/h', def: 1.2, min: 0.05, max: 10, step: 0.05, l: L('Kv robinet + radiator', 'Kv valve + radiator'), typical: true },
    { k: 'vol', adv: true, t: 'n', u: 'L', def: 6, min: 0.5, max: 100, step: 0.5, l: L('Volum apă', 'Water volume') },
  ],
  init: () => ({ pOut: 0 }),
  build(B, p) {
    B.edge('main', B.port('in'), B.port('out'), {
      kind: 'res',
      kv: p.kv,
      V: p.vol / 1000,
      n: 3,
      sink: { kind: 'room' },
      uaCell: p.pNom / 50 / 3,
    });
  },
  control(rt, sim) {
    const { p, st } = rt;
    const e = rt.edges.main;
    const dT = Math.max(0.5, Math.abs(e.Tm - sim.net.building.T));
    e.uaCell = ((p.pNom / 50) * (dT / 50) ** (p.nExp - 1)) / 3;
    st.pOut = e.uaCell * 3 * (e.Tm - sim.net.building.T);
    return false;
  },
  read: (rt, sim) => [[L('Putere cedată', 'Heat output'), fmt.kw(rt.st.pOut)], ...flowRows(rt, sim)],
  badge: (rt) => `${(rt.st.pOut / 1000).toFixed(1)} kW`,
});

def({
  type: 'tap',
  cat: 'load',
  name: L('Consumator ACM (robinet / duș)', 'DHW outlet (tap / shower)'),
  short: L('Robinet', 'Tap'),
  w: 40,
  h: 40,
  ports: [{ id: 'in', x: -20, y: 0, dir: 'W' }],
  params: [
    { k: 'open', t: 'n', u: '%', def: 0, min: 0, max: 100, step: 5, l: L('Deschidere', 'Opening'), slider: true },
    { k: 'kv', t: 'n', u: 'm³/h', def: 0.5, min: 0.05, max: 5, step: 0.05, l: L('Kv complet deschis', 'Kv fully open'), typical: true },
  ],
  build(B, p, rt) {
    const atm = B.node('#atm', { fixedP: true, p: 0, fixedT: B.env.tTech });
    rt.edges.main = B.edge('main', B.port('in'), atm, {
      kind: 'check',
      kv: (p.kv * Math.max(1, p.open)) / 100,
      closed: p.open < 1,
      V: 2e-5,
    });
  },
  read: (rt) => [
    [L('Debit', 'Flow'), fmt.lpm(rt.edges.main.Q)],
    [L('Temperatură la robinet', 'Temperature at outlet'), fmt.t(rt.edges.main.cells[0])],
  ],
  badge: (rt) => (rt.p.open < 1 ? '' : `${fmt.lpm(rt.edges.main.Q)} · ${rt.edges.main.cells[0].toFixed(0)}°`),
});

// -------------------------------------------------- supply and instruments
def({
  type: 'mains',
  cat: 'bound',
  name: L('Alimentare apă rece (rețea)', 'Cold water supply (mains)'),
  short: L('Rețea', 'Mains'),
  w: 40,
  h: 40,
  ports: [{ id: 'out', x: 20, y: 0, dir: 'E' }],
  params: [
    { k: 'pBar', t: 'n', u: 'bar', def: 3, min: 0.5, max: 10, step: 0.1, l: L('Presiune', 'Pressure') },
    { k: 'tC', t: 'n', u: '°C', def: 10, min: 1, max: 30, step: 1, l: L('Temperatură', 'Temperature') },
  ],
  build(B, p, rt) {
    const src = B.node('#src', { fixedP: true, p: p.pBar * BAR, fixedT: p.tC });
    rt.edges.main = B.edge('main', src, B.port('out'), { kind: 'res', kv: 15, virtual: true });
  },
  read: (rt) => [[L('Debit furnizat', 'Flow supplied'), fmt.lpm(rt.edges.main.Q)]],
});

def({
  type: 'exp',
  cat: 'bound',
  name: L('Vas de expansiune', 'Expansion vessel'),
  short: L('Vas exp.', 'Exp. vessel'),
  w: 40,
  h: 40,
  ports: [{ id: 'in', x: 0, y: -20, dir: 'N' }],
  params: [
    { k: 'volL', t: 'n', u: 'L', def: 18, min: 2, max: 500, step: 1, l: L('Volum', 'Volume') },
    { k: 'pre', t: 'n', u: 'bar', def: 1.0, min: 0.3, max: 5, step: 0.1, l: L('Preîncărcare (aer)', 'Pre-charge (gas)') },
    { k: 'fill', t: 'n', u: 'bar', def: 1.5, min: 0.3, max: 5, step: 0.1, l: L('Presiune de umplere la rece', 'Cold fill pressure') },
  ],
  init: (p, env) => ({
    Vw: Math.max(0, (p.volL / 1000) * (1 - (p.pre * BAR + ATM) / (p.fill * BAR + ATM))),
    Tw: env.tTech,
  }),
  build(B, p, rt) {
    const gas = B.node('#gas', { fixedP: true, p: p.fill * BAR, fixedT: rt.st.Tw });
    rt.nodes.gas = gas;
    rt.edges.main = B.edge('main', B.port('in'), gas, { kind: 'cap', cap: 1e-8, virtual: true });
    this.control(rt, { net: B.net });
  },
  control(rt, sim) {
    const { p, st } = rt;
    const Vn = p.volL / 1000;
    const pre = p.pre * BAR + ATM;
    let pAbs;
    let cap;
    if (st.Vw > 0) {
      const vg = Math.max(Vn - st.Vw, 0.02 * Vn);
      pAbs = (pre * Vn) / vg;
      cap = vg / pAbs;
    } else {
      pAbs = Math.max(0.2 * ATM, pre + st.Vw * 1e8);
      cap = 1e-8;
    }
    const node = sim.net.nodes[rt.nodes.gas];
    const changed = Math.abs(node.p - (pAbs - ATM)) > 50;
    if (changed) node.p = pAbs - ATM;
    rt.edges.main.cap = cap;
    return changed;
  },
  post(rt, sim, dt) {
    const { p, st } = rt;
    st.Vw = clamp(st.Vw + rt.edges.main.Q * dt + (rt.expand || 0), -0.002, 0.98 * (p.volL / 1000));
    rt.expand = 0;
  },
  read: (rt, sim) => [
    [L('Presiune instalație', 'System pressure'), fmt.bar(sim.net.nodes[rt.edges.main.a].p)],
    [L('Apă în vas', 'Water in vessel'), `${(rt.st.Vw * 1000).toFixed(2)} L / ${rt.p.volL} L`],
  ],
  badge: (rt, sim) => fmt.bar(sim.net.nodes[rt.edges.main.a].p),
  warn(rt, sim, push) {
    if (rt.st.Vw <= 0) {
      push('warn', L('Presiunea instalației e sub preîncărcarea vasului (vas gol).', 'System pressure is below the vessel pre-charge (vessel empty).'));
    } else if (rt.st.Vw > 0.9 * (rt.p.volL / 1000)) {
      push('warn', L('Vasul de expansiune e aproape plin (subdimensionat).', 'Expansion vessel is almost full (undersized).'));
    }
  },
});

def({
  type: 'sensor',
  cat: 'bound',
  name: L('Senzor (temperatură, presiune, debit)', 'Sensor (temperature, pressure, flow)'),
  short: L('Senzor', 'Sensor'),
  w: 40,
  h: 40,
  ports: P2,
  params: [pDn(25)],
  build: (B, p) => inline(B, p, { kv: KV.ball[p.dn] }),
  read: (rt, sim) => [
    [L('Temperatură', 'Temperature'), fmt.t(rt.edges.main.Tm)],
    [L('Presiune', 'Pressure'), fmt.bar(sim.net.nodes[rt.edges.main.a].p)],
    [L('Debit', 'Flow'), `${fmt.lpm(rt.edges.main.Q)} · ${fmt.m3h(rt.edges.main.Q)}`],
  ],
  badge: (rt, sim) =>
    `${rt.edges.main.Tm.toFixed(1)}° · ${(sim.net.nodes[rt.edges.main.a].p / BAR).toFixed(2)} bar · ${fmt.lpm(rt.edges.main.Q)}`,
});

const gaugeControl = (rt, sim) => {
  const e = rt.edges.main;
  rt.st.pBar = sim.net.nodes[e.a].p / BAR;
  rt.st.T = e.Tm;
  return false;
};
const pScale = {
  k: 'pMax',
  t: 's',
  def: 4,
  opts: [4, 6, 10].map((v) => ({ v, l: L(`0–${v} bar`, `0–${v} bar`) })),
  l: L('Scală presiune', 'Pressure scale'),
};
const tScale = {
  k: 'tMax',
  t: 's',
  def: 120,
  opts: [60, 80, 120].map((v) => ({ v, l: L(`0–${v} °C`, `0–${v} °C`) })),
  l: L('Scală temperatură', 'Temperature scale'),
};
const gaugeBuild = (B, p) => inline(B, p, { kv: KV.ball[p.dn] });
const gaugeRows = (rt, sim) => {
  const e = rt.edges.main;
  return [
    [L('Debit prin țeavă', 'Flow in pipe'), `${fmt.lpm(e.Q)} · ${fmt.m3h(e.Q)}`],
    [L('Viteză', 'Velocity'), `${(Math.abs(e.Q) / ((Math.PI * e.dK * e.dK) / 4)).toFixed(2)} m/s`],
  ];
};

def({
  type: 'manometer',
  cat: 'bound',
  name: L('Manometru', 'Pressure gauge'),
  short: L('Manometru', 'Gauge'),
  w: 40,
  h: 40,
  ports: P2,
  params: [pScale, pDn(25)],
  init: () => ({ pBar: 0, T: 18 }),
  build: gaugeBuild,
  control: gaugeControl,
  read: (rt, sim) => [
    [L('Presiune', 'Pressure'), `${rt.st.pBar.toFixed(2)} bar (${(rt.st.pBar * 10.197).toFixed(1)} mCA)`],
    ...gaugeRows(rt, sim),
  ],
  badge: (rt) => `${rt.st.pBar.toFixed(2)} bar`,
  warn(rt, sim, push) {
    if (rt.st.pBar > rt.p.pMax) push('warn', L('Presiune peste scala manometrului.', 'Pressure beyond the gauge scale.'));
  },
});

def({
  type: 'thermometer',
  cat: 'bound',
  name: L('Termometru', 'Thermometer'),
  short: L('Termometru', 'Thermometer'),
  w: 40,
  h: 40,
  ports: P2,
  params: [tScale, pDn(25)],
  init: () => ({ pBar: 0, T: 18 }),
  build: gaugeBuild,
  control: gaugeControl,
  read: (rt, sim) => [[L('Temperatură', 'Temperature'), fmt.t(rt.st.T)], ...gaugeRows(rt, sim)],
  badge: (rt) => `${rt.st.T.toFixed(1)}°`,
});

def({
  type: 'thermomanometer',
  cat: 'bound',
  name: L('Termomanometru', 'Combined temperature / pressure gauge'),
  short: L('Termomanometru', 'T/P gauge'),
  w: 40,
  h: 40,
  ports: P2,
  params: [pScale, tScale, pDn(25)],
  init: () => ({ pBar: 0, T: 18 }),
  build: gaugeBuild,
  control: gaugeControl,
  read: (rt, sim) => [
    [L('Temperatură', 'Temperature'), fmt.t(rt.st.T)],
    [L('Presiune', 'Pressure'), `${rt.st.pBar.toFixed(2)} bar (${(rt.st.pBar * 10.197).toFixed(1)} mCA)`],
    ...gaugeRows(rt, sim),
  ],
  badge: (rt) => `${rt.st.T.toFixed(1)}° · ${rt.st.pBar.toFixed(2)} bar`,
});

// ---- helpers used by the editor and the network builder ---------------------
export function portsOf(comp) {
  const d = TYPES[comp.type];
  if (!d) return [];
  return typeof d.ports === 'function' ? d.ports(paramsOf(comp)) : d.ports;
}

// Parameters with defaults and "auto" values resolved.
export function paramsOf(comp) {
  const d = TYPES[comp.type];
  const out = {};
  const src = comp.p || {};
  d.params.forEach((ps) => {
    const v = src[ps.k];
    out[ps.k] = v === undefined || v === null || v === '' ? ps.def : v;
  });
  d.params.forEach((ps) => {
    if (out[ps.k] === null && ps.auto) out[ps.k] = ps.auto(out);
  });
  return out;
}

export function defaultParams(type) {
  const d = TYPES[type];
  const p = {};
  d.params.forEach((ps) => {
    if (ps.def !== null) p[ps.k] = ps.def;
  });
  return p;
}

// ---- values worth plotting over time, per part type --------------------------
const tankTrend = (rt) => ({ unit: '°C', s: [[L('Sus', 'Top'), rt.tank.T[rt.tank.n - 1]], [L('Jos', 'Bottom'), rt.tank.T[0]]] });
const TRENDS = {
  hp: (rt, sim) => ({ unit: '°C', s: [[L('Tur', 'Flow'), edgeOutT(rt.edges.main)], [L('Retur', 'Return'), edgeIn(sim, rt.edges.main).T]] }),
  ufh: (rt, sim) => ({ unit: '°C', s: [[L('Tur', 'Flow'), edgeIn(sim, rt.edges.main).T], [L('Retur', 'Return'), edgeOutT(rt.edges.main)]] }),
  radiator: (rt, sim) => ({ unit: '°C', s: [[L('Tur', 'Flow'), edgeIn(sim, rt.edges.main).T], [L('Retur', 'Return'), edgeOutT(rt.edges.main)]] }),
  boiler: tankTrend,
  tank_coil: tankTrend,
  buffer: tankTrend,
  mix3: (rt) => ({ unit: '°C', s: [[L('Amestec', 'Mixed'), rt.edges.mix.cells[0]]] }),
  tap: (rt) => ({ unit: '°C', s: [[L('La robinet', 'At outlet'), rt.edges.main.cells[0]]] }),
  sensor: (rt) => ({ unit: '°C', s: [[L('Temperatură', 'Temperature'), rt.edges.main.Tm]] }),
  thermometer: (rt) => ({ unit: '°C', s: [[L('Temperatură', 'Temperature'), rt.st.T]] }),
  thermomanometer: (rt) => ({ unit: '°C', s: [[L('Temperatură', 'Temperature'), rt.st.T]] }),
  manometer: (rt) => ({ unit: 'bar', minSpan: 0.2, s: [[L('Presiune', 'Pressure'), rt.st.pBar]] }),
  airvent: (rt) => (rt.st.on ? { unit: 'bar', minSpan: 0.2, s: [[L('Presiune', 'Pressure'), rt.st.pBar]] } : null),
  heater: (rt, sim) => ({ unit: '°C', s: [[L('Ieșire', 'Outlet'), edgeOutT(rt.edges.main)], [L('Intrare', 'Inlet'), edgeIn(sim, rt.edges.main).T]] }),
  exp: (rt, sim) => ({ unit: 'bar', minSpan: 0.2, s: [[L('Presiune', 'Pressure'), sim.net.nodes[rt.edges.main.a].p / BAR]] }),
};
export function trendOf(rt, sim) {
  const f = TRENDS[rt.def.type];
  if (f) return f(rt, sim);
  const e = rt.edges.main;
  if (e) return { unit: 'L/min', minSpan: 0.5, s: [[L('Debit', 'Flow'), Math.abs(e.Q) * 60000]] };
  return null;
}
