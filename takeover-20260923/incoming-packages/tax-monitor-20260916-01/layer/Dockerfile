ARG BASE_IMAGE
FROM ${BASE_IMAGE}
USER root
WORKDIR /app
COPY patch-tax-base.mjs /tmp/patch-tax-base.mjs
COPY tax/ /app/tax/
RUN node /tmp/patch-tax-base.mjs && node --check /app/auth/server.mjs && pnpm build && rm /tmp/patch-tax-base.mjs
USER 10001:10001
