import { useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Plus,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { compareAlpha } from '../engine/sortUtils';
import {
  BpmnExecutionListener,
  BpmnFormField,
  BpmnMultiInstanceConfig,
  BpmnNode,
  BpmnProcess,
  BpmnTaskListener,
  CamundaTypeRef,
  EngineTargetProfile,
  ServiceImplementationType,
  VersionedBindingKind,
} from '../types/model';

function CollapsibleBlock({
  title,
  badge,
  defaultOpen = false,
  children,
}: {
  title: string;
  badge?: string | number;
  defaultOpen?: boolean;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="pt-2.5 border-t border-slate-200">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="w-full flex items-center justify-between text-left py-1 text-xs font-semibold text-slate-800 hover:text-blue-700 cursor-pointer"
      >
        <span className="flex items-center gap-1.5">
          {open ? (
            <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
          )}
          <span>{title}</span>
        </span>
        {badge !== undefined && badge !== '' && (
          <span className="px-1.5 py-0.5 text-[10px] font-mono bg-slate-100 text-slate-600 rounded">
            {badge}
          </span>
        )}
      </button>
      {open && <div className="mt-2 space-y-2.5">{children}</div>}
    </div>
  );
}

function prefixLabel(engineProfile: EngineTargetProfile): string {
  if (engineProfile === 'camunda8') return 'zeebe';
  if (engineProfile === 'camunda7') return 'camunda';
  return 'operaton';
}

export function ProcessProductionSection({
  process,
  engineProfile,
  onChangeProcess,
}: {
  process: BpmnProcess;
  engineProfile: EngineTargetProfile;
  onChangeProcess: (next: BpmnProcess) => void;
}) {
  const ext = prefixLabel(engineProfile);
  const isFunctional = engineProfile === 'functional';
  const listeners = process.executionListeners || [];

  if (isFunctional) {
    return null;
  }

  const addListener = () => {
    const next: BpmnExecutionListener = {
      id: `el_${Math.random().toString(36).slice(2, 8)}`,
      event: 'start',
      implementationType: 'delegateExpression',
      implementation: '${executionListener}',
    };
    onChangeProcess({
      ...process,
      executionListeners: [...listeners, next],
    });
  };

  return (
    <>
      <CollapsibleBlock
        title={`Deployment & ${
          engineProfile === 'operaton'
            ? 'Operaton'
            : engineProfile === 'camunda7'
            ? 'Camunda 7'
            : 'Camunda 8'
        } Engine`}
        badge={
          process.historyTimeToLive || (engineProfile === 'camunda8' ? 'Zeebe' : 'No TTL')
        }
        defaultOpen
      >
        <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
          <input
            type="checkbox"
            checked={process.isExecutable}
            onChange={(e) =>
              onChangeProcess({ ...process, isExecutable: e.target.checked })
            }
            className="rounded border-slate-300 text-blue-600"
          />
          <span>Executable Process (isExecutable)</span>
        </label>

        {engineProfile !== 'camunda8' && (
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[11px] font-medium text-slate-700 mb-1">
                {ext}:historyTimeToLive
              </label>
              <input
                type="text"
                value={process.historyTimeToLive || ''}
                onChange={(e) =>
                  onChangeProcess({ ...process, historyTimeToLive: e.target.value })
                }
                placeholder="P180D"
                className="w-full px-2 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-700 mb-1">
                {ext}:versionTag
              </label>
              <input
                type="text"
                value={process.versionTag || ''}
                onChange={(e) =>
                  onChangeProcess({ ...process, versionTag: e.target.value })
                }
                placeholder="v1.0.0"
                className="w-full px-2 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
              />
            </div>
          </div>
        )}

        {engineProfile !== 'camunda8' && (
          <>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  Starter Users
                </label>
                <input
                  type="text"
                  value={process.candidateStarterUsers || ''}
                  onChange={(e) =>
                    onChangeProcess({
                      ...process,
                      candidateStarterUsers: e.target.value,
                    })
                  }
                  placeholder="alice, bob"
                  className="w-full px-2 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  Starter Groups
                </label>
                <input
                  type="text"
                  value={process.candidateStarterGroups || ''}
                  onChange={(e) =>
                    onChangeProcess({
                      ...process,
                      candidateStarterGroups: e.target.value,
                    })
                  }
                  placeholder="underwriters"
                  className="w-full px-2 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
                />
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-700 mb-1">
                {ext}:jobPriority
              </label>
              <input
                type="text"
                value={process.jobPriority || ''}
                onChange={(e) =>
                  onChangeProcess({ ...process, jobPriority: e.target.value })
                }
                placeholder="e.g. 50"
                className="w-full px-2 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
              />
            </div>
          </>
        )}
      </CollapsibleBlock>

      <CollapsibleBlock
        title="Process Execution Listeners"
        badge={listeners.length}
        defaultOpen={listeners.length > 0}
      >
        <div className="flex justify-end">
          <button
            type="button"
            onClick={addListener}
            className="text-[11px] font-medium text-blue-600 hover:underline flex items-center gap-0.5 cursor-pointer"
          >
            <Plus className="w-3 h-3" /> Add Listener
          </button>
        </div>
        {listeners.map((lst) => (
          <div
            key={lst.id}
            className="p-2 bg-slate-50 border border-slate-200 rounded-md space-y-1.5"
          >
            <div className="flex items-center justify-between gap-1.5">
              <select
                value={lst.event}
                onChange={(e) =>
                  onChangeProcess({
                    ...process,
                    executionListeners: listeners.map((item) =>
                      item.id === lst.id
                        ? {
                            ...item,
                            event: e.target.value as BpmnExecutionListener['event'],
                          }
                        : item
                    ),
                  })
                }
                className="px-1.5 py-1 text-[11px] border border-slate-200 rounded bg-white"
              >
                <option value="start">start</option>
                <option value="end">end</option>
              </select>
              <select
                value={lst.implementationType}
                onChange={(e) =>
                  onChangeProcess({
                    ...process,
                    executionListeners: listeners.map((item) =>
                      item.id === lst.id
                        ? {
                            ...item,
                            implementationType: e.target
                              .value as BpmnExecutionListener['implementationType'],
                          }
                        : item
                    ),
                  })
                }
                className="flex-1 min-w-0 px-1.5 py-1 text-[11px] border border-slate-200 rounded bg-white"
              >
                <option value="class">Java Class</option>
                <option value="delegateExpression">Delegate Expr</option>
                <option value="expression">Expression</option>
              </select>
              <button
                type="button"
                onClick={() =>
                  onChangeProcess({
                    ...process,
                    executionListeners: listeners.filter((i) => i.id !== lst.id),
                  })
                }
                className="text-slate-400 hover:text-red-600 cursor-pointer"
                aria-label="Remove execution listener"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
            <input
              type="text"
              value={lst.implementation}
              onChange={(e) =>
                onChangeProcess({
                  ...process,
                  executionListeners: listeners.map((item) =>
                    item.id === lst.id
                      ? { ...item, implementation: e.target.value }
                      : item
                  ),
                })
              }
              placeholder="com.example.StartListener"
              className="w-full px-2 py-1 text-[11px] font-mono bg-white border border-slate-200 rounded"
            />
          </div>
        ))}
        {process.rawExtensionXml && process.rawExtensionXml.length > 0 && (
          <p className="text-[11px] text-emerald-700 flex items-center gap-1">
            <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
            <span>
              Preserving {process.rawExtensionXml.length} imported vendor extension element(s) on XML export.
            </span>
          </p>
        )}
      </CollapsibleBlock>
    </>
  );
}

export function NodeProductionSection({
  node,
  engineProfile,
  allProcesses,
  currentProcessId,
  suggestedVariables = [],
  onUpdateNode,
  onJumpToProcess,
}: {
  node: BpmnNode;
  engineProfile: EngineTargetProfile;
  allProcesses: BpmnProcess[];
  currentProcessId: string;
  suggestedVariables?: { path: string; label: string; sourceLabel: string }[];
  onUpdateNode: (updater: (n: BpmnNode) => BpmnNode) => void;
  onJumpToProcess?: (processId: string) => void;
}) {
  const ext = prefixLabel(engineProfile);
  const isFunctional = engineProfile === 'functional';
  const execListeners = node.executionListeners || [];
  const taskListeners = node.taskListeners || [];

  const showAsyncAndListeners =
    !isFunctional &&
    node.type !== 'dataObjectReference' &&
    node.type !== 'dataStoreReference';
  const showMultiInstance =
    node.type === 'task' ||
    node.type === 'userTask' ||
    node.type === 'serviceTask' ||
    node.type === 'sendTask' ||
    node.type === 'receiveTask' ||
    node.type === 'scriptTask' ||
    node.type === 'manualTask' ||
    node.type === 'businessRuleTask' ||
    node.type === 'expressionTask' ||
    node.type === 'callActivity' ||
    node.type === 'subProcess';

  const implType: ServiceImplementationType =
    node.implementationType ||
    (node.className
      ? 'class'
      : node.expression
      ? 'expression'
      : node.delegateExpression
      ? 'delegateExpression'
      : 'topic');

  const calledTargetProc = allProcesses.find(
    (p) => p.processKey === node.calledElement
  );

  const miMode = node.multiInstance?.mode || 'none';

  return (
    <>
      {/* Unified Sub-Process & Call Activity Execution / Target Section */}
      {(node.type === 'callActivity' || node.type === 'subProcess') && (
        <CollapsibleBlock
          title="Process Target & Variable Scope"
          badge={
            node.type === 'callActivity'
              ? node.calledElementBinding || 'latest'
              : node.isExpanded !== false
              ? 'expanded'
              : 'collapsed'
          }
          defaultOpen
        >
          {node.type === 'callActivity' ? (
            <>
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[11px] font-medium text-slate-700">
                    Link Existing Workspace Process
                  </label>
                  {calledTargetProc &&
                    calledTargetProc.id !== currentProcessId &&
                    onJumpToProcess && (
                      <button
                        type="button"
                        onClick={() => onJumpToProcess(calledTargetProc.id)}
                        className="text-[11px] text-blue-600 hover:underline flex items-center gap-1 cursor-pointer"
                      >
                        <span>Open Process</span>
                        <ExternalLink className="w-3 h-3" />
                      </button>
                    )}
                </div>
                <select
                  value={calledTargetProc ? calledTargetProc.processKey : ''}
                  onChange={(e) => {
                    const chosenKey = e.target.value;
                    const target = allProcesses.find((p) => p.processKey === chosenKey);
                    onUpdateNode((n) => ({
                      ...n,
                      calledElement: chosenKey || n.calledElement,
                      name: target ? target.name : n.name,
                    }));
                  }}
                  className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-white"
                >
                  <option value="">-- Select or type custom key above --</option>
                  {[...allProcesses]
                    .sort((a, b) =>
                      compareAlpha(a.name || a.processKey, b.name || b.processKey)
                    )
                    .map((p) => (
                      <option key={p.id} value={p.processKey}>
                        {p.name} ({p.processKey})
                      </option>
                    ))}
                </select>
              </div>

              {engineProfile !== 'camunda8' && !isFunctional && (
                <>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-700 mb-1">
                        {ext}:calledElementBinding
                      </label>
                      <select
                        value={node.calledElementBinding || 'latest'}
                        onChange={(e) =>
                          onUpdateNode((n) => ({
                            ...n,
                            calledElementBinding: e.target
                              .value as VersionedBindingKind,
                          }))
                        }
                        className="w-full px-2 py-1.5 text-xs border border-slate-200 rounded-md bg-white"
                      >
                        <option value="latest">latest</option>
                        <option value="deployment">deployment</option>
                        <option value="version">version</option>
                        <option value="versionTag">versionTag</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-700 mb-1">
                        Tenant ID
                      </label>
                      <input
                        type="text"
                        value={node.calledElementTenantId || ''}
                        onChange={(e) =>
                          onUpdateNode((n) => ({
                            ...n,
                            calledElementTenantId: e.target.value,
                          }))
                        }
                        placeholder="optional tenant"
                        className="w-full px-2 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
                      />
                    </div>
                  </div>
                  {node.calledElementBinding === 'version' && (
                    <div>
                      <label className="block text-[11px] font-medium text-slate-700 mb-1">
                        {ext}:calledElementVersion
                      </label>
                      <input
                        type="text"
                        value={node.calledElementVersion || ''}
                        onChange={(e) =>
                          onUpdateNode((n) => ({
                            ...n,
                            calledElementVersion: e.target.value,
                          }))
                        }
                        placeholder="e.g. 2"
                        className="w-full px-2 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
                      />
                    </div>
                  )}
                  {node.calledElementBinding === 'versionTag' && (
                    <div>
                      <label className="block text-[11px] font-medium text-slate-700 mb-1">
                        {ext}:calledElementVersionTag
                      </label>
                      <input
                        type="text"
                        value={node.calledElementVersionTag || ''}
                        onChange={(e) =>
                          onUpdateNode((n) => ({
                            ...n,
                            calledElementVersionTag: e.target.value,
                          }))
                        }
                        placeholder="e.g. v1.2"
                        className="w-full px-2 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
                      />
                    </div>
                  )}
                </>
              )}
            </>
          ) : (
            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={node.isExpanded !== false}
                onChange={(e) =>
                  onUpdateNode((n) => ({ ...n, isExpanded: e.target.checked }))
                }
                className="rounded border-slate-300 text-blue-600"
              />
              <span>Expanded container on canvas (show inner steps)</span>
            </label>
          )}

          {!isFunctional && (
            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(node.inheritVariables)}
                onChange={(e) =>
                  onUpdateNode((n) => ({ ...n, inheritVariables: e.target.checked }))
                }
                className="rounded border-slate-300 text-blue-600"
              />
              <span>Pass all variables in/out ({ext}:in / out variables=&quot;all&quot;)</span>
            </label>
          )}
        </CollapsibleBlock>
      )}

      {/* Enhanced Service / Send Task Implementation */}
      {!isFunctional && (node.type === 'serviceTask' || node.type === 'sendTask') && (
        <CollapsibleBlock
          title="Service Implementation Mode"
          badge={implType}
          defaultOpen={
            implType === 'class' ||
            implType === 'expression' ||
            node.type === 'sendTask'
          }
        >
          <div>
            <label className="block text-[11px] font-medium text-slate-700 mb-1">
              Implementation Type
            </label>
            <select
              value={implType}
              onChange={(e) =>
                onUpdateNode((n) => ({
                  ...n,
                  implementationType: e.target.value as ServiceImplementationType,
                }))
              }
              className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-white"
            >
              <option value="topic">External Task Topic ({ext}:topic)</option>
              <option value="delegateExpression">
                Delegate Expression ({ext}:delegateExpression)
              </option>
              <option value="class">Java Class ({ext}:class)</option>
              <option value="expression">Expression ({ext}:expression)</option>
            </select>
          </div>
          {implType === 'class' && (
            <div>
              <label className="block text-[11px] font-medium text-slate-700 mb-1">
                {ext}:class
              </label>
              <input
                type="text"
                value={node.className || ''}
                onChange={(e) =>
                  onUpdateNode((n) => ({ ...n, className: e.target.value }))
                }
                placeholder="com.company.bpm.ServiceDelegate"
                className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
              />
            </div>
          )}
          {implType === 'expression' && (
            <>
              <div>
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  {ext}:expression
                </label>
                <input
                  type="text"
                  value={node.expression || ''}
                  onChange={(e) =>
                    onUpdateNode((n) => ({ ...n, expression: e.target.value }))
                  }
                  placeholder="${myService.execute(execution)}"
                  className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
                />
                {!node.expression?.trim() && suggestedVariables.length > 0 && (
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {suggestedVariables.slice(0, 4).map((sv) => (
                      <button
                        key={sv.path}
                        type="button"
                        onClick={() =>
                          onUpdateNode((n) => ({
                            ...n,
                            expression: `\${${sv.path}}`,
                          }))
                        }
                        title={`${sv.label} (${sv.sourceLabel})`}
                        className="px-1.5 py-0.5 text-[10px] font-mono bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 rounded cursor-pointer"
                      >
                        ${'{'}{sv.path}{'}'}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  {ext}:resultVariable (optional)
                </label>
                <input
                  type="text"
                  value={node.resultVariable || ''}
                  onChange={(e) =>
                    onUpdateNode((n) => ({ ...n, resultVariable: e.target.value }))
                  }
                  placeholder="serviceResult"
                  className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
                />
              </div>
            </>
          )}
          {node.type === 'sendTask' && implType === 'topic' && (
            <div>
              <label className="block text-[11px] font-medium text-slate-700 mb-1">
                External Topic ({ext}:topic)
              </label>
              <input
                type="text"
                value={node.topic || ''}
                onChange={(e) =>
                  onUpdateNode((n) => ({ ...n, topic: e.target.value }))
                }
                placeholder="send-notification"
                className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
              />
            </div>
          )}
          {node.type === 'sendTask' && implType === 'delegateExpression' && (
            <div>
              <label className="block text-[11px] font-medium text-slate-700 mb-1">
                Delegate Expression
              </label>
              <input
                type="text"
                value={node.delegateExpression || ''}
                onChange={(e) =>
                  onUpdateNode((n) => ({
                    ...n,
                    delegateExpression: e.target.value,
                  }))
                }
                placeholder="${sendMessageDelegate}"
                className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
              />
            </div>
          )}
        </CollapsibleBlock>
      )}

      {/* Enhanced DMN Binding Versioning */}
      {(node.type === 'businessRuleTask' || node.type === 'expressionTask') &&
        engineProfile !== 'camunda8' &&
        !isFunctional && (
          <CollapsibleBlock
            title="Decision Version Binding"
            badge={node.decisionRefBinding || 'latest'}
            defaultOpen={Boolean(
              node.decisionRefBinding && node.decisionRefBinding !== 'latest'
            )}
          >
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  {ext}:decisionRefBinding
                </label>
                <select
                  value={node.decisionRefBinding || 'latest'}
                  onChange={(e) =>
                    onUpdateNode((n) => ({
                      ...n,
                      decisionRefBinding: e.target.value as VersionedBindingKind,
                    }))
                  }
                  className="w-full px-2 py-1.5 text-xs border border-slate-200 rounded-md bg-white"
                >
                  <option value="latest">latest</option>
                  <option value="deployment">deployment</option>
                  <option value="version">version</option>
                  <option value="versionTag">versionTag</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  Tenant ID
                </label>
                <input
                  type="text"
                  value={node.decisionRefTenantId || ''}
                  onChange={(e) =>
                    onUpdateNode((n) => ({
                      ...n,
                      decisionRefTenantId: e.target.value,
                    }))
                  }
                  placeholder="optional"
                  className="w-full px-2 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
                />
              </div>
            </div>
            {node.decisionRefBinding === 'version' && (
              <div>
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  {ext}:decisionRefVersion
                </label>
                <input
                  type="text"
                  value={node.decisionRefVersion || ''}
                  onChange={(e) =>
                    onUpdateNode((n) => ({
                      ...n,
                      decisionRefVersion: e.target.value,
                    }))
                  }
                  placeholder="1"
                  className="w-full px-2 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
                />
              </div>
            )}
            {node.decisionRefBinding === 'versionTag' && (
              <div>
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  {ext}:decisionRefVersionTag
                </label>
                <input
                  type="text"
                  value={node.decisionRefVersionTag || ''}
                  onChange={(e) =>
                    onUpdateNode((n) => ({
                      ...n,
                      decisionRefVersionTag: e.target.value,
                    }))
                  }
                  placeholder="v1.0"
                  className="w-full px-2 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
                />
              </div>
            )}
          </CollapsibleBlock>
        )}

      {/* Enhanced User Task Routing, Dates, Forms & Task Listeners */}
      {node.type === 'userTask' && (
        <CollapsibleBlock
          title={isFunctional ? 'Assignees, Dates & Form Fields' : 'Routing, Dates, Forms & Task Listeners'}
          badge={
            !isFunctional && taskListeners.length > 0
              ? `${taskListeners.length} lst`
              : node.candidateGroups || (!isFunctional && (node.formKey || node.formRef)) || undefined
          }
          defaultOpen={Boolean(
            node.candidateUsers ||
              node.candidateGroups ||
              (!isFunctional && (node.formKey || node.formRef || taskListeners.length > 0))
          )}
        >
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[11px] font-medium text-slate-700 mb-1">
                {isFunctional ? 'Candidate Users' : `${ext}:candidateUsers`}
              </label>
              <input
                type="text"
                value={node.candidateUsers || ''}
                onChange={(e) =>
                  onUpdateNode((n) => ({ ...n, candidateUsers: e.target.value }))
                }
                placeholder="alice, bob"
                className="w-full px-2 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-700 mb-1">
                {isFunctional ? 'Candidate Groups' : `${ext}:candidateGroups`}
              </label>
              <input
                type="text"
                value={node.candidateGroups || ''}
                onChange={(e) =>
                  onUpdateNode((n) => ({ ...n, candidateGroups: e.target.value }))
                }
                placeholder="underwriters"
                className="w-full px-2 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-1.5">
            <div>
              <label className="block text-[10px] font-medium text-slate-700 mb-1">
                Due Date
              </label>
              <input
                type="text"
                value={node.dueDate || ''}
                onChange={(e) =>
                  onUpdateNode((n) => ({ ...n, dueDate: e.target.value }))
                }
                placeholder="${due}"
                className="w-full px-2 py-1 text-[11px] font-mono border border-slate-200 rounded"
              />
            </div>
            <div>
              <label className="block text-[10px] font-medium text-slate-700 mb-1">
                Follow-Up
              </label>
              <input
                type="text"
                value={node.followUpDate || ''}
                onChange={(e) =>
                  onUpdateNode((n) => ({ ...n, followUpDate: e.target.value }))
                }
                placeholder="PT24H"
                className="w-full px-2 py-1 text-[11px] font-mono border border-slate-200 rounded"
              />
            </div>
            <div>
              <label className="block text-[10px] font-medium text-slate-700 mb-1">
                Priority
              </label>
              <input
                type="text"
                value={node.priority || ''}
                onChange={(e) =>
                  onUpdateNode((n) => ({ ...n, priority: e.target.value }))
                }
                placeholder="50"
                className="w-full px-2 py-1 text-[11px] font-mono border border-slate-200 rounded"
              />
            </div>
          </div>

          {!isFunctional && (
            <>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    {ext}:formKey
                  </label>
                  <input
                    type="text"
                    value={node.formKey || ''}
                    onChange={(e) =>
                      onUpdateNode((n) => ({ ...n, formKey: e.target.value }))
                    }
                    placeholder="embedded:app:..."
                    className="w-full px-2 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    {ext}:formRef
                  </label>
                  <input
                    type="text"
                    value={node.formRef || ''}
                    onChange={(e) =>
                      onUpdateNode((n) => ({ ...n, formRef: e.target.value }))
                    }
                    placeholder="review-form"
                    className="w-full px-2 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
                  />
                </div>
              </div>

              {node.formRef && engineProfile !== 'camunda8' && (
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    {ext}:formRefBinding
                  </label>
                  <select
                    value={node.formRefBinding || 'latest'}
                    onChange={(e) =>
                      onUpdateNode((n) => ({
                        ...n,
                        formRefBinding: e.target.value as VersionedBindingKind,
                      }))
                    }
                    className="w-full px-2 py-1.5 text-xs border border-slate-200 rounded-md bg-white"
                  >
                    <option value="latest">latest</option>
                    <option value="deployment">deployment</option>
                    <option value="version">version</option>
                    <option value="versionTag">versionTag</option>
                  </select>
                </div>
              )}
            </>
          )}

          <div className="pt-1 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium text-slate-700">
                Form Fields ({(node.formFields || []).length})
              </span>
              <button
                type="button"
                onClick={() =>
                  onUpdateNode((n) => ({
                    ...n,
                    formFields: [
                      ...(n.formFields || []),
                      {
                        id: `ff_${Math.random().toString(36).slice(2, 7)}`,
                        schemaPath: '',
                        label: 'New Field',
                        type: 'string',
                        required: false,
                      },
                    ],
                  }))
                }
                className="text-[11px] font-medium text-blue-600 hover:underline flex items-center gap-0.5 cursor-pointer"
              >
                <Plus className="w-3 h-3" /> Add Field
              </button>
            </div>
            {(node.formFields || []).map((ff: BpmnFormField) => (
              <div
                key={ff.id}
                className="p-2 bg-slate-50 border border-slate-200 rounded space-y-1.5"
              >
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={ff.label}
                    onChange={(e) =>
                      onUpdateNode((n) => ({
                        ...n,
                        formFields: (n.formFields || []).map((item) =>
                          item.id === ff.id ? { ...item, label: e.target.value } : item
                        ),
                      }))
                    }
                    placeholder="Field label"
                    className="flex-1 min-w-0 px-2 py-1 text-[11px] bg-white border border-slate-200 rounded"
                  />
                  <select
                    value={ff.type}
                    onChange={(e) =>
                      onUpdateNode((n) => ({
                        ...n,
                        formFields: (n.formFields || []).map((item) =>
                          item.id === ff.id
                            ? { ...item, type: e.target.value as CamundaTypeRef }
                            : item
                        ),
                      }))
                    }
                    className="px-1.5 py-1 text-[11px] border border-slate-200 rounded bg-white"
                  >
                    <option value="string">string</option>
                    <option value="integer">integer</option>
                    <option value="long">long</option>
                    <option value="double">double</option>
                    <option value="boolean">boolean</option>
                    <option value="date">date</option>
                  </select>
                  <label className="flex items-center gap-1 text-[10px] text-slate-600 cursor-pointer shrink-0">
                    <input
                      type="checkbox"
                      checked={ff.required}
                      onChange={(e) =>
                        onUpdateNode((n) => ({
                          ...n,
                          formFields: (n.formFields || []).map((item) =>
                            item.id === ff.id
                              ? { ...item, required: e.target.checked }
                              : item
                          ),
                        }))
                      }
                      className="rounded border-slate-300 text-blue-600"
                    />
                    <span>Req</span>
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateNode((n) => ({
                        ...n,
                        formFields: (n.formFields || []).filter((i) => i.id !== ff.id),
                      }))
                    }
                    className="text-slate-400 hover:text-red-600 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
                <input
                  type="text"
                  value={ff.schemaPath}
                  onChange={(e) =>
                    onUpdateNode((n) => ({
                      ...n,
                      formFields: (n.formFields || []).map((item) =>
                        item.id === ff.id
                          ? { ...item, schemaPath: e.target.value }
                          : item
                      ),
                    }))
                  }
                  placeholder="variable.path"
                  className="w-full px-2 py-1 text-[11px] font-mono bg-white border border-slate-200 rounded"
                />
              </div>
            ))}
          </div>

          {!isFunctional && (
            <div className="pt-1 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium text-slate-700">
                  Task Listeners ({taskListeners.length})
                </span>
              <button
                type="button"
                onClick={() =>
                  onUpdateNode((n) => ({
                    ...n,
                    taskListeners: [
                      ...(n.taskListeners || []),
                      {
                        id: `tl_${Math.random().toString(36).slice(2, 8)}`,
                        event: 'create',
                        implementationType: 'delegateExpression',
                        implementation: '${taskListener}',
                      },
                    ],
                  }))
                }
                className="text-[11px] font-medium text-blue-600 hover:underline flex items-center gap-0.5 cursor-pointer"
              >
                <Plus className="w-3 h-3" /> Add
              </button>
            </div>
            {taskListeners.map((tl) => (
              <div
                key={tl.id}
                className="p-2 bg-slate-50 border border-slate-200 rounded space-y-1"
              >
                <div className="flex items-center gap-1.5">
                  <select
                    value={tl.event}
                    onChange={(e) =>
                      onUpdateNode((n) => ({
                        ...n,
                        taskListeners: (n.taskListeners || []).map((item) =>
                          item.id === tl.id
                            ? { ...item, event: e.target.value as BpmnTaskListener['event'] }
                            : item
                        ),
                      }))
                    }
                    className="px-1.5 py-1 text-[11px] border border-slate-200 rounded bg-white"
                  >
                    <option value="create">create</option>
                    <option value="assignment">assignment</option>
                    <option value="complete">complete</option>
                    <option value="delete">delete</option>
                    <option value="update">update</option>
                    <option value="timeout">timeout</option>
                  </select>
                  <select
                    value={tl.implementationType}
                    onChange={(e) =>
                      onUpdateNode((n) => ({
                        ...n,
                        taskListeners: (n.taskListeners || []).map((item) =>
                          item.id === tl.id
                            ? {
                                ...item,
                                implementationType: e.target
                                  .value as BpmnTaskListener['implementationType'],
                              }
                            : item
                        ),
                      }))
                    }
                    className="flex-1 min-w-0 px-1.5 py-1 text-[11px] border border-slate-200 rounded bg-white"
                  >
                    <option value="class">Java Class</option>
                    <option value="delegateExpression">Delegate Expr</option>
                    <option value="expression">Expression</option>
                  </select>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateNode((n) => ({
                        ...n,
                        taskListeners: (n.taskListeners || []).filter((i) => i.id !== tl.id),
                      }))
                    }
                    className="text-slate-400 hover:text-red-600 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
                <input
                  type="text"
                  value={tl.implementation}
                  onChange={(e) =>
                    onUpdateNode((n) => ({
                      ...n,
                      taskListeners: (n.taskListeners || []).map((item) =>
                        item.id === tl.id ? { ...item, implementation: e.target.value } : item
                      ),
                    }))
                  }
                  placeholder="${assignmentListener}"
                  className="w-full px-2 py-1 text-[11px] font-mono bg-white border border-slate-200 rounded"
                />
              </div>
            ))}
            </div>
          )}
        </CollapsibleBlock>
      )}

      {/* Specific Event Codes / Timer Type */}
      {node.eventDefinition === 'timer' && (
        <div className="pt-2 space-y-2">
          <label className="block text-[11px] font-medium text-slate-700">
            Timer Definition Type
          </label>
          <select
            value={node.timerType || 'duration'}
            onChange={(e) =>
              onUpdateNode((n) => ({
                ...n,
                timerType: e.target.value as BpmnNode['timerType'],
              }))
            }
            className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-white"
          >
            <option value="duration">Time Duration (e.g. PT15M)</option>
            <option value="cycle">Time Cycle (e.g. R3/PT10M)</option>
            <option value="date">ISO Date (e.g. 2026-12-01T09:00:00Z)</option>
          </select>
        </div>
      )}
      {node.eventDefinition === 'error' && (
        <div className="pt-2">
          <label className="block text-[11px] font-medium text-slate-700 mb-1">
            Error Code (errorCode)
          </label>
          <input
            type="text"
            value={node.errorCode || ''}
            onChange={(e) =>
              onUpdateNode((n) => ({ ...n, errorCode: e.target.value }))
            }
            placeholder="ERR_VALIDATION_FAILED"
            className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
          />
        </div>
      )}
      {node.eventDefinition === 'signal' && (
        <div className="pt-2">
          <label className="block text-[11px] font-medium text-slate-700 mb-1">
            Signal Name
          </label>
          <input
            type="text"
            value={node.signalName || ''}
            onChange={(e) =>
              onUpdateNode((n) => ({ ...n, signalName: e.target.value }))
            }
            placeholder="Signal_CaseUpdated"
            className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
          />
        </div>
      )}
      {node.eventDefinition === 'escalation' && (
        <div className="pt-2">
          <label className="block text-[11px] font-medium text-slate-700 mb-1">
            Escalation Code
          </label>
          <input
            type="text"
            value={node.escalationCode || ''}
            onChange={(e) =>
              onUpdateNode((n) => ({ ...n, escalationCode: e.target.value }))
            }
            placeholder="ESC_SUPERVISOR"
            className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
          />
        </div>
      )}

      {/* Async Continuation & Job Executor */}
      {showAsyncAndListeners && engineProfile !== 'camunda8' && (
        <CollapsibleBlock
          title="Asynchronous Continuations & Job Retry"
          badge={
            node.asyncBefore || node.asyncAfter
              ? [node.asyncBefore ? 'before' : '', node.asyncAfter ? 'after' : '']
                  .filter(Boolean)
                  .join('/')
              : undefined
          }
          defaultOpen={Boolean(node.asyncBefore || node.asyncAfter || node.jobRetryTimeCycle)}
        >
          <div className="grid grid-cols-2 gap-2">
            <label className="flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(node.asyncBefore)}
                onChange={(e) =>
                  onUpdateNode((n) => ({ ...n, asyncBefore: e.target.checked }))
                }
                className="rounded border-slate-300 text-blue-600"
              />
              <span>asyncBefore</span>
            </label>
            <label className="flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(node.asyncAfter)}
                onChange={(e) =>
                  onUpdateNode((n) => ({ ...n, asyncAfter: e.target.checked }))
                }
                className="rounded border-slate-300 text-blue-600"
              />
              <span>asyncAfter</span>
            </label>
          </div>
          {(node.asyncBefore || node.asyncAfter) && (
            <label className="flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={node.exclusive !== false}
                onChange={(e) =>
                  onUpdateNode((n) => ({ ...n, exclusive: e.target.checked }))
                }
                className="rounded border-slate-300 text-blue-600"
              />
              <span>Exclusive Job Lock ({ext}:exclusive)</span>
            </label>
          )}
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[11px] font-medium text-slate-700 mb-1">
                Retry Time Cycle
              </label>
              <input
                type="text"
                value={node.jobRetryTimeCycle || ''}
                onChange={(e) =>
                  onUpdateNode((n) => ({ ...n, jobRetryTimeCycle: e.target.value }))
                }
                placeholder="R3/PT10M"
                className="w-full px-2 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-700 mb-1">
                Job Priority
              </label>
              <input
                type="text"
                value={node.jobPriority || ''}
                onChange={(e) =>
                  onUpdateNode((n) => ({ ...n, jobPriority: e.target.value }))
                }
                placeholder="50"
                className="w-full px-2 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
              />
            </div>
          </div>
        </CollapsibleBlock>
      )}

      {/* Multi-Instance Loop Characteristics */}
      {showMultiInstance && (
        <CollapsibleBlock
          title="Multi-Instance Loop"
          badge={miMode !== 'none' ? miMode : undefined}
          defaultOpen={miMode !== 'none'}
        >
          <div>
            <label className="block text-[11px] font-medium text-slate-700 mb-1">
              Loop Mode
            </label>
            <select
              value={miMode}
              onChange={(e) => {
                const mode = e.target.value as BpmnMultiInstanceConfig['mode'];
                onUpdateNode((n) => ({
                  ...n,
                  multiInstance: {
                    ...(n.multiInstance || {}),
                    mode,
                  },
                }));
              }}
              className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-white"
            >
              <option value="none">None (Single execution)</option>
              <option value="parallel">Parallel Multi-Instance (||)</option>
              <option value="sequential">Sequential Multi-Instance (≡)</option>
            </select>
          </div>
          {miMode !== 'none' && !isFunctional && (
            <>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    Collection
                  </label>
                  <input
                    type="text"
                    value={node.multiInstance?.collection || ''}
                    onChange={(e) =>
                      onUpdateNode((n) => ({
                        ...n,
                        multiInstance: {
                          ...(n.multiInstance || { mode: miMode }),
                          collection: e.target.value,
                        },
                      }))
                    }
                    placeholder="items"
                    className="w-full px-2 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    Element Variable
                  </label>
                  <input
                    type="text"
                    value={node.multiInstance?.elementVariable || ''}
                    onChange={(e) =>
                      onUpdateNode((n) => ({
                        ...n,
                        multiInstance: {
                          ...(n.multiInstance || { mode: miMode }),
                          elementVariable: e.target.value,
                        },
                      }))
                    }
                    placeholder="item"
                    className="w-full px-2 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    Loop Cardinality
                  </label>
                  <input
                    type="text"
                    value={node.multiInstance?.loopCardinality || ''}
                    onChange={(e) =>
                      onUpdateNode((n) => ({
                        ...n,
                        multiInstance: {
                          ...(n.multiInstance || { mode: miMode }),
                          loopCardinality: e.target.value,
                        },
                      }))
                    }
                    placeholder="${nrOfItems}"
                    className="w-full px-2 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    Completion Condition
                  </label>
                  <input
                    type="text"
                    value={node.multiInstance?.completionCondition || ''}
                    onChange={(e) =>
                      onUpdateNode((n) => ({
                        ...n,
                        multiInstance: {
                          ...(n.multiInstance || { mode: miMode }),
                          completionCondition: e.target.value,
                        },
                      }))
                    }
                    placeholder="${nrOfCompletedInstances >= 1}"
                    className="w-full px-2 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
                  />
                </div>
              </div>
              {!(node.multiInstance?.collection || '').trim() &&
                suggestedVariables.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1">
                    <span className="text-[10px] text-slate-500">Suggested collections:</span>
                    {suggestedVariables.slice(0, 4).map((sv) => (
                      <button
                        key={`mi_col_${sv.path}`}
                        type="button"
                        onClick={() => {
                          const elemName = sv.path.split('.').pop()?.replace(/s$/, '') || 'item';
                          onUpdateNode((n) => ({
                            ...n,
                            multiInstance: {
                              ...(n.multiInstance || { mode: miMode }),
                              collection: `\${${sv.path}}`,
                              elementVariable:
                                n.multiInstance?.elementVariable || elemName,
                            },
                          }));
                        }}
                        title={`${sv.label} (${sv.sourceLabel})`}
                        className="px-1.5 py-0.5 text-[10px] font-mono bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 rounded cursor-pointer"
                      >
                        {sv.path}
                      </button>
                    ))}
                  </div>
                )}
              {!(node.multiInstance?.completionCondition || '').trim() && (
                <div className="flex flex-wrap items-center gap-1">
                  <span className="text-[10px] text-slate-500">Condition presets:</span>
                  {[
                    '${nrOfCompletedInstances >= 1}',
                    '${nrOfCompletedInstances == nrOfInstances}',
                  ].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() =>
                        onUpdateNode((n) => ({
                          ...n,
                          multiInstance: {
                            ...(n.multiInstance || { mode: miMode }),
                            completionCondition: preset,
                          },
                        }))
                      }
                      className="px-1.5 py-0.5 text-[10px] font-mono bg-slate-100 hover:bg-blue-50 text-slate-700 hover:text-blue-700 border border-slate-200 rounded cursor-pointer"
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
        </CollapsibleBlock>
      )}

      {/* Element Execution Listeners & Extension Preservation */}
      {showAsyncAndListeners && (
        <CollapsibleBlock
          title="Execution Listeners"
          badge={execListeners.length}
          defaultOpen={execListeners.length > 0}
        >
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() =>
                onUpdateNode((n) => ({
                  ...n,
                  executionListeners: [
                    ...(n.executionListeners || []),
                    {
                      id: `el_${Math.random().toString(36).slice(2, 8)}`,
                      event: 'start',
                      implementationType: 'delegateExpression',
                      implementation: '${activityListener}',
                    },
                  ],
                }))
              }
              className="text-[11px] font-medium text-blue-600 hover:underline flex items-center gap-0.5 cursor-pointer"
            >
              <Plus className="w-3 h-3" /> Add Listener
            </button>
          </div>
          {execListeners.map((lst) => (
            <div
              key={lst.id}
              className="p-2 bg-slate-50 border border-slate-200 rounded space-y-1.5"
            >
              <div className="flex items-center gap-1.5">
                <select
                  value={lst.event}
                  onChange={(e) =>
                    onUpdateNode((n) => ({
                      ...n,
                      executionListeners: (n.executionListeners || []).map((item) =>
                        item.id === lst.id
                          ? {
                              ...item,
                              event: e.target.value as BpmnExecutionListener['event'],
                            }
                          : item
                      ),
                    }))
                  }
                  className="px-1.5 py-1 text-[11px] border border-slate-200 rounded bg-white"
                >
                  <option value="start">start</option>
                  <option value="end">end</option>
                </select>
                <select
                  value={lst.implementationType}
                  onChange={(e) =>
                    onUpdateNode((n) => ({
                      ...n,
                      executionListeners: (n.executionListeners || []).map((item) =>
                        item.id === lst.id
                          ? {
                              ...item,
                              implementationType: e.target
                                .value as BpmnExecutionListener['implementationType'],
                            }
                          : item
                      ),
                    }))
                  }
                  className="flex-1 min-w-0 px-1.5 py-1 text-[11px] border border-slate-200 rounded bg-white"
                >
                  <option value="class">Java Class</option>
                  <option value="delegateExpression">Delegate Expr</option>
                  <option value="expression">Expression</option>
                </select>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateNode((n) => ({
                      ...n,
                      executionListeners: (n.executionListeners || []).filter(
                        (i) => i.id !== lst.id
                      ),
                    }))
                  }
                  className="text-slate-400 hover:text-red-600 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
              <input
                type="text"
                value={lst.implementation}
                onChange={(e) =>
                  onUpdateNode((n) => ({
                    ...n,
                    executionListeners: (n.executionListeners || []).map((item) =>
                      item.id === lst.id ? { ...item, implementation: e.target.value } : item
                    ),
                  }))
                }
                placeholder="com.example.Listener"
                className="w-full px-2 py-1 text-[11px] font-mono bg-white border border-slate-200 rounded"
              />
            </div>
          ))}
          {node.rawExtensionXml && node.rawExtensionXml.length > 0 && (
            <p className="text-[11px] text-emerald-700 flex items-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
              <span>
                Preserving {node.rawExtensionXml.length} imported vendor extension(s).
              </span>
            </p>
          )}
        </CollapsibleBlock>
      )}
    </>
  );
}
