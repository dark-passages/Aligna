import { AlertCircle, AlertTriangle, Wand2 } from 'lucide-react';
import { ValidationDiagnostic } from '../types/model';

interface ObjectDiagnosticsPanelProps {
  diagnostics: ValidationDiagnostic[];
  onFix?: (diag: ValidationDiagnostic) => void;
}

export function ObjectDiagnosticsPanel({
  diagnostics,
  onFix,
}: ObjectDiagnosticsPanelProps) {
  if (diagnostics.length === 0) return null;

  const sorted = [...diagnostics].sort((a, b) => {
    if (a.severity === b.severity) return 0;
    return a.severity === 'error' ? -1 : 1;
  });

  const errorCount = diagnostics.filter((d) => d.severity === 'error').length;
  const warningCount = diagnostics.filter((d) => d.severity === 'warning').length;

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-600">
          Errors &amp; Warnings
        </p>
        <div className="flex items-center gap-1.5 text-[10px] font-semibold">
          {errorCount > 0 && (
            <span className="px-1.5 py-0.5 rounded bg-red-100 text-red-700 tabular-nums">
              {errorCount} {errorCount === 1 ? 'error' : 'errors'}
            </span>
          )}
          {warningCount > 0 && (
            <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 tabular-nums">
              {warningCount} {warningCount === 1 ? 'warning' : 'warnings'}
            </span>
          )}
        </div>
      </div>

      <div className="space-y-1.5">
        {sorted.map((d) => {
          const isError = d.severity === 'error';
          return (
            <div
              key={d.id}
              className={`p-2.5 rounded-md border text-xs flex items-start gap-2 ${
                isError
                  ? 'bg-red-50/85 border-red-200 text-red-900'
                  : 'bg-amber-50/85 border-amber-200 text-amber-900'
              }`}
            >
              {isError ? (
                <AlertCircle className="w-3.5 h-3.5 text-red-600 shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
              )}
              <div className="flex-1 min-w-0">
                <p className="text-[11px] font-semibold leading-snug">{d.title}</p>
                <p className="text-[11px] opacity-90 leading-snug mt-0.5">{d.message}</p>
                {d.fixAction && onFix && (
                  <button
                    type="button"
                    onClick={() => onFix(d)}
                    className={`mt-1.5 px-2 py-1 rounded text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer ${
                      isError
                        ? 'bg-red-600 hover:bg-red-700 text-white'
                        : 'bg-amber-600 hover:bg-amber-700 text-white'
                    }`}
                  >
                    <Wand2 className="w-3 h-3" />
                    <span>{d.fixAction.label}</span>
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
