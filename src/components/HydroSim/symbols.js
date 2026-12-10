import React from 'react';
import { tempColor } from './geometry';

// Schematic symbols, drawn around (0,0) in the component's own frame.
// `rot` is passed so text can be kept upright.

const body = { fill: 'var(--hs-body)', stroke: 'currentColor', strokeWidth: 1.6, strokeLinejoin: 'round' };
const line = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' };
const pipeLine = (T) => ({ fill: 'none', stroke: tempColor(T), strokeWidth: 4, strokeLinecap: 'round', strokeLinejoin: 'round' });

const Upright = ({ rot, x = 0, y = 0, children }) => (
  <g transform={`translate(${x} ${y}) rotate(${-(rot || 0) * 90})`}>{children}</g>
);

const Txt = ({ children, size = 8, ...rest }) => (
  <text textAnchor="middle" dominantBaseline="central" fontSize={size} fill="currentColor" stroke="none" fontWeight="600" {...rest}>
    {children}
  </text>
);

const stubs = (T, x = 20, inner = 12) => (
  <>
    <line x1={-x} y1="0" x2={-inner} y2="0" {...pipeLine(T)} />
    <line x1={inner} y1="0" x2={x} y2="0" {...pipeLine(T)} />
  </>
);

const bowtie = (fill) => <polygon points="-12,-8 12,8 12,-8 -12,8" {...body} fill={fill} />;

const tankLayers = (id, tank, x, y, w, h, rx) => {
  const N = tank.n;
  const lh = h / N;
  return (
    <>
      <clipPath id={`hs-clip-${id}`}>
        <rect x={x} y={y} width={w} height={h} rx={rx} />
      </clipPath>
      <g clipPath={`url(#hs-clip-${id})`}>
        {Array.from(tank.T).map((t, k) => (
          // eslint-disable-next-line react/no-array-index-key
          <rect key={k} x={x} y={y + h - (k + 1) * lh - 0.3} width={w} height={lh + 0.6} fill={tempColor(t)} />
        ))}
      </g>
      <rect x={x} y={y} width={w} height={h} rx={rx} fill="none" stroke="currentColor" strokeWidth="1.8" />
    </>
  );
};

const mainT = (rt) => (rt.edges.main ? rt.edges.main.Tm : 18);

// Dial on a pipe. Needles sweep 240 degrees from lower-left (zero) to lower-right (full scale).
const needle = (frac, color, len, width) => {
  const a = (-120 + 240 * Math.max(0, Math.min(1, frac))) * (Math.PI / 180);
  return <line x1="0" y1="-7" x2={Math.sin(a) * len} y2={-7 - Math.cos(a) * len} stroke={color} strokeWidth={width} strokeLinecap="round" />;
};
const gauge = (rt, { p, t }) => {
  const st = rt.st || {};
  const pMax = rt.p.pMax || 4;
  const tMax = rt.p.tMax || 120;
  return (
    <>
      <line x1="-20" y1="0" x2="20" y2="0" {...pipeLine(mainT(rt))} />
      <rect x="-3" y="-1" width="6" height="6" {...body} />
      <circle cx="0" cy="-7" r="11.5" {...body} />
      {[0, 0.25, 0.5, 0.75, 1].map((f) => {
        const a = (-120 + 240 * f) * (Math.PI / 180);
        return <line key={f} x1={Math.sin(a) * 8.5} y1={-7 - Math.cos(a) * 8.5} x2={Math.sin(a) * 10.5} y2={-7 - Math.cos(a) * 10.5} stroke="currentColor" strokeWidth="1" />;
      })}
      {t && needle((st.T ?? 18) / tMax, '#dc2626', p ? 6.5 : 8.5, 1.8)}
      {p && needle((st.pBar ?? 0) / pMax, 'currentColor', 8.5, 1.5)}
      <circle cx="0" cy="-7" r="1.6" fill="currentColor" stroke="none" />
    </>
  );
};

export const SYMBOLS = {
  hp: ({ rt, rot }) => {
    const { st, p } = rt;
    const led = !p.on ? 'var(--ink-muted)' : st.fault ? '#dc2626' : st.running ? '#16a34a' : '#eab308';
    const e = rt.edges.main;
    return (
      <>
        <line x1="48" y1="-20" x2="60" y2="-20" {...pipeLine(e.Q >= 0 ? e.cells[e.n - 1] : e.cells[0])} />
        <line x1="48" y1="20" x2="60" y2="20" {...pipeLine(e.Q >= 0 ? e.cells[0] : e.cells[e.n - 1])} />
        <rect x="-60" y="-40" width="108" height="80" rx="6" {...body} />
        <circle cx="-22" cy="0" r="27" {...line} />
        <g transform="translate(-22 0)">
          <g className={st.running && st.P > 0 ? 'hs-spin' : ''}>
            {[0, 120, 240].map((a) => (
              <path key={a} d="M0 0 C 6 -8 14 -10 20 -6 C 16 0 8 4 0 0 Z" transform={`rotate(${a})`} fill="currentColor" opacity="0.55" stroke="none" />
            ))}
            <circle r="3" fill="currentColor" stroke="none" />
          </g>
        </g>
        <circle cx="34" cy="-28" r="4" fill={led} stroke="currentColor" strokeWidth="0.8" />
        <Upright rot={rot} x={28} y={4}>
          <Txt size={9}>{`${(st.P / 1000).toFixed(1)}`}</Txt>
          <Txt size={6.5} y={10}>
            kW
          </Txt>
        </Upright>
      </>
    );
  },

  heater: ({ rt }) => (
    <>
      {stubs(mainT(rt), 40, 28)}
      <rect x="-28" y="-11" width="56" height="22" rx="3" {...body} />
      <polyline points="-22,0 -16,-6 -8,6 0,-6 8,6 16,-6 22,0" {...line} stroke={rt.st.P > 10 ? 'var(--accent)' : 'currentColor'} />
    </>
  ),

  boiler: ({ rt, id }) => (
    <>
      <line x1="0" y1="-80" x2="0" y2="-70" {...pipeLine(rt.tank.T[rt.tank.n - 1])} />
      <line x1="0" y1="70" x2="0" y2="80" {...pipeLine(rt.tank.T[0])} />
      {rt.p.recPort && <line x1="30" y1="-20" x2="40" y2="-20" {...pipeLine(rt.tank.T[6])} />}
      {tankLayers(id, rt.tank, -30, -70, 60, 140, 22)}
      {rt.p.heaterKW > 0 && (
        <polyline
          points="-14,46 -8,38 0,50 8,38 14,46"
          {...line}
          strokeWidth="2.2"
          stroke={rt.st.heatOn ? '#fff' : 'rgba(255,255,255,0.45)'}
        />
      )}
    </>
  ),

  tank_coil: ({ rt, id }) => (
    <>
      <line x1="0" y1="-80" x2="0" y2="-70" {...pipeLine(rt.tank.T[rt.tank.n - 1])} />
      <line x1="0" y1="70" x2="0" y2="80" {...pipeLine(rt.tank.T[0])} />
      <line x1="30" y1="-20" x2="40" y2="-20" {...pipeLine(rt.tank.T[6])} />
      {tankLayers(id, rt.tank, -30, -70, 60, 140, 22)}
      <path d="M-40 0 H 14 L -14 10 L 14 20 L -14 30 L 14 40 H -40" fill="none" stroke="var(--hs-body)" strokeWidth="5.5" strokeLinejoin="round" />
      <path d="M-40 0 H 14 L -14 10 L 14 20 L -14 30 L 14 40 H -40" {...pipeLine(rt.edges.coil.Tm)} strokeWidth="3" />
    </>
  ),

  buffer: ({ rt, id }) => (
    <>
      {[-40, 40].map((y) => (
        <React.Fragment key={y}>
          <line x1="-40" y1={y} x2="-30" y2={y} {...pipeLine(rt.tank.T[y < 0 ? rt.tank.n - 1 : 0])} />
          <line x1="30" y1={y} x2="40" y2={y} {...pipeLine(rt.tank.T[y < 0 ? rt.tank.n - 1 : 0])} />
        </React.Fragment>
      ))}
      {tankLayers(id, rt.tank, -30, -56, 60, 112, 12)}
    </>
  ),

  pump: ({ rt }) => {
    const on = rt.edges.main.on;
    return (
      <>
        {stubs(mainT(rt), 20, 14)}
        <circle r="14" {...body} />
        <polygon points="-6,-9 10,0 -6,9" {...body} fill={on ? 'var(--accent)' : 'var(--hs-body)'} />
      </>
    );
  },

  valve_ball: ({ rt }) => {
    const open = rt.p.open / 100;
    return (
      <>
        {stubs(mainT(rt))}
        <line x1="0" y1="0" x2="0" y2="-13" {...line} />
        <line x1={-7} y1="-13" x2={7} y2="-13" {...line} strokeWidth="2.4" transform={`rotate(${(1 - open) * 90} 0 -13)`} />
        {bowtie(open < 0.01 ? 'currentColor' : 'var(--hs-body)')}
        {open >= 0.01 && open < 0.99 && <polygon points="-12,-8 0,0 -12,8" fill="currentColor" stroke="none" opacity="0.5" />}
      </>
    );
  },

  valve_bal: ({ rt }) => (
    <>
      {stubs(mainT(rt))}
      <line x1="0" y1="0" x2="0" y2="-11" {...line} />
      <circle cx="0" cy="-14" r="3.5" {...body} />
      {bowtie('var(--hs-body)')}
      <line x1="-9" y1="9" x2="9" y2="-9" {...line} strokeWidth="1.2" />
    </>
  ),

  valve_zone: ({ rt, rot }) => (
    <>
      {stubs(mainT(rt))}
      <line x1="0" y1="0" x2="0" y2="-9" {...line} />
      <rect x="-7" y="-20" width="14" height="11" rx="2" {...body} />
      <Upright rot={rot} x={0} y={-14.5}>
        <Txt size={7}>M</Txt>
      </Upright>
      {bowtie(rt.p.open ? 'var(--hs-body)' : 'currentColor')}
    </>
  ),

  check: ({ rt }) => (
    <>
      {stubs(mainT(rt))}
      <polygon points="-11,-8 -11,8 7,0" {...body} fill={rt.edges.main.Q > 1e-7 ? 'var(--hs-body)' : 'currentColor'} />
      <line x1="8" y1="-9" x2="8" y2="9" {...line} strokeWidth="2.4" />
    </>
  ),

  mix3: ({ rt, rot }) => {
    const tH = rt.edges.hot.cells[0];
    const tC = rt.edges.cold.cells[0];
    const tM = rt.edges.mix.cells[0];
    return (
      <>
        <line x1="-20" y1="0" x2="-12" y2="0" {...pipeLine(tH)} />
        <line x1="12" y1="0" x2="20" y2="0" {...pipeLine(tM)} />
        <line x1="0" y1="12" x2="0" y2="20" {...pipeLine(tC)} />
        <polygon points="-12,-8 -12,8 0,0" {...body} fill={tempColor(tH)} />
        <polygon points="12,-8 12,8 0,0" {...body} fill={tempColor(tM)} />
        <polygon points="-8,12 8,12 0,0" {...body} fill={tempColor(tC)} />
        <line x1="0" y1="0" x2="0" y2="-8" {...line} />
        <circle cx="0" cy="-13" r="5.5" {...body} />
        <Upright rot={rot} x={0} y={-13}>
          <Txt size={7}>T</Txt>
        </Upright>
      </>
    );
  },

  div3: ({ rt, rot }) => {
    const { pos } = rt.st;
    return (
      <>
        <line x1="-20" y1="0" x2="-12" y2="0" {...pipeLine(rt.edges.ab.Tm)} />
        <line x1="12" y1="0" x2="20" y2="0" {...pipeLine(rt.edges.a.Tm)} />
        <line x1="0" y1="12" x2="0" y2="20" {...pipeLine(rt.edges.b.Tm)} />
        <polygon points="-12,-8 -12,8 0,0" {...body} />
        <polygon points="12,-8 12,8 0,0" {...body} fill={pos > 0.995 ? 'currentColor' : 'var(--hs-body)'} />
        <polygon points="-8,12 8,12 0,0" {...body} fill={pos < 0.005 ? 'currentColor' : 'var(--hs-body)'} />
        <line x1="0" y1="0" x2="0" y2="-8" {...line} />
        <rect x="-7" y="-19" width="14" height="11" rx="2" {...body} />
        <Upright rot={rot} x={0} y={-13.5}>
          <Txt size={7}>M</Txt>
        </Upright>
      </>
    );
  },

  filter_y: ({ rt }) => (
    <>
      {stubs(mainT(rt))}
      <rect x="-12" y="-7" width="24" height="14" rx="2" {...body} />
      <path d="M-4 7 L 6 17 L 11 12 L 1 2" {...body} />
      <line x1="-8" y1="5" x2="8" y2="-5" {...line} strokeDasharray="2 2" strokeWidth="1.2" />
    </>
  ),

  filter_mag: ({ rt }) => (
    <>
      {stubs(mainT(rt))}
      <rect x="-12" y="-11" width="24" height="22" rx="4" {...body} />
      <path d="M-6 -5 V 2 A 6 6 0 0 0 6 2 V -5" {...line} strokeWidth="3" />
      <line x1="-8" y1="-5" x2="-4" y2="-5" stroke="#dc2626" strokeWidth="3" />
      <line x1="4" y1="-5" x2="8" y2="-5" stroke="#2563eb" strokeWidth="3" />
    </>
  ),

  airsep: ({ rt }) => (
    <>
      {stubs(mainT(rt))}
      <rect x="-11" y="-8" width="22" height="16" rx="3" {...body} />
      <line x1="0" y1="-8" x2="0" y2="-13" {...line} />
      <circle cx="0" cy="-16" r="3" {...body} />
      <circle cx="-4" cy="1" r="1.4" fill="currentColor" stroke="none" />
      <circle cx="3" cy="-2" r="1.4" fill="currentColor" stroke="none" />
    </>
  ),

  antifreeze: ({ rt }) => (
    <>
      {stubs(mainT(rt))}
      <rect x="-12" y="-10" width="24" height="20" rx="3" {...body} />
      {[0, 60, 120].map((a) => (
        <line key={a} x1="-7" y1="0" x2="7" y2="0" transform={`rotate(${a})`} {...line} stroke="#2563eb" strokeWidth="1.4" />
      ))}
    </>
  ),

  safety: ({ rt }) => (
    <>
      <line x1="0" y1="20" x2="0" y2="8" {...pipeLine(18)} />
      <polygon points="-7,8 7,8 0,-2" {...body} />
      <polygon points="10,-9 10,5 0,-2" {...body} fill={rt.edges.main.Q > 1e-7 ? '#dc2626' : 'var(--hs-body)'} />
      <polyline points="0,-2 0,-6 -4,-8 4,-11 -4,-14 4,-17 0,-19" {...line} strokeWidth="1.2" />
    </>
  ),

  tee: ({ rt }) => (
    <>
      <line x1="-20" y1="0" x2="0" y2="0" {...pipeLine(rt.edges.a.Tm)} />
      <line x1="0" y1="0" x2="20" y2="0" {...pipeLine(rt.edges.b.Tm)} />
      <line x1="0" y1="0" x2="0" y2="20" {...pipeLine(rt.edges.c.Tm)} />
      <circle r="4" fill="currentColor" stroke="none" />
    </>
  ),

  elbow: ({ rt }) => (
    <>
      <path d="M-20 0 H -8 Q 0 0 0 8 V 20" {...pipeLine(mainT(rt))} />
      <path d="M-9 -3 A 12 12 0 0 1 3 9" {...line} strokeWidth="1.2" />
    </>
  ),

  reducer: ({ rt }) => (
    <>
      {stubs(mainT(rt))}
      <polygon points="-12,-9 12,-5 12,5 -12,9" {...body} />
    </>
  ),

  ufh: ({ rt, id }) => {
    const e = rt.edges.main;
    const cells = Array.from(e.cells);
    const fwd = e.Q >= 0;
    return (
      <>
        <defs>
          <linearGradient id={`hs-ufh-${id}`} gradientUnits="userSpaceOnUse" x1="-80" y1="0" x2="80" y2="0">
            {cells.map((t, i) => (
              // eslint-disable-next-line react/no-array-index-key
              <stop key={i} offset={`${((i + 0.5) / cells.length) * 100}%`} stopColor={tempColor(t)} />
            ))}
          </linearGradient>
        </defs>
        <rect x="-66" y="-34" width="132" height="68" rx="6" {...body} fill={tempColor(rt.st.slabT)} fillOpacity="0.16" />
        <path
          d="M-80 0 H -56 V -22 H -40 V 22 H -24 V -22 H -8 V 22 H 8 V -22 H 24 V 22 H 40 V -22 H 56 V 0 H 80"
          fill="none"
          stroke={`url(#hs-ufh-${id})`}
          strokeWidth="4"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        <polygon points={fwd ? '-72,-5 -64,0 -72,5' : '-64,-5 -72,0 -64,5'} fill="currentColor" stroke="none" opacity="0.7" />
      </>
    );
  },

  radiator: ({ rt }) => (
    <>
      {stubs(mainT(rt), 60, 44)}
      <rect x="-44" y="-22" width="88" height="44" rx="4" {...body} fill={tempColor(mainT(rt))} fillOpacity="0.35" />
      {[-33, -22, -11, 0, 11, 22, 33].map((x) => (
        <line key={x} x1={x} y1="-16" x2={x} y2="16" {...line} strokeWidth="1.2" />
      ))}
    </>
  ),

  tap: ({ rt }) => {
    const e = rt.edges.main;
    const open = rt.p.open >= 1;
    const t = e.cells[0];
    return (
      <>
        <path d="M-20 0 H 4 Q 11 0 11 7 V 10" {...pipeLine(t)} />
        <line x1="-4" y1="-2" x2="-4" y2="-10" {...line} />
        <line x1="-10" y1="-10" x2="2" y2="-10" {...line} strokeWidth="2.4" transform={`rotate(${open ? 0 : 90} -4 -10)`} />
        {open && Math.abs(e.Q) > 1e-7 && <line className="hs-drip" x1="11" y1="12" x2="11" y2="20" stroke={tempColor(t)} strokeWidth="3" strokeLinecap="round" strokeDasharray="3 3" />}
      </>
    );
  },

  mains: ({ rt }) => (
    <>
      <line x1="8" y1="0" x2="20" y2="0" {...pipeLine(rt.p.tC)} />
      <circle cx="-4" cy="0" r="12" {...body} />
      <path d="M-11 0 H 2 M -3 -5 L 3 0 L -3 5" {...line} stroke={tempColor(rt.p.tC)} strokeWidth="2.2" />
    </>
  ),

  exp: ({ rt }) => {
    const fill = Math.max(0, Math.min(1, rt.st.Vw / (rt.p.volL / 1000)));
    return (
      <>
        <line x1="0" y1="-20" x2="0" y2="-11" {...pipeLine(18)} />
        <clipPath id={`hs-exp-${rt.comp.id}`}>
          <circle cx="0" cy="3" r="13" />
        </clipPath>
        <circle cx="0" cy="3" r="13" {...body} />
        <rect x="-13" y="-10" width="26" height={26 * fill} fill="rgba(56,189,248,0.55)" clipPath={`url(#hs-exp-${rt.comp.id})`} />
        <path d={`M-13 ${-10 + 26 * fill} q 6.5 5 13 0 t 13 0`} {...line} strokeWidth="1.2" clipPath={`url(#hs-exp-${rt.comp.id})`} />
        <circle cx="0" cy="3" r="13" {...line} />
      </>
    );
  },

  sensor: ({ rt, rot }) => (
    <>
      <line x1="-20" y1="0" x2="20" y2="0" {...pipeLine(mainT(rt))} />
      <circle r="9" {...body} />
      <Upright rot={rot}>
        <Txt size={8}>T</Txt>
      </Upright>
    </>
  ),

  check_swing: ({ rt }) => {
    const open = rt.edges.main.Q > 1e-7;
    return (
      <>
        {stubs(mainT(rt))}
        <rect x="-12" y="-9" width="24" height="18" rx="3" {...body} />
        <circle cx="-3" cy="-9" r="2.2" fill="currentColor" stroke="none" />
        <line x1="-3" y1="-9" x2="-3" y2="8" {...line} strokeWidth="2.6" transform={`rotate(${open ? -55 : 0} -3 -9)`} />
        <path d="M3 4 H 9 M 6.5 1.5 L 9 4 L 6.5 6.5" {...line} strokeWidth="1.1" />
      </>
    );
  },

  airvent: () => (
    <>
      <line x1="0" y1="20" x2="0" y2="11" {...pipeLine(18)} />
      <rect x="-8" y="-11" width="16" height="22" rx="4" {...body} />
      <rect x="-3.5" y="-17" width="7" height="6" rx="1.5" {...body} />
      <line x1="8" y1="-5" x2="12" y2="-5" {...line} />
      <circle cx="-2.5" cy="3" r="1.5" fill="currentColor" stroke="none" opacity="0.6" />
      <circle cx="2.5" cy="-2" r="1.2" fill="currentColor" stroke="none" opacity="0.6" />
      <circle cx="-1" cy="-6" r="1" fill="currentColor" stroke="none" opacity="0.6" />
    </>
  ),

  manometer: ({ rt }) => gauge(rt, { p: true }),
  thermometer: ({ rt }) => gauge(rt, { t: true }),
  thermomanometer: ({ rt }) => gauge(rt, { p: true, t: true }),
};

export function Symbol({ rt, rot }) {
  const draw = SYMBOLS[rt.def.type];
  if (!draw) return <rect x="-15" y="-15" width="30" height="30" {...body} />;
  return draw({ rt, rot, id: rt.comp.id });
}

// Static thumbnails for the palette: simplified, no live state.
export function Thumb({ type, def }) {
  const s = Math.min(34 / def.w, 34 / def.h, 0.9);
  const fake = {
    def,
    comp: { id: `thumb-${type}` },
    p: PALETTE_P[type] || {},
    st: { P: 0, pos: 0, slabT: 22, Vw: 0.005, heatOn: false, running: false, pBar: 1.5, T: 45 },
    edges: new Proxy({}, { get: () => ({ Q: 1e-4, Tm: 35, n: 1, cells: [35], on: true }) }),
    tank: { n: 10, T: [18, 22, 28, 34, 40, 44, 47, 49, 50, 50] },
  };
  if (type === 'ufh') fake.edges = { main: { Q: 1, n: 6, cells: [38, 36, 34, 32, 30, 29] } };
  if (type === 'hp') fake.edges = { main: { Q: 1, n: 2, cells: [28, 35] } };
  return (
    <svg className="hs-thumb" width="40" height="40" viewBox="-20 -20 40 40" aria-hidden="true">
      <g transform={`scale(${s})`}>
        <Symbol rt={fake} rot={0} />
      </g>
    </svg>
  );
}

const PALETTE_P = {
  hp: { on: true },
  boiler: { heaterKW: 1, recPort: false },
  valve_ball: { open: 100 },
  valve_zone: { open: true },
  tap: { open: 100 },
  mains: { tC: 10 },
  exp: { volL: 18 },
};
