import {
  BpmnNode,
  BpmnProcess,
  DmnDecisionTable,
  DmnModel,
} from '../types/model';
import { ensureDmnDrds } from './dmnDefaults';

export interface DrawingReferenceItem {
  id: string;
  name: string;
  subtitle?: string;
  kind: 'drd' | 'dmn' | 'expression' | 'bpmn' | 'subprocess';
  badge: string;
  isCurrent?: boolean;
  target:
    | {
        type: 'drd';
        drdId: string;
        decisionId: string;
      }
    | {
        type: 'decisionEditor';
        decisionId: string;
        drdId?: string;
      }
    | {
        type: 'bpmn';
        processId: string;
        subProcessId?: string | null;
        elementId?: string | null;
      };
}

function resolveContainingDrawing(
  process: BpmnProcess,
  node: BpmnNode
): {
  kind: 'bpmn' | 'subprocess';
  name: string;
  subtitle?: string;
  subProcessId: string | null;
} {
  if (node.parentSubProcessId) {
    const sub = process.nodes.find(
      (n) => n.id === node.parentSubProcessId && n.type === 'subProcess'
    );
    if (sub) {
      return {
        kind: 'subprocess',
        name: sub.name || sub.elementId || 'Sub-Process',
        subtitle: `${process.name} · Sub-Process`,
        subProcessId: sub.id,
      };
    }
  }
  return {
    kind: 'bpmn',
    name: process.name || process.processKey || 'BPMN Process',
    subtitle: 'BPMN Process Drawing',
    subProcessId: null,
  };
}

/**
 * Find every DRD, DMN/Expression editor, and BPMN drawing (Process or Sub-Process)
 * that references a given DMN Decision / FEEL Expression.
 */
export function getDrawingReferencesForDecision(params: {
  decision: DmnDecisionTable;
  dmnModel: DmnModel;
  processes: BpmnProcess[];
  currentDrdId?: string;
  currentViewMode?: 'table' | 'drd';
}): DrawingReferenceItem[] {
  const { decision, dmnModel, processes, currentDrdId, currentViewMode } = params;
  const refs: DrawingReferenceItem[] = [];
  const { drds, activeDrdId } = ensureDmnDrds(dmnModel);
  const effectiveDefaultDrdId = drds[0]?.id || activeDrdId;
  const ownDrdId = decision.drdId || effectiveDefaultDrdId;

  // 1. Own DRD drawing + any other DRD drawings referencing this decision
  const seenDrdIds = new Set<string>();
  const addDrdRef = (drdId: string, roleLabel: string) => {
    if (seenDrdIds.has(drdId)) return;
    seenDrdIds.add(drdId);
    const drd = drds.find((g) => g.id === drdId);
    if (!drd) return;
    refs.push({
      id: `drd:${drd.id}:${decision.id}`,
      name: drd.name,
      subtitle: roleLabel,
      kind: 'drd',
      badge: 'DRD',
      isCurrent: currentViewMode === 'drd' && currentDrdId === drd.id,
      target: {
        type: 'drd',
        drdId: drd.id,
        decisionId: decision.id,
      },
    });
  };

  addDrdRef(ownDrdId, 'Contains this task');

  for (const req of dmnModel.requirements) {
    if (req.sourceId === decision.id || req.targetDecisionId === decision.id) {
      const otherId =
        req.sourceId === decision.id ? req.targetDecisionId : req.sourceId;
      const otherDec = dmnModel.decisions.find((d) => d.id === otherId);
      const reqDrdId = req.drdId || otherDec?.drdId || ownDrdId;
      addDrdRef(reqDrdId, 'Linked via DRD requirement');
    }
  }

  // 2. BPMN Process / Sub-Process drawings referencing decisionKey or decision.id
  for (const proc of processes) {
    for (const node of proc.nodes) {
      if (
        (node.type === 'businessRuleTask' || node.type === 'expressionTask') &&
        node.decisionRef &&
        (node.decisionRef === decision.decisionKey || node.decisionRef === decision.id)
      ) {
        const drawing = resolveContainingDrawing(proc, node);
        refs.push({
          id: `bpmn:${proc.id}:${drawing.subProcessId || 'root'}:${node.id}`,
          name: drawing.name,
          subtitle: `${drawing.subtitle} (${node.name || node.elementId})`,
          kind: drawing.kind,
          badge: drawing.kind === 'subprocess' ? 'Sub-Process' : 'BPMN',
          target: {
            type: 'bpmn',
            processId: proc.id,
            subProcessId: drawing.subProcessId,
            elementId: node.id,
          },
        });
      }
    }
  }

  return refs;
}

/**
 * Find every drawing (DRD, DMN/Expression editor, BPMN Process, Sub-Process)
 * connected to or referencing a selected BPMN node/task.
 */
export function getDrawingReferencesForBpmnNode(params: {
  node: BpmnNode;
  currentProcess: BpmnProcess;
  allProcesses: BpmnProcess[];
  dmnModel: DmnModel;
  activeSubProcessId?: string | null;
}): DrawingReferenceItem[] {
  const { node, currentProcess, allProcesses, dmnModel, activeSubProcessId } = params;
  const refs: DrawingReferenceItem[] = [];
  const { drds, activeDrdId } = ensureDmnDrds(dmnModel);
  const defaultDrdId = drds[0]?.id || activeDrdId;

  // 1. Linked DMN Decision / FEEL Expression & DRD drawings
  if (
    (node.type === 'businessRuleTask' || node.type === 'expressionTask') &&
    node.decisionRef
  ) {
    const linkedDec = dmnModel.decisions.find(
      (d) => d.decisionKey === node.decisionRef || d.id === node.decisionRef
    );
    if (linkedDec) {
      const drdId = linkedDec.drdId || defaultDrdId;
      const drd = drds.find((g) => g.id === drdId);
      const isExpr = linkedDec.decisionKind === 'literalExpression';

      if (drd) {
        refs.push({
          id: `drd:${drd.id}:${linkedDec.id}`,
          name: drd.name,
          subtitle: `DRD Diagram · ${linkedDec.name}`,
          kind: 'drd',
          badge: 'DRD',
          target: {
            type: 'drd',
            drdId: drd.id,
            decisionId: linkedDec.id,
          },
        });
      }

      refs.push({
        id: `dec:${linkedDec.id}`,
        name: linkedDec.name,
        subtitle: isExpr ? 'FEEL Expression Editor' : 'DMN Decision Table',
        kind: isExpr ? 'expression' : 'dmn',
        badge: isExpr ? 'FEEL {}' : 'DMN',
        target: {
          type: 'decisionEditor',
          decisionId: linkedDec.id,
          drdId,
        },
      });
    }

    // All BPMN drawings across workspace referencing the same decisionRef
    for (const proc of allProcesses) {
      for (const n of proc.nodes) {
        if (
          (n.type === 'businessRuleTask' || n.type === 'expressionTask') &&
          n.decisionRef === node.decisionRef
        ) {
          const drawing = resolveContainingDrawing(proc, n);
          const isCurrent =
            proc.id === currentProcess.id &&
            (activeSubProcessId || null) === (drawing.subProcessId || null) &&
            n.id === node.id;
          refs.push({
            id: `bpmn-ref:${proc.id}:${drawing.subProcessId || 'root'}:${n.id}`,
            name: drawing.name,
            subtitle: `${drawing.subtitle} (${n.name || n.elementId})`,
            kind: drawing.kind,
            badge: drawing.kind === 'subprocess' ? 'Sub-Process' : 'BPMN',
            isCurrent,
            target: {
              type: 'bpmn',
              processId: proc.id,
              subProcessId: drawing.subProcessId,
              elementId: n.id,
            },
          });
        }
      }
    }
  }

  // 2. Call Activity -> Target Called Process Drawing
  if (node.type === 'callActivity' && node.calledElement) {
    const targetProc = allProcesses.find(
      (p) => p.processKey === node.calledElement || p.id === node.calledElement
    );
    if (targetProc) {
      refs.push({
        id: `called-proc:${targetProc.id}`,
        name: targetProc.name,
        subtitle: `Called Process (${targetProc.processKey})`,
        kind: 'bpmn',
        badge: 'BPMN',
        isCurrent: targetProc.id === currentProcess.id && !activeSubProcessId,
        target: {
          type: 'bpmn',
          processId: targetProc.id,
          subProcessId: null,
        },
      });
    }
  }

  // 3. Sub-Process -> Its internal Sub-Process Drawing
  if (node.type === 'subProcess') {
    refs.push({
      id: `sub:${currentProcess.id}:${node.id}`,
      name: node.name || node.elementId || 'Sub-Process',
      subtitle: 'Nested Sub-Process Drawing',
      kind: 'subprocess',
      badge: 'Sub-Process',
      isCurrent: activeSubProcessId === node.id,
      target: {
        type: 'bpmn',
        processId: currentProcess.id,
        subProcessId: node.id,
      },
    });
  }

  // 4. Parent Call Activities referencing the current Process
  for (const proc of allProcesses) {
    if (proc.id === currentProcess.id) continue;
    for (const n of proc.nodes) {
      if (
        n.type === 'callActivity' &&
        n.calledElement &&
        (n.calledElement === currentProcess.processKey ||
          n.calledElement === currentProcess.id)
      ) {
        const drawing = resolveContainingDrawing(proc, n);
        refs.push({
          id: `caller:${proc.id}:${n.id}`,
          name: drawing.name,
          subtitle: `Calls this process via ${n.name || n.elementId}`,
          kind: drawing.kind,
          badge: drawing.kind === 'subprocess' ? 'Sub-Process' : 'BPMN',
          target: {
            type: 'bpmn',
            processId: proc.id,
            subProcessId: drawing.subProcessId,
            elementId: n.id,
          },
        });
      }
    }
  }

  return refs;
}
