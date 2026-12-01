import { useRef, useState } from 'react';
import { FileCode2, Trash2, Upload, X } from 'lucide-react';
import { ImportConflictPolicy } from '../engine/mergeImport';
import { sortByAlpha } from '../engine/sortUtils';
import { readUploadedModelFiles, UploadedModelFile } from '../engine/zipUpload';

interface ImportIntoWorkspaceModalProps {
  projectName: string;
  onImport: (files: UploadedModelFile[], conflictPolicy: ImportConflictPolicy) => void;
  onClose: () => void;
}

const CONFLICT_OPTIONS: {
  id: ImportConflictPolicy;
  label: string;
  hint: string;
}[] = [
  {
    id: 'overwrite',
    label: 'Update matching & add new',
    hint: 'Replaces existing processes/decisions with matching IDs and adds new ones.',
  },
  {
    id: 'skip',
    label: 'Add new only (skip existing)',
    hint: 'Keeps all existing models untouched and imports only brand-new IDs.',
  },
  {
    id: 'keepBoth',
    label: 'Keep both (rename duplicates)',
    hint: 'Appends colliding keys with a numeric suffix so both remain.',
  },
];

export function ImportIntoWorkspaceModal({
  projectName,
  onImport,
  onClose,
}: ImportIntoWorkspaceModalProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [queuedFiles, setQueuedFiles] = useState<UploadedModelFile[]>([]);
  const [conflictPolicy, setConflictPolicy] =
    useState<ImportConflictPolicy>('overwrite');
  const [dragging, setDragging] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleFilesSelected = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setErrorMsg(null);
    const { files, errors } = await readUploadedModelFiles(fileList);
    if (errors.length > 0) {
      setErrorMsg(errors[0]);
    }
    if (files.length > 0) {
      setQueuedFiles((prev) => {
        const byName = new Map(prev.map((p) => [p.name, p]));
        for (const item of files) byName.set(item.name, item);
        return Array.from(byName.values());
      });
    }
  };

  const handleConfirmImport = () => {
    if (queuedFiles.length === 0) {
      setErrorMsg('Select at least one .zip, .bpmn, .dmn, or .json file.');
      return;
    }
    onImport(queuedFiles, conflictPolicy);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
      <div className="bg-white border border-slate-200 rounded-lg max-w-lg w-full p-6 space-y-4 shadow-xl">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              Import Files into &ldquo;{projectName}&rdquo;
            </h2>
            <p className="text-xs text-slate-600 mt-1">
              Merge additional BPMN processes, DMN/DRD tables, schemas, or exported ZIP bundles into this active workspace (supports Ctrl+Z Undo).
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-slate-700 rounded cursor-pointer"
            aria-label="Close import modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            void handleFilesSelected(e.dataTransfer.files);
          }}
          onClick={() => fileInputRef.current?.click()}
          className={`border border-dashed rounded-lg p-6 text-center cursor-pointer transition-colors ${
            dragging
              ? 'border-blue-600 bg-blue-50'
              : 'border-slate-300 bg-slate-50 hover:border-slate-400'
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept=".zip,.bpmn,.dmn,.json"
            onChange={(e) => void handleFilesSelected(e.target.files)}
            className="hidden"
          />
          <FileCode2 className="w-6 h-6 text-slate-400 mx-auto mb-2" />
          <p className="text-xs font-medium text-slate-800">
            Drop .zip bundles, .bpmn, .dmn, or .json files here
          </p>
          <p className="text-[11px] text-slate-500 mt-1">
            Click to browse multiple files simultaneously
          </p>
        </div>

        {queuedFiles.length > 0 && (
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-700">
                Ready to Merge ({queuedFiles.length} file{queuedFiles.length === 1 ? '' : 's'})
              </span>
              <button
                type="button"
                onClick={() => setQueuedFiles([])}
                className="text-[11px] text-slate-500 hover:text-slate-800 cursor-pointer"
              >
                Clear all
              </button>
            </div>
            <div className="divide-y divide-slate-100 border border-slate-200 rounded-md max-h-36 overflow-y-auto">
              {sortByAlpha(queuedFiles, (f) => f.name).map((f) => (
                <div
                  key={f.name}
                  className="px-3 py-1.5 flex items-center justify-between text-xs bg-white"
                >
                  <span className="font-mono text-slate-800 truncate">{f.name}</span>
                  <button
                    type="button"
                    onClick={() =>
                      setQueuedFiles((prev) => prev.filter((item) => item.name !== f.name))
                    }
                    className="text-slate-400 hover:text-red-600 cursor-pointer ml-2"
                    aria-label={`Remove ${f.name}`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="space-y-1.5">
          <label className="block text-[11px] font-semibold text-slate-700">
            If an imported Process Key or Decision Key already exists:
          </label>
          <div className="space-y-1.5">
            {CONFLICT_OPTIONS.map((opt) => (
              <label
                key={opt.id}
                className={`flex items-start gap-2.5 p-2.5 rounded-md border text-xs cursor-pointer transition-colors ${
                  conflictPolicy === opt.id
                    ? 'border-blue-500 bg-blue-50/50'
                    : 'border-slate-200 bg-white hover:bg-slate-50'
                }`}
              >
                <input
                  type="radio"
                  name="conflictPolicy"
                  checked={conflictPolicy === opt.id}
                  onChange={() => setConflictPolicy(opt.id)}
                  className="mt-0.5 text-blue-600"
                />
                <div className="min-w-0">
                  <p className="font-medium text-slate-900">{opt.label}</p>
                  <p className="text-[11px] text-slate-500">{opt.hint}</p>
                </div>
              </label>
            ))}
          </div>
        </div>

        {errorMsg && <p className="text-xs text-red-600">{errorMsg}</p>}

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={queuedFiles.length === 0}
            onClick={handleConfirmImport}
            className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:bg-slate-200 disabled:text-slate-400 disabled:cursor-not-allowed rounded-md flex items-center gap-1.5 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Merge into Workspace</span>
          </button>
        </div>
      </div>
    </div>
  );
}
