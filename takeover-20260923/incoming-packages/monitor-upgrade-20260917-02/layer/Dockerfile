ARG BASE_IMAGE=local/operations-portal:20260916-tax-01
FROM ${BASE_IMAGE}
USER root
WORKDIR /app
COPY app/monitor/page.tsx /app/app/monitor/page.tsx
COPY app/api/ops-monitor/route.ts /app/app/api/ops-monitor/route.ts
COPY app/interactions.css /app/app/interactions.css
COPY tests/ops-monitor.test.mjs /app/tests/ops-monitor.test.mjs
RUN pnpm build && mkdir -p /home/app && chown 10001:10001 /home/app
USER 10001:10001
