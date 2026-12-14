import React from 'react';
import {
  CornerDownRight,
  Database,
  Folder,
  FolderOpen,
  HelpCircle,
  Workflow,
} from 'lucide-react';

interface IconProps {
  size?: number;
  className?: string;
}

export type ObjectRefKind =
  | 'drd'
  | 'dmn'
  | 'expression'
  | 'bpmn'
  | 'subprocess'
  | 'database'
  | 'unknown';

export interface ObjectRefStyle {
  buttonClass: string;
  badgeClass: string;
  subtextClass: string;
  titleHoverClass: string;
  iconColorClass: string;
}

export const OBJECT_REF_STYLES: Record<ObjectRefKind, ObjectRefStyle> = {
  drd: {
    buttonClass:
      'text-amber-800 bg-amber-50 hover:bg-amber-100 border-amber-200',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
    subtextClass: 'text-amber-700/85',
    titleHoverClass: 'group-hover:text-amber-900',
    iconColorClass: 'text-amber-600',
  },
  dmn: {
    buttonClass: 'text-blue-700 bg-blue-50 hover:bg-blue-100 border-blue-200',
    badgeClass: 'bg-blue-50 text-blue-700 border-blue-200',
    subtextClass: 'text-blue-700/85',
    titleHoverClass: 'group-hover:text-blue-700',
    iconColorClass: 'text-blue-600',
  },
  expression: {
    buttonClass:
      'text-violet-700 bg-violet-50 hover:bg-violet-100 border-violet-200',
    badgeClass: 'bg-violet-50 text-violet-700 border-violet-200',
    subtextClass: 'text-violet-600/85',
    titleHoverClass: 'group-hover:text-violet-700',
    iconColorClass: 'text-violet-600',
  },
  bpmn: {
    buttonClass:
      'text-slate-700 bg-slate-100 hover:bg-slate-200/80 border-slate-300',
    badgeClass: 'bg-slate-100 text-slate-700 border-slate-300',
    subtextClass: 'text-slate-600',
    titleHoverClass: 'group-hover:text-slate-900',
    iconColorClass: 'text-slate-600',
  },
  subprocess: {
    buttonClass:
      'text-slate-700 bg-slate-100 hover:bg-slate-200/80 border-slate-300',
    badgeClass: 'bg-slate-100 text-slate-700 border-slate-300',
    subtextClass: 'text-slate-600',
    titleHoverClass: 'group-hover:text-slate-900',
    iconColorClass: 'text-slate-600',
  },
  database: {
    buttonClass:
      'text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border-emerald-200',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    subtextClass: 'text-emerald-700/85',
    titleHoverClass: 'group-hover:text-emerald-900',
    iconColorClass: 'text-emerald-700',
  },
  unknown: {
    buttonClass:
      'text-slate-600 bg-slate-100 hover:bg-slate-200/80 border-slate-300',
    badgeClass: 'bg-slate-100 text-slate-600 border-slate-300',
    subtextClass: 'text-slate-500',
    titleHoverClass: 'group-hover:text-slate-900',
    iconColorClass: 'text-slate-500',
  },
};

export function DmnTableIcon({ size = 14, className = '' }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 14 14"
      aria-hidden="true"
      className={`shrink-0 ${className}`}
    >
      <rect
        x="1"
        y="1.5"
        width="12"
        height="11"
        rx="1.5"
        fill="#eff6ff"
        stroke="#1d4ed8"
        strokeWidth="1.2"
      />
      <rect x="1" y="1.5" width="12" height="3.5" rx="1" fill="#1d4ed8" />
      <line x1="1.5" y1="8.5" x2="12.5" y2="8.5" stroke="#1d4ed8" strokeWidth="1" />
      <line x1="6.2" y1="5" x2="6.2" y2="12" stroke="#1d4ed8" strokeWidth="1" />
    </svg>
  );
}

export function ExpressionBracesIcon({ size = 14, className = '' }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      aria-hidden="true"
      className={`shrink-0 ${className}`}
    >
      <rect
        x="0.75"
        y="0.75"
        width="14.5"
        height="14.5"
        rx="2.5"
        fill="#f5f3ff"
        stroke="#6d28d9"
        strokeWidth="1.2"
      />
      <text
        x="8"
        y="11.2"
        textAnchor="middle"
        fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
        fontWeight="700"
        fontSize="9.5"
        fill="#5b21b6"
      >
        {'{}'}
      </text>
    </svg>
  );
}

export function DrdFolderIcon({
  size = 14,
  open = false,
  className = '',
}: IconProps & { open?: boolean }) {
  const Icon = open ? FolderOpen : Folder;
  return (
    <Icon
      style={{ width: size, height: size }}
      aria-hidden="true"
      className={`text-amber-600 shrink-0 ${className}`}
    />
  );
}

export function ObjectRefIcon({
  kind,
  size = 14,
  className = '',
  open = false,
}: {
  kind: ObjectRefKind;
  size?: number;
  className?: string;
  open?: boolean;
}) {
  switch (kind) {
    case 'drd':
      return <DrdFolderIcon size={size} open={open} className={className} />;
    case 'dmn':
      return <DmnTableIcon size={size} className={className} />;
    case 'expression':
      return <ExpressionBracesIcon size={size} className={className} />;
    case 'subprocess':
      return (
        <CornerDownRight
          style={{ width: size, height: size }}
          aria-hidden="true"
          className={`text-slate-600 shrink-0 ${className}`}
        />
      );
    case 'bpmn':
      return (
        <Workflow
          style={{ width: size, height: size }}
          aria-hidden="true"
          className={`text-slate-600 shrink-0 ${className}`}
        />
      );
    case 'database':
      return (
        <Database
          style={{ width: size, height: size }}
          aria-hidden="true"
          className={`text-emerald-700 shrink-0 ${className}`}
        />
      );
    case 'unknown':
    default:
      return (
        <HelpCircle
          style={{ width: size, height: size }}
          aria-hidden="true"
          className={`text-slate-500 shrink-0 ${className}`}
        />
      );
  }
}

export function UserTaskIcon({ size = 13, className = '' }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 12 12"
      aria-hidden="true"
      className={`shrink-0 ${className}`}
    >
      <circle cx="6" cy="4" r="2.3" fill="none" stroke="currentColor" strokeWidth="1.25" />
      <path
        d="M 1.5 11 C 1.5 8.5 3.5 7.5 6 7.5 C 8.5 7.5 10.5 8.5 10.5 11"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function ServiceTaskIcon({ size = 13, className = '' }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      aria-hidden="true"
      className={`shrink-0 ${className}`}
    >
      <circle cx="12" cy="12" r="3.2" fill="none" stroke="currentColor" strokeWidth="2.2" />
      <path
        d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.604.852.997 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** SVG <g> glyph used inside BPMN & DRD <svg> canvases so icons match identically */
export function CanvasDecisionGlyph({
  isExpression,
  x = 10,
  y = 10,
}: {
  isExpression: boolean;
  x?: number;
  y?: number;
}) {
  if (isExpression) {
    return (
      <g transform={`translate(${x}, ${y - 1})`}>
        <rect
          width={14}
          height={13}
          rx={2.5}
          fill="#f5f3ff"
          stroke="#6d28d9"
          strokeWidth={1.1}
        />
        <text
          x={7}
          y={9.8}
          textAnchor="middle"
          fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
          fontWeight="700"
          fontSize="8.5"
          fill="#5b21b6"
        >
          {'{}'}
        </text>
      </g>
    );
  }
  return (
    <g transform={`translate(${x}, ${y})`}>
      <rect
        width={13}
        height={11.5}
        rx={1.5}
        fill="#eff6ff"
        stroke="#2563eb"
        strokeWidth={1.1}
      />
      <rect x={0} y={0} width={13} height={3.5} rx={1} fill="#2563eb" />
      <line x1={0.5} y1={7.5} x2={12.5} y2={7.5} stroke="#2563eb" strokeWidth={0.9} />
      <line x1={5.8} y1={3.5} x2={5.8} y2={11} stroke="#2563eb" strokeWidth={0.9} />
    </g>
  );
}
