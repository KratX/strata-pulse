# Multi-stage production Dockerfile for StrataPulse Next.js Console (standalone output)
FROM node:22-alpine AS base
RUN corepack enable && corepack prepare pnpm@10.12.4 --activate
WORKDIR /app

FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/config/package.json packages/config/
COPY packages/contracts/package.json packages/contracts/
COPY apps/web/package.json apps/web/
RUN pnpm install --frozen-lockfile --filter @stratapulse/web...

FROM deps AS build
ENV NEXT_TELEMETRY_DISABLED=1
ENV NEXT_OUTPUT_STANDALONE=true
COPY packages/config packages/config
COPY packages/contracts packages/contracts
COPY apps/web apps/web
RUN pnpm --filter @stratapulse/contracts build && pnpm --filter @stratapulse/web build

FROM node:22-alpine AS runner
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV HOSTNAME=0.0.0.0
ENV PORT=3000
WORKDIR /app

RUN addgroup -S stratapulse && adduser -S stratapulse -G stratapulse
COPY --from=build --chown=stratapulse:stratapulse /app/apps/web/.next/standalone ./
COPY --from=build --chown=stratapulse:stratapulse /app/apps/web/.next/static ./apps/web/.next/static

USER stratapulse
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
