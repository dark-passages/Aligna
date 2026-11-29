import { createPortal } from 'react-dom';
import { ArrowRight, Link2, X } from 'lucide-react';
import { ReferenceMatch, ReferenceTargetKind } from '../engine/referenceSync';

export interface PendingReferenceCheck {
  kind: ReferenceTargetKind;
  oldValue: string;
  newValue: string;
  label: string;
  matches: ReferenceMatch[];
  onApply: (updateAllRefs: boolean) => void;
  onRevert?: () => void;
}

interface ReferenceUpdateModalProps {
  pending: PendingReferenceCheck | null;
  onResolve: (decision: 'updateAll' | 'keepOnlyHere' | 'cancel') => void;
}

const SCOPE_STYLES: Record<ReferenceMatch['scope'], string> = {
  DRD: 'bg-sky-50 text-sky-700 border-sky-200',
  DMN: 'bg-blue-50 text-blue-700 border-blue-200',
  Expression: 'bg-violet-50 text-violet-700 border-violet-200',
  BPMN: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  Variables: 'bg-amber-50 text-amber-700 border-amber-200',
};

export function ReferenceUpdateModal({
  pending,
  onResolve,
}: ReferenceUpdateModalProps) {
  if (!pending) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-900/45 p-4"
      onClick={() => onResolve('cancel')}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Update connected references"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg bg-white border border-slate-200 rounded-lg shadow-2xl overflow-hidden flex flex-col max-h-[85vh]"
      >
        <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Link2 className="w-4 h-4 text-blue-600 shrink-0" />
            <div>
              <h3 className="font-display text-sm font-semibold text-slate-900">
                Update Connected References?
              </h3>
              <p className="text-[11px] text-slate-500">
                {pending.matches.length} reference(s) use "{pending.oldValue}"
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onResolve('cancel')}
            className="p-1 text-slate-400 hover:text-slate-700 rounded cursor-pointer"
            aria-label="Cancel rename"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto text-xs">
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-md flex flex-wrap items-center gap-2 font-mono">
            <span className="text-slate-600 line-through">{pending.oldValue}</span>
            <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <span className="font-semibold text-blue-700">{pending.newValue}</span>
          </div>

          <p className="text-slate-600 leading-relaxed">
            Updating all references keeps your DRD, DMN tables, FEEL expressions, and BPMN workflows consistent and connected.
          </p>

          <div className="border border-slate-200 rounded-md divide-y divide-slate-100 max-h-56 overflow-y-auto">
            {pending.matches.map((m) => (
              <div key={m.id} className="px-3 py-2 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-medium text-slate-900 truncate">{m.label}</p>
                  <p className="text-[11px] text-slate-500 truncate">{m.detail}</p>
                </div>
                <span
                  className={`px-2 py-0.5 text-[10px] font-semibold border rounded shrink-0 ${
                    SCOPE_STYLES[m.scope]
                  }`}
                >
                  {m.scope}
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            onClick={() => onResolve('cancel')}
            className="px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 rounded-md cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => onResolve('keepOnlyHere')}
            className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-md cursor-pointer"
          >
            Only Rename Here
          </button>
          <button
            type="button"
            onClick={() => onResolve('updateAll')}
            className="px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-md cursor-pointer"
          >
            Update All References ({pending.matches.length})
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
