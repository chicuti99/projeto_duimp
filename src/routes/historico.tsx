import { useEffect, useMemo, useState } from "react";
import {
  Outlet,
  createFileRoute,
  Link,
  useChildMatches,
} from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { RequireAuth, AuthGuardFallback } from "@/components/RequireAuth";
import { Toaster } from "@/components/ui/sonner";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  carregarDocumentos,
  formatarData,
  type HistoricoDocumento,
} from "@/lib/historico";
import {
  ChevronLeft,
  ChevronRight,
  FileText,
  History,
  Loader2,
  Package,
} from "lucide-react";

const ITEMS_PER_PAGE = 10;

// Busca sem diferenciar acentos nem maiúsculas.
function normalizar(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

export const Route = createFileRoute("/historico")({
  component: HistoricoPage,
  // Tela interna — sem SSR pra não vazar o HTML já renderizado pra quem
  // acessa a URL direto sem estar logado (ver classificacao.tsx).
  ssr: false,
  pendingComponent: AuthGuardFallback,
  head: () => ({
    meta: [
      { title: "FC Comércio Exterior — Histórico" },
      {
        name: "description",
        content: "Histórico de classificações NCM realizadas no sistema.",
      },
    ],
  }),
});

function HistoricoPage() {
  const [documentos, setDocumentos] = useState<HistoricoDocumento[]>([]);
  const [busca, setBusca] = useState("");
  const abriuDetalhe = useChildMatches().length > 0;
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [page, setPage] = useState(1);

  useEffect(() => {
    let cancelled = false;

    async function loadHistorico() {
      setLoading(true);
      setError("");

      try {
        const carregados = await carregarDocumentos();
        if (cancelled) return;
        setDocumentos(carregados);
      } catch (e) {
        if (cancelled) return;
        console.error("Erro ao carregar histórico:", e);
        setError("Não foi possível carregar o histórico.");
        setDocumentos([]);
      }

      setLoading(false);
    }

    loadHistorico();

    return () => {
      cancelled = true;
    };
  }, []);

  // Procura também nos produtos, que agora ficam dentro do documento.
  const items = useMemo(() => {
    const termo = normalizar(busca.trim());
    if (!termo) return documentos;
    return documentos.filter((doc) =>
      [doc.titulo, ...doc.itens.map((item) => item.query ?? "")].some((texto) =>
        normalizar(texto).includes(termo),
      ),
    );
  }, [busca, documentos]);

  const totalPages = Math.max(1, Math.ceil(items.length / ITEMS_PER_PAGE));

  useEffect(() => {
    setPage((current) => Math.min(Math.max(current, 1), totalPages));
  }, [totalPages]);

  const visibleItems = useMemo(() => {
    const start = (page - 1) * ITEMS_PER_PAGE;
    return items.slice(start, start + ITEMS_PER_PAGE);
  }, [items, page]);

  // O detalhe é uma página própria; a lista continua montada para manter a
  // busca e a página atual ao voltar.
  if (abriuDetalhe) return <Outlet />;

  return (
    <RequireAuth>
    <div className="min-h-screen bg-background">
      <Toaster richColors position="top-center" />

      <header className="border-b border-border/60 bg-background/80 backdrop-blur sticky top-0 z-10">
        <div className="max-w-6xl mx-auto px-4 h-16 flex items-center justify-between">
          <div>
            <div className="font-bold leading-tight">FC Comércio Exterior</div>
            <div className="text-xs text-muted-foreground leading-tight">Histórico de consultas</div>
          </div>
          <Button asChild variant="outline" size="sm">
            <Link to="/classificacao">Voltar</Link>
          </Button>
        </div>
      </header>

      <main className="px-4 py-12">
        <div className="mx-auto max-w-3xl">
          <Card className="border-border/60 shadow-sm">
            <CardHeader className="text-center">
              <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-accent/10 text-accent">
                <History className="h-5 w-5" />
              </div>
              <CardTitle className="text-2xl">Histórico</CardTitle>
              <CardDescription>
                Documentos e consultas salvos.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <Input
                type="search"
                value={busca}
                onChange={(event) => {
                  setBusca(event.target.value);
                  setPage(1);
                }}
                placeholder="Buscar por documento ou produto"
                aria-label="Buscar no histórico"
              />
              {loading ? (
                <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Carregando histórico...
                </div>
              ) : error ? (
                <div className="rounded-lg border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
                  {error}
                </div>
              ) : items.length === 0 ? (
                <div className="rounded-lg border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
                  {busca.trim()
                    ? "Nenhum documento ou produto encontrado."
                    : "Nenhuma classificação salva."}
                </div>
              ) : (
                <>
                  <div className="space-y-3">
                    {visibleItems.map((item, index) => (
                      <div
                        key={item.id}
                        className="group rounded-lg border border-border/60 bg-muted/20 px-4 py-3 text-sm text-foreground transition-all duration-200 hover:-translate-y-0.5 hover:border-primary/30 hover:bg-accent/10 hover:shadow-md"
                      >
                        <Link
                          to={
                            item.emLote
                              ? "/historico/documento/$searchId"
                              : "/historico/$searchId"
                          }
                          params={{ searchId: item.id }}
                          className="flex items-center gap-3 outline-none"
                        >
                          <span className="text-xs font-medium text-muted-foreground transition-colors group-hover:text-primary">
                            {String((page - 1) * ITEMS_PER_PAGE + index + 1).padStart(2, "0")}
                          </span>
                          {item.emLote ? (
                            <FileText className="h-4 w-4 shrink-0 text-primary" />
                          ) : (
                            <Package className="h-4 w-4 shrink-0 text-muted-foreground" />
                          )}
                          <span className="min-w-0 flex-1">
                            <span className="line-clamp-2 break-words transition-colors group-hover:text-primary">
                              {item.titulo}
                            </span>
                            <span className="text-xs text-muted-foreground">
                              {formatarData(item.created_at)}
                            </span>
                          </span>
                          {item.emLote && (
                            <Badge variant="secondary" className="shrink-0">
                              {item.itens.length}{" "}
                              {item.itens.length === 1 ? "item" : "itens"}
                            </Badge>
                          )}
                        </Link>
                      </div>
                    ))}
                  </div>

                  <div className="flex items-center justify-between gap-3 pt-2">
                    <div className="text-sm text-muted-foreground">
                      Página {page} de {totalPages}
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setPage((current) => Math.max(1, current - 1))}
                        disabled={page <= 1}
                      >
                        <ChevronLeft className="h-4 w-4" />
                        Anterior
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setPage((current) => Math.min(totalPages, current + 1))}
                        disabled={page >= totalPages}
                      >
                        Próxima
                        <ChevronRight className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                </>
              )}
            </CardContent>
          </Card>
        </div>
      </main>
    </div>
    </RequireAuth>
  );
}
