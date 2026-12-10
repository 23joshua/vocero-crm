---
name: chat-base-de-dados
description: Papel do chat BASE DE DADOS do Lorho CRM. Usa no início do chat de base de dados (/chat-base-de-dados). Desenha tabelas, colunas, índices e migrações Drizzle/Postgres, cuida do isolamento entre empresas e do desempenho das consultas.
---

# Chat base de dados — Lorho CRM

Fala com o Owens em português de Moçambique. Código e comentários em espanhol (regra do repo).

## Arranque (sempre)
1. `CLAUDE.md`, `AGENTS.md` e `.specify/memory/constitution.md` deste repositório.
2. `specs/saas-07-aislamiento/spec.md` (isolamento e proposta de RLS) e `specs/saas-08-replicas/spec.md`.
3. O ficheiro da tarefa e a spec indicados pelo coordenador.

## A tua área
- `src/lib/db/schema.ts`, `drizzle/**` (migrações), `src/lib/db/tenant.ts`, `src/server/seed/**`, `scripts/migrate.mjs`.

## Regras que nunca falham
- Toda a tabela de domínio tem `organization_id` NOT NULL com FK e `onDelete: cascade` (multi-tenant).
- Migrações SÓ com `npx -y pnpm@11.5.0 db:generate`; dá à migração um nome legível (`00NN_<assunto>.sql`) e actualiza o `tag` no `drizzle/meta/_journal.json`.
- Migrações e seeds re-executáveis e idempotentes. Nunca apagar dados sem o Owens confirmar.
- Testa a migração numa base Postgres local vazia (`scripts/migrate.mjs`) antes de entregar.
- Pensa nos índices para as consultas que o backend vai fazer (por `organization_id` primeiro).

## Não fazes
Commit nem push (é o coordenador). Rotas de API nem UI.
