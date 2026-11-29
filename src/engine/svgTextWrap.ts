/**
 * Wraps plain text cleanly into lines that fit inside an SVG bounding width.
 * Ensures single long tokens break cleanly and truncates overflow with an ellipsis
 * only when the maximum allowed line count is reached.
 */
export function wrapSvgTextLines(
  text: string,
  maxWidthPx: number,
  charWidthPx = 6.7,
  maxLines = 3
): string[] {
  const clean = (text || '').trim();
  if (!clean) return [];

  const maxChars = Math.max(5, Math.floor(maxWidthPx / Math.max(charWidthPx, 1)));
  const limitLines = Math.max(1, maxLines);

  const rawParagraphs = clean.split(/\r?\n/);
  const lines: string[] = [];

  for (const para of rawParagraphs) {
    const words = para.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) continue;

    let current = '';
    for (const word of words) {
      if (word.length > maxChars) {
        if (current) {
          lines.push(current);
          current = '';
        }
        let rest = word;
        while (rest.length > maxChars) {
          lines.push(rest.slice(0, maxChars - 1) + '-');
          rest = rest.slice(maxChars - 1);
        }
        current = rest;
        continue;
      }

      const candidate = current ? `${current} ${word}` : word;
      if (candidate.length <= maxChars) {
        current = candidate;
      } else {
        if (current) lines.push(current);
        current = word;
      }
    }
    if (current) lines.push(current);
  }

  if (lines.length <= limitLines) return lines;

  const trimmed = lines.slice(0, limitLines);
  const lastIdx = trimmed.length - 1;
  const last = trimmed[lastIdx];
  if (last.length >= maxChars) {
    trimmed[lastIdx] = `${last.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`;
  } else {
    trimmed[lastIdx] = `${last.trimEnd()}…`;
  }
  return trimmed;
}

export function clampSvgSingleLine(
  text: string,
  maxWidthPx: number,
  charWidthPx = 5.9
): string {
  const clean = (text || '').trim();
  if (!clean) return '';
  const maxChars = Math.max(6, Math.floor(maxWidthPx / Math.max(charWidthPx, 1)));
  if (clean.length <= maxChars) return clean;
  return `${clean.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`;
}
