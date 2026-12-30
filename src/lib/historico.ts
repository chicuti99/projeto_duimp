import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";

// O banco guarda uma pesquisa por item. Aqui os itens de um mesmo lote voltam a
// ser um documento só, que é como o usuário procura e revisa.

export type HistoricoRow = {
  id: string;
  query: string;
  created_at: string;
  origem: string | null;
  lote_id: string | null;
  documento: string | null;
  arquivo: string | null;
  total: string | null;
  indice: string | null;
};

export type HistoricoDocumento = {
  // Id do primeiro item; identifica o documento na URL.
  id: string;
  titulo: string;
  created_at: string;
  emLote: boolean;
  itens: HistoricoRow[];
};

const COLUNAS =
  "id, query, created_at, origem:atributos->>origem, lote_id:atributos->>lote_id, documento:atributos->>documento, arquivo:atributos->anexos->0->>name, total:atributos->>total_itens_lote, indice:atributos->>indice_item_lote";
const PAGINA = 1000;
const ORIGEM_LOTE = "classificacao_em_lote";
// Os itens de um lote são gravados em sequência, com frações de segundo entre
// eles; a folga cobre lentidão do banco.
const INTERVALO_MAXIMO_MS = 60_000;

const indiceDe = (row: HistoricoRow) => Number(row.indice ?? 0);

function tituloDe(itens: HistoricoRow[], emLote: boolean) {
  const [primeiro] = itens;
  const consulta = primeiro.query?.trim() || "Consulta não informada";
  if (!emLote) return consulta;
  const nome = primeiro.documento || primeiro.arquivo;
  if (nome) return nome;
  return itens.length > 1
    ? `${consulta} e mais ${itens.length - 1} ${itens.length === 2 ? "item" : "itens"}`
    : consulta;
}

/** Devolve os documentos do mais recente para o mais antigo. */
export function agruparPorDocumento(
  rows: HistoricoRow[],
): HistoricoDocumento[] {
  const ordenadas = [...rows].sort(
    (a, b) =>
      Date.parse(a.created_at) - Date.parse(b.created_at) ||
      indiceDe(a) - indiceDe(b),
  );
  const grupos: HistoricoRow[][] = [];
  const porLoteId = new Map<string, HistoricoRow[]>();
  // Lotes salvos antes de existir lote_id: a sequência dos índices, o total e
  // a proximidade de horário dizem quais itens foram salvos juntos.
  let abertos: HistoricoRow[][] = [];

  for (const row of ordenadas) {
    if (row.origem !== ORIGEM_LOTE) {
      grupos.push([row]);
      continue;
    }
    if (row.lote_id) {
      const grupo = porLoteId.get(row.lote_id);
      if (grupo) grupo.push(row);
      else {
        const novo = [row];
        porLoteId.set(row.lote_id, novo);
        grupos.push(novo);
      }
      continue;
    }

    abertos = abertos.filter(
      (grupo) =>
        Date.parse(row.created_at) -
          Date.parse(grupo[grupo.length - 1].created_at) <=
        INTERVALO_MAXIMO_MS,
    );
    const grupo = [...abertos].reverse().find(
      (itens) =>
        itens[0].total === row.total &&
        indiceDe(itens[itens.length - 1]) < indiceDe(row),
    );
    if (grupo) grupo.push(row);
    else {
      const novo = [row];
      abertos.push(novo);
      grupos.push(novo);
    }
  }

  return grupos
    .map((grupo) => {
      const itens = grupo.sort((a, b) => indiceDe(a) - indiceDe(b));
      const emLote = itens[0].origem === ORIGEM_LOTE;
      return {
        id: itens[0].id,
        titulo: tituloDe(itens, emLote),
        created_at: itens[0].created_at,
        emLote,
        itens,
      };
    })
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
}

// A API devolve no máximo 1000 linhas por consulta.
async function buscarTodas(
  consulta: (de: number, ate: number) => PromiseLike<{
    data: unknown;
    error: { message: string } | null;
  }>,
) {
  const rows: HistoricoRow[] = [];
  for (;;) {
    const { data, error } = await consulta(
      rows.length,
      rows.length + PAGINA - 1,
    );
    if (error) throw new Error(error.message);
    const pagina = (data ?? []) as HistoricoRow[];
    rows.push(...pagina);
    if (pagina.length < PAGINA) return rows;
  }
}

export async function carregarDocumentos() {
  const rows = await buscarTodas((de, ate) =>
    supabase
      .from("ncm_searches")
      .select(COLUNAS)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(de, ate),
  );
  return agruparPorDocumento(rows);
}

export type ResultadoRow = Tables<"ncm_results">;

export async function carregarDocumento(searchId: string) {
  const { data, error } = await supabase
    .from("ncm_searches")
    .select(COLUNAS)
    .eq("id", searchId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  const base = data as unknown as HistoricoRow | null;
  if (!base) return null;

  const rows = await buscarTodas((de, ate) => {
    const consulta = supabase.from("ncm_searches").select(COLUNAS);
    const doLote = base.lote_id
      ? consulta.eq("atributos->>lote_id", base.lote_id)
      : consulta
          .eq("atributos->>origem", ORIGEM_LOTE)
          .gte("created_at", base.created_at)
          // Um lote antigo nunca dura mais que isto, mesmo com folga máxima.
          .lte(
            "created_at",
            new Date(
              Date.parse(base.created_at) +
                INTERVALO_MAXIMO_MS * Math.max(1, Number(base.total ?? 1)),
            ).toISOString(),
          );
    return doLote.order("created_at").order("id").range(de, ate);
  });
  const documento =
    agruparPorDocumento(rows).find((doc) =>
      doc.itens.some((item) => item.id === searchId),
    ) ?? agruparPorDocumento([base])[0];

  const ids = documento.itens.map((item) => item.id);
  const lotes: string[][] = [];
  for (let i = 0; i < ids.length; i += 100) lotes.push(ids.slice(i, i + 100));
  const respostas = await Promise.all(
    lotes.map((search_ids) =>
      supabase
        .from("ncm_results")
        .select("*")
        .in("search_id", search_ids)
        .order("created_at"),
    ),
  );

  // Em ordem crescente, o resultado mais recente de cada item prevalece.
  const resultados = new Map<string, ResultadoRow>();
  for (const resposta of respostas) {
    if (resposta.error) throw new Error(resposta.error.message);
    for (const row of (resposta.data ?? []) as ResultadoRow[]) {
      resultados.set(row.search_id, row);
    }
  }
  return { documento, resultados };
}

export function formatarData(value: string) {
  const data = new Date(value);
  return Number.isNaN(data.getTime())
    ? ""
    : new Intl.DateTimeFormat("pt-BR", {
        dateStyle: "short",
        timeStyle: "short",
      }).format(data);
}
