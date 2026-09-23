# 大型改动记录

本文件记录会影响生产架构、核心功能、数据流、权限、安全策略或主要用户体验的大型改动。

## 记录规则

- 每次大型改动完成后，先询问用户是否加入本文件，得到明确确认后再写入。
- 每条记录应包含日期、发布版本、改动范围、数据与功能影响、部署与回滚方式、验证结果和已知限制。
- 不记录密码、令牌、Cookie、私钥或其他敏感信息。
- 小型样式调整、文案修改和无行为变化的重构通常不单独记录。

---

## 2026-09-22：七个运营界面统一迁移至 React

**发布版本：** `20260922-react-monitoring-01`  
**生产入口：** `http://192.168.0.2:8080/`  
**状态：** 已部署，运行健康

### 改动目的

统一七个运营界面的导航结构、视觉尺寸、悬停逻辑和交互风格，并将原先独立的广告、包邮和税率静态页面迁移为 React 页面，同时确保现有业务数据、接口和功能不被破坏。

### 主要改动

- 新增共享 React 门户外壳，统一侧栏、顶部栏、移动导航和个人账号 / 用户管理入口。
- 左侧导航统一为连续的 `01` 至 `07`：
  - Agent & Skill
  - 内容罗盘
  - 自动上架连接
  - 运营监控
  - 广告 TACOS 监控
  - 包邮监控
  - 税率监控
- 将 `/advertising`、`/shipping`、`/tax` 从独立静态 HTML 页面迁移为 React 路由。
- 保留原有只读业务 API 和数据文件，不修改采集任务、数据格式或业务数据库。
- 广告页保留日期、店铺、范围、搜索、分页和 CSV 导出功能，并继续防止 CSV 公式注入。
- 包邮页保留店铺、状态、搜索、刷新、商品链接、混合状态和变化记录功能。
- 税率页保留店铺筛选、刷新、税率明细、异常提醒和阈值说明功能。
- 统一三个监控页面的底层容器尺寸、卡片、筛选控件、表格和响应式规则，修复手机端 Grid 子项造成的横向溢出。
- 统一导航悬停逻辑：只有鼠标当前指向的项目显示背景，当前页面只保留薄荷色序号标识。
- 页面载入及跨路由切换加入约 `100ms` 的淡入淡出过渡。
- 恢复广告 TACOS 数据的 `/data/tacos` 只读挂载和 `OPS_TACOS_DATA_DIR` 环境变量。
- Docker 构建前清理旧 Vinext 构建产物，避免旧 chunk 清单残留。

### 当前导航实现

- `01` 至 `04` 是同一 React 页面中的内部视图，通过 React 状态和 History API 切换，不重新加载整个页面。
- `05` 至 `07` 是独立 React 路由，通过标准页面导航切换。
- 采用两种方式是因为当前 Vinext beta 的客户端 Link 运行时存在兼容问题。标准路由方式优先保证功能稳定，不是业务或后台脚本的要求。

### 数据与安全

- 未重启服务器，只重建了 `operations-validation-portal-1` 门户容器。
- 未修改生产业务数据、采集结果、用户权限模型或发布审批逻辑。
- 候选环境使用生产认证数据库的隔离副本，测试完成后已删除候选副本和测试账号。
- 广告、包邮和税率数据在门户容器中保持只读挂载。
- 旧广告、包邮和税率脚本继续保留在镜像中，并通过 SHA-256 校验，供回滚核对。

### 部署与回滚

- 上一生产镜像：`local/operations-portal:20260922-nav-hover-fix-01`
- 当前生产镜像：`local/operations-portal:20260922-react-monitoring-01`
- 首次生产切换因 Docker 健康状态仍处于启动阶段而触发自动回滚；确认旧版本恢复健康后，增加健康状态等待并再次切换成功。
- 最终门户容器状态为 `running / healthy`，重启次数为 `0`。
- `mexico-profit-daily-profit-daily-1` 和 `operations-validation-agents-1` 在切换前后均保持健康，容器未被重建。

### 验证结果

- 本地静态测试：`7/7` 通过。
- 候选镜像容器测试：`14/14` 通过。
- 七个页面均使用统一门户外壳，侧栏实际边界一致。
- 浏览器前进、后退和导航均通过验证。
- 广告数据加载、筛选、分页和 CSV 导出通过验证。
- 包邮数据加载、状态筛选和刷新通过验证。
- 税率数据加载、店铺筛选、异常展示和刷新通过验证。
- 桌面及 `390px` 手机视口截图检查通过，无根级横向溢出。
- 浏览器回归期间无控制台错误。
- 最终生产健康接口返回版本 `20260922-react-monitoring-01`。

### 已知限制

- 七个入口尚未全部使用同一种客户端路由机制。后续若升级或替换 Vinext 路由实现，可再评估统一为无整页加载的客户端切换。

---

## 2026-09-23：包邮监控页两张表格改为自适应列宽（取消左右滚动）

**发布版本：** `20260922-shipping-table-fit-01`
**生产入口：** `http://192.168.0.2:8080/`
**状态：** 已部署，运行健康

### 改动目的

紧急修复包邮监控页 `/shipping` 的「在售商品明细」与「变化记录」两张表格：原先因固定最小宽度与单行文本，必须左右拖动才能看全字段，要求一次性看全所有数据、不再左右滚动。

### 主要改动

- 桌面端 `.shippingDataTable` 改为 `table-layout: fixed` + `width: 100%`，取消横向滚动（`overflow-x: hidden`），长标题、店铺名和通知状态允许换行（`overflow-wrap: anywhere`）。
- 两张表按列分配百分比宽度：在售商品明细 `14/15/39/10/22`，变化记录 `34/18/25/23`。
- 窄屏（手机）改为每条记录一个纵向字段卡片，通过 `td::before { content: attr(data-label) }` 显示字段名；表头视觉隐藏但保留给读屏。
- `shipping/page.tsx` 为每个 `<td>` 增加 `data-label`，两张表分别加 `shippingListingTable` 与 `shippingEventsTable` 类名。
- 未改动任何业务接口、数据字段、采集任务和按钮逻辑。
- 新增回归测试 `shipping tables expose every field without horizontal scrolling`。

### 部署与回滚

- 上一生产镜像：`local/operations-portal:20260922-react-monitoring-01`
- 当前生产镜像：`local/operations-portal:20260922-shipping-table-fit-01`
- 两阶段发布：先由 `install.sh`（`CANDIDATE_ONLY=1`）构建 3086 端口隔离候选并校验，再由 `promote.sh` 切换生产；任一步失败自动回滚旧镜像。
- 未重启服务器，仅重建 `operations-validation-portal-1`。
- 本次切换前修复了发布脚本缺陷：`promote.sh` 未导出 `RELEASE_ID`，而 `compose.yaml` 对 portal/agents/worker 使用 `${RELEASE_ID:?...}`，原样执行会在 compose 配置校验阶段直接失败。已补 `export RELEASE_ID=20260909-validation-03`，并同步更新 `SHA256SUMS`（该文件必须为 LF、无 BOM，否则服务器 `sha256sum -c` 会失败）。修复后的脚本与校验文件同时同步到 `incoming` 与 `releases` 两个目录。
- 已删除候选认证数据库隔离副本 `releases/20260922-shipping-table-fit-01/candidate-auth`。
- 历史镜像全部保留，未执行任何镜像清理，供回滚使用。

### 验证结果

- 发布包 `SHA256SUMS` 共 23 项，在本地与服务器（`incoming` 与 `releases` 两处）全部校验通过。
- 候选容器：8 项路由检查全部符合预期，容器内测试 `15/15` 通过，健康检查正常。
- 镜像内容比对：新镜像编译产物命中 `shippingListingTable` 与 `data-label`；旧生产镜像命中不到（对照组），确认修复确实进入镜像而非仅存在于源码。
- 切换前 compose 解析确认：portal 镜像切换为新 tag、`OPS_WEB_RELEASE` 更新，其余生产配置完整保留（`OPS_LISTING_MODE=direct`、认证数据库、listing 密钥与审批挂载）。
- 切换后：门户容器 `running / healthy`，重启次数 `0`；`/api/health` 返回 `release=20260922-shipping-table-fit-01`、`listing_mode=direct_submission`、`publish_enabled=true`、`authentication=session`。
- 服务器自 `2026-09-14 01:28:41` 持续运行，本次未重启。
- `mexico-profit-daily-profit-daily-1` 与 `operations-validation-agents-1` 的容器 ID、镜像 ID、启动时间与切换前完全一致，未被重建。
- 8 项生产路由检查全部通过：`/`、`/monitor`、`/advertising`、`/shipping`、`/tax`、`/account` 返回 `303`，`/api/ops-monitor` 返回 `401`，`/login` 返回 `200`。
- 旧业务静态资源哈希未变：广告、包邮、税率 `app.js` 与认证 `store.mjs`。
- 未执行：`/shipping` 需要登录，本次未做浏览器像素级目视回归，最终视觉效果由用户自行确认。

### 已知限制

- 候选环境有意缺少生产的 listing 与认证配置（候选由一次性 `docker run` 启动），其 `/api/health` 会显示 `listing_mode=reviewed_plan_required`、`publish_enabled=false`，属预期现象，不是故障。因此候选只能验证页面渲染与路由，不能验证发布、上架等业务流。
- 手机端由「横向滚动表格」改为「逐行字段卡片」，与桌面端呈现形式不同，属刻意取舍。

