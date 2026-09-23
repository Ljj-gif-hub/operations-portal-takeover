ARG BASE_IMAGE=local/operations-portal:20260922-nav-size-fix-01
FROM ${BASE_IMAGE}

USER root
WORKDIR /app
COPY advertising/style.css /app/advertising/style.css
COPY shipping/style.css /app/shipping/style.css
COPY tax/style.css /app/tax/style.css
COPY tests/unified-ui.test.mjs /app/tests/unified-ui.test.mjs
RUN mkdir -p /home/app && chown 10001:10001 /home/app
USER 10001:10001
