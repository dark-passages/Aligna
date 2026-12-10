import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Database,
  Play,
  RotateCcw,
  StepForward,
  Table2,
  Workflow,
} from 'lucide-react';
import { evaluateDrdChain } from '../engine/dmnEvaluator';
import { evaluateJuelExpression } from '../engine/juel';
import {
  buildDefaultPayload,
  coerceValueToType,
  getValueAtPath,
  setValueAtPath,
} from '../engine/schemaSync';
import { sortByAlpha } from '../engine/sortUtils';
import { useResizablePanel } from '../hooks/useResizablePanel';
import {
  BpmnNode,
  DmnEvaluationResult,
  FlattenedSchemaVariable,
  SimulationTraceStep,
  WorkspaceProject,
} from '../types/model';
import { PanelResizeHandle } from './PanelResizeHandle';

interface SimulatorWorkbenchProps {
  project: WorkspaceProject;
  schemaVariables: FlattenedSchemaVariable[];
}

export function SimulatorWorkbench({
  project,
  schemaVariables,
}: SimulatorWorkbenchProps) {
  const [simMode, setSimMode] = useState<'bpmn' | 'dmn'>('bpmn');
  const {
    width: leftPanelWidth,
    isDragging: isResizingLeft,
    startResize: startResizeLeft,
    resetWidth: resetLeftWidth,
  } = useResizablePanel({
    storageKey: 'aligna_panel_sim_left',
    defaultWidth: 360,
    minWidth: 260,
    maxWidth: 600,
    side: 'left',
  });
  const [targetDecisionId, setTargetDecisionId] = useState(
    project.activeDecisionId || project.dmnModel.decisions[0]?.id || ''
  );
  const [payload, setPayload] = useState<Record<string, unknown>>(() =>
    buildDefaultPayload(project.schema, project.databaseSources)
  );
  const [dmnResults, setDmnResults] = useState<DmnEvaluationResult[] | null>(null);
  const [dmnErrors, setDmnErrors] = useState<string[]>([]);

  // BPMN Simulation state
  const activeProcess = useMemo(
    () =>
      project.processes.find((p) => p.id === project.activeProcessId) ||
      project.processes[0],
    [project.processes, project.activeProcessId]
  );

  const [currentNodeId, setCurrentNodeId] = useState<string | null>(null);
  const [liveVars, setLiveVars] = useState<Record<string, unknown>>(() =>
    buildDefaultPayload(project.schema, project.databaseSources)
  );
  const [trace, setTrace] = useState<SimulationTraceStep[]>([]);
  const [simFinished, setSimFinished] = useState(false);
  const [simError, setSimError] = useState<string | null>(null);

  useEffect(() => {
    const fresh = buildDefaultPayload(project.schema, project.databaseSources);
    setPayload(fresh);
    setLiveVars(fresh);
    setDmnResults(null);
    setCurrentNodeId(null);
    setTrace([]);
    setSimFinished(false);
    setSimError(null);
  }, [project.id]);

  const inputVariables = useMemo(
    () =>
      sortByAlpha(
        schemaVariables.filter((v) => v.type !== 'object' && v.sourceKind !== 'dmnOutput'),
        (v) => v.friendlyName || v.path
      ),
    [schemaVariables]
  );

  const handleFieldInput = (v: FlattenedSchemaVariable, raw: string | boolean) => {
    const typedVal =
      typeof raw === 'boolean' ? raw : coerceValueToType(raw, v.type);
    setPayload((prev) => setValueAtPath(prev, v.path, typedVal));
  };

  const handleRunDmn = () => {
    const res = evaluateDrdChain(
      project.dmnModel,
      targetDecisionId,
      payload,
      project.databaseSources,
      schemaVariables
    );
    setDmnResults(res.results);
    setDmnErrors(res.errors);
  };

  const resetBpmnSim = () => {
    const initial = structuredClone(payload);
    setLiveVars(initial);
    setTrace([]);
    setSimFinished(false);
    setSimError(null);
    const startNode = activeProcess?.nodes.find((n) => n.type === 'startEvent');
    setCurrentNodeId(startNode?.id || null);
  };

  const resolveLiveNodeName = (node: BpmnNode): string => {
    if (
      (node.type === 'businessRuleTask' || node.type === 'expressionTask') &&
      node.decisionRef
    ) {
      const dec = project.dmnModel.decisions.find(
        (d) => d.decisionKey === node.decisionRef || d.id === node.decisionRef
      );
      if (dec?.name) return dec.name;
    }
    if (node.type === 'callActivity' && node.calledElement) {
      const target = project.processes.find(
        (p) => p.processKey === node.calledElement
      );
      if (target?.name) return target.name;
    }
    return node.name;
  };

  const executeOneNode = (
    node: BpmnNode,
    vars: Record<string, unknown>,
    stepIndex: number
  ): {
    nextNodeId: string | null;
    nextVars: Record<string, unknown>;
    step: SimulationTraceStep;
    finished: boolean;
    error?: string;
  } => {
    let nextVars = structuredClone(vars);
    const changedKeys: string[] = [];
    const liveNodeName = resolveLiveNodeName(node);
    let actionSummary = `Executed ${liveNodeName}`;
    let dmnEvaluations: DmnEvaluationResult[] | undefined;
    let evaluatedCondition: string | undefined;

    if (node.type === 'serviceTask' || node.type === 'sendTask') {
      // Simulate DB parameter hydration from matching DatabaseSources
      for (const outMap of node.outputMappings) {
        const schemaVar = schemaVariables.find((v) => v.path === outMap.schemaPath);
        if (schemaVar?.sourceKind === 'database') {
          const db = project.databaseSources.find(
            (d) => d.id === schemaVar.field.sourceRef
          );
          const col = schemaVar.field.dbColumn || outMap.localName;
          if (db && col in db.sampleRecord) {
            nextVars = setValueAtPath(nextVars, outMap.schemaPath, db.sampleRecord[col]);
            changedKeys.push(outMap.schemaPath);
          }
        }
      }
      actionSummary =
        changedKeys.length > 0
          ? `Hydrated ${changedKeys.length} parameter(s) from database / service`
          : `Invoked ${node.type === 'sendTask' ? 'send' : 'service'} task (${node.topic || node.delegateExpression || 'default'})`;
    } else if (node.type === 'scriptTask') {
      actionSummary = `Executed script (${node.scriptFormat || 'groovy'})`;
    } else if (node.type === 'callActivity') {
      const calledProc = node.calledElement
        ? project.processes.find((p) => p.processKey === node.calledElement)
        : undefined;
      actionSummary = calledProc
        ? `Invoked process "${calledProc.name}" (${calledProc.processKey})`
        : `Invoked subprocess (${node.calledElement || 'unlinked'})`;
    } else if (node.type === 'subProcess') {
      const innerStart = activeProcess.nodes.find(
        (n) => n.parentSubProcessId === node.id && n.type === 'startEvent'
      );
      if (innerStart) {
        return {
          nextNodeId: innerStart.id,
          nextVars,
          step: {
            stepIndex,
            nodeId: node.id,
            elementId: node.elementId,
            nodeName: liveNodeName,
            nodeType: node.type,
            actionSummary: `Entered embedded subprocess "${liveNodeName}"`,
            variablesSnapshot: nextVars,
            changedKeys,
          },
          finished: false,
        };
      }
    }

    if (node.type === 'businessRuleTask' || node.type === 'expressionTask') {
      if (!node.decisionRef) {
        return {
          nextNodeId: null,
          nextVars,
          step: {
            stepIndex,
            nodeId: node.id,
            elementId: node.elementId,
            nodeName: liveNodeName,
            nodeType: node.type,
            actionSummary: 'Missing decisionRef',
            variablesSnapshot: nextVars,
            changedKeys,
          },
          finished: true,
          error: `${
            node.type === 'expressionTask' ? 'Expression Task' : 'Business Rule Task'
          } "${liveNodeName}" has no linked DMN decisionRef.`,
        };
      }

      // Map BPMN input parameters into DMN evaluation scope
      const evalScope = structuredClone(nextVars);
      const res = evaluateDrdChain(
        project.dmnModel,
        node.decisionRef,
        evalScope,
        project.databaseSources,
        schemaVariables
      );
      dmnEvaluations = res.results;

      if (res.errors.length > 0) {
        return {
          nextNodeId: null,
          nextVars,
          step: {
            stepIndex,
            nodeId: node.id,
            elementId: node.elementId,
            nodeName: liveNodeName,
            nodeType: node.type,
            actionSummary: res.errors[0],
            dmnEvaluations,
            variablesSnapshot: nextVars,
            changedKeys,
          },
          finished: true,
          error: res.errors[0],
        };
      }

      const finalEval = res.results[res.results.length - 1];
      const finalDecision = project.dmnModel.decisions.find(
        (d) => d.id === finalEval?.decisionId || d.decisionKey === finalEval?.decisionKey
      );
      if (finalEval) {
        if (node.resultVariable) {
          if (
            node.mapDecisionResult === 'singleEntry' &&
            finalEval.finalOutput &&
            typeof finalEval.finalOutput === 'object' &&
            !Array.isArray(finalEval.finalOutput)
          ) {
            const outKey = finalDecision?.outputs[0]?.name || finalDecision?.outputs[0]?.schemaPath;
            const outObj = finalEval.finalOutput as Record<string, unknown>;
            const firstVal =
              outKey && outKey in outObj ? outObj[outKey] : Object.values(outObj)[0];
            nextVars = setValueAtPath(nextVars, node.resultVariable, firstVal);
            changedKeys.push(node.resultVariable);
          } else {
            nextVars = setValueAtPath(nextVars, node.resultVariable, finalEval.finalOutput);
            changedKeys.push(node.resultVariable);
          }
        }

        // Also apply explicit outputMappings
        if (
          finalDecision &&
          finalDecision.outputs.length <= 1 &&
          node.outputMappings.length === 1 &&
          finalEval.finalOutput !== undefined &&
          (typeof finalEval.finalOutput !== 'object' ||
            finalEval.finalOutput === null ||
            Array.isArray(finalEval.finalOutput) ||
            !(node.outputMappings[0].localName in (finalEval.finalOutput as Record<string, unknown>)))
        ) {
          const outMap = node.outputMappings[0];
          nextVars = setValueAtPath(nextVars, outMap.schemaPath, finalEval.finalOutput);
          if (!changedKeys.includes(outMap.schemaPath)) {
            changedKeys.push(outMap.schemaPath);
          }
        } else if (
          finalEval.finalOutput &&
          typeof finalEval.finalOutput === 'object' &&
          !Array.isArray(finalEval.finalOutput)
        ) {
          const outObj = finalEval.finalOutput as Record<string, unknown>;
          for (const outMap of node.outputMappings) {
            if (outMap.localName in outObj) {
              nextVars = setValueAtPath(
                nextVars,
                outMap.schemaPath,
                outObj[outMap.localName]
              );
              if (!changedKeys.includes(outMap.schemaPath)) {
                changedKeys.push(outMap.schemaPath);
              }
            }
          }
        }
      }

      actionSummary =
        node.type === 'expressionTask'
          ? `Evaluated FEEL expression${res.results.length > 1 ? ` + ${res.results.length - 1} upstream decision(s)` : ''}`
          : `Evaluated ${res.results.length} DMN table(s) in DRD order`;
    }

    if (node.type === 'endEvent') {
      if (node.parentSubProcessId) {
        const subOutgoing = activeProcess.edges.filter(
          (e) => e.sourceId === node.parentSubProcessId
        );
        if (subOutgoing.length > 0) {
          return {
            nextNodeId: subOutgoing[0].targetId,
            nextVars,
            step: {
              stepIndex,
              nodeId: node.id,
              elementId: node.elementId,
              nodeName: liveNodeName,
              nodeType: node.type,
              actionSummary: 'Completed subprocess',
              variablesSnapshot: nextVars,
              changedKeys,
            },
            finished: false,
          };
        }
      }
      return {
        nextNodeId: null,
        nextVars,
        step: {
          stepIndex,
          nodeId: node.id,
          elementId: node.elementId,
          nodeName: liveNodeName,
          nodeType: node.type,
          actionSummary: 'Process instance completed',
          variablesSnapshot: nextVars,
          changedKeys,
        },
        finished: true,
      };
    }

    // Choose outgoing edge
    const outgoing = activeProcess.edges.filter((e) => e.sourceId === node.id);
    if (outgoing.length === 0) {
      return {
        nextNodeId: null,
        nextVars,
        step: {
          stepIndex,
          nodeId: node.id,
          elementId: node.elementId,
          nodeName: liveNodeName,
          nodeType: node.type,
          actionSummary: 'No outgoing flow',
          variablesSnapshot: nextVars,
          changedKeys,
        },
        finished: true,
      };
    }

    let chosenEdge = outgoing[0];
    if (
      (node.type === 'exclusiveGateway' || node.type === 'inclusiveGateway') &&
      outgoing.length > 1
    ) {
      const conditionalEdges = outgoing.filter((e) => !e.isDefault && e.conditionExpression);
      let matched = conditionalEdges.find((edge) => {
        try {
          return Boolean(evaluateJuelExpression(edge.conditionExpression!, nextVars));
        } catch {
          return false;
        }
      });
      if (!matched) {
        matched = outgoing.find((e) => e.isDefault) || outgoing[0];
        evaluatedCondition = `Fallback -> ${matched.name || matched.elementId}`;
      } else {
        evaluatedCondition = `${matched.conditionExpression} -> true`;
      }
      chosenEdge = matched;
      actionSummary = `Routed via "${chosenEdge.name || chosenEdge.elementId}"`;
    }

    return {
      nextNodeId: chosenEdge.targetId,
      nextVars,
      step: {
        stepIndex,
        nodeId: node.id,
        elementId: node.elementId,
        nodeName: liveNodeName,
        nodeType: node.type,
        actionSummary,
        dmnEvaluations,
        evaluatedCondition,
        variablesSnapshot: nextVars,
        changedKeys,
      },
      finished: false,
    };
  };

  const handleStepBpmn = () => {
    if (!activeProcess) return;
    const startId =
      currentNodeId || activeProcess.nodes.find((n) => n.type === 'startEvent')?.id;
    if (!startId) {
      setSimError('Process has no Start Event.');
      return;
    }
    const node = activeProcess.nodes.find((n) => n.id === startId);
    if (!node) return;

    const outcome = executeOneNode(node, liveVars, trace.length + 1);
    setLiveVars(outcome.nextVars);
    setTrace((prev) => [...prev, outcome.step]);
    setCurrentNodeId(outcome.nextNodeId);
    setSimFinished(outcome.finished);
    if (outcome.error) setSimError(outcome.error);
  };

  const handleRunFullBpmn = () => {
    if (!activeProcess) return;
    const startNode = activeProcess.nodes.find((n) => n.type === 'startEvent');
    if (!startNode) {
      setSimError('Process has no Start Event.');
      return;
    }

    let currId: string | null = startNode.id;
    let workingVars = structuredClone(payload);
    const steps: SimulationTraceStep[] = [];
    let guard = 0;
    let err: string | null = null;

    while (currId && guard < 30) {
      guard++;
      const node = activeProcess.nodes.find((n) => n.id === currId);
      if (!node) break;
      const res = executeOneNode(node, workingVars, steps.length + 1);
      steps.push(res.step);
      workingVars = res.nextVars;
      currId = res.nextNodeId;
      if (res.error) {
        err = res.error;
        break;
      }
      if (res.finished) break;
    }

    setLiveVars(workingVars);
    setTrace(steps);
    setCurrentNodeId(currId);
    setSimFinished(true);
    setSimError(err);
  };

  const visitedNodeIds = useMemo(() => new Set(trace.map((t) => t.nodeId)), [trace]);

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-hidden bg-slate-50">
      {/* Simulator Sub-Header */}
      <div className="px-5 py-2.5 bg-white border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
          <button
            type="button"
            onClick={() => setSimMode('bpmn')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap ${
              simMode === 'bpmn'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Workflow className="w-3.5 h-3.5" />
            <span>BPMN + DMN Process Simulator</span>
          </button>
          <button
            type="button"
            onClick={() => setSimMode('dmn')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap ${
              simMode === 'dmn'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Table2 className="w-3.5 h-3.5" />
            <span>DMN &amp; DRD Table Tester</span>
          </button>
        </div>

        {simMode === 'bpmn' ? (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={resetBpmnSim}
              className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md flex items-center gap-1.5 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset</span>
            </button>
            <button
              type="button"
              onClick={handleStepBpmn}
              disabled={simFinished}
              className="px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-40 rounded-md flex items-center gap-1.5 cursor-pointer"
            >
              <StepForward className="w-3.5 h-3.5" />
              <span>Step</span>
            </button>
            <button
              type="button"
              onClick={handleRunFullBpmn}
              className="px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-md flex items-center gap-1.5 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              <span>Run Process</span>
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <select
              value={targetDecisionId}
              onChange={(e) => setTargetDecisionId(e.target.value)}
              className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-white"
            >
              {sortByAlpha(
                project.dmnModel.decisions,
                (d) => `${d.name || d.decisionKey} ${d.decisionKey}`
              ).map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name} ({d.decisionKey})
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={handleRunDmn}
              className="px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-md flex items-center gap-1.5 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              <span>Evaluate DMN Chain</span>
            </button>
          </div>
        )}
      </div>

      {/* Body Split: Left Input Form | Right Live Execution Output */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Left: Test Payload & DB Mock Inputs */}
        <aside
          style={{ width: leftPanelWidth }}
          className="bg-white overflow-y-auto p-4 space-y-4 shrink-0"
        >
          <div>
            <h3 className="font-display text-xs font-semibold text-slate-900">
              Test Payload
            </h3>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Generated directly from your process variables.
            </p>
          </div>

          {inputVariables.length === 0 ? (
            <p className="text-xs text-slate-500">
              No process or database input variables defined yet.
            </p>
          ) : (
            <div className="space-y-3">
              {inputVariables.map((v) => {
                const currentVal = getValueAtPath(payload, v.path);
                return (
                  <div key={v.path} className="space-y-1">
                    <div className="flex items-center justify-between text-[11px] gap-2">
                      <span className="font-medium text-slate-900 flex items-center gap-1 truncate">
                        {v.sourceKind === 'database' && (
                          <Database className="w-3 h-3 text-slate-400 shrink-0" />
                        )}
                        <span className="truncate">{v.friendlyName || v.path}</span>
                      </span>
                      <span className="text-slate-400 shrink-0">{v.type}</span>
                    </div>
                    <p className="text-[10px] font-mono text-slate-400 truncate">
                      {v.path}
                    </p>

                    {v.type === 'enum' && v.enumValues ? (
                      <select
                        value={String(currentVal ?? v.enumValues[0] ?? '')}
                        onChange={(e) => handleFieldInput(v, e.target.value)}
                        className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-md bg-white"
                      >
                        {sortByAlpha(v.enumValues, (x) => x).map((opt) => (
                          <option key={opt} value={opt}>
                            {opt}
                          </option>
                        ))}
                      </select>
                    ) : v.type === 'boolean' ? (
                      <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={Boolean(currentVal)}
                          onChange={(e) => handleFieldInput(v, e.target.checked)}
                          className="rounded border-slate-300 text-blue-600"
                        />
                        <span>{Boolean(currentVal) ? 'true' : 'false'}</span>
                      </label>
                    ) : (
                      <input
                        type={v.type === 'integer' || v.type === 'double' ? 'number' : 'text'}
                        step={v.type === 'double' ? '0.01' : '1'}
                        value={currentVal !== undefined ? String(currentVal) : ''}
                        onChange={(e) => handleFieldInput(v, e.target.value)}
                        className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
                      />
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </aside>

        <PanelResizeHandle
          onMouseDown={startResizeLeft}
          onDoubleClick={resetLeftWidth}
          isDragging={isResizingLeft}
          ariaLabel="Resize test payload panel"
        />

        {/* Right: Execution Trace & Results */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {simMode === 'dmn' ? (
            <>
              {!dmnResults ? (
                <div className="bg-white border border-slate-200 rounded-lg p-8 text-center">
                  <Table2 className="w-6 h-6 text-slate-300 mx-auto mb-2" />
                  <p className="text-sm font-medium text-slate-800">
                    Ready to evaluate DMN &amp; DRD chain
                  </p>
                  <p className="text-xs text-slate-500 mt-1 mb-4">
                    Upstream required decisions and database parameters will run in topological order.
                  </p>
                  <button
                    type="button"
                    onClick={handleRunDmn}
                    className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-md cursor-pointer"
                  >
                    Evaluate DMN Chain
                  </button>
                </div>
              ) : (
                <div className="space-y-4">
                  {dmnErrors.length > 0 && (
                    <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 flex items-start gap-2">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                      <div>
                        {dmnErrors.map((e, idx) => (
                          <p key={idx}>{e}</p>
                        ))}
                      </div>
                    </div>
                  )}

                  {dmnResults.map((res, idx) => (
                    <div
                      key={res.decisionId}
                      className="bg-white border border-slate-200 rounded-lg p-4 space-y-3"
                    >
                      <div className="flex items-center justify-between">
                        <div>
                          <span className="text-[11px] font-semibold text-blue-600">
                            Stage {idx + 1} · {res.hitPolicy}
                          </span>
                          <h4 className="font-display text-sm font-semibold text-slate-900">
                            {res.decisionName}
                          </h4>
                        </div>
                        <span className="text-xs font-medium text-emerald-700 flex items-center gap-1 tabular-nums">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          {res.matchedRules.length} rule(s) matched
                        </span>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                        <div className="p-3 bg-slate-50 border border-slate-200 rounded">
                          <p className="text-[11px] font-semibold text-slate-600 mb-1.5">
                            Resolved Inputs
                          </p>
                          <pre className="font-mono text-[11px] text-slate-800 overflow-x-auto">
                            {JSON.stringify(res.resolvedInputs, null, 2)}
                          </pre>
                        </div>
                        <div className="p-3 bg-emerald-50/40 border border-emerald-200 rounded">
                          <p className="text-[11px] font-semibold text-emerald-800 mb-1.5">
                            Output Values
                          </p>
                          <pre className="font-mono text-[11px] text-slate-900 overflow-x-auto">
                            {res.finalOutput === undefined
                              ? 'null'
                              : JSON.stringify(res.finalOutput, null, 2)}
                          </pre>
                        </div>
                      </div>

                      {res.matchedRules.length > 0 && (
                        <p className="text-[11px] text-slate-500">
                          Matched Rules:{' '}
                          <span className="font-mono text-slate-800">
                            {res.matchedRules
                              .map(
                                (m) =>
                                  `Row #${m.ruleIndex}${m.annotation ? ` (${m.annotation})` : ''}`
                              )
                              .join(', ')}
                          </span>
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </>
          ) : (
            /* BPMN Process Simulator View */
            <div className="space-y-4">
              {activeProcess && (
                <div className="bg-white border border-slate-200 rounded-lg p-4">
                  <p className="text-xs font-semibold text-slate-700 mb-3">
                    Live Token Path — {activeProcess.name}
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    {activeProcess.nodes.map((n) => {
                      const isCurr = currentNodeId === n.id;
                      const wasVisited = visitedNodeIds.has(n.id);
                      return (
                        <div
                          key={n.id}
                          className={`px-3 py-1.5 rounded-md border text-xs font-medium transition-colors ${
                            isCurr
                              ? 'border-blue-600 bg-blue-50 text-blue-700'
                              : wasVisited
                              ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                              : 'border-slate-200 bg-slate-50 text-slate-500'
                          }`}
                        >
                          {resolveLiveNodeName(n)}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {simError && (
                <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{simError}</span>
                </div>
              )}

              {trace.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-lg p-8 text-center">
                  <Workflow className="w-6 h-6 text-slate-300 mx-auto mb-2" />
                  <p className="text-sm font-medium text-slate-800">
                    Adjust input variables on the left and click Run Process
                  </p>
                  <p className="text-xs text-slate-500 mt-1">
                    Each Business Rule Task executes its linked DMN DRD chain and each Exclusive Gateway evaluates JUEL expressions against live process state.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {trace.map((step) => (
                    <div
                      key={step.stepIndex}
                      className="bg-white border border-slate-200 rounded-lg p-4 space-y-2"
                    >
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-slate-900">
                          <span className="font-mono text-slate-400 mr-2 tabular-nums">
                            #{step.stepIndex}
                          </span>
                          {step.nodeName}
                        </span>
                        <span className="text-[11px] font-mono text-slate-500">
                          {step.nodeType}
                        </span>
                      </div>

                      <p className="text-xs text-slate-700">{step.actionSummary}</p>

                      {step.evaluatedCondition && (
                        <p className="text-[11px] font-mono text-blue-700 bg-blue-50 px-2.5 py-1 rounded">
                          JUEL: {step.evaluatedCondition}
                        </p>
                      )}

                      {step.changedKeys.length > 0 && (
                        <p className="text-[11px] text-emerald-700 font-mono">
                          Updated variables: {step.changedKeys.join(', ')}
                        </p>
                      )}

                      {step.dmnEvaluations && step.dmnEvaluations.length > 0 && (
                        <div className="pt-2 border-t border-slate-100 space-y-1">
                          {step.dmnEvaluations.map((de) => (
                            <div
                              key={de.decisionId}
                              className="text-[11px] font-mono text-slate-600 flex items-center justify-between"
                            >
                              <span>
                                DMN {de.decisionKey} ({de.matchedRules.length} matched)
                              </span>
                              <span className="text-slate-900">
                                {JSON.stringify(de.finalOutput)}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
