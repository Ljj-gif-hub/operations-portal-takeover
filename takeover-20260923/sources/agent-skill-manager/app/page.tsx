'use client';

import {
  Bot,
  Boxes,
  Check,
  ChevronRight,
  Clipboard,
  Code2,
  ServerCog,
  ShieldCheck,
  Sparkles,
  Workflow,
} from 'lucide-react';
import { useMemo, useState } from 'react';

type Entry = {
  id: string;
  name: string;
  type: 'Agent' | 'Skill';
  status: '已启用' | '规划中';
  description: string;
  duties: string[];
  prompt: string;
  related: string[];
  source?: string;
};

const entries: Entry[] = [
  {
    id: 'automation-sre',
    name: '自动化运维 Agent',
    type: 'Agent',
    status: '已启用',
    description:
      '负责每日程序、服务器部署与运行可靠性。先做只读审计，再分阶段迁移、验证和切换。',
    duties: [
      '梳理依赖、密钥、业务日期和外部写入',
      '设计 Linux 服务、日志、备份与回退方案',
      '处理任务失败、补跑、告警与状态回执',
    ],
    prompt:
      '请派 automation-sre Agent，使用 $linux-automation-deploy 和 $daily-job-standard，对 TikTok 内容罗盘做 Linux 迁移前审计。只读检查，不部署、不停 NAS、不发送飞书。',
    related: ['linux-automation-deploy', 'daily-job-standard'],
    source: 'agents/automation-sre.md',
  },
  {
    id: 'finance-auditor',
    name: '财务对账审计 Agent',
    type: 'Agent',
    status: '已启用',
    description:
      '负责跨系统财务核对与差异解释，保持原始数据只读，并输出可复核的证据链。',
    duties: [
      '对齐订单、结算、退款、费用和到账口径',
      '生成逐项差异桥与异常清单',
      '给出已核实、部分核实或无法核实结论',
    ],
    prompt:
      '请派 finance-auditor Agent，对账沃尔玛财务表、领星结算和 Walmart API。全程只读，不修改原始表；输出逐项差异桥、异常清单和结论等级。',
    related: ['reconciliation-audit（规划中）'],
    source: 'agents/finance-auditor.md',
  },
  {
    id: 'daily-job-standard',
    name: '每日任务标准',
    type: 'Skill',
    status: '已启用',
    description: '把每日同步与报表任务整理为可重复、可补跑、可核验的稳定流程。',
    duties: [
      '定义业务日期、数据水位与完成条件',
      '检查幂等键、重试边界和失败分类',
      '规范状态记录、告警、补跑和恢复',
    ],
    prompt:
      '使用 $daily-job-standard 检查这个每日同步任务，重点核对业务日期、数据水位、幂等键、失败重试、补跑和最终状态。',
    related: ['automation-sre', 'linux-automation-deploy'],
    source: '~/.codex/skills/daily-job-standard/SKILL.md',
  },
  {
    id: 'feishu-safe-write',
    name: '飞书安全写入',
    type: 'Skill',
    status: '已启用',
    description:
      '为飞书表格和多维表写入提供预览、备份、稳定键匹配、回读验证和不确定写入处理。',
    duties: [
      '写入前生成范围预览与可恢复备份',
      '使用稳定业务键匹配，避免重复和错位',
      '写入后回读核验并隔离未匹配数据',
    ],
    prompt:
      '使用 $feishu-safe-write 更新指定飞书表。先生成写入预览和范围备份；正式写入后回读核验，未匹配数据单独输出。',
    related: ['daily-job-standard'],
    source: '~/.codex/skills/feishu-safe-write/SKILL.md',
  },
  {
    id: 'linux-automation-deploy',
    name: 'Linux 自动化部署',
    type: 'Skill',
    status: '已启用',
    description:
      '将周期任务安全部署到单台 Linux 服务器，覆盖隔离运行、持久化、监控、备份和回滚。',
    duties: [
      '打包服务并隔离环境、数据和密钥',
      '验证 no-send、只读模式和人工补跑',
      '分阶段切换调度并保留快速回退能力',
    ],
    prompt:
      '使用 $linux-automation-deploy 把这个程序整理为 Linux 部署方案。先运行只读和 no-send 验证，不启用正式调度，并给出回退步骤。',
    related: ['automation-sre', 'daily-job-standard'],
    source: '~/.codex/skills/linux-automation-deploy/SKILL.md',
  },
  {
    id: 'tiktok-operator',
    name: 'TikTok 运营 Agent',
    type: 'Agent',
    status: '规划中',
    description:
      '面向 TikTok 店铺、内容、商品和广告数据的日常运营分析与异常跟进。',
    duties: ['汇总店铺与内容指标', '识别流量和转化异常', '生成每日行动清单'],
    prompt:
      '请派 tiktok-operator Agent，汇总昨日店铺和内容表现，列出异常、证据和今天的优先行动。',
    related: ['daily-job-standard'],
  },
  {
    id: 'mercado-operator',
    name: '美客多运营 Agent',
    type: 'Agent',
    status: '规划中',
    description: '负责 Mercado Libre 多店铺的销售、库存、刊登和运营问题跟踪。',
    duties: ['按站点汇总经营状态', '定位库存与刊登风险', '维护店铺问题闭环'],
    prompt:
      '请派 mercado-operator Agent，检查各站点昨日销售、库存和刊登状态，输出需要处理的问题清单。',
    related: ['marketplace-integrator（规划中）'],
  },
  {
    id: 'marketplace-integrator',
    name: '平台接口 Agent',
    type: 'Agent',
    status: '规划中',
    description:
      '统一管理电商平台 API 的认证、读取口径、限流、数据水位和故障诊断。',
    duties: [
      '维护接口清单和认证状态',
      '统一分页、限流和重试策略',
      '输出数据完整性报告',
    ],
    prompt:
      '请派 marketplace-integrator Agent，只读检查目标平台 API 的认证、分页、限流和数据完整性，不执行写操作。',
    related: ['marketplace-api-readonly（规划中）'],
  },
  {
    id: 'portfolio-manager',
    name: '项目总管 Agent',
    type: 'Agent',
    status: '规划中',
    description:
      '从项目组合视角汇总进度、风险、依赖和下一步，保持知识库与状态一致。',
    duties: [
      '汇总项目状态和关键证据',
      '识别阻塞与跨项目依赖',
      '更新进度视图和行动优先级',
    ],
    prompt:
      '请派 portfolio-manager Agent，根据当前仓库与任务记录更新项目进度，标注证据、风险、阻塞和下一步。',
    related: ['project-progress-update（规划中）'],
  },
];

const filters = ['全部', 'Agent', 'Skill', '规划中'] as const;
type Filter = (typeof filters)[number];

function EntryIcon({ entry }: { entry: Entry }) {
  if (entry.id === 'automation-sre') return <ServerCog aria-hidden="true" />;
  if (entry.id === 'finance-auditor') return <ShieldCheck aria-hidden="true" />;
  if (entry.type === 'Agent') return <Bot aria-hidden="true" />;
  return <Sparkles aria-hidden="true" />;
}

export default function Home() {
  const [filter, setFilter] = useState<Filter>('全部');
  const [selectedId, setSelectedId] = useState(entries[0].id);
  const [copied, setCopied] = useState(false);

  const visibleEntries = useMemo(() => {
    if (filter === '全部') return entries;
    if (filter === '规划中')
      return entries.filter((entry) => entry.status === filter);
    return entries.filter((entry) => entry.type === filter);
  }, [filter]);

  const selected =
    visibleEntries.find((entry) => entry.id === selectedId) ??
    visibleEntries[0] ??
    entries[0];

  const agentCount = entries.filter((entry) => entry.type === 'Agent').length;
  const skillCount = entries.filter((entry) => entry.type === 'Skill').length;
  const activeCount = entries.filter(
    (entry) => entry.status === '已启用',
  ).length;

  async function copyPrompt() {
    await navigator.clipboard.writeText(selected.prompt);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  }

  return (
    <main className="app-shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            <Boxes />
          </span>
          <div>
            <p className="eyebrow">项目汇总 · 控制台</p>
            <h1>Agent &amp; Skill 管理中心</h1>
          </div>
        </div>
        <div className="status-chip">
          <span className="status-dot" aria-hidden="true" />
          当前配置快照
        </div>
      </header>

      <section className="metrics" aria-label="配置概览">
        <article className="metric metric-dark">
          <div>
            <p>Agent 角色</p>
            <strong>{agentCount}</strong>
          </div>
          <Bot aria-hidden="true" />
          <span>
            {
              entries.filter(
                (entry) => entry.type === 'Agent' && entry.status === '已启用',
              ).length
            }{' '}
            个已启用
          </span>
        </article>
        <article className="metric">
          <div>
            <p>Skill 能力</p>
            <strong>{skillCount}</strong>
          </div>
          <Sparkles aria-hidden="true" />
          <span>覆盖部署、日常任务与飞书写入</span>
        </article>
        <article className="metric metric-accent">
          <div>
            <p>当前可调用</p>
            <strong>{activeCount}</strong>
          </div>
          <Check aria-hidden="true" />
          <span>其余 {entries.length - activeCount} 项已进入规划池</span>
        </article>
      </section>

      <section className="workspace">
        <aside className="catalog" aria-label="Agent 和 Skill 列表">
          <div className="section-heading">
            <div>
              <p className="eyebrow">配置目录</p>
              <h2>角色与能力</h2>
            </div>
            <span>{visibleEntries.length}</span>
          </div>

          <div className="filters" aria-label="筛选配置">
            {filters.map((item) => (
              <button
                className={filter === item ? 'filter active' : 'filter'}
                key={item}
                onClick={() => setFilter(item)}
                aria-pressed={filter === item}
                type="button"
              >
                {item}
              </button>
            ))}
          </div>

          <div className="entry-list">
            {visibleEntries.map((entry) => (
              <button
                className={selected.id === entry.id ? 'entry active' : 'entry'}
                key={entry.id}
                onClick={() => setSelectedId(entry.id)}
                aria-current={selected.id === entry.id ? 'true' : undefined}
                type="button"
              >
                <span className="entry-icon">
                  <EntryIcon entry={entry} />
                </span>
                <span className="entry-copy">
                  <span className="entry-topline">
                    <strong>{entry.name}</strong>
                    <span
                      className={
                        entry.status === '已启用' ? 'badge badge-live' : 'badge'
                      }
                    >
                      {entry.status}
                    </span>
                  </span>
                  <span>
                    {entry.type} · {entry.id}
                  </span>
                </span>
                <ChevronRight aria-hidden="true" className="entry-arrow" />
              </button>
            ))}
          </div>
        </aside>

        <article className="detail" aria-live="polite">
          <div className="detail-head">
            <div className="detail-title">
              <span className="detail-icon">
                <EntryIcon entry={selected} />
              </span>
              <div>
                <div className="detail-kicker">
                  <span>{selected.type}</span>
                  <span>·</span>
                  <span
                    className={
                      selected.status === '已启用' ? 'live-text' : 'plan-text'
                    }
                  >
                    {selected.status}
                  </span>
                </div>
                <h2>{selected.name}</h2>
                <code>{selected.id}</code>
              </div>
            </div>
            {selected.status === '已启用' && (
              <span className="ready-mark">
                <Check aria-hidden="true" /> 可调用
              </span>
            )}
          </div>

          <p className="description">{selected.description}</p>

          <div className="detail-grid">
            <section>
              <div className="subheading">
                <Workflow aria-hidden="true" />
                <h3>主要职责</h3>
              </div>
              <ul className="duty-list">
                {selected.duties.map((duty) => (
                  <li key={duty}>
                    <Check aria-hidden="true" />
                    {duty}
                  </li>
                ))}
              </ul>
            </section>

            <section>
              <div className="subheading">
                <Boxes aria-hidden="true" />
                <h3>关联配置</h3>
              </div>
              <div className="related-list">
                {selected.related.map((item) => (
                  <span key={item}>{item}</span>
                ))}
              </div>
              {selected.source && (
                <p className="source-line">
                  <Code2 aria-hidden="true" />
                  {selected.source}
                </p>
              )}
            </section>
          </div>

          <section className="prompt-section">
            <div className="subheading prompt-heading">
              <Code2 aria-hidden="true" />
              <div>
                <h3>
                  {selected.status === '已启用'
                    ? '推荐调用方式'
                    : '规划调用草案'}
                </h3>
                <p>
                  {selected.status === '已启用'
                    ? '复制到 Codex 的新任务中，可继续补充项目名、日期和限制条件。'
                    : '该角色尚未创建，以下内容仅用于规划，当前不可直接调用。'}
                </p>
              </div>
            </div>
            <div className="prompt-block">
              <p>{selected.prompt}</p>
              <button
                disabled={selected.status !== '已启用'}
                onClick={copyPrompt}
                type="button"
              >
                {copied ? (
                  <Check aria-hidden="true" />
                ) : (
                  <Clipboard aria-hidden="true" />
                )}
                {selected.status !== '已启用'
                  ? '尚未启用'
                  : copied
                    ? '已复制'
                    : '复制指令'}
              </button>
            </div>
          </section>
        </article>
      </section>

      <section className="flow" aria-labelledby="flow-title">
        <div>
          <p className="eyebrow">推荐工作流</p>
          <h2 id="flow-title">一次任务如何运行</h2>
        </div>
        <ol>
          <li>
            <span>01</span>
            <strong>描述任务</strong>
            <small>说明目标、范围和禁止事项</small>
          </li>
          <li aria-hidden="true">
            <ChevronRight />
          </li>
          <li>
            <span>02</span>
            <strong>选择 Agent</strong>
            <small>由角色负责判断与协调</small>
          </li>
          <li aria-hidden="true">
            <ChevronRight />
          </li>
          <li>
            <span>03</span>
            <strong>加载 Skill</strong>
            <small>按标准流程执行具体动作</small>
          </li>
          <li aria-hidden="true">
            <ChevronRight />
          </li>
          <li>
            <span>04</span>
            <strong>验收回执</strong>
            <small>核对证据、结果与下一步</small>
          </li>
        </ol>
      </section>
    </main>
  );
}
