# Copilot Search

Chatbot com aparência de buscador, no estilo do Google, que funciona como um wrapper do GitHub Copilot. A pessoa faz uma pergunta, e a resposta do Copilot aparece aos poucos na tela.

Atividade da disciplina **Intelligent Web Development**, MBA em Engenharia de Software.

![Tela inicial do Copilot Search](docs/tela-inicial.png)

![Conversa real com o GitHub Copilot](docs/conversa-real.png)

## Como executar

Requer Node.js 22.12 ou superior.

```bash
git clone https://github.com/fabrizio-quirino/copilot-search.git
cd copilot-search
npm install
```

### Sem gastar créditos

```bash
npm run mock
```

Abre a interface completa com respostas simuladas, sem conta e sem chave.

### Com o GitHub Copilot

É preciso ter uma conta com Copilot ativo (o plano gratuito serve). Escolha uma forma de autenticação:

- **Login local:** `npm install -g @github/copilot` e depois `copilot login`.
- **Token:** copie `.env.example` para `.env` e preencha `COPILOT_GITHUB_TOKEN` com um token *fine-grained* da sua conta pessoal, com a permissão **Copilot Requests**.

```bash
npm start
```

Depois, acesse <http://127.0.0.1:3000>. Cada pergunta consome créditos do Copilot.

### Testes

```bash
npm test
```

São 14 testes, sem rede e sem consumo de créditos.

## Arquitetura

```mermaid
flowchart LR
  N[Navegador] -- "POST /api/chat" --> E[Servidor Express]
  E -- "SSE: start, delta, done" --> N
  E --> P{Provider}
  P -- npm start --> S[SDK do GitHub Copilot]
  P -- npm run mock --> M[Respostas simuladas]
```

| Parte | Responsabilidade |
|---|---|
| `public/` | Interface em HTML, CSS e JavaScript puros |
| `server/app.js` | Rotas, validação, limites e streaming |
| `server/copilotProvider.js` | Integração com o SDK oficial `@github/copilot-sdk` |
| `server/mockProvider.js` | Respostas simuladas |

Os dois providers seguem o mesmo contrato, então o servidor e os testes não dependem do SDK.

## Decisões

**Chave protegida**
- O token existe somente no servidor e nunca é enviado ao navegador.
- O `.env` está no `.gitignore`, e o servidor atende apenas a máquina local por padrão.

**Consumo de tokens controlado**
- O navegador envia só a pergunta nova; o contexto fica na sessão do SDK.
- Há limite de 1.000 caracteres por pergunta, 8 turnos por conversa e 10 perguntas por minuto, ajustáveis no `.env`.
- O botão **Parar** e o fechamento da página cancelam a resposta em andamento.

**Segurança**
- O Copilot roda sem ferramentas: não acessa arquivos, terminal nem rede.
- As respostas são exibidas sem `innerHTML`, e a página usa uma Content Security Policy restritiva.

## Como o GitHub Copilot foi usado

1. O [SPEC.md](SPEC.md) definiu os requisitos, e o [AGENTS.md](AGENTS.md), as regras de trabalho dos agentes.
2. O **GitHub Copilot CLI**, com o comando `/fleet`, gerou o código com três agentes em paralelo: servidor, interface e testes.
3. Uma revisão encontrou nove pontos a corrigir, como o botão Copiar, que copiava um texto vazio. O próprio Copilot fez as correções.

A construção e as correções consumiram 6,59 créditos de IA. A especificação, a revisão e este README tiveram apoio do Claude.

![GitHub Copilot CLI executando o /fleet com três agentes](docs/copilot-fleet.png)

## Limitações

- As conversas ficam em memória e se perdem ao reiniciar o servidor.
- O app foi feito para uso local, sem login de usuários, e não deve ser publicado com uma chave pessoal.
- As respostas vêm do modelo, sem busca na web, e podem conter erros.
