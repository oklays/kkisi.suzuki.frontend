type ServerSearch = Record<string, string | string[] | undefined>;

export function purchaseSearchParams(input: ServerSearch): URLSearchParams {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(input)) {
    if (Array.isArray(value)) value.forEach((item) => params.append(key, item));
    else if (value !== undefined) params.append(key, value);
  }
  return params;
}
