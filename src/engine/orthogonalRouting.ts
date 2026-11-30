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

/**
 * Compute default orthogonal (horizontal + vertical) waypoints between two BPMN shapes,
 * supporting Left-to-Right, Right-to-Left, Top-to-Bottom, Bottom-to-Top, and loop-backs.
 */
export function computeDefaultOrthogonalWaypoints(
  src: NodeRect,
  tgt: NodeRect
): DiagramPoint[] {
  const sCx = Math.round(src.x + src.w / 2);
  const sCy = Math.round(src.y + src.h / 2);
  const tCx = Math.round(tgt.x + tgt.w / 2);
  const tCy = Math.round(tgt.y + tgt.h / 2);

  const dx = tCx - sCx;
  const dy = tCy - sCy;

  const gapR = tgt.x - (src.x + src.w);
  const gapL = src.x - (tgt.x + tgt.w);
  const gapB = tgt.y - (src.y + src.h);
  const gapT = src.y - (tgt.y + tgt.h);

  const srcIsGw = src.shape === 'diamond' || src.isGateway;
  const preferVertical =
    (gapR < 16 && gapL < 16 && (gapB >= 10 || gapT >= 10)) ||
    ((gapB >= 24 || gapT >= 24) && Math.abs(dy) > Math.abs(dx) * 1.25);

  if (preferVertical) {
    if (srcIsGw && (gapR >= 16 || gapL >= 16) && Math.abs(dy) >= 44) {
      const startPt = intersectAxisRayWithShape(src, gapB >= 16 ? 'bottom' : 'top', sCx);
      const endPt = intersectAxisRayWithShape(tgt, gapR >= 16 ? 'left' : 'right', tCy);
      return simplifyOrthogonalPoints([
        startPt,
        { x: startPt.x, y: endPt.y },
        endPt,
      ]);
    }

    if (gapB >= 10) {
      const startPt = intersectAxisRayWithShape(src, 'bottom', sCx);
      const endPt = intersectAxisRayWithShape(tgt, 'top', tCx);
      if (Math.abs(startPt.x - endPt.x) <= 2) {
        return [startPt, { x: startPt.x, y: endPt.y }];
      }
      const midY = Math.round((startPt.y + endPt.y) / 2);
      return simplifyOrthogonalPoints([
        startPt,
        { x: startPt.x, y: midY },
        { x: endPt.x, y: midY },
        endPt,
      ]);
    }

    if (gapT >= 10) {
      const startPt = intersectAxisRayWithShape(src, 'top', sCx);
      const endPt = intersectAxisRayWithShape(tgt, 'bottom', tCx);
      if (Math.abs(startPt.x - endPt.x) <= 2) {
        return [startPt, { x: startPt.x, y: endPt.y }];
      }
      const midY = Math.round((startPt.y + endPt.y) / 2);
      return simplifyOrthogonalPoints([
        startPt,
        { x: startPt.x, y: midY },
        { x: endPt.x, y: midY },
        endPt,
      ]);
    }
  }

  // Left-to-Right
  if (gapR >= 10) {
    const startPt = intersectAxisRayWithShape(src, 'right', sCy);
    const endPt = intersectAxisRayWithShape(tgt, 'left', tCy);
    if (Math.abs(startPt.y - endPt.y) <= 2) {
      return [startPt, { x: endPt.x, y: startPt.y }];
    }
    const midX = Math.round((startPt.x + endPt.x) / 2);
    return simplifyOrthogonalPoints([
      startPt,
      { x: midX, y: startPt.y },
      { x: midX, y: endPt.y },
      endPt,
    ]);
  }

  // Right-to-Left
  if (gapL >= 10) {
    const startPt = intersectAxisRayWithShape(src, 'left', sCy);
    const endPt = intersectAxisRayWithShape(tgt, 'right', tCy);
    if (Math.abs(startPt.y - endPt.y) <= 2) {
      return [startPt, { x: endPt.x, y: startPt.y }];
    }
    const midX = Math.round((startPt.x + endPt.x) / 2);
    return simplifyOrthogonalPoints([
      startPt,
      { x: midX, y: startPt.y },
      { x: midX, y: endPt.y },
      endPt,
    ]);
  }

  // Top/Bottom fallback when boxes partially overlap horizontally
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

  // Overlapping / self-loop detour around top-right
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

export function getEdgeOrthogonalPoints(
  waypoints: DiagramPoint[] | undefined,
  src: NodeRect,
  tgt: NodeRect
): DiagramPoint[] {
  if (waypoints && waypoints.length >= 2) {
    const ortho = ensureOrthogonalPoints(waypoints);
    return snapEndpointsToShapePerimeter(ortho, src, tgt);
  }
  return computeDefaultOrthogonalWaypoints(src, tgt);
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
 * Find the midpoint along a polyline along with the segment containing it.
 */
export function findPolylineMidpointWithSegment(pts: DiagramPoint[]): {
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

  let target = total / 2;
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
 * Computes multi-line wrapping (narrower on short lines) and exact fitted box
 * dimensions so 100% of the label text is always visible.
 */
export function computeEdgeLabelLayout(
  rawText: string,
  pts: DiagramPoint[]
): EdgeLabelLayout | null {
  const clean = (rawText || '').trim();
  if (!clean || pts.length < 2) return null;

  const { point, segLength, segOrientation } = findPolylineMidpointWithSegment(pts);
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
