import { BpmnNodeType, DmnDecisionKind } from '../types/model';
import { DrdAddCommand } from '../components/WorkspaceSidebar';

export type ModelerDragPayload =
  | {
      kind: 'newBpmnNode';
      nodeType: BpmnNodeType;
      label?: string;
    }
  | {
      kind: 'newBpmnPool';
      label?: string;
    }
  | {
      kind: 'newBpmnTextAnnotation';
      label?: string;
    }
  | {
      kind: 'existingProcess';
      processId: string;
      processKey: string;
      name: string;
    }
  | {
      kind: 'existingDecision';
      decisionId: string;
      decisionKey: string;
      name: string;
      decisionKind: DmnDecisionKind;
    }
  | {
      kind: 'newDrdItem';
      itemKind: DrdAddCommand['kind'];
      label?: string;
    };

export const MODELER_DRAG_MIME = 'application/x-modeler-drag';

// Fallback in-memory drag state so dragOver can read payload info reliably across all browsers
let currentDragPayload: ModelerDragPayload | null = null;

export function startModelerDrag(
  e: React.DragEvent,
  payload: ModelerDragPayload
): void {
  currentDragPayload = payload;
  const serialized = JSON.stringify(payload);
  try {
    e.dataTransfer.setData(MODELER_DRAG_MIME, serialized);
    e.dataTransfer.setData('text/plain', serialized);
    e.dataTransfer.effectAllowed = 'copyMove';
  } catch {
    // Ignore restricted dragTransfer environments
  }
}

export function getActiveModelerDragPayload(): ModelerDragPayload | null {
  return currentDragPayload;
}

export function clearModelerDrag(): void {
  currentDragPayload = null;
}

export function readModelerDragPayload(
  source: React.DragEvent | DataTransfer
): ModelerDragPayload | null {
  try {
    const dt = 'dataTransfer' in source ? source.dataTransfer : source;
    const raw =
      dt.getData(MODELER_DRAG_MIME) ||
      dt.getData('text/plain');
    if (raw && raw.startsWith('{')) {
      const parsed = JSON.parse(raw) as ModelerDragPayload;
      if (parsed && typeof parsed === 'object' && 'kind' in parsed) {
        return parsed;
      }
    }
  } catch {
    // Fallback below
  }
  return currentDragPayload;
}
