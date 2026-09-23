# 源码接管工作区（takeover-20260923）

本次动作：**只读**从 Ubuntu 服务器（`192.168.0.2`）拉取运营门户全量源码 → 本机落库 → 纳入 Git 版本管理。
**未改动任何上传 / 部署逻辑**，未在服务器写入生产数据，未触碰 `install.sh` / `promote.sh` / `SHA256SUMS`。

---

## 一、关键结论：源码在哪一份

| 用途 | 位置 | 说明 |
| --- | --- | --- |
| **当前生产全量源码（权威）** | `current-source/` | 从运行镜像 `local/operations-portal:20260922-shipping-table-fit-01` 的 `/app` 导出，91 个文件 |
| 迁移基线（09-09 原始全量） | `sources/tiktok/dashboard/` | 服务器 `releases/20260909-validation-03/sources/` |
| agents 服务源码 | `sources/agent-skill-manager/` | 对应容器 `operations-validation-agents-1` |
| Python worker 源码 | `sources/tiktok/` | `src/tiktok_profit/`、`ubuntu_worker.py`、`scripts/` |
| 历史增量包 | `incoming-packages/`、`release-layers/` | 见下方"为什么不能叠加复原" |

**为什么以镜像为准**：服务器上 `20260911-*`、`20260914-*`、`20260916-tax-01` 等中间版本的增量包已不存在（`releases/` 下仅 `20260917-monitor-03` 保留了 `layer/`），无法用"基线 + 增量叠加"复原当前源码。运行镜像的 `/app` 是唯一完整且权威的来源。

---

## 二、目录说明

```
takeover-20260923/
├─ README.md                      本文件
├─ current-source/                ← 当前生产全量源码（权威）
├─ sources/                       迁移基线：dashboard / agent-skill-manager / tiktok
├─ incoming-packages/             incoming/*/layer + 各包元数据
├─ release-layers/                releases/*/layer（仅 monitor-03）
├─ _raw/                          原始 tar 归档（.gitignore 已排除，仅本机留存）
│
├─ server-baseline-before.txt     拉取前服务器基线（哈希清单 + 容器 + 健康）
├─ server-baseline-after.txt      拉取后同一脚本输出
├─ server-change-check.txt        ← 前后逐行比对结果（证明零变更）
├─ pull-step1-report.txt          服务器端打包与哈希
├─ pull-step2-report.txt          镜像源码导出与哈希
├─ pull-step3-scp.txt             ← 本地落地哈希 vs 服务器端哈希对照
├─ extract-report.txt             解包清单
├─ diff-baseline-vs-current.txt   ← 09-09 基线 vs 当前源码差异
├─ verify-consistency.txt         ← 本机发布包 vs 镜像源码逐文件比对
├─ git-init-report.txt            仓库初始化
├─ git-verify.txt                 仓库复核（分支 / 提交 / 追踪文件）
└─ server-cleanup.txt             服务器临时文件清理与最终状态
```

---

## 三、校验证据

1. **归档完整性**：4 个 tar 的本地 SHA-256 与服务器端逐一**完全一致**（见 `pull-step3-scp.txt`）。
2. **服务器零变更**：
   - `sources` 清单 **145 个文件哈希全部相同** → `MANIFEST_IDENTICAL=True`
   - `uptime` 仍为 `2026-09-14 01:28:41`（未重启）
   - 三个容器 `ImageID` / `StartedAt` / `RestartCount` 全部一致，均为 `Restarts=0`
3. **源码一致性**：本机 7 个发布包的 `layer/` 与镜像源码逐文件比对，最后一次发布 `20260922-shipping-table-fit-01` **除 `app/portal.css` 外全部一致**。
4. **基线差异**（09-09 → 当前，仅 `app/ lib/ public/ 配置` 范围）：
   - 未变 24 个、修改 16 个、**新增 13 个**、移除 0 个
   - 新增的 13 个中，`app/portal-shell.tsx`、`app/monitoring.css`、`app/{advertising,shipping,tax}/page.tsx` 来自 09-22 React 迁移；另 8 个 `lib/listing/*` 是上架/发布能力模块

---

## 四、必须知道的两个坑

**1. `app/portal.css` 的改动从未生效**
该文件存在于 09-22 各发布包的 `layer/` 中，但**从 `20260922-unified-ui-01` 之后的所有 `Dockerfile` 都没有 `COPY app/portal.css`**。因此镜像里的 `portal.css` 至今仍是 `unified-ui-01` 的版本，后续 5 个包里的改动全部落空。
→ 接管后如果要改 `portal.css`，**必须同时在 `layer/Dockerfile` 里补上**：
```
COPY app/portal.css /app/app/portal.css
```
（已核实：`navigation-01` 与 `unified-ui-01` 的 Dockerfile 有该行，其余 5 个没有。）

**2. 增量式 Dockerfile 是白名单机制**
`layer/Dockerfile` 首行 `FROM ${BASE_IMAGE}`（上一版镜像），只 `COPY` 这次改动的文件。**没被 `COPY` 的文件改了也不会进镜像**。改任何新文件前，先确认它在 `COPY` 列表里。

---

## 五、版本管理

| 项 | 值 |
| --- | --- |
| Git 版本 | 2.55.0.windows.5（便携版 MinGit，免管理员权限） |
| Git 路径 | `C:\Users\1\.workbuddy\binaries\git\cmd\git.exe` |
| 仓库根 | `C:\Users\1\Documents\ChatGPT\服务器接管` |
| 分支 | `main` |
| 提交 | `ff8ce0b` 建立基线（558 文件）→ `c4990a4` 收尾 |
| 追踪文件 | 558 个 |
| 仓库体积 | 2.93 MiB（packed） |

仓库级配置（未污染全局）：`user.name=jack`、`user.email=jack@192.168.0.2`、`core.autocrlf=false`、`core.quotepath=false`、`i18n.commitEncoding=utf-8`。
> `core.autocrlf=false` 是**必须的**：仓库里有 `install.sh` / `promote.sh` 等 shell 脚本，必须保持 LF。

**改用你自己的身份**：
```powershell
& "C:\Users\1\.workbuddy\binaries\git\cmd\git.exe" -C "C:\Users\1\Documents\ChatGPT\服务器接管" config user.name "你的名字"
& "C:\Users\1\.workbuddy\binaries\git\cmd\git.exe" -C "C:\Users\1\Documents\ChatGPT\服务器接管" config user.email "你的邮箱"
```

**日常用法**（PowerShell 里直接用全路径）：
```powershell
$git = "C:\Users\1\.workbuddy\binaries\git\cmd\git.exe"
$repo = "C:\Users\1\Documents\ChatGPT\服务器接管"
& $git -C $repo status
& $git -C $repo diff            # 看改了什么
& $git -C $repo add -A; & $git -C $repo commit -m "说明"
```

---

## 六、回退方式

**本机回退（整个项目恢复到拉取/建仓之前）**
```
C:\Users\1\Documents\ChatGPT\_backups\服务器接管-before-takeover-20260923-095714
```
该备份已校验：159 个文件、2,183,100 字节，与源目录**逐字节数量一致**（`MATCH=True`）。
恢复方法：把 `服务器接管` 目录改名留档，再把上述备份目录复制为 `服务器接管` 即可。

**Git 回退**
```powershell
& $git -C $repo reset --hard ff8ce0b     # 回到基线
```
工作区当前干净，没有未提交改动。

**服务器回退**：本次**未对服务器做任何写操作**，无需回退。服务器上的历史镜像全部保留（`local/operations-portal:*` 共 19 个 tag），如需回滚生产仍走原有 `promote.sh` 流程。

---

## 七、遗留项（未处理，等你决定）

1. 服务器 `/tmp` 下仍有一批**上一轮部署遗留**的脚本（01:06–01:18 创建）：`_wb_preflight*.sh`、`_wb_promote.sh`、`_wb_apply.sh`、`_wb_postverify.sh`、`_wb_snapshot.sh`、`_wb_check*.sh`、`_wb_inspect.sh`、`_wb_cleanup_scan.sh`。我本次只清理了自己创建的文件，**没有动这些**，避免误删你可能要参考的内容。
2. 未做全量构建验证。当前只是"拿到源码并纳入版本管理"，**发布方式仍是原来的增量 `layer` 流程**，没有改为全量构建。
3. `mexico-profit-daily`、`mercado-*-monitor`、`mercado-sales-sync` 等服务的源码位于服务器 `/home/jack/` 下，**本机尚未拉取**。
