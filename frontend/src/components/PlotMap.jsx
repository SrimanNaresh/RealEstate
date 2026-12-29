import { useMemo, useRef, useState } from 'react';
import { PLOT_COLORS, label, saleStatus } from '../lib/format.js';

export const centroid = poly => {
  let x = 0, y = 0; for (const [a, b] of poly) { x += a; y += b; } return [x / poly.length, y / poly.length];
};

/** Zoomable plan with plot polygons. coords are normalised 0..1. */
export default function PlotMap({ version, regions, plots, selected, onSelect, dim, children, onCanvasClick, onCanvasMove, svgExtra, cursor }) {
  const [zoom, setZoom] = useState(1);
  const svgRef = useRef(null);
  const W = version.image_width, H = version.image_height;
  const byId = useMemo(() => Object.fromEntries((plots || []).map(p => [p.id.toLowerCase(), p])), [plots]);
  const pt = e => {
    const r = svgRef.current.getBoundingClientRect();
    return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))];
  };
  const fs = Math.max(W, H) * 0.012;
  return (
    <div>
      <div className="map-tools no-print">
        <button className="btn sm" onClick={() => setZoom(z => Math.min(6, z * 1.4))} aria-label="Zoom in">＋</button>
        <button className="btn sm" onClick={() => setZoom(z => Math.max(1, z / 1.4))} aria-label="Zoom out">－</button>
        <button className="btn sm" onClick={() => setZoom(1)}>Fit</button>
        <span className="small muted">{Math.round(zoom * 100)}%</span>
        {children}
      </div>
      <div className="map-wrap" style={{ overflow: 'auto', maxHeight: '75vh' }}>
        <div className="map-viewport" style={{ width: `${zoom * 100}%` }}>
          <img src={version.image_url} alt="Layout plan" draggable={false} />
          <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} style={{ cursor: cursor || 'default' }}
            onClick={onCanvasClick ? e => onCanvasClick(pt(e), e) : undefined}
            onMouseMove={onCanvasMove ? e => onCanvasMove(pt(e), e) : undefined}>
            {regions.map(rg => {
              const p = byId[rg.plot_id.toLowerCase()];
              const pts = rg.polygon.map(([x, y]) => `${x * W},${y * H}`).join(' ');
              const sel = selected && selected.toLowerCase() === rg.plot_id.toLowerCase();
              const color = PLOT_COLORS[saleStatus(p)] || '#1f6feb';
              const [cx, cy] = centroid(rg.polygon);
              const faded = dim && p && !dim(p);
              return (
                <g key={rg.plot_id} onClick={onSelect ? e => { e.stopPropagation(); onSelect(rg.plot_id); } : undefined} style={{ cursor: onSelect ? 'pointer' : undefined }}>
                  <title>{p ? `Plot ${p.plot_label || p.site_number} · ${label(saleStatus(p))}${p.area_sqft ? ` · ${Number(p.area_sqft)} sq.ft` : ''}` : rg.plot_id}</title>
                  <polygon points={pts} fill={color} fillOpacity={faded ? 0.08 : sel ? 0.65 : 0.4} stroke={sel ? '#000' : color} strokeWidth={sel ? fs * 0.25 : fs * 0.1} />
                  {p && <text x={cx * W} y={cy * H} fontSize={fs} textAnchor="middle" dominantBaseline="central" fill="#111" stroke="#fff" strokeWidth={fs * 0.15} paintOrder="stroke" style={{ pointerEvents: 'none', fontWeight: 600 }}>{p.plot_label || p.site_number}</text>}
                </g>
              );
            })}
            {svgExtra && svgExtra(W, H, fs)}
          </svg>
        </div>
      </div>
    </div>
  );
}

export function Legend() {
  return <div className="legend">{Object.entries(PLOT_COLORS).map(([k, c]) => <span key={k}><i style={{ background: c }} />{label(k)}</span>)}</div>;
}
