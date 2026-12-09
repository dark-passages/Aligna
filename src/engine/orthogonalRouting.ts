import { BpmnNodeType, DiagramPoint } from '../types/model';
import { wrapSvgTextLines } from './svgTextWrap';

export type BpmnShapeKind = 'rect' | 'circle' | 'diamond' | 'cylinder' | 'document';

export interface NodeRect {
  x: number;
  y: number;
  w: number;
  h: number;
  isGateway?: boolean;
  shape?: BpmnShapeKind;
}

export interface OrthogonalSegment {
  index: number;
  p1: DiagramPoint;
  p2: DiagramPoint;
  orientation: 'horizontal' | 'vertical';
  length: number;
}

export function getBpmnShapeKind(type: BpmnNodeType): BpmnShapeKind {
  switch (type) {
    case 'startEvent':
    case 'intermediateCatchEvent':
    case 'intermediateThrowEvent':
    case 'boundaryEvent':
    case 'endEvent':
      return 'circle';
    case 'exclusiveGateway':
    case 'parallelGateway':
    case 'inclusiveGateway':
    case 'eventBasedGateway':
    case 'complexGateway':
      return 'diamond';
    case 'dataObjectReference':
      return 'document';
    case 'dataStoreReference':
      return 'cylinder';
    default:
      return 'rect';
  }
}

function clamp(val: number, min: number, max: number): number {
  if (min > max) return (min + max) / 2;
  return Math.max(min, Math.min(max, val));
}

function roundCoord(val: number): number {
  return Math.round(val * 2) / 2;
}

function pointsEqual(a: DiagramPoint, b: DiagramPoint, eps = 0.75): boolean {
  return Math.abs(a.x - b.x) <= eps && Math.abs(a.y - b.y) <= eps;
}

/**
 * Intersect an axis-aligned ray (horizontal if left/right, vertical if top/bottom)
 * with the true outer boundary outline of a BPMN shape (circle, diamond, rounded rect,
 * folded-corner document, or cylinder).
 */
export function intersectAxisRayWithShape(
  shape: NodeRect,
  side: 'left' | 'right' | 'top' | 'bottom',
  orthoCoord: number
): DiagramPoint {
  const kind: BpmnShapeKind =
    shape.shape || (shape.isGateway ? 'diamond' : 'rect');
  const cx = shape.x + shape.w / 2;
  const cy = shape.y + shape.h / 2;

  if (kind === 'circle') {
    // Matches SVG <circle r={Math.min(w, h) / 2 - 1} />
    const r = Math.max(4, Math.min(shape.w, shape.h) / 2 - 1);
    if (side === 'left' || side === 'right') {
      const y = clamp(orthoCoord, cy - r + 1.5, cy + r - 1.5);
      const dy = y - cy;
      const dx = Math.sqrt(Math.max(0, r * r - dy * dy));
      return {
        x: roundCoord(side === 'left' ? cx - dx : cx + dx),
        y: roundCoord(y),
      };
    } else {
      const x = clamp(orthoCoord, cx - r + 1.5, cx + r - 1.5);
      const dx = x - cx;
      const dy = Math.sqrt(Math.max(0, r * r - dx * dx));
      return {
        x: roundCoord(x),
        y: roundCoord(side === 'top' ? cy - dy : cy + dy),
      };
    }
  }

  if (kind === 'diamond') {
    const hw = Math.max(4, shape.w / 2);
    const hh = Math.max(4, shape.h / 2);
    if (side === 'left' || side === 'right') {
      const y = clamp(orthoCoord, shape.y + 1, shape.y + shape.h - 1);
      const t = Math.min(1, Math.abs(y - cy) / hh);
      const dx = hw * (1 - t);
      return {
        x: roundCoord(side === 'left' ? cx - dx : cx + dx),
        y: roundCoord(y),
      };
    } else {
      const x = clamp(orthoCoord, shape.x + 1, shape.x + shape.w - 1);
      const t = Math.min(1, Math.abs(x - cx) / hw);
      const dy = hh * (1 - t);
      return {
        x: roundCoord(x),
        y: roundCoord(side === 'top' ? cy - dy : cy + dy),
      };
    }
  }

  if (kind === 'document') {
    const fold = Math.min(11, shape.w / 2, shape.h / 2);
    if (side === 'top') {
      const x = clamp(orthoCoord, shape.x + 2, shape.x + shape.w - 2);
      const cutX = shape.x + shape.w - fold;
      const y = x > cutX ? shape.y + (x - cutX) : shape.y;
      return { x: roundCoord(x), y: roundCoord(y) };
    }
    if (side === 'right') {
      const y = clamp(orthoCoord, shape.y + 2, shape.y + shape.h - 2);
      const cutY = shape.y + fold;
      const x = y < cutY ? shape.x + shape.w - (cutY - y) : shape.x + shape.w;
      return { x: roundCoord(x), y: roundCoord(y) };
    }
    if (side === 'left') {
      return {
        x: roundCoord(shape.x),
        y: roundCoord(clamp(orthoCoord, shape.y + 2, shape.y + shape.h - 2)),
      };
    }
    return {
      x: roundCoord(clamp(orthoCoord, shape.x + 2, shape.x + shape.w - 2)),
      y: roundCoord(shape.y + shape.h),
    };
  }

  if (kind === 'cylinder') {
    if (side === 'top') {
      const x = clamp(orthoCoord, shape.x + 2, shape.x + shape.w - 2);
      const rx = Math.max(1, shape.w / 2);
      const u = clamp((x - cx) / rx, -1, 1);
      const y = shape.y + 9 - 6 * Math.sqrt(Math.max(0, 1 - u * u));
      return { x: roundCoord(x), y: roundCoord(y) };
    }
    if (side === 'bottom') {
      const x = clamp(orthoCoord, shape.x + 2, shape.x + shape.w - 2);
      const rx = Math.max(1, shape.w / 2);
      const u = clamp((x - cx) / rx, -1, 1);
      const y = shape.y + shape.h - 7 + 5.2 * Math.sqrt(Math.max(0, 1 - u * u));
      return { x: roundCoord(x), y: roundCoord(y) };
    }
    const y = clamp(orthoCoord, shape.y + 9, shape.y + shape.h - 7);
    return {
      x: roundCoord(side === 'left' ? shape.x : shape.x + shape.w),
      y: roundCoord(y),
    };
  }

  // Rounded rectangle (tasks, callActivity, subProcess)
  const rx = Math.min(8, shape.w / 4, shape.h / 4);
  if (side === 'left' || side === 'right') {
    const y = clamp(orthoCoord, shape.y + 2, shape.y + shape.h - 2);
    let inset = 0;
    const distTop = y - shape.y;
    const distBottom = shape.y + shape.h - y;
    if (distTop < rx) {
      const dy = rx - distTop;
      inset = rx - Math.sqrt(Math.max(0, rx * rx - dy * dy));
    } else if (distBottom < rx) {
      const dy = rx - distBottom;
      inset = rx - Math.sqrt(Math.max(0, rx * rx - dy * dy));
    }
    return {
      x: roundCoord(side === 'left' ? shape.x + inset : shape.x + shape.w - inset),
      y: roundCoord(y),
    };
  } else {
    const x = clamp(orthoCoord, shape.x + 2, shape.x + shape.w - 2);
    let inset = 0;
    const distLeft = x - shape.x;
    const distRight = shape.x + shape.w - x;
    if (distLeft < rx) {
      const dx = rx - distLeft;
      inset = rx - Math.sqrt(Math.max(0, rx * rx - dx * dx));
    } else if (distRight < rx) {
      const dx = rx - distRight;
      inset = rx - Math.sqrt(Math.max(0, rx * rx - dx * dx));
    }
    return {
      x: roundCoord(x),
      y: roundCoord(side === 'top' ? shape.y + inset : shape.y + shape.h - inset),
    };
  }
}

export interface PerimeterShape extends NodeRect {
  cornerRadius?: number;
  chamferCut?: number;
  bottomOffset?: number;
}

/**
 * Intersect a ray originating at the center of `shape` and pointing toward `target`
 * with the true outer borderline of `shape` (circle, diamond, rounded rect / pill,
 * dog-ear document, cylinder, or chamfered rectangle).
 */
export function intersectRayWithShapePerimeter(
  shape: PerimeterShape,
  target: DiagramPoint
): DiagramPoint {
  const cx = shape.x + shape.w / 2;
  const cy = shape.y + shape.h / 2;
  const dx = target.x - cx;
  const dy = target.y - cy;

  if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6) {
    return { x: roundCoord(cx), y: roundCoord(cy) };
  }

  const kind: BpmnShapeKind =
    shape.shape || (shape.isGateway ? 'diamond' : 'rect');

  if (kind === 'circle') {
    const r = Math.max(4, Math.min(shape.w, shape.h) / 2 - 1);
    const len = Math.hypot(dx, dy);
    return {
      x: roundCoord(cx + (dx / len) * r),
      y: roundCoord(cy + (dy / len) * r),
    };
  }

  if (kind === 'diamond') {
    const hw = Math.max(4, shape.w / 2);
    const hh = Math.max(4, shape.h / 2);
    const denom = Math.abs(dx) / hw + Math.abs(dy) / hh;
    const t = denom > 1e-6 ? 1 / denom : 1;
    return {
      x: roundCoord(cx + dx * t),
      y: roundCoord(cy + dy * t),
    };
  }

  const effectiveBottom = shape.bottomOffset ? Math.max(4, shape.h - shape.bottomOffset) : shape.h;
  const boxCenterY = shape.y + effectiveBottom / 2;
  const hw = Math.max(2, shape.w / 2);
  const hh = Math.max(2, effectiveBottom / 2);
  const bDx = target.x - cx;
  const bDy = target.y - boxCenterY;

  if (Math.abs(bDx) < 1e-6 && Math.abs(bDy) < 1e-6) {
    return { x: roundCoord(cx), y: roundCoord(boxCenterY) };
  }

  const txScale = Math.abs(bDx) > 1e-6 ? hw / Math.abs(bDx) : Infinity;
  const tyScale = Math.abs(bDy) > 1e-6 ? hh / Math.abs(bDy) : Infinity;
  const t = Math.min(txScale, tyScale);
  let px = cx + t * bDx;
  let py = boxCenterY + t * bDy;

  if (kind === 'document') {
    const fold = Math.min(11, shape.w / 2, shape.h / 2);
    const cutX = shape.x + shape.w - fold;
    const cutY = shape.y + fold;
    if (px > cutX && py < cutY && px - cutX + (cutY - py) > fold) {
      const denom = bDx - bDy;
      if (Math.abs(denom) > 1e-6) {
        const tc = (cutX - shape.y - (cx - boxCenterY)) / denom;
        if (tc > 0) {
          px = cx + tc * bDx;
          py = boxCenterY + tc * bDy;
        }
      }
    }
    return { x: roundCoord(px), y: roundCoord(py) };
  }

  if (shape.chamferCut && shape.chamferCut > 0) {
    const cut = Math.min(shape.chamferCut, hw, hh);
    if (px - shape.x + (py - shape.y) < cut) {
      const denom = bDx + bDy;
      if (Math.abs(denom) > 1e-6) {
        const tc = (cut - (cx - shape.x) - (boxCenterY - shape.y)) / denom;
        if (tc > 0) {
          px = cx + tc * bDx;
          py = boxCenterY + tc * bDy;
        }
      }
    } else if (shape.x + shape.w - px + (shape.y + shape.h - py) < cut) {
      const denom = bDx + bDy;
      if (Math.abs(denom) > 1e-6) {
        const targetSum = shape.x + shape.w + shape.y + shape.h - cut;
        const tc = (targetSum - cx - boxCenterY) / denom;
        if (tc > 0) {
          px = cx + tc * bDx;
          py = boxCenterY + tc * bDy;
        }
      }
    }
    return { x: roundCoord(px), y: roundCoord(py) };
  }

  if (kind === 'cylinder') {
    const rx = Math.max(1, shape.w / 2);
    if (Math.abs(py - shape.y) < 1) {
      const u = clamp((px - cx) / rx, -1, 1);
      py = shape.y + 9 - 6 * Math.sqrt(Math.max(0, 1 - u * u));
    } else if (Math.abs(py - (shape.y + shape.h)) < 1) {
      const u = clamp((px - cx) / rx, -1, 1);
      py = shape.y + shape.h - 7 + 5.2 * Math.sqrt(Math.max(0, 1 - u * u));
    }
    return { x: roundCoord(px), y: roundCoord(py) };
  }

  const r =
    shape.cornerRadius !== undefined
      ? Math.min(shape.cornerRadius, hw, hh)
      : Math.min(8, shape.w / 4, shape.h / 4);

  if (r > 0.5) {
    const innerHw = hw - r;
    const innerHh = hh - r;
    const absDx = Math.abs(px - cx);
    const absDy = Math.abs(py - boxCenterY);
    if (absDx > innerHw && absDy > innerHh) {
      const kx = cx + (px >= cx ? innerHw : -innerHw);
      const ky = boxCenterY + (py >= boxCenterY ? innerHh : -innerHh);
      const ox = cx - kx;
      const oy = boxCenterY - ky;
      const a = bDx * bDx + bDy * bDy;
      const b = 2 * (ox * bDx + oy * bDy);
      const c = ox * ox + oy * oy - r * r;
      const disc = b * b - 4 * a * c;
      if (disc >= 0 && a > 1e-6) {
        const tc = (-b + Math.sqrt(disc)) / (2 * a);
        if (tc > 0) {
          px = cx + tc * bDx;
          py = boxCenterY + tc * bDy;
        }
      }
    }
  }

  return { x: roundCoord(px), y: roundCoord(py) };
}

function getEdgeSwitchMargin(size: number, kind?: BpmnShapeKind): number {
  if (kind === 'rect') return Math.min(6, size * 0.15);
  return Math.min(8, Math.max(4, size * 0.2));
}

function pickPerpendicularAttachCoord(
  otherEndCoord: number,
  start: number,
  size: number,
  kind?: BpmnShapeKind
): number {
  const inset = kind === 'rect' ? Math.min(14, size * 0.2) : Math.max(6, size * 0.28);
  const min = start + inset;
  const max = start + size - inset;
  if (min <= max && otherEndCoord >= min && otherEndCoord <= max) {
    return Math.round(otherEndCoord);
  }
  return Math.round(start + size / 2);
}

/**
 * Remove duplicate consecutive vertices and merge collinear consecutive segments.
 */
export function simplifyOrthogonalPoints(pts: DiagramPoint[]): DiagramPoint[] {
  if (pts.length <= 2) return pts.map((p) => ({ x: roundCoord(p.x), y: roundCoord(p.y) }));

  const rounded = pts.map((p) => ({ x: roundCoord(p.x), y: roundCoord(p.y) }));
  const deduped: DiagramPoint[] = [rounded[0]];
  for (let i = 1; i < rounded.length; i++) {
    if (!pointsEqual(rounded[i], deduped[deduped.length - 1], 0.5)) {
      deduped.push(rounded[i]);
    }
  }
  if (deduped.length <= 2) return deduped;

  const result: DiagramPoint[] = [deduped[0]];
  for (let i = 1; i < deduped.length - 1; i++) {
    const prev = result[result.length - 1];
    const curr = deduped[i];
    const next = deduped[i + 1];
    const sameX = Math.abs(prev.x - curr.x) <= 0.6 && Math.abs(curr.x - next.x) <= 0.6;
    const sameY = Math.abs(prev.y - curr.y) <= 0.6 && Math.abs(curr.y - next.y) <= 0.6;
    if (sameX || sameY) {
      continue;
    }
    result.push(curr);
  }
  result.push(deduped[deduped.length - 1]);
  return result;
}

/**
 * Ensure every segment between consecutive points is strictly horizontal or vertical.
 * Any diagonal step (e.g. from legacy XML) is split into an orthogonal elbow.
 */
export function ensureOrthogonalPoints(rawPts: DiagramPoint[]): DiagramPoint[] {
  if (rawPts.length < 2) return rawPts;

  const cleaned: DiagramPoint[] = [{ x: roundCoord(rawPts[0].x), y: roundCoord(rawPts[0].y) }];
  for (let i = 1; i < rawPts.length; i++) {
    const prev = cleaned[cleaned.length - 1];
    const curr = { x: roundCoord(rawPts[i].x), y: roundCoord(rawPts[i].y) };
    const dx = curr.x - prev.x;
    const dy = curr.y - prev.y;

    if (Math.abs(dx) <= 1 && Math.abs(dy) <= 1) {
      if (i === rawPts.length - 1 && cleaned.length >= 2) {
        cleaned[cleaned.length - 1] = curr;
      }
      continue;
    }

    if (Math.abs(dx) <= 1.5) {
      cleaned.push({ x: prev.x, y: curr.y });
    } else if (Math.abs(dy) <= 1.5) {
      cleaned.push({ x: curr.x, y: prev.y });
    } else if (Math.abs(dx) >= Math.abs(dy)) {
      cleaned.push({ x: curr.x, y: prev.y });
      cleaned.push(curr);
    } else {
      cleaned.push({ x: prev.x, y: curr.y });
      cleaned.push(curr);
    }
  }

  return simplifyOrthogonalPoints(cleaned);
}

/**
 * Ensure start and end points touch the exact outer boundary outline of non-square
 * objects (e.g. diamond gateway, circle event, dog-ear document, cylinder, rounded rect)
 * without introducing diagonals.
 */
export function snapEndpointsToShapePerimeter(
  pts: DiagramPoint[],
  src: NodeRect,
  tgt: NodeRect
): DiagramPoint[] {
  if (pts.length < 2) return pts;
  const next = pts.map((p) => ({ ...p }));

  // Snap start point onto src perimeter along the direction of pts[0] -> pts[1]
  const p0 = next[0];
  const p1 = next[1];
  const srcMarginX = src.w / 2 + 12;
  const srcMarginY = src.h / 2 + 12;
  const sCx = src.x + src.w / 2;
  const sCy = src.y + src.h / 2;
  if (Math.abs(p0.x - sCx) <= srcMarginX && Math.abs(p0.y - sCy) <= srcMarginY) {
    const isH = Math.abs(p1.y - p0.y) <= Math.abs(p1.x - p0.x);
    if (isH && Math.abs(p1.x - p0.x) > 1 && p0.y >= src.y && p0.y <= src.y + src.h) {
      const side = p1.x >= p0.x ? 'right' : 'left';
      const snapped = intersectAxisRayWithShape(src, side, p0.y);
      next[0] = snapped;
      if (next.length >= 2) {
        next[1] = { x: next[1].x, y: snapped.y };
      }
    } else if (!isH && Math.abs(p1.y - p0.y) > 1 && p0.x >= src.x && p0.x <= src.x + src.w) {
      const side = p1.y >= p0.y ? 'bottom' : 'top';
      const snapped = intersectAxisRayWithShape(src, side, p0.x);
      next[0] = snapped;
      if (next.length >= 2) {
        next[1] = { x: snapped.x, y: next[1].y };
      }
    }
  }

  // Snap end point onto tgt perimeter along the direction of pts[n-2] -> pts[n-1]
  const n = next.length;
  const pPrev = next[n - 2];
  const pLast = next[n - 1];
  const tgtMarginX = tgt.w / 2 + 12;
  const tgtMarginY = tgt.h / 2 + 12;
  const tCx = tgt.x + tgt.w / 2;
  const tCy = tgt.y + tgt.h / 2;
  if (Math.abs(pLast.x - tCx) <= tgtMarginX && Math.abs(pLast.y - tCy) <= tgtMarginY) {
    const isH = Math.abs(pLast.y - pPrev.y) <= Math.abs(pLast.x - pPrev.x);
    if (isH && Math.abs(pLast.x - pPrev.x) > 1 && pLast.y >= tgt.y && pLast.y <= tgt.y + tgt.h) {
      const side = pLast.x >= pPrev.x ? 'left' : 'right';
      const snapped = intersectAxisRayWithShape(tgt, side, pLast.y);
      next[n - 1] = snapped;
      if (n >= 3) {
        next[n - 2] = { x: next[n - 2].x, y: snapped.y };
      } else {
        next[0] = { x: next[0].x, y: snapped.y };
      }
    } else if (!isH && Math.abs(pLast.y - pPrev.y) > 1 && pLast.x >= tgt.x && pLast.x <= tgt.x + tgt.w) {
      const side = pLast.y >= pPrev.y ? 'top' : 'bottom';
      const snapped = intersectAxisRayWithShape(tgt, side, pLast.x);
      next[n - 1] = snapped;
      if (n >= 3) {
        next[n - 2] = { x: snapped.x, y: next[n - 2].y };
      } else {
        next[0] = { x: snapped.x, y: next[0].y };
      }
    }
  }

  return simplifyOrthogonalPoints(next);
}

function segmentIntersectsRectInterior(
  a: DiagramPoint,
  b: DiagramPoint,
  rect: NodeRect,
  pad = 4
): boolean {
  const rx1 = rect.x - pad;
  const ry1 = rect.y - pad;
  const rx2 = rect.x + rect.w + pad;
  const ry2 = rect.y + rect.h + pad;

  const minX = Math.min(a.x, b.x);
  const maxX = Math.max(a.x, b.x);
  const minY = Math.min(a.y, b.y);
  const maxY = Math.max(a.y, b.y);

  if (Math.abs(a.y - b.y) <= 1.2) {
    // Horizontal segment
    const y = (a.y + b.y) / 2;
    return y > ry1 && y < ry2 && maxX > rx1 && minX < rx2;
  }
  if (Math.abs(a.x - b.x) <= 1.2) {
    // Vertical segment
    const x = (a.x + b.x) / 2;
    return x > rx1 && x < rx2 && maxY > ry1 && minY < ry2;
  }
  // Axis bounding fallback
  return maxX > rx1 && minX < rx2 && maxY > ry1 && minY < ry2;
}

function polylineHitsObstacles(
  pts: DiagramPoint[],
  obstacles: NodeRect[],
  src: NodeRect,
  tgt: NodeRect
): boolean {
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    // Skip zero-length
    if (Math.hypot(b.x - a.x, b.y - a.y) < 0.5) continue;

    // Middle interior segments cannot cross src or tgt interiors either
    if (i > 0 && segmentIntersectsRectInterior(a, b, src, 2)) {
      return true;
    }
    if (i < pts.length - 2 && segmentIntersectsRectInterior(a, b, tgt, 2)) {
      return true;
    }
    // Check slightly trimmed segment against src/tgt even on terminal segments
    if (pts.length >= 2) {
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      if (len > 8) {
        const ux = (b.x - a.x) / len;
        const uy = (b.y - a.y) / len;
        const innerA = i === 0 ? { x: a.x + ux * 3, y: a.y + uy * 3 } : a;
        const innerB = i === pts.length - 2 ? { x: b.x - ux * 3, y: b.y - uy * 3 } : b;
        if (segmentIntersectsRectInterior(innerA, innerB, src, -1)) return true;
        if (segmentIntersectsRectInterior(innerA, innerB, tgt, -1)) return true;
      }
    }

    for (const obs of obstacles) {
      if (segmentIntersectsRectInterior(a, b, obs, 4)) {
        return true;
      }
    }
  }
  return false;
}

function polylineTotalLength(pts: DiagramPoint[]): number {
  let len = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    len += Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
  }
  return len;
}

function dedupeSortedCoords(vals: number[], minGap = 6): number[] {
  const sorted = [...vals]
    .filter((v) => Number.isFinite(v))
    .map((v) => Math.round(v))
    .sort((a, b) => a - b);
  const out: number[] = [];
  for (const v of sorted) {
    if (out.length === 0 || v - out[out.length - 1] >= minGap) {
      out.push(v);
    }
  }
  return out;
}

function findObstacleAvoidingGridRoute(
  src: NodeRect,
  tgt: NodeRect,
  obstacles: NodeRect[]
): DiagramPoint[] | null {
  const PAD = 18;
  const sCx = Math.round(src.x + src.w / 2);
  const sCy = Math.round(src.y + src.h / 2);
  const tCx = Math.round(tgt.x + tgt.w / 2);
  const tCy = Math.round(tgt.y + tgt.h / 2);

  const relevantObs = obstacles.filter((o) => {
    const minX = Math.min(src.x, tgt.x) - 180;
    const maxX = Math.max(src.x + src.w, tgt.x + tgt.w) + 180;
    const minY = Math.min(src.y, tgt.y) - 180;
    const maxY = Math.max(src.y + src.h, tgt.y + tgt.h) + 180;
    return o.x + o.w >= minX && o.x <= maxX && o.y + o.h >= minY && o.y <= maxY;
  });

  const rawXs: number[] = [
    src.x - PAD,
    src.x + src.w + PAD,
    tgt.x - PAD,
    tgt.x + tgt.w + PAD,
    sCx,
    tCx,
    Math.round((sCx + tCx) / 2),
  ];
  const rawYs: number[] = [
    src.y - PAD,
    src.y + src.h + PAD,
    tgt.y - PAD,
    tgt.y + tgt.h + PAD,
    sCy,
    tCy,
    Math.round((sCy + tCy) / 2),
  ];

  for (const o of relevantObs) {
    rawXs.push(o.x - PAD, o.x + o.w + PAD);
    rawYs.push(o.y - PAD, o.y + o.h + PAD);
  }

  const xs = dedupeSortedCoords(rawXs, 5);
  const ys = dedupeSortedCoords(rawYs, 5);
  if (xs.length < 2 || ys.length < 2 || xs.length * ys.length > 1600) {
    return null;
  }

  const W = xs.length;
  const H = ys.length;
  const pointFree = (gx: number, gy: number): boolean => {
    const x = xs[gx];
    const y = ys[gy];
    if (x > src.x - 2 && x < src.x + src.w + 2 && y > src.y - 2 && y < src.y + src.h + 2) {
      return false;
    }
    if (x > tgt.x - 2 && x < tgt.x + tgt.w + 2 && y > tgt.y - 2 && y < tgt.y + tgt.h + 2) {
      return false;
    }
    for (const o of relevantObs) {
      if (x > o.x - 4 && x < o.x + o.w + 4 && y > o.y - 4 && y < o.y + o.h + 4) {
        return false;
      }
    }
    return true;
  };

  const segFree = (ax: number, ay: number, bx: number, by: number): boolean => {
    const a = { x: ax, y: ay };
    const b = { x: bx, y: by };
    if (segmentIntersectsRectInterior(a, b, src, 2)) return false;
    if (segmentIntersectsRectInterior(a, b, tgt, 2)) return false;
    for (const o of relevantObs) {
      if (segmentIntersectsRectInterior(a, b, o, 4)) return false;
    }
    return true;
  };

  interface PortCandidate {
    borderPt: DiagramPoint;
    gx: number;
    gy: number;
    dir: number; // 0:R, 1:D, 2:L, 3:U
  }

  const nearestGx = (val: number) => {
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i < W; i++) {
      const d = Math.abs(xs[i] - val);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    return best;
  };
  const nearestGy = (val: number) => {
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i < H; i++) {
      const d = Math.abs(ys[i] - val);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    return best;
  };

  const buildPorts = (shape: NodeRect, outgoing: boolean): PortCandidate[] => {
    const cx = Math.round(shape.x + shape.w / 2);
    const cy = Math.round(shape.y + shape.h / 2);
    const specs: {
      side: 'left' | 'right' | 'top' | 'bottom';
      coord: number;
      outDir: number;
      inDir: number;
    }[] = [
      { side: 'right', coord: cy, outDir: 0, inDir: 2 },
      { side: 'bottom', coord: cx, outDir: 1, inDir: 3 },
      { side: 'left', coord: cy, outDir: 2, inDir: 0 },
      { side: 'top', coord: cx, outDir: 3, inDir: 1 },
    ];
    const ports: PortCandidate[] = [];
    for (const sp of specs) {
      const bp = intersectAxisRayWithShape(shape, sp.side, sp.coord);
      let gx = nearestGx(
        sp.side === 'right'
          ? shape.x + shape.w + PAD
          : sp.side === 'left'
          ? shape.x - PAD
          : bp.x
      );
      let gy = nearestGy(
        sp.side === 'bottom'
          ? shape.y + shape.h + PAD
          : sp.side === 'top'
          ? shape.y - PAD
          : bp.y
      );
      const gridPt = { x: xs[gx], y: ys[gy] };
      // Align grid coordinate onto port axis when clear
      if (sp.side === 'left' || sp.side === 'right') {
        const altGy = nearestGy(bp.y);
        if (Math.abs(ys[altGy] - bp.y) <= 2) gy = altGy;
      } else {
        const altGx = nearestGx(bp.x);
        if (Math.abs(xs[altGx] - bp.x) <= 2) gx = altGx;
      }
      if (!pointFree(gx, gy)) continue;
      // Ensure stub doesn't cross any obstacle
      let hitsObs = false;
      for (const o of relevantObs) {
        if (segmentIntersectsRectInterior(bp, gridPt, o, 3)) {
          hitsObs = true;
          break;
        }
      }
      if (hitsObs) continue;
      ports.push({
        borderPt: bp,
        gx,
        gy,
        dir: outgoing ? sp.outDir : sp.inDir,
      });
    }
    return ports;
  };

  const srcPorts = buildPorts(src, true);
  const tgtPorts = buildPorts(tgt, false);
  if (srcPorts.length === 0 || tgtPorts.length === 0) return null;

  const tgtMap = new Map<number, PortCandidate[]>();
  for (const tp of tgtPorts) {
    const key = tp.gy * W + tp.gx;
    const arr = tgtMap.get(key) || [];
    arr.push(tp);
    tgtMap.set(key, arr);
  }

  // State index: ((gy * W + gx) * 4 + dir)
  const totalStates = W * H * 4;
  const dist = new Float64Array(totalStates).fill(Infinity);
  const parent = new Int32Array(totalStates).fill(-1);
  const portOrigin = new Int32Array(totalStates).fill(-1);
  const visited = new Uint8Array(totalStates);

  // Small binary min-heap
  const heapIdx: number[] = [];
  const heapCost: number[] = [];
  const pushHeap = (idx: number, cost: number) => {
    heapIdx.push(idx);
    heapCost.push(cost);
    let i = heapIdx.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heapCost[p] <= heapCost[i]) break;
      [heapIdx[p], heapIdx[i]] = [heapIdx[i], heapIdx[p]];
      [heapCost[p], heapCost[i]] = [heapCost[i], heapCost[p]];
      i = p;
    }
  };
  const popHeap = (): [number, number] | null => {
    if (heapIdx.length === 0) return null;
    const topIdx = heapIdx[0];
    const topCost = heapCost[0];
    const lastIdx = heapIdx.pop()!;
    const lastCost = heapCost.pop()!;
    if (heapIdx.length > 0) {
      heapIdx[0] = lastIdx;
      heapCost[0] = lastCost;
      let i = 0;
      const len = heapIdx.length;
      while (true) {
        const l = i * 2 + 1;
        const r = i * 2 + 2;
        let sm = i;
        if (l < len && heapCost[l] < heapCost[sm]) sm = l;
        if (r < len && heapCost[r] < heapCost[sm]) sm = r;
        if (sm === i) break;
        [heapIdx[i], heapIdx[sm]] = [heapIdx[sm], heapIdx[i]];
        [heapCost[i], heapCost[sm]] = [heapCost[sm], heapCost[i]];
        i = sm;
      }
    }
    return [topIdx, topCost];
  };

  srcPorts.forEach((sp, pIdx) => {
    const s = (sp.gy * W + sp.gx) * 4 + sp.dir;
    const stubLen = Math.hypot(xs[sp.gx] - sp.borderPt.x, ys[sp.gy] - sp.borderPt.y);
    dist[s] = stubLen;
    portOrigin[s] = pIdx;
    pushHeap(s, stubLen);
  });

  const dirs: [number, number][] = [
    [1, 0],
    [0, 1],
    [-1, 0],
    [0, -1],
  ];

  let bestEndCost = Infinity;
  let bestEndState = -1;
  let bestTgtPort: PortCandidate | null = null;

  while (true) {
    const popped = popHeap();
    if (!popped) break;
    const [u, uCost] = popped;
    if (visited[u]) continue;
    visited[u] = 1;
    if (uCost >= bestEndCost) break;

    const dir = u % 4;
    const cell = (u - dir) / 4;
    const gx = cell % W;
    const gy = (cell - gx) / W;

    const tpList = tgtMap.get(cell);
    if (tpList) {
      for (const tp of tpList) {
        const turnPenalty = tp.dir !== dir ? 10000 : 0;
        const endStub = Math.hypot(tp.borderPt.x - xs[gx], tp.borderPt.y - ys[gy]);
        const total = uCost + turnPenalty + endStub;
        if (total < bestEndCost) {
          bestEndCost = total;
          bestEndState = u;
          bestTgtPort = tp;
        }
      }
    }

    for (let nd = 0; nd < 4; nd++) {
      // Disallow immediate 180 U-turn
      if ((nd + 2) % 4 === dir) continue;
      const ngx = gx + dirs[nd][0];
      const ngy = gy + dirs[nd][1];
      if (ngx < 0 || ngx >= W || ngy < 0 || ngy >= H) continue;
      if (!pointFree(ngx, ngy)) continue;
      if (!segFree(xs[gx], ys[gy], xs[ngx], ys[ngy])) continue;

      const stepLen = Math.abs(xs[ngx] - xs[gx]) + Math.abs(ys[ngy] - ys[gy]);
      const bendPenalty = nd !== dir ? 10000 : 0;
      const v = (ngy * W + ngx) * 4 + nd;
      const nextCost = uCost + bendPenalty + stepLen;
      if (nextCost < dist[v]) {
        dist[v] = nextCost;
        parent[v] = u;
        portOrigin[v] = portOrigin[u];
        pushHeap(v, nextCost);
      }
    }
  }

  if (bestEndState === -1 || !bestTgtPort) return null;

  const gridPath: DiagramPoint[] = [];
  let cur = bestEndState;
  let originIdx = portOrigin[bestEndState];
  while (cur !== -1) {
    const dir = cur % 4;
    const cell = (cur - dir) / 4;
    const gx = cell % W;
    const gy = (cell - gx) / W;
    gridPath.push({ x: xs[gx], y: ys[gy] });
    if (parent[cur] === -1) {
      originIdx = portOrigin[cur];
    }
    cur = parent[cur];
  }
  gridPath.reverse();
  const srcPort = srcPorts[originIdx] || srcPorts[0];
  const full = ensureOrthogonalPoints([
    srcPort.borderPt,
    ...gridPath,
    bestTgtPort.borderPt,
  ]);
  return snapEndpointsToShapePerimeter(full, src, tgt);
}

/**
 * Compute default orthogonal (horizontal + vertical) waypoints between two BPMN shapes,
 * minimizing the number of segments/bends and avoiding obstacle task boxes.
 */
export function computeDefaultOrthogonalWaypoints(
  src: NodeRect,
  tgt: NodeRect,
  obstacles: NodeRect[] = []
): DiagramPoint[] {
  const sCx = Math.round(src.x + src.w / 2);
  const sCy = Math.round(src.y + src.h / 2);
  const tCx = Math.round(tgt.x + tgt.w / 2);
  const tCy = Math.round(tgt.y + tgt.h / 2);

  const gapR = tgt.x - (src.x + src.w);
  const gapL = src.x - (tgt.x + tgt.w);
  const gapB = tgt.y - (src.y + src.h);
  const gapT = src.y - (tgt.y + tgt.h);

  const srcKind: BpmnShapeKind = src.shape || (src.isGateway ? 'diamond' : 'rect');
  const tgtKind: BpmnShapeKind = tgt.shape || (tgt.isGateway ? 'diamond' : 'rect');

  const acceptIfClean = (pts: DiagramPoint[]): DiagramPoint[] | null => {
    const clean = snapEndpointsToShapePerimeter(simplifyOrthogonalPoints(pts), src, tgt);
    if (clean.length < 2) return null;
    if (polylineHitsObstacles(clean, obstacles, src, tgt)) return null;
    return clean;
  };

  // 1) Try 0-bend straight horizontal line if vertical bands overlap
  if (gapR >= 4 || gapL >= 4) {
    const mSrc = getEdgeSwitchMargin(src.h, srcKind);
    const mTgt = getEdgeSwitchMargin(tgt.h, tgtKind);
    const minY = Math.max(src.y + mSrc, tgt.y + mTgt);
    const maxY = Math.min(src.y + src.h - mSrc, tgt.y + tgt.h - mTgt);
    if (minY <= maxY) {
      const avgY = Math.round(clamp((sCy + tCy) / 2, minY, maxY));
      const candidateYs = Array.from(
        new Set([
          Math.round(clamp(sCy, minY, maxY)),
          Math.round(clamp(tCy, minY, maxY)),
          avgY,
        ])
      );
      for (const y of candidateYs) {
        const sSide = gapR >= 4 ? 'right' : 'left';
        const tSide = gapR >= 4 ? 'left' : 'right';
        const sPt = intersectAxisRayWithShape(src, sSide, y);
        const tPt = intersectAxisRayWithShape(tgt, tSide, y);
        if (Math.abs(sPt.y - tPt.y) <= 1.5) {
          const hit = acceptIfClean([sPt, { x: tPt.x, y: sPt.y }]);
          if (hit) return hit;
        }
      }
    }
  }

  // 2) Try 0-bend straight vertical line if horizontal bands overlap
  if (gapB >= 4 || gapT >= 4) {
    const mSrc = getEdgeSwitchMargin(src.w, srcKind);
    const mTgt = getEdgeSwitchMargin(tgt.w, tgtKind);
    const minX = Math.max(src.x + mSrc, tgt.x + mTgt);
    const maxX = Math.min(src.x + src.w - mSrc, tgt.x + tgt.w - mTgt);
    if (minX <= maxX) {
      const avgX = Math.round(clamp((sCx + tCx) / 2, minX, maxX));
      const candidateXs = Array.from(
        new Set([
          Math.round(clamp(sCx, minX, maxX)),
          Math.round(clamp(tCx, minX, maxX)),
          avgX,
        ])
      );
      for (const x of candidateXs) {
        const sSide = gapB >= 4 ? 'bottom' : 'top';
        const tSide = gapB >= 4 ? 'top' : 'bottom';
        const sPt = intersectAxisRayWithShape(src, sSide, x);
        const tPt = intersectAxisRayWithShape(tgt, tSide, x);
        if (Math.abs(sPt.x - tPt.x) <= 1.5) {
          const hit = acceptIfClean([sPt, { x: sPt.x, y: tPt.y }]);
          if (hit) return hit;
        }
      }
    }
  }

  // 3) Try 1-bend L-shape candidates whenever corner lies outside both node boxes
  const lCandidates: DiagramPoint[][] = [];
  const horizToVertCornerX = tCx;
  const horizToVertCornerY = sCy;
  const srcOutSide: 'left' | 'right' = horizToVertCornerX >= sCx ? 'right' : 'left';
  const tgtInSideV: 'top' | 'bottom' = horizToVertCornerY <= tCy ? 'top' : 'bottom';
  if (
    (srcOutSide === 'right' ? horizToVertCornerX > src.x + src.w + 8 : horizToVertCornerX < src.x - 8) &&
    (tgtInSideV === 'top' ? horizToVertCornerY < tgt.y - 8 : horizToVertCornerY > tgt.y + tgt.h + 8)
  ) {
    const sPt = intersectAxisRayWithShape(src, srcOutSide, sCy);
    const tPt = intersectAxisRayWithShape(tgt, tgtInSideV, tCx);
    lCandidates.push([sPt, { x: tPt.x, y: sPt.y }, tPt]);
  }

  const vertToHorizCornerX = sCx;
  const vertToHorizCornerY = tCy;
  const srcOutSideV: 'top' | 'bottom' = vertToHorizCornerY >= sCy ? 'bottom' : 'top';
  const tgtInSideH: 'left' | 'right' = vertToHorizCornerX <= tCx ? 'left' : 'right';
  if (
    (srcOutSideV === 'bottom' ? vertToHorizCornerY > src.y + src.h + 8 : vertToHorizCornerY < src.y - 8) &&
    (tgtInSideH === 'left' ? vertToHorizCornerX < tgt.x - 8 : vertToHorizCornerX > tgt.x + tgt.w + 8)
  ) {
    const sPt = intersectAxisRayWithShape(src, srcOutSideV, sCx);
    const tPt = intersectAxisRayWithShape(tgt, tgtInSideH, tCy);
    lCandidates.push([sPt, { x: sPt.x, y: tPt.y }, tPt]);
  }

  const validLCandidates = lCandidates
    .map(acceptIfClean)
    .filter((p): p is DiagramPoint[] => Boolean(p));
  if (validLCandidates.length > 0) {
    // Prefer gateway exit convention if source is a gateway, else shortest L-shape
    validLCandidates.sort((a, b) => polylineTotalLength(a) - polylineTotalLength(b));
    return validLCandidates[0];
  }

  // 4) Try 2-bend Z-shape candidates (L->R, R->L, T->B, B->T)
  const dx = tCx - sCx;
  const dy = tCy - sCy;
  const preferVertical =
    (gapR < 16 && gapL < 16 && (gapB >= 10 || gapT >= 10)) ||
    ((gapB >= 24 || gapT >= 24) && Math.abs(dy) > Math.abs(dx) * 1.25);

  const zCandidates: DiagramPoint[][] = [];
  if (gapB >= 10) {
    const sPt = intersectAxisRayWithShape(src, 'bottom', sCx);
    const tPt = intersectAxisRayWithShape(tgt, 'top', tCx);
    const midY = Math.round((sPt.y + tPt.y) / 2);
    zCandidates.push([sPt, { x: sPt.x, y: midY }, { x: tPt.x, y: midY }, tPt]);
  }
  if (gapT >= 10) {
    const sPt = intersectAxisRayWithShape(src, 'top', sCx);
    const tPt = intersectAxisRayWithShape(tgt, 'bottom', tCx);
    const midY = Math.round((sPt.y + tPt.y) / 2);
    zCandidates.push([sPt, { x: sPt.x, y: midY }, { x: tPt.x, y: midY }, tPt]);
  }
  if (gapR >= 10) {
    const sPt = intersectAxisRayWithShape(src, 'right', sCy);
    const tPt = intersectAxisRayWithShape(tgt, 'left', tCy);
    const midX = Math.round((sPt.x + tPt.x) / 2);
    zCandidates.push([sPt, { x: midX, y: sPt.y }, { x: midX, y: tPt.y }, tPt]);
  }
  if (gapL >= 10) {
    const sPt = intersectAxisRayWithShape(src, 'left', sCy);
    const tPt = intersectAxisRayWithShape(tgt, 'right', tCy);
    const midX = Math.round((sPt.x + tPt.x) / 2);
    zCandidates.push([sPt, { x: midX, y: sPt.y }, { x: midX, y: tPt.y }, tPt]);
  }

  // Reorder Z candidates matching preferVertical first
  const orderedZ = preferVertical
    ? zCandidates
    : [
        ...zCandidates.filter((c) => Math.abs(c[1].x - c[2].x) <= 1),
        ...zCandidates.filter((c) => Math.abs(c[1].x - c[2].x) > 1),
      ];
  for (const cand of orderedZ) {
    const hit = acceptIfClean(cand);
    if (hit) return hit;
  }

  // 5) Obstacle-avoiding minimal-bend grid A* / Dijkstra
  const routed = findObstacleAvoidingGridRoute(src, tgt, obstacles);
  if (routed && routed.length >= 2) {
    return routed;
  }

  // Fallback geometric route if grid fails (e.g. heavily overlapping boxes)
  if (gapB >= 2) {
    const startPt = intersectAxisRayWithShape(src, 'bottom', sCx);
    const endPt = intersectAxisRayWithShape(tgt, 'top', tCx);
    const midY = Math.round((startPt.y + endPt.y) / 2);
    return simplifyOrthogonalPoints([
      startPt,
      { x: startPt.x, y: midY },
      { x: endPt.x, y: midY },
      endPt,
    ]);
  }
  if (gapT >= 2) {
    const startPt = intersectAxisRayWithShape(src, 'top', sCx);
    const endPt = intersectAxisRayWithShape(tgt, 'bottom', tCx);
    const midY = Math.round((startPt.y + endPt.y) / 2);
    return simplifyOrthogonalPoints([
      startPt,
      { x: startPt.x, y: midY },
      { x: endPt.x, y: midY },
      endPt,
    ]);
  }

  const startPt = intersectAxisRayWithShape(src, 'right', sCy);
  const endPt = intersectAxisRayWithShape(tgt, 'top', tCx);
  const outX = Math.round(Math.max(src.x + src.w, tgt.x + tgt.w) + 28);
  const outY = Math.round(Math.max(14, Math.min(src.y, tgt.y) - 28));
  return simplifyOrthogonalPoints([
    startPt,
    { x: outX, y: startPt.y },
    { x: outX, y: outY },
    { x: endPt.x, y: outY },
    endPt,
  ]);
}

export function isOrthogonalPolyline(pts: DiagramPoint[], tol = 2): boolean {
  if (pts.length < 2) return true;
  for (let i = 0; i < pts.length - 1; i++) {
    const dx = Math.abs(pts[i + 1].x - pts[i].x);
    const dy = Math.abs(pts[i + 1].y - pts[i].y);
    if (dx > tol && dy > tol) return false;
  }
  return true;
}

export function movePolylineJoint(
  basePts: DiagramPoint[],
  jointIdx: number,
  pos: DiagramPoint,
  src: PerimeterShape,
  tgt: PerimeterShape,
  srcIsAnn = false,
  tgtIsAnn = false
): DiagramPoint[] {
  if (jointIdx <= 0 || jointIdx >= basePts.length - 1) return basePts;
  const next = basePts.map((p) => ({ ...p }));
  next[jointIdx] = { x: roundCoord(pos.x), y: roundCoord(pos.y) };
  if (jointIdx === 1) {
    if (srcIsAnn) {
      const cx = src.x + src.w / 2;
      next[0] = {
        x: roundCoord(cx < next[1].x ? src.x + src.w : src.x),
        y: roundCoord(src.y + src.h / 2),
      };
    } else {
      next[0] = intersectRayWithShapePerimeter(src, next[1]);
    }
  }
  const lastIdx = next.length - 1;
  if (jointIdx === lastIdx - 1) {
    if (tgtIsAnn) {
      const cx = tgt.x + tgt.w / 2;
      next[lastIdx] = {
        x: roundCoord(cx < next[lastIdx - 1].x ? tgt.x + tgt.w : tgt.x),
        y: roundCoord(tgt.y + tgt.h / 2),
      };
    } else {
      next[lastIdx] = intersectRayWithShapePerimeter(tgt, next[lastIdx - 1]);
    }
  }
  return next;
}

export function getEdgeOrthogonalPoints(
  waypoints: DiagramPoint[] | undefined,
  src: NodeRect,
  tgt: NodeRect,
  obstacles: NodeRect[] = []
): DiagramPoint[] {
  if (waypoints && waypoints.length >= 2) {
    const ortho = ensureOrthogonalPoints(waypoints);
    return snapEndpointsToShapePerimeter(ortho, src, tgt);
  }
  return computeDefaultOrthogonalWaypoints(src, tgt, obstacles);
}

/**
 * Rebase an existing polyline route when its source and/or target node moves or resizes,
 * keeping all interior corners and line shape intact rather than resetting the route.
 */
export function rebaseOrthogonalWaypointsForMove(
  basePts: DiagramPoint[],
  srcRect: NodeRect,
  tgtRect: NodeRect,
  srcMoved: boolean,
  tgtMoved: boolean,
  srcDelta?: DiagramPoint,
  tgtDelta?: DiagramPoint
): DiagramPoint[] {
  if (basePts.length < 2) {
    return computeDefaultOrthogonalWaypoints(srcRect, tgtRect);
  }

  // Both endpoints moved by the exact same delta (e.g. multi-select drag): translate entire path
  if (
    srcMoved &&
    tgtMoved &&
    srcDelta &&
    tgtDelta &&
    Math.abs(srcDelta.x - tgtDelta.x) <= 0.5 &&
    Math.abs(srcDelta.y - tgtDelta.y) <= 0.5
  ) {
    return basePts.map((p) => ({
      x: roundCoord(p.x + srcDelta.x),
      y: roundCoord(p.y + srcDelta.y),
    }));
  }

  let pts = isOrthogonalPolyline(basePts)
    ? basePts.map((p) => ({ ...p }))
    : ensureOrthogonalPoints(basePts);

  // Handle single straight segment (2 points) moved at one end: preserve exit/entry direction
  if (pts.length === 2) {
    const p0 = pts[0];
    const p1 = pts[1];
    const isHoriz = Math.abs(p1.y - p0.y) <= Math.abs(p1.x - p0.x);

    if (srcMoved && !tgtMoved) {
      const sd = srcDelta || { x: 0, y: 0 };
      if (isHoriz) {
        const sSide = p1.x >= p0.x ? 'right' : 'left';
        const desiredY = clamp(p0.y + sd.y, srcRect.y + 4, srcRect.y + srcRect.h - 4);
        const newP0 = intersectAxisRayWithShape(srcRect, sSide, desiredY);
        if (Math.abs(newP0.y - p1.y) <= 1.5) {
          return simplifyOrthogonalPoints([newP0, { x: p1.x, y: newP0.y }]);
        }
        const midX = Math.round((newP0.x + p1.x) / 2);
        return simplifyOrthogonalPoints([
          newP0,
          { x: midX, y: newP0.y },
          { x: midX, y: p1.y },
          p1,
        ]);
      } else {
        const sSide = p1.y >= p0.y ? 'bottom' : 'top';
        const desiredX = clamp(p0.x + sd.x, srcRect.x + 4, srcRect.x + srcRect.w - 4);
        const newP0 = intersectAxisRayWithShape(srcRect, sSide, desiredX);
        if (Math.abs(newP0.x - p1.x) <= 1.5) {
          return simplifyOrthogonalPoints([newP0, { x: newP0.x, y: p1.y }]);
        }
        const midY = Math.round((newP0.y + p1.y) / 2);
        return simplifyOrthogonalPoints([
          newP0,
          { x: newP0.x, y: midY },
          { x: p1.x, y: midY },
          p1,
        ]);
      }
    }

    if (tgtMoved && !srcMoved) {
      const td = tgtDelta || { x: 0, y: 0 };
      if (isHoriz) {
        const tSide = p1.x >= p0.x ? 'left' : 'right';
        const desiredY = clamp(p1.y + td.y, tgtRect.y + 4, tgtRect.y + tgtRect.h - 4);
        const newP1 = intersectAxisRayWithShape(tgtRect, tSide, desiredY);
        if (Math.abs(p0.y - newP1.y) <= 1.5) {
          return simplifyOrthogonalPoints([{ x: p0.x, y: newP1.y }, newP1]);
        }
        const midX = Math.round((p0.x + newP1.x) / 2);
        return simplifyOrthogonalPoints([
          p0,
          { x: midX, y: p0.y },
          { x: midX, y: newP1.y },
          newP1,
        ]);
      } else {
        const tSide = p1.y >= p0.y ? 'top' : 'bottom';
        const desiredX = clamp(p1.x + td.x, tgtRect.x + 4, tgtRect.x + tgtRect.w - 4);
        const newP1 = intersectAxisRayWithShape(tgtRect, tSide, desiredX);
        if (Math.abs(p0.x - newP1.x) <= 1.5) {
          return simplifyOrthogonalPoints([{ x: newP1.x, y: p0.y }, newP1]);
        }
        const midY = Math.round((p0.y + newP1.y) / 2);
        return simplifyOrthogonalPoints([
          p0,
          { x: p0.x, y: midY },
          { x: newP1.x, y: midY },
          newP1,
        ]);
      }
    }
  }

  // Multi-point route (n >= 3): keep p1..p_{n-2} (corners) intact and adjust only connected terminal segment!
  if (srcMoved) {
    const p0 = pts[0];
    const p1 = pts[1];
    const sd = srcDelta || { x: 0, y: 0 };
    const firstHoriz = Math.abs(p1.y - p0.y) <= Math.abs(p1.x - p0.x);
    if (firstHoriz) {
      const desiredY = clamp(p0.y + sd.y, srcRect.y + 4, srcRect.y + srcRect.h - 4);
      const sSide: 'left' | 'right' =
        p1.x >= srcRect.x + srcRect.w - 2
          ? 'right'
          : p1.x <= srcRect.x + 2
          ? 'left'
          : p1.x >= p0.x
          ? 'right'
          : 'left';
      const newP0 = intersectAxisRayWithShape(srcRect, sSide, desiredY);
      pts[0] = newP0;
      pts[1] = { x: p1.x, y: newP0.y };
    } else {
      const desiredX = clamp(p0.x + sd.x, srcRect.x + 4, srcRect.x + srcRect.w - 4);
      const sSide: 'top' | 'bottom' =
        p1.y >= srcRect.y + srcRect.h - 2
          ? 'bottom'
          : p1.y <= srcRect.y + 2
          ? 'top'
          : p1.y >= p0.y
          ? 'bottom'
          : 'top';
      const newP0 = intersectAxisRayWithShape(srcRect, sSide, desiredX);
      pts[0] = newP0;
      pts[1] = { x: newP0.x, y: p1.y };
    }
  }

  if (tgtMoved) {
    const n = pts.length;
    const pPrev = pts[n - 2];
    const pLast = pts[n - 1];
    const td = tgtDelta || { x: 0, y: 0 };
    const lastHoriz = Math.abs(pLast.y - pPrev.y) <= Math.abs(pLast.x - pPrev.x);
    if (lastHoriz) {
      const desiredY = clamp(pLast.y + td.y, tgtRect.y + 4, tgtRect.y + tgtRect.h - 4);
      const tSide: 'left' | 'right' =
        pPrev.x <= tgtRect.x + 2
          ? 'left'
          : pPrev.x >= tgtRect.x + tgtRect.w - 2
          ? 'right'
          : pLast.x >= pPrev.x
          ? 'left'
          : 'right';
      const newPLast = intersectAxisRayWithShape(tgtRect, tSide, desiredY);
      pts[n - 1] = newPLast;
      pts[n - 2] = { x: pPrev.x, y: newPLast.y };
    } else {
      const desiredX = clamp(pLast.x + td.x, tgtRect.x + 4, tgtRect.x + tgtRect.w - 4);
      const tSide: 'top' | 'bottom' =
        pPrev.y <= tgtRect.y + 2
          ? 'top'
          : pPrev.y >= tgtRect.y + tgtRect.h - 2
          ? 'bottom'
          : pLast.y >= pPrev.y
          ? 'top'
          : 'bottom';
      const newPLast = intersectAxisRayWithShape(tgtRect, tSide, desiredX);
      pts[n - 1] = newPLast;
      pts[n - 2] = { x: newPLast.x, y: pPrev.y };
    }
  }

  return ensureOrthogonalPoints(pts);
}

export function getEdgeSegments(pts: DiagramPoint[]): OrthogonalSegment[] {
  const segs: OrthogonalSegment[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const dx = Math.abs(p2.x - p1.x);
    const dy = Math.abs(p2.y - p1.y);
    const orientation: 'horizontal' | 'vertical' = dx >= dy ? 'horizontal' : 'vertical';
    const length = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    if (length >= 0.5) {
      segs.push({ index: i, p1, p2, orientation, length });
    }
  }
  return segs;
}

/**
 * Render an orthogonal polyline SVG path with rounded quadratic corners between
 * horizontal and vertical segments.
 */
export function buildRoundedOrthogonalPath(
  pts: DiagramPoint[],
  maxRadius = 10
): string {
  if (pts.length === 0) return '';
  if (pts.length === 1) return `M ${pts[0].x} ${pts[0].y}`;
  if (pts.length === 2) {
    return `M ${pts[0].x} ${pts[0].y} L ${pts[1].x} ${pts[1].y}`;
  }

  const parts: string[] = [`M ${pts[0].x} ${pts[0].y}`];
  for (let i = 1; i < pts.length - 1; i++) {
    const prev = pts[i - 1];
    const curr = pts[i];
    const next = pts[i + 1];

    const d1x = curr.x - prev.x;
    const d1y = curr.y - prev.y;
    const len1 = Math.hypot(d1x, d1y);

    const d2x = next.x - curr.x;
    const d2y = next.y - curr.y;
    const len2 = Math.hypot(d2x, d2y);

    if (len1 < 0.5 || len2 < 0.5) {
      parts.push(`L ${curr.x} ${curr.y}`);
      continue;
    }

    const u1x = d1x / len1;
    const u1y = d1y / len1;
    const u2x = d2x / len2;
    const u2y = d2y / len2;

    const isCorner = Math.abs(u1x * u2y - u1y * u2x) > 0.1;
    if (!isCorner) {
      parts.push(`L ${curr.x} ${curr.y}`);
      continue;
    }

    const r = Math.min(maxRadius, len1 / 2, len2 / 2);
    if (r < 1) {
      parts.push(`L ${curr.x} ${curr.y}`);
      continue;
    }

    const inX = curr.x - u1x * r;
    const inY = curr.y - u1y * r;
    const outX = curr.x + u2x * r;
    const outY = curr.y + u2y * r;
    parts.push(`L ${inX} ${inY} Q ${curr.x} ${curr.y} ${outX} ${outY}`);
  }

  const last = pts[pts.length - 1];
  parts.push(`L ${last.x} ${last.y}`);
  return parts.join(' ');
}

/**
 * Drag a horizontal (up/down) or vertical (left/right) segment while maintaining
 * strict orthogonality, true non-square perimeter attachment, and automatic
 * closest-side switching (+ new perpendicular segment) when dragged past an object edge.
 */
export function dragOrthogonalSegment(
  basePts: DiagramPoint[],
  segIdx: number,
  orientation: 'horizontal' | 'vertical',
  targetCoord: number,
  src: NodeRect,
  tgt: NodeRect
): DiagramPoint[] {
  const n = basePts.length;
  if (n < 2 || segIdx < 0 || segIdx >= n - 1) return basePts;

  const coord = Math.round(Math.max(12, targetCoord));
  const pA = basePts[segIdx];
  const pB = basePts[segIdx + 1];

  const srcKind: BpmnShapeKind = src.shape || (src.isGateway ? 'diamond' : 'rect');
  const tgtKind: BpmnShapeKind = tgt.shape || (tgt.isGateway ? 'diamond' : 'rect');

  // Interior segment: move shared vertices perpendicularly
  if (segIdx > 0 && segIdx < n - 2) {
    const next = basePts.map((p) => ({ ...p }));
    if (orientation === 'horizontal') {
      next[segIdx] = { x: pA.x, y: coord };
      next[segIdx + 1] = { x: pB.x, y: coord };
    } else {
      next[segIdx] = { x: coord, y: pA.y };
      next[segIdx + 1] = { x: coord, y: pB.y };
    }
    return next;
  }

  // Single straight segment between source and target (n === 2)
  if (n === 2) {
    if (orientation === 'horizontal') {
      const mSrc = getEdgeSwitchMargin(src.h, srcKind);
      const mTgt = getEdgeSwitchMargin(tgt.h, tgtKind);
      const srcInY = coord >= src.y + mSrc && coord <= src.y + src.h - mSrc;
      const tgtInY = coord >= tgt.y + mTgt && coord <= tgt.y + tgt.h - mTgt;

      const sCx = src.x + src.w / 2;
      const tCx = tgt.x + tgt.w / 2;
      const startPrefix: DiagramPoint[] = srcInY
        ? [intersectAxisRayWithShape(src, pB.x >= sCx ? 'right' : 'left', coord)]
        : (() => {
            const side = coord < src.y + mSrc ? 'top' : 'bottom';
            const ax = pickPerpendicularAttachCoord(pB.x, src.x, src.w, srcKind);
            const sPt = intersectAxisRayWithShape(src, side, ax);
            return [sPt, { x: sPt.x, y: coord }];
          })();

      const endSuffix: DiagramPoint[] = tgtInY
        ? [intersectAxisRayWithShape(tgt, pA.x <= tCx ? 'left' : 'right', coord)]
        : (() => {
            const side = coord < tgt.y + mTgt ? 'top' : 'bottom';
            const ax = pickPerpendicularAttachCoord(pA.x, tgt.x, tgt.w, tgtKind);
            const tPt = intersectAxisRayWithShape(tgt, side, ax);
            return [{ x: tPt.x, y: coord }, tPt];
          })();

      return [...startPrefix, ...endSuffix];
    } else {
      const mSrc = getEdgeSwitchMargin(src.w, srcKind);
      const mTgt = getEdgeSwitchMargin(tgt.w, tgtKind);
      const srcInX = coord >= src.x + mSrc && coord <= src.x + src.w - mSrc;
      const tgtInX = coord >= tgt.x + mTgt && coord <= tgt.x + tgt.w - mTgt;

      const sCy = src.y + src.h / 2;
      const tCy = tgt.y + tgt.h / 2;
      const startPrefix: DiagramPoint[] = srcInX
        ? [intersectAxisRayWithShape(src, pB.y >= sCy ? 'bottom' : 'top', coord)]
        : (() => {
            const side = coord < src.x + mSrc ? 'left' : 'right';
            const ay = pickPerpendicularAttachCoord(pB.y, src.y, src.h, srcKind);
            const sPt = intersectAxisRayWithShape(src, side, ay);
            return [sPt, { x: coord, y: sPt.y }];
          })();

      const endSuffix: DiagramPoint[] = tgtInX
        ? [intersectAxisRayWithShape(tgt, pA.y <= tCy ? 'top' : 'bottom', coord)]
        : (() => {
            const side = coord < tgt.x + mTgt ? 'left' : 'right';
            const ay = pickPerpendicularAttachCoord(pA.y, tgt.y, tgt.h, tgtKind);
            const tPt = intersectAxisRayWithShape(tgt, side, ay);
            return [{ x: coord, y: tPt.y }, tPt];
          })();

      return [...startPrefix, ...endSuffix];
    }
  }

  // Source-attached first segment (segIdx === 0, n > 2)
  if (segIdx === 0) {
    if (orientation === 'horizontal') {
      const margin = getEdgeSwitchMargin(src.h, srcKind);
      if (coord >= src.y + margin && coord <= src.y + src.h - margin) {
        const sCx = src.x + src.w / 2;
        const side = pB.x > src.x + src.w
          ? 'right'
          : pB.x < src.x
          ? 'left'
          : pA.x >= sCx
          ? 'right'
          : 'left';
        const sPt = intersectAxisRayWithShape(src, side, coord);
        const next = basePts.map((p) => ({ ...p }));
        next[0] = sPt;
        next[1] = { x: pB.x, y: sPt.y };
        return next;
      }
      const closestSide = coord < src.y + margin ? 'top' : 'bottom';
      const ax = pickPerpendicularAttachCoord(pB.x, src.x, src.w, srcKind);
      const sPt = intersectAxisRayWithShape(src, closestSide, ax);
      return [
        sPt,
        { x: sPt.x, y: coord },
        { x: pB.x, y: coord },
        ...basePts.slice(2).map((p) => ({ ...p })),
      ];
    } else {
      const margin = getEdgeSwitchMargin(src.w, srcKind);
      if (coord >= src.x + margin && coord <= src.x + src.w - margin) {
        const sCy = src.y + src.h / 2;
        const side = pB.y > src.y + src.h
          ? 'bottom'
          : pB.y < src.y
          ? 'top'
          : pA.y >= sCy
          ? 'bottom'
          : 'top';
        const sPt = intersectAxisRayWithShape(src, side, coord);
        const next = basePts.map((p) => ({ ...p }));
        next[0] = sPt;
        next[1] = { x: sPt.x, y: pB.y };
        return next;
      }
      const closestSide = coord < src.x + margin ? 'left' : 'right';
      const ay = pickPerpendicularAttachCoord(pB.y, src.y, src.h, srcKind);
      const sPt = intersectAxisRayWithShape(src, closestSide, ay);
      return [
        sPt,
        { x: coord, y: sPt.y },
        { x: coord, y: pB.y },
        ...basePts.slice(2).map((p) => ({ ...p })),
      ];
    }
  }

  // Target-attached last segment (segIdx === n - 2, n > 2)
  if (orientation === 'horizontal') {
    const margin = getEdgeSwitchMargin(tgt.h, tgtKind);
    if (coord >= tgt.y + margin && coord <= tgt.y + tgt.h - margin) {
      const tCx = tgt.x + tgt.w / 2;
      const side = pA.x < tgt.x
        ? 'left'
        : pA.x > tgt.x + tgt.w
        ? 'right'
        : pB.x >= tCx
        ? 'right'
        : 'left';
      const tPt = intersectAxisRayWithShape(tgt, side, coord);
      const next = basePts.map((p) => ({ ...p }));
      next[n - 2] = { x: pA.x, y: tPt.y };
      next[n - 1] = tPt;
      return next;
    }
    const closestSide = coord < tgt.y + margin ? 'top' : 'bottom';
    const ax = pickPerpendicularAttachCoord(pA.x, tgt.x, tgt.w, tgtKind);
    const tPt = intersectAxisRayWithShape(tgt, closestSide, ax);
    return [
      ...basePts.slice(0, n - 2).map((p) => ({ ...p })),
      { x: pA.x, y: coord },
      { x: tPt.x, y: coord },
      tPt,
    ];
  } else {
    const margin = getEdgeSwitchMargin(tgt.w, tgtKind);
    if (coord >= tgt.x + margin && coord <= tgt.x + tgt.w - margin) {
      const tCy = tgt.y + tgt.h / 2;
      const side = pA.y < tgt.y
        ? 'top'
        : pA.y > tgt.y + tgt.h
        ? 'bottom'
        : pB.y >= tCy
        ? 'bottom'
        : 'top';
      const tPt = intersectAxisRayWithShape(tgt, side, coord);
      const next = basePts.map((p) => ({ ...p }));
      next[n - 2] = { x: tPt.x, y: pA.y };
      next[n - 1] = tPt;
      return next;
    }
    const closestSide = coord < tgt.x + margin ? 'left' : 'right';
    const ay = pickPerpendicularAttachCoord(pA.y, tgt.y, tgt.h, tgtKind);
    const tPt = intersectAxisRayWithShape(tgt, closestSide, ay);
    return [
      ...basePts.slice(0, n - 2).map((p) => ({ ...p })),
      { x: coord, y: pA.y },
      { x: coord, y: tPt.y },
      tPt,
    ];
  }
}

export function measureSvgTextWidth(text: string, fontSize = 10): number {
  const scale = fontSize / 10;
  let w = 0;
  for (const ch of text) {
    if (ch === ' ') w += 3.1;
    else if ("ijlI!.,;:'`|()[]{}".includes(ch)) w += 3.3;
    else if ('frt-\\/"'.includes(ch)) w += 4.0;
    else if ('mwWM@%#'.includes(ch)) w += 8.4;
    else if (ch >= 'A' && ch <= 'Z') w += 6.9;
    else w += 5.75;
  }
  return w * scale;
}

export interface EdgeLabelLayout {
  x: number;
  y: number;
  lines: string[];
  boxW: number;
  boxH: number;
  lineHeight: number;
  firstLineY: number;
}

/**
 * Find the point along a polyline at normalized distance fraction t in [0, 1],
 * along with the containing segment's length and orientation.
 */
export function findPolylinePointAtT(
  pts: DiagramPoint[],
  t = 0.5
): {
  point: DiagramPoint;
  segLength: number;
  segOrientation: 'horizontal' | 'vertical';
} {
  if (pts.length === 0) {
    return { point: { x: 0, y: 0 }, segLength: 0, segOrientation: 'horizontal' };
  }
  if (pts.length === 1) {
    return { point: pts[0], segLength: 0, segOrientation: 'horizontal' };
  }

  let total = 0;
  const segLens: number[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const len = Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
    segLens.push(len);
    total += len;
  }
  if (total === 0) {
    return { point: pts[0], segLength: 0, segOrientation: 'horizontal' };
  }

  const clampedT = clamp(Number.isFinite(t) ? t : 0.5, 0.04, 0.96);
  let target = total * clampedT;
  for (let i = 0; i < segLens.length; i++) {
    if (target <= segLens[i] || i === segLens.length - 1) {
      const ratio = segLens[i] > 0 ? target / segLens[i] : 0;
      const p1 = pts[i];
      const p2 = pts[i + 1];
      const segOrientation: 'horizontal' | 'vertical' =
        Math.abs(p2.x - p1.x) >= Math.abs(p2.y - p1.y) ? 'horizontal' : 'vertical';
      return {
        point: {
          x: p1.x + (p2.x - p1.x) * ratio,
          y: p1.y + (p2.y - p1.y) * ratio,
        },
        segLength: segLens[i],
        segOrientation,
      };
    }
    target -= segLens[i];
  }

  return {
    point: pts[Math.floor(pts.length / 2)],
    segLength: total,
    segOrientation: 'horizontal',
  };
}

/**
 * Find the midpoint along a polyline along with the segment containing it.
 */
export function findPolylineMidpointWithSegment(pts: DiagramPoint[]): {
  point: DiagramPoint;
  segLength: number;
  segOrientation: 'horizontal' | 'vertical';
} {
  return findPolylinePointAtT(pts, 0.5);
}

/**
 * Project an arbitrary point onto the closest location along a polyline
 * and return its normalized arc-length fraction in [0.06, 0.94].
 */
export function projectPointToPolylineT(
  pts: DiagramPoint[],
  pt: DiagramPoint
): number {
  if (pts.length < 2) return 0.5;
  let total = 0;
  const segLens: number[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const len = Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
    segLens.push(len);
    total += len;
  }
  if (total <= 1e-6) return 0.5;

  let bestDistSq = Infinity;
  let bestArcDist = total * 0.5;
  let cum = 0;

  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lenSq = dx * dx + dy * dy;
    const u = lenSq > 1e-6 ? clamp(((pt.x - a.x) * dx + (pt.y - a.y) * dy) / lenSq, 0, 1) : 0;
    const px = a.x + dx * u;
    const py = a.y + dy * u;
    const distSq = (pt.x - px) * (pt.x - px) + (pt.y - py) * (pt.y - py);
    if (distSq < bestDistSq) {
      bestDistSq = distSq;
      bestArcDist = cum + segLens[i] * u;
    }
    cum += segLens[i];
  }

  return clamp(Math.round((bestArcDist / total) * 1000) / 1000, 0.06, 0.94);
}

/**
 * Computes multi-line wrapping (narrower on short lines) and exact fitted box
 * dimensions so 100% of the label text is always visible.
 */
export function computeEdgeLabelLayout(
  rawText: string,
  pts: DiagramPoint[],
  labelT = 0.5
): EdgeLabelLayout | null {
  const clean = (rawText || '').trim();
  if (!clean || pts.length < 2) return null;

  const { point, segLength, segOrientation } = findPolylinePointAtT(pts, labelT);
  const directDist = Math.hypot(
    pts[pts.length - 1].x - pts[0].x,
    pts[pts.length - 1].y - pts[0].y
  );

  const effectiveSpan =
    segOrientation === 'horizontal' ? Math.max(segLength, 54) : Math.max(directDist * 0.72, 76);

  const wrapWidthPx =
    effectiveSpan < 140
      ? Math.max(62, Math.min(118, Math.round(effectiveSpan * 0.78)))
      : 148;

  const lines = wrapSvgTextLines(clean, wrapWidthPx, 5.75, 99);
  const lineWidths = lines.map((line) => measureSvgTextWidth(line, 10));
  const maxTextW = Math.max(...lineWidths, 18);

  const lineHeight = 13;
  const padX = 14;
  const padY = 8;
  const boxW = Math.ceil(maxTextW + padX);
  const boxH = lines.length * lineHeight + padY;

  const clampedX = Math.max(boxW / 2 + 4, Math.round(point.x));
  const clampedY = Math.max(boxH / 2 + 4, Math.round(point.y));
  const firstLineY = -((lines.length - 1) * lineHeight) / 2 + 3.5;

  return {
    x: clampedX,
    y: clampedY,
    lines,
    boxW,
    boxH,
    lineHeight,
    firstLineY,
  };
}

export interface CanvasViewportBox {
  scrollLeft: number;
  scrollTop: number;
  clientWidth: number;
  clientHeight: number;
}

/**
 * Keep a floating popup menu strictly inside the visible canvas scroll viewport
 * and flip horizontally if placing it to the right would clip.
 */
export function clampPopupToViewport(
  targetBox: { x: number; y: number; w: number; h: number },
  menuSize: { w: number; h: number },
  viewport: CanvasViewportBox | null
): { left: number; top: number } {
  let preferredLeft = targetBox.x + targetBox.w + 10;
  let preferredTop = Math.max(8, targetBox.y);

  if (!viewport || viewport.clientWidth <= 0 || viewport.clientHeight <= 0) {
    return { left: Math.max(8, preferredLeft), top: preferredTop };
  }

  const visLeft = viewport.scrollLeft + 8;
  const visRight = Math.max(visLeft, viewport.scrollLeft + viewport.clientWidth - menuSize.w - 8);
  const visTop = viewport.scrollTop + 8;
  const visBottom = Math.max(visTop, viewport.scrollTop + viewport.clientHeight - menuSize.h - 8);

  if (preferredLeft > visRight) {
    const flippedLeft = targetBox.x - menuSize.w - 10;
    if (flippedLeft >= visLeft) {
      preferredLeft = flippedLeft;
    }
  }

  return {
    left: Math.round(clamp(preferredLeft, visLeft, visRight)),
    top: Math.round(clamp(preferredTop, visTop, visBottom)),
  };
}

export interface ConnectionPopupAvoidBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

function segmentIntersectsRect(
  a: DiagramPoint,
  b: DiagramPoint,
  rx1: number,
  ry1: number,
  rx2: number,
  ry2: number
): boolean {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  let t0 = 0;
  let t1 = 1;
  const checks: [number, number][] = [
    [-dx, a.x - rx1],
    [dx, rx2 - a.x],
    [-dy, a.y - ry1],
    [dy, ry2 - a.y],
  ];
  for (const [p, q] of checks) {
    if (Math.abs(p) < 1e-8) {
      if (q < 0) return false;
    } else {
      const r = q / p;
      if (p < 0) {
        if (r > t1) return false;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return false;
        if (r < t1) t1 = r;
      }
    }
  }
  return t0 <= t1;
}

/**
 * Place a connection's floating mini-menu close to its midpoint/label while
 * guaranteeing it does not cover endpoint handles, segment/joint grips, labels,
 * or the connection line segments themselves.
 */
export function placeConnectionPopupMenu(
  pts: DiagramPoint[],
  menuSize: { w: number; h: number },
  viewport: CanvasViewportBox | null,
  options?: {
    labelBox?: ConnectionPopupAvoidBox | null;
    gripBoxes?: ConnectionPopupAvoidBox[];
  }
): { left: number; top: number } {
  if (pts.length === 0) return { left: 8, top: 8 };
  const midRes = findPolylinePointAtT(pts, 0.5);
  const labelBox = options?.labelBox ?? null;
  const anchorCenter: DiagramPoint = labelBox
    ? { x: labelBox.x + labelBox.w / 2, y: labelBox.y + labelBox.h / 2 }
    : midRes.point;

  const avoidBoxes: ConnectionPopupAvoidBox[] = [];
  const startPt = pts[0];
  const endPt = pts[pts.length - 1];
  avoidBoxes.push({ x: startPt.x - 10, y: startPt.y - 10, w: 20, h: 20 });
  avoidBoxes.push({ x: endPt.x - 10, y: endPt.y - 10, w: 20, h: 20 });
  for (const g of options?.gripBoxes || []) {
    avoidBoxes.push(g);
  }
  if (labelBox) {
    avoidBoxes.push(labelBox);
  }

  const visLeft = viewport && viewport.clientWidth > 0 ? viewport.scrollLeft + 8 : 8;
  const visRight =
    viewport && viewport.clientWidth > 0
      ? Math.max(visLeft, viewport.scrollLeft + viewport.clientWidth - menuSize.w - 8)
      : Infinity;
  const visTop = viewport && viewport.clientHeight > 0 ? viewport.scrollTop + 8 : 8;
  const visBottom =
    viewport && viewport.clientHeight > 0
      ? Math.max(visTop, viewport.scrollTop + viewport.clientHeight - menuSize.h - 8)
      : Infinity;

  const baseClearX = labelBox ? labelBox.w / 2 + 12 : 16;
  const baseClearY = labelBox ? labelBox.h / 2 + 12 : 16;

  const candidates: { x: number; y: number }[] = [];
  if (midRes.segOrientation === 'horizontal') {
    for (const dY of [baseClearY, baseClearY + 18, baseClearY + 38]) {
      for (const dx of [0, -34, 34, -68, 68]) {
        candidates.push({
          x: anchorCenter.x + dx - menuSize.w / 2,
          y: anchorCenter.y - dY - menuSize.h,
        });
        candidates.push({
          x: anchorCenter.x + dx - menuSize.w / 2,
          y: anchorCenter.y + dY,
        });
      }
    }
    candidates.push(
      { x: anchorCenter.x + baseClearX, y: anchorCenter.y - menuSize.h / 2 },
      { x: anchorCenter.x - baseClearX - menuSize.w, y: anchorCenter.y - menuSize.h / 2 }
    );
  } else {
    for (const dX of [baseClearX, baseClearX + 18, baseClearX + 38]) {
      for (const dy of [0, -32, 32, -64, 64]) {
        candidates.push({
          x: anchorCenter.x + dX,
          y: anchorCenter.y + dy - menuSize.h / 2,
        });
        candidates.push({
          x: anchorCenter.x - dX - menuSize.w,
          y: anchorCenter.y + dy - menuSize.h / 2,
        });
      }
    }
    candidates.push(
      { x: anchorCenter.x - menuSize.w / 2, y: anchorCenter.y - baseClearY - menuSize.h },
      { x: anchorCenter.x - menuSize.w / 2, y: anchorCenter.y + baseClearY }
    );
  }

  candidates.push(
    { x: anchorCenter.x + baseClearX, y: anchorCenter.y - baseClearY - menuSize.h },
    { x: anchorCenter.x - baseClearX - menuSize.w, y: anchorCenter.y - baseClearY - menuSize.h },
    { x: anchorCenter.x + baseClearX, y: anchorCenter.y + baseClearY },
    { x: anchorCenter.x - baseClearX - menuSize.w, y: anchorCenter.y + baseClearY }
  );

  let bestLeft = Math.round(clamp(anchorCenter.x - menuSize.w / 2, visLeft, visRight));
  let bestTop = Math.round(clamp(anchorCenter.y - baseClearY - menuSize.h, visTop, visBottom));
  let bestScore = Infinity;

  candidates.forEach((cand, idx) => {
    const left = Math.round(clamp(cand.x, visLeft, visRight));
    const top = Math.round(clamp(cand.y, visTop, visBottom));
    const mx1 = left - 4;
    const my1 = top - 4;
    const mx2 = left + menuSize.w + 4;
    const my2 = top + menuSize.h + 4;

    let penalty = 0;
    for (const box of avoidBoxes) {
      const bx1 = box.x;
      const by1 = box.y;
      const bx2 = box.x + box.w;
      const by2 = box.y + box.h;
      const ox = Math.min(mx2, bx2) - Math.max(mx1, bx1);
      const oy = Math.min(my2, by2) - Math.max(my1, by1);
      if (ox > 0 && oy > 0) {
        penalty += 1_000_000 + ox * oy * 100;
      }
    }

    for (let i = 0; i < pts.length - 1; i++) {
      if (segmentIntersectsRect(pts[i], pts[i + 1], mx1, my1, mx2, my2)) {
        penalty += 10_000;
        break;
      }
    }

    const cx = left + menuSize.w / 2;
    const cy = top + menuSize.h / 2;
    const dist = Math.hypot(cx - anchorCenter.x, cy - anchorCenter.y);
    const totalScore = penalty + dist + idx * 0.5;
    if (totalScore < bestScore) {
      bestScore = totalScore;
      bestLeft = left;
      bestTop = top;
    }
  });

  return { left: bestLeft, top: bestTop };
}

function distPointToSegment(
  p: DiagramPoint,
  a: DiagramPoint,
  b: DiagramPoint
): number {
  const vx = b.x - a.x;
  const vy = b.y - a.y;
  const lenSq = vx * vx + vy * vy;
  if (lenSq <= 0.0001) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = clamp(((p.x - a.x) * vx + (p.y - a.y) * vy) / lenSq, 0, 1);
  const projX = a.x + t * vx;
  const projY = a.y + t * vy;
  return Math.hypot(p.x - projX, p.y - projY);
}

/**
 * Finds the earliest point along a default sequence flow polyline (from source toward target)
 * where no other edge overlaps within a visual clearance threshold, so the default diagonal slash
 * clearly identifies the specific default line.
 */
export function findNonOverlappingDefaultSlashPos(
  pts: DiagramPoint[],
  otherPolylines: DiagramPoint[][]
): { cx: number; cy: number; ux: number; uy: number } {
  const p0 = pts[0] || { x: 0, y: 0 };
  const p1 = pts[1] || { x: p0.x + 20, y: p0.y };
  const dx0 = p1.x - p0.x;
  const dy0 = p1.y - p0.y;
  const len0 = Math.hypot(dx0, dy0) || 1;
  const fallback = {
    cx: p0.x + (dx0 / len0) * Math.min(14, Math.max(8, len0 * 0.4)),
    cy: p0.y + (dy0 / len0) * Math.min(14, Math.max(8, len0 * 0.4)),
    ux: dx0 / len0,
    uy: dy0 / len0,
  };

  if (pts.length < 2) return fallback;

  const minClearanceToOthers = (pt: DiagramPoint): number => {
    if (otherPolylines.length === 0) return Infinity;
    let best = Infinity;
    for (const poly of otherPolylines) {
      for (let i = 0; i < poly.length - 1; i++) {
        const d = distPointToSegment(pt, poly[i], poly[i + 1]);
        if (d < best) best = d;
      }
    }
    return best;
  };

  let bestCandidate: { cx: number; cy: number; ux: number; uy: number; clearance: number } | null = null;
  const requiredClearance = 10;

  for (let s = 0; s < pts.length - 1; s++) {
    const a = pts[s];
    const b = pts[s + 1];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const segLen = Math.hypot(dx, dy);
    if (segLen < 12) continue;

    const ux = dx / segLen;
    const uy = dy / segLen;
    const startOffset = s === 0 ? 12 : Math.min(12, segLen * 0.28);
    const endLimit = s === pts.length - 2 ? segLen - 20 : segLen - Math.min(10, segLen * 0.22);

    const offsets: number[] = [];
    if (endLimit >= startOffset) {
      for (let d = startOffset; d <= endLimit; d += 6) {
        offsets.push(d);
      }
      if (offsets[offsets.length - 1] !== endLimit && endLimit - offsets[offsets.length - 1] > 3) {
        offsets.push(endLimit);
      }
    } else if (segLen >= 16) {
      const mid = Math.min(segLen / 2, s === pts.length - 2 ? segLen - 12 : segLen - 6);
      if (mid >= 6) offsets.push(mid);
    }

    for (const d of offsets) {
      const cx = a.x + ux * d;
      const cy = a.y + uy * d;
      const clearance = minClearanceToOthers({ x: cx, y: cy });
      if (clearance >= requiredClearance) {
        return { cx, cy, ux, uy };
      }
      if (!bestCandidate || clearance > bestCandidate.clearance) {
        bestCandidate = { cx, cy, ux, uy, clearance };
      }
    }
  }

  return bestCandidate
    ? { cx: bestCandidate.cx, cy: bestCandidate.cy, ux: bestCandidate.ux, uy: bestCandidate.uy }
    : fallback;
}

