import { ConsistencyRuleSettings, DiagnosticSeverity } from '../types/model';

export interface ConsistencyRuleDefinition {
  key: keyof Omit<ConsistencyRuleSettings, 'elementIdPattern'>;
  title: string;
  description: string;
  severity: DiagnosticSeverity;
  scope: 'bpmn' | 'dmn' | 'all';
}

export const DEFAULT_CONSISTENCY_RULES: ConsistencyRuleSettings = {
  requireProcessHistoryTtl: true,
  requireCallActivityTargetExists: true,
  requireServiceImplementation: true,
  requireUserTaskAssignment: false,
  requireMultiInstanceConfig: true,
  requireGatewayBranchLabels: true,
  enforceElementIdPattern: true,
  elementIdPattern: '^[A-Za-z_][A-Za-z0-9_.-]*$',
};

export const CONSISTENCY_RULE_CATALOG: ConsistencyRuleDefinition[] = [
  {
    key: 'requireProcessHistoryTtl',
    title: 'History Time-To-Live (TTL)',
    description:
      'Executable BPMN processes and DMN decisions must define historyTimeToLive (e.g. P180D) for Camunda 7 / Operaton production deployment.',
    severity: 'warning',
    scope: 'all',
  },
  {
    key: 'requireCallActivityTargetExists',
    title: 'Cross-Process Call Activity Resolution',
    description:
      'Call Activities must specify a calledElement that resolves to an existing BPMN Process ID in the workspace.',
    severity: 'error',
    scope: 'bpmn',
  },
  {
    key: 'requireServiceImplementation',
    title: 'Service / Send Task Implementation',
    description:
      'Service Tasks and Send Tasks must specify an External Topic, Delegate Expression, Java Class, or Expression.',
    severity: 'warning',
    scope: 'bpmn',
  },
  {
    key: 'requireUserTaskAssignment',
    title: 'User Task Assignee or Candidates',
    description:
      'Require User Tasks to define an assignee, candidateUsers, or candidateGroups before production publish.',
    severity: 'warning',
    scope: 'bpmn',
  },
  {
    key: 'requireMultiInstanceConfig',
    title: 'Multi-Instance Loop Configuration',
    description:
      'Parallel or sequential multi-instance activities must specify a collection or loopCardinality.',
    severity: 'error',
    scope: 'bpmn',
  },
  {
    key: 'requireGatewayBranchLabels',
    title: 'Branching Gateway Edge Labels',
    description:
      'Outgoing flows from diverging gateways should have human-readable flow names for process clarity.',
    severity: 'warning',
    scope: 'bpmn',
  },
  {
    key: 'enforceElementIdPattern',
    title: 'Element ID Naming Convention',
    description:
      'Validate BPMN Element IDs, Process Keys, and Decision IDs against a custom regular expression.',
    severity: 'error',
    scope: 'all',
  },
];

export function mergeConsistencyRules(
  partial?: Partial<ConsistencyRuleSettings>
): ConsistencyRuleSettings {
  return {
    ...DEFAULT_CONSISTENCY_RULES,
    ...(partial || {}),
  };
}
