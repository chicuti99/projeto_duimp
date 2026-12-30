import * as XLSX from "xlsx";

// Leitura de listas de produtos em planilhas de formato livre.

export type InputRow = { descricao: string; ncm_informado: string };
type SpreadsheetSheetCandidate = {
  sheetName: string;
  rawRows: Record<string, unknown>[];
  mappedRows: InputRow[];
  descKey: string;
  ncmKey: string;
  score: number;
  rowIds: Set<string>;
  descriptions: Set<string>;
};
export type SpreadsheetParseResult = {
  rawRows: Record<string, unknown>[];
  columns: string[];
  rows: InputRow[];
  descKey: string;
  ncmKey: string;
  includedSheets: string[];
  skippedSheets: string[];
};

export const MAX_DESCRIPTION_CHARS = 1800;
const SHEET_COLUMN = "Aba";
const DETECTED_DESC_COLUMN = "Descrição detectada";
const DETECTED_NCM_COLUMN = "NCM detectado";

function normalizeRow(row: InputRow): InputRow | null {
  const normalized = row.descricao.replace(/\s+/g, " ").trim();
  const descricao =
    normalized.length > MAX_DESCRIPTION_CHARS
      ? `${normalized.slice(0, MAX_DESCRIPTION_CHARS - 18).trim()}… [texto reduzido]`
      : normalized;
  if (descricao.length < 2) return null;
  return { descricao, ncm_informado: row.ncm_informado.trim() };
}

export function normalizeRows(input: InputRow[]) {
  return input.map(normalizeRow).filter((row): row is InputRow => Boolean(row));
}

export function formatNcm(value: string) {
  const digits = value.replace(/\D/g, "");
  if (digits.length !== 8) return "";
  return `${digits.slice(0, 4)}.${digits.slice(4, 6)}.${digits.slice(6, 8)}`;
}

// Sentinela pro <Select> de NCM — Radix não aceita SelectItem value="".
export const NONE_COLUMN = "__nenhuma__";

export function normalizeHeader(value: string) {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]/g, "");
}

const DESCRICAO_HEADER_HINTS = [
  "descr",
  "produto",
  "product",
  "mercadoria",
  "item",
  "goods",
  "commodity",
  "especificacao",
  "discriminacao",
  "nomeproduto",
  "productname",
  "codigo",
  "codigoproduto",
  "code",
  "sku",
  "partnumber",
  "modelo",
  "model",
  "referencia",
  "reference",
];
const NCM_HEADER_HINTS = ["ncm", "nbm", "hscode", "harmonizedcode"];
// Curtos demais para busca parcial ("sh" aparece em "shipment", "Yuyao Shi"...).
const NCM_EXACT_HEADERS = ["sh", "hs", "codigosh", "codsh"];

function isNcmHeader(header: string) {
  return (
    NCM_EXACT_HEADERS.includes(header) ||
    NCM_HEADER_HINTS.some((hint) => header.includes(hint))
  );
}

// Blocos de endereço/remetente contêm por acaso palavras como "total" ou
// "model"; título de coluna é sempre curto.
const MAX_HEADER_CHARS = 60;

function headerCells(row: unknown[]) {
  return row
    .map(cellToText)
    .filter((text) => text.length <= MAX_HEADER_CHARS)
    .map(normalizeHeader)
    .filter(Boolean);
}

// "Total", "Totally", "Subtotal:", "Grand total", "Valor total"...
const TOTAL_ROW_PATTERN =
  /^(?:(?:grand|valor|soma)\s+)?(?:sub\s*-?\s*)?tota(?:l|is|lly)(?:\s+(?:geral|amount|usd|value))?\s*[:.]?$/i;
const PRODUCT_LIST_HEADER_HINTS = DESCRICAO_HEADER_HINTS.filter(
  (hint) => hint !== "item",
);
const ROW_ID_HEADER_HINTS = [
  "codigo",
  "code",
  "sku",
  "partnumber",
  "modelo",
  "model",
  "referencia",
  "reference",
];
const QUANTITY_PRICE_HEADER_HINTS = [
  "quantidade",
  "quantity",
  "qty",
  "preco",
  "price",
  "subtotal",
  "total",
];

function sampleColumnValues(
  rows: Record<string, unknown>[],
  key: string,
  limit = 40,
): string[] {
  const values: string[] = [];
  for (const row of rows) {
    if (values.length >= limit) break;
    const value = String(row[key] ?? "").trim();
    if (value) values.push(value);
  }
  return values;
}

// Planilhas de clientes não seguem um formato fixo — nome de cabeçalho
// sozinho engana fácil (ex.: coluna "Item" com só o número da linha
// vencia "Description" só por estar na lista de sinônimos). Por isso o
// conteúdo pesa mais que o nome: penaliza colunas majoritariamente
// numéricas (índice, quantidade, código) e premia texto mais longo e
// variado, que é como descrição de produto normalmente se parece.
function scoreDescricaoColumn(key: string, values: string[]): number {
  if (!values.length) return -Infinity;

  const header = normalizeHeader(key);
  let score = 0;
  if (header.includes("descr")) score += 4;
  else if (DESCRICAO_HEADER_HINTS.some((hint) => header.includes(hint)))
    score += 2;

  const numericRatio =
    values.filter((v) => /^-?\d+([.,]\d+)?$/.test(v)).length / values.length;
  score -= numericRatio * 6;

  const avgLength =
    values.reduce((sum, v) => sum + v.length, 0) / values.length;
  score += Math.min(avgLength / 8, 4);

  const uniqueRatio =
    new Set(values.map((v) => v.toLowerCase())).size / values.length;
  score += uniqueRatio * 1.5;

  return score;
}

// Mesma lógica pro NCM: o conteúdo batendo o padrão XXXX.XX.XX pesa bem
// mais que o nome da coluna — assim uma coluna "Cód. Fiscal" com NCMs de
// verdade vence uma "NCM" vazia ou com outra coisa dentro.
function scoreNcmColumn(key: string, values: string[]): number {
  if (!values.length) return -Infinity;

  const header = normalizeHeader(key);
  let score = 0;
  if (isNcmHeader(header)) score += 2;

  const ncmLikeRatio =
    values.filter((v) => /^\d{4}\.?\d{2}\.?\d{2}$/.test(v.replace(/\s/g, "")))
      .length / values.length;
  score += ncmLikeRatio * 6;

  return score;
}

// Só o palpite inicial — o usuário confere/troca as colunas na UI antes
// de classificar (ver <Select> de mapeamento em BatchClassifier).
function guessColumns(rows: Record<string, unknown>[]): {
  descKey: string;
  ncmKey: string;
} {
  const keys = Object.keys(rows[0] ?? {});
  if (!keys.length) return { descKey: "", ncmKey: NONE_COLUMN };

  let descKey = keys[0];
  let bestDescScore = -Infinity;
  let ncmKey = NONE_COLUMN;
  let bestNcmScore = 0; // exige sinal mínimo de conteúdo/nome pra sugerir alguma coluna

  for (const key of keys) {
    const values = sampleColumnValues(rows, key);

    const descScore = scoreDescricaoColumn(key, values);
    if (descScore > bestDescScore) {
      bestDescScore = descScore;
      descKey = key;
    }

    const ncmScore = scoreNcmColumn(key, values);
    if (ncmScore > bestNcmScore) {
      bestNcmScore = ncmScore;
      ncmKey = key;
    }
  }

  return { descKey, ncmKey };
}

export function mapRawRows(
  rows: Record<string, unknown>[],
  descKey: string,
  ncmKey: string,
): InputRow[] {
  if (!descKey) return [];
  return rows.map((r) => ({
    descricao: String(r[descKey] ?? "").trim(),
    ncm_informado:
      ncmKey && ncmKey !== NONE_COLUMN ? String(r[ncmKey] ?? "").trim() : "",
  }));
}

function cellToText(value: unknown) {
  if (value === null || value === undefined) return "";
  return String(value).replace(/\s+/g, " ").trim();
}

function makeUniqueHeader(rawHeader: unknown[], width: number) {
  const seen = new Map<string, number>();

  return Array.from({ length: width }, (_, index) => {
    const base =
      cellToText(rawHeader[index]) || `Coluna ${XLSX.utils.encode_col(index)}`;
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    return count ? `${base} ${count + 1}` : base;
  });
}

function makeGenericHeaders(width: number) {
  return Array.from(
    { length: width },
    (_, index) => `Coluna ${XLSX.utils.encode_col(index)}`,
  );
}

function hasHeaderIntent(row: unknown[]) {
  const headers = headerCells(row);

  return headers.some(
    (header) =>
      PRODUCT_LIST_HEADER_HINTS.some((hint) => header.includes(hint)) ||
      isNcmHeader(header) ||
      QUANTITY_PRICE_HEADER_HINTS.some((hint) => header.includes(hint)),
  );
}

function scoreHeaderRow(row: unknown[], followingRows: unknown[][]) {
  const headers = headerCells(row);
  if (headers.length < 2) return -Infinity;

  let score = headers.length;
  score +=
    headers.filter((header) =>
      PRODUCT_LIST_HEADER_HINTS.some((hint) => header.includes(hint)),
    ).length * 5;
  score += headers.filter(isNcmHeader).length * 4;
  score += headers.filter((header) =>
    QUANTITY_PRICE_HEADER_HINTS.some((hint) => header.includes(hint)),
  ).length;
  score +=
    followingRows.filter((nextRow) => nextRow.some((cell) => cellToText(cell)))
      .length * 0.25;

  return score;
}

// Tira as linhas de total e, depois da primeira delas, as notas de rodapé
// (linhas com uma única célula: origem, pagamento, peso total...).
function dropTotalsAndNotes(matrix: unknown[][]) {
  let afterTotal = false;
  return matrix.filter((row) => {
    const cells = row.map(cellToText).filter(Boolean);
    if (cells.some((cell) => TOTAL_ROW_PATTERN.test(cell))) {
      afterTotal = true;
      return false;
    }
    return !afterTotal || cells.length > 1;
  });
}

// Primeiras linhas em que o cabeçalho da tabela é procurado.
const HEADER_SEARCH_ROWS = 25;

function sheetToMatrix(sheet: XLSX.WorkSheet) {
  return XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    defval: "",
    blankrows: false,
  });
}

function sheetToRows(
  sheet: XLSX.WorkSheet,
  forcedHeaderIndex?: number,
): Record<string, unknown>[] {
  const matrix = sheetToMatrix(sheet);
  if (!matrix.length) return [];

  const width = Math.max(...matrix.map((row) => row.length));
  let headerIndex = 0;
  let bestScore = -Infinity;
  const searchLimit = Math.min(matrix.length, HEADER_SEARCH_ROWS);

  for (let index = 0; index < searchLimit; index++) {
    const score = scoreHeaderRow(
      matrix[index] ?? [],
      matrix.slice(index + 1, index + 6),
    );
    if (score > bestScore) {
      bestScore = score;
      headerIndex = index;
    }
  }

  if (forcedHeaderIndex !== undefined) headerIndex = forcedHeaderIndex;

  const hasDetectedHeader = hasHeaderIntent(matrix[headerIndex] ?? []);
  const headers = hasDetectedHeader
    ? makeUniqueHeader(matrix[headerIndex] ?? [], width)
    : makeGenericHeaders(width);
  const body = hasDetectedHeader
    ? dropTotalsAndNotes(matrix.slice(headerIndex + 1))
    : matrix;
  return body
    .map((row) => {
      const record: Record<string, unknown> = {};
      headers.forEach((header, index) => {
        record[header] = row[index] ?? "";
      });
      return record;
    })
    .filter((row) => Object.values(row).some((value) => cellToText(value)));
}

// "NCM:" com dois-pontos é rótulo de formulário, não título de coluna.
function isQuantityColumn(key: string) {
  return (
    !key.trim().endsWith(":") &&
    /quantid|quantity|qty|qtd/.test(normalizeHeader(key))
  );
}

function hasNcmOrQuantityColumn(keys: string[]) {
  return keys.some(
    (key) =>
      isQuantityColumn(key) ||
      (!key.trim().endsWith(":") && isNcmHeader(normalizeHeader(key))),
  );
}

function hasProductColumnIntent(keys: string[]) {
  const headers = keys.map(normalizeHeader);
  // "Descrição" sozinha também aparece em tabelas de despesas e impostos.
  return (
    headers.some((header) =>
      PRODUCT_LIST_HEADER_HINTS.some(
        (hint) => hint !== "descr" && header.includes(hint),
      ),
    ) ||
    (headers.some((header) => header.includes("descr")) &&
      hasNcmOrQuantityColumn(keys))
  );
}

function looksLikeProductCode(value: string) {
  const text = value.trim();
  if (text.length < 4 || text.length > 120) return false;
  if (/^-?\d+([.,]\d+)?$/.test(text)) return false;
  if (/^\d{4}\.?\d{2}\.?\d{2}$/.test(text.replace(/\s/g, ""))) return false;

  return /[A-Za-z]/.test(text) && /\d/.test(text);
}

function scoreProductCodeColumn(values: string[]): number {
  if (values.length < 2) return -Infinity;

  const codeRatio =
    values.filter((value) => looksLikeProductCode(value)).length /
    values.length;
  const uniqueRatio =
    new Set(values.map((value) => value.toLowerCase())).size / values.length;
  const avgLength =
    values.reduce((sum, value) => sum + value.length, 0) / values.length;

  return codeRatio * 8 + uniqueRatio * 1.5 + Math.min(avgLength / 12, 2);
}

function hasProductContentIntent(rows: Record<string, unknown>[]) {
  const keys = Object.keys(rows[0] ?? {});
  return keys.some(
    (key) => scoreProductCodeColumn(sampleColumnValues(rows, key)) >= 6,
  );
}

function selectRowIdKey(keys: string[]) {
  return (
    keys.find((key) => {
      const header = normalizeHeader(key);
      return ROW_ID_HEADER_HINTS.some((hint) => header.includes(hint));
    }) ??
    keys.find((key) => normalizeHeader(key) === "item") ??
    ""
  );
}

function getCandidateRowIds(rows: Record<string, unknown>[]) {
  const keys = Object.keys(rows[0] ?? {});
  const idKey = selectRowIdKey(keys);
  const values = new Set<string>();
  if (!idKey) return values;

  for (const row of rows) {
    const value = normalizeHeader(cellToText(row[idKey]));
    // 1, 2, 3... é só a numeração da linha: não identifica o produto e faria
    // abas com listas diferentes parecerem duplicadas.
    if (value && !/^\d{1,4}$/.test(value)) values.add(value);
  }

  return values;
}

function overlapRatio(a: Set<string>, b: Set<string>) {
  const smaller = a.size <= b.size ? a : b;
  const larger = a.size <= b.size ? b : a;
  if (!smaller.size) return 0;

  let overlap = 0;
  for (const value of smaller) {
    if (larger.has(value)) overlap += 1;
  }
  return overlap / smaller.size;
}

// Invoice e packing list repetem os mesmos produtos. Não vale como duplicada a
// aba que traz o NCM quando a já escolhida não traz.
function hasSameProducts(
  candidate: SpreadsheetSheetCandidate,
  selected: SpreadsheetSheetCandidate,
) {
  const a = candidate.descriptions;
  const b = selected.descriptions;
  const similarSize =
    Math.min(a.size, b.size) / Math.max(a.size, b.size, 1) >= 0.75;
  const losesNcm =
    candidate.ncmKey !== NONE_COLUMN && selected.ncmKey === NONE_COLUMN;
  return similarSize && !losesNcm && overlapRatio(a, b) >= 0.75;
}

function repeatsProducts(
  a: SpreadsheetSheetCandidate,
  b: SpreadsheetSheetCandidate,
) {
  return (
    overlapRatio(a.rowIds, b.rowIds) >= 0.75 ||
    overlapRatio(a.descriptions, b.descriptions) >= 0.75
  );
}

function buildSheetCandidate(
  sheetName: string,
  rawRows: Record<string, unknown>[],
): SpreadsheetSheetCandidate | null {
  const keys = Object.keys(rawRows[0] ?? {});
  const hasHeaderProductIntent = hasProductColumnIntent(keys);
  const hasContentProductIntent = hasProductContentIntent(rawRows);
  if (!keys.length || (!hasHeaderProductIntent && !hasContentProductIntent))
    return null;

  const guess = guessColumns(rawRows);
  const mappedRows = normalizeRows(
    mapRawRows(rawRows, guess.descKey, guess.ncmKey),
  );
  if (!mappedRows.length) return null;

  const descValues = sampleColumnValues(rawRows, guess.descKey);
  const descScore = scoreDescricaoColumn(guess.descKey, descValues);
  const descHeader = normalizeHeader(guess.descKey);
  const hasStrongDescriptionHeader =
    descHeader.includes("descr") ||
    ["produto", "mercadoria", "product"].some((hint) =>
      descHeader.includes(hint),
    );
  // Invoice de um item só é válida, mas com uma única linha é preciso que o
  // cabeçalho deixe claro que se trata de uma lista de produtos.
  if (
    mappedRows.length < 2 &&
    !(hasStrongDescriptionHeader && hasNcmOrQuantityColumn(keys))
  )
    return null;
  const hasCodeOnlyHeader = ROW_ID_HEADER_HINTS.some((hint) =>
    descHeader.includes(hint),
  );

  let score = Math.min(mappedRows.length, 80) * 0.25 + Math.max(0, descScore);
  if (hasStrongDescriptionHeader) score += 8;
  else if (hasCodeOnlyHeader) score += 2;
  if (hasContentProductIntent) score += 3;
  if (guess.ncmKey !== NONE_COLUMN) score += 4;

  return {
    sheetName,
    rawRows,
    mappedRows,
    descKey: guess.descKey,
    ncmKey: guess.ncmKey,
    score,
    rowIds: getCandidateRowIds(rawRows),
    descriptions: new Set(
      mappedRows.map((row) => normalizeHeader(row.descricao)).filter(Boolean),
    ),
  };
}

// Arquivo em que sobrou só a linha do produto, sem cabeçalho.
function buildSingleRowCandidate(
  sheetName: string,
  rawRows: Record<string, unknown>[],
): SpreadsheetSheetCandidate | null {
  if (rawRows.length !== 1) return null;
  const { descKey, ncmKey } = guessColumns(rawRows);
  const mappedRows = normalizeRows(mapRawRows(rawRows, descKey, ncmKey));
  if (!mappedRows.length || !/[a-zà-ú]{3}/i.test(mappedRows[0].descricao))
    return null;

  return {
    sheetName,
    rawRows,
    mappedRows,
    descKey,
    ncmKey,
    score: 0,
    rowIds: new Set(),
    descriptions: new Set([normalizeHeader(mappedRows[0].descricao)]),
  };
}

function selectCandidates(wb: XLSX.WorkBook) {
  const sheets = wb.SheetNames.filter((name) => wb.Sheets[name]).map(
    (name) => [name, sheetToRows(wb.Sheets[name])] as const,
  );
  const buildCandidates = (build: typeof buildSheetCandidate) =>
    sheets
      .map(([name, rows]) => build(name, rows))
      .filter((candidate): candidate is SpreadsheetSheetCandidate =>
        Boolean(candidate),
      );
  let candidates = buildCandidates(buildSheetCandidate);
  if (!candidates.length) candidates = buildCandidates(buildSingleRowCandidate);

  const selected: SpreadsheetSheetCandidate[] = [];
  const skippedSheets: string[] = [];

  for (const candidate of [...candidates].sort((a, b) => b.score - a.score)) {
    const duplicateOfBetterSheet = selected.some(
      (selectedCandidate) =>
        overlapRatio(candidate.rowIds, selectedCandidate.rowIds) >= 0.75 ||
        hasSameProducts(candidate, selectedCandidate),
    );

    if (duplicateOfBetterSheet) {
      skippedSheets.push(candidate.sheetName);
    } else {
      selected.push(candidate);
    }
  }

  return { selected, skippedSheets };
}

function combineCandidates(
  selected: SpreadsheetSheetCandidate[],
  skippedSheets: string[] = [],
): SpreadsheetParseResult {
  const combinedRawRows = selected.flatMap((candidate) =>
    candidate.rawRows.flatMap((row) => {
      const detectedDescription = cellToText(row[candidate.descKey]);
      const detectedNcm =
        candidate.ncmKey && candidate.ncmKey !== NONE_COLUMN
          ? cellToText(row[candidate.ncmKey])
          : "";
      if (
        !normalizeRow({
          descricao: detectedDescription,
          ncm_informado: detectedNcm,
        })
      )
        return [];

      return [
        {
          [DETECTED_DESC_COLUMN]: detectedDescription,
          [DETECTED_NCM_COLUMN]: detectedNcm,
          [SHEET_COLUMN]: candidate.sheetName,
          ...row,
        },
      ];
    }),
  );
  const originalColumns = Array.from(
    new Set(combinedRawRows.flatMap((row) => Object.keys(row))),
  );
  const columns = [
    DETECTED_DESC_COLUMN,
    DETECTED_NCM_COLUMN,
    SHEET_COLUMN,
    ...originalColumns.filter(
      (column) =>
        ![DETECTED_DESC_COLUMN, DETECTED_NCM_COLUMN, SHEET_COLUMN].includes(
          column,
        ),
    ),
  ];
  const rows = normalizeRows(
    mapRawRows(combinedRawRows, DETECTED_DESC_COLUMN, DETECTED_NCM_COLUMN),
  );

  return {
    rawRows: combinedRawRows,
    columns,
    rows,
    descKey: DETECTED_DESC_COLUMN,
    ncmKey: rows.some((row) => row.ncm_informado)
      ? DETECTED_NCM_COLUMN
      : NONE_COLUMN,
    includedSheets: selected.map((candidate) => candidate.sheetName),
    skippedSheets,
  };
}

export function parseSpreadsheetWorkbook(
  wb: XLSX.WorkBook,
): SpreadsheetParseResult {
  const { selected, skippedSheets } = selectCandidates(wb);
  return combineCandidates(selected, skippedSheets);
}

// ---------------------------------------------------------------------------
// Conferência pela quantidade informada pelo usuário
// ---------------------------------------------------------------------------

function withRawRows(
  result: SpreadsheetParseResult,
  rawRows: Record<string, unknown>[],
): SpreadsheetParseResult {
  return {
    ...result,
    rawRows,
    rows: normalizeRows(mapRawRows(rawRows, result.descKey, result.ncmKey)),
  };
}

export function removeRepeatedProducts(result: SpreadsheetParseResult) {
  const seen = new Set<string>();
  return withRawRows(
    result,
    result.rawRows.filter((row) => {
      const key = normalizeHeader(cellToText(row[result.descKey]));
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }),
  );
}

// Despesas, notas e subtítulos costumam ficar sem quantidade. Vale só para a
// aba que tem essa coluna; as demais ficam como estão.
function onlyRowsWithQuantity(
  candidate: SpreadsheetSheetCandidate,
): SpreadsheetSheetCandidate {
  const keys = Object.keys(candidate.rawRows[0] ?? {}).filter(isQuantityColumn);
  if (!keys.length) return candidate;
  return {
    ...candidate,
    rawRows: candidate.rawRows.filter((row) =>
      keys.some((key) => /[1-9]/.test(cellToText(row[key]))),
    ),
  };
}

function subsets<T>(items: T[]): T[][] {
  return items.reduce<T[][]>(
    (acc, item) => [...acc, ...acc.map((subset) => [...subset, item])],
    [[]],
  );
}

/**
 * Procura, entre as leituras plausíveis do arquivo, uma que dê exatamente a
 * quantidade informada. Nunca corta a lista para fechar a conta: devolve null
 * se nenhuma leitura coerente bater. Em caso de empate vence a mais próxima da
 * leitura padrão e, depois, a que tem mais NCMs informados.
 */
export function findReadingByCount(
  wb: XLSX.WorkBook,
  expected: number,
): SpreadsheetParseResult | null {
  const sheets = wb.SheetNames.filter((name) => wb.Sheets[name]);
  const { selected, skippedSheets } = selectCandidates(wb);
  const isCandidate = (
    candidate: SpreadsheetSheetCandidate | null,
  ): candidate is SpreadsheetSheetCandidate => Boolean(candidate);

  const bases = sheets
    .map((name) => buildSheetCandidate(name, sheetToRows(wb.Sheets[name])))
    .filter(isCandidate)
    .sort((a, b) => b.score - a.score);

  const otherHeaders = sheets.flatMap((name) =>
    sheetToMatrix(wb.Sheets[name])
      .slice(0, HEADER_SEARCH_ROWS)
      .flatMap((row, index) =>
        headerCells(row).length >= 2 && hasHeaderIntent(row)
          ? [buildSheetCandidate(name, sheetToRows(wb.Sheets[name], index))]
          : [],
      )
      .filter(isCandidate),
  );

  const otherDescriptions = bases.flatMap((base) =>
    Object.keys(base.rawRows[0] ?? {})
      .filter(
        (key) =>
          key !== base.descKey &&
          /descr|produto|product|mercadoria/.test(normalizeHeader(key)),
      )
      .map((descKey) => ({ ...base, descKey })),
  );

  const groups = [
    { cost: 0, candidates: selected },
    ...subsets(bases.slice(0, 4))
      .filter(
        (subset) =>
          subset.length &&
          // Somar invoice e packing list iguais só repetiria os produtos.
          !subset.some((a, index) =>
            subset.slice(index + 1).some((b) => repeatsProducts(a, b)),
          ),
      )
      .map((candidates) => ({ cost: 2, candidates })),
    ...[...otherHeaders, ...otherDescriptions].map((candidate) => ({
      cost: 4,
      candidates: [candidate],
    })),
  ];

  let best: SpreadsheetParseResult | null = null;
  let bestCost = Infinity;
  let bestNcms = -1;

  for (const { cost, candidates } of groups) {
    const names = candidates.map((candidate) => candidate.sheetName);
    const skipped =
      cost === 0
        ? skippedSheets
        : bases
            .map((base) => base.sheetName)
            .filter((name) => !names.includes(name));
    const full = combineCandidates(candidates, skipped);
    // Os filtros só removem linhas: abaixo do esperado não há o que tentar.
    if (full.rows.length < expected) continue;

    const withQuantity = combineCandidates(
      candidates.map(onlyRowsWithQuantity),
      skipped,
    );
    const readings = [
      { extra: 0, result: full },
      { extra: 1, result: withQuantity },
      { extra: 1, result: removeRepeatedProducts(full) },
      { extra: 2, result: removeRepeatedProducts(withQuantity) },
    ];
    for (const { extra, result } of readings) {
      if (result.rows.length !== expected) continue;
      const total = cost + extra;
      const ncms = result.rows.filter((row) => row.ncm_informado).length;
      if (total < bestCost || (total === bestCost && ncms > bestNcms)) {
        best = result;
        bestCost = total;
        bestNcms = ncms;
      }
    }
  }

  return best;
}

// ---------------------------------------------------------------------------
// Leitura com IA: a IA só aponta linhas e colunas; o texto sai do arquivo
// ---------------------------------------------------------------------------

export type AiSheetBlock = {
  aba: string;
  linha_inicial: number;
  linha_final: number;
  linhas_excluidas: number[];
  coluna_descricao: string;
  coluna_ncm: string;
};

export const MAX_AI_SHEET_CHARS = 120_000;
const AI_MAX_CELL_CHARS = 140;
const AI_FULL_SHEET_ROWS = 300;
const AI_HEAD_ROWS = 150;
const AI_TAIL_ROWS = 40;
const AI_MAX_ROWS = 20_000;
const AI_MAX_COLUMNS = 60;

// Mantém a numeração de linhas e colunas do Excel (começa sempre em A1).
function sheetToGrid(sheet: XLSX.WorkSheet) {
  if (!sheet["!ref"]) return [];
  const { e } = XLSX.utils.decode_range(sheet["!ref"]);
  return XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    defval: "",
    blankrows: true,
    range: {
      s: { r: 0, c: 0 },
      e: {
        r: Math.min(e.r, AI_MAX_ROWS - 1),
        c: Math.min(e.c, AI_MAX_COLUMNS - 1),
      },
    },
  });
}

// A IA não precisa de preços nem de contatos para achar os produtos.
function maskCell(value: unknown) {
  const text = cellToText(value);
  if (/^\d{4}\.?\d{2}\.?\d{2}$/.test(text)) return text;
  if (/^(?:[a-z]{0,3}\s?[$€£¥])?\s*[-+(]?[\d][\d\s.,()/-]*%?$/i.test(text))
    return "[n]";
  if (
    /\S+@\S+\.\S+/.test(text) ||
    /\b(?:address|endere[cç]o|tel|telephone|telefone|phone|mobile|fax|cnpj|cpf|vat|zip\s?code|cep|swift|iban|account|conta)\b[^:]{0,15}:/i.test(
      text,
    )
  )
    return "[dados cadastrais]";
  return text.length > AI_MAX_CELL_CHARS
    ? `${text.slice(0, AI_MAX_CELL_CHARS)}…`
    : text;
}

export function describeWorkbookForAi(wb: XLSX.WorkBook) {
  const sheets = wb.SheetNames.filter((name) => wb.Sheets[name]);
  // As abas que parecem ter produtos vão primeiro, caso o limite estoure.
  const likely = new Set(
    sheets.filter((name) =>
      buildSheetCandidate(name, sheetToRows(wb.Sheets[name])),
    ),
  );
  const ordered = [
    ...sheets.filter((name) => likely.has(name)),
    ...sheets.filter((name) => !likely.has(name)),
  ];

  let text = "";
  for (const name of ordered) {
    const lines = sheetToGrid(wb.Sheets[name]).flatMap((row, index) => {
      const cells = row.flatMap((cell, column) => {
        const value = maskCell(cell);
        return value ? [`${XLSX.utils.encode_col(column)}=${value}`] : [];
      });
      return cells.length ? [`${index + 1}: ${cells.join(" | ")}`] : [];
    });
    if (!lines.length) continue;

    const shown =
      lines.length <= AI_FULL_SHEET_ROWS
        ? lines
        : [
            ...lines.slice(0, AI_HEAD_ROWS),
            `(… ${lines.length - AI_HEAD_ROWS - AI_TAIL_ROWS} linhas omitidas …)`,
            ...lines.slice(-AI_TAIL_ROWS),
          ];
    const block = `### ABA ${JSON.stringify(name)}\n${shown.join("\n")}\n\n`;
    if (text.length + block.length > MAX_AI_SHEET_CHARS) {
      if (!text) text = block.slice(0, MAX_AI_SHEET_CHARS);
      break;
    }
    text += block;
  }
  return text;
}

export function readAiBlocks(
  wb: XLSX.WorkBook,
  blocks: AiSheetBlock[],
): SpreadsheetParseResult {
  const candidates: SpreadsheetSheetCandidate[] = [];
  const used = new Map<string, Set<number>>();

  for (const block of blocks) {
    const sheet = wb.Sheets[block.aba];
    const descColumn = block.coluna_descricao.trim().toUpperCase();
    const ncmColumn = block.coluna_ncm.trim().toUpperCase();
    if (!sheet || !/^[A-Z]{1,3}$/.test(descColumn)) continue;

    const grid = sheetToGrid(sheet);
    const width = Math.max(0, ...grid.map((row) => row.length));
    const headers = makeGenericHeaders(width);
    const excluded = new Set(block.linhas_excluidas);
    const usedRows = used.get(block.aba) ?? new Set<number>();
    used.set(block.aba, usedRows);

    const rawRows: Record<string, unknown>[] = [];
    const last = Math.min(block.linha_final, grid.length);
    for (let line = Math.max(1, block.linha_inicial); line <= last; line++) {
      if (excluded.has(line) || usedRows.has(line)) continue;
      const row = grid[line - 1];
      const description = cellToText(
        row[XLSX.utils.decode_col(descColumn)],
      );
      if (!description || TOTAL_ROW_PATTERN.test(description)) continue;
      usedRows.add(line);
      rawRows.push(
        Object.fromEntries(headers.map((key, index) => [key, row[index] ?? ""])),
      );
    }
    if (!rawRows.length) continue;

    candidates.push({
      sheetName: block.aba,
      rawRows,
      mappedRows: [],
      descKey: `Coluna ${descColumn}`,
      ncmKey: /^[A-Z]{1,3}$/.test(ncmColumn)
        ? `Coluna ${ncmColumn}`
        : NONE_COLUMN,
      score: 0,
      rowIds: new Set(),
      descriptions: new Set(),
    });
  }

  const result = combineCandidates(candidates);
  return {
    ...result,
    includedSheets: [...new Set(result.includedSheets)],
  };
}

/** Das duas leituras, a mais próxima da quantidade; empate fica com a segunda. */
export function closestToCount<T extends { rows: InputRow[] }>(
  first: T,
  second: T,
  expected: number,
) {
  if (!second.rows.length) return first;
  if (!first.rows.length) return second;
  return Math.abs(first.rows.length - expected) <
    Math.abs(second.rows.length - expected)
    ? first
    : second;
}
