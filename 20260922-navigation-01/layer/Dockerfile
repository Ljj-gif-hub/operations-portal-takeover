ARG BASE_IMAGE=local/operations-portal:20260917-monitor-03
FROM ${BASE_IMAGE}

USER root
WORKDIR /app
COPY app/page.tsx /app/app/page.tsx
COPY app/portal.css /app/app/portal.css
COPY tests/navigation-ui.test.mjs /app/tests/navigation-ui.test.mjs
RUN pnpm build && mkdir -p /home/app && chown 10001:10001 /home/app
USER 10001:10001
