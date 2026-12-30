import { useState } from "react";
import { FileSpreadsheet, FileText, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { nomeDoArquivo, type Relatorio } from "@/lib/relatorio";

type Formato = "xlsx" | "pdf";

async function gerar(relatorio: Relatorio, formato: Formato) {
  // Só o navegador exporta. A checagem também mantém estas bibliotecas, que são
  // grandes, fora do pacote do servidor; no navegador, carregam sob demanda.
  if (import.meta.env.SSR) throw new Error("Exportação só no navegador.");
  return formato === "xlsx"
    ? (await import("@/lib/relatorio-excel")).gerarExcel(relatorio)
    : (await import("@/lib/relatorio-pdf")).gerarPdf(relatorio);
}

export function ExportarRelatorio({
  getRelatorio,
  disabled,
}: {
  getRelatorio: () => Relatorio;
  disabled?: boolean;
}) {
  const [gerando, setGerando] = useState<Formato | null>(null);

  async function exportar(formato: Formato) {
    setGerando(formato);
    try {
      const relatorio = getRelatorio();
      const url = URL.createObjectURL(await gerar(relatorio, formato));
      const link = document.createElement("a");
      link.href = url;
      link.download = nomeDoArquivo(relatorio, formato);
      link.click();
      // Revogar na hora cancela o download em alguns navegadores.
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (error) {
      console.error("Erro ao exportar:", error);
      toast.error("Não foi possível exportar o resultado.", {
        description: error instanceof Error ? error.message : undefined,
      });
    } finally {
      setGerando(null);
    }
  }

  return (
    <div className="flex flex-wrap gap-2">
      {(
        [
          ["xlsx", "Exportar Excel", FileSpreadsheet],
          ["pdf", "Exportar PDF", FileText],
        ] as const
      ).map(([formato, rotulo, Icone]) => (
        <Button
          key={formato}
          type="button"
          size="sm"
          variant="outline"
          disabled={disabled || gerando !== null}
          onClick={() => exportar(formato)}
        >
          {gerando === formato ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Icone className="h-4 w-4" />
          )}
          {rotulo}
        </Button>
      ))}
    </div>
  );
}
