import express from "express";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { logError } from "./logging.js";

const PUBLIC_DIR = fileURLToPath(new URL("../public/", import.meta.url));
const IDLE_TIMEOUT_MS = 15 * 60 * 1000;
const MAX_CONVERSATIONS = 20;
const GENERIC_ERROR = "Não foi possível gerar uma resposta. Tente novamente.";
const INVALID_REQUEST = "A pergunta é inválida ou excede o limite de caracteres.";

function sendJsonError(res, status, message) {
  return res.status(status).json({ error: message });
}

function sendEvent(res, name, data) {
  res.write(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`);
}

function isCrossSite(req) {
  return req.get("sec-fetch-site")?.toLowerCase() === "cross-site";
}

export function createApp({ provider, config }) {
  const app = express();
  const conversations = new Map();
  const requests = [];
  let pendingConversations = 0;
  let closed = false;

  app.disable("x-powered-by");
  app.use((req, res, next) => {
    res.set("Content-Security-Policy", "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; object-src 'none'");
    res.set("X-Content-Type-Options", "nosniff");
    next();
  });
  app.use(express.json({ limit: "1mb" }));
  app.use(express.static(PUBLIC_DIR));

  async function closeConversation(conversation) {
    if (conversation.closed) return;
    conversation.closed = true;
    conversations.delete(conversation.id);
    conversation.controller?.abort();
    await conversation.session.close();
  }

  async function removeExpired(now = Date.now()) {
    const expired = [...conversations.values()].filter(
      (conversation) => !conversation.busy && now - conversation.lastActivity >= IDLE_TIMEOUT_MS,
    );
    await Promise.all(expired.map(closeConversation));
  }

  const expiryTimer = setInterval(() => {
    void removeExpired().catch((error) =>
      logError("Falha ao encerrar conversas ociosas.", error, config.token),
    );
  }, 60_000);
  expiryTimer.unref();

  app.get("/api/status", (_req, res) => {
    res.json({
      mode: config.mode,
      maxPromptChars: config.maxPromptChars,
      maxTurns: config.maxTurns,
    });
  });

  app.post("/api/chat", async (req, res) => {
    if (isCrossSite(req)) return sendJsonError(res, 403, "Requisição não permitida.");
    if (closed) return sendJsonError(res, 503, "Servidor encerrando.");
    await removeExpired();

    const { prompt, conversationId } = req.body ?? {};
    if (
      typeof prompt !== "string" ||
      prompt.trim().length === 0 ||
      prompt.length > config.maxPromptChars ||
      (conversationId !== undefined && typeof conversationId !== "string")
    ) {
      return sendJsonError(res, 400, INVALID_REQUEST);
    }

    let conversation;
    if (conversationId !== undefined) {
      conversation = conversations.get(conversationId);
      if (!conversation || conversation.closed) {
        return sendJsonError(res, 404, "Conversa não encontrada.");
      }
      if (conversation.busy) return sendJsonError(res, 409, "A conversa já está respondendo.");
      if (conversation.turns >= config.maxTurns) {
        return sendJsonError(res, 429, "Limite de turnos atingido.");
      }
    }

    const now = Date.now();
    while (requests.length && now - requests[0] >= 60_000) requests.shift();
    if (requests.length >= config.rateLimitPerMinute) {
      return sendJsonError(res, 429, "Limite de requisições atingido. Tente novamente em breve.");
    }
    requests.push(now);

    if (!conversation) {
      if (conversations.size + pendingConversations >= MAX_CONVERSATIONS) {
        const oldestIdle = [...conversations.values()]
          .filter((entry) => !entry.busy)
          .sort((left, right) => left.lastActivity - right.lastActivity)[0];
        if (oldestIdle) await closeConversation(oldestIdle);
      }
      if (conversations.size + pendingConversations >= MAX_CONVERSATIONS) {
        return sendJsonError(res, 429, "Limite de conversas simultâneas atingido.");
      }

      pendingConversations += 1;
      let disconnectedDuringCreate = false;
      const onCreateClose = () => {
        if (!res.writableEnded) disconnectedDuringCreate = true;
      };
      res.on("close", onCreateClose);
      try {
        const session = await provider.createConversation();
        if (disconnectedDuringCreate || res.destroyed) {
          await session.close();
          return;
        }
        if (closed) {
          await session.close();
          return sendJsonError(res, 503, "Servidor encerrando.");
        }
        conversation = {
          id: randomUUID(),
          session,
          turns: 0,
          busy: false,
          closed: false,
          lastActivity: Date.now(),
        };
        conversations.set(conversation.id, conversation);
      } catch (error) {
        logError("Falha ao criar conversa.", error, config.token);
        return sendJsonError(res, 500, GENERIC_ERROR);
      } finally {
        res.off("close", onCreateClose);
        pendingConversations -= 1;
      }
    }

    conversation.busy = true;
    conversation.turns += 1;
    conversation.lastActivity = Date.now();
    conversation.controller = new AbortController();
    const turn = conversation.turns;
    let disconnected = false;

    res.status(200);
    res.set({
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    res.flushHeaders();
    sendEvent(res, "start", {
      conversationId: conversation.id,
      turn,
      maxTurns: config.maxTurns,
    });

    const onClose = () => {
      if (!res.writableEnded) {
        disconnected = true;
        conversation.controller.abort();
      }
    };
    res.on("close", onClose);

    try {
      await conversation.session.ask(prompt, {
        signal: conversation.controller.signal,
        onDelta(text) {
          if (!disconnected && !res.destroyed) sendEvent(res, "delta", { text });
        },
      });
      if (!disconnected && !res.destroyed) {
        sendEvent(res, "done", {});
        res.end();
      }
    } catch (error) {
      logError("Falha ao gerar resposta.", error, config.token);
      if (!disconnected && !res.destroyed) {
        sendEvent(res, "error", { message: GENERIC_ERROR });
        res.end();
      }
    } finally {
      res.off("close", onClose);
      conversation.busy = false;
      conversation.controller = undefined;
      conversation.lastActivity = Date.now();
      if (conversation.closed) {
        await conversation.session.close().catch((error) => {
          logError("Falha ao encerrar conversa.", error, config.token);
        });
      }
    }
  });

  app.delete("/api/chat/:id", async (req, res) => {
    if (isCrossSite(req)) return sendJsonError(res, 403, "Requisição não permitida.");
    const conversation = conversations.get(req.params.id);
    if (!conversation || conversation.closed) {
      return sendJsonError(res, 404, "Conversa não encontrada.");
    }
    try {
      await closeConversation(conversation);
      return res.status(204).end();
    } catch (error) {
      logError("Falha ao encerrar conversa.", error, config.token);
      return sendJsonError(res, 500, GENERIC_ERROR);
    }
  });

  app.use((error, _req, res, _next) => {
    logError("Falha ao processar requisição.", error, config.token);
    const status = error.status === 413 ? 400 : error.status === 400 ? 400 : 500;
    sendJsonError(res, status, status === 400 ? INVALID_REQUEST : GENERIC_ERROR);
  });

  app.locals.shutdown = async () => {
    if (closed) return;
    closed = true;
    clearInterval(expiryTimer);
    await Promise.allSettled([...conversations.values()].map((conversation) => closeConversation(conversation)));
  };
  return app;
}
