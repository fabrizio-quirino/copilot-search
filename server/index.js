import { createServer } from "node:http";
import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { createCopilotProvider } from "./copilotProvider.js";
import { createMockProvider } from "./mockProvider.js";
import { logError } from "./logging.js";

async function main() {
  const config = loadConfig();
  const provider =
    config.mode === "mock"
      ? createMockProvider()
      : createCopilotProvider({ token: config.token, requestTimeoutMs: config.requestTimeoutMs });

  try {
    await provider.start();
  } catch (error) {
    logError("Não foi possível iniciar o provider.", error, config.token);
    process.exitCode = 1;
    return;
  }

  const app = createApp({ provider, config });
  const server = createServer(app);

  try {
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(config.port, config.host, resolve);
    });
  } catch (error) {
    logError("Não foi possível iniciar o servidor.", error, config.token);
    await app.locals.shutdown();
    await provider.stop();
    process.exitCode = 1;
    return;
  }

  console.log(`Copilot Search disponível em http://${config.host}:${config.port} (${config.mode}).`);

  let stopping;
  const shutdown = () => {
    if (stopping) return stopping;
    stopping = (async () => {
      await app.locals.shutdown();
      await new Promise((resolve) => server.close(resolve));
      await provider.stop();
    })().catch((error) => {
      logError("Falha durante o encerramento do servidor.", error, config.token);
      process.exitCode = 1;
    });
    return stopping;
  };

  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}

main().catch((error) => {
  logError("Falha ao iniciar o aplicativo.", error);
  process.exitCode = 1;
});
