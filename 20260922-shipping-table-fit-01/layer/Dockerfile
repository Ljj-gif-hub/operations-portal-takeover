ARG BASE_IMAGE=local/operations-portal:20260922-react-monitoring-01
FROM ${BASE_IMAGE}

USER root
WORKDIR /app
COPY app/layout.tsx /app/app/layout.tsx
COPY app/page.tsx /app/app/page.tsx
COPY app/portal-shell.tsx /app/app/portal-shell.tsx
COPY app/monitoring.css /app/app/monitoring.css
COPY app/advertising/page.tsx /app/app/advertising/page.tsx
COPY app/shipping/page.tsx /app/app/shipping/page.tsx
COPY app/tax/page.tsx /app/app/tax/page.tsx
COPY auth/server.mjs /app/auth/server.mjs
COPY auth/advertising-handler.mjs /app/auth/advertising-handler.mjs
COPY tests/unified-ui.test.mjs /app/tests/unified-ui.test.mjs
COPY tests/react-monitoring.test.mjs /app/tests/react-monitoring.test.mjs
RUN rm -rf /app/dist /app/.vinext /app/.next /app/.wrangler \
    && pnpm build \
    && mkdir -p /home/app \
    && chown 10001:10001 /home/app
USER 10001:10001
