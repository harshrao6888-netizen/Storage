# syntax=docker/dockerfile:1
#
# Personal Drive API — production image.
# - Multi-stage: TypeScript is compiled in a build stage; the runtime holds only dist/ and
#   production dependencies.
# - Runs as the unprivileged `node` user; application files are owned by root (read-only to it).
# - No secrets are baked in: configuration comes from the environment at runtime, and on EC2
#   AWS credentials come from the instance role (IMDSv2), never from access keys.
# - .dockerignore excludes .env*, tests, node_modules and VCS data from the build context.

ARG NODE_IMAGE=node:26-alpine

FROM ${NODE_IMAGE} AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build

FROM ${NODE_IMAGE} AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force

FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=5000 \
    TRUST_PROXY=1
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
USER node
EXPOSE 5000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:5000/api/v1/health >/dev/null || exit 1
CMD ["node", "dist/server.js"]
