import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { after, before, describe, it } from "node:test";
import { createApp } from "../server/app.js";

const config = (overrides = {}) => ({
  mode: "mock",
  maxPromptChars: 1000,
  maxTurns: 8,
  rateLimitPerMinute: 100,
  requestTimeoutMs: 5000,
  ...overrides,
});

function fakeProvider({ ask, onAsk, onCreate } = {}) {
  let nextId = 1;
  const conversations = [];
  let closedConversations = 0;
  return {
    conversations,
    get closedConversations() {
      return closedConversations;
    },
    async start() {},
    async stop() {},
    async createConversation() {
      await onCreate?.();
      const conversation = {
        async ask(prompt, options) {
          onAsk?.(prompt, options);
          if (ask) return ask(prompt, options);
          options.onDelta(`Resposta: ${prompt}`);
          return `Resposta: ${prompt}`;
        },
        async close() {
          closedConversations += 1;
        },
      };
      conversations.push(conversation);
      conversation.id = `provider-${nextId++}`;
      return conversation;
    },
  };
}

async function withServer(t, provider = fakeProvider(), appConfig = config()) {
  const server = createServer(createApp({ provider, config: appConfig }));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  }));
  return { baseUrl: `http://127.0.0.1:${port}`, provider };
}

async function postChat(baseUrl, body, headers = {}) {
  return fetch(`${baseUrl}/api/chat`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

function parseEvents(stream) {
  return stream.trim().split(/\r?\n\r?\n/).filter(Boolean).map((block) => {
    const event = block.match(/^event: (.+)$/m)?.[1];
    const data = block.match(/^data: (.+)$/m)?.[1];
    return { event, data: JSON.parse(data) };
  });
}

async function waitFor(predicate, message) {
  const deadline = Date.now() + 1500;
  while (!predicate() && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.ok(predicate(), message);
}

describe("API de conversas", () => {
  it("serve a interface e os arquivos estáticos", async (t) => {
    const { baseUrl } = await withServer(t);
    const page = await fetch(`${baseUrl}/`);
    const html = await page.text();
    const styles = await fetch(`${baseUrl}/styles.css`);

    assert.equal(page.status, 200);
    assert.match(html, /<title>Copilot Search<\/title>/);
    assert.equal(styles.status, 200);
    assert.match(styles.headers.get("content-type"), /text\/css/);
  });

  it("expõe status e encerra uma conversa com DELETE", async (t) => {
    const provider = fakeProvider();
    const { baseUrl } = await withServer(t, provider, config({ maxPromptChars: 80, maxTurns: 3 }));
    const status = await fetch(`${baseUrl}/api/status`);

    assert.equal(status.status, 200);
    assert.deepEqual(await status.json(), {
      mode: "mock",
      maxPromptChars: 80,
      maxTurns: 3,
    });

    const events = parseEvents(await (await postChat(baseUrl, { prompt: "olá" })).text());
    const deleted = await fetch(`${baseUrl}/api/chat/${events[0].data.conversationId}`, {
      method: "DELETE",
    });
    assert.equal(deleted.status, 204);
    assert.equal(provider.closedConversations, 1);
  });

  it("emite start, delta e done nessa ordem e envia a resposta completa", async (t) => {
    const { baseUrl } = await withServer(t);
    const response = await postChat(baseUrl, { prompt: "olá" });

    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type"), /text\/event-stream/);
    const events = parseEvents(await response.text());
    assert.deepEqual(events.map(({ event }) => event), ["start", "delta", "done"]);
    assert.deepEqual(events[0].data, {
      conversationId: events[0].data.conversationId,
      turn: 1,
      maxTurns: 8,
    });
    assert.equal(events[1].data.text, "Resposta: olá");
    assert.deepEqual(events[2].data, {});
  });

  it("reutiliza a mesma conversa na pergunta seguinte", async (t) => {
    const { baseUrl, provider } = await withServer(t);
    const first = parseEvents(await (await postChat(baseUrl, { prompt: "primeira" })).text());
    const conversationId = first[0].data.conversationId;
    const secondResponse = await postChat(baseUrl, { prompt: "segunda", conversationId });
    const second = parseEvents(await secondResponse.text());

    assert.equal(secondResponse.status, 200);
    assert.equal(second[0].data.conversationId, conversationId);
    assert.equal(second[0].data.turn, 2);
    assert.equal(provider.conversations.length, 1);
  });

  it("fecha a conversa e não chama ask se o cliente desconecta durante a criação", async (t) => {
    let beginCreate;
    let finishCreate;
    const creating = new Promise((resolve) => { beginCreate = resolve; });
    const createGate = new Promise((resolve) => { finishCreate = resolve; });
    let askCalled = false;
    const provider = fakeProvider({
      onCreate: async () => {
        beginCreate();
        await createGate;
      },
      onAsk: () => { askCalled = true; },
    });
    const { baseUrl } = await withServer(t, provider);
    const controller = new AbortController();
    const request = fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ prompt: "interromper durante a criação" }),
      signal: controller.signal,
    });
    const requestRejection = assert.rejects(request, { name: "AbortError" });

    await creating;
    controller.abort();
    await new Promise((resolve) => setTimeout(resolve, 30));
    finishCreate();
    await requestRejection;
    await waitFor(() => provider.closedConversations === 1, "a conversa não foi fechada");
    assert.equal(askCalled, false);
  });

  it("rejeita perguntas vazias, não textuais e acima do limite com 400", async (t) => {
    const { baseUrl } = await withServer(t, fakeProvider(), config({ maxPromptChars: 4 }));

    for (const prompt of ["", "   ", 42, null, "12345"]) {
      const response = await postChat(baseUrl, { prompt });
      assert.equal(response.status, 400, `prompt inválido: ${String(prompt)}`);
      assert.equal(typeof (await response.json()).error, "string");
    }
  });

  it("responde 404 para conversa inexistente", async (t) => {
    const { baseUrl } = await withServer(t);
    const response = await postChat(baseUrl, { prompt: "olá", conversationId: "ausente" });

    assert.equal(response.status, 404);
    assert.equal(typeof (await response.json()).error, "string");
  });

  it("responde 409 enquanto a conversa já está respondendo", async (t) => {
    let releaseAsk;
    const waiting = new Promise((resolve) => { releaseAsk = resolve; });
    const provider = fakeProvider({
      ask: async (_prompt, { onDelta }) => {
        await waiting;
        onDelta("concluído");
        return "concluído";
      },
    });
    const { baseUrl } = await withServer(t, provider);
    const firstResponsePromise = postChat(baseUrl, { prompt: "primeira" });
    const firstResponse = await firstResponsePromise;
    const reader = firstResponse.body.getReader();
    const firstChunk = await reader.read();
    const firstEvent = parseEvents(new TextDecoder().decode(firstChunk.value))[0];

    try {
      const busy = await postChat(baseUrl, {
        prompt: "outra",
        conversationId: firstEvent.data.conversationId,
      });
      assert.equal(busy.status, 409);
      await busy.body.cancel();
    } finally {
      releaseAsk();
      await reader.cancel();
    }
  });

  it("responde 429 ao exceder o limite de turnos", async (t) => {
    const { baseUrl } = await withServer(t, fakeProvider(), config({ maxTurns: 1 }));
    const first = parseEvents(await (await postChat(baseUrl, { prompt: "uma" })).text());
    const second = await postChat(baseUrl, {
      prompt: "duas",
      conversationId: first[0].data.conversationId,
    });

    assert.equal(second.status, 429);
    assert.equal(typeof (await second.json()).error, "string");
  });

  it("responde 429 ao exceder o limite de requisições", async (t) => {
    const { baseUrl } = await withServer(t, fakeProvider(), config({ rateLimitPerMinute: 1 }));
    const first = await postChat(baseUrl, { prompt: "uma" });
    assert.equal(first.status, 200);
    await first.body.cancel();

    const second = await postChat(baseUrl, { prompt: "duas" });
    assert.equal(second.status, 429);
    assert.equal(typeof (await second.json()).error, "string");
  });

  it("envia erro genérico sem expor detalhes do provider", async (t) => {
    const segredoDoErro = "detalhe-interno-123";
    const provider = fakeProvider({ ask: async () => { throw new Error(segredoDoErro); } });
    const { baseUrl } = await withServer(t, provider);
    const response = await postChat(baseUrl, { prompt: "falhe" });
    const events = parseEvents(await response.text());

    assert.equal(response.status, 200);
    assert.deepEqual(events.map(({ event }) => event), ["start", "error"]);
    assert.equal(typeof events[1].data.message, "string");
    assert.ok(events[1].data.message.length > 0);
    assert.ok(!events[1].data.message.includes(segredoDoErro));
  });

  it("aborta o signal do provider quando o cliente desconecta", async (t) => {
    let capturedSignal;
    const neverFinishes = new Promise(() => {});
    const provider = fakeProvider({
      ask: (_prompt, { signal }) => {
        capturedSignal = signal;
        return neverFinishes;
      },
    });
    const { baseUrl } = await withServer(t, provider);
    const response = await postChat(baseUrl, { prompt: "interromper" });
    const reader = response.body.getReader();
    await reader.read();
    await reader.cancel();

    await waitFor(() => capturedSignal?.aborted, "o signal não foi abortado");
  });

  it("recusa POST e DELETE cross-site e inclui a CSP", async (t) => {
    const { baseUrl } = await withServer(t);
    const status = await fetch(`${baseUrl}/api/status`);
    const csp = status.headers.get("content-security-policy");
    assert.ok(csp);
    assert.match(csp, /default-src 'self'/);
    assert.match(csp, /base-uri 'none'/);
    assert.match(csp, /frame-ancestors 'none'/);
    assert.match(csp, /object-src 'none'/);

    const deniedPost = await postChat(baseUrl, { prompt: "olá" }, { "sec-fetch-site": "cross-site" });
    assert.equal(deniedPost.status, 403);
    const created = parseEvents(await (await postChat(baseUrl, { prompt: "olá" })).text());
    const deniedDelete = await fetch(`${baseUrl}/api/chat/${created[0].data.conversationId}`, {
      method: "DELETE",
      headers: { "sec-fetch-site": "cross-site" },
    });
    assert.equal(deniedDelete.status, 403);
  });
});
