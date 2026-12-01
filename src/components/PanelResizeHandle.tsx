import React from 'react';

interface PanelResizeHandleProps {
  onMouseDown: (e: React.MouseEvent) => void;
  onDoubleClick?: () => void;
  isDragging?: boolean;
  ariaLabel?: string;
  className?: string;
}

export function PanelResizeHandle({
  onMouseDown,
  onDoubleClick,
  isDragging = false,
  ariaLabel = 'Resize panel',
  className = '',
}: PanelResizeHandleProps) {
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={ariaLabel}
      title="Drag to resize panel (double-click to reset)"
      onMouseDown={onMouseDown}
      onDoubleClick={onDoubleClick}
      className={`w-1.5 shrink-0 cursor-col-resize relative group select-none z-20 flex items-center justify-center transition-colors ${
        isDragging ? 'bg-blue-500/30' : 'bg-transparent hover:bg-blue-500/20'
      } ${className}`}
    >
      <div
        className={`w-px h-full transition-colors ${
          isDragging
            ? 'bg-blue-600'
            : 'bg-slate-200 group-hover:bg-blue-400'
        }`}
      />
    </div>
  );
}
