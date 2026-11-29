import { useState } from 'react';
import { Palette } from 'lucide-react';
import { OBJECT_COLOR_PRESETS } from '../engine/objectColors';
import { ObjectBackgroundColor } from '../types/model';

interface ObjectColorPickerButtonProps {
  value?: ObjectBackgroundColor;
  onChange: (color: ObjectBackgroundColor) => void;
  title?: string;
}

export function ObjectColorPickerButton({
  value = 'white',
  onChange,
  title = 'Background color',
}: ObjectColorPickerButtonProps) {
  const [open, setOpen] = useState(false);

  return (
    <div className="relative">
      <button
        type="button"
        title={title}
        aria-label={title}
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((prev) => !prev);
        }}
        className={`p-1.5 rounded transition-colors cursor-pointer ${
          open || (value && value !== 'white')
            ? 'bg-blue-50 text-blue-700 hover:bg-blue-100'
            : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
        }`}
      >
        <Palette className="w-3.5 h-3.5" />
      </button>

      {open && (
        <div
          onClick={(e) => e.stopPropagation()}
          onMouseLeave={() => setOpen(false)}
          className="absolute left-0 top-full mt-1.5 z-30 bg-white border border-slate-200 rounded-md shadow-lg p-2 flex items-center gap-1.5"
        >
          {OBJECT_COLOR_PRESETS.map((preset) => {
            const isActive = (value || 'white') === preset.key;
            return (
              <button
                key={preset.key}
                type="button"
                title={preset.label}
                aria-label={`Set color ${preset.label}`}
                onClick={() => {
                  onChange(preset.key);
                  setOpen(false);
                }}
                style={{ backgroundColor: preset.swatch }}
                className={`w-5 h-5 rounded-full border transition-transform cursor-pointer hover:scale-110 ${
                  preset.key === 'white' ? 'border-slate-300' : 'border-black/15'
                } ${
                  isActive ? 'ring-2 ring-offset-1 ring-blue-600 scale-110' : ''
                }`}
              />
            );
          })}
        </div>
      )}
    </div>
  );
}
