# Instruções para agentes

- A fonte da verdade é o `SPEC.md`. Em caso de dúvida, siga a especificação e não amplie o escopo.
- Textos da interface, comentários e mensagens em português do Brasil.
- Código pequeno e legível, sem abstrações além das descritas. Comente somente o porquê.
- **Não execute o app em modo real nem chame o Copilot SDK pela rede.** Use apenas `npm test` e `npm run mock`; chamadas reais gastam créditos.
- Nunca crie `.env`, não imprima variáveis de ambiente e não grave tokens em arquivos.
- Não faça commit nem push. A revisão é feita à parte.

## Divisão do trabalho em paralelo (`/fleet`)

Cada agente altera somente os próprios arquivos:

1. **Servidor:** `package.json`, `.gitignore`, `.env.example`, `server/*`
2. **Interface:** `public/*`
3. **Testes:** `test/*`, escritos a partir do contrato das seções 4, 5 e 10

Ao final, o agente principal instala as dependências, roda `npm test` e corrige as falhas.
