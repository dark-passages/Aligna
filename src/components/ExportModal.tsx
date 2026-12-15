import { useMemo, useState } from 'react';
import JSZip from 'jszip';
import { Archive, Database, Download, FileCode2, Search, Workflow, X } from 'lucide-react';
import {
  allocateUniqueHumanFilename,
  buildDrdDmnModels,
  exportBpmnXml,
  exportDmnXml,
  exportProjectCompanionJson,
  sanitizeHumanExportFilename,
} from '../engine/camundaXml';
import { schemaToJsonSchema } from '../engine/schemaSync';
import { sortByAlpha } from '../engine/sortUtils';
import { ValidationDiagnostic, WorkspaceProject } from '../types/model';
import { DmnTableIcon, DrdFolderIcon } from './TaskIcons';

interface ExportModalProps {
  project: WorkspaceProject;
  diagnostics: ValidationDiagnostic[];
  onClose: () => void;
}

function downloadBlob(filename: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function downloadFile(filename: string, content: string, mime = 'application/xml') {
  downloadBlob(filename, new Blob([content], { type: mime }));
}

const MAX_EXPORT_ROWS = 50;

export function ExportModal({ project, diagnostics, onClose }: ExportModalProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [showAllProcs, setShowAllProcs] = useState(false);
  const [zipBusy, setZipBusy] = useState(false);

  const errorCount = diagnostics.filter((d) => d.severity === 'error').length;
  const engineProfile = project.engineProfile || 'operaton';
  const projectSlug =
    project.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, '') || 'project';
  const companionFilename = `${projectSlug}.environment-data.json`;

  const processExports = useMemo(() => {
    const used = new Set<string>();
    return project.processes.map((proc, idx) => {
      const base = sanitizeHumanExportFilename(
        proc.name,
        proc.processKey || `Process ${idx + 1}`
      );
      const uniqueBase = allocateUniqueHumanFilename(base, used);
      return {
        proc,
        fileName: `${uniqueBase}.bpmn`,
      };
    });
  }, [project.processes]);

  const filteredProcesses = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = !q
      ? processExports
      : processExports.filter(
          ({ proc, fileName }) =>
            proc.name.toLowerCase().includes(q) ||
            proc.processKey.toLowerCase().includes(q) ||
            fileName.toLowerCase().includes(q)
        );
    return sortByAlpha(list, (item) => item.fileName);
  }, [processExports, searchQuery]);

  const visibleProcesses = useMemo(() => {
    if (showAllProcs || filteredProcesses.length <= MAX_EXPORT_ROWS) {
      return filteredProcesses;
    }
    return filteredProcesses.slice(0, MAX_EXPORT_ROWS);
  }, [filteredProcesses, showAllProcs]);

  const drdExports = useMemo(
    () => buildDrdDmnModels(project.dmnModel),
    [project.dmnModel]
  );

  const filteredDrdExports = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = !q
      ? drdExports
      : drdExports.filter(
          (slice) =>
            slice.drd.name.toLowerCase().includes(q) ||
            slice.fileName.toLowerCase().includes(q)
        );
    return sortByAlpha(list, (slice) => slice.fileName);
  }, [drdExports, searchQuery]);

  const handleDownloadZip = async () => {
    setZipBusy(true);
    try {
      const zip = new JSZip();
      const procFolder = zip.folder('processes');
      for (const { proc, fileName } of processExports) {
        procFolder?.file(
          fileName,
          exportBpmnXml(proc, engineProfile, project.dmnModel, project.processes)
        );
      }
      const dmnFolder = zip.folder('decisions');
      for (const slice of drdExports) {
        dmnFolder?.file(
          slice.fileName,
          exportDmnXml(
            slice.model,
            engineProfile,
            project.schema,
            project.databaseSources
          )
        );
      }
      zip.file(
        `${project.schema.title || 'process'}.schema.json`,
        schemaToJsonSchema(project.schema)
      );
      zip.file(companionFilename, exportProjectCompanionJson(project));

      const blob = await zip.generateAsync({ type: 'blob' });
      downloadBlob(`${projectSlug}-${engineProfile}-bundle.zip`, blob);
    } finally {
      setZipBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
      <div className="bg-white border border-slate-200 rounded-lg max-w-xl w-full p-6 space-y-4 shadow-xl">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              Export Production Bundle (
              {engineProfile === 'functional' ? 'FUNCTIONAL DESIGN' : engineProfile.toUpperCase()})
            </h2>
            <p className="text-xs text-slate-600 mt-1">
              Download ZIP deployment archive or individual BPMN 2.0, DMN 1.3, JSON Schema, and environment metadata files for{' '}
              <strong>{project.name}</strong>.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-slate-700 rounded cursor-pointer"
            aria-label="Close export modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {errorCount > 0 && (
          <div className="p-3 bg-amber-50 border border-amber-200 rounded-md text-xs text-amber-800">
            Note: There are currently <strong>{errorCount} consistency/type error(s)</strong>. You can still export, or resolve them in Diagnostics first.
          </div>
        )}

        {(project.processes.length > 5 || drdExports.length > 3) && (
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={`Search ${project.processes.length} BPMN and ${drdExports.length} DRD files...`}
              className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-200 rounded-md bg-slate-50 focus:bg-white focus:outline-none focus:border-blue-400"
            />
          </div>
        )}

        <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-lg">
          {visibleProcesses.map(({ proc, fileName }) => (
            <div
              key={proc.id}
              className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <Workflow className="w-4 h-4 text-slate-600 shrink-0" />
                <div className="min-w-0">
                  <p className="font-medium text-slate-900 truncate">
                    {fileName}
                  </p>
                  <p className="text-[11px] text-slate-500 truncate">
                    <span className="font-mono">{proc.processKey}</span> · {proc.nodes.length} elements
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() =>
                  downloadFile(
                    fileName,
                    exportBpmnXml(proc, engineProfile, project.dmnModel, project.processes)
                  )
                }
                className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md flex items-center gap-1 cursor-pointer shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download</span>
              </button>
            </div>
          ))}

          {filteredProcesses.length > visibleProcesses.length && (
            <div className="px-4 py-2 bg-slate-50 text-center">
              <button
                type="button"
                onClick={() => setShowAllProcs(true)}
                className="text-xs font-medium text-blue-700 hover:underline cursor-pointer"
              >
                Showing first {visibleProcesses.length} of {filteredProcesses.length} BPMN files — Show all
              </button>
            </div>
          )}

          {filteredDrdExports.map((slice) => (
            <div
              key={slice.drd.id}
              className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                {drdExports.length > 1 ? (
                  <DrdFolderIcon size={15} />
                ) : (
                  <DmnTableIcon size={15} />
                )}
                <div className="min-w-0">
                  <p className="font-medium text-slate-900 truncate">
                    {slice.fileName}
                  </p>
                  <p className="text-[11px] text-slate-500 truncate">
                    DMN 1.3 · {slice.decisionCount} decision(s)
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() =>
                  downloadFile(
                    slice.fileName,
                    exportDmnXml(
                      slice.model,
                      engineProfile,
                      project.schema,
                      project.databaseSources
                    )
                  )
                }
                className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md flex items-center gap-1 cursor-pointer shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download</span>
              </button>
            </div>
          ))}

          <div className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2.5 min-w-0">
              <FileCode2 className="w-4 h-4 text-slate-600 shrink-0" />
              <div className="min-w-0">
                <p className="font-mono font-medium text-slate-900 truncate">
                  {project.schema.title || 'process'}.schema.json
                </p>
                <p className="text-[11px] text-slate-500">
                  JSON Schema Draft-07 · Process Variables
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() =>
                downloadFile(
                  `${project.schema.title || 'process'}.schema.json`,
                  schemaToJsonSchema(project.schema),
                  'application/json'
                )
              }
              className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md flex items-center gap-1 cursor-pointer shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download</span>
            </button>
          </div>

          <div className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2.5 min-w-0">
              <Database className="w-4 h-4 text-emerald-700 shrink-0" />
              <div className="min-w-0">
                <p className="font-mono font-medium text-slate-900 truncate">
                  {companionFilename}
                </p>
                <p className="text-[11px] text-slate-500">
                  Database Sources &amp; Model Metadata · {project.databaseSources.length} DB source(s)
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() =>
                downloadFile(
                  companionFilename,
                  exportProjectCompanionJson(project),
                  'application/json'
                )
              }
              className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md flex items-center gap-1 cursor-pointer shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download</span>
            </button>
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 pt-1">
          <span className="text-[11px] text-slate-500 tabular-nums">
            {project.processes.length} BPMN + {drdExports.length} DRD ({project.dmnModel.decisions.length} DMN)
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              Close
            </button>
            <button
              type="button"
              disabled={zipBusy}
              onClick={handleDownloadZip}
              className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-md flex items-center gap-1.5 cursor-pointer"
            >
              <Archive className="w-3.5 h-3.5" />
              <span>{zipBusy ? 'Packaging ZIP...' : 'Download ZIP Bundle'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
