import hashlib
import shutil
from pathlib import Path

ROOT = Path(r"C:\Users\1\Documents\ChatGPT\服务器接管\takeover-20260923")
log = []

# --- 1) flatten sources/sources/* -> sources/* ---
inner = ROOT / "sources" / "sources"
if inner.exists():
    for child in sorted(inner.iterdir()):
        target = ROOT / "sources" / child.name
        if target.exists():
            log.append("SKIP existing: %s" % target)
            continue
        shutil.move(str(child), str(target))
        log.append("moved %s -> sources/%s" % (child.name, child.name))
    try:
        inner.rmdir()
        log.append("removed empty dir sources/sources")
    except OSError as e:
        log.append("could not remove sources/sources: %s" % e)

log.append("")
log.append("=== sources/ top level after flatten ===")
for p in sorted((ROOT / "sources").iterdir()):
    log.append(("D " if p.is_dir() else "F ") + p.name)


# --- 2) diff: 09-09 baseline (sources/tiktok/dashboard) vs current image source ---
def snap(base, prefix=""):
    out = {}
    base = Path(base)
    for p in base.rglob("*"):
        if not p.is_file():
            continue
        rel = str(p.relative_to(base)).replace("/", "\\")
        if "__pycache__" in rel:
            continue
        h = hashlib.sha256(p.read_bytes()).hexdigest()
        out[prefix + rel] = h
    return out


baseline = snap(ROOT / "sources" / "tiktok" / "dashboard")
current = snap(ROOT / "current-source")

# 只比较两者共有的语义范围：app/ lib/ public/ 及构建配置文件
def relevant(k):
    return (
        k.startswith("app\\")
        or k.startswith("lib\\")
        or k.startswith("public\\")
        or k in (
            "next.config.ts", "package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml",
            "postcss.config.mjs", "tsconfig.json", "vite.config.ts", "next-env.d.ts",
        )
    )

b = {k: v for k, v in baseline.items() if relevant(k)}
c = {k: v for k, v in current.items() if relevant(k)}

added = sorted(set(c) - set(b))
removed = sorted(set(b) - set(c))
modified = sorted(k for k in set(b) & set(c) if b[k] != c[k])
same = sorted(k for k in set(b) & set(c) if b[k] == c[k])

log.append("")
log.append("=== 09-09 基线 vs 当前镜像源码（仅 app/ lib/ public/ 配置）===")
log.append("baseline_files=%d current_files=%d" % (len(b), len(c)))
log.append("same=%d modified=%d added=%d removed=%d" % (len(same), len(modified), len(added), len(removed)))
log.append("")
log.append("--- 新增 (%d) ---" % len(added))
log.extend(added)
log.append("")
log.append("--- 修改 (%d) ---" % len(modified))
log.extend(modified)
log.append("")
log.append("--- 移除 (%d) ---" % len(removed))
log.extend(removed)
log.append("")
log.append("--- 未变 (%d) ---" % len(same))
log.extend(same)

# --- 3) 当前源码里 app/ 的完整清单 ---
log.append("")
log.append("=== 当前源码 app/ 完整清单 ===")
for p in sorted((ROOT / "current-source" / "app").rglob("*")):
    if p.is_file():
        log.append(str(p.relative_to(ROOT / "current-source")).replace("/", "\\"))

(ROOT / "diff-baseline-vs-current.txt").write_text("\n".join(log), encoding="utf-8")
print("OK")
