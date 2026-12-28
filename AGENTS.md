# agent-qa

agent-qa runs plain-English tests against real web, Android and iOS apps, keeps the evidence of every step, and learns from each run.

## Docs (Markdown)

- Start: https://vostride.com/docs/agent-qa.md
- Agent quickstart: https://vostride.com/docs/agent-qa/agent-quickstart.md
- Docs index: https://vostride.com/docs.md
- Site index: https://vostride.com/llms.txt

## What's in this repo

- CLI `agent-qa`: `packages/cli`
- MCP server (`agent_qa_*` tools): `packages/mcp`
- Dashboard: `packages/dashboard-server` and `packages/dashboard-ui`
- Control core, with the platform-adapter port the adapters implement: `packages/ctrl`
- Web, Android and iOS adapters: `packages/web`, `packages/android` and `packages/ios`
- Plugin kit: `packages/plugin-kit`; first-party plugins: `plugins/`
- Packaged skills: `skills/`; Docker images: `docker/`
- Each package's `AGENTS.md` says what it does.

## Names you'll see

- `agent-qa.config.yaml`
- `.agent-qa/` (runtime files)
- `AGENT_QA_*` env vars, `agent_qa_*` MCP tools
- npm: `agent-qa`, `@vostride/agent-qa-*`

<!-- agent-qa init:start -->
## agent-qa
This project is tested with agent-qa. Read its data through
agent-qa's commands (CLI with --json, or the agent_qa_* tools of
the agent-qa MCP server), never through .agent-qa/ files,
SQLite or index files.
- Runs: `npx agent-qa runs list`, then `npx agent-qa runs overview <runId>`
- Knowledge: read agent-qa-knowledge/AGENTS.md first
- Secrets: only the values in `workspace.secretsFile` are masked,
  shown as `[secret:<name>]`; use temporary, limited test credentials
- Skills (agent-qa 0.3.15):
  - agent-qa-authoring: Author agent-qa tests safely
  - agent-qa-debug-fix: Debug and fix failed agent-qa runs
  - agent-qa-knowledge: Read agent-qa runs, evidence and knowledge
  - agent-qa-result-triage: Triage agent-qa run failures
- Skills or MCP server missing or stale: run `npx agent-qa init`
<!-- agent-qa init:end -->
