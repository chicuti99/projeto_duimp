import { supabaseAdmin } from "@/integrations/supabase/client.server";

export const BUCKET_ARQUIVOS = "arquivos-classificacao";

export type ArquivoSalvo = {
  name: string;
  mimeType: string;
  // Ausente em registros antigos e quando o envio ao Storage falhou.
  path?: string;
};

// O nome original fica só no registro: no caminho, acentos e símbolos são
// recusados pelo Storage e nomes iguais se sobrescreveriam.
export function novoCaminho(origem: "individual" | "lote", nome: string) {
  const extensao = nome.match(/\.([a-z0-9]{1,5})$/i)?.[1].toLowerCase();
  const mes = new Date().toISOString().slice(0, 7);
  return `${origem}/${mes}/${crypto.randomUUID()}${extensao ? `.${extensao}` : ""}`;
}

/** Nunca lança: perder o arquivo não pode derrubar a classificação pronta. */
export async function salvarAnexos(
  anexos: { name: string; mimeType: string; data: string }[],
): Promise<ArquivoSalvo[]> {
  return Promise.all(
    anexos.map(async ({ name, mimeType, data }) => {
      try {
        const path = novoCaminho("individual", name);
        const { error } = await supabaseAdmin.storage
          .from(BUCKET_ARQUIVOS)
          .upload(path, Buffer.from(data, "base64"), { contentType: mimeType });
        if (error) throw error;
        return { name, mimeType, path };
      } catch (error) {
        console.error("Erro ao guardar anexo:", error);
        return { name, mimeType };
      }
    }),
  );
}
