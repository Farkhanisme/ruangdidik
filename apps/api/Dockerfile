FROM node:24-alpine AS build
RUN npm i -g pnpm@12.26.0
WORKDIR /repo
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
RUN pnpm install --frozen-lockfile --filter @simos/api...
COPY tsconfig.base.json ./
COPY apps/api apps/api
RUN pnpm --filter @simos/api build \
 && pnpm --filter @simos/api deploy --prod /out

FROM node:24-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /out ./
USER node
EXPOSE 3000
CMD ["node", "dist/server.js"]
