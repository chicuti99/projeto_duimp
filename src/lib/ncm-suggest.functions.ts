import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { generateStructured, llmFailureKind } from "@/lib/llm";

// Sugestão rápida de NCM a partir só do nome do produto, para o botão
// "Buscar NCM" da tela de Simulação de Custos. Depois de setar o NCM
// sugerido no formulário, o efeito existente de lookupNcmTributos já
// confere o código contra a tabela ncm_tributos (mostra "encontrado"/
// "não encontrado na tabela"), então essa função só precisa devolver a
// sugestão — a confirmação contra a tabela acontece no client.
const InputSchema = z.object({
  nomeProduto: z.string().min(2).max(300),
});

const ResultSchema = z.object({
  ncm: z.string().describe("Código NCM de 8 dígitos no formato XXXX.XX.XX"),
  descricao: z.string().describe("Descrição oficial curta do NCM sugerido"),
  confianca: z.enum(["muito_alta", "alta", "media", "baixa"]),
});

export type NcmSuggestResult = z.infer<typeof ResultSchema>;

const responseJsonSchema = {
  type: "object",
  properties: {
    ncm: { type: "string" },
    descricao: { type: "string" },
    confianca: {
      type: "string",
      enum: ["muito_alta", "alta", "media", "baixa"],
    },
  },
  required: ["ncm", "descricao", "confianca"],
  additionalProperties: false,
};

export const suggestNcmByProductName = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => InputSchema.parse(input))
  .handler(async ({ data }) => {
    const systemPrompt = `Você é um auditor-fiscal especialista em classificação de mercadorias (NCM/SH/TEC Mercosul). Dado apenas o nome/descrição curta de um produto, informe o NCM de 8 dígitos mais provável (formato XXXX.XX.XX), aplicando RGI 1/3/6. Como a informação é só um nome de produto (sem ficha técnica), a confiança nunca deve passar de "media" a menos que o nome já seja muito específico e inequívoco. Responda estritamente no formato JSON solicitado.`;

    const userPrompt = `Nome do produto: "${data.nomeProduto}"\n\nRetorne o NCM mais provável, a descrição oficial curta desse NCM e o nível de confiança.`;

    try {
      const { data: parsed, provider } = await generateStructured({
        schemaName: "ncm_sugestao",
        system: systemPrompt,
        content: [{ type: "text", text: userPrompt }],
        jsonSchema: responseJsonSchema,
        parse: (raw) => ResultSchema.parse(raw),
        timeoutMs: 20_000,
      });

      return { ...parsed, fonte_ia: provider };
    } catch (error) {
      const kind = llmFailureKind(error);
      if (kind === "rate_limit") {
        throw new Error(
          "Limite de requisições atingido nas APIs de IA. Aguarde um momento.",
        );
      }
      if (kind === "unavailable") {
        throw new Error(
          "O serviço de IA está sobrecarregado no momento. Tente novamente em instantes.",
        );
      }
      throw new Error(
        `Não foi possível sugerir o NCM: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  });
