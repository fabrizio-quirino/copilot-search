const DEFAULTS = {
  host: "127.0.0.1",
  port: 3000,
  maxPromptChars: 1000,
  maxTurns: 8,
  rateLimitPerMinute: 10,
  requestTimeoutMs: 60000,
};

function positiveInteger(env, name, fallback, maximum = Number.MAX_SAFE_INTEGER) {
  const raw = env[name];
  if (raw === undefined || raw === "") return fallback;

  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 1 || value > maximum) {
    throw new Error(`${name} deve ser um número inteiro entre 1 e ${maximum}.`);
  }
  return value;
}

export function loadConfig(env = process.env, argv = process.argv) {
  const host = env.HOST?.trim() || DEFAULTS.host;
  const token = env.COPILOT_GITHUB_TOKEN?.trim() || "";

  return {
    host,
    port: positiveInteger(env, "PORT", DEFAULTS.port, 65535),
    maxPromptChars: positiveInteger(env, "MAX_PROMPT_CHARS", DEFAULTS.maxPromptChars),
    maxTurns: positiveInteger(env, "MAX_TURNS", DEFAULTS.maxTurns),
    rateLimitPerMinute: positiveInteger(
      env,
      "RATE_LIMIT_PER_MINUTE",
      DEFAULTS.rateLimitPerMinute,
    ),
    requestTimeoutMs: positiveInteger(env, "REQUEST_TIMEOUT_MS", DEFAULTS.requestTimeoutMs),
    mode: argv.includes("--mock") ? "mock" : "copilot",
    ...(token ? { token } : {}),
  };
}
