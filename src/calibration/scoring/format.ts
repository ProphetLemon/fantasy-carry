/** Deterministic number and Markdown formatting for the calibration reports. Pure functions. */

/** `toFixed` without the "-0.0" artifact. */
export function fixed(value: number, decimals: number): string {
  const text = value.toFixed(decimals);
  return Number(text) === 0 ? text.replace("-", "") : text;
}

/** A rate in [0, 1] as a percentage, e.g. 0.4 -> "40%". */
export function percent(rate: number, decimals = 0): string {
  return `${fixed(rate * 100, decimals)}%`;
}

/** A relative deviation with an explicit sign, e.g. 0.087 -> "+8.7%". */
export function signedPercent(ratio: number, decimals = 1): string {
  const text = fixed(ratio * 100, decimals);
  return `${text.startsWith("-") ? "" : "+"}${text}%`;
}

/** Groups thousands with a comma (locale independent), e.g. 26046 -> "26,046". */
export function thousands(value: number, decimals = 0): string {
  const [integer, fraction] = fixed(value, decimals).split(".") as [string, string | undefined];
  const grouped = integer.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return fraction === undefined ? grouped : `${grouped}.${fraction}`;
}

export interface TableOptions {
  /** Zero-based indexes of the columns to right-align. */
  numeric?: readonly number[];
}

export function markdownTable(
  headers: readonly string[],
  rows: readonly (readonly string[])[],
  options: TableOptions = {},
): string {
  const numeric = new Set(options.numeric ?? []);
  const line = (cells: readonly string[]): string => `| ${cells.join(" | ")} |`;
  const separator = `|${headers.map((_, index) => (numeric.has(index) ? "---:" : "---")).join("|")}|`;
  for (const row of rows) {
    if (row.length !== headers.length) {
      throw new Error(`Every row needs ${headers.length} cells, got ${row.length}: ${row.join(", ")}`);
    }
  }
  return [line(headers), separator, ...rows.map(line)].join("\n");
}
