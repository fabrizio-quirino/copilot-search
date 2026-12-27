export function logError(message, error, token) {
  const details =
    error instanceof Error ? error.stack ?? error.message : String(error ?? "erro desconhecido");
  const safeDetails = token ? details.split(token).join("[redigido]") : details;
  console.error(`${message} ${safeDetails}`);
}
