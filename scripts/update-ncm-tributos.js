/**
 * update-ncm-tributos.js
 * ------------------------------------------------------------
 * Baixa as tabelas oficiais TEC (Imposto de Importação) e TIPI (IPI),
 * faz o parsing dos arquivos .xlsx e sincroniza (upsert) os dados
 * na tabela `ncm_tributos` do Supabase. Códigos que saíram da TEC são
 * removidos, porque a plataforma usa a tabela para saber se uma NCM existe.
 *
 * Rodar periodicamente (cron / GitHub Actions / trigger manual)
 * a cada trimestre ou sempre que sair uma nova Resolução Gecex.
 *
 * Uso:
 *   node update-ncm-tributos.js
 *   node update-ncm-tributos.js --dry-run       (não grava no banco, só mostra o resultado)
 *   node update-ncm-tributos.js --debug         (mostra os headers detectados nas planilhas)
 *   node update-ncm-tributos.js --download      (baixa TEC/TIPI antes de processar)
 *   node update-ncm-tributos.js --force-prune   (permite remover mais códigos que o limite de segurança)
 *   node update-ncm-tributos.js --tec=arquivo.xlsx --tipi=arquivo.xlsx
 * ------------------------------------------------------------
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import XLSX from 'xlsx';
import { createClient } from '@supabase/supabase-js';
import 'dotenv/config';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');

// ============================================================
// CONFIGURAÇÃO
// ============================================================

const CONFIG = {
  // Fonte oficial da TEC (Anexos I a X da Resolução Gecex nº 272/2021)
  // Verifique periodicamente se a URL mudou em:
  // https://www.gov.br/mdic/pt-br/assuntos/camex/se-camex/strat/tarifas/vigentes
  TEC_URL:
    'https://www.gov.br/mdic/pt-br/assuntos/camex/estrategia-comercial/arquivos-listas/10-06-2026-anexos-i-a-x-resolucao-gecex-272-21.xlsx',

  // Fonte oficial da TIPI
  // https://www.gov.br/receitafederal/pt-br/acesso-a-informacao/legislacao/tipi-tabela-de-incidencia-do-imposto-sobre-produtos-industrializados
  TIPI_URL:
    'https://www.gov.br/receitafederal/pt-br/acesso-a-informacao/legislacao/documentos-e-arquivos/tipi.xlsx/view',

  // Nome da aba dentro do arquivo da TEC que contém o Anexo I (II por NCM)
  // Ajuste se o layout do arquivo mudar - rode com --debug para listar as abas.
  TEC_SHEET_NAME: null, // null = usa a primeira aba automaticamente

  // Nome da aba da TIPI. null = primeira aba.
  TIPI_SHEET_NAME: null,

  // Alíquotas padrão de PIS/COFINS-Importação (regra geral, Lei 10.865/2004).
  // Não existe tabela oficial baixável por NCM; exceções setoriais devem
  // ser cadastradas manualmente depois via UPDATE direto na tabela.
  DEFAULT_PIS: 2.10,
  DEFAULT_COFINS: 9.65,

  // Tamanho do lote de upsert no Supabase
  BATCH_SIZE: 500,

  // Trava: aborta se a limpeza for remover mais que esta fração da tabela
  // (sinal de planilha incompleta ou layout alterado).
  MAX_PRUNE_RATIO: 0.05,

  // Pasta temporária para os downloads
  TMP_DIR: path.join(__dirname, 'tmp'),

  // Arquivos locais usados por padrão neste primeiro momento.
  TEC_LOCAL_PATH: path.join(__dirname, 'tmp', 'tec.xlsx'),
  TIPI_LOCAL_PATH: path.join(projectRoot, '1 TIPI 2022 - Atualizada ADE 001-2026.xlsx'),
};

const args = process.argv.slice(2);
const DRY_RUN = args.includes('--dry-run');
const DEBUG = args.includes('--debug');
const FORCE_PRUNE = args.includes('--force-prune');
const DOWNLOAD = args.includes('--download');

function getArgValue(name) {
  const prefix = `--${name}=`;
  const arg = args.find((item) => item.startsWith(prefix));

  return arg ? arg.slice(prefix.length) : null;
}

// ============================================================
// SUPABASE CLIENT
// ============================================================

function getSupabaseClient() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY; // use a service role key (não a anon key) para permitir upsert em massa

  if (!url || !key) {
    throw new Error(
      'Defina SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY no seu .env (veja .env.example).'
    );
  }

  return createClient(url, key);
}

// ============================================================
// DOWNLOAD
// ============================================================

async function downloadFile(url, destPath) {
  console.log(`Baixando: ${url}`);
  const res = await fetch(url, {
    headers: {
      // alguns servidores gov.br bloqueiam requisições sem user-agent de navegador
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
    },
    redirect: 'follow',
  });

  if (!res.ok) {
    throw new Error(`Falha ao baixar ${url} — HTTP ${res.status}`);
  }

  const buffer = Buffer.from(await res.arrayBuffer());
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  fs.writeFileSync(destPath, buffer);
  console.log(`Salvo em: ${destPath} (${(buffer.length / 1024).toFixed(0)} KB)`);
  return destPath;
}

function isExcelFile(filePath) {
  if (!fs.existsSync(filePath)) return false;

  const fd = fs.openSync(filePath, 'r');
  const signature = Buffer.alloc(4);
  fs.readSync(fd, signature, 0, 4, 0);
  fs.closeSync(fd);

  const isZipBasedExcel = signature[0] === 0x50 && signature[1] === 0x4b;
  const isLegacyExcel =
    signature[0] === 0xd0 &&
    signature[1] === 0xcf &&
    signature[2] === 0x11 &&
    signature[3] === 0xe0;

  return isZipBasedExcel || isLegacyExcel;
}

function resolveInputFile(label, explicitPath, defaultPath) {
  const filePath = path.resolve(explicitPath || defaultPath);

  if (!fs.existsSync(filePath)) {
    throw new Error(
      `[${label}] Arquivo local não encontrado: ${filePath}. Informe outro caminho com --${label.toLowerCase()}=/caminho/arquivo.xlsx ou rode com --download.`
    );
  }

  if (!isExcelFile(filePath)) {
    throw new Error(
      `[${label}] O arquivo local não parece ser Excel: ${filePath}. Se ele veio de um download com problema, substitua pelo .xlsx correto ou rode com --download.`
    );
  }

  console.log(`[${label}] Usando arquivo local: ${filePath}`);
  return filePath;
}

// ============================================================
// NORMALIZAÇÃO
// ============================================================

/** Remove tudo que não é dígito e garante 8 dígitos (padrão NCM). */
function normalizeNcm(raw) {
  if (raw === null || raw === undefined) return null;
  const text = String(raw).trim();
  // Notas de capítulo também ficam na coluna do NCM e podem somar 8 dígitos.
  if (!/^[\d.]+$/.test(text)) return null;
  const digits = text.replace(/\D/g, '');
  if (digits.length !== 8) return null;
  return digits;
}

/** Converte string de alíquota ("16", "16%", "16,00", "NT", "-") em number|null. */
function parseAliquota(raw) {
  if (raw === null || raw === undefined) return null;
  const str = String(raw).trim().toUpperCase();
  if (str === '' || str === 'NT' || str === '-' || str === 'N/A') return null;
  const normalized = str.replace('%', '').replace(',', '.');
  const value = parseFloat(normalized);
  return Number.isFinite(value) ? value : null;
}

function normalizeText(raw) {
  return String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();
}

// ============================================================
// LOCALIZAÇÃO AUTOMÁTICA DE CABEÇALHO / COLUNAS
// ============================================================

/**
 * Planilhas do governo costumam ter várias linhas de título antes da
 * tabela de verdade. Esta função varre as primeiras N linhas em busca
 * da linha que contém os cabeçalhos das colunas que precisamos.
 */
function findHeaderRow(rows, keywords, maxScan = 30) {
  for (let i = 0; i < Math.min(maxScan, rows.length); i++) {
    const row = rows[i].map((c) => normalizeText(c));
    const hasAllKeywords = keywords.every((kw) =>
      row.some((cell) => cell.includes(normalizeText(kw)))
    );
    if (hasAllKeywords) {
      return i;
    }
  }
  return -1;
}

function findColumnIndex(headerRow, keywords) {
  const upper = headerRow.map((c) => normalizeText(c));
  for (const kw of keywords) {
    const normalizedKeyword = normalizeText(kw);
    const idx = upper.findIndex((cell) => cell.includes(normalizedKeyword));
    if (idx !== -1) return idx;
  }
  return -1;
}

// ============================================================
// PARSING — TEC (Imposto de Importação)
// ============================================================

function parseTec(filePath) {
  const workbook = XLSX.readFile(filePath);
  const sheetName = CONFIG.TEC_SHEET_NAME || workbook.SheetNames[0];

  if (DEBUG) {
    console.log('\n[DEBUG] Abas encontradas na TEC:', workbook.SheetNames);
  }

  const sheet = workbook.Sheets[sheetName];
  const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: false, defval: '' });

  const headerRowIdx = findHeaderRow(rows, ['NCM']);
  if (headerRowIdx === -1) {
    throw new Error(
      `[TEC] Não encontrei a linha de cabeçalho com "NCM" na aba "${sheetName}". Rode com --debug e ajuste CONFIG.TEC_SHEET_NAME manualmente.`
    );
  }

  const headerRow = rows[headerRowIdx];
  const ncmCol = findColumnIndex(headerRow, ['NCM']);
  const descCol = findColumnIndex(headerRow, ['DESCRI']);
  // A coluna de alíquota do II normalmente aparece como "TEC", "II" ou "ALÍQUOTA"
  const iiCol = findColumnIndex(headerRow, ['TEC', 'ALIQ', 'II (%)', 'II']);

  if (DEBUG) {
    console.log('[DEBUG] Header row TEC:', headerRow);
    console.log('[DEBUG] Índices -> NCM:', ncmCol, '| Descrição:', descCol, '| II:', iiCol);
  }

  if (ncmCol === -1 || iiCol === -1) {
    throw new Error(
      '[TEC] Não consegui localizar as colunas de NCM e/ou II automaticamente. Rode com --debug e ajuste o script.'
    );
  }

  const result = new Map();

  for (let i = headerRowIdx + 1; i < rows.length; i++) {
    const row = rows[i];
    const ncm = normalizeNcm(row[ncmCol]);
    if (!ncm) continue;

    const aliquotaII = parseAliquota(row[iiCol]);
    const descricao = descCol !== -1 ? String(row[descCol] ?? '').trim() : null;

    result.set(ncm, {
      ncm,
      descricao: descricao || null,
      aliquota_ii: aliquotaII,
    });
  }

  console.log(`[TEC] ${result.size} NCMs processados.`);
  return result;
}

// ============================================================
// PARSING — TIPI (IPI)
// ============================================================

function parseTipi(filePath) {
  const workbook = XLSX.readFile(filePath);
  const sheetName = CONFIG.TIPI_SHEET_NAME || workbook.SheetNames[0];

  if (DEBUG) {
    console.log('\n[DEBUG] Abas encontradas na TIPI:', workbook.SheetNames);
  }

  const sheet = workbook.Sheets[sheetName];
  const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: false, defval: '' });

  const headerRowIdx = findHeaderRow(rows, ['NCM']);
  if (headerRowIdx === -1) {
    throw new Error(
      `[TIPI] Não encontrei a linha de cabeçalho com "NCM" na aba "${sheetName}". Rode com --debug e ajuste CONFIG.TIPI_SHEET_NAME manualmente.`
    );
  }

  const headerRow = rows[headerRowIdx];
  const ncmCol = findColumnIndex(headerRow, ['NCM']);
  const descCol = findColumnIndex(headerRow, ['DESCRI']);
  const ipiCol = findColumnIndex(headerRow, ['ALIQ', 'IPI (%)', 'IPI']);

  if (DEBUG) {
    console.log('[DEBUG] Header row TIPI:', headerRow);
    console.log('[DEBUG] Índices -> NCM:', ncmCol, '| Descrição:', descCol, '| IPI:', ipiCol);
  }

  if (ncmCol === -1 || ipiCol === -1) {
    throw new Error(
      '[TIPI] Não consegui localizar as colunas de NCM e/ou IPI automaticamente. Rode com --debug e ajuste o script.'
    );
  }

  const result = new Map();

  for (let i = headerRowIdx + 1; i < rows.length; i++) {
    const row = rows[i];
    const ncm = normalizeNcm(row[ncmCol]);
    if (!ncm) continue;

    const aliquotaIPI = parseAliquota(row[ipiCol]); // null representa "NT" (não tributado)
    const descricao = descCol !== -1 ? String(row[descCol] ?? '').trim() : null;

    result.set(ncm, {
      ncm,
      descricao: descricao || null,
      aliquota_ipi: aliquotaIPI,
    });
  }

  console.log(`[TIPI] ${result.size} NCMs processados.`);
  return result;
}

// ============================================================
// MERGE
// ============================================================

function mergeData(tecMap, tipiMap) {
  // A TEC define quais NCMs existem; a TIPI só complementa com o IPI, pois
  // ainda lista códigos já extintos (ex.: 9403.20.00).
  const foraDaTec = [...tipiMap.keys()].filter((ncm) => !tecMap.has(ncm));
  if (foraDaTec.length) {
    console.log(`[TIPI] Ignorados por não existirem na TEC: ${foraDaTec.join(', ')}`);
  }
  const merged = [];
  const hoje = new Date().toISOString().slice(0, 10);

  for (const ncm of tecMap.keys()) {
    const tec = tecMap.get(ncm);
    const tipi = tipiMap.get(ncm);

    merged.push({
      ncm,
      descricao: tec?.descricao || tipi?.descricao || null,
      aliquota_ii: tec?.aliquota_ii ?? null,
      aliquota_ipi: tipi?.aliquota_ipi ?? null,
      aliquota_pis: CONFIG.DEFAULT_PIS,
      aliquota_cofins: CONFIG.DEFAULT_COFINS,
      fonte_atualizacao: hoje,
    });
  }

  return merged;
}

// ============================================================
// UPSERT NO SUPABASE (em lotes)
// ============================================================

async function upsertBatches(supabase, records) {
  let inserted = 0;

  for (let i = 0; i < records.length; i += CONFIG.BATCH_SIZE) {
    const batch = records.slice(i, i + CONFIG.BATCH_SIZE);

    const { error } = await supabase
      .from('ncm_tributos')
      .upsert(batch, { onConflict: 'ncm' });

    if (error) {
      throw new Error(
        `Erro no upsert do lote ${i / CONFIG.BATCH_SIZE + 1}: ${error.message}`
      );
    }

    inserted += batch.length;
    console.log(`Upsert: ${inserted}/${records.length} registros gravados.`);
  }
}

// ============================================================
// LIMPEZA DE CÓDIGOS EXTINTOS
// ============================================================

async function findObsoleteNcms(supabase, records) {
  const vigentes = new Set(records.map((record) => record.ncm));
  const existentes = [];

  for (;;) {
    const { data, error } = await supabase
      .from('ncm_tributos')
      .select('ncm')
      .order('ncm')
      .range(existentes.length, existentes.length + 999);

    if (error) throw new Error(`Erro ao listar ncm_tributos: ${error.message}`);
    existentes.push(...data.map((row) => row.ncm));
    if (data.length < 1000) break;
  }

  const obsoletos = existentes.filter((ncm) => !vigentes.has(ncm));
  if (
    !FORCE_PRUNE &&
    obsoletos.length > existentes.length * CONFIG.MAX_PRUNE_RATIO
  ) {
    throw new Error(
      `A limpeza removeria ${obsoletos.length} de ${existentes.length} códigos. Nada foi gravado. Confira a planilha da TEC ou use --force-prune.`
    );
  }
  return obsoletos;
}

async function deleteObsoleteNcms(supabase, obsoletos) {
  for (let i = 0; i < obsoletos.length; i += 100) {
    const { error } = await supabase
      .from('ncm_tributos')
      .delete()
      .in('ncm', obsoletos.slice(i, i + 100));

    if (error) throw new Error(`Erro ao remover códigos extintos: ${error.message}`);
  }
  console.log(
    `Códigos extintos removidos: ${obsoletos.length}${obsoletos.length ? ` (${obsoletos.join(', ')})` : ''}`
  );
}

// ============================================================
// MAIN
// ============================================================

async function main() {
  console.log('=== Sincronização NCM x Tributos (TEC + TIPI) ===');
  console.log(DRY_RUN ? '[MODO DRY-RUN — nada será gravado no banco]\n' : '');

  const tecPath = path.join(CONFIG.TMP_DIR, 'tec.xlsx');
  const tipiPath = path.join(CONFIG.TMP_DIR, 'tipi.xlsx');
  const explicitTecPath = getArgValue('tec');
  const explicitTipiPath = getArgValue('tipi');

  const inputTecPath = DOWNLOAD
    ? await downloadFile(CONFIG.TEC_URL, tecPath)
    : resolveInputFile('TEC', explicitTecPath, CONFIG.TEC_LOCAL_PATH);
  const inputTipiPath = DOWNLOAD
    ? await downloadFile(CONFIG.TIPI_URL, tipiPath)
    : resolveInputFile('TIPI', explicitTipiPath, CONFIG.TIPI_LOCAL_PATH);

  const tecMap = parseTec(inputTecPath);
  const tipiMap = parseTipi(inputTipiPath);

  const merged = mergeData(tecMap, tipiMap);
  console.log(`\nTotal de NCMs vigentes (TEC + IPI da TIPI): ${merged.length}`);

  if (DRY_RUN) {
    console.log('\nAmostra dos 5 primeiros registros:');
    console.table(merged.slice(0, 5));
    console.log('\n[DRY-RUN] Nenhum dado foi gravado no Supabase.');
    return;
  }

  const supabase = getSupabaseClient();
  const obsoletos = await findObsoleteNcms(supabase, merged);
  await upsertBatches(supabase, merged);
  await deleteObsoleteNcms(supabase, obsoletos);

  console.log('\nSincronização concluída com sucesso.');
}

main().catch((err) => {
  console.error('\n[ERRO]', err.message);
  process.exit(1);
});
