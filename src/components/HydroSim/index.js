import React, { useState, useRef, useEffect, useCallback } from 'react';
import { createSimulator } from './engine/simulator.js';
import { TYPES, portsOf, defaultParams, fmt } from './engine/catalog.js';
import { TEMPLATES, makeTemplate } from './engine/templates.js';
import { normalizeEnv } from './engine/network.js';
import Canvas from './Canvas';
import Palette from './Palette';
import Inspector, { NumInput } from './Inspector';
import { snap, longestLeg, portWorld, rotDir, tempColor, TEMP_STOPS, GRID } from './geometry';
import { pipeDims } from './engine/physics.js';
import { tr, lx } from './i18n';

const STORAGE_KEY = 'hydroSim.v1';
const SPEEDS = [1, 10, 60, 600, 3600];
const DEFAULT_PIPE = { mat: 'pex', size: '26x3', ins: 9, env: 'tech' };

const isValidModel = (m) => m && Array.isArray(m.comps) && Array.isArray(m.pipes) && m.comps.every((c) => TYPES[c.type]);

const DIRS = ['N', 'E', 'S', 'W'];

// Nominal size that matches a pipe's bore, so inserted parts fit the line they go into.
const dnForPipe = (pipe) => {
  const d = pipeDims(pipe).d * 1000;
  if (d < 14) return 15;
  if (d < 18) return 20;
  if (d < 23) return 25;
  if (d < 30) return 32;
  return 40;
};

const nextId = (list, prefix) => {
  const used = new Set(list.map((x) => x.id));
  let i = list.length + 1;
  while (used.has(`${prefix}${i}`)) i += 1;
  return `${prefix}${i}`;
};

const clock = (t, lang) => {
  const d = Math.floor(t / 86400);
  const h = Math.floor((t % 86400) / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = Math.floor(t % 60);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d > 0 ? `${tr(lang, 'day')} ${d + 1}, ` : ''}${pad(h)}:${pad(m)}:${pad(s)}`;
};

// What a double-click does to a part.
const TOGGLES = {
  valve_ball: (p) => ({ open: p.open > 0 ? 0 : 100 }),
  valve_zone: (p) => ({ open: !p.open }),
  tap: (p) => ({ open: p.open > 0 ? 0 : 60 }),
  pump: (p) => ({ on: !p.on }),
  hp: (p) => ({ on: !p.on }),
  heater: (p) => ({ on: !p.on }),
  boiler: (p) => ({ heatOn: !p.heatOn }),
  div3: (p) => ({ pos: p.pos > 50 ? 0 : 100 }),
};

export default function HydroSim() {
  const [ready, setReady] = useState(false);
  const [model, setModelState] = useState(null);
  const [sel, setSel] = useState({ comps: [], pipe: null });
  const [running, setRunning] = useState(true);
  const [speed, setSpeed] = useState(60);
  const [lang, setLang] = useState('ro');
  const [labels, setLabels] = useState({ flow: true, temp: true });
  const [, setTick] = useState(0);
  const [fitKey, setFitKey] = useState(0);
  const [tool, setTool] = useState('select'); // 'select' draws a selection box, 'pan' drags the view
  const [spaceDown, setSpaceDown] = useState(false);

  const simRef = useRef(null);
  const modelRef = useRef(null);
  const canvasRef = useRef(null);
  const fileRef = useRef(null);
  const hist = useRef({ undo: [], redo: [], tag: null, at: 0 });
  const lastPipe = useRef(DEFAULT_PIPE);
  const live = useRef({ running, speed });
  live.current = { running, speed };
  const selRef = useRef(sel);
  selRef.current = sel;

  // ---- load / save ----------------------------------------------------------
  useEffect(() => {
    let m = null;
    let ui = {};
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const d = JSON.parse(raw);
        if (d && isValidModel(d.model)) {
          m = d.model;
          ui = d.ui || {};
        }
      }
    } catch (err) {
      m = null;
    }
    if (!m) m = makeTemplate('mine');
    try {
      simRef.current = createSimulator(m);
    } catch (err) {
      m = makeTemplate('mine');
      simRef.current = createSimulator(m);
    }
    modelRef.current = m;
    setModelState(m);
    if (ui.lang === 'en' || ui.lang === 'ro') setLang(ui.lang);
    if (SPEEDS.includes(ui.speed)) setSpeed(ui.speed);
    if (ui.labels) setLabels({ flow: !!ui.labels.flow, temp: !!ui.labels.temp });
    setReady(true);
  }, []);

  useEffect(() => {
    if (!ready || !model) return undefined;
    const id = setTimeout(() => {
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ model, ui: { lang, speed, labels } }));
      } catch (err) {
        // storage full or blocked: the drawing simply is not remembered
      }
    }, 400);
    return () => clearTimeout(id);
  }, [ready, model, lang, speed, labels]);

  // ---- simulation loop ------------------------------------------------------
  useEffect(() => {
    if (!ready) return undefined;
    let raf;
    let last = performance.now();
    let lastPaint = 0;
    const frame = (now) => {
      // rAF timestamps can lag performance.now(), so never step backwards.
      const real = Math.max(0, Math.min(0.1, (now - last) / 1000));
      last = now;
      if (live.current.running && simRef.current && real > 0) {
        simRef.current.advance(real * live.current.speed, 2);
        if (now - lastPaint > 90) {
          lastPaint = now;
          setTick((t) => (t + 1) % 1e9);
        }
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [ready]);

  useEffect(() => {
    if (fitKey && canvasRef.current) canvasRef.current.fit();
  }, [fitKey]);

  // ---- model edits ----------------------------------------------------------
  const commit = useCallback((next, opts = {}) => {
    const cur = modelRef.current;
    const h = hist.current;
    if (opts.history !== false) {
      const now = Date.now();
      if (!(opts.tag && h.tag === opts.tag && now - h.at < 900)) {
        h.undo.push(cur);
        if (h.undo.length > 100) h.undo.shift();
      }
      h.redo.length = 0;
      h.tag = opts.tag || null;
      h.at = now;
    }
    modelRef.current = next;
    if (opts.fresh) simRef.current = createSimulator(next);
    else simRef.current.setModel(next);
    setModelState(next);
    setTick((t) => t + 1);
  }, []);

  const undo = useCallback(() => {
    const h = hist.current;
    if (!h.undo.length) return;
    h.redo.push(modelRef.current);
    const m = h.undo.pop();
    h.tag = null;
    commit(m, { history: false });
    setSel({ comps: [], pipe: null });
  }, [commit]);

  const redo = useCallback(() => {
    const h = hist.current;
    if (!h.redo.length) return;
    h.undo.push(modelRef.current);
    const m = h.redo.pop();
    h.tag = null;
    commit(m, { history: false });
    setSel({ comps: [], pipe: null });
  }, [commit]);

  const patchComp = useCallback(
    (id, patch, tag, name) => {
      const m = modelRef.current;
      commit(
        {
          ...m,
          comps: m.comps.map((c) => (c.id === id ? { ...c, p: { ...c.p, ...patch }, ...(name !== undefined ? { name } : {}) } : c)),
        },
        { tag }
      );
    },
    [commit]
  );

  const renameComp = useCallback(
    (id, name) => {
      const m = modelRef.current;
      commit({ ...m, comps: m.comps.map((c) => (c.id === id ? { ...c, name } : c)) }, { tag: `name:${id}` });
    },
    [commit]
  );

  const patchPipe = useCallback(
    (id, patch, tag) => {
      const m = modelRef.current;
      const pipes = m.pipes.map((p) => (p.id === id ? { ...p, ...patch } : p));
      const p = pipes.find((x) => x.id === id);
      if (p) lastPipe.current = { mat: p.mat, size: p.size, ins: p.ins, env: p.env };
      commit({ ...m, pipes }, { tag });
    },
    [commit]
  );

  const setEnv = useCallback(
    (patch, tag) => {
      const m = modelRef.current;
      commit({ ...m, env: { ...normalizeEnv(m.env), ...patch } }, { tag });
    },
    [commit]
  );

  // Splice a part into a pipe. `existingId` re-uses a free part already on the
  // canvas (dropped onto the pipe) instead of creating a new one. When the pipe
  // is too short, everything beyond it is pushed along to make room. A part with
  // a single port (air vent, expansion vessel, tap...) is hung on a tee that is
  // inserted for it.
  const insertIntoPipe = useCallback(
    (pipeId, type, existingId) => {
      const m = modelRef.current;
      const pipe = m.pipes.find((p) => p.id === pipeId);
      const existing = existingId ? m.comps.find((c) => c.id === existingId) : null;
      const def = TYPES[existing ? existing.type : type];
      const cv = canvasRef.current;
      const r = cv && cv.routeOf(pipeId);
      if (!pipe || !def || !r) return false;
      if (existing && m.pipes.some((p) => p.from.c === existing.id || p.to.c === existing.id)) return false;
      const proto = existing || { id: 'tmp', type: def.type, x: 0, y: 0, rot: 0, p: defaultParams(def.type) };
      const ports = portsOf(proto);
      if (!ports.length) return false;
      const single = ports.length === 1;
      const leg = longestLeg(r.pts);
      const dn = dnForPipe(pipe);
      const withDn = (t) => (TYPES[t].params.some((ps) => ps.k === 'dn') ? { ...defaultParams(t), dn } : defaultParams(t));

      // Make room along the pipe for the part (or for its tee).
      const axis = leg.horizontal ? 'x' : 'y';
      const line = leg[axis];
      const deficit = (single ? TYPES.tee.w : def.w) + 2 * GRID - leg.len;
      const delta = deficit > 0 ? Math.ceil(deficit / GRID) * GRID : 0;
      let comps = m.comps;
      let pipes = m.pipes.filter((p) => p.id !== pipeId);
      if (delta) {
        comps = comps.map((c) => (c.id !== existingId && c[axis] > line ? { ...c, [axis]: c[axis] + delta } : c));
        pipes = pipes.map((p) => {
          if (p.mid == null) return p;
          const pr = cv.routeOf(p.id);
          return pr && pr.axis === axis && p.mid > line ? { ...p, mid: p.mid + delta } : p;
        });
      }
      const pos = { x: leg.x, y: leg.y };
      pos[axis] += delta / 2;
      pos.x = snap(pos.x);
      pos.y = snap(pos.y);

      const base = { mat: pipe.mat, size: pipe.size, ins: pipe.ins, env: pipe.env };
      const half = Math.max(0.05, Math.round((pipe.len / 2) * 100) / 100);
      const added = [];
      const link = (from, to, extra) => {
        const np = { id: nextId([...pipes, ...added], 'p'), from, to, ...base, len: half, elbows: 0, ...extra };
        added.push(np);
      };
      const id = existing ? existing.id : nextId(m.comps, 'c');
      let comp;

      if (single) {
        // Tee in the pipe, part on its branch: above the pipe if its port points
        // down, otherwise below (or to the right of a vertical pipe).
        const pdir = ports[0].dir;
        let teeRot;
        let side;
        let face;
        if (!leg.horizontal) {
          teeRot = 3;
          side = [1, 0];
          face = 'W';
        } else if (pdir === 'S') {
          teeRot = 2;
          side = [0, -1];
          face = 'S';
        } else {
          teeRot = 0;
          side = [0, 1];
          face = 'N';
        }
        const rot = (DIRS.indexOf(face) - DIRS.indexOf(pdir)) & 3;
        const off = 2 * GRID + Math.max(Math.abs(ports[0].x), Math.abs(ports[0].y));
        const teeId = nextId(existing ? m.comps : [...m.comps, { id }], 'c');
        const tee = { id: teeId, type: 'tee', x: pos.x, y: pos.y, rot: teeRot, name: '', p: withDn('tee') };
        const at = { x: pos.x + side[0] * off, y: pos.y + side[1] * off, rot };
        comp = existing ? { ...existing, ...at } : { id, type: def.type, ...at, name: '', p: withDn(def.type) };
        comps = existing ? [...comps.map((c) => (c.id === id ? comp : c)), tee] : [...comps, tee, comp];
        // The run port that looks back along the pipe takes the upstream half.
        const legDir = leg.horizontal ? (leg.dx >= 0 ? 'E' : 'W') : leg.dy >= 0 ? 'S' : 'N';
        const aLooksBack = rotDir('W', teeRot) === DIRS[(DIRS.indexOf(legDir) + 2) & 3];
        link(pipe.from, { c: teeId, p: aLooksBack ? 'a' : 'b' }, { elbows: Math.floor((pipe.elbows || 0) / 2) });
        link({ c: teeId, p: aLooksBack ? 'b' : 'a' }, pipe.to, { elbows: Math.ceil((pipe.elbows || 0) / 2) });
        link({ c: teeId, p: 'c' }, { c: id, p: ports[0].id }, { len: 0.3 });
      } else {
        // Follow the actual flow direction so pumps and check valves point the right way.
        const e = simRef.current.net.pipeEdges[pipeId];
        const rev = e && e.Q < -1e-9;
        const dx = rev ? -leg.dx : leg.dx;
        const dy = rev ? -leg.dy : leg.dy;
        let rot = 0;
        if (leg.horizontal) rot = dx >= 0 ? 0 : 2;
        else rot = dy >= 0 ? 1 : 3;
        comp = existing ? { ...existing, ...pos, rot } : { id, type: def.type, ...pos, rot, name: '', p: withDn(def.type) };
        comps = existing ? comps.map((c) => (c.id === id ? comp : c)) : [...comps, comp];
        const [p0, p1] = ports;
        link(rev ? pipe.to : pipe.from, { c: id, p: p0.id }, { elbows: Math.floor((pipe.elbows || 0) / 2) });
        link({ c: id, p: p1.id }, rev ? pipe.from : pipe.to, { elbows: Math.ceil((pipe.elbows || 0) / 2) });
      }
      commit({ ...m, comps, pipes: [...pipes, ...added] });
      setSel({ comps: [id], pipe: null });
      return true;
    },
    [commit]
  );

  // Move parts. `drop` is set when the move ends a drag, so a free part let go
  // on a pipe is spliced into it; keyboard nudges pass a history tag instead.
  const moveComps = useCallback(
    (ids, dx, dy, opts = {}) => {
      const m = modelRef.current;
      if (!ids.length || (!dx && !dy)) return;
      const cv = canvasRef.current;
      if (opts.drop && ids.length === 1 && cv) {
        const c = m.comps.find((x) => x.id === ids[0]);
        const free = c && !m.pipes.some((p) => p.from.c === c.id || p.to.c === c.id);
        if (free) {
          const near = cv.nearestPipe(c.x + dx, c.y + dy);
          if (near && insertIntoPipe(near, null, c.id)) return;
        }
      }
      const set = new Set(ids);
      // Hand-placed pipe bends travel with the group when both ends move.
      const pipes = m.pipes.map((p) => {
        if (p.mid == null || !set.has(p.from.c) || !set.has(p.to.c)) return p;
        const pr = cv && cv.routeOf(p.id);
        if (!pr || !pr.axis) return p;
        const d = pr.axis === 'x' ? dx : dy;
        return d ? { ...p, mid: p.mid + d } : p;
      });
      commit(
        { ...m, comps: m.comps.map((c) => (set.has(c.id) ? { ...c, x: c.x + dx, y: c.y + dy } : c)), pipes },
        { tag: opts.tag }
      );
    },
    [commit, insertIntoPipe]
  );

  const connect = useCallback(
    (from, to) => {
      const m = modelRef.current;
      if (from.c === to.c && from.p === to.p) return;
      const ca = m.comps.find((c) => c.id === from.c);
      const cb = m.comps.find((c) => c.id === to.c);
      if (!ca || !cb) return;
      const a = portWorld(ca, portsOf(ca).find((x) => x.id === from.p));
      const b = portWorld(cb, portsOf(cb).find((x) => x.id === to.p));
      // 100 px on the drawing is taken as roughly one metre of pipe.
      const len = Math.max(0.2, Math.round((Math.abs(a.x - b.x) + Math.abs(a.y - b.y)) / 10) / 10);
      const pipe = { id: nextId(m.pipes, 'p'), from, to, ...lastPipe.current, len, elbows: 0 };
      commit({ ...m, pipes: [...m.pipes, pipe] });
      setSel({ comps: [], pipe: pipe.id });
    },
    [commit]
  );

  const addComp = useCallback(
    (type, x, y) => {
      const m = modelRef.current;
      if (!TYPES[type]) return;
      const dropped = x != null;
      if (dropped && canvasRef.current) {
        const near = canvasRef.current.nearestPipe(x, y);
        if (near && insertIntoPipe(near, type)) return;
      } else if (selRef.current.pipe && insertIntoPipe(selRef.current.pipe, type)) return;
      let px = x;
      let py = y;
      if (!dropped) {
        const c = canvasRef.current ? canvasRef.current.center() : { x: 300, y: 300 };
        px = c.x;
        py = c.y;
      }
      px = snap(px);
      py = snap(py);
      while (m.comps.some((c) => Math.abs(c.x - px) < 30 && Math.abs(c.y - py) < 30)) {
        px += 40;
        py += 40;
      }
      const comp = { id: nextId(m.comps, 'c'), type, x: px, y: py, rot: 0, name: '', p: defaultParams(type) };
      commit({ ...m, comps: [...m.comps, comp] });
      setSel({ comps: [comp.id], pipe: null });
    },
    [commit, insertIntoPipe]
  );

  const removeSelection = useCallback(() => {
    const m = modelRef.current;
    const s = selRef.current;
    if (s.pipe) {
      commit({ ...m, pipes: m.pipes.filter((p) => p.id !== s.pipe) });
    } else if (s.comps.length) {
      const set = new Set(s.comps);
      commit({
        ...m,
        comps: m.comps.filter((c) => !set.has(c.id)),
        pipes: m.pipes.filter((p) => !set.has(p.from.c) && !set.has(p.to.c)),
      });
    } else return;
    setSel({ comps: [], pipe: null });
  }, [commit]);

  const rotateSelection = useCallback(() => {
    const m = modelRef.current;
    const set = new Set(selRef.current.comps);
    if (!set.size) return;
    commit({ ...m, comps: m.comps.map((c) => (set.has(c.id) ? { ...c, rot: ((c.rot || 0) + 1) & 3 } : c)) });
  }, [commit]);

  const duplicateSelection = useCallback(() => {
    const m = modelRef.current;
    const ids = selRef.current.comps;
    if (!ids.length) return;
    const map = {};
    const comps = [...m.comps];
    ids.forEach((id) => {
      const c = m.comps.find((x) => x.id === id);
      if (!c) return;
      const copy = { ...c, id: nextId(comps, 'c'), x: c.x + 40, y: c.y + 40, p: { ...c.p } };
      map[id] = copy.id;
      comps.push(copy);
    });
    const pipes = [...m.pipes];
    m.pipes.forEach((p) => {
      if (map[p.from.c] && map[p.to.c]) {
        pipes.push({ ...p, id: nextId(pipes, 'p'), from: { c: map[p.from.c], p: p.from.p }, to: { c: map[p.to.c], p: p.to.p }, mid: undefined });
      }
    });
    commit({ ...m, comps, pipes });
    setSel({ comps: Object.values(map), pipe: null });
  }, [commit]);

  const toggleComp = useCallback(
    (id) => {
      const rt = simRef.current.net.rts[id];
      if (!rt) return;
      const fn = TOGGLES[rt.def.type];
      if (fn) patchComp(id, fn(rt.p));
    },
    [patchComp]
  );

  const loadModel = useCallback(
    (m) => {
      hist.current.undo.push(modelRef.current);
      hist.current.redo.length = 0;
      commit(m, { history: false, fresh: true });
      setSel({ comps: [], pipe: null });
      setFitKey((k) => k + 1);
    },
    [commit]
  );

  const onTemplate = (id) => {
    if (!id) return;
    if (modelRef.current.comps.length && !window.confirm(tr(lang, 'confirmTemplate'))) return;
    loadModel(makeTemplate(id));
  };

  const onExport = () => {
    const blob = new Blob([JSON.stringify(modelRef.current, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'instalatie.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const onImport = (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    file.text().then((txt) => {
      try {
        const m = JSON.parse(txt);
        if (!isValidModel(m)) throw new Error('invalid');
        createSimulator(m); // make sure it actually builds before replacing the drawing
        loadModel(m);
      } catch (err) {
        window.alert(tr(lang, 'importFail'));
      }
    });
  };

  // ---- keyboard -------------------------------------------------------------
  useEffect(() => {
    if (!ready) return undefined;
    const typing = (e) => {
      const tag = (e.target.tagName || '').toLowerCase();
      return tag === 'input' || tag === 'select' || tag === 'textarea';
    };
    const ARROWS = { arrowup: [0, -1], arrowdown: [0, 1], arrowleft: [-1, 0], arrowright: [1, 0] };
    const onKey = (e) => {
      if (typing(e)) return;
      const mod = e.metaKey || e.ctrlKey;
      const k = e.key.toLowerCase();
      if (mod && k === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if (mod && k === 'y') {
        e.preventDefault();
        redo();
      } else if (mod && k === 'd') {
        e.preventDefault();
        duplicateSelection();
      } else if (mod && k === 'a') {
        e.preventDefault();
        setSel({ comps: modelRef.current.comps.map((c) => c.id), pipe: null });
      } else if (mod) {
        // leave other shortcuts to the browser
      } else if (k === 'delete' || k === 'backspace') {
        e.preventDefault();
        removeSelection();
      } else if (ARROWS[k]) {
        const ids = selRef.current.comps;
        if (!ids.length) return;
        e.preventDefault();
        const step = GRID * (e.shiftKey ? 5 : 1);
        moveComps(ids, ARROWS[k][0] * step, ARROWS[k][1] * step, { tag: 'nudge' });
      } else if (k === 'r') rotateSelection();
      else if (k === 'v') setTool('select');
      else if (k === 'h') setTool('pan');
      else if (k === 'p') setRunning((r) => !r);
      else if (k === 'escape') setSel({ comps: [], pipe: null });
      else if (k === ' ') {
        e.preventDefault();
        setSpaceDown(true);
      }
    };
    const onKeyUp = (e) => {
      if (e.key === ' ') setSpaceDown(false);
    };
    const onBlur = () => setSpaceDown(false);
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [ready, undo, redo, duplicateSelection, removeSelection, rotateSelection, moveComps]);

  if (!ready || !model) return <div className="hs-root hs-loading">{tr(lang, 'loading')}</div>;

  const sim = simRef.current;
  const warnCount = sim.warnings.filter((w) => w.level !== 'info').length;
  const actions = { rotate: rotateSelection, duplicate: duplicateSelection, remove: removeSelection };

  return (
    <div className="hs-root">
      <div className="hs-toolbar" role="toolbar" aria-label={tr(lang, 'title')}>
        <div className="hs-group">
          <button type="button" className={`hs-btn hs-primary${running ? ' hs-on' : ''}`} onClick={() => setRunning((r) => !r)} title={running ? tr(lang, 'pause') : tr(lang, 'play')}>
            {running ? '❚❚' : '▶'}
          </button>
          <label className="hs-inline">
            <span>{tr(lang, 'speed')}</span>
            <select className="hs-input" value={speed} onChange={(e) => setSpeed(Number(e.target.value))}>
              {SPEEDS.map((s) => (
                <option key={s} value={s}>
                  {s === 1 ? `1× (${tr(lang, 'realtime')})` : `${s}×`}
                </option>
              ))}
            </select>
          </label>
          <span className="hs-clock" title="t">
            {clock(sim.time, lang)}
          </span>
          <button
            type="button"
            className="hs-btn"
            title={tr(lang, 'resetTip')}
            onClick={() => {
              sim.reset();
              setTick((t) => t + 1);
            }}
          >
            ↺ <span className="hs-btn-text">Reset</span>
          </button>
        </div>

        <div className="hs-group">
          <label className="hs-inline">
            <span>{tr(lang, 'outdoor')}</span>
            <NumInput className="hs-input hs-narrow" value={sim.env.tOut} min={-30} max={40} step={1} onChange={(v) => v != null && setEnv({ tOut: v }, 'env:tOut')} />
            <span className="hs-unit">°C</span>
          </label>
          <span className="hs-stat" title={tr(lang, 'sRoomT')}>
            {tr(lang, 'room')} <strong>{fmt.t(sim.net.building.T)}</strong>
          </span>
          {warnCount > 0 && (
            <button type="button" className="hs-btn hs-warnbtn" onClick={() => setSel({ comps: [], pipe: null })} title={tr(lang, 'warnings')}>
              ⚠ {warnCount}
            </button>
          )}
        </div>

        <div className="hs-group hs-grow">
          <button type="button" className="hs-btn" onClick={undo} disabled={!hist.current.undo.length} title={tr(lang, 'undo')}>
            ↶
          </button>
          <button type="button" className="hs-btn" onClick={redo} disabled={!hist.current.redo.length} title={tr(lang, 'redo')}>
            ↷
          </button>
          <button type="button" className="hs-btn" onClick={() => canvasRef.current && canvasRef.current.fit()} title={tr(lang, 'fit')}>
            ⤢
          </button>
          <div className="hs-seg" role="group" aria-label={tr(lang, 'tool')}>
            <button type="button" className={`hs-btn${tool === 'select' ? ' hs-active' : ''}`} aria-pressed={tool === 'select'} onClick={() => setTool('select')} title={tr(lang, 'toolSelect')}>
              ⬚
            </button>
            <button type="button" className={`hs-btn${tool === 'pan' ? ' hs-active' : ''}`} aria-pressed={tool === 'pan'} onClick={() => setTool('pan')} title={tr(lang, 'toolPan')}>
              ✥
            </button>
          </div>
          <label className="hs-inline hs-checks">
            <span>{tr(lang, 'labels')}</span>
            <label>
              <input type="checkbox" checked={labels.flow} onChange={(e) => setLabels({ ...labels, flow: e.target.checked })} /> {tr(lang, 'lFlow')}
            </label>
            <label>
              <input type="checkbox" checked={labels.temp} onChange={(e) => setLabels({ ...labels, temp: e.target.checked })} /> {tr(lang, 'lTemp')}
            </label>
          </label>
        </div>

        <div className="hs-group">
          <select className="hs-input hs-template" value="" onChange={(e) => onTemplate(e.target.value)} aria-label={tr(lang, 'template')}>
            <option value="">{tr(lang, 'loadTemplate')}</option>
            {TEMPLATES.map((t) => (
              <option key={t.id} value={t.id}>
                {lx(lang, t.l)}
              </option>
            ))}
          </select>
          <button type="button" className="hs-btn" onClick={onExport} title={tr(lang, 'export')}>
            ⤓ <span className="hs-btn-text">{tr(lang, 'export')}</span>
          </button>
          <button type="button" className="hs-btn" onClick={() => fileRef.current && fileRef.current.click()} title={tr(lang, 'import')}>
            ⤒ <span className="hs-btn-text">{tr(lang, 'import')}</span>
          </button>
          <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={onImport} />
          <button type="button" className="hs-btn" onClick={() => setLang(lang === 'ro' ? 'en' : 'ro')} title={tr(lang, 'lang')}>
            {lang === 'ro' ? 'EN' : 'RO'}
          </button>
        </div>
      </div>

      <div className="hs-main">
        <Palette lang={lang} onAdd={(type) => addComp(type)} />
        <div className="hs-stage">
          <Canvas
            ref={canvasRef}
            model={model}
            sim={sim}
            sel={sel}
            lang={lang}
            labels={labels}
            running={running}
            onSelect={setSel}
            tool={spaceDown ? 'pan' : tool}
            onMove={(ids, dx, dy) => moveComps(ids, dx, dy, { drop: true })}
            onConnect={connect}
            onDropType={addComp}
            onPipeMid={(id, mid) => patchPipe(id, { mid })}
            onToggle={toggleComp}
          />
          <div className="hs-legend" aria-hidden="true">
            <div className="hs-legend-bar" style={{ background: `linear-gradient(90deg, ${TEMP_STOPS.map((t, i) => `${tempColor(t)} ${(i / (TEMP_STOPS.length - 1)) * 100}%`).join(', ')})` }} />
            <div className="hs-legend-ticks">
              {TEMP_STOPS.map((t) => (
                <span key={t}>{t}°</span>
              ))}
            </div>
          </div>
        </div>
        <Inspector
          model={model}
          sel={sel}
          sim={sim}
          lang={lang}
          actions={actions}
          onPatch={patchComp}
          onRename={renameComp}
          onPatchPipe={patchPipe}
          onEnv={setEnv}
          onPick={(w) => setSel(w.pipe ? { comps: [], pipe: w.pipe } : { comps: [w.comp], pipe: null })}
        />
      </div>
    </div>
  );
}
