"use client";

import { useMemo, useState } from "react";
import styles from "./agent-skill-panel.module.css";

type Entry = {
  id: string;
  name: string;
  type: "Agent" | "Skill";
  status: "已启用" | "规划中";
  summary: string;
  duties: string[];
  related: string[];
  prompt: string;
  source?: string;
};

const entries: Entry[] = [
  {
    id: "automation-sre",
    name: "自动化运维 Agent",
    type: "Agent",
    status: "已启用",
    summary: "负责每日程序、服务器部署与运行可靠性，先审计，再分阶段迁移和切换。",
    duties: [
      "梳理依赖、密钥和外部写入",
      "设计 Linux 服务、日志、备份与回退",
      "处理失败、补跑、告警与状态回执",
    ],
    related: ["linux-automation-deploy", "daily-job-standard"],
    prompt:
      "请派 automation-sre Agent，使用 $linux-automation-deploy 和 $daily-job-standard，对目标程序做 Linux 迁移前审计。先只读检查，不部署、不停旧服务、不发送通知。",
    source: "agents/automation-sre.md",
  },
  {
    id: "finance-auditor",
    name: "财务对账审计 Agent",
    type: "Agent",
    status: "已启用",
    summary: "负责跨系统财务核对与差异解释，保持原始数据只读并输出证据链。",
    duties: [
      "对齐订单、结算、退款、费用和到账口径",
      "生成逐项差异桥与异常清单",
      "给出可复核的结论等级",
    ],
    related: ["reconciliation-audit（规划中）"],
    prompt:
      "请派 finance-auditor Agent，对账财务表、ERP 结算和平台 API。全程只读，不修改原始表；输出逐项差异桥、异常清单和结论等级。",
    source: "agents/finance-auditor.md",
  },
  {
    id: "daily-job-standard",
    name: "每日任务标准",
    type: "Skill",
    status: "已启用",
    summary: "把每日同步与报表任务整理为可重复、可补跑、可核验的稳定流程。",
    duties: [
      "定义业务日期、数据水位与完成条件",
      "检查幂等键、重试边界和失败分类",
      "规范状态记录、告警、补跑和恢复",
    ],
    related: ["automation-sre", "linux-automation-deploy"],
    prompt:
      "使用 $daily-job-standard 检查这个每日同步任务，重点核对业务日期、数据水位、幂等键、失败重试、补跑和最终状态。",
    source: "~/.codex/skills/daily-job-standard/SKILL.md",
  },
  {
    id: "feishu-safe-write",
    name: "飞书安全写入",
    type: "Skill",
    status: "已启用",
    summary: "为飞书写入提供预览、备份、稳定键匹配、回读验证和不确定写入处理。",
    duties: [
      "写入前生成范围预览与可恢复备份",
      "使用稳定业务键避免重复和错位",
      "写入后回读核验并隔离未匹配数据",
    ],
    related: ["daily-job-standard"],
    prompt:
      "使用 $feishu-safe-write 更新指定飞书表。先生成写入预览和范围备份；正式写入后回读核验，未匹配数据单独输出。",
    source: "~/.codex/skills/feishu-safe-write/SKILL.md",
  },
  {
    id: "linux-automation-deploy",
    name: "Linux 自动化部署",
    type: "Skill",
    status: "已启用",
    summary: "将周期任务安全部署到单台 Linux 或 NAS，覆盖监控、备份和回滚。",
    duties: [
      "隔离环境、数据和密钥",
      "验证 no-send、只读模式和人工补跑",
      "分阶段切换调度并保留快速回退",
    ],
    related: ["automation-sre", "daily-job-standard"],
    prompt:
      "使用 $linux-automation-deploy 把这个程序整理为 Linux 部署方案。先运行只读和 no-send 验证，不启用正式调度，并给出回退步骤。",
    source: "~/.codex/skills/linux-automation-deploy/SKILL.md",
  },
  {
    id: "tiktok-operator",
    name: "TikTok 运营 Agent",
    type: "Agent",
    status: "规划中",
    summary: "面向 TikTok 店铺、内容、商品和广告数据的日常运营分析与异常跟进。",
    duties: ["汇总店铺与内容指标", "识别流量和转化异常", "生成每日行动清单"],
    related: ["daily-job-standard"],
    prompt: "请派 tiktok-operator Agent，汇总昨日店铺和内容表现，列出异常、证据和今天的优先行动。",
  },
  {
    id: "mercado-operator",
    name: "美客多运营 Agent",
    type: "Agent",
    status: "规划中",
    summary: "负责 Mercado Libre 多店铺的销售、库存、刊登和运营问题跟踪。",
    duties: ["按站点汇总经营状态", "定位库存与刊登风险", "维护店铺问题闭环"],
    related: ["marketplace-integrator（规划中）"],
    prompt:
      "请派 mercado-operator Agent，检查各站点昨日销售、库存和刊登状态，输出需要处理的问题清单。",
  },
  {
    id: "marketplace-integrator",
    name: "平台接口 Agent",
    type: "Agent",
    status: "规划中",
    summary: "统一管理电商平台 API 的认证、读取口径、限流、数据水位和故障诊断。",
    duties: ["维护接口清单和认证状态", "统一分页、限流和重试策略", "输出数据完整性报告"],
    related: ["marketplace-api-readonly（规划中）"],
    prompt:
      "请派 marketplace-integrator Agent，只读检查目标平台 API 的认证、分页、限流和数据完整性，不执行写操作。",
  },
  {
    id: "portfolio-manager",
    name: "项目总管 Agent",
    type: "Agent",
    status: "规划中",
    summary: "从项目组合视角汇总进度、风险、依赖和下一步，保持知识库与状态一致。",
    duties: ["汇总项目状态和关键证据", "识别阻塞与跨项目依赖", "更新进度视图和行动优先级"],
    related: ["project-progress-update（规划中）"],
    prompt:
      "请派 portfolio-manager Agent，根据当前仓库与任务记录更新项目进度，标注证据、风险、阻塞和下一步。",
  },
];

const filters = ["全部", "Agent", "Skill", "规划中"] as const;
type Filter = (typeof filters)[number];

async function copyText(text: string) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const field = document.createElement("textarea");
  field.value = text;
  field.style.position = "fixed";
  field.style.opacity = "0";
  document.body.appendChild(field);
  field.select();
  document.execCommand("copy");
  field.remove();
}

export function AgentSkillPanel() {
  const [filter, setFilter] = useState<Filter>("全部");
  const [selectedId, setSelectedId] = useState(entries[0].id);
  const [copied, setCopied] = useState(false);

  const visible = useMemo(() => {
    if (filter === "全部") return entries;
    if (filter === "规划中") return entries.filter((item) => item.status === "规划中");
    return entries.filter((item) => item.type === filter);
  }, [filter]);
  const selected = visible.find((item) => item.id === selectedId) ?? visible[0] ?? entries[0];
  const activeCount = entries.filter((item) => item.status === "已启用").length;

  const onCopy = async () => {
    if (selected.status !== "已启用") return;
    await copyText(selected.prompt);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  };

  return (
    <main className={styles.panel}>
      <header className={styles.heading}>
        <div>
          <p>AGENT OPERATIONS</p>
          <h1>Agent &amp; Skill 管理</h1>
          <span>中文名称用于日常识别，英文 ID 用于配置和调用。</span>
        </div>
        <div className={styles.snapshot}>
          <i />
          当前配置快照
        </div>
      </header>

      <section className={styles.metrics} aria-label="配置概览">
        <article>
          <span>Agent 角色</span>
          <strong>{entries.filter((item) => item.type === "Agent").length}</strong>
          <small>2 个已启用</small>
        </article>
        <article>
          <span>Skill 能力</span>
          <strong>{entries.filter((item) => item.type === "Skill").length}</strong>
          <small>部署、日常任务与飞书写入</small>
        </article>
        <article className={styles.activeMetric}>
          <span>当前可调用</span>
          <strong>{activeCount}</strong>
          <small>其余 {entries.length - activeCount} 项在规划池</small>
        </article>
      </section>

      <section className={styles.workspace}>
        <aside className={styles.catalog}>
          <div className={styles.catalogHead}>
            <div>
              <small>配置目录</small>
              <h2>角色与能力</h2>
            </div>
            <b>{visible.length}</b>
          </div>
          <div className={styles.filters} aria-label="筛选配置">
            {filters.map((item) => (
              <button
                key={item}
                type="button"
                aria-pressed={filter === item}
                className={filter === item ? styles.filterActive : ""}
                onClick={() => setFilter(item)}
              >
                {item}
              </button>
            ))}
          </div>
          <div className={styles.entryList}>
            {visible.map((entry) => (
              <button
                key={entry.id}
                type="button"
                aria-current={selected.id === entry.id ? "true" : undefined}
                className={selected.id === entry.id ? styles.entryActive : ""}
                onClick={() => {
                  setSelectedId(entry.id);
                  setCopied(false);
                }}
              >
                <span className={styles.entryIcon}>{entry.type === "Agent" ? "AG" : "SK"}</span>
                <span className={styles.entryText}>
                  <strong>{entry.name}</strong>
                  <small>
                    {entry.type} · {entry.id}
                  </small>
                </span>
                <span className={entry.status === "已启用" ? styles.live : styles.planned}>
                  {entry.status}
                </span>
              </button>
            ))}
          </div>
        </aside>

        <article className={styles.detail} aria-live="polite">
          <div className={styles.detailHead}>
            <span className={styles.detailIcon}>{selected.type === "Agent" ? "AG" : "SK"}</span>
            <div>
              <p>
                {selected.type} · <b data-status={selected.status}>{selected.status}</b>
              </p>
              <h2>{selected.name}</h2>
              <code>{selected.id}</code>
            </div>
          </div>
          <p className={styles.summary}>{selected.summary}</p>
          <div className={styles.detailGrid}>
            <section>
              <h3>主要职责</h3>
              <ul>
                {selected.duties.map((duty) => (
                  <li key={duty}>
                    <i>✓</i>
                    {duty}
                  </li>
                ))}
              </ul>
            </section>
            <section>
              <h3>关联配置</h3>
              <div className={styles.tags}>
                {selected.related.map((item) => (
                  <span key={item}>{item}</span>
                ))}
              </div>
              {selected.source && <code className={styles.source}>{selected.source}</code>}
            </section>
          </div>
          <section className={styles.prompt}>
            <div>
              <h3>{selected.status === "已启用" ? "推荐调用方式" : "规划调用草案"}</h3>
              <p>
                {selected.status === "已启用"
                  ? "复制到 Codex 新任务中，再补充项目名、日期和限制条件。"
                  : "该角色尚未创建，当前不能直接调用。"}
              </p>
            </div>
            <div className={styles.promptBox}>
              <p>{selected.prompt}</p>
              <button type="button" disabled={selected.status !== "已启用"} onClick={onCopy}>
                {selected.status !== "已启用" ? "尚未启用" : copied ? "已复制" : "复制指令"}
              </button>
            </div>
          </section>
        </article>
      </section>
    </main>
  );
}
