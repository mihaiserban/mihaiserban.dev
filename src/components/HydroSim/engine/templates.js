// Ready-made systems. "mine" mirrors the owner's house as far as it is known;
// everything marked `assumed` below is a placeholder to be corrected in the UI.

import { L } from './catalog.js';

function builder() {
  const comps = [];
  const pipes = [];
  let n = 0;
  const c = (id, type, x, y, o = {}) => {
    comps.push({ id, type, x, y, rot: o.rot || 0, name: o.name || '', p: o.p || {} });
  };
  const pipe = (from, to, o = {}) => {
    const [fc, fp] = from.split('.');
    const [tc, tp] = to.split('.');
    n += 1;
    const pp = {
      id: `p${n}`,
      from: { c: fc, p: fp },
      to: { c: tc, p: tp },
      mat: o.mat || 'pex',
      size: o.size || '26x3',
      len: o.len ?? 1,
      ins: o.ins ?? 9,
      elbows: o.elbows ?? 0,
      env: o.env || 'tech',
    };
    if (o.mid != null) pp.mid = o.mid;
    pipes.push(pp);
  };
  return { comps, pipes, c, pipe };
}

const HOUSE_ENV = {
  tOut: -5,
  tTech: 18,
  pStatic: 1.5,
  building: { mode: 'dynamic', tRoom: 20, hLoss: 210, capMJ: 80, gains: 500 },
};

function heatingMine(b) {
  const { c, pipe } = b;
  const main = { mat: 'pex', size: '32x3', ins: 13 };
  const out = { ...main, env: 'out', ins: 19 };
  const br = { mat: 'pex', size: '26x3', ins: 9 };
  c('hp', 'hp', 140, 300, { name: 'Hyundai R32 14 kW', p: { pMax: 14, pMin: 4.5, setMode: 'curve' } });
  c('af1', 'antifreeze', 260, 280, { p: { dn: 32 } });
  c('af2', 'antifreeze', 260, 320, { p: { dn: 32 } });
  c('ts', 'tee', 460, 200, { p: { dn: 32 } });
  c('p1', 'pump', 540, 200, { name: 'ALPHA2 #1', p: { h0: 6, qmax: 3.4, mode: 'const', speed: 100 } });
  c('ufh1', 'ufh', 700, 200, { name: 'Pardoseală parter', p: { circuits: 12, len: 994, area: 100, pd: 12 } });
  c('e1', 'elbow', 460, 380, { rot: 2, p: { dn: 32 } });
  c('p2', 'pump', 540, 380, { name: 'ALPHA2 #2', p: { h0: 6, qmax: 3.4, mode: 'const', speed: 100 } });
  c('ufh2', 'ufh', 700, 380, { name: 'Pardoseală etaj', p: { circuits: 12, len: 994, area: 100, pd: 12 } });
  c('e2', 'elbow', 860, 200, { p: { dn: 32 } });
  c('tr', 'tee', 860, 380, { rot: 1, p: { dn: 32 } });
  c('fm', 'filter_mag', 700, 500, { rot: 2, p: { dn: 32 } });
  c('ty', 'tee', 580, 500, { p: { dn: 32 } });
  c('sv', 'safety', 580, 560, { rot: 2, p: { pSet: 3 } });
  c('tx', 'tee', 480, 500, { p: { dn: 32 } });
  c('ev', 'exp', 480, 560, { p: { volL: 18, pre: 1.0, fill: 1.5 } });

  pipe('hp.sup', 'af1.a', { ...out, len: 0.5 });
  pipe('af1.b', 'ts.a', { ...out, len: 4, elbows: 2, mid: 340 });
  pipe('ts.b', 'p1.a', { ...br, len: 1 });
  pipe('p1.b', 'ufh1.in', { ...br, len: 2 });
  pipe('ts.c', 'e1.b', { ...main, len: 3 });
  pipe('e1.a', 'p2.a', { ...br, len: 1 });
  pipe('p2.b', 'ufh2.in', { ...br, len: 2 });
  pipe('ufh1.out', 'e2.a', { ...br, len: 2 });
  pipe('e2.b', 'tr.a', { ...main, len: 3 });
  pipe('ufh2.out', 'tr.c', { ...br, len: 2 });
  pipe('tr.b', 'fm.a', { ...main, len: 2, elbows: 1 });
  pipe('fm.b', 'ty.b', { ...main, len: 1 });
  pipe('ty.c', 'sv.in', { mat: 'cu', size: '18x1', len: 0.3, ins: 0 });
  pipe('ty.a', 'tx.b', { ...main, len: 0.5 });
  pipe('tx.c', 'ev.in', { mat: 'cu', size: '18x1', len: 0.5, ins: 0 });
  pipe('tx.a', 'af2.b', { ...out, len: 4, elbows: 2, mid: 340 });
  pipe('af2.a', 'hp.ret', { ...out, len: 0.5 });
}

function dhwMine(b, fixed) {
  const { c, pipe } = b;
  const d20 = { mat: 'ppr', size: '20x3.4', ins: 9 };
  const d25 = { mat: 'ppr', size: '25x4.2', ins: 9 };
  const bx = fixed ? 360 : 280;
  c('m', 'mains', 80, 940, { p: { pBar: 3, tC: 10 } });
  c('v1', 'valve_ball', 160, 940, { p: { dn: 20 } });
  if (fixed) c('cv1', 'check', 250, 940, { name: 'Sens rece', p: { dn: 20 } });
  c('t1', 'tee', bx, 940, { rot: 2, p: { dn: 20 } });
  c('bo', 'boiler', bx, 820, {
    name: 'Atlas ATHW-20a/200L',
    p: { vol: 200, heaterKW: 1.8, cop: 3, tSet: 50, hyst: 5, tInit: 50, recPort: false },
  });
  if (!fixed) c('cv1', 'check', 380, 940, { name: 'Sens rece', p: { dn: 20 } });
  c('t2', 'tee', 520, 940, { rot: 2, p: { dn: 20 } });
  c('mx', 'mix3', 520, 680, { name: 'ESBE VTA322', p: { kvs: 1.5, tSet: 45 } });
  c('t3', 'tee', 700, 680, { p: { dn: 20 } });
  c('tap1', 'tap', 700, 760, { rot: 1, name: 'Bucătărie', p: { open: 0 } });
  c('t4', 'tee', 860, 680, { p: { dn: 20 } });
  c('tap2', 'tap', 860, 760, { rot: 1, name: 'Baie', p: { open: 0 } });
  c('v2', 'valve_ball', 900, 940, { rot: 2, p: { dn: 15 } });
  c('fy', 'filter_y', 800, 940, { rot: 2, p: { dn: 15 } });
  c('cv2', 'check', 700, 940, { rot: 2, name: 'Sens retur', p: { dn: 15 } });
  c('pr', 'pump', 620, 940, {
    rot: 2,
    name: 'COMFORT 15-14',
    p: { h0: 1.2, qmax: 0.6, dn: 15, mode: 'const', speed: 100 },
  });

  pipe('m.out', 'v1.a', { ...d25, len: 1 });
  if (fixed) {
    pipe('v1.b', 'cv1.a', { ...d25, len: 0.3 });
    pipe('cv1.b', 't1.b', { ...d25, len: 0.5 });
    pipe('t1.a', 't2.b', { ...d20, len: 1 });
  } else {
    pipe('v1.b', 't1.b', { ...d25, len: 1 });
    pipe('t1.a', 'cv1.a', { ...d20, len: 0.5 });
    pipe('cv1.b', 't2.b', { ...d20, len: 0.5 });
  }
  pipe('t1.c', 'bo.cold', { ...d25, len: 0.5 });
  pipe('t2.c', 'mx.cold', { ...d20, len: 1 });
  pipe('bo.hot', 'mx.hot', { ...d25, len: 1, elbows: 1 });
  pipe('mx.mix', 't3.a', { ...d20, len: 10, elbows: 4 });
  pipe('t3.c', 'tap1.in', { ...d20, len: 2, elbows: 2 });
  pipe('t3.b', 't4.a', { ...d20, len: 8, elbows: 3 });
  pipe('t4.c', 'tap2.in', { ...d20, len: 2, elbows: 2 });
  pipe('t4.b', 'v2.a', { ...d20, len: 16, elbows: 6 });
  pipe('v2.b', 'fy.a', { ...d20, len: 0.3 });
  pipe('fy.b', 'cv2.a', { ...d20, len: 0.3 });
  pipe('cv2.b', 'pr.a', { ...d20, len: 0.3 });
  pipe('pr.b', 't2.a', { ...d20, len: 0.5 });
}

function mine(fixed) {
  const b = builder();
  heatingMine(b);
  dhwMine(b, fixed);
  return { version: 1, comps: b.comps, pipes: b.pipes, env: HOUSE_ENV };
}

function hpDhw() {
  const b = builder();
  const { c, pipe } = b;
  const main = { mat: 'pex', size: '32x3', ins: 13 };
  c('hp', 'hp', 140, 300, { p: { pMax: 9, pMin: 3, minFlow: 0.6, dhwTank: 'tc', dhwValve: 'dv' } });
  c('p', 'pump', 300, 280, { p: { h0: 7, qmax: 3.5 } });
  c('dv', 'div3', 440, 280, { p: { dn: 25 } });
  c('ufh', 'ufh', 620, 280, { p: { circuits: 12, len: 1000, area: 110 } });
  c('tc', 'tank_coil', 580, 580, { p: { vol: 300, tInit: 40 } });
  c('tr', 'tee', 420, 740, { rot: 2, p: { dn: 32 } });
  c('te', 'tee', 320, 740, { p: { dn: 32 } });
  c('ev', 'exp', 320, 820, { p: { volL: 25 } });
  c('m', 'mains', 660, 680, { rot: 2 });
  c('tap', 'tap', 520, 380, { rot: 2, name: 'Duș', p: { open: 0 } });
  pipe('hp.sup', 'p.a', { ...main, len: 3, env: 'out', ins: 19 });
  pipe('p.b', 'dv.ab', { ...main, len: 1 });
  pipe('dv.a', 'ufh.in', { ...main, len: 3 });
  pipe('dv.b', 'tc.ci', { ...main, len: 3, elbows: 2 });
  pipe('tc.co', 'tr.c', { ...main, len: 3, elbows: 2 });
  pipe('ufh.out', 'tr.a', { ...main, len: 5, elbows: 2 });
  pipe('tr.b', 'te.b', { ...main, len: 1 });
  pipe('te.c', 'ev.in', { mat: 'cu', size: '18x1', len: 0.5, ins: 0 });
  pipe('te.a', 'hp.ret', { ...main, len: 4, elbows: 2, env: 'out', ins: 19 });
  pipe('m.out', 'tc.cold', { mat: 'ppr', size: '25x4.2', len: 1 });
  pipe('tc.hot', 'tap.in', { mat: 'ppr', size: '20x3.4', len: 6, elbows: 3 });
  return {
    version: 1,
    comps: b.comps,
    pipes: b.pipes,
    env: { tOut: 0, tTech: 18, pStatic: 1.5, building: { mode: 'dynamic', tRoom: 20, hLoss: 150, capMJ: 50, gains: 300 } },
  };
}

export const TEMPLATES = [
  {
    id: 'mine',
    l: L('Instalația mea (PC + pardoseală, ACM cu recirculare)', 'My system (HP + underfloor, DHW with recirculation)'),
    make: () => mine(false),
  },
  {
    id: 'mine-fixed',
    l: L('Instalația mea — recirculare legată și la boiler', 'My system — recirculation also tied to the cylinder'),
    make: () => mine(true),
  },
  {
    id: 'hp-dhw',
    l: L('Exemplu: PC + vană 3 căi + boiler cu serpentină', 'Example: HP + 3-way valve + coil cylinder'),
    make: hpDhw,
  },
  {
    id: 'empty',
    l: L('Schemă goală', 'Empty canvas'),
    make: () => ({ version: 1, comps: [], pipes: [], env: HOUSE_ENV }),
  },
];

export function makeTemplate(id) {
  const t = TEMPLATES.find((x) => x.id === id) || TEMPLATES[0];
  return JSON.parse(JSON.stringify(t.make()));
}
