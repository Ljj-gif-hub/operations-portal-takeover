ARG BASE_IMAGE=local/operations-portal:20260923-account-ui-02

# 阶段 1：原样引用上一版镜像，只作为文件系统来源。
FROM ${BASE_IMAGE} AS previous

# 阶段 2：把上一版压平成单层文件系统，再叠加本版改动。
#
# 为什么必须压平（2026-09-23 实测）：
# 本项目的发布镜像是「FROM 上一版镜像」逐层叠加的，每版新增约 11 层。
# 层链长度实测：shipping-table-fit-01=142 → account-ui-01=153 → account-ui-02=164。
# 到 164 层时，构建本版的 RUN 层会在提交（commit）阶段被 overlay2 拒绝并报
# "max depth exceeded"（空层 `RUN echo ok` 仍能成功，带大量文件增删的真实构建层会失败）。
# 压平把层链重置回个位数，本版及后续各版的层深不再随版本累积。
#
# 注意：压平会丢掉原镜像的 config 继承，因此下面必须显式重新声明
# ENV / USER / WORKDIR / ENTRYPOINT / CMD / EXPOSE / HEALTHCHECK，
# 取值与 20260923-account-ui-02 镜像 `docker image inspect` 的结果逐项一致。
FROM scratch

COPY --from=previous / /

ENV PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
ENV NODE_VERSION=22.23.2
ENV YARN_VERSION=1.22.22
ENV NODE_ENV=production
ENV HOME=/home/app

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

ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["node", "auth/start.mjs"]
EXPOSE 3000
HEALTHCHECK --interval=20s --timeout=8s --start-period=45s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health',{signal:AbortSignal.timeout(6000)}).then(async r=>{if(!r.ok||(await r.json()).authentication!=='session')process.exit(1)}).catch(()=>process.exit(1))"
