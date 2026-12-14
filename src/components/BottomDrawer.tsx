import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  FileCode2,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Wand2,
} from 'lucide-react';
import { exportBpmnXml, exportDmnXml } from '../engine/camundaXml';
import {
  CONSISTENCY_RULE_CATALOG,
  mergeConsistencyRules,
} from '../engine/consistencyRules';
import {
  validateBpmnXmlWithModdle,
  validateDmnXmlWithModdle,
} from '../engine/operatonModdle';
import { sortByAlpha } from '../engine/sortUtils';
import {
  ConsistencyRuleSettings,
  ValidationDiagnostic,
  WorkspaceProject,
} from '../types/model';

interface BottomDrawerProps {
  open: boolean;
  onToggle: () => void;
  diagnostics: ValidationDiagnostic[];
  project: WorkspaceProject;
  onJumpToDiagnostic: (d: ValidationDiagnostic) => void;
  onFixDiagnostic: (d: ValidationDiagnostic) => void;
  onChangeConsistencyRules: (nextRules: ConsistencyRuleSettings) => void;
}

const MAX_VISIBLE_DIAGNOSTICS = 100;

export function BottomDrawer({
  open,
  onToggle,
  diagnostics,
  project,
  onJumpToDiagnostic,
  onFixDiagnostic,
  onChangeConsistencyRules,
}: BottomDrawerProps) {
  const [tab, setTab] = useState<'diagnostics' | 'rules' | 'xml'>('diagnostics');
  const [severityFilter, setSeverityFilter] = useState<'all' | 'error' | 'warning'>('all');
  const [scopeFilter, setScopeFilter] = useState<
    'all' | 'bpmn' | 'dmn' | 'drd' | 'schema'
  >('all');
  const [diagSearch, setDiagSearch] = useState('');
  const [showAllDiags, setShowAllDiags] = useState(false);
  const [xmlTarget, setXmlTarget] = useState<'bpmn' | 'dmn'>('bpmn');
  const [copied, setCopied] = useState(false);
  const [moddleStatus, setModdleStatus] = useState<{
    valid: boolean;
    warnings: string[];
  } | null>(null);

  const engineProfile = project.engineProfile || 'operaton';
  const rules = useMemo(
    () => mergeConsistencyRules(project.consistencyRules),
    [project.consistencyRules]
  );

  const errorCount = diagnostics.filter((d) => d.severity === 'error').length;
  const warningCount = diagnostics.filter((d) => d.severity === 'warning').length;

  const filteredDiagnostics = useMemo(() => {
    const q = diagSearch.trim().toLowerCase();
    const list = diagnostics.filter((d) => {
      if (severityFilter !== 'all' && d.severity !== severityFilter) return false;
      if (scopeFilter !== 'all' && d.scope !== scopeFilter) return false;
      if (
        q &&
        !d.title.toLowerCase().includes(q) &&
        !d.message.toLowerCase().includes(q) &&
        !d.scope.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
    return sortByAlpha(list, (d) => `${d.title} ${d.message}`);
  }, [diagnostics, severityFilter, scopeFilter, diagSearch]);

  const visibleDiagnostics = useMemo(() => {
    if (showAllDiags || filteredDiagnostics.length <= MAX_VISIBLE_DIAGNOSTICS) {
      return filteredDiagnostics;
    }
    return filteredDiagnostics.slice(0, MAX_VISIBLE_DIAGNOSTICS);
  }, [filteredDiagnostics, showAllDiags]);

  const activeProcess =
    project.processes.find((p) => p.id === project.activeProcessId) ||
    project.processes[0];

  const xmlPreview = useMemo(() => {
    if (xmlTarget === 'bpmn' && activeProcess) {
      return exportBpmnXml(
        activeProcess,
        engineProfile,
        project.dmnModel,
        project.processes
      );
    }
    return exportDmnXml(
      project.dmnModel,
      engineProfile,
      project.schema,
      project.databaseSources
    );
  }, [
    xmlTarget,
    activeProcess,
    project.dmnModel,
    project.processes,
    project.schema,
    project.databaseSources,
    engineProfile,
  ]);

  useEffect(() => {
    if (!open || tab !== 'xml') return;
    let cancelled = false;
    setModdleStatus(null);
    const run = async () => {
      const res =
        xmlTarget === 'bpmn'
          ? await validateBpmnXmlWithModdle(xmlPreview, engineProfile)
          : await validateDmnXmlWithModdle(xmlPreview, engineProfile);
      if (!cancelled) setModdleStatus(res);
    };
    run();
    return () => {
      cancelled = true;
    };
  }, [open, tab, xmlTarget, xmlPreview, engineProfile]);

  const handleCopyXml = async () => {
    await navigator.clipboard.writeText(xmlPreview);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="bg-white border-t border-slate-200 shrink-0">
      {/* Drawer Header Bar */}
      <div className="h-10 px-4 flex items-center justify-between bg-slate-50">
        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={() => {
              setTab('diagnostics');
              if (!open) onToggle();
            }}
            className={`text-xs font-medium flex items-center gap-1.5 cursor-pointer ${
              open && tab === 'diagnostics' ? 'text-blue-600' : 'text-slate-700'
            }`}
          >
            {errorCount > 0 ? (
              <AlertCircle className="w-3.5 h-3.5 text-red-600" />
            ) : warningCount > 0 ? (
              <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
            ) : (
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
            )}
            <span>Diagnostics</span>
            <span className="text-[11px] text-slate-500 tabular-nums">
              ({errorCount} errors · {warningCount} warnings)
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setTab('rules');
              if (!open) onToggle();
            }}
            className={`text-xs font-medium flex items-center gap-1.5 cursor-pointer ${
              open && tab === 'rules' ? 'text-blue-600' : 'text-slate-700'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>Consistency Rules</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setTab('xml');
              if (!open) onToggle();
            }}
            className={`text-xs font-medium flex items-center gap-1.5 cursor-pointer ${
              open && tab === 'xml' ? 'text-blue-600' : 'text-slate-700'
            }`}
          >
            <FileCode2 className="w-3.5 h-3.5" />
            <span>XML Preview ({engineProfile})</span>
          </button>
        </div>

        <button
          type="button"
          onClick={onToggle}
          className="p-1 text-slate-500 hover:text-slate-900 rounded cursor-pointer"
          aria-label={open ? 'Collapse drawer' : 'Expand drawer'}
        >
          {open ? <ChevronDown className="w-4 h-4" /> : <ChevronUp className="w-4 h-4" />}
        </button>
      </div>

      {open && (
        <div className="h-60 border-t border-slate-200 flex flex-col">
          {tab === 'diagnostics' ? (
            <>
              <div className="px-4 py-1.5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2 bg-white">
                <div className="flex items-center gap-2">
                  <div className="flex items-center gap-1">
                    {(['all', 'error', 'warning'] as const).map((sev) => (
                      <button
                        key={sev}
                        type="button"
                        onClick={() => setSeverityFilter(sev)}
                        className={`px-2 py-1 text-[11px] font-medium rounded cursor-pointer capitalize ${
                          severityFilter === sev
                            ? 'bg-slate-900 text-white'
                            : 'text-slate-600 hover:bg-slate-100'
                        }`}
                      >
                        {sev}
                      </button>
                    ))}
                  </div>
                  <span className="h-4 w-px bg-slate-200" aria-hidden="true" />
                  <div className="flex items-center gap-1">
                    {(['all', 'bpmn', 'dmn', 'drd', 'schema'] as const).map((sc) => {
                      const activeCls =
                        sc === 'dmn'
                          ? 'bg-blue-600 text-white'
                          : sc === 'drd'
                          ? 'bg-amber-600 text-white'
                          : sc === 'schema'
                          ? 'bg-emerald-600 text-white'
                          : sc === 'bpmn'
                          ? 'bg-slate-700 text-white'
                          : 'bg-slate-900 text-white';
                      return (
                        <button
                          key={sc}
                          type="button"
                          onClick={() => setScopeFilter(sc)}
                          className={`px-2 py-1 text-[11px] font-medium rounded cursor-pointer uppercase ${
                            scopeFilter === sc
                              ? activeCls
                              : 'text-slate-600 hover:bg-slate-100'
                          }`}
                        >
                          {sc}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="relative w-56">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={diagSearch}
                    onChange={(e) => setDiagSearch(e.target.value)}
                    placeholder="Filter diagnostics..."
                    className="w-full pl-7 pr-2 py-1 text-[11px] border border-slate-200 rounded bg-slate-50 focus:bg-white focus:outline-none focus:border-blue-400"
                  />
                </div>
              </div>

              <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
                {visibleDiagnostics.length === 0 ? (
                  <div className="p-6 text-center text-xs text-emerald-700 flex items-center justify-center gap-2">
                    <CheckCircle2 className="w-4 h-4" />
                    <span>All enabled consistency rules, DMN tables, DRD dependencies, and expressions pass checks.</span>
                  </div>
                ) : (
                  <>
                    {visibleDiagnostics.map((d) => (
                      <div
                        key={d.id}
                        className="px-4 py-2 flex items-center justify-between gap-4 hover:bg-slate-50 text-xs"
                      >
                        <button
                          type="button"
                          onClick={() => onJumpToDiagnostic(d)}
                          className="flex items-start gap-2.5 text-left min-w-0 flex-1 cursor-pointer"
                        >
                          {d.severity === 'error' ? (
                            <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                          ) : (
                            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                          )}
                          <div className="min-w-0">
                            <p className="font-medium text-slate-900">
                              <span
                                className={`uppercase text-[10px] font-mono px-1.5 py-0.5 rounded border mr-2 ${
                                  d.scope === 'dmn'
                                    ? 'bg-blue-50 text-blue-700 border-blue-200'
                                    : d.scope === 'drd'
                                    ? 'bg-amber-50 text-amber-800 border-amber-200'
                                    : d.scope === 'schema'
                                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                    : 'bg-slate-100 text-slate-700 border-slate-300'
                                }`}
                              >
                                {d.scope}
                              </span>
                              {d.title}
                            </p>
                            <p className="text-[11px] text-slate-600 truncate">
                              {d.message}
                            </p>
                          </div>
                        </button>

                        {d.fixAction && (d.scope === 'schema' || d.fixAction.drawerOnly) && (
                          <button
                            type="button"
                            onClick={() => onFixDiagnostic(d)}
                            className="px-2.5 py-1 text-[11px] font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded flex items-center gap-1 shrink-0 cursor-pointer"
                          >
                            <Wand2 className="w-3 h-3" />
                            <span>{d.fixAction.label}</span>
                          </button>
                        )}
                      </div>
                    ))}
                    {filteredDiagnostics.length > visibleDiagnostics.length && (
                      <div className="p-2.5 text-center bg-slate-50">
                        <button
                          type="button"
                          onClick={() => setShowAllDiags(true)}
                          className="text-xs font-medium text-blue-700 hover:underline cursor-pointer"
                        >
                          Showing first {visibleDiagnostics.length} of {filteredDiagnostics.length} diagnostics — Show all
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>
            </>
          ) : tab === 'rules' ? (
            <div className="flex-1 overflow-y-auto p-4 grid grid-cols-1 md:grid-cols-2 gap-3 bg-slate-50/50">
              {sortByAlpha(CONSISTENCY_RULE_CATALOG, (meta) => meta.title).map((meta) => {
                const enabled = Boolean(rules[meta.key]);
                return (
                  <div
                    key={meta.key}
                    className="p-3 bg-white border border-slate-200 rounded-md flex flex-col justify-between gap-2"
                  >
                    <label className="flex items-start gap-2.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={enabled}
                        onChange={(e) =>
                          onChangeConsistencyRules({
                            ...rules,
                            [meta.key]: e.target.checked,
                          })
                        }
                        className="mt-0.5 rounded border-slate-300 text-blue-600"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-slate-900">
                            {meta.title}
                          </span>
                          <span
                            className={`px-1.5 py-0.5 text-[10px] font-mono uppercase rounded ${
                              meta.severity === 'error'
                                ? 'bg-red-50 text-red-700'
                                : 'bg-amber-50 text-amber-700'
                            }`}
                          >
                            {meta.severity}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-600 mt-0.5 leading-snug">
                          {meta.description}
                        </p>
                      </div>
                    </label>
                    {meta.key === 'enforceElementIdPattern' && enabled && (
                      <div className="pl-6">
                        <label className="block text-[10px] font-medium text-slate-600 mb-1">
                          Naming Regex Pattern
                        </label>
                        <input
                          type="text"
                          value={rules.elementIdPattern}
                          onChange={(e) =>
                            onChangeConsistencyRules({
                              ...rules,
                              elementIdPattern: e.target.value,
                            })
                          }
                          placeholder="^[A-Za-z_][A-Za-z0-9_.-]*$"
                          className="w-full px-2 py-1 text-[11px] font-mono border border-slate-200 rounded bg-slate-50"
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="flex-1 flex flex-col min-h-0">
              <div className="px-4 py-1.5 border-b border-slate-100 flex items-center justify-between bg-white">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setXmlTarget('bpmn')}
                    className={`px-2.5 py-1 text-[11px] font-medium rounded cursor-pointer ${
                      xmlTarget === 'bpmn'
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    BPMN 2.0 ({activeProcess?.processKey}.bpmn)
                  </button>
                  <button
                    type="button"
                    onClick={() => setXmlTarget('dmn')}
                    className={`px-2.5 py-1 text-[11px] font-medium rounded cursor-pointer ${
                      xmlTarget === 'dmn'
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    DMN 1.3 ({project.dmnModel.decisions.length} decisions)
                  </button>

                  {moddleStatus && (
                    <span
                      title={
                        moddleStatus.warnings.length > 0
                          ? moddleStatus.warnings.join('; ')
                          : 'Validated cleanly with bpmn-moddle / dmn-moddle'
                      }
                      className={`px-2 py-0.5 text-[10px] font-medium rounded flex items-center gap-1 ${
                        moddleStatus.valid
                          ? 'bg-emerald-50 text-emerald-700'
                          : 'bg-red-50 text-red-700'
                      }`}
                    >
                      <ShieldCheck className="w-3 h-3" />
                      <span>
                        {moddleStatus.valid
                          ? `Moddle Validated${
                              moddleStatus.warnings.length > 0
                                ? ` (${moddleStatus.warnings.length} note)`
                                : ''
                            }`
                          : 'Moddle Parse Warning'}
                      </span>
                    </span>
                  )}
                </div>

                <button
                  type="button"
                  onClick={handleCopyXml}
                  className="px-2.5 py-1 text-[11px] font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded flex items-center gap-1 cursor-pointer"
                >
                  {copied ? (
                    <Check className="w-3 h-3 text-emerald-600" />
                  ) : (
                    <Copy className="w-3 h-3" />
                  )}
                  <span>{copied ? 'Copied' : 'Copy XML'}</span>
                </button>
              </div>
              <pre className="flex-1 p-3 overflow-auto font-mono text-[11px] text-slate-800 bg-slate-50 leading-relaxed">
                {xmlPreview}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
