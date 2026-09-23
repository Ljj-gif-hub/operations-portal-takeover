# Project Instructions

## Large Change History

- Use `MAJOR_CHANGES.md` in the project root as the authoritative record of major changes.
- A major change includes production deployments, architecture migrations, authentication or security changes, business data-flow changes, core feature additions or removals, and broad user-interface behavior changes.
- After completing a major change, explicitly ask the user in Chinese: `是否将本次大型改动加入 MAJOR_CHANGES.md？`
- Do not append a new entry until the user gives clear confirmation. The React monitoring migration dated 2026-09-22 was explicitly approved and is already recorded.
- When approved, record the date, release identifier, scope, data and functionality impact, deployment and rollback details, verification results, and known limitations.
- Never place passwords, tokens, cookies, private keys, session values, or other secrets in the change history.
- Use Asia/Shanghai calendar dates for entries unless the user requests another convention.
