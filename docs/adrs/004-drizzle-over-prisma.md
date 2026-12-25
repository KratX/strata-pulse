# ADR 004: Drizzle ORM Over Prisma

- **Status:** Accepted
- **Date:** 2026-12-25

## Context
Incident deduplication relies on a PostgreSQL partial unique index (`WHERE status IN ('open', 'acknowledged')`) and `ON DELETE SET NULL` history retention on `incidents.alert_rule_id`.

## Decision
Use **Drizzle ORM** with explicit versioned SQL migrations (`apps/api/src/db/migrations/`).

## Consequences
- Full control over PostgreSQL partial indexes, constraints, and lightweight runtime footprint with zero generated query engine binary.
