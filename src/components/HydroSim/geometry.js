// Canvas geometry helpers: port positions, orthogonal pipe routing, colours.

export const GRID = 20;
export const snap = (v, g = GRID) => Math.round(v / g) * g;

const DIRS = ['N', 'E', 'S', 'W'];
const DV = { N: [0, -1], E: [1, 0], S: [0, 1], W: [-1, 0] };

export function rotPoint(x, y, r) {
  switch (r & 3) {
    case 1:
      return [-y, x];
    case 2:
      return [-x, -y];
    case 3:
      return [y, -x];
    default:
      return [x, y];
  }
}

export const rotDir = (d, r) => DIRS[(DIRS.indexOf(d) + (r || 0)) & 3];

export function portWorld(comp, port) {
  const [x, y] = rotPoint(port.x, port.y, comp.rot || 0);
  return { x: comp.x + x, y: comp.y + y, dir: rotDir(port.dir, comp.rot || 0) };
}

export function compBox(comp, def) {
  const odd = (comp.rot || 0) & 1;
  const w = odd ? def.h : def.w;
  const h = odd ? def.w : def.h;
  return { x: comp.x - w / 2, y: comp.y - h / 2, w, h };
}

function simplify(pts) {
  const out = [];
  pts.forEach((p) => {
    const last = out[out.length - 1];
    if (last && Math.abs(last.x - p.x) < 0.01 && Math.abs(last.y - p.y) < 0.01) return;
    if (out.length >= 2) {
      const a = out[out.length - 2];
      const sameX = Math.abs(a.x - last.x) < 0.01 && Math.abs(last.x - p.x) < 0.01;
      const sameY = Math.abs(a.y - last.y) < 0.01 && Math.abs(last.y - p.y) < 0.01;
      if (sameX || sameY) out.pop();
    }
    out.push(p);
  });
  return out;
}

// Orthogonal route between two ports. `mid` overrides the position of the
// middle leg. Returns { pts, axis } where axis tells which coordinate `mid`
// controls ('x' | 'y' | null) and `midValue` its current value.
export function route(a, b, mid) {
  // Short stubs out of each port; shortened when the two ports are very close.
  const s = Math.min(14, 0.45 * (Math.abs(a.x - b.x) + Math.abs(a.y - b.y)));
  const a1 = { x: a.x + DV[a.dir][0] * s, y: a.y + DV[a.dir][1] * s };
  const b1 = { x: b.x + DV[b.dir][0] * s, y: b.y + DV[b.dir][1] * s };
  const ah = a.dir === 'E' || a.dir === 'W';
  const bh = b.dir === 'E' || b.dir === 'W';
  const pts = [{ x: a.x, y: a.y }, a1];
  let axis = null;
  let midValue = null;
  const straight = (pa, pb, horizontal) => {
    // Three-leg route whose middle leg is perpendicular to the port direction.
    const u = horizontal ? 'x' : 'y';
    const w = horizontal ? 'y' : 'x';
    const sa = DV[a.dir][horizontal ? 0 : 1];
    const sb = DV[b.dir][horizontal ? 0 : 1];
    let m;
    if (sa === sb) m = sa > 0 ? Math.max(pa[u], pb[u]) : Math.min(pa[u], pb[u]);
    else if ((sa > 0 && pa[u] <= pb[u]) || (sa < 0 && pa[u] >= pb[u])) m = (pa[u] + pb[u]) / 2;
    else {
      // Ports point away from each other: loop around on the other axis.
      let m2 = (pa[w] + pb[w]) / 2;
      if (Math.abs(pa[w] - pb[w]) < 40) m2 = Math.max(pa[w], pb[w]) + 40;
      if (mid != null) m2 = mid;
      axis = w;
      midValue = m2;
      pts.push({ [u]: pa[u], [w]: m2 }, { [u]: pb[u], [w]: m2 });
      return;
    }
    if (mid != null) m = mid;
    axis = u;
    midValue = m;
    pts.push({ [u]: m, [w]: pa[w] }, { [u]: m, [w]: pb[w] });
  };
  if (ah && bh) straight(a1, b1, true);
  else if (!ah && !bh) straight(a1, b1, false);
  else if (ah) pts.push({ x: b1.x, y: a1.y });
  else pts.push({ x: a1.x, y: b1.y });
  pts.push(b1, { x: b.x, y: b.y });
  return { pts: simplify(pts), axis, midValue };
}

export function polyLength(pts) {
  let l = 0;
  for (let i = 1; i < pts.length; i += 1) l += Math.abs(pts[i].x - pts[i - 1].x) + Math.abs(pts[i].y - pts[i - 1].y);
  return l;
}

// Split an orthogonal polyline into n consecutive pieces of equal length.
export function splitPoly(pts, n) {
  const total = polyLength(pts);
  if (n <= 1 || total <= 0) return [pts];
  const out = [];
  const step = total / n;
  let seg = 1;
  let cur = { ...pts[0] };
  for (let k = 0; k < n; k += 1) {
    const piece = [{ ...cur }];
    let need = step;
    while (seg < pts.length) {
      const nx = pts[seg];
      const d = Math.abs(nx.x - cur.x) + Math.abs(nx.y - cur.y);
      if (d > need + 1e-6 && k < n - 1) {
        const f = need / d;
        cur = { x: cur.x + (nx.x - cur.x) * f, y: cur.y + (nx.y - cur.y) * f };
        piece.push({ ...cur });
        break;
      }
      need -= d;
      cur = { ...nx };
      piece.push({ ...cur });
      seg += 1;
    }
    out.push(piece);
  }
  return out;
}

// Midpoint of the longest leg: where labels and inserted parts go.
export function longestLeg(pts) {
  let best = null;
  for (let i = 1; i < pts.length; i += 1) {
    const a = pts[i - 1];
    const b = pts[i];
    const len = Math.abs(b.x - a.x) + Math.abs(b.y - a.y);
    if (!best || len > best.len) {
      best = { len, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, horizontal: Math.abs(b.y - a.y) < 0.01, dx: Math.sign(b.x - a.x), dy: Math.sign(b.y - a.y) };
    }
  }
  return best;
}

export function distToPoly(pts, x, y) {
  let best = Infinity;
  for (let i = 1; i < pts.length; i += 1) {
    const a = pts[i - 1];
    const b = pts[i];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / l2)) : 0;
    const d = Math.hypot(x - (a.x + t * dx), y - (a.y + t * dy));
    if (d < best) best = d;
  }
  return best;
}

export const toPath = (pts) => pts.map((p, i) => `${i ? 'L' : 'M'}${p.x} ${p.y}`).join(' ');

// Water temperature -> colour (cold blue ... hot red).
const STOPS = [
  [5, [29, 78, 216]],
  [18, [56, 189, 248]],
  [28, [250, 204, 21]],
  [40, [249, 115, 22]],
  [55, [220, 38, 38]],
  [75, [127, 29, 29]],
];
export function tempColor(T) {
  if (!(T > STOPS[0][0])) return `rgb(${STOPS[0][1].join(',')})`;
  for (let i = 1; i < STOPS.length; i += 1) {
    if (T <= STOPS[i][0]) {
      const [t0, c0] = STOPS[i - 1];
      const [t1, c1] = STOPS[i];
      const f = (T - t0) / (t1 - t0);
      return `rgb(${c0.map((v, k) => Math.round(v + (c1[k] - v) * f)).join(',')})`;
    }
  }
  return `rgb(${STOPS[STOPS.length - 1][1].join(',')})`;
}
export const TEMP_STOPS = STOPS.map((s) => s[0]);
