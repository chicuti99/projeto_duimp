import ExcelJS from "exceljs";
import {
  RELATORIO_AVISO,
  formatarDataHora,
  resumoDoRelatorio,
  type Relatorio,
  type RelatorioItem,
} from "@/lib/relatorio";

const AZUL = "FF004F8B";
const AZUL_CLARO = "FFE6F1FA";
const ZEBRA = "FFF7FAFC";
const BORDA = "FFD5DEE7";
const CINZA = "FF5B6B7B";
const VERMELHO = "FFB42318";
const VERMELHO_CLARO = "FFFDECEA";
const FONTE = "Calibri";
// Limite de caracteres por célula do Excel.
const MAX_CELULA = 32_767;

type Coluna = {
  titulo: string;
  largura: number;
  valor: (item: RelatorioItem, index: number) => string | number;
  centro?: boolean;
};

const fundo = (argb: string): ExcelJS.Fill => ({
  type: "pattern",
  pattern: "solid",
  fgColor: { argb },
});
const lista = (itens: string[]) => itens.map((item) => `• ${item}`).join("\n");
const produto = (item: RelatorioItem) =>
  item.opcao ? `${item.produto}\n(${item.opcao})` : item.produto;

const IDENTIFICACAO: Coluna[] = [
  { titulo: "Nº", largura: 6, valor: (_, index) => index + 1, centro: true },
  { titulo: "Produto", largura: 44, valor: produto },
  {
    titulo: "NCM sugerida",
    largura: 15,
    valor: (item) => item.ncm,
    centro: true,
  },
];

const ABAS: { nome: string; colunas: Coluna[] }[] = [
  {
    nome: "Resumo",
    colunas: [
      ...IDENTIFICACAO,
      { titulo: "Descrição da NCM", largura: 42, valor: (i) => i.descricaoNcm },
      {
        titulo: "NCM informada",
        largura: 15,
        valor: (i) => i.ncmInformado,
        centro: true,
      },
      {
        titulo: "Divergência",
        largura: 13,
        valor: (i) => (i.divergencia ? "Sim" : "Não"),
        centro: true,
      },
      {
        titulo: "Confiança",
        largura: 12,
        valor: (i) => i.confianca,
        centro: true,
      },
      {
        titulo: "Risco fiscal",
        largura: 12,
        valor: (i) => i.risco,
        centro: true,
      },
      { titulo: "II", largura: 11, valor: (i) => i.ii, centro: true },
      { titulo: "IPI", largura: 11, valor: (i) => i.ipi, centro: true },
      { titulo: "PIS / COFINS", largura: 27, valor: (i) => i.pisCofins },
      {
        titulo: "Tratamento administrativo",
        largura: 36,
        valor: (i) => i.tratamento,
      },
    ],
  },
  {
    nome: "Análise",
    colunas: [
      ...IDENTIFICACAO,
      { titulo: "Capítulo", largura: 28, valor: (i) => i.capitulo },
      {
        titulo: "Natureza funcional",
        largura: 32,
        valor: (i) => i.naturezaFuncional,
      },
      { titulo: "Análise RGI", largura: 55, valor: (i) => i.analiseRgi },
      { titulo: "Justificativa", largura: 55, valor: (i) => i.justificativa },
      {
        titulo: "Justificativa auditável",
        largura: 55,
        valor: (i) => i.justificativaAuditavel,
      },
      { titulo: "Observações", largura: 40, valor: (i) => i.observacoes },
      {
        titulo: "Perguntas a responder",
        largura: 45,
        valor: (i) => lista(i.perguntas),
      },
      {
        titulo: "Falsos cognatos",
        largura: 40,
        valor: (i) => lista(i.falsosCognatos),
      },
      { titulo: "Alertas", largura: 45, valor: (i) => lista(i.alertas) },
    ],
  },
  {
    nome: "LI e DUIMP",
    colunas: [
      ...IDENTIFICACAO,
      {
        titulo: "Descrição sugerida — LI",
        largura: 75,
        valor: (i) => i.descricaoLi,
      },
      {
        titulo: "Descrição sugerida — DUIMP / Catálogo",
        largura: 75,
        valor: (i) => i.descricaoDuimp,
      },
    ],
  },
];

// O Excel não ajusta sozinho a altura de linhas geradas por programa.
function alturaDaLinha(valores: (string | number)[], colunas: Coluna[]) {
  const linhas = valores.map((valor, index) =>
    String(valor)
      .split("\n")
      .reduce(
        (total, parte) =>
          total +
          Math.max(
            1,
            Math.ceil(parte.length / (colunas[index].largura * 1.05)),
          ),
        0,
      ),
  );
  // 409 é a altura máxima de linha aceita pelo Excel.
  return Math.min(409, Math.max(20, Math.max(...linhas) * 14 + 6));
}

function montarAba(
  workbook: ExcelJS.Workbook,
  relatorio: Relatorio,
  nome: string,
  colunas: Coluna[],
) {
  const sheet = workbook.addWorksheet(nome, {
    properties: { tabColor: { argb: AZUL } },
    pageSetup: {
      paperSize: 9,
      orientation: "landscape",
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      margins: {
        left: 0.4,
        right: 0.4,
        top: 0.5,
        bottom: 0.6,
        header: 0.2,
        footer: 0.3,
      },
    },
    headerFooter: { oddFooter: "&L&8FC Comércio Exterior&R&8Página &P de &N" },
  });
  colunas.forEach((coluna, index) => {
    sheet.getColumn(index + 1).width = coluna.largura;
  });

  const ultima = colunas.length;
  // Título e textos ficam mesclados só até onde a tela costuma mostrar.
  const faixa = (row: number, texto: string, estilo: Partial<ExcelJS.Font>) => {
    const cell = sheet.getCell(row, 1);
    sheet.mergeCells(row, 1, row, Math.min(ultima, 5));
    cell.value = texto;
    cell.font = { name: FONTE, ...estilo };
    cell.alignment = { vertical: "middle", wrapText: true, indent: 1 };
  };
  for (const row of [1, 2]) {
    for (let col = 1; col <= ultima; col++) {
      sheet.getCell(row, col).fill = fundo(AZUL);
    }
  }
  faixa(1, "Classificação fiscal — NCM", {
    size: 16,
    bold: true,
    color: { argb: "FFFFFFFF" },
  });
  sheet.getRow(1).height = 30;
  faixa(
    2,
    `${relatorio.titulo}  ·  ${formatarDataHora(relatorio.data)}`.slice(0, 300),
    { size: 11, color: { argb: "FFFFFFFF" } },
  );
  sheet.getRow(2).height = relatorio.titulo.length > 90 ? 36 : 22;
  faixa(
    3,
    resumoDoRelatorio(relatorio)
      .map(({ rotulo, valor }) => `${rotulo}: ${valor}`)
      .join("     "),
    { size: 11, bold: true, color: { argb: AZUL } },
  );
  sheet.getRow(3).height = 24;

  const cabecalho = 5;
  const headerRow = sheet.getRow(cabecalho);
  headerRow.height = 30;
  colunas.forEach((coluna, index) => {
    const cell = headerRow.getCell(index + 1);
    cell.value = coluna.titulo;
    cell.font = {
      name: FONTE,
      size: 11,
      bold: true,
      color: { argb: "FFFFFFFF" },
    };
    cell.fill = fundo(AZUL);
    cell.alignment = {
      vertical: "middle",
      horizontal: coluna.centro ? "center" : "left",
      wrapText: true,
    };
  });

  relatorio.itens.forEach((item, itemIndex) => {
    const row = sheet.getRow(cabecalho + 1 + itemIndex);
    const valores = colunas.map((coluna) => coluna.valor(item, itemIndex));
    row.height = alturaDaLinha(valores, colunas);
    colunas.forEach((coluna, index) => {
      const cell = row.getCell(index + 1);
      const valor = valores[index];
      cell.value =
        typeof valor === "string" ? valor.slice(0, MAX_CELULA) || "—" : valor;
      const ehNcm = coluna.titulo === "NCM sugerida";
      const alerta =
        (coluna.titulo === "Divergência" && item.divergencia) ||
        (coluna.titulo === "Risco fiscal" && item.risco === "Alto") ||
        (ehNcm && item.ncm === "n/a");
      cell.font = {
        name: FONTE,
        size: 10,
        bold: ehNcm || alerta,
        color: { argb: alerta ? VERMELHO : ehNcm ? AZUL : "FF1F2933" },
      };
      cell.fill = fundo(
        alerta
          ? VERMELHO_CLARO
          : ehNcm
            ? AZUL_CLARO
            : itemIndex % 2
              ? ZEBRA
              : "FFFFFFFF",
      );
      cell.alignment = {
        vertical: "top",
        horizontal: coluna.centro ? "center" : "left",
        wrapText: true,
      };
      const linha = { style: "thin" as const, color: { argb: BORDA } };
      cell.border = { top: linha, left: linha, bottom: linha, right: linha };
    });
  });

  const fim = cabecalho + relatorio.itens.length;
  sheet.autoFilter = {
    from: { row: cabecalho, column: 1 },
    to: { row: fim, column: ultima },
  };
  sheet.views = [
    { state: "frozen", xSplit: 3, ySplit: cabecalho, showGridLines: false },
  ];
  sheet.pageSetup.printTitlesRow = `${cabecalho}:${cabecalho}`;
  faixa(fim + 2, RELATORIO_AVISO, {
    size: 9,
    italic: true,
    color: { argb: CINZA },
  });
  sheet.getRow(fim + 2).height = 28;
}

export async function gerarExcel(relatorio: Relatorio) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "FC Comércio Exterior";
  workbook.created = new Date();
  for (const { nome, colunas } of ABAS) {
    montarAba(workbook, relatorio, nome, colunas);
  }
  const buffer = await workbook.xlsx.writeBuffer();
  return new Blob([buffer as ArrayBuffer], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
}
