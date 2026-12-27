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
          const text = `Esta é uma resposta simulada para: ${prompt}`;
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
