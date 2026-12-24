# deerflow

An example wiring [DeerFlow](https://github.com/bytedance/deer-flow) (`extensions_config.json` + `SKILL.md`) to a pinned Knolo V5 Knowledge Image through `@knolo/mcp@0.2.6` over stdio. Knolo does not listen on a port and does not call a model.

## Files

- [`extensions_config.example.json`](extensions_config.example.json) — DeerFlow `mcpServers.knolo` stdio entry pinning `@knolo/mcp@0.2.6`.
- [`knolo-mcp.example.json`](knolo-mcp.example.json) — Sample pinned V5 mount configuration (`agentId`, `auditDir`, `sha256`, `stateRoot`, `policyPath`).
- [`SKILL.md`](SKILL.md) — DeerFlow skill instructing research subagents to call `knolo_search`, `knolo_get`, and `knolo_verify` and cite `receiptId` + `stateRoot`.
- [`smoke.mjs`](smoke.mjs) — Offline smoke validating `extensions_config.example.json`, `SKILL.md`, all four read-only V5 tools, `openclaw-knolo-query-v1` receipt on disk, `knolo_get`, `knolo_verify`, and isolated `AUDIT_UNAVAILABLE`.

## Run the offline smoke

Node 20+ from the repository root with `@knolo/core` and `@knolo/mcp` built (no API key or network required):

```bash
npm run build --workspace @knolo/core
npm run build --workspace @knolo/mcp
node examples/deerflow/smoke.mjs
```

## Setup in DeerFlow

1. Pack and pin your Knowledge Image with `@knolo/cli`, then fill in the absolute paths and digests in `knolo-mcp.json`.
2. Merge [`extensions_config.example.json`](extensions_config.example.json) into your DeerFlow `extensions_config.json` with your absolute `knolo-mcp.json` path.
3. Copy [`SKILL.md`](SKILL.md) into your DeerFlow `skills/` directory so subagents follow the search → get → verify → cite workflow.

> Submitting any upstream community skill or documentation PR to `bytedance/deer-flow` is a separate manual step outside this repository.

The integration page is [docs/integrations/deerflow.md](../../docs/integrations/deerflow.md). Server configuration is in the [`@knolo/mcp` README](../../packages/mcp/README.md).

---

## License

Apache-2.0
