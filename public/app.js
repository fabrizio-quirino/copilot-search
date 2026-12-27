import { renderMarkdown } from "/markdown.js";

const initialForm = document.querySelector("#form-inicial");
const initialInput = document.querySelector("#pergunta-inicial");
const home = document.querySelector("#inicio");
const chat = document.querySelector("#conversa");
const messages = document.querySelector("#mensagens");
const chatForm = document.querySelector("#form-conversa");
const chatInput = document.querySelector("#pergunta-conversa");
const sendButton = document.querySelector("#enviar");
const stopButton = document.querySelector("#parar");
const statusRegion = document.querySelector("#estado");
const modeBadge = document.querySelector("#selo-modo");
const turnLimitNote = document.querySelector("#aviso-limite-turnos");

const luckyQuestions = [
  "Como funciona a energia solar?",
  "Quais são algumas boas práticas para aprender algo novo?",
  "Explique a diferença entre clima e tempo.",
  "Como posso organizar melhor meu dia?"
];

let conversationId = null;
let requestController = null;
let waiting = false;
let turns = 0;
let maxTurns = 8;

function announce(message) {
  statusRegion.textContent = message;
}

function atPageBottom() {
  return window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 140;
}

function scrollToBottom() {
  const behavior = matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
  window.scrollTo({ top: document.documentElement.scrollHeight, behavior });
}

function showChat() {
  home.classList.add("hidden");
  chat.classList.remove("hidden");
}

function addQuestion(text) {
  const wrapper = document.createElement("article");
  wrapper.className = "message message-question";
  wrapper.textContent = text;
  wrapper.setAttribute("aria-label", "Sua pergunta");
  messages.append(wrapper);
  return wrapper;
}

function addAnswer() {
  const wrapper = document.createElement("article");
  wrapper.className = "message message-answer";
  wrapper.setAttribute("aria-label", "Resposta do Copilot");
  const turnLabel = document.createElement("p");
  turnLabel.className = "turn-indicator";
  const content = document.createElement("div");
  content.className = "answer-content";
  wrapper.append(turnLabel, content);
  messages.append(wrapper);
  return { element: content, turnLabel };
}

function setWaiting(value) {
  waiting = value;
  stopButton.classList.toggle("hidden", !value);
  updateTurnLimit();
  if (!value && turns < maxTurns) chatInput.focus();
}

function updateTurnLimit() {
  const limitReached = turns >= maxTurns;
  turnLimitNote.classList.toggle("hidden", !limitReached);
  sendButton.classList.toggle("hidden", waiting || limitReached);
  chatInput.disabled = waiting || limitReached;
  sendButton.disabled = waiting || limitReached || !chatInput.value.trim();
}

function updateAnswer(element, text) {
  const shouldScroll = atPageBottom();
  element.replaceChildren(renderMarkdown(text));
  if (shouldScroll) scrollToBottom();
}

function dispatchSseBlock(block, state) {
  let eventName = "message";
  const data = [];
  for (const line of block.split(/\r\n|\r|\n/)) {
    if (line.startsWith("event:")) eventName = line.slice(6).trim();
    if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
  }
  if (!data.length) return;
  let payload;
  try {
    payload = JSON.parse(data.join("\n"));
  } catch {
    return;
  }
  if (eventName === "start") {
    conversationId = payload.conversationId;
    turns = payload.turn;
    maxTurns = payload.maxTurns;
    state.turnLabel.textContent = `Turno ${turns} de ${maxTurns}`;
    updateTurnLimit();
    announce(`Turno ${turns} de ${maxTurns}. Gerando resposta.`);
  } else if (eventName === "delta") {
    state.text += payload.text || "";
    updateAnswer(state.element, state.text);
  } else if (eventName === "done") {
    state.done = true;
  } else if (eventName === "error") {
    state.error = payload.message || "Não foi possível gerar uma resposta.";
    state.done = true;
  }
}

async function submitQuestion(rawText) {
  const prompt = rawText.trim();
  if (!prompt || waiting) return;
  showChat();
  addQuestion(prompt);
  const answer = addAnswer();
  const shouldScroll = atPageBottom();
  if (shouldScroll) scrollToBottom();
  chatInput.value = "";
  resizeComposer();
  setWaiting(true);
  requestController = new AbortController();
  const state = { element: answer.element, turnLabel: answer.turnLabel, text: "", done: false, error: null };
  try {
    const response = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Accept": "text/event-stream" },
      body: JSON.stringify({ prompt, ...(conversationId ? { conversationId } : {}) }),
      signal: requestController.signal
    });
    if (!response.ok) {
      let message = "Não foi possível enviar sua pergunta. Tente novamente.";
      try {
        const payload = await response.json();
        if (payload.error) message = payload.error;
      } catch {}
      answer.element.textContent = message;
      announce(message);
      return;
    }
    if (!response.body) throw new Error("A resposta não pode ser lida.");

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let pending = "";
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      pending += decoder.decode(value, { stream: true });
      let separator;
      while ((separator = /\r?\n\r?\n|\r\r/.exec(pending))) {
        dispatchSseBlock(pending.slice(0, separator.index), state);
        pending = pending.slice(separator.index + separator[0].length);
      }
    }
    pending += decoder.decode();
    if (pending.trim()) dispatchSseBlock(pending, state);
    if (state.error) {
      answer.element.textContent = state.error;
      announce(state.error);
    } else if (state.done) {
      announce(turns >= maxTurns
        ? "Limite de turnos atingido. Clique em Nova conversa para continuar."
        : "Resposta concluída.");
    } else if (!state.done && !requestController.signal.aborted) {
      answer.element.textContent = "A conexão foi interrompida. Tente enviar sua pergunta novamente.";
      announce("A conexão foi interrompida.");
    }
  } catch (error) {
    if (error.name === "AbortError") {
      if (!state.text) answer.element.textContent = "Resposta interrompida.";
      announce("Resposta interrompida.");
    } else {
      answer.element.textContent = "Não foi possível conectar. Verifique se o servidor está em execução e tente novamente.";
      announce("Não foi possível conectar ao servidor.");
    }
  } finally {
    requestController = null;
    setWaiting(false);
    sendButton.disabled = turns >= maxTurns || !chatInput.value.trim();
  }
}

function resizeComposer() {
  const styles = getComputedStyle(chatInput);
  const verticalPadding = Number.parseFloat(styles.paddingTop) + Number.parseFloat(styles.paddingBottom);
  const lineHeight = Number.parseFloat(styles.lineHeight) || 22;
  chatInput.rows = Math.max(1, Math.min(6, Math.ceil((chatInput.scrollHeight - verticalPadding) / lineHeight)));
}

async function startNewConversation() {
  if (requestController) requestController.abort();
  if (conversationId) {
    fetch(`/api/chat/${encodeURIComponent(conversationId)}`, { method: "DELETE" }).catch(() => {});
  }
  conversationId = null;
  turns = 0;
  updateTurnLimit();
  messages.replaceChildren();
  chat.classList.add("hidden");
  home.classList.remove("hidden");
  initialInput.value = "";
  initialInput.focus();
  announce("Nova conversa iniciada.");
}

initialForm.addEventListener("submit", (event) => {
  event.preventDefault();
  submitQuestion(initialInput.value);
});
document.querySelector("#botao-sorte").addEventListener("click", () => {
  const question = luckyQuestions[Math.floor(Math.random() * luckyQuestions.length)];
  initialInput.value = question;
  submitQuestion(question);
});
chatForm.addEventListener("submit", (event) => {
  event.preventDefault();
  submitQuestion(chatInput.value);
});
chatInput.addEventListener("input", () => {
  resizeComposer();
  sendButton.disabled = waiting || turns >= maxTurns || !chatInput.value.trim();
});
chatInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    chatForm.requestSubmit();
  }
});
stopButton.addEventListener("click", () => requestController?.abort());
document.querySelector("#nova-conversa").addEventListener("click", startNewConversation);
document.querySelector("#logo-inicio").addEventListener("click", startNewConversation);

fetch("/api/status")
  .then((response) => response.ok ? response.json() : null)
  .then((data) => {
    if (!data) return;
    if (Number.isInteger(data.maxPromptChars)) {
      initialInput.maxLength = data.maxPromptChars;
      chatInput.maxLength = data.maxPromptChars;
    }
    if (Number.isInteger(data.maxTurns)) maxTurns = data.maxTurns;
    if (data.mode === "mock") modeBadge.classList.remove("hidden");
  })
  .catch(() => {});
