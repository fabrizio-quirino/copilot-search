function abortError() {
  return new DOMException("A resposta foi cancelada.", "AbortError");
}

export function createMockProvider() {
  let started = false;

  return {
    async start() {
      started = true;
    },

    async createConversation() {
      if (!started) throw new Error("O provider simulado não foi iniciado.");

      let closed = false;
      return {
        async ask(prompt, { onDelta, signal }) {
          if (closed || signal?.aborted) throw abortError();
          const text =
            `**Resposta simulada para sua pergunta.**\n\n` +
            `1. Primeiro ponto\n2. Segundo ponto\n\n` +
            `[Exemplo de link](https://example.com)\n\n` +
            `\`\`\`js\nconsole.log("Copilot Search");\n\`\`\``;
          const chunks = text.match(/\S+\s*/g) ?? [text];
          let complete = "";

          for (const chunk of chunks) {
            if (closed || signal?.aborted) throw abortError();
            onDelta(chunk);
            complete += chunk;
            await new Promise((resolve) => setTimeout(resolve, 12));
          }
          return complete;
        },

        async close() {
          closed = true;
        },
      };
    },

    async stop() {
      started = false;
    },
  };
}
