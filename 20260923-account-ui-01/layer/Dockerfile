ARG BASE_IMAGE=local/operations-portal:20260922-shipping-table-fit-01
FROM ${BASE_IMAGE}

USER root
WORKDIR /app
COPY app/portal-shell.tsx /app/app/portal-shell.tsx
COPY app/portal.css /app/app/portal.css
COPY app/page.tsx /app/app/page.tsx
COPY app/globals.css /app/app/globals.css
COPY auth/app.js /app/auth/app.js
COPY auth/style.css /app/auth/style.css
COPY tests/unified-ui.test.mjs /app/tests/unified-ui.test.mjs
RUN rm -rf /app/dist /app/.vinext /app/.next /app/.wrangler \
    && pnpm build \
    && mkdir -p /home/app \
    && chown 10001:10001 /home/app
USER 10001:10001
