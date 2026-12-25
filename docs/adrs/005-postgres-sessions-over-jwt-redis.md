# ADR 005: PostgreSQL Opaque Sessions Over JWT + Redis

- **Status:** Accepted
- **Date:** 2026-12-25

## Context
StrataPulse requires immediate logout revocation, clean demo-session TTL expiry, and CSRF token binding without introducing Redis in the MVP stack.

## Decision
Store hashed opaque session tokens and per-session CSRF tokens in PostgreSQL (`sessions` table) paired with `HttpOnly`, `SameSite=Lax` cookies.

## Consequences
- Zero extra infrastructure beyond PostgreSQL 16 (keeps total Compose RAM `< 2.5 GB`).
- Instant server-side revocation on logout and strict tenant/role lookup on every request.
