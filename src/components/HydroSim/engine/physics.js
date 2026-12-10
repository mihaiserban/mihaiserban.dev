// Water properties, friction and pipe tables used by the hydronic simulator.
// SI units internally: Pa, m3/s, m, kg, W, degC.

export const G = 9.80665;
export const CP = 4186; // J/(kg K)
export const BAR = 1e5;
export const ATM = 101325;

const clampT = (t) => (t < 0 ? 0 : t > 100 ? 100 : t);

// Density of liquid water, kg/m3 (0..100 degC).
export function rho(T) {
  const t = clampT(T);
  return 1000 * (1 - ((t + 288.9414) / (508929.2 * (t + 68.12963))) * (t - 3.9863) ** 2);
}

// Dynamic viscosity of water, Pa s.
export function mu(T) {
  const t = clampT(T);
  return 2.414e-5 * 10 ** (247.8 / (t + 133.15));
}

// Darcy friction factor (laminar, Swamee-Jain turbulent, linear blend in between).
export function frictionFactor(Re, relRough) {
  const re = Re < 1 ? 1 : Re;
  if (re < 2000) return 64 / re;
  const sj = (r) => 0.25 / Math.log10(relRough / 3.7 + 5.74 / r ** 0.9) ** 2;
  if (re > 4000) return sj(re);
  const fl = 64 / 2000;
  return fl + (sj(4000) - fl) * ((re - 2000) / 2000);
}

// Nominal bore used for K-type losses and default volumes of fittings.
export const DN_D = { 15: 0.015, 20: 0.02, 25: 0.025, 32: 0.032, 40: 0.04 };

// Pipe catalogue: outer diameter x wall (mm) -> inner diameter. Standard dimensions.
// eps = absolute roughness in mm.
export const PIPE_MATERIALS = {
  pex: { ro: 'PEX / PE-RT / multistrat', en: 'PEX / PE-RT / multilayer', eps: 0.007 },
  ppr: { ro: 'PPR PN20', en: 'PPR PN20', eps: 0.007 },
  cu: { ro: 'Cupru', en: 'Copper', eps: 0.0015 },
  steel: { ro: 'Oțel', en: 'Steel', eps: 0.045 },
};

export const PIPE_SIZES = {
  pex: [
    { id: '16x2', od: 16, d: 12 },
    { id: '20x2', od: 20, d: 16 },
    { id: '26x3', od: 26, d: 20 },
    { id: '32x3', od: 32, d: 26 },
    { id: '40x3.5', od: 40, d: 33 },
  ],
  ppr: [
    { id: '20x3.4', od: 20, d: 13.2 },
    { id: '25x4.2', od: 25, d: 16.6 },
    { id: '32x5.4', od: 32, d: 21.2 },
    { id: '40x6.7', od: 40, d: 26.6 },
  ],
  cu: [
    { id: '15x1', od: 15, d: 13 },
    { id: '18x1', od: 18, d: 16 },
    { id: '22x1', od: 22, d: 20 },
    { id: '28x1', od: 28, d: 26 },
    { id: '35x1.5', od: 35, d: 32 },
  ],
  steel: [
    { id: 'DN15', od: 21.3, d: 16.1 },
    { id: 'DN20', od: 26.9, d: 21.7 },
    { id: 'DN25', od: 33.7, d: 27.3 },
    { id: 'DN32', od: 42.4, d: 36 },
  ],
};

export function pipeDims(pipe) {
  const mat = PIPE_MATERIALS[pipe.mat] ? pipe.mat : 'pex';
  const sizes = PIPE_SIZES[mat];
  const s = sizes.find((x) => x.id === pipe.size) || sizes[2] || sizes[0];
  return { d: s.d / 1000, od: s.od / 1000, eps: PIPE_MATERIALS[mat].eps / 1000, label: `${s.id}` };
}

// Heat loss coefficient of a pipe per metre, W/(m K). insMm = insulation thickness.
export function pipeUaPerM(od, insMm) {
  const hOut = 9; // W/m2K, still air incl. radiation
  const r1 = od / 2;
  const r2 = r1 + Math.max(0, insMm) / 1000;
  const lambda = 0.038;
  const rIns = insMm > 0 ? Math.log(r2 / r1) / (2 * Math.PI * lambda) : 0;
  const rOut = 1 / (hOut * 2 * Math.PI * r2);
  return 1 / (rIns + rOut);
}

export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

// Kv (m3/h at 1 bar) -> quadratic coefficient b in dp[Pa] = b * Q[m3/s]^2
export const kvToB = (kv) => 1.296e12 / (kv * kv);
