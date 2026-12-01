import type { CellObject, SheetProps, WorkBook } from 'xlsx';

/** The SheetJS functions the preview uses. FileRenderer passes in the lazily loaded module. */
type SheetJS = Pick<typeof import('xlsx'), 'read' | 'utils'>;

type ArchiveWorkbook = WorkBook & {
  // SheetJS 0.18 exposes these when bookFiles is enabled, but omits them from WorkBook.
  Directory?: { workbooks?: string[] };
  Workbook?: { Sheets?: (SheetProps & { id?: string })[] };
  files?: Record<string, { content?: Uint8Array }>;
};

export type SpreadsheetCell = {
  /** A1-style address, e.g. "C5". */
  address: string;
  text: string;
  /** Formula without the leading "=". */
  formula?: string;
  /** The cell has a formula but the file stored no result. The preview never calculates one. */
  missingValue?: boolean;
};

/** Excel's sheet states. "Very hidden" sheets can only be shown again from the VBA editor. */
export type SheetVisibility = 'visible' | 'hidden' | 'veryHidden';

export type SheetPreview = {
  name: string;
  visibility: SheetVisibility;
  isEmpty: boolean;
  /** Counted from A1 to the sheet's last used row and column, so they match the grid. */
  totalRows: number;
  totalColumns: number;
  lastColumnLabel: string;
  /** Visible column letters, starting at A. */
  columnLabels: string[];
  /** Visible rows, starting at row 1. Every visible cell is present, including blanks. */
  rows: SpreadsheetCell[][];
  truncatedRows: boolean;
  truncatedColumns: boolean;
};

export type WorkbookPreview = { sheets: SheetPreview[] };

export type SpreadsheetPreviewLimits = { maxRows: number; maxColumns: number };

/** SheetJS stores visibility as Hidden: 0 visible, 1 hidden, 2 very hidden. A missing value means visible. */
const toVisibility = (hidden: number | undefined): SheetVisibility => {
  if (hidden === 1) return 'hidden';
  if (hidden === 2) return 'veryHidden';
  return 'visible';
};

const toPreviewCell = (address: string, cell: CellObject | undefined): SpreadsheetCell => {
  const formula = typeof cell?.f === 'string' && cell.f ? cell.f : undefined;
  // SheetJS reads a formula with an empty or missing <v> as a stub (t: 'z') and fills v with 0.
  // Show it as "no saved value" instead of that made-up 0.
  if (!cell || cell.t === 'z') {
    return formula ? { address, text: '', formula, missingValue: true } : { address, text: '' };
  }
  const text = cell.w ?? (cell.v == null ? '' : String(cell.v));
  return formula ? { address, text, formula } : { address, text };
};

const xmlAttribute = (tag: string, name: string) => {
  for (const [, key, , value] of tag.matchAll(/\s([\w:.-]+)\s*=\s*(["'])(.*?)\2/gs)) {
    if (key === name) return value;
  }
  return undefined;
};

const isGridCell = (address: string) => {
  const match = /^([A-Z]{1,3})([1-9]\d{0,6})$/.exec(address);
  if (!match) return false;
  const [, column, row] = match;
  return (column.length < 3 || column <= 'XFD') && Number(row) <= 1_048_576;
};

/** Recover an extent for dimensionless sheets without constructing any further cell values. */
function findPopulatedExtent(xml: string, utils: SheetJS['utils']) {
  const sheetData = /<(?:[\w.-]+:)?sheetData(?=[\s>])[^>]*>/.exec(xml);
  if (!sheetData || sheetData[0].endsWith('/>')) return undefined;

  const cells = /<(?:[\w.-]+:)?c(?=[\s/>])([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:[\w.-]+:)?c\s*>)|<\/(?:[\w.-]+:)?sheetData\s*>/g;
  const hasValue = /<(?:[\w.-]+:)?f(?=[\s/>])|<(?:[\w.-]+:)?(v|t)(?:\s[^>]*)?>[^<]+<\/(?:[\w.-]+:)?\1\s*>/;
  cells.lastIndex = sheetData.index + sheetData[0].length;

  let lastRow = -1;
  let lastColumn = -1;
  for (let cell = cells.exec(xml); cell; cell = cells.exec(xml)) {
    const [, attributes, contents] = cell;
    if (attributes === undefined) break; // End of sheetData.
    if (!contents || !hasValue.test(contents)) continue;
    const address = xmlAttribute(attributes, 'r');
    if (!address || !isGridCell(address)) continue;
    const { r, c } = utils.decode_cell(address);
    lastRow = Math.max(lastRow, r);
    lastColumn = Math.max(lastColumn, c);
  }

  return lastRow >= 0 ? utils.encode_cell({ r: lastRow, c: lastColumn }) : undefined;
}

/** Read dimensions for sheets whose entire used range fell outside the bounded SheetJS parse. */
function readMissingWorksheetRefs(workbook: ArchiveWorkbook, utils: SheetJS['utils']): Map<string, string> {
  const refs = new Map<string, string>();
  const workbookPath = workbook.Directory?.workbooks?.[0]?.replace(/^\//, '');
  const files = workbook.files;
  if (!workbookPath?.endsWith('.xml') || !files) return refs;

  const directory = workbookPath.slice(0, workbookPath.lastIndexOf('/') + 1);
  const relationshipPath = `${directory}_rels/${workbookPath.slice(directory.length)}.rels`;
  const relationshipFile = files[relationshipPath]?.content;
  if (!relationshipFile) return refs;

  const decoder = new TextDecoder();
  const decodeXml = (content: Uint8Array) => decoder.decode(content).replace(/<!--[\s\S]*?-->/g, '');
  const targets = new Map<string, string>();
  for (const [tag] of decodeXml(relationshipFile).matchAll(/<(?:[\w.-]+:)?Relationship\s[^>]*>/g)) {
    const id = xmlAttribute(tag, 'Id');
    const target = xmlAttribute(tag, 'Target');
    if (id && target && xmlAttribute(tag, 'Type')?.endsWith('/worksheet')) targets.set(id, target);
  }

  workbook.SheetNames.forEach((name, index) => {
    if (workbook.Sheets[name]?.['!fullref'] || workbook.Sheets[name]?.['!ref']) return;
    const relationshipId = workbook.Workbook?.Sheets?.[index]?.id;
    const target = relationshipId && targets.get(relationshipId);
    if (!target) return;

    const parts: string[] = [];
    const path = target.startsWith('/') ? target.slice(1) : directory + target;
    for (const part of path.split('/')) {
      if (part === '..') parts.pop();
      else if (part && part !== '.') parts.push(part);
    }
    const file = files[parts.join('/')]?.content;
    if (!file) return;

    const xml = decodeXml(file);
    const dimension = xml.match(/<(?:[\w.-]+:)?dimension\s[^>]*>/)?.[0];
    const declaredRef = dimension && xmlAttribute(dimension, 'ref');
    if (declaredRef) {
      const cells = declaredRef.split(':');
      if (cells.length <= 2 && cells.every(isGridCell)) {
        refs.set(name, declaredRef);
        return;
      }
    }
    const extent = findPopulatedExtent(xml, utils);
    if (extent) refs.set(name, extent);
  });
  return refs;
}

/**
 * Read every sheet of a workbook into a grid that starts at A1, so blank rows,
 * blank columns and data that starts away from A1 keep their real addresses.
 * Read-only: nothing is recalculated or written back.
 */
export function buildWorkbookPreview(
  XLSX: SheetJS,
  data: ArrayBuffer | Uint8Array,
  limits: SpreadsheetPreviewLimits,
): WorkbookPreview {
  // sheetStubs keeps formula cells that have no saved value; sheetRows stops parsing past the row limit.
  const workbook: ArchiveWorkbook = XLSX.read(data, {
    type: 'array', cellFormula: true, sheetStubs: true, sheetRows: limits.maxRows, bookFiles: true,
  });
  const sheetProps = workbook.Workbook?.Sheets ?? [];
  // SheetJS ignores an OOXML dimension written as a single address, e.g. D250.
  // If no cells are within sheetRows, recover the missing extent from worksheet metadata.
  const missingRefs = readMissingWorksheetRefs(workbook, XLSX.utils);

  return {
    sheets: workbook.SheetNames.map((name, index): SheetPreview => {
      const worksheet = workbook.Sheets[name] ?? {};
      // With sheetRows, !ref is cut at the limit and !fullref keeps the sheet's real size.
      const ref: string | undefined = worksheet['!fullref'] ?? worksheet['!ref'] ?? missingRefs.get(name);
      const range = ref ? XLSX.utils.decode_range(ref) : null;
      const hasContent = Object.keys(worksheet).some((key) => {
        if (key.startsWith('!')) return false;
        const cell = worksheet[key] as CellObject;
        return cell.t !== 'z' || Boolean(cell.f);
      });
      const rangeRows = range ? range.e.r + 1 : 0;
      // Content past the row limit is not parsed, so a cut-off sheet is never reported as empty.
      const isEmpty = !hasContent && rangeRows <= limits.maxRows;
      const totalRows = isEmpty ? 0 : rangeRows;
      const totalColumns = isEmpty || !range ? 0 : range.e.c + 1;
      const columnLabels = Array.from(
        { length: Math.min(totalColumns, limits.maxColumns) },
        (_, column) => XLSX.utils.encode_col(column),
      );
      const rows = Array.from({ length: Math.min(totalRows, limits.maxRows) }, (_, row) =>
        columnLabels.map((_, column) => {
          const address = XLSX.utils.encode_cell({ r: row, c: column });
          return toPreviewCell(address, worksheet[address] as CellObject | undefined);
        }),
      );

      return {
        name,
        visibility: toVisibility(sheetProps[index]?.Hidden),
        isEmpty,
        totalRows,
        totalColumns,
        lastColumnLabel: totalColumns ? XLSX.utils.encode_col(totalColumns - 1) : '',
        columnLabels,
        rows,
        truncatedRows: totalRows > limits.maxRows,
        truncatedColumns: totalColumns > limits.maxColumns,
      };
    }),
  };
}
