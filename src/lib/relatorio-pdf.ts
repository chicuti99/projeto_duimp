import { jsPDF } from "jspdf";
import { autoTable, type RowInput } from "jspdf-autotable";
import fonteNormalUrl from "@/assets/fonts/DejaVuSansCondensed.ttf?url";
import fonteNegritoUrl from "@/assets/fonts/DejaVuSansCondensed-Bold.ttf?url";
import {
  RELATORIO_AVISO,
  formatarDataHora,
  resumoDoRelatorio,
  type Relatorio,
  type RelatorioItem,
} from "@/lib/relatorio";

// As fontes padrão de PDF não têm Ω, ℃, Φ etc., comuns em descrição técnica.
const FONTE = "DejaVu";
const AZUL: [number, number, number] = [0, 79, 139];
const AZUL_CLARO: [number, number, number] = [230, 241, 250];
const ZEBRA: [number, number, number] = [247, 250, 252];
const BORDA: [number, number, number] = [213, 222, 231];
const TEXTO: [number, number, number] = [31, 41, 51];
const CINZA: [number, number, number] = [91, 107, 123];
const VERMELHO: [number, number, number] = [180, 35, 24];
const MARGEM = 12;
const TOPO = 16;
const RODAPE = 16;

async function carregarFonte(url: string) {
  const response = await fetch(url);
  if (!response.ok)
    throw new Error("Não foi possível carregar a fonte do PDF.");
  const bytes = new Uint8Array(await response.arrayBuffer());
  let binario = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binario += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binario);
}

export async function gerarPdf(relatorio: Relatorio) {
  const [normal, negrito] = await Promise.all([
    carregarFonte(fonteNormalUrl),
    carregarFonte(fonteNegritoUrl),
  ]);
  const doc = new jsPDF({ unit: "mm", format: "a4", compress: true });
  doc.addFileToVFS("normal.ttf", normal);
  doc.addFont("normal.ttf", FONTE, "normal");
  doc.addFileToVFS("negrito.ttf", negrito);
  doc.addFont("negrito.ttf", FONTE, "bold");
  doc.setFont(FONTE, "normal");
  doc.setProperties({
    title: `Classificação fiscal — ${relatorio.titulo}`,
    author: "FC Comércio Exterior",
  });

  const largura = doc.internal.pageSize.getWidth();
  const altura = doc.internal.pageSize.getHeight();
  const util = largura - MARGEM * 2;

  // Caracteres que a fonte não tem (chinês, por exemplo) sairiam como lixo.
  const metadata = (
    doc.getFont() as unknown as {
      metadata: { characterToGlyph: (code: number) => number };
    }
  ).metadata;
  let omitiu = false;
  const limpar = (value: string) => {
    let texto = "";
    for (const char of value.replace(/\r/g, "").replace(/\t/g, " ")) {
      const code = char.codePointAt(0)!;
      if (
        char === "\n" ||
        (code <= 0xffff && metadata.characterToGlyph(code))
      ) {
        texto += char;
      } else if (code > 0x1f) {
        omitiu = true;
        if (!texto.endsWith("[?]")) texto += "[?]";
      }
    }
    return texto;
  };
  const cor = (rgb: [number, number, number]) => doc.setTextColor(...rgb);

  // Capa compacta: faixa de título e indicadores.
  doc.setFontSize(10);
  const titulo = doc
    .splitTextToSize(limpar(relatorio.titulo), util)
    .slice(0, 3) as string[];
  const faixa = 25 + titulo.length * 4.6;
  doc.setFillColor(...AZUL);
  doc.rect(0, 0, largura, faixa, "F");
  cor([255, 255, 255]);
  doc.setFontSize(8.5);
  doc.text("FC Comércio Exterior", MARGEM, 9);
  doc.text(formatarDataHora(relatorio.data), largura - MARGEM, 9, {
    align: "right",
  });
  doc.setFont(FONTE, "bold");
  doc.setFontSize(16);
  doc.text("Classificação fiscal — NCM", MARGEM, 18);
  doc.setFont(FONTE, "normal");
  doc.setFontSize(10);
  doc.text(titulo, MARGEM, 25);

  const indicadores = resumoDoRelatorio(relatorio);
  const espaco = 4;
  const larguraCard =
    (util - espaco * (indicadores.length - 1)) / indicadores.length;
  indicadores.forEach(({ rotulo, valor }, index) => {
    const x = MARGEM + index * (larguraCard + espaco);
    doc.setFillColor(...AZUL_CLARO);
    doc.roundedRect(x, faixa + 6, larguraCard, 16, 1.5, 1.5, "F");
    doc.setFont(FONTE, "bold");
    doc.setFontSize(14);
    cor(index > 0 && valor > 0 ? VERMELHO : AZUL);
    doc.text(String(valor), x + 4, faixa + 13);
    doc.setFont(FONTE, "normal");
    doc.setFontSize(8);
    cor(CINZA);
    doc.text(rotulo, x + 4, faixa + 18.5);
  });

  const estilos = {
    font: FONTE,
    fontSize: 8,
    textColor: TEXTO,
    lineColor: BORDA,
    lineWidth: 0.1,
    cellPadding: 1.8,
    overflow: "linebreak" as const,
  };
  const margin = { left: MARGEM, right: MARGEM, top: TOPO, bottom: RODAPE };
  const fimDaTabela = () =>
    (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable
      .finalY;

  autoTable(doc, {
    startY: faixa + 28,
    margin,
    styles: estilos,
    headStyles: { fillColor: AZUL, textColor: 255, fontStyle: "bold" },
    alternateRowStyles: { fillColor: ZEBRA },
    rowPageBreak: "avoid",
    head: [
      [
        "Nº",
        "Produto",
        "NCM",
        "Confiança",
        "Risco",
        "II",
        "IPI",
        "PIS / COFINS",
      ],
    ],
    body: relatorio.itens.map((item, index) => [
      String(index + 1),
      limpar(
        [
          item.opcao ? `${item.produto} (${item.opcao})` : item.produto,
          item.divergencia && `Diverge da NCM informada: ${item.ncmInformado}`,
        ]
          .filter(Boolean)
          .join("\n"),
      ),
      item.ncm,
      item.confianca || "—",
      item.risco || "—",
      item.ii || "—",
      item.ipi || "—",
      item.pisCofins.replace(" / ", "\n") || "—",
    ]),
    columnStyles: {
      0: { cellWidth: 9, halign: "center" },
      2: { cellWidth: 21, fontStyle: "bold", textColor: AZUL },
      3: { cellWidth: 19 },
      4: { cellWidth: 14 },
      5: { cellWidth: 17 },
      6: { cellWidth: 17 },
      7: { cellWidth: 26 },
    },
    didParseCell: ({ section, column, row, cell }) => {
      if (section !== "body") return;
      const item = relatorio.itens[row.index];
      if (
        (column.index === 4 && item.risco === "Alto") ||
        (column.index === 2 && (item.divergencia || item.ncm === "n/a"))
      ) {
        cell.styles.textColor = VERMELHO;
        cell.styles.fontStyle = "bold";
      }
    },
  });

  // Análise completa, um bloco por item.
  let y = fimDaTabela() + 12;
  if (y > altura / 2) {
    doc.addPage();
    y = TOPO + 4;
  }
  doc.setFont(FONTE, "bold");
  doc.setFontSize(13);
  cor(AZUL);
  doc.text("Análise por item", MARGEM, y);
  y += 5;
  relatorio.itens.forEach((item, index) => {
    // Não deixa o título de um item sozinho no fim da página.
    if (y > altura - RODAPE - 45) {
      doc.addPage();
      y = TOPO;
    }
    autoTable(doc, {
      startY: y,
      margin,
      styles: { ...estilos, valign: "top" },
      theme: "grid",
      headStyles: { fillColor: AZUL, textColor: 255, fontStyle: "bold" },
      head: [
        [
          {
            content: limpar(
              `${index + 1}. ${item.produto}${item.opcao ? ` (${item.opcao})` : ""}`,
            ),
            styles: { fontSize: 9 },
          },
          {
            content: item.ncm,
            styles: { halign: "right", valign: "middle", fontSize: 10 },
          },
        ],
      ],
      body: [],
      columnStyles: { 1: { cellWidth: 28 } },
      showHead: "firstPage",
    });
    autoTable(doc, {
      startY: fimDaTabela(),
      margin,
      styles: { ...estilos, valign: "top" },
      theme: "grid",
      body: camposDoItem(item, limpar),
      columnStyles: {
        0: {
          cellWidth: 38,
          fontStyle: "bold",
          fillColor: AZUL_CLARO,
          textColor: AZUL,
        },
      },
    });
    y = fimDaTabela() + 7;
  });

  if (y > altura - RODAPE - 14) {
    doc.addPage();
    y = TOPO + 4;
  }
  doc.setFont(FONTE, "normal");
  doc.setFontSize(7.5);
  cor(CINZA);
  const notas = [
    RELATORIO_AVISO,
    omitiu &&
      "[?] indica caracteres que não puderam ser exibidos no PDF, como ideogramas. O Excel traz o texto original.",
  ].filter((nota): nota is string => Boolean(nota));
  doc.text(
    notas.flatMap((nota) => doc.splitTextToSize(nota, util) as string[]),
    MARGEM,
    y,
  );

  const paginas = doc.getNumberOfPages();
  for (let pagina = 1; pagina <= paginas; pagina++) {
    doc.setPage(pagina);
    doc.setDrawColor(...BORDA);
    doc.setLineWidth(0.2);
    doc.line(MARGEM, altura - 11, largura - MARGEM, altura - 11);
    doc.setFont(FONTE, "normal");
    doc.setFontSize(7.5);
    cor(CINZA);
    doc.text("FC Comércio Exterior", MARGEM, altura - 7);
    doc.text(`Página ${pagina} de ${paginas}`, largura - MARGEM, altura - 7, {
      align: "right",
    });
  }
  return doc.output("blob");
}

function camposDoItem(
  item: RelatorioItem,
  limpar: (value: string) => string,
): RowInput[] {
  const lista = (itens: string[]) => itens.map((i) => `• ${i}`).join("\n");
  const juntar = (...partes: string[]) =>
    partes.filter(Boolean).join("   ·   ");
  const campos: [string, string][] = [
    ["Descrição da NCM", item.descricaoNcm],
    ["Capítulo", item.capitulo],
    [
      "NCM informada",
      item.ncmInformado &&
        `${item.ncmInformado}${item.divergencia ? " (diverge da sugerida)" : ""}`,
    ],
    [
      "Avaliação",
      juntar(
        item.confianca && `Confiança: ${item.confianca}`,
        item.risco && `Risco fiscal: ${item.risco}`,
      ),
    ],
    [
      "Tributos",
      juntar(
        item.ii && `II: ${item.ii}`,
        item.ipi && `IPI: ${item.ipi}`,
        item.pisCofins,
      ),
    ],
    ["Tratamento administrativo", item.tratamento],
    ["Natureza funcional", item.naturezaFuncional],
    ["Análise RGI", item.analiseRgi],
    ["Justificativa", item.justificativa],
    // Nas NCMs corrigidas as três justificativas são o mesmo texto.
    [
      "Justificativa auditável",
      item.justificativaAuditavel === item.justificativa
        ? ""
        : item.justificativaAuditavel,
    ],
    ["Observações", item.observacoes],
    ["Perguntas a responder", lista(item.perguntas)],
    ["Falsos cognatos", lista(item.falsosCognatos)],
    ["Alertas", lista(item.alertas)],
    ["Descrição para LI", item.descricaoLi],
    ["Descrição para DUIMP / Catálogo", item.descricaoDuimp],
  ];
  return campos
    .filter(([, valor]) => valor)
    .map(([rotulo, valor]) => [rotulo, limpar(valor)]);
}
