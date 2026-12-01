import {
  BpmnAssociation,
  BpmnEdge,
  BpmnNode,
  BpmnNodeType,
  BpmnPool,
  BpmnProcess,
  BpmnTextAnnotation,
  DiagramPoint,
} from '../types/model';
import { defaultBpmnNodeSize } from './camundaXml';
import {
  getBpmnShapeKind,
  intersectAxisRayWithShape,
  NodeRect,
  simplifyOrthogonalPoints,
  snapEndpointsToShapePerimeter,
} from './orthogonalRouting';

interface RectBox {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

interface PlacedNodeGeom extends RectBox {
  cx: number;
  cy: number;
  type: BpmnNodeType;
}

interface EdgeSegmentRecord {
  p1: DiagramPoint;
  p2: DiagramPoint;
  orientation: 'h' | 'v';
}

function isGatewayNode(type: BpmnNodeType): boolean {
  return (
    type === 'exclusiveGateway' ||
    type === 'parallelGateway' ||
    type === 'inclusiveGateway' ||
    type === 'eventBasedGateway' ||
    type === 'complexGateway'
  );
}

function isArtifactNode(type: BpmnNodeType): boolean {
  return type === 'dataObjectReference' || type === 'dataStoreReference';
}

function isEventTypeForLabelPad(type: BpmnNodeType): boolean {
  return (
    type === 'startEvent' ||
    type === 'endEvent' ||
    type === 'intermediateCatchEvent' ||
    type === 'intermediateThrowEvent' ||
    type === 'boundaryEvent'
  );
}

function getBox(node: BpmnNode): { w: number; h: number } {
  const def = defaultBpmnNodeSize(node.type);
  return {
    w: node.width && node.width > 0 ? node.width : def.w,
    h: node.height && node.height > 0 ? node.height : def.h,
  };
}

function roundPt(p: DiagramPoint): DiagramPoint {
  return { x: Math.round(p.x), y: Math.round(p.y) };
}

function segmentsIntersectStrict(
  a1: DiagramPoint,
  a2: DiagramPoint,
  b1: DiagramPoint,
  b2: DiagramPoint
): boolean {
  const aH = Math.abs(a1.y - a2.y) < 0.5;
  const bH = Math.abs(b1.y - b2.y) < 0.5;
  if (aH === bH) return false;
  const h1 = aH ? a1 : b1;
  const h2 = aH ? a2 : b2;
  const v1 = aH ? b1 : a1;
  const v2 = aH ? b2 : a2;

  const hMinX = Math.min(h1.x, h2.x);
  const hMaxX = Math.max(h1.x, h2.x);
  const vMinY = Math.min(v1.y, v2.y);
  const vMaxY = Math.max(v1.y, v2.y);

  return (
    v1.x > hMinX + 2 &&
    v1.x < hMaxX - 2 &&
    h1.y > vMinY + 2 &&
    h1.y < vMaxY - 2
  );
}

function segmentsOverlapCollinear(
  a1: DiagramPoint,
  a2: DiagramPoint,
  b1: DiagramPoint,
  b2: DiagramPoint,
  tolerance = 5
): boolean {
  const aH = Math.abs(a1.y - a2.y) < 0.5;
  const bH = Math.abs(b1.y - b2.y) < 0.5;
  if (aH !== bH) return false;
  if (aH) {
    if (Math.abs(a1.y - b1.y) > tolerance) return false;
    const minA = Math.min(a1.x, a2.x);
    const maxA = Math.max(a1.x, a2.x);
    const minB = Math.min(b1.x, b2.x);
    const maxB = Math.max(b1.x, b2.x);
    return Math.min(maxA, maxB) - Math.max(minA, minB) > 6;
  } else {
    if (Math.abs(a1.x - b1.x) > tolerance) return false;
    const minA = Math.min(a1.y, a2.y);
    const maxA = Math.max(a1.y, a2.y);
    const minB = Math.min(b1.y, b2.y);
    const maxB = Math.max(b1.y, b2.y);
    return Math.min(maxA, maxB) - Math.max(minA, minB) > 6;
  }
}

function segmentHitsRect(
  p1: DiagramPoint,
  p2: DiagramPoint,
  rect: RectBox,
  pad = 0
): boolean {
  const rx1 = rect.x - pad;
  const ry1 = rect.y - pad;
  const rx2 = rect.x + rect.w + pad;
  const ry2 = rect.y + rect.h + pad;

  const minX = Math.min(p1.x, p2.x);
  const maxX = Math.max(p1.x, p2.x);
  const minY = Math.min(p1.y, p2.y);
  const maxY = Math.max(p1.y, p2.y);

  // Axis-aligned segment AABB check
  if (maxX <= rx1 + 1 || minX >= rx2 - 1) return false;
  if (maxY <= ry1 + 1 || minY >= ry2 - 1) return false;
  return true;
}

function pathHitsAnyObstacle(
  pts: DiagramPoint[],
  obstacles: RectBox[],
  excludeIds: Set<string>,
  pad = 10
): boolean {
  for (let i = 0; i < pts.length - 1; i++) {
    for (const obs of obstacles) {
      if (excludeIds.has(obs.id)) continue;
      if (segmentHitsRect(pts[i], pts[i + 1], obs, pad)) {
        return true;
      }
    }
  }
  return false;
}

function buildHananCandidates(
  obstacles: RectBox[],
  excludeIds: Set<string>,
  startStub: DiagramPoint,
  endStub: DiagramPoint,
  corridorXs: number[],
  corridorYs: number[]
): { xs: number[]; ys: number[] } {
  const xSet = new Set<number>([Math.round(startStub.x), Math.round(endStub.x)]);
  const ySet = new Set<number>([Math.round(startStub.y), Math.round(endStub.y)]);

  for (const cx of corridorXs) xSet.add(Math.round(cx));
  for (const cy of corridorYs) ySet.add(Math.round(cy));

  let minObsX = Infinity;
  let maxObsX = -Infinity;
  let minObsY = Infinity;
  let maxObsY = -Infinity;

  for (const o of obstacles) {
    minObsX = Math.min(minObsX, o.x);
    maxObsX = Math.max(maxObsX, o.x + o.w);
    minObsY = Math.min(minObsY, o.y);
    maxObsY = Math.max(maxObsY, o.y + o.h);
    if (excludeIds.has(o.id)) continue;
    xSet.add(Math.round(o.x - 20));
    xSet.add(Math.round(o.x + o.w + 20));
    ySet.add(Math.round(o.y - 20));
    ySet.add(Math.round(o.y + o.h + 20));
  }

  if (Number.isFinite(minObsY)) {
    ySet.add(Math.max(18, Math.round(minObsY - 46)));
    ySet.add(Math.round(maxObsY + 46));
    ySet.add(Math.round(maxObsY + 76));
  }
  if (Number.isFinite(minObsX)) {
    xSet.add(Math.max(18, Math.round(minObsX - 44)));
    xSet.add(Math.round(maxObsX + 44));
  }

  const dedupeSorted = (vals: number[], minGap = 8): number[] => {
    const sorted = [...vals].sort((a, b) => a - b);
    const out: number[] = [];
    for (const v of sorted) {
      if (out.length === 0 || v - out[out.length - 1] >= minGap) {
        out.push(v);
      }
    }
    return out;
  };

  // Always keep exact startStub & endStub coordinates intact
  const rawXs = Array.from(xSet);
  const rawYs = Array.from(ySet);
  const xs = dedupeSorted(rawXs, 7);
  const ys = dedupeSorted(rawYs, 7);
  if (!xs.includes(Math.round(startStub.x))) xs.push(Math.round(startStub.x));
  if (!xs.includes(Math.round(endStub.x))) xs.push(Math.round(endStub.x));
  if (!ys.includes(Math.round(startStub.y))) ys.push(Math.round(startStub.y));
  if (!ys.includes(Math.round(endStub.y))) ys.push(Math.round(endStub.y));
  xs.sort((a, b) => a - b);
  ys.sort((a, b) => a - b);

  return { xs, ys };
}

function routeOrthogonalWithHanan(
  startPt: DiagramPoint,
  endPt: DiagramPoint,
  startDir: 'right' | 'left' | 'top' | 'bottom',
  endDir: 'right' | 'left' | 'top' | 'bottom',
  obstacles: RectBox[],
  excludeIds: Set<string>,
  corridorXs: number[],
  corridorYs: number[],
  routedSegments: EdgeSegmentRecord[]
): DiagramPoint[] {
  const stubDist = 20;
  const startStub: DiagramPoint = roundPt({
    x:
      startPt.x +
      (startDir === 'right' ? stubDist : startDir === 'left' ? -stubDist : 0),
    y:
      startPt.y +
      (startDir === 'bottom' ? stubDist : startDir === 'top' ? -stubDist : 0),
  });
  const endStub: DiagramPoint = roundPt({
    x:
      endPt.x +
      (endDir === 'right' ? stubDist : endDir === 'left' ? -stubDist : 0),
    y:
      endPt.y +
      (endDir === 'bottom' ? stubDist : endDir === 'top' ? -stubDist : 0),
  });

  const { xs, ys } = buildHananCandidates(
    obstacles,
    excludeIds,
    startStub,
    endStub,
    corridorXs,
    corridorYs
  );

  const nx = xs.length;
  const ny = ys.length;
  const sx = xs.indexOf(Math.round(startStub.x));
  const sy = ys.indexOf(Math.round(startStub.y));
  const tx = xs.indexOf(Math.round(endStub.x));
  const ty = ys.indexOf(Math.round(endStub.y));

  if (sx < 0 || sy < 0 || tx < 0 || ty < 0 || nx * ny > 2500) {
    return simplifyOrthogonalPoints([
      startPt,
      startStub,
      { x: startStub.x, y: endStub.y },
      endStub,
      endPt,
    ]);
  }

  // State index: ((yi * nx + xi) * 3 + dirState) where dirState: 0=init, 1=horz, 2=vert
  const totalStates = nx * ny * 3;
  const dist = new Float64Array(totalStates).fill(Infinity);
  const prev = new Int32Array(totalStates).fill(-1);
  const visited = new Uint8Array(totalStates);

  const initState = (sy * nx + sx) * 3 + 0;
  dist[initState] = 0;

  // Lightweight binary min-heap
  const heapState: number[] = [initState];
  const heapCost: number[] = [0];
  const pushHeap = (s: number, c: number) => {
    heapState.push(s);
    heapCost.push(c);
    let idx = heapState.length - 1;
    while (idx > 0) {
      const p = (idx - 1) >> 1;
      if (heapCost[p] <= heapCost[idx]) break;
      [heapState[p], heapState[idx]] = [heapState[idx], heapState[p]];
      [heapCost[p], heapCost[idx]] = [heapCost[idx], heapCost[p]];
      idx = p;
    }
  };
  const popHeap = (): [number, number] | null => {
    if (heapState.length === 0) return null;
    const topS = heapState[0];
    const topC = heapCost[0];
    const lastS = heapState.pop()!;
    const lastC = heapCost.pop()!;
    if (heapState.length > 0) {
      heapState[0] = lastS;
      heapCost[0] = lastC;
      let idx = 0;
      const len = heapState.length;
      while (true) {
        const l = idx * 2 + 1;
        const r = idx * 2 + 2;
        let small = idx;
        if (l < len && heapCost[l] < heapCost[small]) small = l;
        if (r < len && heapCost[r] < heapCost[small]) small = r;
        if (small === idx) break;
        [heapState[idx], heapState[small]] = [heapState[small], heapState[idx]];
        [heapCost[idx], heapCost[small]] = [heapCost[small], heapCost[idx]];
        idx = small;
      }
    }
    return [topS, topC];
  };

  const activeObstacles = obstacles.filter((o) => !excludeIds.has(o.id));
  const stepCost = (p1: DiagramPoint, p2: DiagramPoint): number => {
    const manhattan = Math.abs(p2.x - p1.x) + Math.abs(p2.y - p1.y);
    let cost = manhattan;
    for (const obs of activeObstacles) {
      if (segmentHitsRect(p1, p2, obs, 9)) {
        cost += 1_000_000;
        break;
      }
    }
    for (const rec of routedSegments) {
      if (segmentsOverlapCollinear(p1, p2, rec.p1, rec.p2, 5)) {
        cost += 120;
      } else if (segmentsIntersectStrict(p1, p2, rec.p1, rec.p2)) {
        cost += 220;
      }
    }
    return cost;
  };

  const startOrient = startDir === 'left' || startDir === 'right' ? 1 : 2;
  const endOrient = endDir === 'left' || endDir === 'right' ? 1 : 2;
  let bestTargetState = -1;
  let bestTargetTotal = Infinity;

  const dirs: [number, number, number][] = [
    [1, 0, 1],
    [-1, 0, 1],
    [0, 1, 2],
    [0, -1, 2],
  ];

  while (heapState.length > 0) {
    const popped = popHeap();
    if (!popped) break;
    const [curState, curCost] = popped;
    if (visited[curState]) continue;
    visited[curState] = 1;
    if (curCost >= bestTargetTotal) break;

    const dirState = curState % 3;
    const cellIdx = (curState - dirState) / 3;
    const xi = cellIdx % nx;
    const yi = (cellIdx - xi) / nx;

    if (xi === tx && yi === ty) {
      const endAlignPenalty =
        dirState !== 0 && dirState !== endOrient ? 28 : 0;
      if (curCost + endAlignPenalty < bestTargetTotal) {
        bestTargetTotal = curCost + endAlignPenalty;
        bestTargetState = curState;
      }
      continue;
    }

    const pCur: DiagramPoint = { x: xs[xi], y: ys[yi] };
    for (const [dx, dy, nextDir] of dirs) {
      const nxi = xi + dx;
      const nyi = yi + dy;
      if (nxi < 0 || nxi >= nx || nyi < 0 || nyi >= ny) continue;
      const pNext: DiagramPoint = { x: xs[nxi], y: ys[nyi] };
      const bendPenalty =
        dirState === 0
          ? nextDir !== startOrient
            ? 36
            : 0
          : dirState !== nextDir
          ? 42
          : 0;
      const nextCost = curCost + stepCost(pCur, pNext) + bendPenalty;
      const nextState = (nyi * nx + nxi) * 3 + nextDir;
      if (nextCost < dist[nextState]) {
        dist[nextState] = nextCost;
        prev[nextState] = curState;
        pushHeap(nextState, nextCost);
      }
    }
  }

  if (bestTargetState < 0) {
    return simplifyOrthogonalPoints([
      startPt,
      startStub,
      { x: startStub.x, y: endStub.y },
      endStub,
      endPt,
    ]);
  }

  const gridPts: DiagramPoint[] = [];
  let trace = bestTargetState;
  while (trace >= 0) {
    const d = trace % 3;
    const c = (trace - d) / 3;
    const xi = c % nx;
    const yi = (c - xi) / nx;
    gridPts.unshift({ x: xs[xi], y: ys[yi] });
    trace = prev[trace];
  }

  return simplifyOrthogonalPoints([startPt, ...gridPts, endPt]);
}

function recordSegments(
  pts: DiagramPoint[],
  routedSegments: EdgeSegmentRecord[]
) {
  for (let i = 0; i < pts.length - 1; i++) {
    const p1 = pts[i];
    const p2 = pts[i + 1];
    if (Math.hypot(p2.x - p1.x, p2.y - p1.y) < 2) continue;
    const orientation: 'h' | 'v' =
      Math.abs(p2.x - p1.x) >= Math.abs(p2.y - p1.y) ? 'h' : 'v';
    routedSegments.push({ p1, p2, orientation });
  }
}

function toNodeRect(g: PlacedNodeGeom): NodeRect {
  return {
    x: g.x,
    y: g.y,
    w: g.w,
    h: g.h,
    isGateway: isGatewayNode(g.type),
    shape: getBpmnShapeKind(g.type),
  };
}

function countCrossingsBetween(
  upperIds: string[],
  lowerIds: string[],
  adj: Map<string, string[]>
): number {
  const posLower = new Map<string, number>();
  lowerIds.forEach((id, i) => posLower.set(id, i));
  const pairs: [number, number][] = [];
  upperIds.forEach((u, uIdx) => {
    for (const v of adj.get(u) || []) {
      const vIdx = posLower.get(v);
      if (vIdx !== undefined) {
        pairs.push([uIdx, vIdx]);
      }
    }
  });
  let crossings = 0;
  for (let i = 0; i < pairs.length; i++) {
    for (let j = i + 1; j < pairs.length; j++) {
      const [u1, v1] = pairs[i];
      const [u2, v2] = pairs[j];
      if ((u1 < u2 && v1 > v2) || (u1 > u2 && v1 < v2)) {
        crossings += 1;
      }
    }
  }
  return crossings;
}

interface LayoutRegionResult {
  nodePositions: Map<string, { x: number; y: number; w: number; h: number }>;
  annotationPositions: Map<string, { x: number; y: number }>;
  pools: BpmnPool[];
  edgeWaypoints: Map<string, DiagramPoint[]>;
  associationWaypoints: Map<string, DiagramPoint[]>;
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
}

function layoutFlatScope(
  scopeNodes: BpmnNode[],
  scopeEdges: BpmnEdge[],
  scopeAssociations: BpmnAssociation[],
  scopeAnnotations: BpmnTextAnnotation[],
  scopePools: BpmnPool[],
  childLayoutMap: Map<string, LayoutRegionResult>,
  origin: { x: number; y: number }
): LayoutRegionResult {
  const nodeById = new Map(scopeNodes.map((n) => [n.id, n]));
  const annById = new Map(scopeAnnotations.map((a) => [a.id, a]));

  // Map attached boundary events -> host node id
  const boundaryHost = new Map<string, string>();
  const hostBoundaries = new Map<string, BpmnNode[]>();
  for (const n of scopeNodes) {
    if (n.type === 'boundaryEvent' && n.attachedToNodeId && nodeById.has(n.attachedToNodeId)) {
      boundaryHost.set(n.id, n.attachedToNodeId);
      const list = hostBoundaries.get(n.attachedToNodeId) || [];
      list.push(n);
      hostBoundaries.set(n.attachedToNodeId, list);
    }
  }

  // Flow nodes participate in primary L-to-R ranking
  const flowNodes = scopeNodes.filter(
    (n) => !boundaryHost.has(n.id) && !isArtifactNode(n.type)
  );
  const flowNodeIds = new Set(flowNodes.map((n) => n.id));
  const artifactNodes = scopeNodes.filter((n) => isArtifactNode(n.type));

  // Effective box sizes (using shrunk/grown child bounding boxes for expanded subProcesses)
  const effectiveBox = (n: BpmnNode): { w: number; h: number } => {
    if (n.type === 'subProcess' && n.isExpanded !== false && childLayoutMap.has(n.id)) {
      const sub = childLayoutMap.get(n.id)!;
      const cw = Math.max(240, sub.bounds.maxX - sub.bounds.minX + 84);
      const ch = Math.max(150, sub.bounds.maxY - sub.bounds.minY + 96);
      return { w: Math.round(cw), h: Math.round(ch) };
    }
    return getBox(n);
  };

  // Build adjacency over flow nodes (mapping boundary events to host node)
  const rawOut = new Map<string, Set<string>>();
  const rawIn = new Map<string, Set<string>>();
  for (const fn of flowNodes) {
    rawOut.set(fn.id, new Set());
    rawIn.set(fn.id, new Set());
  }

  for (const edge of scopeEdges) {
    const s = boundaryHost.get(edge.sourceId) || edge.sourceId;
    const t = boundaryHost.get(edge.targetId) || edge.targetId;
    if (!flowNodeIds.has(s) || !flowNodeIds.has(t) || s === t) continue;
    rawOut.get(s)!.add(t);
    rawIn.get(t)!.add(s);
  }

  // Sort roots: startEvents first, then in-degree === 0, then rest, ordered by existing (x, y)
  const sortedFlow = [...flowNodes].sort((a, b) => {
    const score = (n: BpmnNode) =>
      n.type === 'startEvent' ? 0 : (rawIn.get(n.id)?.size || 0) === 0 ? 1 : 2;
    const sa = score(a);
    const sb = score(b);
    if (sa !== sb) return sa - sb;
    if (Math.abs(a.x - b.x) > 20) return a.x - b.x;
    return a.y - b.y;
  });

  // Build directed edge lookup between effective flow nodes for semantic branch priority
  const edgesBetween = new Map<string, BpmnEdge[]>();
  for (const edge of scopeEdges) {
    const s = boundaryHost.get(edge.sourceId) || edge.sourceId;
    const t = boundaryHost.get(edge.targetId) || edge.targetId;
    if (!flowNodeIds.has(s) || !flowNodeIds.has(t) || s === t) continue;
    const key = `${s}->${t}`;
    const list = edgesBetween.get(key) || [];
    list.push(edge);
    edgesBetween.set(key, list);
  }

  const getEdgeBranchSemantics = (u: string, v: string): number => {
    const edges = edgesBetween.get(`${u}->${v}`) || [];
    if (edges.length === 0) return 0;
    let best = Infinity;
    for (const edge of edges) {
      const fromBoundary = boundaryHost.has(edge.sourceId);
      const lbl = (edge.name || '').trim().toLowerCase();
      let score = 0;
      if (fromBoundary) score += 2000;
      if (
        /^(no|nee|false|reject|rejected|deny|denied|fail|failed|error|cancel|cancelled|timeout|invalid|retry|loop|back|escalate|escalation)$/.test(
          lbl
        )
      ) {
        score += 1000;
      } else if (
        /^(yes|ja|ok|true|approve|approved|accept|accepted|valid|pass|passed|success|continue|main|normal)$/.test(
          lbl
        )
      ) {
        score -= 1000;
      } else if (edge.isDefault) {
        score -= 300;
      }
      best = Math.min(best, score);
    }
    return Number.isFinite(best) ? best : 0;
  };

  // DFS cycle-breaking to get forward DAG edges (dagOut / dagIn)
  const dagOut = new Map<string, string[]>();
  const dagIn = new Map<string, string[]>();
  for (const fn of flowNodes) {
    dagOut.set(fn.id, []);
    dagIn.set(fn.id, []);
  }
  const color = new Map<string, 0 | 1 | 2>(); // 0=unvisited, 1=visiting, 2=done
  const backEdgePairs = new Set<string>();

  const dfs = (u: string) => {
    color.set(u, 1);
    const neighbors = Array.from(rawOut.get(u) || []).sort((a, b) => {
      const sa = getEdgeBranchSemantics(u, a);
      const sb = getEdgeBranchSemantics(u, b);
      if (sa !== sb) return sa - sb;
      const na = nodeById.get(a)!;
      const nb = nodeById.get(b)!;
      if (Math.abs(na.y - nb.y) > 12) return na.y - nb.y;
      return na.x - nb.x;
    });
    for (const v of neighbors) {
      const c = color.get(v) || 0;
      if (c === 1) {
        backEdgePairs.add(`${u}->${v}`);
      } else {
        dagOut.get(u)!.push(v);
        dagIn.get(v)!.push(u);
        if (c === 0) dfs(v);
      }
    }
    color.set(u, 2);
  };

  for (const fn of sortedFlow) {
    if ((color.get(fn.id) || 0) === 0) dfs(fn.id);
  }

  // Compute longest downstream path distance so primary main-trunk continuation stays horizontal
  const sinkDist = new Map<string, number>();
  const computeSinkDist = (u: string, visiting = new Set<string>()): number => {
    if (sinkDist.has(u)) return sinkDist.get(u)!;
    if (visiting.has(u)) return 0;
    visiting.add(u);
    const outs = dagOut.get(u) || [];
    let best = nodeById.get(u)?.type === 'endEvent' ? 2 : 0;
    for (const v of outs) {
      best = Math.max(best, 1 + computeSinkDist(v, visiting));
    }
    visiting.delete(u);
    sinkDist.set(u, best);
    return best;
  };
  for (const fn of flowNodes) computeSinkDist(fn.id);

  // Sort every node's dagOut list by (semantic branch priority, longest path)
  // Rank 0 = main horizontal continuation; rank 1+ = exclusive/parallel/boundary branches below
  for (const fn of flowNodes) {
    const outs = dagOut.get(fn.id) || [];
    outs.sort((a, b) => {
      const sa = getEdgeBranchSemantics(fn.id, a);
      const sb = getEdgeBranchSemantics(fn.id, b);
      if (sa !== sb) return sa - sb;
      const da = sinkDist.get(a) || 0;
      const db = sinkDist.get(b) || 0;
      if (da !== db) return db - da;
      const na = nodeById.get(a)!;
      const nb = nodeById.get(b)!;
      if (Math.abs(na.y - nb.y) > 12) return na.y - nb.y;
      return na.x - nb.x;
    });
  }

  // Assign layers via Kahn topological longest path
  const layer = new Map<string, number>();
  const inDeg = new Map<string, number>();
  const q: string[] = [];
  for (const fn of flowNodes) {
    const d = dagIn.get(fn.id)!.length;
    inDeg.set(fn.id, d);
    layer.set(fn.id, 0);
    if (d === 0) q.push(fn.id);
  }

  while (q.length > 0) {
    const u = q.shift()!;
    const uL = layer.get(u) || 0;
    for (const v of dagOut.get(u) || []) {
      layer.set(v, Math.max(layer.get(v) || 0, uL + 1));
      const nextD = (inDeg.get(v) || 0) - 1;
      inDeg.set(v, nextD);
      if (nextD === 0) q.push(v);
    }
  }

  // Pull isolated roots slightly closer to their earliest consumer (avoid wasting col 0 unnecessarily)
  for (const fn of flowNodes) {
    if ((dagIn.get(fn.id)?.length || 0) === 0 && (dagOut.get(fn.id)?.length || 0) > 0) {
      const minChildLayer = Math.min(
        ...(dagOut.get(fn.id) || []).map((c) => layer.get(c) || 1)
      );
      if (Number.isFinite(minChildLayer) && minChildLayer > 1) {
        layer.set(fn.id, minChildLayer - 1);
      }
    }
  }

  const maxLayer = flowNodes.reduce(
    (m, fn) => Math.max(m, layer.get(fn.id) || 0),
    0
  );
  const layers: string[][] = Array.from({ length: maxLayer + 1 }, () => []);
  for (const fn of flowNodes) {
    layers[layer.get(fn.id) || 0].push(fn.id);
  }

  // Initial ordering per layer (by existing y then x)
  for (const arr of layers) {
    arr.sort((a, b) => {
      const na = nodeById.get(a)!;
      const nb = nodeById.get(b)!;
      if (Math.abs(na.y - nb.y) > 8) return na.y - nb.y;
      return na.x - nb.x;
    });
  }

  // Lane lookup (if pools exist)
  const laneOrderMap = new Map<string, number>();
  const flatLanes: { poolId: string; laneId: string; order: number }[] = [];
  scopePools.forEach((pool) => {
    pool.lanes.forEach((lane) => {
      laneOrderMap.set(lane.id, flatLanes.length);
      flatLanes.push({ poolId: pool.id, laneId: lane.id, order: flatLanes.length });
    });
  });

  const getLaneOrder = (nodeId: string): number => {
    const n = nodeById.get(nodeId);
    if (!n?.laneId) return flatLanes.length;
    return laneOrderMap.get(n.laneId) ?? flatLanes.length;
  };

  // Barycenter sweeps + adjacent swap refinement to minimize edge crossings
  const fullUndirectedAdj = new Map<string, string[]>();
  for (const fn of flowNodes) {
    fullUndirectedAdj.set(fn.id, []);
  }
  for (const u of flowNodes.map((f) => f.id)) {
    for (const v of dagOut.get(u) || []) {
      fullUndirectedAdj.get(u)!.push(v);
    }
  }

  for (let pass = 0; pass < 8; pass++) {
    // Forward pass (L = 1..maxLayer)
    for (let L = 1; L <= maxLayer; L++) {
      const prevOrder = new Map<string, number>();
      layers[L - 1].forEach((id, idx) => prevOrder.set(id, idx));
      const cur = layers[L];
      const bary = new Map<string, number>();
      cur.forEach((id, idx) => {
        const parents = (dagIn.get(id) || []).filter((p) => prevOrder.has(p));
        if (parents.length === 0) {
          bary.set(id, idx);
        } else {
          // Bias multi-parent joins toward the earliest (topmost/main) parent & keep branch rank ordering
          let minParentWeighted = Infinity;
          for (const p of parents) {
            const sibIdx = Math.max(0, (dagOut.get(p) || []).indexOf(id));
            const candidate = prevOrder.get(p)! + sibIdx * 0.35;
            if (candidate < minParentWeighted) minParentWeighted = candidate;
          }
          bary.set(id, minParentWeighted + (nodeById.get(id)!.y || 0) * 0.0001);
        }
      });
      cur.sort((a, b) => {
        if (scopePools.length > 0) {
          const la = getLaneOrder(a);
          const lb = getLaneOrder(b);
          if (la !== lb) return la - lb;
        }
        return (bary.get(a) || 0) - (bary.get(b) || 0);
      });
    }

    // Backward pass (L = maxLayer-1..0)
    for (let L = maxLayer - 1; L >= 0; L--) {
      const nextOrder = new Map<string, number>();
      layers[L + 1].forEach((id, idx) => nextOrder.set(id, idx));
      const cur = layers[L];
      const bary = new Map<string, number>();
      cur.forEach((id, idx) => {
        const children = (dagOut.get(id) || []).filter((c) => nextOrder.has(c));
        if (children.length === 0) {
          bary.set(id, idx);
        } else {
          const minChild = Math.min(...children.map((c) => nextOrder.get(c)!));
          const avg =
            children.reduce((s, c) => s + nextOrder.get(c)!, 0) / children.length;
          bary.set(id, minChild * 0.7 + avg * 0.3 + (nodeById.get(id)!.y || 0) * 0.0001);
        }
      });
      cur.sort((a, b) => {
        if (scopePools.length > 0) {
          const la = getLaneOrder(a);
          const lb = getLaneOrder(b);
          if (la !== lb) return la - lb;
        }
        return (bary.get(a) || 0) - (bary.get(b) || 0);
      });
    }

    // Pairwise adjacent swap crossing reduction
    for (let L = 0; L <= maxLayer; L++) {
      const cur = layers[L];
      let improved = true;
      let guards = 0;
      while (improved && guards < 12) {
        improved = false;
        guards++;
        for (let i = 0; i < cur.length - 1; i++) {
          const a = cur[i];
          const b = cur[i + 1];
          if (scopePools.length > 0 && getLaneOrder(a) !== getLaneOrder(b)) {
            continue;
          }
          const before =
            (L > 0 ? countCrossingsBetween(layers[L - 1], cur, dagOut) : 0) +
            (L < maxLayer ? countCrossingsBetween(cur, layers[L + 1], dagOut) : 0);
          cur[i] = b;
          cur[i + 1] = a;
          const after =
            (L > 0 ? countCrossingsBetween(layers[L - 1], cur, dagOut) : 0) +
            (L < maxLayer ? countCrossingsBetween(cur, layers[L + 1], dagOut) : 0);
          if (after < before) {
            improved = true;
          } else {
            cur[i] = a;
            cur[i + 1] = b;
          }
        }
      }
    }
  }

  // Assign X column widths and horizontal centers
  const colMaxW: number[] = layers.map((arr) =>
    arr.reduce((m, id) => Math.max(m, effectiveBox(nodeById.get(id)!).w), 64)
  );
  const colCenterX: number[] = [];
  const startX = scopePools.length > 0 ? origin.x + 112 : origin.x;
  let curX = startX;
  for (let L = 0; L <= maxLayer; L++) {
    const colW = colMaxW[L] || 100;
    colCenterX.push(Math.round(curX + colW / 2));
    // Give extra horizontal gap if any node in column is a gateway or has edge labels
    const hasLabelOrGw = layers[L].some((id) => {
      const n = nodeById.get(id)!;
      if (isGatewayNode(n.type)) return true;
      return scopeEdges.some((e) => e.sourceId === id && Boolean(e.name?.trim()));
    });
    const colGap = hasLabelOrGw ? 114 : 92;
    curX += colW + colGap;
  }

  // Assign Y coordinates with clean horizontal alignment
  const nodePositions = new Map<
    string,
    { x: number; y: number; w: number; h: number }
  >();

  // Reserve extra bottom height on nodes that show gateway labels or boundary events
  const getVerticalFootprint = (n: BpmnNode, box: { w: number; h: number }) => {
    const gwExtra = isGatewayNode(n.type) && n.name?.trim() ? 36 : 0;
    const bndExtra = (hostBoundaries.get(n.id)?.length || 0) > 0 ? 28 : 0;
    const eventLblExtra =
      (n.type === 'startEvent' ||
        n.type === 'endEvent' ||
        n.type === 'intermediateCatchEvent' ||
        n.type === 'intermediateThrowEvent') &&
      n.name?.trim()
        ? 26
        : 0;
    return {
      topClear: 18,
      bottomClear: Math.max(24, gwExtra, bndExtra, eventLblExtra),
      boxH: box.h,
    };
  };

  const nextPools: BpmnPool[] = scopePools.map((p) => ({
    ...p,
    lanes: p.lanes.map((l) => ({ ...l })),
  }));

  if (scopePools.length > 0 && flatLanes.length > 0) {
    // Lane-aware placement: stack rows inside each lane, then stack lanes inside pools
    const nodesByLane = new Map<string, string[]>();
    const unlanedIds: string[] = [];
    for (const l of flatLanes) nodesByLane.set(l.laneId, []);
    for (let L = 0; L <= maxLayer; L++) {
      for (const id of layers[L]) {
        const lid = nodeById.get(id)?.laneId;
        if (lid && nodesByLane.has(lid)) {
          nodesByLane.get(lid)!.push(id);
        } else {
          unlanedIds.push(id);
        }
      }
    }

    const totalContentRight =
      (colCenterX[colCenterX.length - 1] || startX + 120) +
      (colMaxW[colMaxW.length - 1] || 120) / 2 +
      80;
    const poolLeft = Math.max(24, origin.x);
    const poolWidth = Math.max(760, Math.round(totalContentRight - poolLeft));

    let curPoolY = Math.max(24, origin.y);
    for (const pool of nextPools) {
      const poolStartY = curPoolY;
      let curLaneY = curPoolY;
      for (const lane of pool.lanes) {
        const laneNodeIds = nodesByLane.get(lane.id) || [];
        // Within this lane, track row index per column
        const laneSlotCounts = new Map<number, number>();
        let maxSlotHeight = 96;
        const laneNodeSlots = new Map<string, number>();

        for (let L = 0; L <= maxLayer; L++) {
          const inCol = layers[L].filter((id) => laneNodeIds.includes(id));
          inCol.forEach((id, slotIdx) => {
            laneNodeSlots.set(id, slotIdx);
            const n = nodeById.get(id)!;
            const box = effectiveBox(n);
            const fp = getVerticalFootprint(n, box);
            maxSlotHeight = Math.max(
              maxSlotHeight,
              box.h + fp.topClear + fp.bottomClear
            );
          });
          laneSlotCounts.set(L, inCol.length);
        }

        const numRows = Math.max(
          1,
          ...Array.from(laneSlotCounts.values())
        );
        const rowStride = Math.max(118, maxSlotHeight);
        const laneHeight = Math.max(136, numRows * rowStride + 40);

        lane.x = poolLeft + 32;
        lane.y = curLaneY;
        lane.width = poolWidth - 32;
        lane.height = laneHeight;

        for (const id of laneNodeIds) {
          const n = nodeById.get(id)!;
          const L = layer.get(id) || 0;
          const slotIdx = laneNodeSlots.get(id) || 0;
          const box = effectiveBox(n);
          const rowCy = curLaneY + 20 + slotIdx * rowStride + rowStride / 2;
          nodePositions.set(id, {
            x: Math.round(colCenterX[L] - box.w / 2),
            y: Math.round(rowCy - box.h / 2),
            w: box.w,
            h: box.h,
          });
        }

        curLaneY += laneHeight;
      }

      pool.x = poolLeft;
      pool.y = poolStartY;
      pool.width = poolWidth;
      pool.height = Math.max(140, curLaneY - poolStartY);
      curPoolY = pool.y + pool.height + 32;
    }

    // Place any unlaned flow nodes cleanly below the last pool
    if (unlanedIds.length > 0) {
      const colSlotCount = new Map<number, number>();
      const rowStride = 128;
      for (let L = 0; L <= maxLayer; L++) {
        const inCol = layers[L].filter((id) => unlanedIds.includes(id));
        inCol.forEach((id, sIdx) => {
          const n = nodeById.get(id)!;
          const box = effectiveBox(n);
          const cy = curPoolY + 40 + sIdx * rowStride;
          nodePositions.set(id, {
            x: Math.round(colCenterX[L] - box.w / 2),
            y: Math.round(cy - box.h / 2),
            w: box.w,
            h: box.h,
          });
          colSlotCount.set(L, inCol.length);
        });
      }
    }
  } else {
    // Pool-free clean Sugiyama centerline layout
    // Assign logical row indices per node so primary linear chains share the same horizontal centerline!
    const nodeRowIdx = new Map<string, number>();
    const occupiedPerLayer = new Map<number, Set<number>>();
    for (let L = 0; L <= maxLayer; L++) {
      occupiedPerLayer.set(L, new Set());
    }

    const claimRowAtOrBelow = (L: number, desired: number): number => {
      const used = occupiedPerLayer.get(L)!;
      const base = Math.max(0, Math.round(desired));
      if (!used.has(base)) {
        used.add(base);
        return base;
      }
      for (let d = 1; d <= 40; d++) {
        if (!used.has(base + d)) {
          used.add(base + d);
          return base + d;
        }
      }
      for (let d = 1; d <= base; d++) {
        if (!used.has(base - d)) {
          used.add(base - d);
          return base - d;
        }
      }
      used.add(base + 41);
      return base + 41;
    };

    // Place column 0 first cleanly stacked top-to-bottom
    (layers[0] || []).forEach((id, i) => {
      nodeRowIdx.set(id, claimRowAtOrBelow(0, i));
    });

    // Sweep forward: keep primary trunk on parent's horizontal row and stack
    // exclusive / parallel / boundary branches strictly UNDER the main flow.
    // On join/merge nodes with multiple parents, rejoin at the main (minimum) parent row
    // so secondary branches never pull the main flow downward.
    for (let L = 1; L <= maxLayer; L++) {
      const candidates = layers[L].map((id, layerOrder) => {
        const parents = (dagIn.get(id) || []).filter((p) => nodeRowIdx.has(p));
        if (parents.length === 0) {
          return { id, desired: 0, priority: 2, layerOrder };
        }
        let bestDesired = Infinity;
        let bestBranchRank = Infinity;
        for (const p of parents) {
          const pRow = nodeRowIdx.get(p)!;
          const orderedChildren = dagOut.get(p) || [];
          const sibRank = Math.max(0, orderedChildren.indexOf(id));
          const candidateRow = pRow + sibRank;
          if (
            candidateRow < bestDesired ||
            (candidateRow === bestDesired && sibRank < bestBranchRank)
          ) {
            bestDesired = candidateRow;
            bestBranchRank = sibRank;
          }
        }
        if (parents.length > 1) {
          // Join gateway or merge task aligns back to top-most incoming branch row
          bestDesired = Math.min(...parents.map((p) => nodeRowIdx.get(p)!));
        }
        return {
          id,
          desired: Number.isFinite(bestDesired) ? bestDesired : 0,
          priority: bestBranchRank,
          layerOrder,
        };
      });

      candidates.sort((a, b) => {
        if (a.desired !== b.desired) return a.desired - b.desired;
        if (a.priority !== b.priority) return a.priority - b.priority;
        return a.layerOrder - b.layerOrder;
      });

      for (const item of candidates) {
        nodeRowIdx.set(item.id, claimRowAtOrBelow(L, item.desired));
      }
      layers[L].sort((a, b) => (nodeRowIdx.get(a) || 0) - (nodeRowIdx.get(b) || 0));
    }

    // Compute per-row required height across all columns so tall subProcesses/gateways expand their row stride cleanly
    const maxRowIdx = Math.max(0, ...Array.from(nodeRowIdx.values()));
    const rowTopNeed: number[] = Array(maxRowIdx + 1).fill(40);
    const rowBottomNeed: number[] = Array(maxRowIdx + 1).fill(54);

    for (const fn of flowNodes) {
      const r = nodeRowIdx.get(fn.id) || 0;
      const box = effectiveBox(fn);
      const fp = getVerticalFootprint(fn, box);
      rowTopNeed[r] = Math.max(rowTopNeed[r], box.h / 2 + fp.topClear);
      rowBottomNeed[r] = Math.max(rowBottomNeed[r], box.h / 2 + fp.bottomClear);
    }

    const rowCenterY: number[] = [];
    let curY = Math.max(48, origin.y) + rowTopNeed[0];
    for (let r = 0; r <= maxRowIdx; r++) {
      if (r > 0) {
        const minGap = rowBottomNeed[r - 1] + rowTopNeed[r] + 18;
        curY += Math.max(122, minGap);
      }
      rowCenterY.push(Math.round(curY));
    }

    for (const fn of flowNodes) {
      const L = layer.get(fn.id) || 0;
      const r = nodeRowIdx.get(fn.id) || 0;
      const box = effectiveBox(fn);
      nodePositions.set(fn.id, {
        x: Math.round(colCenterX[L] - box.w / 2),
        y: Math.round(rowCenterY[r] - box.h / 2),
        w: box.w,
        h: box.h,
      });
    }
  }

  // Place attached boundary events cleanly on the bottom perimeter of their host node
  for (const [hostId, bList] of hostBoundaries.entries()) {
    const hostPos = nodePositions.get(hostId);
    if (!hostPos) continue;
    const sortedB = [...bList].sort((a, b) => a.x - b.x);
    sortedB.forEach((bn, idx) => {
      const box = getBox(bn);
      const frac =
        sortedB.length === 1
          ? 0.72
          : 0.25 + (idx / Math.max(1, sortedB.length - 1)) * 0.55;
      nodePositions.set(bn.id, {
        x: Math.round(hostPos.x + hostPos.w * frac - box.w / 2),
        y: Math.round(hostPos.y + hostPos.h - box.h / 2),
        w: box.w,
        h: box.h,
      });
    });
  }

  // Collect all placed rects so artifacts & textAnnotations find overlap-free slots
  const placedRects: RectBox[] = Array.from(nodePositions.entries()).map(([id, g]) => ({
    id,
    ...g,
  }));
  const overlapsAny = (cand: RectBox, pad = 16): boolean =>
    placedRects.some(
      (r) =>
        cand.x < r.x + r.w + pad &&
        cand.x + cand.w + pad > r.x &&
        cand.y < r.y + r.h + pad &&
        cand.y + cand.h + pad > r.y
    );

  // Place artifact nodes (DataObjectReference / DataStoreReference) near their associated task
  const findBestNearbySlot = (
    itemId: string,
    w: number,
    h: number,
    anchorId?: string
  ): { x: number; y: number } => {
    const anchor = anchorId ? nodePositions.get(anchorId) : undefined;
    const maxFlowY =
      placedRects.reduce((m, r) => Math.max(m, r.y + r.h), origin.y + 120) + 48;

    if (anchor) {
      const candidates: { x: number; y: number }[] = [
        // Above anchor
        { x: Math.round(anchor.x + anchor.w / 2 - w / 2), y: Math.max(20, Math.round(anchor.y - h - 54)) },
        // Below anchor
        { x: Math.round(anchor.x + anchor.w / 2 - w / 2), y: Math.round(anchor.y + anchor.h + 54) },
        // Top-right of anchor
        { x: Math.round(anchor.x + anchor.w + 26), y: Math.max(20, Math.round(anchor.y - h - 42)) },
        // Bottom-right of anchor
        { x: Math.round(anchor.x + anchor.w + 26), y: Math.round(anchor.y + anchor.h + 42) },
        // Above + farther
        { x: Math.round(anchor.x + anchor.w / 2 - w / 2), y: Math.max(20, Math.round(anchor.y - h - 118)) },
        // Below + farther
        { x: Math.round(anchor.x + anchor.w / 2 - w / 2), y: Math.round(anchor.y + anchor.h + 118) },
      ];
      for (const c of candidates) {
        if (c.x < 18 || c.y < 18) continue;
        if (!overlapsAny({ id: itemId, x: c.x, y: c.y, w, h }, 18)) {
          return c;
        }
      }
    }

    // Shelf below main flow
    let shelfX = Math.max(40, origin.x);
    let shelfY = Math.round(maxFlowY);
    for (let guard = 0; guard < 40; guard++) {
      if (!overlapsAny({ id: itemId, x: shelfX, y: shelfY, w, h }, 18)) {
        return { x: shelfX, y: shelfY };
      }
      shelfX += w + 32;
      if (shelfX > Math.max(1100, startX + 700)) {
        shelfX = Math.max(40, origin.x);
        shelfY += h + 32;
      }
    }
    return { x: shelfX, y: shelfY };
  };

  for (const art of artifactNodes) {
    const box = effectiveBox(art);
    const linkedAssoc = scopeAssociations.find(
      (a) => a.sourceId === art.id || a.targetId === art.id
    );
    const otherId = linkedAssoc
      ? linkedAssoc.sourceId === art.id
        ? linkedAssoc.targetId
        : linkedAssoc.sourceId
      : undefined;
    const pos = findBestNearbySlot(art.id, box.w, box.h, otherId);
    const geom = { x: pos.x, y: pos.y, w: box.w, h: box.h };
    nodePositions.set(art.id, geom);
    placedRects.push({ id: art.id, ...geom });
  }

  // Place Text Annotations near their associated object without overlaps
  const annotationPositions = new Map<string, { x: number; y: number }>();
  for (const ann of scopeAnnotations) {
    const linkedAssoc = scopeAssociations.find(
      (a) => a.sourceId === ann.id || a.targetId === ann.id
    );
    const otherId = linkedAssoc
      ? linkedAssoc.sourceId === ann.id
        ? linkedAssoc.targetId
        : linkedAssoc.sourceId
      : undefined;
    const pos = findBestNearbySlot(ann.id, ann.width, ann.height, otherId);
    annotationPositions.set(ann.id, pos);
    placedRects.push({ id: ann.id, x: pos.x, y: pos.y, w: ann.width, h: ann.height });
  }

  // Build lookup map of PlacedNodeGeom for routing
  const geomMap = new Map<string, PlacedNodeGeom>();
  for (const n of scopeNodes) {
    const p = nodePositions.get(n.id);
    if (p) {
      geomMap.set(n.id, {
        id: n.id,
        ...p,
        cx: p.x + p.w / 2,
        cy: p.y + p.h / 2,
        type: n.type,
      });
    }
  }
  for (const ann of scopeAnnotations) {
    const p = annotationPositions.get(ann.id);
    if (p) {
      geomMap.set(ann.id, {
        id: ann.id,
        x: p.x,
        y: p.y,
        w: ann.width,
        h: ann.height,
        cx: p.x + ann.width / 2,
        cy: p.y + ann.height / 2,
        type: 'task',
      });
    }
  }

  // Collect vertical and horizontal corridor lines between columns/rows for clean A* Hanan routing
  const corridorXs: number[] = [];
  for (let L = 0; L < maxLayer; L++) {
    const leftEdge = colCenterX[L] + (colMaxW[L] || 80) / 2;
    const rightEdge = colCenterX[L + 1] - (colMaxW[L + 1] || 80) / 2;
    if (rightEdge > leftEdge + 10) {
      corridorXs.push(Math.round((leftEdge + rightEdge) / 2));
      corridorXs.push(Math.round(leftEdge + (rightEdge - leftEdge) * 0.35));
      corridorXs.push(Math.round(leftEdge + (rightEdge - leftEdge) * 0.65));
    }
  }

  const distinctRowYs = Array.from(
    new Set(flowNodes.map((fn) => geomMap.get(fn.id)?.cy).filter((v): v is number => v !== undefined))
  ).sort((a, b) => a - b);
  const corridorYs: number[] = [];
  for (let i = 0; i < distinctRowYs.length - 1; i++) {
    corridorYs.push(Math.round((distinctRowYs[i] + distinctRowYs[i + 1]) / 2));
  }

  // Port distribution helper for nodes with multiple outgoing / incoming edges
  const outEdgesBySrc = new Map<string, BpmnEdge[]>();
  const inEdgesByTgt = new Map<string, BpmnEdge[]>();
  for (const e of scopeEdges) {
    if (!geomMap.has(e.sourceId) || !geomMap.has(e.targetId)) continue;
    const ol = outEdgesBySrc.get(e.sourceId) || [];
    ol.push(e);
    outEdgesBySrc.set(e.sourceId, ol);

    const il = inEdgesByTgt.get(e.targetId) || [];
    il.push(e);
    inEdgesByTgt.set(e.targetId, il);
  }

  for (const list of outEdgesBySrc.values()) {
    list.sort((a, b) => (geomMap.get(a.targetId)?.cy || 0) - (geomMap.get(b.targetId)?.cy || 0));
  }
  for (const list of inEdgesByTgt.values()) {
    list.sort((a, b) => (geomMap.get(a.sourceId)?.cy || 0) - (geomMap.get(b.sourceId)?.cy || 0));
  }

  const routedSegments: EdgeSegmentRecord[] = [];
  const edgeWaypoints = new Map<string, DiagramPoint[]>();

  // Route short/direct forward edges first, then longer skip edges, then loop-back edges
  const orderedEdges = [...scopeEdges].sort((a, b) => {
    const ga = geomMap.get(a.sourceId);
    const gata = geomMap.get(a.targetId);
    const gb = geomMap.get(b.sourceId);
    const gbtb = geomMap.get(b.targetId);
    if (!ga || !gata || !gb || !gbtb) return 0;
    const isBackA = backEdgePairs.has(`${boundaryHost.get(a.sourceId) || a.sourceId}->${boundaryHost.get(a.targetId) || a.targetId}`) || gata.cx <= ga.cx + 10 ? 1 : 0;
    const isBackB = backEdgePairs.has(`${boundaryHost.get(b.sourceId) || b.sourceId}->${boundaryHost.get(b.targetId) || b.targetId}`) || gbtb.cx <= gb.cx + 10 ? 1 : 0;
    if (isBackA !== isBackB) return isBackA - isBackB;
    return Math.hypot(gata.cx - ga.cx, gata.cy - ga.cy) - Math.hypot(gbtb.cx - gb.cx, gbtb.cy - gb.cy);
  });

  // Collect horizontal return-flow corridors strictly below existing bottom lines
  const usedReturnTracks: { minX: number; maxX: number; y: number }[] = [];
  let backEdgeCounter = 0;

  for (const edge of orderedEdges) {
    const src = geomMap.get(edge.sourceId);
    const tgt = geomMap.get(edge.targetId);
    if (!src || !tgt) continue;

    const srcRect = toNodeRect(src);
    const tgtRect = toNodeRect(tgt);
    const excludeIds = new Set<string>([src.id, tgt.id]);
    const hostId = boundaryHost.get(src.id);
    if (hostId) excludeIds.add(hostId);

    const siblingsOut = outEdgesBySrc.get(src.id) || [edge];
    const outIdx = siblingsOut.findIndex((e) => e.id === edge.id);
    const siblingsIn = inEdgesByTgt.get(tgt.id) || [edge];
    const inIdx = siblingsIn.findIndex((e) => e.id === edge.id);

    const isBackEdge =
      backEdgePairs.has(`${hostId || src.id}->${tgt.id}`) ||
      tgt.x + tgt.w <= src.x + 12;

    // Pick exit side & coordinate
    let startSide: 'right' | 'left' | 'top' | 'bottom' = 'right';
    let startOrtho = src.cy;
    if (src.type === 'boundaryEvent') {
      startSide = 'bottom';
      startOrtho = src.cx;
    } else if (isBackEdge) {
      // Return flows always exit from bottom so they travel clearly under the main flow
      startSide = 'bottom';
      const backOutSiblings = siblingsOut.filter((e) => {
        const g = geomMap.get(e.targetId);
        return (
          g &&
          (backEdgePairs.has(`${hostId || src.id}->${g.id}`) ||
            g.x + g.w <= src.x + 12)
        );
      });
      const bOutIdx = backOutSiblings.findIndex((e) => e.id === edge.id);
      const offset =
        backOutSiblings.length > 1
          ? (bOutIdx - (backOutSiblings.length - 1) / 2) * 14
          : src.w >= 80
          ? -Math.min(18, src.w * 0.12)
          : 0;
      startOrtho = Math.round(src.cx + offset);
    } else if (
      isGatewayNode(src.type) &&
      siblingsOut.length >= 2 &&
      Math.abs(tgt.cy - src.cy) >= 36
    ) {
      startSide = tgt.cy < src.cy ? 'top' : 'bottom';
      startOrtho = src.cx;
    } else if (siblingsOut.length > 1) {
      const spread = Math.min(18, Math.max(8, Math.floor((src.h - 20) / siblingsOut.length)));
      const offset = (outIdx - (siblingsOut.length - 1) / 2) * spread;
      startOrtho = Math.round(src.cy + offset);
    }

    // Pick entry side & coordinate
    let endSide: 'right' | 'left' | 'top' | 'bottom' = 'left';
    let endOrtho = tgt.cy;
    if (isBackEdge) {
      // Return flows always enter target from bottom
      endSide = 'bottom';
      const backInSiblings = siblingsIn.filter((e) => {
        const g = geomMap.get(e.sourceId);
        const h = g ? boundaryHost.get(g.id) : undefined;
        return (
          g &&
          (backEdgePairs.has(`${h || g.id}->${tgt.id}`) ||
            tgt.x + tgt.w <= g.x + 12)
        );
      });
      const bInIdx = backInSiblings.findIndex((e) => e.id === edge.id);
      const offset =
        backInSiblings.length > 1
          ? (bInIdx - (backInSiblings.length - 1) / 2) * 14
          : tgt.w >= 80
          ? Math.min(18, tgt.w * 0.12)
          : 0;
      endOrtho = Math.round(tgt.cx + offset);
    } else if (
      isGatewayNode(tgt.type) &&
      siblingsIn.length >= 2 &&
      Math.abs(src.cy - tgt.cy) >= 48
    ) {
      endSide = src.cy < tgt.cy ? 'top' : 'bottom';
      endOrtho = tgt.cx;
    } else if (siblingsIn.length > 1) {
      const spread = Math.min(18, Math.max(8, Math.floor((tgt.h - 20) / siblingsIn.length)));
      const offset = (inIdx - (siblingsIn.length - 1) / 2) * spread;
      endOrtho = Math.round(tgt.cy + offset);
    }

    const startPt = intersectAxisRayWithShape(srcRect, startSide, startOrtho);
    const endPt = intersectAxisRayWithShape(tgtRect, endSide, endOrtho);

    let chosenPts: DiagramPoint[] | null = null;
    let extraCorridorYs = corridorYs;

    // Dedicated bottom return corridor for return/back flows
    if (isBackEdge) {
      const spanMinX = Math.min(startPt.x, endPt.x) - 24;
      const spanMaxX = Math.max(startPt.x, endPt.x) + 24;
      let bottomFloor = Math.max(startPt.y, endPt.y) + 30;
      for (const r of placedRects) {
        if (r.x + r.w >= spanMinX && r.x <= spanMaxX) {
          const n = nodeById.get(r.id);
          const lblPad =
            n &&
            (isGatewayNode(n.type) || isEventTypeForLabelPad(n.type)) &&
            n.name?.trim()
              ? 32
              : 18;
          bottomFloor = Math.max(bottomFloor, r.y + r.h + lblPad);
        }
      }
      for (const track of usedReturnTracks) {
        if (track.maxX >= spanMinX && track.minX <= spanMaxX) {
          bottomFloor = Math.max(bottomFloor, track.y + 24);
        }
      }
      const returnY = Math.round(bottomFloor + (backEdgeCounter > 0 ? 6 : 12));
      backEdgeCounter++;
      extraCorridorYs = [...corridorYs, returnY, returnY + 22];

      const uTurn = snapEndpointsToShapePerimeter(
        simplifyOrthogonalPoints([
          startPt,
          { x: startPt.x, y: returnY },
          { x: endPt.x, y: returnY },
          endPt,
        ]),
        srcRect,
        tgtRect
      );
      const hitsObs = pathHitsAnyObstacle(uTurn, placedRects, excludeIds, 8);
      const overlapsSeg = uTurn.some(
        (p, idx) =>
          idx < uTurn.length - 1 &&
          routedSegments.some((rec) =>
            segmentsOverlapCollinear(p, uTurn[idx + 1], rec.p1, rec.p2, 5)
          )
      );
      if (!hitsObs && !overlapsSeg) {
        chosenPts = uTurn;
        usedReturnTracks.push({ minX: spanMinX, maxX: spanMaxX, y: returnY });
      }
    }

    // Try fast, super-clean 0-bend or 1-bend or Z-bend path if forward and obstacle-free
    if (!chosenPts && !isBackEdge && endPt.x > startPt.x + 14) {
      if (
        startSide === 'right' &&
        endSide === 'left' &&
        Math.abs(startPt.y - endPt.y) <= 2
      ) {
        const direct = [startPt, { x: endPt.x, y: startPt.y }];
        if (!pathHitsAnyObstacle(direct, placedRects, excludeIds, 10)) {
          chosenPts = direct;
        }
      } else if (
        (startSide === 'top' || startSide === 'bottom') &&
        endSide === 'left' &&
        ((startSide === 'bottom' && endPt.y >= startPt.y + 12) ||
          (startSide === 'top' && endPt.y <= startPt.y - 12))
      ) {
        const lBend = simplifyOrthogonalPoints([
          startPt,
          { x: startPt.x, y: endPt.y },
          endPt,
        ]);
        if (!pathHitsAnyObstacle(lBend, placedRects, excludeIds, 10)) {
          chosenPts = lBend;
        }
      } else if (
        startSide === 'right' &&
        (endSide === 'top' || endSide === 'bottom') &&
        ((endSide === 'top' && startPt.y <= endPt.y - 12) ||
          (endSide === 'bottom' && startPt.y >= endPt.y + 12))
      ) {
        const lBend = simplifyOrthogonalPoints([
          startPt,
          { x: endPt.x, y: startPt.y },
          endPt,
        ]);
        if (!pathHitsAnyObstacle(lBend, placedRects, excludeIds, 10)) {
          chosenPts = lBend;
        }
      } else if (startSide === 'right' && endSide === 'left') {
        const span = endPt.x - startPt.x;
        // Stagger midX slightly when fan-out/fan-in happens so parallel Z-segments stay separated
        const laneShift = (inIdx - (siblingsIn.length - 1) / 2) * 14;
        const midX = Math.round(
          Math.max(startPt.x + 18, Math.min(endPt.x - 18, (startPt.x + endPt.x) / 2 + laneShift))
        );
        if (span >= 36) {
          const zBend = simplifyOrthogonalPoints([
            startPt,
            { x: midX, y: startPt.y },
            { x: midX, y: endPt.y },
            endPt,
          ]);
          const hitsObs = pathHitsAnyObstacle(zBend, placedRects, excludeIds, 10);
          const overlapsExisting = zBend.some(
            (p, idx) =>
              idx < zBend.length - 1 &&
              routedSegments.some((rec) =>
                segmentsOverlapCollinear(p, zBend[idx + 1], rec.p1, rec.p2, 5)
              )
          );
          if (!hitsObs && !overlapsExisting) {
            chosenPts = zBend;
          }
        }
      }
    }

    if (!chosenPts) {
      const hananPts = routeOrthogonalWithHanan(
        startPt,
        endPt,
        startSide,
        endSide,
        placedRects,
        excludeIds,
        corridorXs,
        extraCorridorYs,
        routedSegments
      );
      chosenPts = snapEndpointsToShapePerimeter(hananPts, srcRect, tgtRect);
      if (isBackEdge && chosenPts.length >= 2) {
        const maxSegY = Math.max(...chosenPts.map((pt) => pt.y));
        usedReturnTracks.push({
          minX: Math.min(startPt.x, endPt.x) - 24,
          maxX: Math.max(startPt.x, endPt.x) + 24,
          y: maxSegY,
        });
      }
    }

    edgeWaypoints.set(edge.id, chosenPts);
    recordSegments(chosenPts, routedSegments);
  }

  // Route associations cleanly
  const associationWaypoints = new Map<string, DiagramPoint[]>();
  for (const assoc of scopeAssociations) {
    const src = geomMap.get(assoc.sourceId);
    const tgt = geomMap.get(assoc.targetId);
    if (!src || !tgt) continue;
    const srcRect = toNodeRect(src);
    const tgtRect = toNodeRect(tgt);
    const dy = tgt.cy - src.cy;
    const dx = tgt.cx - src.cx;
    const useVertical = Math.abs(dy) >= Math.abs(dx) * 0.7;
    const startSide: 'right' | 'left' | 'top' | 'bottom' = useVertical
      ? dy >= 0
        ? 'bottom'
        : 'top'
      : dx >= 0
      ? 'right'
      : 'left';
    const endSide: 'right' | 'left' | 'top' | 'bottom' = useVertical
      ? dy >= 0
        ? 'top'
        : 'bottom'
      : dx >= 0
      ? 'left'
      : 'right';

    const startPt = intersectAxisRayWithShape(
      srcRect,
      startSide,
      useVertical ? src.cx : src.cy
    );
    const endPt = intersectAxisRayWithShape(
      tgtRect,
      endSide,
      useVertical ? tgt.cx : tgt.cy
    );
    const excludeIds = new Set([src.id, tgt.id]);

    const simpleAssoc = useVertical
      ? Math.abs(startPt.x - endPt.x) <= 2
        ? [startPt, { x: startPt.x, y: endPt.y }]
        : simplifyOrthogonalPoints([
            startPt,
            { x: startPt.x, y: Math.round((startPt.y + endPt.y) / 2) },
            { x: endPt.x, y: Math.round((startPt.y + endPt.y) / 2) },
            endPt,
          ])
      : Math.abs(startPt.y - endPt.y) <= 2
      ? [startPt, { x: endPt.x, y: startPt.y }]
      : simplifyOrthogonalPoints([
          startPt,
          { x: Math.round((startPt.x + endPt.x) / 2), y: startPt.y },
          { x: Math.round((startPt.x + endPt.x) / 2), y: endPt.y },
          endPt,
        ]);

    const pts = pathHitsAnyObstacle(simpleAssoc, placedRects, excludeIds, 8)
      ? snapEndpointsToShapePerimeter(
          routeOrthogonalWithHanan(
            startPt,
            endPt,
            startSide,
            endSide,
            placedRects,
            excludeIds,
            corridorXs,
            corridorYs,
            routedSegments
          ),
          srcRect,
          tgtRect
        )
      : simpleAssoc;

    associationWaypoints.set(assoc.id, pts);
  }

  // Compute scope bounds
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const r of placedRects) {
    minX = Math.min(minX, r.x);
    minY = Math.min(minY, r.y);
    maxX = Math.max(maxX, r.x + r.w);
    maxY = Math.max(maxY, r.y + r.h);
  }
  for (const p of nextPools) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x + p.width);
    maxY = Math.max(maxY, p.y + p.height);
  }
  if (!Number.isFinite(minX)) {
    minX = origin.x;
    minY = origin.y;
    maxX = origin.x + 200;
    maxY = origin.y + 120;
  }

  return {
    nodePositions,
    annotationPositions,
    pools: nextPools,
    edgeWaypoints,
    associationWaypoints,
    bounds: { minX, minY, maxX, maxY },
  };
}

function collectDescendants(
  rootSubProcessId: string,
  nodes: BpmnNode[],
  annotations: BpmnTextAnnotation[]
): { nodeIds: Set<string>; annIds: Set<string> } {
  const nodeIds = new Set<string>();
  const annIds = new Set<string>();
  let changed = true;
  for (const n of nodes) {
    if (n.parentSubProcessId === rootSubProcessId) nodeIds.add(n.id);
  }
  while (changed) {
    changed = false;
    for (const n of nodes) {
      if (!nodeIds.has(n.id) && n.parentSubProcessId && nodeIds.has(n.parentSubProcessId)) {
        nodeIds.add(n.id);
        changed = true;
      }
    }
  }
  for (const a of annotations) {
    if (
      a.parentSubProcessId === rootSubProcessId ||
      (a.parentSubProcessId && nodeIds.has(a.parentSubProcessId))
    ) {
      annIds.add(a.id);
    }
  }
  return { nodeIds, annIds };
}

/**
 * Reorganise a BPMN process drawing (or active Sub-Process drawing) cleanly:
 * - Topological L-to-R layering with cycle handling & Swimlane/Pool preservation
 * - Crossing minimization via barycenter sweeps & adjacent swap optimization
 * - Straight centerlines, zero node/label overlaps, and neatly anchored boundary events
 * - Obstacle-avoiding orthogonal Hanan-grid routing so lines never cut behind objects
 */
export function reorganiseBpmnProcessLayout(
  process: BpmnProcess,
  scopeSubProcessId: string | null = null
): BpmnProcess {
  const nodes = process.nodes.map((n) => ({ ...n }));
  const annotations = (process.textAnnotations || []).map((a) => ({ ...a }));
  const edges = process.edges.map((e) => ({ ...e }));
  const associations = (process.associations || []).map((a) => ({ ...a }));
  let pools = (process.pools || []).map((p) => ({
    ...p,
    lanes: p.lanes.map((l) => ({ ...l })),
  }));

  const nodeById = new Map(nodes.map((n) => [n.id, n]));

  // Bottom-up layout for expanded SubProcesses inside target scope
  const subProcessDepth = (n: BpmnNode): number => {
    let d = 0;
    let cur = n.parentSubProcessId;
    const seen = new Set<string>();
    while (cur && !seen.has(cur)) {
      seen.add(cur);
      d++;
      cur = nodeById.get(cur)?.parentSubProcessId;
    }
    return d;
  };

  const expandedSubs = nodes
    .filter((n) => n.type === 'subProcess' && n.isExpanded !== false)
    .sort((a, b) => subProcessDepth(b) - subProcessDepth(a));

  const childLayouts = new Map<string, LayoutRegionResult>();

  const applyRegionResult = (
    res: LayoutRegionResult,
    shiftX = 0,
    shiftY = 0
  ) => {
    for (const [id, g] of res.nodePositions.entries()) {
      const target = nodeById.get(id);
      if (!target) continue;
      target.x = Math.round(g.x + shiftX);
      target.y = Math.round(g.y + shiftY);
      if (target.type === 'subProcess' && target.isExpanded !== false) {
        target.width = Math.round(g.w);
        target.height = Math.round(g.h);
      }
    }
    for (const [id, p] of res.annotationPositions.entries()) {
      const target = annotations.find((a) => a.id === id);
      if (!target) continue;
      target.x = Math.round(p.x + shiftX);
      target.y = Math.round(p.y + shiftY);
    }
    for (const [id, pts] of res.edgeWaypoints.entries()) {
      const target = edges.find((e) => e.id === id);
      if (!target) continue;
      target.waypoints = pts.map((pt) => ({
        x: Math.round(pt.x + shiftX),
        y: Math.round(pt.y + shiftY),
      }));
    }
    for (const [id, pts] of res.associationWaypoints.entries()) {
      const target = associations.find((a) => a.id === id);
      if (!target) continue;
      target.waypoints = pts.map((pt) => ({
        x: Math.round(pt.x + shiftX),
        y: Math.round(pt.y + shiftY),
      }));
    }
  };

  // Helper to check if a node belongs inside scopeSubProcessId
  const isWithinTargetScope = (parentSubId: string | undefined): boolean => {
    if (!scopeSubProcessId) return true;
    let cur = parentSubId;
    const seen = new Set<string>();
    while (cur && !seen.has(cur)) {
      if (cur === scopeSubProcessId) return true;
      seen.add(cur);
      cur = nodeById.get(cur)?.parentSubProcessId;
    }
    return false;
  };

  // Layout expanded sub-processes cleanly at local origin (0, 0)
  for (const sub of expandedSubs) {
    if (scopeSubProcessId && sub.id !== scopeSubProcessId && !isWithinTargetScope(sub.parentSubProcessId)) {
      continue;
    }
    const directNodes = nodes.filter((n) => n.parentSubProcessId === sub.id);
    const directIds = new Set(directNodes.map((n) => n.id));
    const directAnns = annotations.filter((a) => a.parentSubProcessId === sub.id);
    const directAnnIds = new Set(directAnns.map((a) => a.id));
    const directEdges = edges.filter(
      (e) => directIds.has(e.sourceId) && directIds.has(e.targetId)
    );
    const directAssocs = associations.filter(
      (a) =>
        (directIds.has(a.sourceId) || directAnnIds.has(a.sourceId)) &&
        (directIds.has(a.targetId) || directAnnIds.has(a.targetId))
    );
    if (directNodes.length === 0) continue;

    const subOrigin =
      scopeSubProcessId === sub.id ? { x: 80, y: 80 } : { x: 42, y: 54 };
    const res = layoutFlatScope(
      directNodes,
      directEdges,
      directAssocs,
      directAnns,
      [],
      childLayouts,
      subOrigin
    );
    childLayouts.set(sub.id, res);
    applyRegionResult(res);
  }

  // If user is currently viewing a specific subProcess drawing cleanly (already laid out above if expanded; handle collapsed-child case too)
  if (scopeSubProcessId) {
    if (!childLayouts.has(scopeSubProcessId)) {
      const directNodes = nodes.filter(
        (n) => n.parentSubProcessId === scopeSubProcessId
      );
      const directIds = new Set(directNodes.map((n) => n.id));
      const directAnns = annotations.filter(
        (a) => a.parentSubProcessId === scopeSubProcessId
      );
      const directAnnIds = new Set(directAnns.map((a) => a.id));
      const directEdges = edges.filter(
        (e) => directIds.has(e.sourceId) && directIds.has(e.targetId)
      );
      const directAssocs = associations.filter(
        (a) =>
          (directIds.has(a.sourceId) || directAnnIds.has(a.sourceId)) &&
          (directIds.has(a.targetId) || directAnnIds.has(a.targetId))
      );
      if (directNodes.length > 0) {
        const res = layoutFlatScope(
          directNodes,
          directEdges,
          directAssocs,
          directAnns,
          [],
          childLayouts,
          { x: 80, y: 80 }
        );
        applyRegionResult(res);
      }
    }

    return {
      ...process,
      nodes,
      edges,
      associations,
      textAnnotations: annotations,
      pools,
    };
  }

  // Root process scope layout
  const rootNodes = nodes.filter((n) => !n.parentSubProcessId);
  const rootNodeIds = new Set(rootNodes.map((n) => n.id));
  const rootAnns = annotations.filter((a) => !a.parentSubProcessId);
  const rootAnnIds = new Set(rootAnns.map((a) => a.id));
  const rootPoolIds = new Set(pools.map((p) => p.id));
  const rootEdges = edges.filter(
    (e) => rootNodeIds.has(e.sourceId) && rootNodeIds.has(e.targetId)
  );
  const rootAssocs = associations.filter(
    (a) =>
      (rootNodeIds.has(a.sourceId) ||
        rootAnnIds.has(a.sourceId) ||
        rootPoolIds.has(a.sourceId)) &&
      (rootNodeIds.has(a.targetId) ||
        rootAnnIds.has(a.targetId) ||
        rootPoolIds.has(a.targetId))
  );

  // Snapshot old top-left positions of expanded root sub-processes before moving them
  const oldExpandedOrigins = new Map<string, { x: number; y: number }>();
  for (const sub of expandedSubs) {
    if (!sub.parentSubProcessId && childLayouts.has(sub.id)) {
      oldExpandedOrigins.set(sub.id, {
        x: childLayouts.get(sub.id)!.bounds.minX - 42,
        y: childLayouts.get(sub.id)!.bounds.minY - 54,
      });
    }
  }

  if (rootNodes.length > 0) {
    const rootRes = layoutFlatScope(
      rootNodes,
      rootEdges,
      rootAssocs,
      rootAnns,
      pools,
      childLayouts,
      { x: 80, y: 80 }
    );
    applyRegionResult(rootRes);
    pools = rootRes.pools;

    // Shift descendants inside expanded root subProcesses so they remain centered cleanly inside their parent box
    for (const [subId, oldOrig] of oldExpandedOrigins.entries()) {
      const newParentPos = rootRes.nodePositions.get(subId);
      if (!newParentPos) continue;
      const dx = newParentPos.x - oldOrig.x;
      const dy = newParentPos.y - oldOrig.y;
      if (dx === 0 && dy === 0) continue;

      const { nodeIds: descNodeIds, annIds: descAnnIds } = collectDescendants(
        subId,
        nodes,
        annotations
      );
      for (const n of nodes) {
        if (descNodeIds.has(n.id)) {
          n.x = Math.round(n.x + dx);
          n.y = Math.round(n.y + dy);
        }
      }
      for (const a of annotations) {
        if (descAnnIds.has(a.id)) {
          a.x = Math.round(a.x + dx);
          a.y = Math.round(a.y + dy);
        }
      }
      for (const e of edges) {
        if (descNodeIds.has(e.sourceId) && descNodeIds.has(e.targetId) && e.waypoints) {
          e.waypoints = e.waypoints.map((wp) => ({
            x: Math.round(wp.x + dx),
            y: Math.round(wp.y + dy),
          }));
        }
      }
      for (const a of associations) {
        if (
          (descNodeIds.has(a.sourceId) || descAnnIds.has(a.sourceId)) &&
          (descNodeIds.has(a.targetId) || descAnnIds.has(a.targetId)) &&
          a.waypoints
        ) {
          a.waypoints = a.waypoints.map((wp) => ({
            x: Math.round(wp.x + dx),
            y: Math.round(wp.y + dy),
          }));
        }
      }
    }
  }

  return {
    ...process,
    pools,
    nodes,
    edges,
    associations,
    textAnnotations: annotations,
  };
}
