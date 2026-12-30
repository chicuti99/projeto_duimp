import { useEffect, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft, ChevronDown, ChevronRight, Loader2 } from "lucide-react";
import {
  ArquivosOriginais,
  ResultadoDetalhe,
  type Anexo,
} from "@/components/HistoricoDetalhe";
import { getClassifications, getText } from "@/lib/classificacao-registro";
import { ExportarRelatorio } from "@/components/ExportarRelatorio";
import { itensDoResultado } from "@/lib/relatorio";
import { AuthGuardFallback, RequireAuth } from "@/components/RequireAuth";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Toaster } from "@/components/ui/sonner";
import { supabase } from "@/integrations/supabase/client";
import { carregarDocumento, formatarData } from "@/lib/historico";

export const Route = createFileRoute("/historico/documento/$searchId")({
  component: HistoricoDocumentoPage,
  // Tela interna — sem SSR pra não vazar o HTML já renderizado pra quem
  // acessa a URL direto sem estar logado (ver classificacao.tsx).
  ssr: false,
  pendingComponent: AuthGuardFallback,
  head: () => ({
    meta: [{ title: "FC Comércio Exterior — Documento do Histórico" }],
  }),
});

type Dados = NonNullable<Awaited<ReturnType<typeof carregarDocumento>>> & {
  anexos: Anexo[];
};

function HistoricoDocumentoPage() {
  const { searchId } = Route.useParams();
  const [dados, setDados] = useState<Dados | null>(null);
  const [error, setError] = useState("");
  const [abertos, setAbertos] = useState<Set<string>>(new Set());

  useEffect(() => {
    let cancelled = false;

    async function carregar() {
      setDados(null);
      setError("");
      setAbertos(new Set());
      try {
        const [carregado, { data: search }] = await Promise.all([
          carregarDocumento(searchId),
          supabase
            .from("ncm_searches")
            .select("atributos")
            .eq("id", searchId)
            .maybeSingle(),
        ]);
        if (cancelled) return;
        if (!carregado) {
          setError("Documento não encontrado.");
          return;
        }
        const atributos = search?.atributos as { anexos?: Anexo[] } | null;
        setDados({ ...carregado, anexos: atributos?.anexos ?? [] });
      } catch (e) {
        if (cancelled) return;
        console.error("Erro ao carregar documento:", e);
        setError("Não foi possível carregar o documento.");
      }
    }

    carregar();
    return () => {
      cancelled = true;
    };
  }, [searchId]);

  const linhas = (dados?.documento.itens ?? []).map((item) => {
    const resultado = dados?.resultados.get(item.id);
    const classificacao =
      getClassifications(resultado?.classifications)[0] ?? {};
    return {
      item,
      resultado,
      ncm: getText(classificacao, "ncm", "ncm_sugerido"),
      descricaoNcm: getText(classificacao, "descricao", "descricao_ncm"),
      ncmInformado: getText(classificacao, "ncm_informado"),
      confianca: getText(classificacao, "confianca").replace("_", " "),
      risco: getText(classificacao, "nivel_risco"),
      diverge: classificacao.divergencia === true,
    };
  });
  const divergencias = linhas.filter((linha) => linha.diverge).length;
  const riscoAlto = linhas.filter((linha) => linha.risco === "alto").length;
  const todosAbertos = linhas.length > 0 && abertos.size === linhas.length;

  function alternar(id: string) {
    setAbertos((atual) => {
      const proximo = new Set(atual);
      if (!proximo.delete(id)) proximo.add(id);
      return proximo;
    });
  }

  return (
    <RequireAuth>
      <div className="min-h-screen bg-background">
        <Toaster richColors position="top-center" />

        <header className="border-b border-border/60 bg-background/80 backdrop-blur sticky top-0 z-10">
          <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4">
            <div>
              <div className="font-bold leading-tight">
                FC Comércio Exterior
              </div>
              <div className="text-xs text-muted-foreground leading-tight">
                Documento do histórico
              </div>
            </div>
            <Button asChild variant="outline" size="sm">
              <Link to="/historico">
                <ArrowLeft className="h-4 w-4" />
                Voltar
              </Link>
            </Button>
          </div>
        </header>

        <main className="px-4 py-12">
          <Card className="mx-auto max-w-5xl border-border/60 shadow-sm">
            <CardHeader>
              <CardTitle className="text-2xl break-words">
                {dados?.documento.titulo ?? "Documento"}
              </CardTitle>
              {dados && (
                <CardDescription>
                  {formatarData(dados.documento.created_at)} · {linhas.length}{" "}
                  {linhas.length === 1 ? "item" : "itens"} · {divergencias}{" "}
                  divergência(s) · {riscoAlto} com risco alto
                </CardDescription>
              )}
            </CardHeader>
            <CardContent className="space-y-4">
              {error ? (
                <div className="rounded-lg border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
                  {error}
                </div>
              ) : !dados ? (
                <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Carregando documento...
                </div>
              ) : (
                <>
                  <ArquivosOriginais
                    searchId={searchId}
                    anexos={dados.anexos}
                  />

                  <div className="flex flex-wrap items-center gap-2">
                    <p className="mr-auto text-sm text-muted-foreground">
                      Clique em um item para ver a análise completa.
                    </p>
                    <ExportarRelatorio
                      getRelatorio={() => ({
                        titulo: dados.documento.titulo,
                        data: new Date(dados.documento.created_at),
                        itens: linhas.flatMap(({ item, resultado }) =>
                          itensDoResultado(
                            item.query,
                            resultado ?? { classifications: [] },
                          ),
                        ),
                      })}
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        setAbertos(
                          todosAbertos
                            ? new Set()
                            : new Set(linhas.map(({ item }) => item.id)),
                        )
                      }
                    >
                      {todosAbertos ? "Recolher todos" : "Expandir todos"}
                    </Button>
                  </div>

                  <div className="divide-y rounded-lg border border-border/60">
                    {linhas.map((linha, index) => {
                      const aberto = abertos.has(linha.item.id);
                      return (
                        <div key={linha.item.id}>
                          <button
                            type="button"
                            aria-expanded={aberto}
                            onClick={() => alternar(linha.item.id)}
                            className="flex w-full items-start gap-3 px-4 py-3 text-left text-sm hover:bg-muted/30"
                          >
                            {aberto ? (
                              <ChevronDown className="mt-0.5 h-4 w-4 shrink-0" />
                            ) : (
                              <ChevronRight className="mt-0.5 h-4 w-4 shrink-0" />
                            )}
                            <span className="w-7 shrink-0 text-right text-muted-foreground">
                              {index + 1}
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block break-words font-medium">
                                {linha.item.query}
                              </span>
                              <span className="block break-words text-xs text-muted-foreground">
                                {linha.descricaoNcm}
                              </span>
                              <span className="mt-1 flex flex-wrap gap-1">
                                <Badge variant="secondary">
                                  Confiança: {linha.confianca}
                                </Badge>
                                <Badge
                                  variant={
                                    linha.risco === "alto"
                                      ? "destructive"
                                      : "secondary"
                                  }
                                >
                                  Risco: {linha.risco}
                                </Badge>
                                {linha.diverge && (
                                  <Badge variant="destructive">
                                    Diverge do informado ({linha.ncmInformado})
                                  </Badge>
                                )}
                              </span>
                            </span>
                            <span className="shrink-0 font-mono font-semibold">
                              {linha.ncm}
                            </span>
                          </button>
                          {aberto && (
                            <div className="bg-muted/10 px-4 pb-4 pt-1">
                              {linha.resultado ? (
                                <ResultadoDetalhe result={linha.resultado} />
                              ) : (
                                <p className="text-sm text-muted-foreground">
                                  Nenhum resultado encontrado para este item.
                                </p>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </CardContent>
          </Card>
        </main>
      </div>
    </RequireAuth>
  );
}
