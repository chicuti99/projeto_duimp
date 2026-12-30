import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import {
  BUCKET_ARQUIVOS,
  novoCaminho,
  type ArquivoSalvo,
} from "@/lib/arquivos.server";

const LINK_DOWNLOAD_SEGUNDOS = 60;

// O arquivo do lote vai direto do navegador para o Storage, sem passar pelo
// servidor: aqui só é emitida a autorização para gravar em um caminho novo.
export const criarEnvioArquivo = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ nome: z.string().min(1).max(255) }).parse(input),
  )
  .handler(async ({ data }) => {
    const { data: envio, error } = await supabaseAdmin.storage
      .from(BUCKET_ARQUIVOS)
      .createSignedUploadUrl(novoCaminho("lote", data.nome));
    if (error) {
      throw new Error(`Erro ao preparar envio do arquivo: ${error.message}`);
    }
    return { bucket: BUCKET_ARQUIVOS, path: envio.path, token: envio.token };
  });

// Recebe a pesquisa e a posição do arquivo, nunca o caminho, para que o link
// só exista para arquivos registrados no histórico.
export const criarLinkDownload = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({ searchId: z.string().uuid(), indice: z.number().int().min(0) })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const { data: row, error } = await supabaseAdmin
      .from("ncm_searches")
      .select("atributos")
      .eq("id", data.searchId)
      .maybeSingle();
    if (error) throw new Error(`Erro ao buscar arquivo: ${error.message}`);

    const atributos = row?.atributos as { anexos?: ArquivoSalvo[] } | null;
    const arquivo = atributos?.anexos?.[data.indice];
    if (!arquivo?.path) throw new Error("Arquivo não encontrado.");

    const { data: link, error: linkError } = await supabaseAdmin.storage
      .from(BUCKET_ARQUIVOS)
      .createSignedUrl(arquivo.path, LINK_DOWNLOAD_SEGUNDOS);
    if (linkError) {
      throw new Error(`Erro ao gerar link: ${linkError.message}`);
    }
    // A opção `download` do supabase-js codifica o nome duas vezes e estraga os
    // acentos, então o parâmetro é montado aqui.
    const url = new URL(link.signedUrl);
    url.searchParams.set("download", arquivo.name);
    return { url: url.toString() };
  });
