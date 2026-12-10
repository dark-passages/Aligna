import { useEffect, useRef, useState, type RefObject } from 'react';
import { LocateFixed, Map as MapIcon, Minimize2 } from 'lucide-react';

export interface MinimapItem {
  x: number;
  y: number;
  width: number;
  height: number;
  hasError?: boolean;
  kind:
    | 'container'
    | 'node'
    | 'event'
    | 'gateway'
    | 'decision'
    | 'expression'
    | 'input'
    | 'annotation';
}

export interface MinimapEdge {
  points: { x: number; y: number }[];
  dashed?: boolean;
  hasError?: boolean;
}

interface CanvasMinimapProps {
  containerRef: RefObject<HTMLDivElement | null>;
  contentWidth: number;
  contentHeight: number;
  items: MinimapItem[];
  edges?: MinimapEdge[];
  title?: string;
  zoom?: number;
}

const MINIMAP_W = 216;
const MINIMAP_H = 136;

export function CanvasMinimap({
  containerRef,
  contentWidth,
  contentHeight,
  items,
  edges = [],
  title = 'Minimap',
  zoom = 1,
}: CanvasMinimapProps) {
  const miniSvgRef = useRef<SVGSVGElement>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [isPanning, setIsPanning] = useState(false);
  const [viewport, setViewport] = useState({
    scrollLeft: 0,
    scrollTop: 0,
    clientWidth: 1000,
    clientHeight: 600,
  });

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const sync = () => {
      setViewport({
        scrollLeft: el.scrollLeft,
        scrollTop: el.scrollTop,
        clientWidth: el.clientWidth || 1,
        clientHeight: el.clientHeight || 1,
      });
    };

    sync();
    el.addEventListener('scroll', sync, { passive: true });
    const ro = new ResizeObserver(sync);
    ro.observe(el);

    return () => {
      el.removeEventListener('scroll', sync);
      ro.disconnect();
    };
  }, [containerRef, contentWidth, contentHeight, zoom]);

  const isOverflowing =
    contentWidth * zoom > viewport.clientWidth + 4 ||
    contentHeight * zoom > viewport.clientHeight + 4;

  const scale = Math.min(
    MINIMAP_W / Math.max(contentWidth, 1),
    MINIMAP_H / Math.max(contentHeight, 1)
  );
  const drawnW = contentWidth * scale;
  const drawnH = contentHeight * scale;
  const offsetX = (MINIMAP_W - drawnW) / 2;
  const offsetY = (MINIMAP_H - drawnH) / 2;

  const panToClientPoint = (clientX: number, clientY: number) => {
    const el = containerRef.current;
    const svg = miniSvgRef.current;
    if (!el || !svg) return;
    const rect = svg.getBoundingClientRect();
    const localX = clientX - rect.left - offsetX;
    const localY = clientY - rect.top - offsetY;
    const targetCanvasX = localX / scale;
    const targetCanvasY = localY / scale;
    el.scrollTo({
      left: Math.max(0, targetCanvasX * zoom - el.clientWidth / 2),
      top: Math.max(0, targetCanvasY * zoom - el.clientHeight / 2),
    });
  };

  useEffect(() => {
    if (!isPanning) return;
    const onMove = (e: MouseEvent) => panToClientPoint(e.clientX, e.clientY);
    const onUp = () => setIsPanning(false);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  });

  if (!isOverflowing && items.length <= 4) {
    return null;
  }

  if (collapsed) {
    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setCollapsed(false);
        }}
        title="Show diagram minimap"
        className="absolute bottom-3 right-3 z-20 px-2.5 py-1.5 bg-white/95 hover:bg-white border border-slate-200 rounded-md shadow-sm text-[11px] font-medium text-slate-700 flex items-center gap-1.5 cursor-pointer"
      >
        <MapIcon className="w-3.5 h-3.5 text-blue-600" />
        <span>{title}</span>
      </button>
    );
  }

  const vpX = offsetX + (viewport.scrollLeft / zoom) * scale;
  const vpY = offsetY + (viewport.scrollTop / zoom) * scale;
  const vpW = Math.max(12, Math.min(drawnW, (viewport.clientWidth / zoom) * scale));
  const vpH = Math.max(10, Math.min(drawnH, (viewport.clientHeight / zoom) * scale));

  const scrollToOriginOrContent = () => {
    const el = containerRef.current;
    if (!el) return;
    if (items.length === 0) {
      el.scrollTo({ left: 0, top: 0, behavior: 'smooth' });
      return;
    }
    const minX = Math.min(...items.map((it) => it.x));
    const minY = Math.min(...items.map((it) => it.y));
    el.scrollTo({
      left: Math.max(0, (minX - 40) * zoom),
      top: Math.max(0, (minY - 40) * zoom),
      behavior: 'smooth',
    });
  };

  return (
    <div
      onClick={(e) => e.stopPropagation()}
      className="absolute bottom-3 right-3 z-20 bg-white/95 backdrop-blur-xs border border-slate-200 rounded-lg shadow-lg overflow-hidden select-none"
      style={{ width: MINIMAP_W + 16 }}
    >
      <div className="px-2.5 py-1 border-b border-slate-100 bg-slate-50/90 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[10px] font-semibold text-slate-600">
          <MapIcon className="w-3 h-3 text-blue-600" />
          <span>{title}</span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={scrollToOriginOrContent}
            title="Scroll to diagram start"
            aria-label="Scroll to diagram start"
            className="p-0.5 text-slate-400 hover:text-blue-600 rounded cursor-pointer"
          >
            <LocateFixed className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={() => setCollapsed(true)}
            title="Collapse minimap"
            aria-label="Collapse minimap"
            className="p-0.5 text-slate-400 hover:text-slate-700 rounded cursor-pointer"
          >
            <Minimize2 className="w-3 h-3" />
          </button>
        </div>
      </div>

      <div className="p-2 bg-slate-50/40">
        <svg
          ref={miniSvgRef}
          width={MINIMAP_W}
          height={MINIMAP_H}
          className="block rounded border border-slate-200 bg-white cursor-crosshair"
          onMouseDown={(e) => {
            e.stopPropagation();
            panToClientPoint(e.clientX, e.clientY);
            setIsPanning(true);
          }}
        >
          <rect
            x={offsetX}
            y={offsetY}
            width={drawnW}
            height={drawnH}
            fill="#f8fafc"
          />

          {/* Containers (Pools, SubProcesses, Decision Services) */}
          {items
            .filter((it) => it.kind === 'container')
            .map((it, i) => (
              <rect
                key={`mc_${i}`}
                x={offsetX + it.x * scale}
                y={offsetY + it.y * scale}
                width={Math.max(4, it.width * scale)}
                height={Math.max(4, it.height * scale)}
                fill={it.hasError ? '#fef2f2' : '#eff6ff'}
                fillOpacity={it.hasError ? 0.8 : 0.55}
                stroke={it.hasError ? '#dc2626' : '#94a3b8'}
                strokeWidth={it.hasError ? 1.15 : 0.75}
              />
            ))}

          {/* Edges */}
          {edges.map((edge, i) => {
            if (edge.points.length < 2) return null;
            const d = edge.points
              .map(
                (pt, idx) =>
                  `${idx === 0 ? 'M' : 'L'} ${offsetX + pt.x * scale} ${offsetY + pt.y * scale}`
              )
              .join(' ');
            return (
              <path
                key={`me_${i}`}
                d={d}
                fill="none"
                stroke={edge.hasError ? '#dc2626' : '#94a3b8'}
                strokeWidth={edge.hasError ? 1.15 : 0.75}
                strokeDasharray={edge.dashed ? '2 1.5' : undefined}
              />
            );
          })}

          {/* Nodes */}
          {items
            .filter((it) => it.kind !== 'container')
            .map((it, i) => {
              const x = offsetX + it.x * scale;
              const y = offsetY + it.y * scale;
              const w = Math.max(3, it.width * scale);
              const h = Math.max(3, it.height * scale);

              if (it.kind === 'event') {
                return (
                  <circle
                    key={`mn_${i}`}
                    cx={x + w / 2}
                    cy={y + h / 2}
                    r={Math.max(2.2, Math.min(w, h) / 2)}
                    fill={it.hasError ? '#fee2e2' : '#ecfdf5'}
                    stroke={it.hasError ? '#dc2626' : '#059669'}
                    strokeWidth={it.hasError ? 1.2 : 0.9}
                  />
                );
              }
              if (it.kind === 'gateway') {
                const cx = x + w / 2;
                const cy = y + h / 2;
                return (
                  <polygon
                    key={`mn_${i}`}
                    points={`${cx},${y} ${x + w},${cy} ${cx},${y + h} ${x},${cy}`}
                    fill={it.hasError ? '#fee2e2' : '#fffbeb'}
                    stroke={it.hasError ? '#dc2626' : '#d97706'}
                    strokeWidth={it.hasError ? 1.2 : 0.9}
                  />
                );
              }

              const fill = it.hasError
                ? '#fee2e2'
                : it.kind === 'decision'
                ? '#dbeafe'
                : it.kind === 'expression'
                ? '#ede9fe'
                : it.kind === 'input'
                ? '#f1f5f9'
                : it.kind === 'annotation'
                ? '#fef3c7'
                : '#ffffff';
              const stroke = it.hasError
                ? '#dc2626'
                : it.kind === 'decision'
                ? '#2563eb'
                : it.kind === 'expression'
                ? '#7c3aed'
                : it.kind === 'annotation'
                ? '#d97706'
                : '#475569';

              return (
                <rect
                  key={`mn_${i}`}
                  x={x}
                  y={y}
                  width={w}
                  height={h}
                  rx={it.kind === 'input' ? h / 2 : 1.5}
                  fill={fill}
                  stroke={stroke}
                  strokeWidth={it.hasError ? 1.2 : 0.85}
                />
              );
            })}

          {/* Viewport lens */}
          <rect
            x={vpX}
            y={vpY}
            width={vpW}
            height={vpH}
            fill="#2563eb"
            fillOpacity={0.12}
            stroke="#2563eb"
            strokeWidth={1.25}
            rx={2}
          />
        </svg>
      </div>
    </div>
  );
}
