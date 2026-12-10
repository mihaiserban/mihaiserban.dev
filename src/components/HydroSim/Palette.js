import React, { useState } from 'react';
import { CATEGORIES, TYPES } from './engine/catalog.js';
import { Thumb } from './symbols';
import { tr, lx } from './i18n';

export default function Palette({ lang, onAdd }) {
  const [q, setQ] = useState('');
  const needle = q.trim().toLowerCase();
  return (
    <aside className="hs-palette">
      <div className="hs-panel-head">
        <h2>{tr(lang, 'palette')}</h2>
        <input className="hs-input" type="search" placeholder={tr(lang, 'search')} value={q} onChange={(e) => setQ(e.target.value)} aria-label={tr(lang, 'search')} />
      </div>
      <div className="hs-panel-body">
        {CATEGORIES.map((cat) => {
          const items = Object.values(TYPES).filter(
            (d) => d.cat === cat.id && (!needle || `${d.name.ro} ${d.name.en}`.toLowerCase().includes(needle))
          );
          if (!items.length) return null;
          return (
            <section key={cat.id}>
              <h3>{lx(lang, cat.l)}</h3>
              <ul className="hs-pal-list">
                {items.map((d) => (
                  <li key={d.type}>
                    <button
                      type="button"
                      className="hs-pal-item"
                      draggable
                      onDragStart={(e) => {
                        e.dataTransfer.setData('application/x-hydro-type', d.type);
                        e.dataTransfer.effectAllowed = 'copy';
                      }}
                      onClick={() => onAdd(d.type)}
                      title={lx(lang, d.name)}
                    >
                      <Thumb type={d.type} def={d} />
                      <span>{lx(lang, d.name)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
        <p className="hs-hint">{tr(lang, 'paletteHint')}</p>
      </div>
    </aside>
  );
}
