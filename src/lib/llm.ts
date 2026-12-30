import OpenAI from "openai";
import { GoogleGenAI, type Part } from "@google/genai";
import type { MotivoReserva } from "@/lib/ia-fallback";

const OPENAI_DEFAULT_MODEL = "gpt-5-mini";
const OPENAI_DEFAULT_REASONING_EFFORT = "low";
const GEMINI_MODEL = "gemini-3.5-flash";

export type LlmProvider = "gpt" | "gemini";

export type LlmPart =
  | { type: "text"; text: string }
  | { type: "file"; name: string; mimeType: string; data: string };

type GenerateStructuredOptions<T> = {
  schemaName: string;
  system: string;
  content: LlmPart[];
  // JSON Schema estrito (todas as propriedades em required e
  // additionalProperties: false), exigido pelo modo strict da OpenAI.
  jsonSchema: Record<string, unknown>;
  parse: (raw: unknown) => T;
  timeoutMs: number;
  // Tempo do Gemini quando ele entra como reserva; padrão: timeoutMs.
  fallbackTimeoutMs?: number;
  thinking?: boolean;
};

export type FailureKind = "rate_limit" | "unavailable" | "other";

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error ?? "");
}

function failureKind(error: unknown): FailureKind {
  const status = Number((error as { status?: unknown } | null)?.status);
  const message = errorMessage(error);

  if (status === 429 || /RESOURCE_EXHAUSTED|rate limit|quota/i.test(message)) {
    return "rate_limit";
  }
  if (
    [500, 502, 503, 504].includes(status) ||
    /UNAVAILABLE|DEADLINE_EXCEEDED|overload|timeout|timed out|aborted|abortad/i.test(
      message,
    )
  ) {
    return "unavailable";
  }
  return "other";
}

// Por que o GPT falhou, para o aviso mostrado ao usuário.
export function motivoDaReserva(error: unknown): MotivoReserva {
  const { status, code } = (error ?? {}) as { status?: unknown; code?: unknown };
  const message = `${String(code ?? "")} ${errorMessage(error)}`;

  // Falta de crédito também chega como 429, então vem antes do limite.
  if (/insufficient_quota|billing|exceeded your current quota/i.test(message))
    return "sem_credito";
  if (status === 401 || /OPENAI_API_KEY não configurada/.test(message))
    return "chave";
  if (status === 429) return "limite";
  if (/timeout|timed out|aborted/i.test(message)) return "tempo";
  return "outro";
}

export class LlmError extends Error {
  readonly kind: FailureKind;

  constructor(gptError: unknown, geminiError: unknown) {
    super(
      `GPT: ${errorMessage(gptError)} | Gemini (reserva): ${errorMessage(geminiError)}`,
    );
    this.name = "LlmError";
    const kinds = [failureKind(gptError), failureKind(geminiError)];
    this.kind = kinds.includes("unavailable")
      ? "unavailable"
      : kinds.includes("rate_limit")
        ? "rate_limit"
        : "other";
  }
}

function parseJson<T>(text: string | null | undefined, parse: (raw: unknown) => T) {
  if (!text) {
    throw new Error("Resposta da IA retornou vazia.");
  }
  return parse(JSON.parse(text));
}

async function generateWithOpenAI<T>(opts: GenerateStructuredOptions<T>) {
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error("OPENAI_API_KEY não configurada");
  }

  const model = process.env.OPENAI_MODEL?.trim() || OPENAI_DEFAULT_MODEL;
  const reasoningEffort =
    process.env.OPENAI_REASONING_EFFORT?.trim() ||
    OPENAI_DEFAULT_REASONING_EFFORT;
  const tag = `[llm][${opts.schemaName}][gpt ${model} / ${reasoningEffort}]`;

  // Sem retry: repetir uma requisição que estourou o timeout só dobra a
  // espera, e o Gemini já cobre falhas transitórias como reserva.
  let attempt = 0;
  const client = new OpenAI({
    apiKey,
    timeout: opts.timeoutMs,
    maxRetries: 0,
    fetch: async (url: RequestInfo | URL, init?: RequestInit) => {
      attempt += 1;
      const current = attempt;
      const startedAt = Date.now();
      console.info(`${tag} tentativa ${current} enviada`);
      try {
        const response = await fetch(url, init);
        console.info(
          `${tag} tentativa ${current}: HTTP ${response.status} em ${elapsed(startedAt)}`,
        );
        return response;
      } catch (error) {
        console.warn(
          `${tag} tentativa ${current} falhou após ${elapsed(startedAt)}: ${errorMessage(error)}`,
        );
        throw error;
      }
    },
  });

  const content: OpenAI.Chat.Completions.ChatCompletionContentPart[] =
    opts.content.map((part) => {
      if (part.type === "text") return { type: "text", text: part.text };
      const dataUrl = `data:${part.mimeType};base64,${part.data}`;
      if (part.mimeType === "application/pdf") {
        return { type: "file", file: { filename: part.name, file_data: dataUrl } };
      }
      return { type: "image_url", image_url: { url: dataUrl, detail: "high" } };
    });

  const completion = await client.chat.completions.create({
    model,
    messages: [
      { role: "system", content: opts.system },
      { role: "user", content },
    ],
    response_format: {
      type: "json_schema",
      json_schema: {
        name: opts.schemaName,
        schema: opts.jsonSchema,
        strict: true,
      },
    },
    reasoning_effort: reasoningEffort as OpenAI.ReasoningEffort,
  });

  const usage = completion.usage;
  console.info(
    `${tag} tokens: entrada=${usage?.prompt_tokens ?? "?"}, saída=${usage?.completion_tokens ?? "?"} (raciocínio=${usage?.completion_tokens_details?.reasoning_tokens ?? "?"}), finish_reason=${completion.choices[0]?.finish_reason ?? "?"}`,
  );

  const message = completion.choices[0]?.message;
  if (message?.refusal) {
    throw new Error(`GPT recusou a solicitação: ${message.refusal}`);
  }
  return parseJson(message?.content, opts.parse);
}

async function generateWithGemini<T>(opts: GenerateStructuredOptions<T>) {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY não configurada");
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: { timeout: opts.timeoutMs },
  });

  const contents: Part[] = opts.content.map((part) =>
    part.type === "text"
      ? { text: part.text }
      : { inlineData: { mimeType: part.mimeType, data: part.data } },
  );

  const response = await ai.models.generateContent({
    model: GEMINI_MODEL,
    contents,
    config: {
      systemInstruction: opts.system,
      responseMimeType: "application/json",
      responseJsonSchema: opts.jsonSchema,
      temperature: 0.0,
      ...(opts.thinking ? { thinkingConfig: { thinkingBudget: 1024 } } : {}),
    },
  });

  const usage = response.usageMetadata;
  console.info(
    `[llm][${opts.schemaName}][gemini ${GEMINI_MODEL}] tokens: entrada=${usage?.promptTokenCount ?? "?"}, saída=${usage?.candidatesTokenCount ?? "?"} (raciocínio=${usage?.thoughtsTokenCount ?? "?"})`,
  );

  return parseJson(response.text, opts.parse);
}

function elapsed(startedAt: number) {
  return `${((Date.now() - startedAt) / 1000).toFixed(1)}s`;
}

function describeAttachments(content: LlmPart[]) {
  const files = content.filter(
    (part): part is Extract<LlmPart, { type: "file" }> => part.type === "file",
  );
  if (!files.length) return "sem anexos";
  const sizes = files.map(
    (file) =>
      `${file.name} (${file.mimeType}, ~${Math.round((file.data.length * 0.75) / 1024)} KB)`,
  );
  return `${files.length} anexo(s): ${sizes.join(", ")}`;
}

export type LlmResult<T> = {
  data: T;
  provider: LlmProvider;
  // Só vem preenchido quando o provider é o Gemini.
  motivoReserva?: MotivoReserva;
};

// GPT é o provedor principal; o Gemini só entra se o GPT falhar por
// qualquer motivo (chave ausente, erro HTTP, timeout, JSON inválido).
export async function generateStructured<T>(
  opts: GenerateStructuredOptions<T>,
): Promise<LlmResult<T>> {
  const tag = `[llm][${opts.schemaName}]`;
  const startedAt = Date.now();
  console.info(
    `${tag} início — timeout por tentativa ${opts.timeoutMs / 1000}s, ${describeAttachments(opts.content)}`,
  );

  try {
    const data = await generateWithOpenAI(opts);
    console.info(`${tag} concluído pelo GPT em ${elapsed(startedAt)}`);
    return { data, provider: "gpt" };
  } catch (gptError) {
    console.warn(
      `${tag} GPT falhou após ${elapsed(startedAt)}, usando Gemini como reserva: ${errorMessage(gptError)}`,
    );
    const geminiStartedAt = Date.now();
    try {
      const data = await generateWithGemini({
        ...opts,
        timeoutMs: opts.fallbackTimeoutMs ?? opts.timeoutMs,
      });
      console.info(
        `${tag} concluído pelo Gemini em ${elapsed(geminiStartedAt)} (total ${elapsed(startedAt)})`,
      );
      return {
        data,
        provider: "gemini",
        motivoReserva: motivoDaReserva(gptError),
      };
    } catch (geminiError) {
      console.error(
        `${tag} Gemini também falhou após ${elapsed(geminiStartedAt)} (total ${elapsed(startedAt)}): ${errorMessage(geminiError)}`,
      );
      throw new LlmError(gptError, geminiError);
    }
  }
}

export function llmFailureKind(error: unknown): FailureKind {
  return error instanceof LlmError ? error.kind : failureKind(error);
}
