import React, { useState, useRef, useEffect, useCallback } from 'react';
import { createSimulator } from './engine/simulator.js';
import { TYPES, portsOf, defaultParams, fmt } from './engine/catalog.js';
import { TEMPLATES, makeTemplate } from './engine/templates.js';
import { normalizeEnv } from './engine/network.js';
import Canvas from './Canvas';
import Palette from './Palette';
import Inspector, { NumInput } from './Inspector';
import { snap, longestLeg, portWorld, tempColor, TEMP_STOPS, GRID } from './geometry';
import { tr, lx } from './i18n';

const STORAGE_KEY = 'hydroSim.v1';
const SPEEDS = [1, 10, 60, 600, 3600];
const DEFAULT_PIPE = { mat: 'pex', size: '26x3', ins: 9, env: 'tech' };

const isValidModel = (m) => m && Array.isArray(m.comps) && Array.isArray(m.pipes) && m.comps.every((c) => TYPES[c.type]);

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
  // is too short for the part, everything beyond it is pushed along to make room.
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
      const proto = existing || { id: 'tmp', type, x: 0, y: 0, rot: 0, p: defaultParams(type) };
      const ports = portsOf(proto);
      if (ports.length < 2) return false;
      const leg = longestLeg(r.pts);
      // Follow the actual flow direction so pumps and check valves point the right way.
      const e = simRef.current.net.pipeEdges[pipeId];
      const rev = e && e.Q < -1e-9;
      const dx = rev ? -leg.dx : leg.dx;
      const dy = rev ? -leg.dy : leg.dy;
      let rot = 0;
      if (leg.horizontal) rot = dx >= 0 ? 0 : 2;
      else rot = dy >= 0 ? 1 : 3;

      const axis = leg.horizontal ? 'x' : 'y';
      const line = leg[axis];
      const deficit = def.w + 2 * GRID - leg.len;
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
      const id = existing ? existing.id : nextId(m.comps, 'c');
      const comp = existing
        ? { ...existing, x: snap(pos.x), y: snap(pos.y), rot }
        : { id, type, x: snap(pos.x), y: snap(pos.y), rot, name: '', p: defaultParams(type) };
      comps = existing ? comps.map((c) => (c.id === id ? comp : c)) : [...comps, comp];

      const [p0, p1] = ports;
      const first = rev ? pipe.to : pipe.from;
      const second = rev ? pipe.from : pipe.to;
      const base = { mat: pipe.mat, size: pipe.size, ins: pipe.ins, env: pipe.env };
      const half = Math.max(0.05, Math.round((pipe.len / 2) * 100) / 100);
      const pa = { id: nextId(pipes, 'p'), from: first, to: { c: id, p: p0.id }, ...base, len: half, elbows: Math.floor((pipe.elbows || 0) / 2) };
      const pb = {
        id: nextId([...pipes, pa], 'p'),
        from: { c: id, p: p1.id },
        to: second,
        ...base,
        len: half,
        elbows: Math.ceil((pipe.elbows || 0) / 2),
      };
      commit({ ...m, comps, pipes: [...pipes, pa, pb] });
      setSel({ comps: [id], pipe: null });
      return true;
    },
    [commit]
  );

  const moveComps = useCallback(
    (ids, dx, dy) => {
      const m = modelRef.current;
      if (ids.length === 1 && canvasRef.current) {
        // A free part dropped onto a pipe is spliced into it.
        const c = m.comps.find((x) => x.id === ids[0]);
        const free = c && !m.pipes.some((p) => p.from.c === c.id || p.to.c === c.id);
        if (free) {
          const near = canvasRef.current.nearestPipe(c.x + dx, c.y + dy);
          if (near && insertIntoPipe(near, null, c.id)) return;
        }
      }
      const set = new Set(ids);
      commit({ ...m, comps: m.comps.map((c) => (set.has(c.id) ? { ...c, x: c.x + dx, y: c.y + dy } : c)) });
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
    const onKey = (e) => {
      const tag = (e.target.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'select' || tag === 'textarea') return;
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
      } else if (!mod && (k === 'delete' || k === 'backspace')) {
        e.preventDefault();
        removeSelection();
      } else if (!mod && k === 'r') rotateSelection();
      else if (k === 'escape') setSel({ comps: [], pipe: null });
      else if (k === ' ') {
        e.preventDefault();
        setRunning((r) => !r);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [ready, undo, redo, duplicateSelection, removeSelection, rotateSelection]);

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
            onMove={moveComps}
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
