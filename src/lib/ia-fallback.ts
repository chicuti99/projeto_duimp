export type MotivoReserva =
  | "tempo"
  | "sem_credito"
  | "limite"
  | "chave"
  | "outro";

const MOTIVOS: Record<MotivoReserva, string> = {
  tempo: "O GPT demorou demais para responder",
  sem_credito: "A conta do GPT está sem crédito ou atingiu o limite de gasto",
  limite: "O GPT recebeu muitas requisições em pouco tempo",
  chave: "A chave de acesso do GPT está ausente ou é inválida",
  outro: "O GPT não conseguiu responder",
};

export const FALLBACK_IA_TITULO = "Resultado gerado pela IA reserva (Gemini)";

export function descricaoFallback(...motivos: (MotivoReserva | undefined)[]) {
  const textos = [...new Set(motivos.map((m) => MOTIVOS[m ?? "outro"]))];
  return `${(textos.length ? textos : [MOTIVOS.outro]).join(". ")}. A análise foi feita pelo Gemini. Revise o resultado com atenção redobrada.`;
}
