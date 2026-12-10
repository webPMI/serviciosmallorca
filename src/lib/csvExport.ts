/**
 * Escapes a CSV cell and neutralizes spreadsheet formula prefixes.
 */
export function escapeCsvCell(value: unknown): string {
  let cell = String(value ?? "");
  if (/^[\u0000-\u0020]*[=+\-@]/.test(cell)) {
    cell = `'${cell}`;
  }
  return `"${cell.replace(/"/g, '""')}"`;
}
