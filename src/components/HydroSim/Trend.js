import React, { useRef, useState } from 'react';

// Small rolling line chart of one or two values in the same unit.
// It records from the moment a part is selected; when the buffer fills up,
// older samples are thinned so the window keeps growing.

const W = 288;
const H = 104;
const PAD = { l: 34, r: 8, t: 8, b: 18 };
const MAX = 400;

const span = (sec, lang) => {
  if (sec < 90) return `${Math.round(sec)} s`;
  if (sec < 5400) return `${Math.round(sec / 60)} min`;
  return `${(sec / 3600).toFixed(1)} ${lang === 'en' ? 'h' : 'ore'}`;
};

export default function Trend({ id, time, data, lang }) {
  const buf = useRef({ id: null, pts: [], minDt: 0 });
  const [hover, setHover] = useState(null);
  const b = buf.current;
  if (b.id !== id) {
    b.id = id;
    b.pts = [];
    b.minDt = 0;
  }
  if (!data || !data.s.length) return null;
  const last = b.pts[b.pts.length - 1];
  if (last && time < last.t) b.pts = []; // simulation was reset
  if (!b.pts.length || time - b.pts[b.pts.length - 1].t >= Math.max(b.minDt, 1e-6)) {
    b.pts.push({ t: time, v: data.s.map((x) => x[1]) });
    if (b.pts.length > MAX) {
      b.pts = b.pts.filter((_, i) => i % 2 === 0);
      b.minDt = (b.pts[b.pts.length - 1].t - b.pts[0].t) / (MAX / 2);
    }
  }
  const { pts } = b;
  const n = data.s.length;
  let lo = Infinity;
  let hi = -Infinity;
  pts.forEach((p) => {
    for (let k = 0; k < n; k += 1) {
      const v = p.v[k];
      if (v == null || Number.isNaN(v)) continue;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
  });
  if (!(hi > -Infinity)) return null;
  const minSpan = data.minSpan || 1;
  if (hi - lo < minSpan) {
    const mid = (hi + lo) / 2;
    lo = mid - minSpan / 2;
    hi = mid + minSpan / 2;
  }
  const padY = (hi - lo) * 0.08;
  lo -= padY;
  hi += padY;
  const t0 = pts[0].t;
  const t1 = Math.max(pts[pts.length - 1].t, t0 + 1e-6);
  const x = (t) => PAD.l + ((t - t0) / (t1 - t0)) * (W - PAD.l - PAD.r);
  const y = (v) => PAD.t + (1 - (v - lo) / (hi - lo)) * (H - PAD.t - PAD.b);
  const digits = hi - lo < 5 ? 1 : 0;
  const hp = hover != null && pts[hover] ? pts[hover] : null;
  const shown = hp || pts[pts.length - 1];

  const onMove = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    const t = t0 + ((px - PAD.l) / (W - PAD.l - PAD.r)) * (t1 - t0);
    let best = 0;
    for (let i = 1; i < pts.length; i += 1) if (Math.abs(pts[i].t - t) < Math.abs(pts[best].t - t)) best = i;
    setHover(best);
  };

  return (
    <figure className="hs-trend">
      <figcaption>
        {data.s.map(([label], k) => (
          // eslint-disable-next-line react/no-array-index-key
          <span key={k} className="hs-trend-key">
            <i className={`hs-trend-swatch hs-trend-c${k}`} />
            <span className="hs-trend-name">{label}</span>
            <strong>
              {shown.v[k] != null ? shown.v[k].toFixed(1) : '–'} {data.unit}
            </strong>
          </span>
        ))}
        <span className="hs-trend-when">{hp ? `−${span(t1 - hp.t, lang)}` : ''}</span>
      </figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={data.s.map((s) => s[0]).join(', ')} onPointerMove={onMove} onPointerLeave={() => setHover(null)}>
        {[lo + padY, (lo + hi) / 2, hi - padY].map((v, i) => (
          // eslint-disable-next-line react/no-array-index-key
          <g key={i}>
            <line className="hs-trend-grid" x1={PAD.l} x2={W - PAD.r} y1={y(v)} y2={y(v)} />
            <text className="hs-trend-tick" x={PAD.l - 5} y={y(v) + 3} textAnchor="end">
              {v.toFixed(digits)}
            </text>
          </g>
        ))}
        <text className="hs-trend-tick" x={PAD.l} y={H - 4} textAnchor="start">
          −{span(t1 - t0, lang)}
        </text>
        <text className="hs-trend-tick" x={W - PAD.r} y={H - 4} textAnchor="end">
          {lang === 'en' ? 'now' : 'acum'}
        </text>
        {data.s.map((_, k) => (
          <polyline
            // eslint-disable-next-line react/no-array-index-key
            key={k}
            className={`hs-trend-line hs-trend-c${k}`}
            points={pts.map((p) => `${x(p.t).toFixed(1)},${y(p.v[k]).toFixed(1)}`).join(' ')}
          />
        ))}
        {hp && (
          <>
            <line className="hs-trend-cross" x1={x(hp.t)} x2={x(hp.t)} y1={PAD.t} y2={H - PAD.b} />
            {data.s.map((_, k) => (
              // eslint-disable-next-line react/no-array-index-key
              <circle key={k} className={`hs-trend-dot hs-trend-c${k}`} cx={x(hp.t)} cy={y(hp.v[k])} r="4" />
            ))}
          </>
        )}
      </svg>
    </figure>
  );
}
