# syntax=docker/dockerfile:1
# Build from the repo root: docker build -f services/Dockerfile --build-arg SERVICE=auth .
ARG SERVICE

FROM node:22-alpine AS build
ARG SERVICE
WORKDIR /repo
COPY package.json package-lock.json tsconfig.base.json ./
COPY services/common/package.json services/common/
COPY services/${SERVICE}/package.json services/${SERVICE}/
RUN npm ci -w services/common -w services/${SERVICE}
COPY services/common services/common
COPY services/${SERVICE} services/${SERVICE}
# Dereference the workspace link so the runtime image carries real files, not symlinks.
RUN npm run build -w services/common \
 && npm run build -w services/${SERVICE} \
 && npm prune --omit=dev \
 && rm -f node_modules/@app/common \
 && mkdir -p node_modules/@app/common \
 && cp -r services/common/dist services/common/package.json node_modules/@app/common/ \
 && mkdir -p /app \
 && cp -r node_modules /app/node_modules \
 && cp -r services/${SERVICE}/dist /app/dist \
 && (cp -r services/${SERVICE}/migrations /app/migrations 2>/dev/null || mkdir /app/migrations)

FROM node:22-alpine AS runtime
ARG SERVICE
ENV NODE_ENV=production SERVICE_NAME=${SERVICE} PORT=3000
WORKDIR /app
COPY --from=build --chown=node:node /app ./
# The service only needs the node binary. npm and yarn would add their own CVEs to the image.
RUN apk upgrade --no-cache \
 && rm -rf /usr/local/lib/node_modules /opt/yarn-* \
 && rm -f /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s --start-period=15s \
  CMD wget -qO- http://127.0.0.1:3000/health/live || exit 1
CMD ["node", "dist/server.js"]
