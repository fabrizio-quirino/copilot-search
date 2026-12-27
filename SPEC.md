# Especificação: Copilot Search

Aplicativo web com aparência de buscador, no estilo do Google, que é apenas um wrapper de chatbot para o GitHub Copilot, usando o SDK oficial `@github/copilot-sdk`.

## 1. Objetivo

1. A pessoa abre a página e vê um logotipo, um campo de busca central e dois botões.
2. Ao enviar uma pergunta, a tela vira uma conversa: a busca vai para o topo e a resposta aparece aos poucos (streaming).
3. A pessoa pode continuar a conversa ou começar outra.

Fora do escopo: login, banco de dados, publicação em produção, busca real na web.

## 2. Stack

- Node.js >= 22.12, ES modules, JavaScript sem etapa de build.
- Dependências de produção: somente `express` (v5) e `@github/copilot-sdk` (1.0.34, versão exata).
- Frontend em HTML, CSS e JavaScript puros. Sem CDN e sem fontes externas.
- Testes com `node --test` e `fetch` nativo. Sem dependências de desenvolvimento.

## 3. Estrutura

```
server/index.js            lê a configuração, escolhe o provider, inicia e encerra o servidor
server/config.js           lê e valida variáveis de ambiente
server/app.js              createApp({ provider, config }): rotas, validação, limites, SSE
server/copilotProvider.js  integração com o SDK
server/mockProvider.js     respostas simuladas, sem rede e sem créditos
public/index.html
public/styles.css
public/app.js              interface e leitura do SSE
public/markdown.js         renderMarkdown(texto) -> DocumentFragment
test/app.test.js
.env.example
.gitignore
```

## 4. Contrato do provider

Os dois providers têm a mesma interface, para que `app.js` não conheça o SDK:

```js
await provider.start();
const conversa = await provider.createConversation();
await conversa.ask(pergunta, { onDelta, signal }); // resolve com o texto completo
await conversa.close();
await provider.stop();
```

### Uso do SDK (API verificada na versão 1.0.34)

```js
import { CopilotClient } from "@github/copilot-sdk";

const client = new CopilotClient({
  mode: "empty",
  baseDirectory,
  logLevel: "error",
  ...(token ? { gitHubToken: token } : { useLoggedInUser: true }),
});
await client.start();

const session = await client.createSession({
  model: "auto",
  streaming: true,
  availableTools: [],               // chatbot puro: sem shell, arquivos ou rede
  infiniteSessions: { enabled: false },
  systemMessage: { mode: "replace", content: INSTRUCOES },
  onPermissionRequest: () => ({ kind: "reject" }),
});
const off = session.on("assistant.message_delta", (e) => onDelta(e.data.deltaContent));
const final = await session.sendAndWait({ prompt }, timeoutMs); // final?.data.content
off();
await session.abort();       // cancela a resposta em andamento
await session.disconnect();
await client.stop();
```

- Se nenhum delta chegar, enviar `final.data.content` como um único delta.
- `signal` abortado chama `session.abort()`.
- Se `sendAndWait` falhar, chamar `session.abort()` antes de propagar o erro.
- Com token, usar uma pasta temporária própria fora do repositório e removê-la ao encerrar. Sem token, usar `COPILOT_HOME` ou `~/.copilot` para preservar as credenciais do Copilot CLI; nunca remover essa pasta.
- `INSTRUCOES`: assistente em português do Brasil, respostas diretas de até cerca de 200 palavras, Markdown simples, admitir quando não souber e não afirmar que pesquisou na web.

## 5. API HTTP

| Rota | Comportamento |
|---|---|
| `GET /api/status` | `{ mode: "copilot" \| "mock", maxPromptChars, maxTurns }` |
| `POST /api/chat` | corpo `{ prompt, conversationId? }`, resposta `text/event-stream` |
| `DELETE /api/chat/:id` | encerra a conversa, `204` |

Eventos SSE, cada um com `data:` em JSON:

- `event: start` com `{ conversationId, turn, maxTurns }`
- `event: delta` com `{ text }`
- `event: done` com `{}`
- `event: error` com `{ message }`

Erros antes do stream são JSON `{ error }`: `400` para pergunta vazia, não textual ou longa demais; `404` para conversa inexistente; `409` se a conversa já estiver respondendo; `429` para limite de turnos ou de requisições.

Se o cliente desconectar, cancelar a resposta. Usar `res.on("close")` com `!res.writableEnded`.

## 6. Economia de tokens

- Só a pergunta nova é enviada; o contexto fica na sessão do SDK, no servidor.
- `MAX_PROMPT_CHARS` (padrão 1000), `MAX_TURNS` por conversa (padrão 8), `RATE_LIMIT_PER_MINUTE` (padrão 10, global, em memória).
- Conversas ociosas por 15 minutos são encerradas. Máximo de 20 conversas simultâneas (a mais antiga ociosa sai).
- `REQUEST_TIMEOUT_MS` (padrão 60000).
- Nenhuma chamada ao Copilot ocorre sem ação da pessoa.

## 7. Segurança

- O token existe somente no servidor, em `COPILOT_GITHUB_TOKEN`. Nunca vai para o navegador, para logs nem para respostas de erro.
- Sem token, o SDK usa o login local do Copilot CLI.
- `.env` no `.gitignore`; `.env.example` sem valores reais.
- Servidor em `127.0.0.1` por padrão (`HOST` e `PORT` configuráveis).
- `POST` e `DELETE` recusam com `403` quando `Sec-Fetch-Site` for `cross-site`.
- Cabeçalhos: `Content-Security-Policy: default-src 'self'; base-uri 'none'; frame-ancestors 'none'; object-src 'none'` e `X-Content-Type-Options: nosniff`. Portanto, nada de script, `style=` ou manipulador de evento inline.
- `renderMarkdown` cria nós com `createElement` e `textContent`. **Proibido `innerHTML`.** Links somente `http:` e `https:`, com `rel="noopener noreferrer"`.
- Detalhes de erro vão para o log do servidor; a pessoa recebe uma mensagem genérica em português.

## 8. Interface

- Nome "Copilot Search" em texto, com letras coloridas. Não usar o logotipo do Google nem do GitHub.
- Tela inicial branca e espaçosa: logotipo grande, campo arredondado com sombra leve e lupa em SVG, botões **Pesquisar** e **Estou com sorte** (envia uma pergunta sorteada de uma lista fixa).
- Conversa: cabeçalho fixo com logotipo pequeno (volta ao início) e botão **Nova conversa**; perguntas e respostas em coluna de até 720px; campo de continuação fixo embaixo, com botão **Enviar** que vira **Parar** durante a resposta.
- Mostrar "turno X de Y" e o aviso "Respostas geradas por IA. Confira informações importantes."
- Em modo simulado, mostrar o selo "Modo simulado".
- Markdown: parágrafos, títulos, negrito, itálico, código inline, blocos de código com botão Copiar, listas e links.
- Responsivo a partir de 360px, tema claro e escuro via `prefers-color-scheme`, foco visível, rótulos acessíveis, `aria-live="polite"` só para o estado (e não a cada delta), respeito a `prefers-reduced-motion`.
- Enter envia; Shift+Enter quebra linha no campo da conversa.
- Só rolar automaticamente se a pessoa já estiver no fim da página.

## 9. Scripts

- `npm start`: `node --env-file-if-exists=.env server/index.js`
- `npm run mock`: o mesmo com `--mock`, sem consumir créditos
- `npm test`: `node --test`

## 10. Critérios de aceite

Testes automatizados com um provider falso, sem rede:

1. Conversa nova devolve `start`, `delta` e `done`, nessa ordem, e o texto chega completo.
2. A segunda pergunta reutiliza a mesma conversa.
3. Pergunta vazia, não textual e longa demais: `400`.
4. Conversa inexistente: `404`. Conversa ocupada: `409`.
5. Limite de turnos e limite por minuto: `429`.
6. Falha do provider gera `event: error` sem vazar o texto original do erro.
7. Desconexão do cliente aborta o `signal`.
8. `cross-site` recebe `403`; a CSP está presente.

`npm test` passa e `npm run mock` abre a interface completa.
