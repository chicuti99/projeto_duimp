import {
  getClassifications,
  getList,
  getText,
} from "@/lib/classificacao-registro";

// Formato único dos relatórios em Excel e PDF, usado por todas as telas.

export type RelatorioItem = {
  produto: string;
  // "Sugestão 1 de 3", quando o mesmo produto tem mais de uma NCM possível.
  opcao: string;
  ncm: string;
  descricaoNcm: string;
  capitulo: string;
  ncmInformado: string;
  divergencia: boolean;
  confianca: string;
  risco: string;
  ii: string;
  ipi: string;
  pisCofins: string;
  tratamento: string;
  naturezaFuncional: string;
  analiseRgi: string;
  justificativa: string;
  justificativaAuditavel: string;
  observacoes: string;
  descricaoLi: string;
  descricaoDuimp: string;
  perguntas: string[];
  falsosCognatos: string[];
  alertas: string[];
};

export type Relatorio = {
  titulo: string;
  data: Date;
  itens: RelatorioItem[];
};

type Resultado = {
  natureza_funcional?: string;
  analise_rgi?: string;
  perguntas_obrigatorias?: string[];
  falsos_cognatos_alertados?: string[];
  alertas?: string[];
  classifications: unknown;
};

const ROTULOS: Record<string, string> = {
  muito_alta: "Muito alta",
  alta: "Alta",
  media: "Média",
  baixa: "Baixa",
  alto: "Alto",
  medio: "Médio",
  baixo: "Baixo",
};
const rotulo = (value: string) => ROTULOS[value] ?? value;

export const RELATORIO_AVISO =
  "Resultado gerado por IA com base na TEC e na legislação brasileira. Confirme a classificação final nas fontes oficiais antes de operações reais.";

export function itensDoResultado(
  produto: string,
  resultado: Resultado,
): RelatorioItem[] {
  const classificacoes = getClassifications(resultado.classifications);
  // "-" é como getText representa campo ausente.
  const texto = (c: Record<string, unknown>, ...keys: string[]) => {
    const value = getText(c, ...keys);
    return value === "-" ? "" : value;
  };
  const lista = (
    c: Record<string, unknown>,
    key: "perguntas_obrigatorias" | "falsos_cognatos_alertados" | "alertas",
  ) => {
    const daClassificacao = getList(c, key);
    return daClassificacao.length ? daClassificacao : (resultado[key] ?? []);
  };

  // Sem classificação (nenhuma NCM válida), o produto ainda aparece.
  return (classificacoes.length ? classificacoes : [{}]).map((c, index) => ({
    produto: produto.trim() || "Produto não informado",
    opcao:
      classificacoes.length > 1
        ? `Sugestão ${index + 1} de ${classificacoes.length}`
        : "",
    ncm: texto(c, "ncm", "ncm_sugerido") || "n/a",
    descricaoNcm:
      texto(c, "descricao", "descricao_ncm") ||
      (["", "n/a"].includes(texto(c, "ncm", "ncm_sugerido"))
        ? "NCM não identificada — classificar manualmente"
        : ""),
    capitulo: texto(c, "capitulo"),
    ncmInformado: texto(c, "ncm_informado"),
    divergencia: c.divergencia === true,
    confianca: rotulo(texto(c, "confianca")),
    risco: rotulo(texto(c, "nivel_risco")),
    ii: texto(c, "ii_aliquota", "ii"),
    ipi: texto(c, "ipi_aliquota", "ipi"),
    pisCofins: texto(c, "pis_cofins"),
    tratamento: texto(c, "tratamento_administrativo"),
    naturezaFuncional:
      texto(c, "natureza_funcional") || (resultado.natureza_funcional ?? ""),
    analiseRgi: texto(c, "analise_rgi") || (resultado.analise_rgi ?? ""),
    justificativa: texto(c, "justificativa"),
    justificativaAuditavel: texto(c, "justificativa_auditavel"),
    observacoes: texto(c, "observacoes", "observacao"),
    descricaoLi: texto(c, "descricao_li"),
    descricaoDuimp: texto(c, "descricao_duimp"),
    perguntas: lista(c, "perguntas_obrigatorias"),
    falsosCognatos: lista(c, "falsos_cognatos_alertados"),
    alertas: lista(c, "alertas"),
  }));
}

export function resumoDoRelatorio({ itens }: Relatorio) {
  return [
    { rotulo: "Classificações", valor: itens.length },
    {
      rotulo: "Divergências",
      valor: itens.filter((item) => item.divergencia).length,
    },
    {
      rotulo: "Risco alto",
      valor: itens.filter((item) => item.risco === "Alto").length,
    },
    {
      rotulo: "Sem NCM",
      valor: itens.filter((item) => item.ncm === "n/a").length,
    },
  ];
}

export function formatarDataHora(data: Date) {
  return new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "short",
    timeStyle: "short",
  }).format(data);
}

export function nomeDoArquivo(relatorio: Relatorio, extensao: "xlsx" | "pdf") {
  const base = relatorio.titulo
    .replace(/\.(xlsx|xls|csv|pdf)$/i, "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/gi, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase()
    .slice(0, 60)
    .replace(/-+$/, "");
  const data = [
    relatorio.data.getFullYear(),
    String(relatorio.data.getMonth() + 1).padStart(2, "0"),
    String(relatorio.data.getDate()).padStart(2, "0"),
  ].join("-");
  return `classificacao-ncm-${base || "produtos"}-${data}.${extensao}`;
}
