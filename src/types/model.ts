export type SchemaFieldType =
  | 'string'
  | 'integer'
  | 'double'
  | 'boolean'
  | 'date'
  | 'enum'
  | 'object'
  | 'array';

export type CamundaTypeRef = 'string' | 'integer' | 'long' | 'double' | 'boolean' | 'date';

export type VariableSourceKind = 'process' | 'database' | 'dmnOutput';

export interface SchemaField {
  id: string;
  name: string;
  friendlyName?: string;
  type: SchemaFieldType;
  sourceKind: VariableSourceKind;
  /** References DatabaseSource.id when sourceKind === 'database', or DmnDecisionTable.id when sourceKind === 'dmnOutput' */
  sourceRef?: string;
  /** Optional DB table.column reference for database-backed parameters */
  dbColumn?: string;
  required: boolean;
  description?: string;
  enumValues?: string[];
  defaultValue?: string | number | boolean;
  itemType?: SchemaFieldType;
  children?: SchemaField[];
  /** Marked true when inferred automatically during BPMN/DMN XML import */
  inferred?: boolean;
  /** Marked true when auto-generated and managed by a DMN Table or Expression */
  generatedOutput?: boolean;
}

export interface ProcessSchema {
  title: string;
  version: string;
  fields: SchemaField[];
}

export type DatabaseColumnType = 'string' | 'integer' | 'double' | 'boolean' | 'date';

export interface DatabaseColumn {
  id: string;
  name: string;
  friendlyName?: string;
  type: DatabaseColumnType;
  sampleValue?: string | number | boolean;
}

export interface DatabaseSampleRow {
  id: string;
  values: Record<string, string | number | boolean>;
}

export interface DatabaseSource {
  id: string;
  name: string;
  tableName: string;
  connectionName: string;
  description?: string;
  /** Editable column schema definitions */
  columns?: DatabaseColumn[];
  /** Editable sample data rows keyed by DatabaseColumn.id */
  rows?: DatabaseSampleRow[];
  /** Primary sample lookup row synced for the execution simulator */
  sampleRecord: Record<string, unknown>;
}

export type DmnHitPolicy = 'UNIQUE' | 'FIRST' | 'PRIORITY' | 'ANY' | 'COLLECT' | 'RULE ORDER';
export type DmnCollectAggregator = 'NONE' | 'SUM' | 'MIN' | 'MAX' | 'COUNT';

export interface DmnInputColumn {
  id: string;
  label: string;
  /** Whether this column binds to a schema variable path or evaluates a FEEL expression */
  inputMode?: 'variable' | 'expression';
  /** Custom FEEL expression when inputMode === 'expression' (e.g. "applicant.income / 12") */
  inputExpression?: string;
  /** Strongly typed binding to a path in ProcessSchema (e.g. "applicant.creditScore" or "db.delinquencyCount" or "creditScore.tier") */
  schemaPath: string;
  typeRef: CamundaTypeRef;
  sourceKind: VariableSourceKind;
  /** If sourced from another DMN table, stores that upstream decision ID */
  requiredDecisionId?: string;
  /** Camunda camunda:inputVariable attribute */
  inputVariable: string;
}

export interface DmnOutputColumn {
  id: string;
  label: string;
  /** Output field name in Camunda result map */
  name: string;
  /** Strongly typed binding to a path in ProcessSchema */
  schemaPath: string;
  typeRef: CamundaTypeRef;
  allowedValues?: string[];
}

export interface DmnRuleRow {
  id: string;
  /** Map of DmnInputColumn.id -> unary test expression (e.g. ">= 700", "\"HIGH\"", "[100..500]", "-") */
  inputEntries: Record<string, string>;
  /** Map of DmnOutputColumn.id -> typed literal/expression (e.g. "\"APPROVE\"", "0.045", "true") */
  outputEntries: Record<string, string>;
  annotation?: string;
}

export type DmnDecisionKind = 'decisionTable' | 'literalExpression';

export interface DmnDrdGraph {
  id: string;
  name: string;
}

export type ObjectBackgroundColor =
  | 'white'
  | 'blue'
  | 'orange'
  | 'green'
  | 'red'
  | 'purple';

export interface DiagramPoint {
  x: number;
  y: number;
}

export type EngineTargetProfile = 'operaton' | 'camunda7' | 'camunda8' | 'functional';

export type BpmnListenerKind = 'class' | 'expression' | 'delegateExpression' | 'script';

export interface BpmnExecutionListener {
  id: string;
  event: 'start' | 'end' | 'take';
  implementationType: BpmnListenerKind;
  implementation: string;
  scriptFormat?: string;
}

export interface BpmnTaskListener {
  id: string;
  event: 'create' | 'assignment' | 'complete' | 'delete' | 'update' | 'timeout';
  implementationType: BpmnListenerKind;
  implementation: string;
  listenerId?: string;
  scriptFormat?: string;
}

export interface BpmnMultiInstanceConfig {
  mode: 'none' | 'parallel' | 'sequential';
  loopCardinality?: string;
  collection?: string;
  elementVariable?: string;
  completionCondition?: string;
  asyncBefore?: boolean;
  asyncAfter?: boolean;
}

export type VersionedBindingKind = 'latest' | 'deployment' | 'version' | 'versionTag';

export type ServiceImplementationType = 'topic' | 'delegateExpression' | 'class' | 'expression';

export interface ConsistencyRuleSettings {
  requireProcessHistoryTtl: boolean;
  requireCallActivityTargetExists: boolean;
  requireServiceImplementation: boolean;
  requireUserTaskAssignment: boolean;
  requireMultiInstanceConfig: boolean;
  requireGatewayBranchLabels: boolean;
  enforceElementIdPattern: boolean;
  elementIdPattern: string;
}

export interface DmnDecisionTable {
  id: string;
  decisionKey: string;
  name: string;
  drdId?: string;
  decisionKind?: DmnDecisionKind;
  expressionLanguage?: 'feel';
  expressionText?: string;
  resultVariable?: string;
  mapDecisionResult?: CamundaMapDecisionResult;
  hitPolicy: DmnHitPolicy;
  aggregation?: DmnCollectAggregator;
  historyTimeToLive?: string;
  versionTag?: string;
  inputs: DmnInputColumn[];
  outputs: DmnOutputColumn[];
  rules: DmnRuleRow[];
  x: number;
  y: number;
  width?: number;
  height?: number;
  description?: string;
  annotation?: string;
  annotationOffsetX?: number;
  annotationOffsetY?: number;
  backgroundColor?: ObjectBackgroundColor;
  rawExtensionXml?: string[];
}

export interface DmnInputData {
  id: string;
  key: string;
  name: string;
  drdId?: string;
  /** Strongly-typed schema paths provided by this DRD Input Data node */
  variablePaths: string[];
  x: number;
  y: number;
  width?: number;
  height?: number;
  annotation?: string;
  annotationOffsetX?: number;
  annotationOffsetY?: number;
  backgroundColor?: ObjectBackgroundColor;
}

export interface DmnKnowledgeSource {
  id: string;
  key: string;
  name: string;
  drdId?: string;
  sourceType: 'policy' | 'database' | 'regulation' | 'model';
  databaseSourceId?: string;
  /** Typed variables governed or supplied by this Knowledge Source */
  referencedPaths: string[];
  description?: string;
  x: number;
  y: number;
  width?: number;
  height?: number;
  annotation?: string;
  annotationOffsetX?: number;
  annotationOffsetY?: number;
  backgroundColor?: ObjectBackgroundColor;
}

export interface DmnBusinessKnowledgeModel {
  id: string;
  key: string;
  name: string;
  drdId?: string;
  expressionText?: string;
  description?: string;
  x: number;
  y: number;
  width?: number;
  height?: number;
  backgroundColor?: ObjectBackgroundColor;
}

export interface DmnDecisionService {
  id: string;
  key: string;
  name: string;
  drdId?: string;
  outputDecisionKeys?: string[];
  encapsulatedDecisionKeys?: string[];
  description?: string;
  x: number;
  y: number;
  width?: number;
  height?: number;
  backgroundColor?: ObjectBackgroundColor;
}

export interface DmnTextAnnotation {
  id: string;
  key: string;
  text: string;
  drdId?: string;
  x: number;
  y: number;
  width?: number;
  height?: number;
  backgroundColor?: ObjectBackgroundColor;
}

export interface DmnAssociationEdge {
  id: string;
  key?: string;
  drdId?: string;
  sourceId: string;
  targetId: string;
  waypoints?: DiagramPoint[];
}

export type DmnRequirementKind =
  | 'requiredDecision'
  | 'requiredInput'
  | 'authorityRequirement'
  | 'knowledgeRequirement';

export interface DmnRequirementEdge {
  id: string;
  kind: DmnRequirementKind;
  drdId?: string;
  /** Upstream node id (Decision, InputData, KnowledgeSource, or BKM) */
  sourceId: string;
  /** Downstream DecisionTable / BKM id */
  targetDecisionId: string;
  waypoints?: DiagramPoint[];
}

export interface DmnModel {
  id: string;
  name: string;
  namespace: string;
  drds?: DmnDrdGraph[];
  activeDrdId?: string;
  decisions: DmnDecisionTable[];
  inputData: DmnInputData[];
  knowledgeSources: DmnKnowledgeSource[];
  businessKnowledgeModels?: DmnBusinessKnowledgeModel[];
  decisionServices?: DmnDecisionService[];
  textAnnotations?: DmnTextAnnotation[];
  associations?: DmnAssociationEdge[];
  requirements: DmnRequirementEdge[];
}

export type BpmnNodeType =
  | 'startEvent'
  | 'intermediateCatchEvent'
  | 'intermediateThrowEvent'
  | 'boundaryEvent'
  | 'endEvent'
  | 'task'
  | 'userTask'
  | 'serviceTask'
  | 'scriptTask'
  | 'sendTask'
  | 'receiveTask'
  | 'manualTask'
  | 'businessRuleTask'
  | 'expressionTask'
  | 'callActivity'
  | 'subProcess'
  | 'exclusiveGateway'
  | 'parallelGateway'
  | 'inclusiveGateway'
  | 'eventBasedGateway'
  | 'complexGateway'
  | 'dataObjectReference'
  | 'dataStoreReference';

export type BpmnEventDefinition =
  | 'none'
  | 'timer'
  | 'message'
  | 'signal'
  | 'error'
  | 'escalation'
  | 'conditional'
  | 'terminate'
  | 'link'
  | 'compensate'
  | 'cancel'
  | 'multiple'
  | 'parallelMultiple';

export type CamundaMapDecisionResult =
  | 'singleEntry'
  | 'singleResult'
  | 'collectEntries'
  | 'resultList';

export interface VariableMapping {
  id: string;
  /** Local parameter name inside the task or DMN scope */
  localName: string;
  /** Strongly typed path in ProcessSchema */
  schemaPath: string;
  /** Optional JUEL override expression; auto-generated as ${schemaPath} when bound */
  expression: string;
  direction: 'input' | 'output';
  autoMapped?: boolean;
}

export interface BpmnFormField {
  id: string;
  schemaPath: string;
  label: string;
  type: CamundaTypeRef;
  required: boolean;
}

export interface BpmnNode {
  id: string;
  elementId: string;
  type: BpmnNodeType;
  name: string;
  x: number;
  y: number;
  width?: number;
  height?: number;
  /** Optional parent SubProcess or Pool/Lane ID */
  parentSubProcessId?: string;
  laneId?: string;
  /** Event definition for start/intermediate/boundary/end events */
  eventDefinition?: BpmnEventDefinition;
  /** Boundary event host node reference (BpmnNode.id) & interrupting flag */
  attachedToNodeId?: string;
  attachedToElementId?: string;
  cancelActivity?: boolean;
  /** Async continuations & Job Executor settings (Camunda / Operaton) */
  asyncBefore?: boolean;
  asyncAfter?: boolean;
  exclusive?: boolean;
  jobRetryTimeCycle?: string;
  jobPriority?: string;
  /** Business Rule Task Camunda / Operaton bindings */
  decisionRef?: string;
  decisionRefBinding?: VersionedBindingKind;
  decisionRefVersion?: string;
  decisionRefVersionTag?: string;
  decisionRefTenantId?: string;
  resultVariable?: string;
  mapDecisionResult?: CamundaMapDecisionResult;
  /** Service / Send Task implementation */
  implementationType?: ServiceImplementationType;
  delegateExpression?: string;
  topic?: string;
  className?: string;
  expression?: string;
  /** Script Task fields */
  scriptFormat?: string;
  script?: string;
  /** Call Activity fields */
  calledElement?: string;
  calledElementBinding?: VersionedBindingKind;
  calledElementVersion?: string;
  calledElementVersionTag?: string;
  calledElementTenantId?: string;
  inheritVariables?: boolean;
  /** Receive / Send Task & Message Event fields */
  messageName?: string;
  /** Error / Timer / Signal / Escalation details */
  errorCode?: string;
  signalName?: string;
  escalationCode?: string;
  timerType?: 'duration' | 'cycle' | 'date';
  /** Error/Timer/Signal expression details preserved from XML */
  eventDetailText?: string;
  /** SubProcess expanded state */
  isExpanded?: boolean;
  /** User Task routing & form config */
  assignee?: string;
  candidateUsers?: string;
  candidateGroups?: string;
  dueDate?: string;
  followUpDate?: string;
  priority?: string;
  formKey?: string;
  formRef?: string;
  formRefBinding?: VersionedBindingKind;
  formFields?: BpmnFormField[];
  /** Execution / Task listeners & Multi-instance characteristics */
  executionListeners?: BpmnExecutionListener[];
  taskListeners?: BpmnTaskListener[];
  multiInstance?: BpmnMultiInstanceConfig;
  /** Camunda camunda:inputOutput mappings */
  inputMappings: VariableMapping[];
  outputMappings: VariableMapping[];
  annotation?: string;
  annotationOffsetX?: number;
  annotationOffsetY?: number;
  backgroundColor?: ObjectBackgroundColor;
  /** Unrecognized extension XML preserved verbatim on round-trip */
  rawExtensionXml?: string[];
}

export interface BpmnEdge {
  id: string;
  elementId: string;
  name?: string;
  sourceId: string;
  targetId: string;
  /** JUEL condition expression e.g. "${riskDecision.tier == 'LOW'}" */
  conditionExpression?: string;
  isDefault?: boolean;
  waypoints?: DiagramPoint[];
  /** Normalized position [0.06..0.94] along the polyline for the edge label */
  labelT?: number;
}

export interface BpmnLane {
  id: string;
  elementId: string;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  isHorizontal?: boolean;
  backgroundColor?: ObjectBackgroundColor;
}

export interface BpmnPool {
  id: string;
  elementId: string;
  name: string;
  processRef?: string;
  x: number;
  y: number;
  width: number;
  height: number;
  isHorizontal?: boolean;
  backgroundColor?: ObjectBackgroundColor;
  lanes: BpmnLane[];
}

export interface BpmnTextAnnotation {
  id: string;
  elementId: string;
  text: string;
  parentSubProcessId?: string;
  x: number;
  y: number;
  width: number;
  height: number;
  backgroundColor?: ObjectBackgroundColor;
}

export interface BpmnAssociation {
  id: string;
  elementId: string;
  kind: 'association' | 'dataInputAssociation' | 'dataOutputAssociation' | 'messageFlow';
  name?: string;
  parentSubProcessId?: string;
  sourceId: string;
  targetId: string;
  waypoints?: DiagramPoint[];
}

export interface BpmnProcess {
  id: string;
  processKey: string;
  name: string;
  isExecutable: boolean;
  historyTimeToLive?: string;
  versionTag?: string;
  candidateStarterGroups?: string;
  candidateStarterUsers?: string;
  jobPriority?: string;
  executionListeners?: BpmnExecutionListener[];
  rawExtensionXml?: string[];
  nodes: BpmnNode[];
  edges: BpmnEdge[];
  pools?: BpmnPool[];
  textAnnotations?: BpmnTextAnnotation[];
  associations?: BpmnAssociation[];
}

export interface WorkspaceProject {
  id: string;
  name: string;
  description: string;
  updatedAt: string;
  engineProfile?: EngineTargetProfile;
  consistencyRules?: ConsistencyRuleSettings;
  schema: ProcessSchema;
  databaseSources: DatabaseSource[];
  dmnModel: DmnModel;
  processes: BpmnProcess[];
  activeProcessId: string;
  activeDecisionId: string;
}

export type DiagnosticSeverity = 'error' | 'warning';
export type DiagnosticScope = 'schema' | 'dmn' | 'drd' | 'bpmn';

export type DiagnosticFixKind =
  | 'autoMapBpmn'
  | 'confirmInferred'
  | 'createDecisionRef'
  | 'setHistoryTtl'
  | 'addStartEvent'
  | 'addEndEvent'
  | 'fixElementId'
  | 'fixProcessKey'
  | 'fixDecisionKey'
  | 'syncDmnColType'
  | 'fixDmnBooleanCell'
  | 'addDmnInputCol'
  | 'addDmnOutputCol'
  | 'setServiceTopic'
  | 'markGatewayDefaultFlow'
  | 'normalizeFlowJuel'
  | 'resetBindingLatest'
  | 'createCallActivityTarget'
  | 'createMissingVariable'
  | 'jump';

export interface ValidationDiagnostic {
  id: string;
  severity: DiagnosticSeverity;
  scope: DiagnosticScope;
  targetId: string;
  subTargetId?: string;
  processId?: string;
  ruleId?: string;
  title: string;
  message: string;
  fixAction?: {
    label: string;
    kind: DiagnosticFixKind;
    nodeId?: string;
    processId?: string;
    decisionId?: string;
    subTargetId?: string;
    colRole?: 'input' | 'output';
    colId?: string;
    expectedType?: CamundaTypeRef;
    targetValue?: string;
    schemaPath?: string;
    drawerOnly?: boolean;
  };
}

export interface FlattenedSchemaVariable {
  path: string;
  friendlyName: string;
  field: SchemaField;
  type: SchemaFieldType;
  camundaType: CamundaTypeRef;
  sourceKind: VariableSourceKind;
  sourceLabel: string;
  enumValues?: string[];
  required: boolean;
  defaultValue?: unknown;
}

export interface DmnRuleMatch {
  ruleId: string;
  ruleIndex: number;
  outputs: Record<string, unknown>;
  annotation?: string;
}

export interface DmnEvaluationResult {
  decisionId: string;
  decisionKey: string;
  decisionName: string;
  hitPolicy: DmnHitPolicy;
  resolvedInputs: Record<string, unknown>;
  matchedRules: DmnRuleMatch[];
  finalOutput: Record<string, unknown> | unknown[] | unknown;
  errors: string[];
}

export interface SimulationTraceStep {
  stepIndex: number;
  nodeId: string;
  elementId: string;
  nodeName: string;
  nodeType: BpmnNodeType;
  actionSummary: string;
  dmnEvaluations?: DmnEvaluationResult[];
  evaluatedCondition?: string;
  variablesSnapshot: Record<string, unknown>;
  changedKeys: string[];
}

export type WorkspaceMode = 'schema' | 'dmn' | 'bpmn' | 'simulator';
