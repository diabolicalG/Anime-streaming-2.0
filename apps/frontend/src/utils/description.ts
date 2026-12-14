// Description text helpers (extracted from WatchPage; behaviour unchanged).

export function cleanDescription(s: string | null | undefined): string {
  if (!s) return '';
  return s.replace(/<br\s*\/?>/gi, ' ').replace(/\s+/g, ' ').trim();
}

export function clampDescription(s: string, maxLines = 3): string {
  const words = s.split(' ');
  let result = '';
  let lineCount = 0;
  for (const word of words) {
    const test = result + (result ? ' ' : '') + word;
    if (test.length > 120) {
      lineCount++;
      if (lineCount >= maxLines) {
        return result + '…';
      }
      result += '\n' + word;
    } else {
      result = test;
    }
  }
  return result;
}
