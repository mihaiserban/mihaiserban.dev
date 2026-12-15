import React, { useRef, useState, useMemo, useEffect, useImperativeHandle, forwardRef, useCallback } from 'react';
import { TYPES, portsOf, fmt } from './engine/catalog.js';
import { portWorld, rotDir, compBox, route, splitPoly, longestLeg, toPath, tempColor, snap, distToPoly, GRID } from './geometry';
import { Symbol } from './symbols';
import { lx } from './i18n';

const LABELLED = new Set(['pump', 'tap', 'exp', 'mix3', 'div3', 'mains', 'sensor']);
const SPEED_STEPS = [0, 6, 10, 16, 24, 36, 54, 80, 120];
const quantSpeed = (v) => {
  const px = Math.min(120, v * 70);
  if (px < 1.5) return 0;
  let best = SPEED_STEPS[1];
  for (let i = 1; i < SPEED_STEPS.length; i += 1) if (Math.abs(SPEED_STEPS[i] - px) < Math.abs(best - px)) best = SPEED_STEPS[i];
  return best;
};

// Geometry of every pipe for the current layout.
export function computeRoutes(model) {
  const byId = {};
  model.comps.forEach((c) => {
    byId[c.id] = c;
  });
  const routes = {};
  model.pipes.forEach((p) => {
    const ca = byId[p.from.c];
    const cb = byId[p.to.c];
    if (!ca || !cb) return;
    const pa = portsOf(ca).find((x) => x.id === p.from.p);
    const pb = portsOf(cb).find((x) => x.id === p.to.p);
    if (!pa || !pb) return;
    routes[p.id] = route(portWorld(ca, pa), portWorld(cb, pb), p.mid);
  });
  return routes;
}

const Canvas = forwardRef(function Canvas(
  { model, sim, sel, lang, labels, running, tool, onSelect, onMove, onConnect, onDropType, onPipeMid, onToggle },
  ref
) {
  const svgRef = useRef(null);
  const [view, setView] = useState({ x: 40, y: 20, k: 1 });
  const viewRef = useRef(view);
  viewRef.current = view;
  const [drag, setDrag] = useState(null); // {kind:'move'|'pan'|'connect'|'mid', ...}
  const dragRef = useRef(null);
  dragRef.current = drag;
  // Keep the ref current between pointer events, before React re-renders.
  const put = (d) => {
    dragRef.current = d;
    setDrag(d);
  };
  const [hoverPort, setHoverPort] = useState(null);
  const lastClick = useRef({ id: null, t: 0 });
  // Touch: active fingers, and the long-press timer that turns a pan into a selection box.
  const touches = useRef(new Map());
  const pressTimer = useRef(null);
  const clearPress = () => {
    if (pressTimer.current) clearTimeout(pressTimer.current);
    pressTimer.current = null;
  };
  useEffect(() => clearPress, []);

  // Layout with the in-progress drag applied, so pipes follow the parts live.
  const viewModel = useMemo(() => {
    if (!drag) return model;
    if (drag.kind === 'move' && (drag.dx || drag.dy)) {
      const ids = new Set(drag.ids);
      return { ...model, comps: model.comps.map((c) => (ids.has(c.id) ? { ...c, x: c.x + drag.dx, y: c.y + drag.dy } : c)) };
    }
    if (drag.kind === 'mid' && drag.value != null) {
      return { ...model, pipes: model.pipes.map((p) => (p.id === drag.pipe ? { ...p, mid: drag.value } : p)) };
    }
    return model;
  }, [model, drag]);

  const routes = useMemo(() => computeRoutes(viewModel), [viewModel]);
  const usedPorts = useMemo(() => {
    const s = new Set();
    model.pipes.forEach((p) => {
      s.add(`${p.from.c}:${p.from.p}`);
      s.add(`${p.to.c}:${p.to.p}`);
    });
    return s;
  }, [model.pipes]);

  const toWorld = useCallback((cx, cy) => {
    const r = svgRef.current.getBoundingClientRect();
    const v = viewRef.current;
    return { x: (cx - r.left - v.x) / v.k, y: (cy - r.top - v.y) / v.k };
  }, []);

  const fit = useCallback(() => {
    const el = svgRef.current;
    if (!el || !model.comps.length) return;
    const r = el.getBoundingClientRect();
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    model.comps.forEach((c) => {
      const b = compBox(c, TYPES[c.type]);
      x0 = Math.min(x0, b.x);
      y0 = Math.min(y0, b.y);
      x1 = Math.max(x1, b.x + b.w);
      y1 = Math.max(y1, b.y + b.h);
    });
    const pad = 60;
    const k = Math.max(0.25, Math.min(1.4, (r.width - 2 * pad) / (x1 - x0 || 1), (r.height - 2 * pad) / (y1 - y0 || 1)));
    setView({ k, x: r.width / 2 - ((x0 + x1) / 2) * k, y: r.height / 2 - ((y0 + y1) / 2) * k });
  }, [model.comps]);

  useImperativeHandle(ref, () => ({
    fit,
    center: () => {
      const r = svgRef.current.getBoundingClientRect();
      return toWorld(r.left + r.width / 2, r.top + r.height / 2);
    },
    nearestPipe: (x, y, max = Math.max(16, 20 / viewRef.current.k)) => {
      let best = null;
      Object.keys(routes).forEach((id) => {
        const d = distToPoly(routes[id].pts, x, y);
        if (d < max && (!best || d < best.d)) best = { id, d };
      });
      return best ? best.id : null;
    },
    routeOf: (id) => routes[id],
  }));

  // Fit once when the canvas first gets a size.
  const fitted = useRef(false);
  useEffect(() => {
    if (!fitted.current && svgRef.current) {
      fitted.current = true;
      fit();
    }
  }, [fit]);

  // Wheel zoom needs a non-passive listener to stop the page from scrolling.
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return undefined;
    // Scrolling (two fingers on a trackpad, or the mouse wheel) pans; a trackpad
    // pinch (sent as Ctrl + wheel) or Ctrl/Cmd + wheel zooms.
    const onWheel = (e) => {
      e.preventDefault();
      const line = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientHeight : 1;
      if (!e.ctrlKey && !e.metaKey) {
        const dx = e.deltaX * line;
        const dy = e.deltaY * line;
        setView((v) => ({ ...v, x: v.x - dx, y: v.y - dy }));
        return;
      }
      const r = el.getBoundingClientRect();
      const v = viewRef.current;
      const f = Math.exp(-Math.max(-50, Math.min(50, e.deltaY * line)) * 0.006);
      const k = Math.max(0.2, Math.min(4, v.k * f));
      const mx = e.clientX - r.left;
      const my = e.clientY - r.top;
      setView({ k, x: mx - ((mx - v.x) / v.k) * k, y: my - ((my - v.y) / v.k) * k });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const findPort = (x, y, exclude) => {
    let best = null;
    const max = 16 / Math.max(0.3, viewRef.current.k);
    model.comps.forEach((c) => {
      portsOf(c).forEach((pt) => {
        const key = `${c.id}:${pt.id}`;
        if (key === exclude || usedPorts.has(key)) return;
        const w = portWorld(c, pt);
        const d = Math.hypot(w.x - x, w.y - y);
        if (d < max && (!best || d < best.d)) best = { key, d, c: c.id, p: pt.id };
      });
    });
    return best;
  };

  // Two fingers: zoom around their midpoint and pan with it. Whatever the
  // first finger had started is dropped without being applied.
  const startPinch = () => {
    const [a, b] = [...touches.current.values()];
    const r = svgRef.current.getBoundingClientRect();
    clearPress();
    setHoverPort(null);
    put({
      kind: 'pinch',
      d0: Math.hypot(b.x - a.x, b.y - a.y) || 1,
      m0: { x: (a.x + b.x) / 2 - r.left, y: (a.y + b.y) / 2 - r.top },
      v0: { ...viewRef.current },
    });
  };

  // One finger. Dragging pans, unless it starts on a port, a pipe handle or a
  // part that is already selected (those drag as with a mouse). A tap selects
  // what is under the finger; a long press on empty canvas starts a selection box.
  const touchDown = (e, t, w) => {
    const onPort = t && t.dataset.port;
    const pan = { kind: 'pan', sx: e.clientX, sy: e.clientY, vx: viewRef.current.x, vy: viewRef.current.y, moved: false, touch: true };
    if (onPort && !usedPorts.has(onPort)) {
      const [c, p] = onPort.split(':');
      put({ kind: 'connect', from: { c, p }, key: onPort, x: w.x, y: w.y });
      return;
    }
    if (t && t.dataset.mid) {
      put({ kind: 'mid', pipe: t.dataset.mid, axis: t.dataset.axis, value: null });
      return;
    }
    if (t && t.dataset.comp) {
      const id = t.dataset.comp;
      const now = performance.now();
      if (lastClick.current.id === id && now - lastClick.current.t < 400) {
        lastClick.current = { id: null, t: 0 };
        onToggle(id);
        put({ kind: 'idle' });
        return;
      }
      lastClick.current = { id, t: now };
      if (tool !== 'pan' && sel.comps.includes(id)) {
        put({ kind: 'move', ids: sel.comps, sx: w.x, sy: w.y, dx: 0, dy: 0 });
        return;
      }
      put({ ...pan, tapComp: id });
      return;
    }
    if (t && t.dataset.pipe) {
      put({ ...pan, tapPipe: t.dataset.pipe });
      return;
    }
    put(pan);
    if (tool === 'pan') return;
    clearPress();
    pressTimer.current = setTimeout(() => {
      pressTimer.current = null;
      const d = dragRef.current;
      if (!d || d.kind !== 'pan' || d.moved || touches.current.size !== 1) return;
      if (navigator.vibrate) navigator.vibrate(10);
      put({ kind: 'marquee', x0: w.x, y0: w.y, x1: w.x, y1: w.y, add: false, moved: false });
    }, 450);
  };

  const onPointerDown = (e) => {
    if (e.button !== 0 && e.button !== 1) return;
    const t = e.target.closest('[data-port],[data-mid],[data-comp],[data-pipe]');
    const w = toWorld(e.clientX, e.clientY);
    svgRef.current.setPointerCapture(e.pointerId);
    if (e.pointerType === 'touch') {
      touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touches.current.size >= 2) startPinch();
      else touchDown(e, t, w);
      return;
    }
    const onPort = t && t.dataset.port;
    if (e.button === 1 || (tool === 'pan' && !onPort)) {
      put({ kind: 'pan', sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y, moved: false });
      return;
    }
    if (!t) {
      // Dragging over empty canvas draws a selection rectangle.
      put({ kind: 'marquee', x0: w.x, y0: w.y, x1: w.x, y1: w.y, add: e.shiftKey, moved: false });
      return;
    }
    if (t.dataset.port) {
      if (usedPorts.has(t.dataset.port)) return;
      const [c, p] = t.dataset.port.split(':');
      put({ kind: 'connect', from: { c, p }, key: t.dataset.port, x: w.x, y: w.y });
      return;
    }
    if (t.dataset.mid) {
      onSelect({ comps: [], pipe: t.dataset.mid });
      put({ kind: 'mid', pipe: t.dataset.mid, axis: t.dataset.axis, value: null });
      return;
    }
    if (t.dataset.comp) {
      const id = t.dataset.comp;
      // Double-click is detected here because pointer capture retargets the
      // browser's own dblclick event to the <svg>.
      const now = performance.now();
      if (lastClick.current.id === id && now - lastClick.current.t < 400) {
        lastClick.current = { id: null, t: 0 };
        svgRef.current.releasePointerCapture(e.pointerId);
        onToggle(id);
        return;
      }
      lastClick.current = { id, t: now };
      let ids;
      if (e.shiftKey) {
        ids = sel.comps.includes(id) ? sel.comps.filter((x) => x !== id) : [...sel.comps, id];
        onSelect({ comps: ids, pipe: null });
        return;
      }
      ids = sel.comps.includes(id) ? sel.comps : [id];
      if (!sel.comps.includes(id)) onSelect({ comps: ids, pipe: null });
      put({ kind: 'move', ids, sx: w.x, sy: w.y, dx: 0, dy: 0 });
      return;
    }
    if (t.dataset.pipe) onSelect({ comps: [], pipe: t.dataset.pipe });
  };

  const onPointerMove = (e) => {
    if (e.pointerType === 'touch' && touches.current.has(e.pointerId)) {
      touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }
    const d = dragRef.current;
    const w = toWorld(e.clientX, e.clientY);
    if (!d) return;
    if (d.kind === 'pinch') {
      if (touches.current.size < 2) return;
      const [a, b] = [...touches.current.values()];
      const r = svgRef.current.getBoundingClientRect();
      const mx = (a.x + b.x) / 2 - r.left;
      const my = (a.y + b.y) / 2 - r.top;
      const k = Math.max(0.2, Math.min(4, (d.v0.k * Math.hypot(b.x - a.x, b.y - a.y)) / d.d0));
      setView({ k, x: mx - ((d.m0.x - d.v0.x) / d.v0.k) * k, y: my - ((d.m0.y - d.v0.y) / d.v0.k) * k });
    } else if (d.kind === 'pan') {
      const dx = e.clientX - d.sx;
      const dy = e.clientY - d.sy;
      if (!d.moved && Math.abs(dx) + Math.abs(dy) > (d.touch ? 8 : 3)) {
        clearPress();
        put({ ...d, moved: true });
      }
      if (d.moved || !d.touch) setView((v) => ({ ...v, x: d.vx + dx, y: d.vy + dy }));
    } else if (d.kind === 'marquee') {
      const moved = d.moved || Math.abs(w.x - d.x0) + Math.abs(w.y - d.y0) > 4 / viewRef.current.k;
      put({ ...d, x1: w.x, y1: w.y, moved });
    } else if (d.kind === 'move') {
      const dx = snap(w.x - d.sx);
      const dy = snap(w.y - d.sy);
      if (dx !== d.dx || dy !== d.dy) put({ ...d, dx, dy });
    } else if (d.kind === 'connect') {
      const hit = findPort(w.x, w.y, d.key);
      setHoverPort(hit ? hit.key : null);
      put({ ...d, x: w.x, y: w.y });
    } else if (d.kind === 'mid') {
      put({ ...d, value: snap(d.axis === 'x' ? w.x : w.y, GRID / 2) });
    }
  };

  const onPointerUp = (e) => {
    let d = dragRef.current;
    if (e.pointerType === 'touch') {
      const known = touches.current.delete(e.pointerId);
      clearPress();
      if (!known) return;
      // After a pinch, the finger still down does nothing until it lifts.
      if (d && (d.kind === 'pinch' || d.kind === 'idle')) {
        put(touches.current.size ? { kind: 'idle' } : null);
        return;
      }
      if (touches.current.size) return;
    }
    if (!d) return;
    put(null);
    setHoverPort(null);
    const w = toWorld(e.clientX, e.clientY);
    if (d.kind === 'pan') {
      if (d.moved) return;
      if (d.tapComp) onSelect({ comps: [d.tapComp], pipe: null });
      else if (d.tapPipe) onSelect({ comps: [], pipe: d.tapPipe });
      else onSelect({ comps: [], pipe: null });
    } else if (d.kind === 'marquee') {
      if (!d.moved) {
        if (!d.add) onSelect({ comps: [], pipe: null });
        return;
      }
      const x0 = Math.min(d.x0, d.x1);
      const x1 = Math.max(d.x0, d.x1);
      const y0 = Math.min(d.y0, d.y1);
      const y1 = Math.max(d.y0, d.y1);
      const hit = model.comps
        .filter((c) => {
          const b = compBox(c, TYPES[c.type]);
          return b.x < x1 && b.x + b.w > x0 && b.y < y1 && b.y + b.h > y0;
        })
        .map((c) => c.id);
      onSelect({ comps: d.add ? [...new Set([...sel.comps, ...hit])] : hit, pipe: null });
    } else if (d.kind === 'move') {
      if (d.dx || d.dy) onMove(d.ids, d.dx, d.dy);
    } else if (d.kind === 'connect') {
      const hit = findPort(w.x, w.y, d.key);
      if (hit) onConnect(d.from, { c: hit.c, p: hit.p });
    } else if (d.kind === 'mid' && d.value != null) onPipeMid(d.pipe, d.value);
  };

  // A cancelled pointer (the browser took over the gesture) applies nothing.
  const onPointerCancel = (e) => {
    touches.current.delete(e.pointerId);
    clearPress();
    setHoverPort(null);
    put(touches.current.size ? { kind: 'idle' } : null);
  };

  const onDrop = (e) => {
    const type = e.dataTransfer.getData('application/x-hydro-type');
    if (!type) return;
    e.preventDefault();
    const w = toWorld(e.clientX, e.clientY);
    onDropType(type, w.x, w.y);
  };

  const byId = useMemo(() => {
    const m = {};
    viewModel.comps.forEach((c) => {
      m[c.id] = c;
    });
    return m;
  }, [viewModel.comps]);

  const warnComps = new Set();
  const warnPipes = new Set();
  sim.warnings.forEach((w) => {
    if (w.level === 'info') return;
    if (w.comp) warnComps.add(w.comp);
    if (w.pipe) warnPipes.add(w.pipe);
  });

  const connectLine =
    drag && drag.kind === 'connect'
      ? (() => {
          const c = byId[drag.from.c];
          const pt = c && portsOf(c).find((x) => x.id === drag.from.p);
          if (!pt) return null;
          const a = portWorld(c, pt);
          return <line className="hs-rubber" x1={a.x} y1={a.y} x2={drag.x} y2={drag.y} />;
        })()
      : null;

  return (
    <svg
      ref={svgRef}
      className={`hs-canvas${running ? '' : ' hs-paused'}${tool === 'pan' ? ' hs-tool-pan' : ''}${drag && drag.kind === 'pan' ? ' hs-grabbing' : ''}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onDragOver={(e) => e.preventDefault()}
      onDrop={onDrop}
    >
      <defs>
        <pattern id="hs-grid" width={GRID} height={GRID} patternUnits="userSpaceOnUse">
          <circle cx="0.6" cy="0.6" r="0.6" fill="var(--hs-grid)" />
        </pattern>
      </defs>
      <g transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
        <rect x="-5000" y="-5000" width="10000" height="10000" fill="url(#hs-grid)" />

        {viewModel.pipes.map((p) => {
          const r = routes[p.id];
          const e = sim.net.pipeEdges[p.id];
          if (!r) return null;
          const selected = sel.pipe === p.id;
          const cells = e ? Array.from(e.cells) : [18];
          const pieces = splitPoly(r.pts, cells.length);
          const v = e ? Math.abs(e.Q) / e.area : 0;
          const sp = quantSpeed(v);
          const leg = longestLeg(r.pts);
          const showLabel = e && leg && leg.len * view.k > 70 && (labels.flow || labels.temp);
          const parts = [];
          if (showLabel) {
            if (labels.flow && Math.abs(e.Q) > 2e-8) parts.push(fmt.lpm(e.Q));
            if (labels.temp) parts.push(`${e.Tm.toFixed(1)}°`);
          }
          return (
            <g key={p.id} className={`hs-pipe${selected ? ' hs-sel' : ''}${warnPipes.has(p.id) ? ' hs-warned' : ''}`}>
              <path className="hs-pipe-case" d={toPath(r.pts)} />
              {pieces.map((pts, i) => (
                // eslint-disable-next-line react/no-array-index-key
                <path key={i} className="hs-pipe-fill" d={toPath(pts)} stroke={tempColor(cells[i])} />
              ))}
              {sp > 0 && (
                <path
                  className="hs-flow"
                  d={toPath(r.pts)}
                  style={{ animationDuration: `${(14 / sp).toFixed(3)}s`, animationDirection: e.Q < 0 ? 'reverse' : 'normal' }}
                />
              )}
              <path className="hs-pipe-hit" d={toPath(r.pts)} data-pipe={p.id} style={{ strokeWidth: Math.max(14, 18 / view.k) }} />
              {parts.length > 0 && (
                <text
                  className="hs-pipe-label"
                  x={leg.horizontal ? leg.x : leg.x + 8}
                  y={leg.horizontal ? leg.y - 7 : leg.y + 3}
                  textAnchor={leg.horizontal ? 'middle' : 'start'}
                >
                  {parts.join(' · ')}
                </text>
              )}
              {selected && r.axis && (
                <circle
                  className="hs-mid"
                  data-mid={p.id}
                  data-axis={r.axis}
                  r="5"
                  cx={r.axis === 'x' ? r.midValue : (r.pts[0].x + r.pts[r.pts.length - 1].x) / 2}
                  cy={r.axis === 'y' ? r.midValue : (r.pts[0].y + r.pts[r.pts.length - 1].y) / 2}
                />
              )}
            </g>
          );
        })}

        {viewModel.comps.map((c) => {
          const def = TYPES[c.type];
          const rt = sim.net.rts[c.id];
          if (!def || !rt) return null;
          const selected = sel.comps.includes(c.id);
          const odd = (c.rot || 0) & 1;
          const hw = (odd ? def.h : def.w) / 2;
          const hh = (odd ? def.w : def.h) / 2;
          const badge = def.badge ? def.badge(rt, sim) : '';
          const badgeText = typeof badge === 'object' ? lx(lang, badge) : badge;
          // Small fittings stay unlabelled unless named, to keep the drawing readable.
          const name = c.name || (def.w > 40 || def.h > 40 || LABELLED.has(c.type) || selected ? lx(lang, def.short) : '');
          // Put the caption on a side that has no connected port, so pipes do not run through it.
          const busy = new Set();
          portsOf(c).forEach((pt) => {
            if (usedPorts.has(`${c.id}:${pt.id}`)) busy.add(rotDir(pt.dir, c.rot));
          });
          const two = name && badgeText;
          let lp = { x: 0, y: hh + 12, anchor: 'middle' };
          if (busy.has('S')) {
            if (!busy.has('N')) lp = { x: 0, y: -hh - (two ? 16 : 6), anchor: 'middle' };
            else if (!busy.has('E')) lp = { x: hw + 7, y: two ? -3 : 3, anchor: 'start' };
            else if (!busy.has('W')) lp = { x: -hw - 7, y: two ? -3 : 3, anchor: 'end' };
          }
          return (
            <g key={c.id} transform={`translate(${c.x} ${c.y})`} className={`hs-comp${selected ? ' hs-sel' : ''}`}>
              <rect className="hs-comp-hit" data-comp={c.id} x={-hw - 2} y={-hh - 2} width={hw * 2 + 4} height={hh * 2 + 4} rx="6">
                <title>{c.name ? `${c.name} — ${lx(lang, def.name)}` : lx(lang, def.name)}</title>
              </rect>
              <g transform={`rotate(${(c.rot || 0) * 90})`} className="hs-symbol" pointerEvents="none">
                <Symbol rt={rt} rot={c.rot || 0} />
              </g>
              {portsOf(c).map((pt) => {
                const key = `${c.id}:${pt.id}`;
                const used = usedPorts.has(key);
                const w = portWorld({ x: 0, y: 0, rot: c.rot }, pt);
                return (
                  <circle
                    key={pt.id}
                    className={`hs-port${used ? ' hs-port-used' : ''}${hoverPort === key ? ' hs-port-hot' : ''}`}
                    data-port={key}
                    cx={w.x}
                    cy={w.y}
                    r={used ? 2.5 : Math.max(4.5, 5 / view.k)}
                  >
                    <title>{`${lx(lang, pt.l) || pt.id}`}</title>
                  </circle>
                );
              })}
              {(name || badgeText) && (
                <text className="hs-comp-label" x={lp.x} y={lp.y} textAnchor={lp.anchor} pointerEvents="none">
                  {name}
                  {badgeText && (
                    <tspan className="hs-comp-badge" x={lp.x} dy={name ? 11 : 0}>
                      {badgeText}
                    </tspan>
                  )}
                </text>
              )}
              {warnComps.has(c.id) && (
                <g transform={`translate(${hw - 2} ${-hh + 2})`} pointerEvents="none">
                  <circle r="7" className="hs-warn-dot" />
                  <text className="hs-warn-mark" textAnchor="middle" y="3.2">
                    !
                  </text>
                </g>
              )}
            </g>
          );
        })}
        {connectLine}
        {drag && drag.kind === 'marquee' && drag.moved && (
          <rect
            className="hs-marquee"
            x={Math.min(drag.x0, drag.x1)}
            y={Math.min(drag.y0, drag.y1)}
            width={Math.abs(drag.x1 - drag.x0)}
            height={Math.abs(drag.y1 - drag.y0)}
            strokeWidth={1.2 / view.k}
            strokeDasharray={`${4 / view.k} ${3 / view.k}`}
          />
        )}
      </g>
    </svg>
  );
});

export default Canvas;
