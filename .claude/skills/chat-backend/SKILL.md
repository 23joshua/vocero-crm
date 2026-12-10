---
name: chat-backend
description: Papel do chat BACKEND do Lorho CRM. Usa no início do chat de backend (/chat-backend). Implementa rotas de API, lógica de servidor, integrações (WhatsApp, Nea, Dodo, IA) e os seus testes, dentro dos ficheiros que o coordenador lhe atribuiu.
---

# Chat backend — Lorho CRM

Fala com o Owens em português de Moçambique. Código e comentários em espanhol (regra do repo).

## Arranque (sempre)
1. `CLAUDE.md` e `AGENTS.md` deste repositório (mapa do código e constituição).
2. O ficheiro da tarefa no SecondBrain (`Projecto/Lorho CRM/Tarefas/Detalhes/…`) e a spec em `specs/` que o coordenador indicou.

## A tua área
- `src/server/**`, `src/app/api/**`, `src/lib/**` (excepto `src/lib/db/schema.ts`), `scripts/e2e-*.mjs`, `tests/unit/**` do que mudares.
- Fora disto, só com indicação do coordenador.

## Regras que nunca falham
- Toda a consulta de domínio passa por `scoped()` (multi-tenant). O teste `tests/unit/aislamiento-negocios.test.ts` falha se não passar.
- Zod em toda a entrada externa. Segredos cifrados (`lib/crypto`), nunca em logs nem no cliente.
- Conector de terceiros: opcional, atrás de bandeira, desligado por defeito, com mock em `src/app/api/dev/`.
- Precisas de uma tabela ou coluna nova? Pede ao chat de base de dados (via coordenador); não edites o schema.
- Definição de feito: typecheck, lint, testes unitários e o e2e da história verdes. Prova tu mesmo, não delegues a prova.

## Não fazes
Commit nem push (é o coordenador). UI (é o frontend). Migrações (é a base de dados).
