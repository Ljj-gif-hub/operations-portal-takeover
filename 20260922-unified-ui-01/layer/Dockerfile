ARG BASE_IMAGE=local/operations-portal:20260922-navigation-01
FROM ${BASE_IMAGE}

USER root
WORKDIR /app
COPY app/page.tsx /app/app/page.tsx
COPY app/portal.css /app/app/portal.css
COPY advertising/index.html /app/advertising/index.html
COPY advertising/style.css /app/advertising/style.css
COPY shipping/index.html /app/shipping/index.html
COPY shipping/style.css /app/shipping/style.css
COPY tax/index.html /app/tax/index.html
COPY tax/style.css /app/tax/style.css
COPY tests/unified-ui.test.mjs /app/tests/unified-ui.test.mjs
RUN pnpm build && mkdir -p /home/app && chown 10001:10001 /home/app
USER 10001:10001
