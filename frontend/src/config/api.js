const viteApiUrl =
  typeof import.meta !== "undefined" && import.meta.env
    ? import.meta.env.VITE_API_URL
    : undefined;

export const API_BASE_URL =
  viteApiUrl ||
  globalThis.__SVE_API_BASE_URL__ ||
  "https://s-ve.onrender.com";

export const parseJsonSafe = async (response) => {
  const text = await response.text();
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    return { __nonJson: true, rawText: text };
  }
};

export const getFriendlyApiError = (response, data, fallbackMessage) => {
  if (data?.error) return data.error;
  if (data?.__nonJson) {
    return "The API server returned HTML instead of JSON. Make sure the updated Backend is running locally (with VITE_API_URL) or redeployed to Render.";
  }
  return `${fallbackMessage} (${response.status})`;
};
