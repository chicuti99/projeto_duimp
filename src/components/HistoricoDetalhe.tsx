import { useState, type ReactNode } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  AlertTriangle,
  Download,
  FileBadge2,
  Gauge,
  GitBranch,
  HelpCircle,
  Loader2,
  Sparkles,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Tables } from "@/integrations/supabase/types";
import { criarLinkDownload } from "@/lib/arquivos.functions";

export type Anexo = { name: string; path?: string };

export function ArquivosOriginais({
  searchId,
  anexos,
}: {
  searchId: string;
  anexos: Anexo[];
}) {
  const [baixando, setBaixando] = useState<number | null>(null);
  const criarLink = useServerFn(criarLinkDownload);

  async function baixarArquivo(indice: number) {
    setBaixando(indice);
    try {
      const { url } = await criarLink({ data: { searchId, indice } });
      const link = document.createElement("a");
      link.href = url;
      link.click();
    } catch (e) {
      toast.error("Não foi possível baixar o arquivo.", {
        description: e instanceof Error ? e.message : undefined,
      });
    } finally {
      setBaixando(null);
    }
  }

  if (!anexos.length) return null;

  return (
    <div className="rounded-lg border border-border/60 bg-muted/20 px-4 py-3">
        <div className="mb-2 font-medium">
          Arquivo(s) original(is)
        </div>
        <ul className="space-y-2 text-sm">
          {anexos.map((anexo, index) => (
            <li
              key={index}
              className="flex items-center justify-between gap-3"
            >
              <span className="min-w-0 break-words">
                {anexo.name}
              </span>
              {anexo.path ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={baixando !== null}
                  onClick={() => baixarArquivo(index)}
                >
                  {baixando === index ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Download className="h-4 w-4" />
                  )}
                  Baixar
                </Button>
              ) : (
                <span className="shrink-0 text-xs text-muted-foreground">
                  não guardado
                </span>
              )}
            </li>
          ))}
        </ul>
      </div>
  );
}

export function ResultadoDetalhe({ result }: { result: Tables<"ncm_results"> }) {
  const classifications = getClassifications(result.classifications);

  return (
    <div className="space-y-4">
      <div className="grid gap-3 md:grid-cols-3 text-sm">
        <DetailStat
          label="Natureza funcional"
          value={result.natureza_funcional}
        />
        <DetailStat
          label="Qualidade dos dados"
          value={result.nivel_dados}
        />
        <DetailStat
          label="Teto de confiança"
          value={result.confianca_maxima_permitida.replace(
            "_",
            " ",
          )}
        />
      </div>

      <DetailRow
        icon={<GitBranch className="h-4 w-4 text-primary" />}
        title="Análise RGI"
        text={result.analise_rgi}
      />

      {result.perguntas_obrigatorias.length > 0 && (
        <DetailList
          icon={<HelpCircle className="h-4 w-4 text-primary" />}
          title="Perguntas obrigatórias"
          items={result.perguntas_obrigatorias}
        />
      )}

      {result.falsos_cognatos_alertados.length > 0 && (
        <DetailList
          icon={<Gauge className="h-4 w-4 text-accent" />}
          title="Falsos cognatos alertados"
          items={result.falsos_cognatos_alertados}
        />
      )}

      {result.alertas.length > 0 && (
        <DetailList
          icon={
            <AlertTriangle className="h-4 w-4 text-destructive" />
          }
          title="Alertas"
          items={result.alertas}
        />
      )}

      {result.sugestoes_pesquisa.length > 0 && (
        <DetailList
          icon={<Sparkles className="h-4 w-4 text-accent" />}
          title="Sugestões de pesquisa"
          items={result.sugestoes_pesquisa}
        />
      )}

      <div className="grid gap-3">
        {classifications.map((c, index) => (
          <div
            key={index}
            className="rounded-lg border border-border/60 bg-background px-4 py-3"
          >
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-primary to-accent text-primary-foreground">
                <FileBadge2 className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <div className="font-mono text-lg font-semibold">
                  {getText(c, "ncm", "ncm_sugerido")}
                </div>
                <div className="text-sm text-muted-foreground">
                  {getText(c, "descricao", "descricao_ncm")}
                </div>
              </div>
            </div>
            <div className="mt-3 grid gap-2 text-sm md:grid-cols-2">
              <MiniField
                label="Confiança"
                value={getText(c, "confianca")}
              />
              <MiniField
                label="Risco fiscal"
                value={getText(c, "nivel_risco")}
              />
              <MiniField
                label="II"
                value={getText(c, "ii_aliquota", "ii")}
              />
              <MiniField
                label="IPI"
                value={getText(c, "ipi_aliquota", "ipi")}
              />
              <MiniField
                label="PIS/COFINS"
                value={getText(c, "pis_cofins")}
              />
              <MiniField
                label="Tratamento administrativo"
                value={getText(c, "tratamento_administrativo")}
              />
            </div>

            <div className="mt-3 grid gap-3 md:grid-cols-2">
              <DetailTextBlock
                title="Observações"
                text={getText(c, "observacoes", "observacao")}
              />
              <DetailTextBlock
                title="Justificativa"
                text={getText(c, "justificativa")}
              />
              <DetailTextBlock
                title="Justificativa auditável"
                text={getText(c, "justificativa_auditavel")}
              />
              <DetailTextBlock
                title="Descrição sugerida — LI"
                text={getText(c, "descricao_li")}
              />
              <DetailTextBlock
                title="Descrição sugerida — DUIMP / Catálogo"
                text={getText(c, "descricao_duimp")}
              />
              <DetailTextBlock
                title="Análise RGI"
                text={getText(c, "analise_rgi")}
              />
            </div>

            {(getList(c, "perguntas_obrigatorias").length > 0 ||
              getList(c, "falsos_cognatos_alertados").length >
                0 ||
              getList(c, "alertas").length > 0) && (
              <div className="mt-3 grid gap-3 md:grid-cols-3">
                {getList(c, "perguntas_obrigatorias").length >
                  0 && (
                  <SimpleList
                    title="Perguntas obrigatórias"
                    items={getList(c, "perguntas_obrigatorias")}
                  />
                )}
                {getList(c, "falsos_cognatos_alertados").length >
                  0 && (
                  <SimpleList
                    title="Falsos cognatos"
                    items={getList(
                      c,
                      "falsos_cognatos_alertados",
                    )}
                  />
                )}
                {getList(c, "alertas").length > 0 && (
                  <SimpleList
                    title="Alertas"
                    items={getList(c, "alertas")}
                  />
                )}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

export function getClassifications(value: unknown): Array<Record<string, unknown>> {
  return Array.isArray(value)
    ? value.filter(
        (item): item is Record<string, unknown> =>
          Boolean(item) && typeof item === "object" && !Array.isArray(item),
      )
    : [];
}

function stringifyDetail(value: unknown) {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return "";
}

export function getText(source: Record<string, unknown>, ...keys: string[]) {
  for (const key of keys) {
    const value = stringifyDetail(source[key]);
    if (value) return value;
  }

  return "-";
}

function getList(source: Record<string, unknown>, key: string) {
  const value = source[key];
  if (!Array.isArray(value)) return [];

  return value
    .map((item) => stringifyDetail(item))
    .filter((item) => item.length > 0);
}

function DetailStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-border/60 bg-muted/20 px-3 py-2">
      <div className="text-xs uppercase tracking-wide text-muted-foreground">
        {label}
      </div>
      <div className="mt-1 font-medium">{value}</div>
    </div>
  );
}

function DetailRow({
  icon,
  title,
  text,
}: {
  icon: ReactNode;
  title: string;
  text: string;
}) {
  return (
    <div className="rounded-lg border border-border/60 bg-muted/20 px-4 py-3">
      <div className="mb-2 flex items-center gap-2 font-medium">
        {icon}
        {title}
      </div>
      <p className="text-sm leading-6 text-muted-foreground">{text}</p>
    </div>
  );
}

function DetailList({
  icon,
  title,
  items,
}: {
  icon: ReactNode;
  title: string;
  items: string[];
}) {
  return (
    <div className="rounded-lg border border-border/60 bg-muted/20 px-4 py-3">
      <div className="mb-2 flex items-center gap-2 font-medium">
        {icon}
        {title}
      </div>
      <ul className="space-y-1 text-sm text-muted-foreground">
        {items.map((item, index) => (
          <li key={index}>• {item}</li>
        ))}
      </ul>
    </div>
  );
}

function DetailTextBlock({ title, text }: { title: string; text: string }) {
  if (!text || text === "-") return null;

  return (
    <div className="rounded-md bg-muted/40 px-3 py-2">
      <div className="text-xs font-medium text-foreground">{title}</div>
      <p className="mt-1 whitespace-pre-wrap text-sm leading-6 text-muted-foreground">
        {text}
      </p>
    </div>
  );
}

function SimpleList({ title, items }: { title: string; items: string[] }) {
  return (
    <div className="rounded-md bg-muted/40 px-3 py-2">
      <div className="mb-1 text-xs font-medium text-foreground">{title}</div>
      <ul className="space-y-1 text-sm text-muted-foreground">
        {items.map((item, index) => (
          <li key={index}>• {item}</li>
        ))}
      </ul>
    </div>
  );
}

function MiniField({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md bg-muted/40 px-3 py-2">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="mt-1 font-medium">{value}</div>
    </div>
  );
}
