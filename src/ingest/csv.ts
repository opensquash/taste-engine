export interface CsvParseOptions {
  readonly maxRows?: number;
  readonly maxCols?: number;
}

/**
 * Zero-dependency RFC 4180 CSV parser returning header-keyed records with row/column safety caps.
 */
export function parseCsvRecords(raw: string, opts: CsvParseOptions = {}): Array<Record<string, string>> {
  const maxRows = opts.maxRows ?? 50_000;
  const maxCols = opts.maxCols ?? 128;
  const rows = parseCsvRows(raw, maxRows + 1, maxCols);
  if (rows.length < 2) return [];
  const header = rows[0]!.map((h) => h.replace(/^\uFEFF/, "").trim());
  const records: Array<Record<string, string>> = [];
  for (let i = 1; i < rows.length; i++) {
    const row = rows[i]!;
    if (row.length === 1 && row[0]!.trim() === "") continue;
    const obj: Record<string, string> = {};
    for (let c = 0; c < header.length; c++) {
      const key = header[c];
      if (!key) continue;
      obj[key] = (row[c] ?? "").trim();
    }
    records.push(obj);
  }
  return records;
}

export function parseCsvRows(raw: string, maxRows = 50_001, maxCols = 128): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  const pushField = () => {
    if (row.length >= maxCols) throw new Error(`CSV column count exceeds safety limit (${maxCols})`);
    row.push(field);
    field = "";
  };

  const pushRow = () => {
    pushField();
    if (rows.length >= maxRows) throw new Error(`CSV row count exceeds safety limit (${maxRows})`);
    rows.push(row);
    row = [];
  };

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (raw[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      pushField();
    } else if (ch === "\r") {
      if (raw[i + 1] === "\n") i++;
      pushRow();
    } else if (ch === "\n") {
      pushRow();
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    pushRow();
  }
  return rows;
}
