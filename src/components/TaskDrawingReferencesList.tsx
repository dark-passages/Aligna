import { ArrowUpRight, Layers } from 'lucide-react';
import { DrawingReferenceItem } from '../engine/drawingReferences';
import { sortByAlpha } from '../engine/sortUtils';

interface TaskDrawingReferencesListProps {
  references: DrawingReferenceItem[];
  onOpenReference: (ref: DrawingReferenceItem) => void;
  title?: string;
}

const BADGE_CLASSES: Record<DrawingReferenceItem['kind'], string> = {
  drd: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  dmn: 'bg-blue-50 text-blue-700 border-blue-200',
  expression: 'bg-violet-50 text-violet-700 border-violet-200',
  bpmn: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  subprocess: 'bg-amber-50 text-amber-800 border-amber-200',
};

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
          {sortByAlpha(references, (item) => item.name).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => onOpenReference(item)}
              title={`Open drawing: ${item.name}`}
              className="w-full text-left px-2.5 py-2 rounded-md border border-slate-200 bg-slate-50/70 hover:bg-blue-50 hover:border-blue-300 transition-colors flex items-center justify-between gap-2 cursor-pointer group"
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span
                    className={`px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide border rounded shrink-0 ${
                      BADGE_CLASSES[item.kind]
                    }`}
                  >
                    {item.badge}
                  </span>
                  <span className="text-xs font-medium text-slate-800 group-hover:text-blue-700 group-hover:underline truncate">
                    {item.name}
                  </span>
                  {item.isCurrent && (
                    <span className="text-[9px] font-medium text-slate-500 shrink-0">
                      (Current)
                    </span>
                  )}
                </div>
                {item.subtitle && (
                  <p className="text-[10px] text-slate-500 truncate mt-0.5">
                    {item.subtitle}
                  </p>
                )}
              </div>
              <ArrowUpRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-blue-600 shrink-0" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
