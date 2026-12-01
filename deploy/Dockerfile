# One build, two small images: "api" (also runs the worker and migrations) and "web".
FROM node:24-slim AS build
ENV CI=1
RUN npm i -g pnpm@12.8.1
WORKDIR /src
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY packages/core/package.json packages/core/
COPY packages/stellar/package.json packages/stellar/
COPY packages/contracts/package.json packages/contracts/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN pnpm install --frozen-lockfile
COPY packages packages
COPY apps apps
# One at a time: building for another chip is heavy on memory.
RUN pnpm --workspace-concurrency=1 --filter './packages/*' --filter @trezo/api run build
# Next.js reads the API address at build time.
RUN NEXT_OUTPUT=standalone API_INTERNAL_URL=http://trezo-api:4000 pnpm --filter @trezo/web run build
RUN pnpm --filter @trezo/api deploy --prod --legacy /out/api

FROM node:24-slim AS api
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=node:node /out/api ./
USER node
CMD ["node", "dist/main.js"]

FROM node:24-slim AS web
ENV NODE_ENV=production HOSTNAME=0.0.0.0 PORT=3000
WORKDIR /app
COPY --from=build --chown=node:node /src/apps/web/.next/standalone ./
COPY --from=build --chown=node:node /src/apps/web/.next/static ./apps/web/.next/static
COPY --from=build --chown=node:node /src/apps/web/public ./apps/web/public
USER node
CMD ["node", "apps/web/server.js"]
