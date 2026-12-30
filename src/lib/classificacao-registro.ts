// Leitura das classificações salvas em ncm_results.classifications, que usam
// nomes de campos diferentes conforme a origem (individual ou lote).

export function getClassifications(
  value: unknown,
): Array<Record<string, unknown>> {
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

export function getList(source: Record<string, unknown>, key: string) {
  const value = source[key];
  if (!Array.isArray(value)) return [];

  return value
    .map((item) => stringifyDetail(item))
    .filter((item) => item.length > 0);
}
