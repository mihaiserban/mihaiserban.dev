import React, { useState, useEffect } from 'react';
import { TYPES, paramsOf, fmt, trendOf } from './engine/catalog.js';
import Trend from './Trend';
import { PIPE_MATERIALS, PIPE_SIZES, pipeDims } from './engine/physics.js';
import { tr, lx } from './i18n';

const localise = (lang, d) => (d ? { ...d, s: d.s.map(([l, v]) => [lx(lang, l), v]) } : null);

// Number field that lets you type freely and commits valid values.
export function NumInput({ value, onChange, min, max, step, placeholder, id, className = 'hs-input' }) {
  const [text, setText] = useState(value == null ? '' : String(value));
  const [focus, setFocus] = useState(false);
  useEffect(() => {
    if (!focus) setText(value == null ? '' : String(value));
  }, [value, focus]);
  return (
    <input
      id={id}
      className={className}
      type="number"
      inputMode="decimal"
      value={text}
      min={min}
      max={max}
      step={step}
      placeholder={placeholder}
      onFocus={() => setFocus(true)}
      onBlur={() => {
        setFocus(false);
        if (text === '') return;
        let v = Number(text);
        if (!Number.isFinite(v)) return;
        if (min != null && v < min) v = min;
        if (max != null && v > max) v = max;
        if (v !== value) onChange(v);
      }}
      onChange={(e) => {
        const s = e.target.value;
        setText(s);
        if (s === '') {
          onChange(null);
          return;
        }
        const v = Number(s);
        if (Number.isFinite(v) && (min == null || v >= min) && (max == null || v <= max)) onChange(v);
      }}
    />
  );
}

const Row = ({ label, unit, tag, tip, children, htmlFor }) => (
  <div className="hs-row">
    <label htmlFor={htmlFor}>
      {label}
      {tag && (
        <span className="hs-tag" title={tip}>
          {tag}
        </span>
      )}
    </label>
    <div className="hs-field">
      {children}
      {unit ? <span className="hs-unit">{unit}</span> : null}
    </div>
  </div>
);

const Live = ({ rows, lang }) => (
  <dl className="hs-live">
    {rows.map(([l, v], i) => (
      // eslint-disable-next-line react/no-array-index-key
      <div key={i}>
        <dt>{lx(lang, l)}</dt>
        <dd>{typeof v === 'object' ? lx(lang, v) : v}</dd>
      </div>
    ))}
  </dl>
);

function CompPanel({ comp, sim, lang, model, onPatch, onRename, actions }) {
  const def = TYPES[comp.type];
  const p = paramsOf(comp);
  const rt = sim.net.rts[comp.id];
  const [presetNote, setPresetNote] = useState(null);
  useEffect(() => setPresetNote(null), [comp.id]);
  const [advOpen, setAdvOpen] = useState(false);
  const renderParam = (ps) => {
          if (ps.show && !ps.show(p)) return null;
          const fid = `hs-p-${ps.k}`;
          const label = lx(lang, ps.l);
          const tag = ps.typical ? tr(lang, 'typical') : null;
          const tip = ps.typical ? tr(lang, 'typicalTip') : undefined;
          if (ps.t === 'b') {
            return (
              <div className="hs-row hs-check" key={ps.k}>
                <label htmlFor={fid}>
                  <input id={fid} type="checkbox" checked={!!p[ps.k]} onChange={(e) => onPatch(comp.id, { [ps.k]: e.target.checked })} />
                  {label}
                </label>
              </div>
            );
          }
          if (ps.t === 's') {
            return (
              <Row key={ps.k} label={label} htmlFor={fid}>
                <select
                  id={fid}
                  className="hs-input"
                  value={String(p[ps.k])}
                  onChange={(e) => {
                    const o = ps.opts.find((x) => String(x.v) === e.target.value);
                    onPatch(comp.id, { [ps.k]: o ? o.v : e.target.value });
                  }}
                >
                  {ps.opts.map((o) => (
                    <option key={o.v} value={String(o.v)}>
                      {lx(lang, o.l)}
                    </option>
                  ))}
                </select>
              </Row>
            );
          }
          if (ps.t === 'ref') {
            const options = model.comps.filter((c) => ps.types.includes(c.type));
            return (
              <Row key={ps.k} label={label} htmlFor={fid}>
                <select id={fid} className="hs-input" value={p[ps.k] || ''} onChange={(e) => onPatch(comp.id, { [ps.k]: e.target.value })}>
                  <option value="">—</option>
                  {options.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name || lx(lang, TYPES[c.type].short)} ({c.id})
                    </option>
                  ))}
                </select>
              </Row>
            );
          }
          const raw = comp.p ? comp.p[ps.k] : undefined;
          const isAuto = ps.auto && (raw == null || raw === '');
          return (
            <Row key={ps.k} label={label} unit={ps.u} tag={tag} tip={tip} htmlFor={fid}>
              {ps.slider && (
                <input
                  type="range"
                  className="hs-range"
                  min={ps.min}
                  max={ps.max}
                  step={ps.step}
                  value={p[ps.k]}
                  aria-label={label}
                  onChange={(e) => onPatch(comp.id, { [ps.k]: Number(e.target.value) }, `p:${comp.id}:${ps.k}`)}
                />
              )}
              <NumInput
                id={fid}
                value={isAuto ? null : p[ps.k]}
                placeholder={isAuto ? `${p[ps.k]} (${tr(lang, 'auto')})` : ''}
                min={ps.min}
                max={ps.max}
                step={ps.step}
                onChange={(v) => {
                  if (v == null && !ps.auto) return;
                  onPatch(comp.id, { [ps.k]: v }, `p:${comp.id}:${ps.k}`);
                }}
              />
            </Row>
          );
        };
  return (
    <>
      <div className="hs-panel-head">
        <h2>{lx(lang, def.name)}</h2>
        <div className="hs-actions">
          <button type="button" className="hs-btn" onClick={actions.rotate} title={tr(lang, 'rotate')}>
            ⟳
          </button>
          <button type="button" className="hs-btn" onClick={actions.duplicate} title={tr(lang, 'duplicate')}>
            ⧉
          </button>
          <button type="button" className="hs-btn hs-danger" onClick={actions.remove} title={tr(lang, 'del')}>
            ✕
          </button>
        </div>
      </div>
      <div className="hs-panel-body">
        <Row label={tr(lang, 'name')} htmlFor="hs-name">
          <input id="hs-name" className="hs-input" type="text" value={comp.name || ''} placeholder={lx(lang, def.short)} onChange={(e) => onRename(comp.id, e.target.value)} />
        </Row>
        {def.presets && (
          <Row label={tr(lang, 'preset')} htmlFor="hs-preset">
            <select
              id="hs-preset"
              className="hs-input"
              value=""
              onChange={(e) => {
                const ps = def.presets[Number(e.target.value)];
                if (!ps) return;
                onPatch(comp.id, ps.p, null, !comp.name ? lx(lang, ps.name) : undefined);
                setPresetNote(ps);
              }}
            >
              <option value="">{tr(lang, 'presetNone')}</option>
              {def.presets.map((ps, i) => (
                // eslint-disable-next-line react/no-array-index-key
                <option key={i} value={i}>
                  {lx(lang, ps.name)} {ps.ver ? '' : `(${tr(lang, 'unverified')})`}
                </option>
              ))}
            </select>
          </Row>
        )}
        {presetNote && (
          <p className={`hs-note ${presetNote.ver ? 'hs-ok' : 'hs-caution'}`}>
            <strong>{tr(lang, presetNote.ver ? 'verified' : 'unverified')}:</strong> {lx(lang, presetNote.note) || '—'}
          </p>
        )}

        <h3>{tr(lang, 'params')}</h3>
        {def.params.filter((ps) => !ps.adv).map(renderParam)}
        {def.params.some((ps) => ps.adv) && (
          <details className="hs-details hs-adv" open={advOpen} onToggle={(e) => setAdvOpen(e.currentTarget.open)}>
            <summary>{tr(lang, 'advanced')}</summary>
            {def.params.filter((ps) => ps.adv).map(renderParam)}
          </details>
        )}

        {rt && def.read && (
          <>
            <h3>{tr(lang, 'live')}</h3>
            <Trend id={comp.id} time={sim.time} lang={lang} data={localise(lang, trendOf(rt, sim))} />
            <Live rows={def.read(rt, sim)} lang={lang} />
          </>
        )}
        <Warnings sim={sim} lang={lang} filter={(w) => w.comp === comp.id} />
      </div>
    </>
  );
}

function PipePanel({ pipe, sim, lang, onPatchPipe, actions }) {
  const e = sim.net.pipeEdges[pipe.id];
  const dim = pipeDims(pipe);
  const mat = PIPE_MATERIALS[pipe.mat] ? pipe.mat : 'pex';
  const patch = (o, tag) => onPatchPipe(pipe.id, o, tag);
  const rows = [];
  if (e) {
    const { nodes } = sim.net;
    const dp = Math.abs(nodes[e.a].p - nodes[e.b].p);
    const tin = e.Q >= 0 ? e.cells[0] : e.cells[e.n - 1];
    const tout = e.Q >= 0 ? e.cells[e.n - 1] : e.cells[0];
    let amb = sim.env.tTech;
    if (pipe.env === 'out') amb = sim.env.tOut;
    else if (pipe.env === 'room') amb = sim.net.building.T;
    rows.push(
      [tr(lang, 'flow'), `${fmt.lpm(e.Q)} · ${fmt.m3h(e.Q)}`],
      [tr(lang, 'velocity'), `${(Math.abs(e.Q) / e.area).toFixed(2)} m/s`],
      [tr(lang, 'dp'), `${fmt.kpa(dp)} (${(dp / Math.max(0.05, e.L)).toFixed(0)} Pa/m)`],
      [tr(lang, 'tInOut'), `${tin.toFixed(1)} → ${tout.toFixed(1)} °C`],
      [tr(lang, 'pressure'), `${(nodes[e.a].p / 1e5).toFixed(2)} / ${(nodes[e.b].p / 1e5).toFixed(2)} bar`],
      [tr(lang, 'heatLoss'), fmt.w(e.uaCell * e.n * (e.Tm - amb))],
      [tr(lang, 'volume'), `${(e.V * 1000).toFixed(2)} L`]
    );
  }
  return (
    <>
      <div className="hs-panel-head">
        <h2>{tr(lang, 'pipe')}</h2>
        <div className="hs-actions">
          <button type="button" className="hs-btn hs-danger" onClick={actions.remove} title={tr(lang, 'del')}>
            ✕
          </button>
        </div>
      </div>
      <div className="hs-panel-body">
        <Row label={tr(lang, 'material')} htmlFor="hs-mat">
          <select id="hs-mat" className="hs-input" value={mat} onChange={(ev) => patch({ mat: ev.target.value, size: PIPE_SIZES[ev.target.value][Math.min(2, PIPE_SIZES[ev.target.value].length - 1)].id })}>
            {Object.keys(PIPE_MATERIALS).map((k) => (
              <option key={k} value={k}>
                {lx(lang, PIPE_MATERIALS[k])}
              </option>
            ))}
          </select>
        </Row>
        <Row label={tr(lang, 'size')} htmlFor="hs-size">
          <select id="hs-size" className="hs-input" value={dim.label} onChange={(ev) => patch({ size: ev.target.value })}>
            {PIPE_SIZES[mat].map((s) => (
              <option key={s.id} value={s.id}>
                {s.id} — Ø int. {s.d} mm
              </option>
            ))}
          </select>
        </Row>
        <Row label={tr(lang, 'length')} unit="m" htmlFor="hs-len">
          <NumInput id="hs-len" value={pipe.len} min={0.05} max={500} step={0.1} onChange={(v) => v != null && patch({ len: v }, `pl:${pipe.id}`)} />
        </Row>
        <Row label={tr(lang, 'elbows')} htmlFor="hs-elb">
          <NumInput id="hs-elb" value={pipe.elbows || 0} min={0} max={50} step={1} onChange={(v) => v != null && patch({ elbows: v }, `pe:${pipe.id}`)} />
        </Row>
        <Row label={tr(lang, 'insulation')} unit="mm" htmlFor="hs-ins">
          <NumInput id="hs-ins" value={pipe.ins || 0} min={0} max={100} step={1} onChange={(v) => v != null && patch({ ins: v }, `pi:${pipe.id}`)} />
        </Row>
        <Row label={tr(lang, 'location')} htmlFor="hs-env">
          <select id="hs-env" className="hs-input" value={pipe.env || 'tech'} onChange={(ev) => patch({ env: ev.target.value })}>
            <option value="tech">{tr(lang, 'locTech')}</option>
            <option value="out">{tr(lang, 'locOut')}</option>
            <option value="room">{tr(lang, 'locRoom')}</option>
          </select>
        </Row>
        <h3>{tr(lang, 'live')}</h3>
        {e && (
          <Trend
            id={`pipe:${pipe.id}`}
            time={sim.time}
            lang={lang}
            data={{
              unit: '°C',
              s: [
                [tr(lang, 'tIn'), e.Q >= 0 ? e.cells[0] : e.cells[e.n - 1]],
                [tr(lang, 'tOutEnd'), e.Q >= 0 ? e.cells[e.n - 1] : e.cells[0]],
              ],
            }}
          />
        )}
        <Live rows={rows} lang={lang} />
        <Warnings sim={sim} lang={lang} filter={(w) => w.pipe === pipe.id} />
        <p className="hs-hint">{tr(lang, 'insertHint')}</p>
      </div>
    </>
  );
}

export function Warnings({ sim, lang, filter, onPick, showEmpty }) {
  const list = sim.warnings.filter(filter || (() => true));
  if (!list.length) return showEmpty ? <p className="hs-hint">{tr(lang, 'noWarnings')}</p> : null;
  return (
    <ul className="hs-warnings">
      {list.map((w, i) => (
        // eslint-disable-next-line react/no-array-index-key
        <li key={i} className={`hs-w-${w.level}`}>
          {onPick && (w.comp || w.pipe) ? (
            <button type="button" onClick={() => onPick(w)}>
              {lx(lang, w.msg)}
            </button>
          ) : (
            lx(lang, w.msg)
          )}
        </li>
      ))}
    </ul>
  );
}

function EnvPanel({ model, sim, lang, onEnv, onPick }) {
  const { env, stats } = sim;
  const b = env.building;
  const setB = (o, tag) => onEnv({ building: { ...b, ...o } }, tag);
  const cop = stats.pEl > 20 ? stats.pHeat / stats.pEl : null;
  void model;
  return (
    <>
      <div className="hs-panel-head">
        <h2>{tr(lang, 'env')}</h2>
      </div>
      <div className="hs-panel-body">
        <Row label={tr(lang, 'tOut')} unit="°C" htmlFor="hs-tout">
          <input type="range" className="hs-range" min={-25} max={25} step={1} value={env.tOut} aria-label={tr(lang, 'tOut')} onChange={(e) => onEnv({ tOut: Number(e.target.value) }, 'env:tOut')} />
          <NumInput id="hs-tout" value={env.tOut} min={-30} max={40} step={1} onChange={(v) => v != null && onEnv({ tOut: v }, 'env:tOut')} />
        </Row>
        <Row label={tr(lang, 'tTech')} unit="°C" htmlFor="hs-ttech">
          <NumInput id="hs-ttech" value={env.tTech} min={-10} max={35} step={1} onChange={(v) => v != null && onEnv({ tTech: v }, 'env:tTech')} />
        </Row>
        <Row label={tr(lang, 'bMode')} htmlFor="hs-bmode">
          <select id="hs-bmode" className="hs-input" value={b.mode} onChange={(e) => setB({ mode: e.target.value })}>
            <option value="dynamic">{tr(lang, 'bDynamic')}</option>
            <option value="fixed">{tr(lang, 'bFixed')}</option>
          </select>
        </Row>
        <Row label={tr(lang, 'tRoom')} unit="°C" htmlFor="hs-troom">
          <NumInput id="hs-troom" value={b.tRoom} min={5} max={30} step={0.5} onChange={(v) => v != null && setB({ tRoom: v }, 'env:tRoom')} />
        </Row>
        {b.mode === 'dynamic' && (
          <>
            <Row label={tr(lang, 'hLoss')} unit="W/K" htmlFor="hs-hloss">
              <NumInput id="hs-hloss" value={b.hLoss} min={10} max={3000} step={5} onChange={(v) => v != null && setB({ hLoss: v }, 'env:hLoss')} />
            </Row>
            <Row label={tr(lang, 'cap')} unit="MJ/K" htmlFor="hs-cap">
              <NumInput id="hs-cap" value={b.capMJ} min={5} max={2000} step={5} onChange={(v) => v != null && setB({ capMJ: v }, 'env:cap')} />
            </Row>
            <Row label={tr(lang, 'gains')} unit="W" htmlFor="hs-gains">
              <NumInput id="hs-gains" value={b.gains} min={0} max={20000} step={50} onChange={(v) => v != null && setB({ gains: v }, 'env:gains')} />
            </Row>
          </>
        )}

        <h3>{tr(lang, 'summary')}</h3>
        <Trend
          id="env"
          time={sim.time}
          lang={lang}
          data={{ unit: 'kW', minSpan: 1, s: [[tr(lang, 'sHeat'), (stats.pHeat || 0) / 1000], [tr(lang, 'sRoom'), (stats.pRoom || 0) / 1000]] }}
        />
        <Live
          lang={lang}
          rows={[
            [tr(lang, 'sRoomT'), fmt.t(sim.net.building.T)],
            [tr(lang, 'sHeat'), fmt.kw(stats.pHeat || 0)],
            [tr(lang, 'sEl'), fmt.kw(stats.pEl || 0)],
            [tr(lang, 'sCop'), cop ? cop.toFixed(2) : '–'],
            [tr(lang, 'sRoom'), fmt.kw(stats.pRoom || 0)],
            [tr(lang, 'sNeed'), fmt.kw(Math.max(0, stats.pBuilding || 0))],
            [tr(lang, 'sLoss'), fmt.w(stats.pLoss || 0)],
          ]}
        />

        <h3>{tr(lang, 'warnings')}</h3>
        <Warnings sim={sim} lang={lang} onPick={onPick} showEmpty />

        <details className="hs-details">
          <summary>{tr(lang, 'help')}</summary>
          <ul>
            {['help1', 'help2', 'help6', 'help7', 'help3', 'help4', 'help5'].map((k) => (
              <li key={k}>{tr(lang, k)}</li>
            ))}
          </ul>
        </details>
        <details className="hs-details">
          <summary>{tr(lang, 'model')}</summary>
          <p>{tr(lang, 'modelNote')}</p>
        </details>
      </div>
    </>
  );
}

export default function Inspector(props) {
  const { model, sel, sim, lang } = props;
  let content;
  if (sel.pipe) {
    const pipe = model.pipes.find((p) => p.id === sel.pipe);
    content = pipe ? <PipePanel pipe={pipe} {...props} /> : null;
  } else if (sel.comps.length === 1) {
    const comp = model.comps.find((c) => c.id === sel.comps[0]);
    content = comp ? <CompPanel comp={comp} {...props} /> : null;
  } else if (sel.comps.length > 1) {
    content = (
      <>
        <div className="hs-panel-head">
          <h2>
            {sel.comps.length} {tr(lang, 'selMulti')}
          </h2>
          <div className="hs-actions">
            <button type="button" className="hs-btn" onClick={props.actions.rotate} title={tr(lang, 'rotate')}>
              ⟳
            </button>
            <button type="button" className="hs-btn" onClick={props.actions.duplicate} title={tr(lang, 'duplicate')}>
              ⧉
            </button>
            <button type="button" className="hs-btn hs-danger" onClick={props.actions.remove} title={tr(lang, 'del')}>
              ✕
            </button>
          </div>
        </div>
        <div className="hs-panel-body">
          <p className="hs-hint">{tr(lang, 'multiHint')}</p>
        </div>
      </>
    );
  }
  if (!content) content = <EnvPanel {...props} />;
  void sim;
  return <aside className="hs-inspector">{content}</aside>;
}
