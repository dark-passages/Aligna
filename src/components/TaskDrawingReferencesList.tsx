import { ArrowUpRight, Layers } from 'lucide-react';
import { DrawingReferenceItem } from '../engine/drawingReferences';
import { sortByAlpha } from '../engine/sortUtils';
import { OBJECT_REF_STYLES, ObjectRefIcon } from './TaskIcons';

interface TaskDrawingReferencesListProps {
  references: DrawingReferenceItem[];
  onOpenReference: (ref: DrawingReferenceItem) => void;
  title?: string;
}

export function TaskDrawingReferencesList({
  references,
  onOpenReference,
  title = 'Referencing Drawings',
}: TaskDrawingReferencesListProps) {
  return (
    <div className="pt-3 border-t border-slate-200 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
          <Layers className="w-3.5 h-3.5 text-slate-500" />
          <span>{title}</span>
        </span>
        <span className="text-[11px] font-medium text-slate-500 tabular-nums">
          {references.length}
        </span>
      </div>

      {references.length === 0 ? (
        <p className="text-[11px] text-slate-400 italic">
          Not referenced by any other drawings yet.
        </p>
      ) : (
        <div className="space-y-1.5">
          {sortByAlpha(references, (item) => item.name).map((item) => {
            const style = OBJECT_REF_STYLES[item.kind];
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onOpenReference(item)}
                title={`Open drawing: ${item.name}`}
                className={`w-full text-left px-2.5 py-2 rounded-md border transition-colors flex items-center justify-between gap-2 cursor-pointer group ${style.buttonClass}`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <ObjectRefIcon kind={item.kind} size={13} />
                    <span
                      className={`px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide border rounded shrink-0 bg-white/80 ${style.badgeClass}`}
                    >
                      {item.badge}
                    </span>
                    <span
                      className={`text-xs font-medium text-slate-800 group-hover:underline truncate ${style.titleHoverClass}`}
                    >
                      {item.name}
                    </span>
                    {item.isCurrent && (
                      <span className="text-[9px] font-medium text-slate-500 shrink-0">
                        (Current)
                      </span>
                    )}
                  </div>
                  {item.subtitle && (
                    <p className={`text-[10px] truncate mt-0.5 ${style.subtextClass}`}>
                      {item.subtitle}
                    </p>
                  )}
                </div>
                <ArrowUpRight
                  className={`w-3.5 h-3.5 opacity-70 group-hover:opacity-100 shrink-0 ${style.iconColorClass}`}
                />
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
