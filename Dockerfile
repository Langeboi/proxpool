# ProxMAXX: one image with the API, job worker and the built web UI.
FROM node:22-alpine AS build
WORKDIR /src
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci
COPY apps apps
RUN npm run build

FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --omit=dev -w @proxpool/api --include-workspace-root=false

FROM node:22-alpine
ENV NODE_ENV=production PORT=8080 WEB_DIR=/app/web
WORKDIR /app/apps/api
COPY --from=deps /app/node_modules /app/node_modules
COPY apps/api/package.json ./
COPY apps/api/migrations ./migrations
COPY --from=build /src/apps/api/dist ./dist
COPY --from=build /src/apps/web/dist /app/web
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1
CMD ["node", "dist/index.js"]
