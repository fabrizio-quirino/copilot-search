const INLINE_PATTERN = /(\*\*[^*]+\*\*|__[^_]+__|(?<!\*)\*[^*\n]+\*(?!\*)|(?<!_)_[^_\n]+_(?!_)|`[^`\n]+`|\[[^\]]+\]\([^)]+\))/g;

function appendInline(parent, text) {
  let lastIndex = 0;
  for (const match of text.matchAll(INLINE_PATTERN)) {
    parent.append(document.createTextNode(text.slice(lastIndex, match.index)));
    const token = match[0];
    let node;
    if (token.startsWith("**") || token.startsWith("__")) {
      node = document.createElement("strong");
      node.textContent = token.slice(2, -2);
    } else if (token.startsWith("*") || token.startsWith("_")) {
      node = document.createElement("em");
      node.textContent = token.slice(1, -1);
    } else if (token.startsWith("`")) {
      node = document.createElement("code");
      node.textContent = token.slice(1, -1);
    } else {
      const linkMatch = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token);
      let url;
      try {
        url = new URL(linkMatch[2]);
      } catch {
        url = null;
      }
      if (url && (url.protocol === "http:" || url.protocol === "https:")) {
        node = document.createElement("a");
        node.href = url.href;
        node.target = "_blank";
        node.rel = "noopener noreferrer";
        node.textContent = linkMatch[1];
      } else {
        node = document.createTextNode(token);
      }
    }
    parent.append(node);
    lastIndex = match.index + token.length;
  }
  parent.append(document.createTextNode(text.slice(lastIndex)));
}

function appendParagraph(parent, lines) {
  const paragraph = document.createElement("p");
  lines.forEach((line, index) => {
    if (index) paragraph.append(document.createElement("br"));
    appendInline(paragraph, line);
  });
  parent.append(paragraph);
}

export function renderMarkdown(text) {
  const fragment = document.createDocumentFragment();
  const lines = String(text).split(/\r?\n/);
  let paragraph = [];
  let list = null;
  let codeLines = [];
  let inCode = false;

  const flushParagraph = () => {
    if (paragraph.length) appendParagraph(fragment, paragraph);
    paragraph = [];
  };
  const closeList = () => { list = null; };

  for (const line of lines) {
    if (line.trimStart().startsWith("```")) {
      flushParagraph();
      closeList();
      if (inCode) {
        const wrapper = document.createElement("div");
        wrapper.className = "code-block";
        const toolbar = document.createElement("div");
        toolbar.className = "code-toolbar";
        const copy = document.createElement("button");
        copy.type = "button";
        copy.className = "copy-button";
        copy.textContent = "Copiar";
        copy.setAttribute("aria-label", "Copiar bloco de código");
        const codeText = codeLines.join("\n");
        copy.addEventListener("click", async () => {
          try {
            await navigator.clipboard.writeText(codeText);
            copy.textContent = "Copiado";
            window.setTimeout(() => { copy.textContent = "Copiar"; }, 1600);
          } catch {
            copy.textContent = "Não foi possível copiar";
          }
        });
        toolbar.append(copy);
        const pre = document.createElement("pre");
        const code = document.createElement("code");
        code.textContent = codeText;
        pre.append(code);
        wrapper.append(toolbar, pre);
        fragment.append(wrapper);
        codeLines = [];
        inCode = false;
      } else {
        inCode = true;
      }
      continue;
    }
    if (inCode) {
      codeLines.push(line);
      continue;
    }
    if (!line.trim()) {
      flushParagraph();
      closeList();
      continue;
    }

    const heading = /^(#{1,6})\s+(.+)$/.exec(line);
    if (heading) {
      flushParagraph();
      closeList();
      const element = document.createElement(`h${heading[1].length}`);
      appendInline(element, heading[2]);
      fragment.append(element);
      continue;
    }

    const listItem = /^\s*([-*]|\d+\.)\s+(.+)$/.exec(line);
    if (listItem) {
      flushParagraph();
      const ordered = /^\d/.test(listItem[1]);
      if (!list || list.tagName.toLowerCase() !== (ordered ? "ol" : "ul")) {
        closeList();
        list = document.createElement(ordered ? "ol" : "ul");
        fragment.append(list);
      }
      const item = document.createElement("li");
      if (ordered) item.value = Number.parseInt(listItem[1], 10);
      appendInline(item, listItem[2]);
      list.append(item);
      continue;
    }
    closeList();
    paragraph.push(line);
  }
  flushParagraph();
  if (inCode) {
    const pre = document.createElement("pre");
    const code = document.createElement("code");
    code.textContent = codeLines.join("\n");
    pre.append(code);
    fragment.append(pre);
  }
  return fragment;
}
