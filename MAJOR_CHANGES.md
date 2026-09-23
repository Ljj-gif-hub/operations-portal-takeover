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

---

## 2026-09-23：运营门户账号入口与导航选中态改造，内容罗盘图表改为真实数据驱动并加入动效

**发布版本：** `20260923-account-ui-01`  
**生产入口：** `http://192.168.0.2:8080/`  
**状态：** 已部署，运行健康

### 改动目的

补齐 React 迁移后遗留的账号入口与导航选中态缺陷，并把「内容罗盘」的两张图表从硬编码装饰改为真实数据驱动、加入克制动效；同时保持所有业务数据、接口、权限与功能不变。

### 主要改动

- 顶栏账号入口：新增账号胶囊（头像取当前用户首字母、显示名称与「个人账号」副标题），并仅对具备管理权限的账号显示「用户管理」入口（角色为管理员且不处于强制改密状态）。
- `/account` 账号页改为身份卡版式（头像、显示名、用户名 / 角色 / 权限说明）；密码修改折叠为次要面板，首次登录需改密时密码面板优先展开。
- 修复导航选中态缺失（React 迁移遗留缺陷，生产与先前版本均无）：当前项文字转白并加左侧 `2px` 青色竖条；导航序号由 `10px` 统一为 `12px`。选中态刻意不用背景色实现，以保持「只有鼠标指向的项目显示背景」这一既有交互约定。
- 内容罗盘「每日流量趋势」：保留原「峰值高亮」语义并强化为峰值双色（峰值日青色、其余蓝色渐变），柱体自底部生长。
- 内容罗盘「流量概览」圆盘：**由硬编码比例改为真实数据驱动** —— 按各渠道播放量取前 5 名，其余合并为「其他 N 个账号」，图例同步显示真实百分比；原先写死的 `80.8% / 18.9% / 0.3%` 已移除。
- 动效按用途分层：页面切换、按钮按压、导航滑动维持 `160–220ms`；图表增长单独放宽到 `720–820ms`。
- 全站动效统一 `prefers-reduced-motion: reduce` 兜底：系统开启减弱动效时只保留淡入，不做位移、缩放与数值滚动。
- 修复样式作用域缺陷：顶栏徽标选择器原先会覆盖账号头像样式，已收窄到标题区域。
- 未改动任何业务接口、数据字段、采集任务、权限模型与发布审批逻辑。

### 数据与安全

- 未重启服务器，只重建 `operations-validation-portal-1` 门户容器。
- 未修改生产业务数据、采集结果、用户权限模型或发布审批逻辑。
- 候选环境使用生产认证数据库的隔离副本，测试完成后已删除候选副本。
- 账号页仅展示当前登录用户自身的身份信息与权限说明，未新增任何用户数据读取接口或用户管理写操作。
- 广告、包邮、税率数据在门户容器中保持只读挂载；旧业务静态脚本继续通过 SHA-256 校验，未变更。

### 部署与回滚

- 上一生产镜像：`local/operations-portal:20260922-shipping-table-fit-01`
- 当前生产镜像：`local/operations-portal:20260923-account-ui-01`
- 两阶段发布：先由 `install.sh`（`CANDIDATE_ONLY=1`）构建 3086 端口隔离候选并校验，再由 `promote.sh` 切换生产；任一步失败自动回滚旧镜像。
- **本次修复了发布包的长期缺陷（重要）**：`app/portal.css` 自 `20260922` 起从未进入生产镜像。镜像 Dockerfile 是增量白名单，而 `nav-size-fix`、`nav-box-fix`、`nav-hover-fix`、`react-monitoring`、`shipping-table-fit` 五个包的 Dockerfile 都没有写 `COPY app/portal.css`，导致镜像内该文件一直停留在 `20260922-unified-ui-01` 的版本，期间所有样式改动全部落空。根因是 `app/layout.tsx` 通过 `import "./portal.css"` 引入样式，该文件会被构建打进 `dist/**/css/index.*.css`，不 `COPY` 即等于构建输入未变。本次已显式补上 `COPY`，`portal.css` 首次真正上线。
- 同步修正发布脚本对生产基线的描述：`old_image` 由陈旧的 `20260922-react-monitoring-01` 更正为实际在运行的 `20260922-shipping-table-fit-01`；compose override 链补齐 `20260922-shipping-table-fit-01` 一层，否则 `old` 组合与当前生产不等价，自动回滚会落到错误镜像；`install.sh` 的生产基线断言同步更正。
- 已删除候选认证数据库隔离副本 `releases/20260923-account-ui-01/candidate-auth`；按惯例保留 `incoming/20260923-account-ui-01`。
- 历史镜像全部保留，未执行任何镜像清理，供回滚使用。

### 验证结果

- 发布包 `SHA256SUMS` 共 `11` 项，在服务器 `incoming` 目录校验全部通过。
- 候选镜像容器测试：`16/16` 通过（含新增的「内容罗盘两张图表由真实数据驱动且有界动效」回归测试）。
- 镜像内容比对：新镜像编译产物命中 `portalAccountAvatar`、`portalUsersLink`、`barGrow` 与页面内联 `conic-gradient`；镜像内 `portal.css` 哈希由 `e933bafe…` 变为 `cdd55676…`，确认改动确实进入编译产物，而非仅存在于源码。
- 候选容器健康检查通过，`/login` 返回 `200`。
- 切换后：门户容器 `running / healthy`，重启次数 `0`；`/api/health` 返回 `release=20260923-account-ui-01`、`listing_mode=direct_submission`、`publish_enabled=true`、`authentication=session`，生产配置完整保留。
- 服务器自 `2026-09-14 01:28:41` 持续运行，本次未重启。
- `mexico-profit-daily-profit-daily-1` 与 `operations-validation-agents-1` 的容器 ID、镜像 ID、启动时间与切换前完全一致，未被重建。
- 8 项生产路由检查全部通过：`/`、`/monitor`、`/advertising`、`/shipping`、`/tax`、`/account` 返回 `303`，`/api/ops-monitor` 返回 `401`，`/login` 返回 `200`。
- 旧业务静态资源哈希未变：广告、包邮、税率 `app.js` 与认证 `store.mjs`。
- 未执行：`/account`、内容罗盘等页面需要登录，本次未做浏览器像素级目视回归，最终视觉效果由用户自行确认。

### 已知限制

- 候选环境有意缺少生产的 listing 与认证配置（候选由一次性 `docker run` 启动），其 `/api/health` 会显示 `listing_mode=reviewed_plan_required`、`publish_enabled=false`，属预期现象，不是故障。因此候选只能验证页面渲染与路由，不能验证发布、上架等业务流。
- 图表动效时长（`720–820ms`）明显高于页面其他交互的 `160–220ms`，是刻意分层的结果；若实际观感偏慢，可单独下调这一组时长而不影响其他交互。
- 圆盘图改为「前 5 名 + 其他 N 个账号」合并展示，渠道数超过 6 个时不再逐一列出，以可读性优先。
- 本次改动为承接先前未完成的任务，该任务在接手前未产生任何发布包，生产在其接手期间没有任何变更。

---

## 2026-09-23：内容罗盘圆盘加入回弹动效，七个工作台视图切换改为淡入位移微缩放交叉过渡

**发布版本：** `20260923-account-ui-02`  
**生产入口：** `http://192.168.0.2:8080/`  
**状态：** 已部署，运行健康

### 改动目的

`20260923-account-ui-01` 上线后用户提出两处动效问题：一是内容罗盘的圆盘动画生硬、没有回弹；二是除 `/?view=content`（有圆盘与圆柱动画）外，切换到其他工作台视图时几乎没有过渡动画，观感僵硬。本次只针对动效做改造，不涉及任何业务功能。

### 主要改动

- 内容罗盘圆盘动效按「角度 + 缩放 + 数字」三层叠加实现回弹，时长统一为 `760ms`：
  - **角度层**：前 `75%` 时长用 `easeOutCubic` 扫到整圈，最后 `25%` 用正弦回退 `1.6%`（约到 `354°`），在接缝处留下一道细小的底色缺口，形成「转到位再轻轻收一下」的观感。
  - **缩放层**：整圈缩放按阻尼正弦 `sin(π·1.6k)·(1-k)^1.2 / 0.6512` 弹跳，振幅 `5%`（峰值约 `1.05` 倍）。**圆盘的回弹必须做在缩放上**：角度维度物理上无法过冲（`360°` 已是整圈，越过只能重新变少），所以过冲只能由缩放与数字承担。
  - **数字层**：总播放数字的缓动由 `k^2.4` 改为 `easeOutBack(k, 1.6)`，先冲高到约 `107.5%` 再回落，与圆盘同步收尾；数字时长与圆盘对齐（原 `720ms` → `760ms`）。
- 七个工作台视图切换改为交叉过渡（淡入 + 上移 + 微缩放）：
  - 新增相对定位容器 `portalViewStack`；当前视图以 `key={view}` 强制 React 重新挂载，从而每次都重放 `viewEnter`（`220ms`，`opacity 0→1`、`translateY(10px)→0`、`scale(0.985)→1`，缓动 `cubic-bezier(0.22,0.61,0.36,1)`）。
  - 离开的视图用双缓冲保留一层 `portalViewLeaving`（`position:absolute; inset:0 0 auto 0`），播放 `viewLeave`（`160ms`，`opacity 1→0`、`translateY(-6px)`、`scale(0.995)`），并设 `pointer-events:none` 与 `aria-hidden="true"` 避免拦截点击与污染无障碍树；`260ms` 后卸载，略长于动画本身以免出现闪断。
  - 顶栏标题以视图 `key` 重挂载，重放 `titleIn`（`160ms`，淡入 + 从左侧 `-4px` 滑入）。
  - 侧边栏选中态左侧竖条重放 `navBarIn`（`150ms`，`scaleY(0)→1`，`transform-origin: center`），使切换时的选中态有生长感。
- 跨路由切换（`/advertising`、`/shipping`、`/tax` 等会整页跳转的入口）补上离开过渡：外壳 `.portalShell` 淡出，主区 `.portalMain` 上移 `6px`；同时把原先的 `portalEnter`（带 `translateY(6px)`）替换为纯透明度的 `portalFade`。
- **修正一处会引入回归的实现（重要）**：离开位移最初写在 `.portalShell` 上，但侧边栏 `.portalSidebar` 是 `position: fixed`，父级一旦有 `transform` 会建立新的包含块，把 fixed 降级为 absolute，页面已滚动时侧边栏会瞬间跳到文档顶部再消失。因此位移改挂到 `.portalMain`（内部无 fixed 元素），并新增 2 条断言锁死「`.portalShell` 的离开规则不得含 `transform`」。
- `prefers-reduced-motion: reduce` 兜底同步扩展：新增的 `viewEnter` / `viewLeave` / `navBarIn` / `titleIn` 全部关闭，`portalViewLeaving` 直接 `display: none`，`.portalLeaving .portalMain` 位移归零。
- 未改动任何业务接口、数据字段、采集任务、权限模型与发布审批逻辑。

### 数据与安全

- 未重启服务器，只重建 `operations-validation-portal-1` 门户容器。
- 未修改生产业务数据、采集结果、用户权限模型或发布审批逻辑。
- 候选环境使用生产认证数据库的隔离副本，测试完成后已删除候选副本。
- 广告、包邮、税率数据在门户容器中保持只读挂载；旧业务静态脚本继续通过 SHA-256 校验，未变更。
- 新增动效全部为纯 CSS 与 `requestAnimationFrame` 计算，不引入任何新的网络请求、定时轮询或数据读取。

### 部署与回滚

- 上一生产镜像：`local/operations-portal:20260923-account-ui-01`
- 当前生产镜像：`local/operations-portal:20260923-account-ui-02`
- 两阶段发布：先由 `install.sh`（`CANDIDATE_ONLY=1`）构建 3086 端口隔离候选并校验，再由 `promote.sh` 切换生产；任一步失败自动回滚旧镜像。
- compose override 链在 `shipping_table_fit` 之后追加 `account_ui_01` 一层（新增变量 `account_ui_01`），使 `old` 组合与 `promote` 前的真实生产配置等价，保证自动回滚落在正确镜像上。
- `install.sh` 的生产基线断言由 `20260922-shipping-table-fit-01` 更正为 `20260923-account-ui-01`；`old_image` 同步为 `20260923-account-ui-01`。这是复制上一版发布包时最容易漏改、且会导致部署前自检失败的一处（本次在打包脚本里以显式替换 + 计数断言处理，避免静默漏改）。
- 已删除候选认证数据库隔离副本 `releases/20260923-account-ui-02/candidate-auth`；按惯例保留 `incoming/20260923-account-ui-02`。
- 历史镜像全部保留，未执行任何镜像清理，供回滚使用。

### 验证结果

- 发布包 `SHA256SUMS` 共 `11` 项，本地自校验与服务器 `incoming` 目录校验全部通过；`SHA256SUMS` 为 LF 且无 BOM。
- 本地与候选镜像内测试均为 `18/18` 通过（在 01 的 `16` 项基础上新增 2 项：视图交叉过渡、圆盘回弹）。
- 镜像内容比对：编译产物命中 `portalViewStack`（6 处）、`portalViewLeaving`（10 处）、`viewEnter`（8 处）、`viewLeave`（8 处）、`navBarIn`（8 处）、`titleIn`（8 处），且旧标记 `portalEnter` 命中 `0` 处，确认改动的确进入编译产物、旧实现已彻底移除。
- 候选容器健康检查通过，`/login` 返回 `200`。
- 切换后：门户容器 `running / healthy`，重启次数 `0`；`/api/health` 返回 `release=20260923-account-ui-02`、`listing_mode=direct_submission`、`publish_enabled=true`、`authentication=session`，生产配置完整保留（与切换前一致）。
- 8 项生产路由检查全部通过：`/`、`/monitor`、`/advertising`、`/shipping`、`/tax`、`/account` 返回 `303`，`/api/ops-monitor` 返回 `401`，`/login` 返回 `200`。
- `mexico-profit-daily-profit-daily-1` 与 `operations-validation-agents-1` 的容器 ID、镜像 ID、启动时间与切换前完全一致（分别为 `4ad44217…` / `2026-09-14T08:39:29Z` 与 `3de0d17b…` / `2026-09-15T02:43:42Z`），未被重建。
- 旧业务静态资源哈希未变：广告、包邮、税率 `app.js` 与认证 `store.mjs`。
- 未执行：`/account`、内容罗盘等页面需要登录，本次未做浏览器像素级目视回归，最终视觉效果由用户自行确认。

### 已知限制

- 候选环境有意缺少生产的 listing 与认证配置（候选由一次性 `docker run` 启动），其 `/api/health` 会显示 `listing_mode=reviewed_plan_required`、`publish_enabled=false`，属预期现象，不是故障。因此候选只能验证页面渲染与路由，不能验证发布、上架等业务流。
- 圆盘 `760ms` 与视图切换 `220ms` 是两个独立可调参数：若实际观感偏慢或偏快，可分别调整 `DONUT_DURATION` 与 `viewEnter` 时长，互不影响。回弹幅度由 `DONUT_SCALE`（默认 `5%`）与数字侧的 `easeOutBack` 过冲系数（默认 `1.6`）控制。
- 交叉过渡期间旧视图以绝对定位叠放，因此切换瞬间容器高度以新视图为准；两个视图高度差异很大时，页面滚动位置可能有一次轻微跳动，属该方案的固有取舍。
- 开启系统「减弱动效」后所有位移、缩放与回弹都会被关闭，仅保留淡入，这是刻意的无障碍取舍。

---

## 2026-09-23：页面切换时左侧边栏保持完全静止（取消侧栏与外壳动画）

**发布版本：** `20260923-account-ui-03`  
**生产入口：** `http://192.168.0.2:8080/`  
**状态：** 已部署，运行健康

### 改动目的

`20260923-account-ui-02` 上线后，用户提出：在跳转页面 / 工作台视图时，左侧边栏跟着播放动画（外壳淡出、选中态竖条生长），观感不对；希望**左边侧栏保持在原地不动**，只有右侧内容区参与过渡。本次只做动效范围的收敛，不涉及任何业务功能。

### 主要改动

- 把「页面切换动画」的作用范围从「整个外壳 + 侧栏」收窄到**仅主内容区 `.portalMain`**：
  - `.portalShell` 移除全部 `transition` 与 `animation`，现在只负责布局（`min-height`、`display: grid`、`grid-template-columns: 240px minmax(0,1fr)`、背景色），任何切换都不再让它动。
  - 跨路由离开过渡改为只作用于主区：`.portalLeaving .portalMain { opacity: 0; transform: translateY(-6px); }`；删除原先作用于外壳的 `.portalLeaving .portalShell { opacity: 0 }`。
  - `.portalMain` 保留 `transition: transform 90ms ease, opacity 90ms ease`，因此右侧内容在路由切换时仍有轻微的淡出 + 上移，侧栏完全静止。
  - 删除 `@keyframes portalFade`（外壳淡入的关键帧），外壳不再有入场动画。
- 侧栏选中态竖条改为静态渲染：
  - 删除 `@keyframes navBarIn`；
  - 从 `.portalNav a.active::before` 上移除 `animation: navBarIn 150ms ...` 与 `transform-origin: center`；
  - 选中态薄荷色竖条（`#63d8c7`）现在一步到位、不再有生长动画。
- 工作台内部视图切换（`portalViewStack` / `viewEnter` / `viewLeave` / `titleIn`）**保持不变**，因为它们的动画都只在主内容区内部，不涉及侧栏；本次只拆掉侧栏与外壳那一层。
- `prefers-reduced-motion: reduce` 兜底同步收敛：移除 `.portalShell` 的 `animation` 与 `.portalLeaving .portalShell` 的 `transition`，保留的内容侧兜底为 `.portalLeaving .portalMain { transform: none; transition: opacity 120ms ease }`。
- 回归测试同步调整：删除「必须存在 `@keyframes navBarIn`」的断言，把侧栏守卫改为断言 `.portalLeaving .portalShell` **不存在**，并新增第 12 项测试 `left sidebar stays completely static while views and routes switch`（断言编译产物中无 `portalFade` / `navBarIn` / `@keyframes` 相关侧栏动画，`.portalShell` 无 animation/transition，`.portalNav a.active::before` 无 animation/transform-origin，减弱动效块内主线位移归零）。
- 未改动任何业务接口、数据字段、采集任务、权限模型与发布审批逻辑。

### 基础设施修复（重要，与业务无关但影响后续所有发布）

- 本次发布在构建阶段首次遇到 Docker overlay2 报错 **`max depth exceeded`**：`install.sh` 的 `npm/pnpm build` 层在执行成功、**提交（commit）阶段**被拒绝。
- 根因：本项目镜像采用「`FROM 上一版镜像`」逐层叠加的发布方式，每版新增约 `11` 层。实测层链长度：`shipping-table-fit-01 = 142` → `account-ui-01 = 153` → `account-ui-02 = 164`；到 `164` 层时，**带大量文件增删的真实构建层无法提交，而空层 `RUN echo ok` 仍能成功**（通过对照实验确认，排除了网络 / 磁盘 / 构建脚本本身的问题）。
- 修复：在发布用 `layer/Dockerfile` 里把上一版镜像**压平**再叠加改动 —— 多阶段 `FROM ${BASE_IMAGE} AS previous` + `FROM scratch` + `COPY --from=previous / /`，随后**显式重新声明** `ENV` / `USER` / `WORKDIR` / `ENTRYPOINT` / `CMD` / `EXPOSE` / `HEALTHCHECK`（压平会丢掉原镜像的 config 继承，取值逐项照抄自 `20260923-account-ui-02` 的 `docker image inspect`）。
- 效果：层链 **`164` → `9`**，镜像体积 `1028 MB → 995 MB`；压平前后镜像 config 逐字段一致、`getcap` 输出一致（未丢失文件能力）、关键文件哈希一致（仅 `portal.css` 因本次改动而不同）。

### 数据与安全

- 未重启服务器，只重建 `operations-validation-portal-1` 门户容器。
- 未修改生产业务数据、采集结果、用户权限模型或发布审批逻辑。
- 候选环境使用生产认证数据库的隔离副本，测试完成后已删除候选副本 `releases/20260923-account-ui-03/candidate-auth`。
- 广告、包邮、税率数据在门户容器中保持只读挂载；旧业务静态脚本继续通过 SHA-256 校验，未变更。
- 本次改动全部为纯 CSS 与关键帧的删减，不引入任何新的网络请求、定时轮询或数据读取。

### 部署与回滚

- 上一生产镜像：`local/operations-portal:20260923-account-ui-02`
- 当前生产镜像：`local/operations-portal:20260923-account-ui-03`
- 两阶段发布：先由 `install.sh`（`CANDIDATE_ONLY=1`）构建 3086 端口隔离候选并校验，再由 `promote.sh` 切换生产；任一步失败自动回滚旧镜像。
- compose override 链在 `account_ui_01` 之后追加 `account_ui_02` 一层（新增变量 `account_ui_02`），使 `old` 组合与 `promote` 前的真实生产配置等价，保证自动回滚落在正确镜像上。
- `install.sh` 的生产基线断言由 `20260923-account-ui-01` 更正为 `20260923-account-ui-02`；`old_image` 同步为 `20260923-account-ui-02`。
- 已删除候选认证数据库隔离副本 `releases/20260923-account-ui-03/candidate-auth`；按惯例保留 `incoming/20260923-account-ui-03`。
- 历史镜像全部保留（`20260923-account-ui-02` 与 `20260923-account-ui-03` 均在本地镜像库中），未执行任何镜像清理，供回滚使用；仅清理了构建过程产生的悬空（dangling）中间层。
- 运维排障提示：本次两次失败均因**发布执行脚本自身**引入——脚本先 `cd` 进 `/tmp/<包名>`，随后又把这个目录 `mv` 走，导致 shell 的当前工作目录失效，`install.sh` 第一行 `source_dir="$(cd -- "$(dirname -- "$0")" && pwd -P)"` 直接失败（`getcwd: cannot access parent directories`），日志里看不到任何构建输出。正确做法是**脚本不要 `cd` 进待移动的目录**（或移动前先 `cd /`）。

### 验证结果

- 发布包 `SHA256SUMS` 共 `11` 项，本地自校验与服务器 `incoming` 目录校验全部通过；`SHA256SUMS` 为 LF 且无 BOM。与 02 相比仅 `layer/app/portal.css`、`layer/tests/unified-ui.test.mjs`、`layer/Dockerfile` 三项哈希不同。
- 本地测试与候选镜像内测试均为 `19/19` 通过（在 02 的 `18` 项基础上新增 1 项：侧栏静止；并移除 1 项已不适用的 `navBarIn` 关键帧断言）。
- 压平对照验证：镜像层数 `164 → 9`，config 全部字段 `SAME`，`getcap` 一致，关键文件哈希一致，镜像内 `node --test` `19/19` 通过。
- 镜像内容比对：编译产物命中 `portalViewStack`（6 处）、`portalViewLeaving`（10 处）、`viewEnter`（8 处）、`viewLeave`（8 处）、`titleIn`（8 处）；`portalFade` / `navBarIn` / `portalEnter` 均命中 `0` 处。编译后的 CSS 中 `.portalShell` 规则已不含 animation/transition，`@keyframes` 只剩 `barGrow` / `barLabel` / `chartFade` / `titleIn` / `viewEnter` / `viewLeave`。
- 候选容器：8 项路由（`303/303/303/303/303/303/401/200`）与 4 项深链视图检查全部符合预期，`/login` 返回 `200`，健康检查通过。
- 切换后：门户容器 `running / healthy`，重启次数 `0`；`/api/health` 返回 `release=20260923-account-ui-03`、`listing_mode=direct_submission`、`publish_enabled=true`、`authentication=session`，生产配置完整保留（与切换前一致）。
- 8 项生产路由检查全部通过：`/`、`/monitor`、`/advertising`、`/shipping`、`/tax`、`/account` 返回 `303`，`/api/ops-monitor` 返回 `401`，`/login` 返回 `200`。
- `mexico-profit-daily-profit-daily-1` 与 `operations-validation-agents-1` 的容器 ID、镜像 ID、启动时间与切换前完全一致（分别为 `4ad44217…` / `2026-09-14T08:39:29Z` 与 `3de0d17b…` / `2026-09-15T02:43:42Z`），未被重建。
- 旧业务静态资源哈希未变：广告、包邮、税率 `app.js` 与认证 `store.mjs`。
- 未执行：内容罗盘 / `/account` 等需登录页面的浏览器像素级目视回归，最终视觉效果由用户自行确认。

### 已知限制

- 本次只让**左边侧栏**静止；右侧主内容区在路由切换时仍有 `90ms` 的淡出 + 上移，工作台内部视图切换也保留原有交叉过渡 —— 这是刻意保留的，若也希望内容区完全不动，需要另行调整 `.portalMain` 的 `transition`。
- 压平镜像会丢失原镜像的 config 继承，因此此后每一版发布包的 `layer/Dockerfile` **必须显式重新声明** `ENV` / `USER` / `WORKDIR` / `ENTRYPOINT` / `CMD` / `EXPOSE` / `HEALTHCHECK`，任一漏写都会造成镜像启动行为偏移。本次已逐字段对照确认一致。
- 压平把层链重置回个位数，但**之后的版本仍会按「每版约 11 层」继续累加**；若继续沿用不压平的写法，约十几版后会再次触顶。建议后续发布继续保持压平写法，或定期重建基线镜像。
- 候选环境有意缺少生产的 listing 与认证配置（候选由一次性 `docker run` 启动），其 `/api/health` 会显示 `listing_mode=reviewed_plan_required`、`publish_enabled=false`，属预期现象，不是故障（与 02 表现一致）。因此候选只能验证页面渲染与路由，不能验证发布、上架等业务流。
- 开启系统「减弱动效」后，内容区的剩余过渡也会被关闭，仅保留极淡的淡入。
