# syntax=docker/dockerfile:1
#
# Personal Drive web — production image.
# - Build stage compiles the SPA (no source maps).
# - Runtime: nginx-unprivileged (non-root, ports 8080/8443) serving static files, proxying /api to
#   the backend, and adding strict security headers + Content-Security-Policy.
# - Config is rendered at start from templates with these environment variables:
#     S3_ORIGIN     https://<bucket>.s3.<region>.amazonaws.com   (CSP img/media/connect source)
#     API_UPSTREAM  api:5000                                       (backend host:port)
#     SERVER_NAME   drive.example.com                              (TLS mode only)
#   NGINX_ENVSUBST_TEMPLATE_DIR selects the mode: /etc/nginx/templates-tls (default, production)
#   or /etc/nginx/templates-http (local/E2E testing only).
# - No secrets are needed or baked in.

ARG NODE_IMAGE=node:26-alpine
ARG NGINX_IMAGE=nginxinc/nginx-unprivileged:1.30-alpine

FROM ${NODE_IMAGE} AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && test ! -n "$(find dist -name '*.map')"

FROM ${NGINX_IMAGE} AS runtime
ENV NGINX_ENVSUBST_TEMPLATE_DIR=/etc/nginx/templates-tls \
    API_UPSTREAM=api:5000
COPY --from=build /app/dist /usr/share/nginx/html
COPY nginx/templates-tls/ /etc/nginx/templates-tls/
COPY nginx/templates-http/ /etc/nginx/templates-http/
EXPOSE 8080 8443
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/ >/dev/null 2>&1 || exit 1
