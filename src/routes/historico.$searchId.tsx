import { useEffect, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  ArquivosOriginais,
  ResultadoDetalhe,
  type Anexo,
} from "@/components/HistoricoDetalhe";
import { ExportarRelatorio } from "@/components/ExportarRelatorio";
import { itensDoResultado } from "@/lib/relatorio";
import { RequireAuth, AuthGuardFallback } from "@/components/RequireAuth";
import { Toaster } from "@/components/ui/sonner";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";
import { ArrowLeft, Loader2 } from "lucide-react";

type SearchRow = Tables<"ncm_searches">;
type NcmResultRow = Tables<"ncm_results">;

export const Route = createFileRoute("/historico/$searchId")({
  component: HistoricoDetailPage,
  // Tela interna — sem SSR pra não vazar o HTML já renderizado pra quem
  // acessa a URL direto sem estar logado (ver classificacao.tsx).
  ssr: false,
  pendingComponent: AuthGuardFallback,
  head: () => ({
    meta: [{ title: "FC Comércio Exterior — Detalhe do Histórico" }],
  }),
});

function HistoricoDetailPage() {
  const { searchId } = Route.useParams();
  const [search, setSearch] = useState<SearchRow | null>(null);
  const [result, setResult] = useState<NcmResultRow | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const anexos =
    (search?.atributos as { anexos?: Anexo[] } | null | undefined)?.anexos ??
    [];

  useEffect(() => {
    let cancelled = false;

    async function loadDetail() {
      setLoading(true);
      setError("");

      const [searchResponse, resultResponse] = await Promise.all([
        supabase
          .from("ncm_searches")
          .select("id, query, atributos, created_at")
          .eq("id", searchId)
          .maybeSingle(),
        supabase
          .from("ncm_results")
          .select(
            "id, search_id, natureza_funcional, nivel_dados, confianca_maxima_permitida, analise_rgi, perguntas_obrigatorias, falsos_cognatos_alertados, sugestoes_pesquisa, alertas, classifications, created_at",
          )
          .eq("search_id", searchId)
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle(),
      ]);

      if (cancelled) return;

      if (searchResponse.error) {
        setError("Não foi possível carregar a consulta.");
      } else if (!searchResponse.data) {
        setError("Consulta não encontrada.");
      } else {
        setSearch(searchResponse.data as SearchRow);
      }

      if (resultResponse.error) {
        setError("Não foi possível carregar o resultado relacionado.");
      } else if (resultResponse.data) {
        setResult(resultResponse.data as NcmResultRow);
      }

      setLoading(false);
    }

    loadDetail();

    return () => {
      cancelled = true;
    };
  }, [searchId]);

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
                Detalhe do histórico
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
          <div className="mx-auto max-w-4xl space-y-6">
            <Card className="border-border/60 shadow-sm">
              <CardHeader>
                <CardTitle className="text-2xl">
                  {search?.query || "Consulta selecionada"}
                </CardTitle>
                <CardDescription>
                  Classificação salva no histórico
                </CardDescription>
              </CardHeader>
              <CardContent>
                {loading ? (
                  <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Carregando detalhe...
                  </div>
                ) : error ? (
                  <div className="rounded-lg border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
                    {error}
                  </div>
                ) : result ? (
                  <div className="space-y-4">
                    {search && (
                      <div className="flex justify-end">
                        <ExportarRelatorio
                          getRelatorio={() => ({
                            titulo: search.query,
                            data: new Date(search.created_at),
                            itens: itensDoResultado(search.query, result),
                          })}
                        />
                      </div>
                    )}
                    <ArquivosOriginais searchId={searchId} anexos={anexos} />
                    <ResultadoDetalhe result={result} />
                  </div>
                ) : (
                  <div className="rounded-lg border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
                    Nenhum resultado encontrado para esta consulta.
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </main>
      </div>
    </RequireAuth>
  );
}
