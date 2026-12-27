import { mkdtemp, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { CopilotClient } from "@github/copilot-sdk";

const INSTRUCOES =
  "Responda em português do Brasil, de forma direta e com até cerca de 200 palavras. " +
  "Use Markdown simples, admita quando não souber e nunca afirme que pesquisou na web.";

export function getBaseDirectory({ token, copilotHome, home }) {
  return token ? null : copilotHome || path.join(home, ".copilot");
}

export function createCopilotProvider({ token, requestTimeoutMs }) {
  let client;
  let baseDirectory;
  let temporaryBaseDirectory = false;
  let started = false;
  const conversations = new Set();

  return {
    async start() {
      if (started) return;
      baseDirectory = getBaseDirectory({
        token,
        copilotHome: process.env.COPILOT_HOME,
        home: homedir(),
      });
      if (baseDirectory === null) {
        baseDirectory = await mkdtemp(path.join(tmpdir(), "copilot-search-"));
        temporaryBaseDirectory = true;
      }
      try {
        client = new CopilotClient({
          mode: "empty",
          baseDirectory,
          logLevel: "error",
          ...(token ? { gitHubToken: token } : { useLoggedInUser: true }),
        });
        await client.start();
        started = true;
      } catch (error) {
        await client?.stop().catch(() => {});
        client = undefined;
        if (temporaryBaseDirectory) {
          await rm(baseDirectory, { recursive: true, force: true });
        }
        baseDirectory = undefined;
        temporaryBaseDirectory = false;
        throw error;
      }
    },

    async createConversation() {
      if (!started) throw new Error("O provider Copilot não foi iniciado.");

      const session = await client.createSession({
        model: "auto",
        streaming: true,
        availableTools: [],
        infiniteSessions: { enabled: false },
        systemMessage: { mode: "replace", content: INSTRUCOES },
        onPermissionRequest: () => ({ kind: "reject" }),
      });

      let closed = false;
      const conversation = {
        async ask(prompt, { onDelta, signal }) {
          if (closed) throw new Error("A conversa foi encerrada.");
          if (signal?.aborted) throw new DOMException("A resposta foi cancelada.", "AbortError");

          let receivedDelta = false;
          const off = session.on("assistant.message_delta", (event) => {
            const delta = event.data.deltaContent;
            if (typeof delta === "string" && delta.length > 0) {
              receivedDelta = true;
              onDelta(delta);
            }
          });
          const abort = () => {
            void session.abort().catch(() => {});
          };

          signal?.addEventListener("abort", abort, { once: true });
          try {
            const final = await session.sendAndWait({ prompt }, requestTimeoutMs);
            const text = typeof final?.data?.content === "string" ? final.data.content : "";
            if (!receivedDelta && text) onDelta(text);
            return text;
          } catch (error) {
            await session.abort().catch(() => {});
            throw error;
          } finally {
            signal?.removeEventListener("abort", abort);
            off();
          }
        },

        async close() {
          if (closed) return;
          closed = true;
          conversations.delete(conversation);
          await session.abort().catch(() => {});
          await session.disconnect();
        },
      };
      conversations.add(conversation);
      return conversation;
    },

    async stop() {
      if (!started) {
        if (temporaryBaseDirectory && baseDirectory) {
          await rm(baseDirectory, { recursive: true, force: true });
          baseDirectory = undefined;
          temporaryBaseDirectory = false;
        }
        return;
      }

      await Promise.allSettled([...conversations].map((conversation) => conversation.close()));
      try {
        await client.stop();
      } finally {
        started = false;
        client = undefined;
        if (temporaryBaseDirectory) {
          await rm(baseDirectory, { recursive: true, force: true });
        }
        baseDirectory = undefined;
        temporaryBaseDirectory = false;
      }
    },
  };
}
