import subprocess
from pathlib import Path

GIT = r"C:\Users\1\.workbuddy\binaries\git\cmd\git.exe"
REPO = r"C:\Users\1\Documents\ChatGPT\服务器接管"
OUT = Path(REPO) / "takeover-20260923" / "git-verify.txt"

log = []


def run(*args):
    p = subprocess.run([GIT, "-C", REPO, *args], capture_output=True)
    return p.stdout.decode("utf-8", "replace").strip(), p.stderr.decode("utf-8", "replace").strip()


def add(title, text):
    log.append("=== %s ===" % title)
    log.append(text if text else "(empty)")
    log.append("")


out, err = run("rev-parse", "--abbrev-ref", "HEAD")
add("当前分支", out + ((" | err:" + err) if err else ""))

out, err = run("log", "-1", "--format=%H%n作者: %an <%ae>%n日期: %ad%n---%n%B")
add("首次提交完整信息（验证中文是否正确写入）", out)

out, _ = run("status", "--short")
add("工作区状态（应为空=干净）", out)

out, _ = run("count-objects", "-vH")
add("仓库对象", out)

out, _ = run("ls-files")
files = [f for f in out.splitlines() if f.strip()]
add("已追踪文件数", str(len(files)))

key = [f for f in files if f.startswith("takeover-20260923/current-source/")]
add("current-source 已追踪文件数", str(len(key)))

raw = [f for f in files if "_raw" in f]
add("_raw 是否被排除（应为空）", "\n".join(raw) if raw else "已正确排除")

for f in ["takeover-20260923/current-source/app/portal-shell.tsx",
          "takeover-20260923/current-source/lib/listing/direct-publication.ts",
          "takeover-20260923/current-source/auth/store.mjs",
          "takeover-20260923/sources/tiktok/dashboard/tests/rendered-html.test 2.mjs"]:
    add("关键文件已入库: " + f, "YES" if f in files else "NO")

OUT.write_text("\n".join(log), encoding="utf-8")
print("OK")
