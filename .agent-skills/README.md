# Repository skills and authoring resources

Edit skills here, never through a symlink. Maintenance skills live together in `maintenance/<name>/`; the others are `<name>/`. The links that agents discover are flat, one per skill.

## Agent discovery paths

| Tool | Instructions | Skills path |
| --- | --- | --- |
| Claude Code | `CLAUDE.md` | `.claude/skills/<name>` → `../../.agent-skills/<name>` |
| Codex | `AGENTS.md` (→ `CLAUDE.md`) | `.agents/skills/<name>` → `../../.agent-skills/<name>` |
| Antigravity (`agy`) | `AGENTS.md` (→ `CLAUDE.md`) | `.agents/skills/<name>` → `../../.agent-skills/<name>` |

### Adding a skill

1. Create `.agent-skills/<name>/SKILL.md` with `name` and a one-sentence `description` in frontmatter.
2. Reference repository files by repo-root path (e.g. `docs/maintenance/cron.md`) so paths resolve identically through `.agent-skills/`, `.agents/skills/`, and `.claude/skills/`. Refer to other skills the same way, since a relative path breaks through the flat links.
3. Add both symlinks:

```bash
ln -s ../../.agent-skills/<name> .claude/skills/<name>
ln -s ../../.agent-skills/<name> .agents/skills/<name>
```

For a maintenance skill, link `../../.agent-skills/maintenance/<name>` and add a row to `maintenance/SKILL.md`.

## Shared HTML design

For HTML docs and explainers, follow `shared/html-design/STYLE.md` and start from `shared/html-design/template.html`.
