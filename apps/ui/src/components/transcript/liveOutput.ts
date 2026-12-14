/** The last `count` lines of a running tool's output, without the line break it ends on. Pure. */
export function lastLines(text: string, count: number): string {
  const lines = text.replace(/\n+$/, '').split('\n');
  return lines.slice(-count).join('\n');
}
