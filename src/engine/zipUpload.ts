import JSZip from 'jszip';

export interface UploadedModelFile {
  name: string;
  content: string;
}

export interface ReadUploadResult {
  files: UploadedModelFile[];
  detectedProjectName: string | null;
  errors: string[];
}

export async function readUploadedModelFiles(
  fileList: FileList | File[]
): Promise<ReadUploadResult> {
  const files: UploadedModelFile[] = [];
  const errors: string[] = [];
  let detectedProjectName: string | null = null;

  const list = Array.from(fileList);
  for (const f of list) {
    const lower = f.name.toLowerCase();
    if (lower.endsWith('.zip')) {
      try {
        const zip = await JSZip.loadAsync(f);
        const entries = Object.values(zip.files).filter(
          (entry) =>
            !entry.dir &&
            !entry.name.startsWith('__MACOSX/') &&
            !entry.name.split('/').pop()?.startsWith('.')
        );
        let extractedCount = 0;
        for (const entry of entries) {
          const entryLower = entry.name.toLowerCase();
          if (
            entryLower.endsWith('.bpmn') ||
            entryLower.endsWith('.dmn') ||
            entryLower.endsWith('.json')
          ) {
            const content = await entry.async('string');
            const baseName = entry.name.split('/').pop() || entry.name;
            files.push({ name: baseName, content });
            extractedCount += 1;
            if (!detectedProjectName && entryLower.endsWith('.environment-data.json')) {
              try {
                const meta = JSON.parse(content);
                if (meta?.project?.name && typeof meta.project.name === 'string') {
                  detectedProjectName = meta.project.name;
                }
              } catch {
                // Ignore invalid companion metadata
              }
            }
          }
        }
        if (extractedCount === 0) {
          errors.push(`ZIP archive "${f.name}" contains no .bpmn, .dmn, or .json files.`);
        } else if (!detectedProjectName) {
          detectedProjectName = f.name.replace(/\.zip$/i, '');
        }
      } catch {
        errors.push(`Could not read ZIP archive "${f.name}".`);
      }
      continue;
    }

    if (
      !lower.endsWith('.bpmn') &&
      !lower.endsWith('.dmn') &&
      !lower.endsWith('.json')
    ) {
      errors.push(
        `Unsupported file "${f.name}". Upload a .zip bundle, .bpmn, .dmn, .schema.json, or .environment-data.json file.`
      );
      continue;
    }

    const content = await f.text();
    files.push({ name: f.name, content });
    if (!detectedProjectName && lower.endsWith('.environment-data.json')) {
      try {
        const meta = JSON.parse(content);
        if (meta?.project?.name && typeof meta.project.name === 'string') {
          detectedProjectName = meta.project.name;
        }
      } catch {
        // Ignore invalid companion metadata
      }
    }
  }

  return { files, detectedProjectName, errors };
}
