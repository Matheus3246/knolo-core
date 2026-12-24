# DeerFlow

[DeerFlow](https://github.com/bytedance/deer-flow) connects research and coding subagents to local stdio MCP servers through `extensions_config.json` and loads workflow guidance from `SKILL.md`. The example is [`examples/deerflow`](../../examples/deerflow/README.md). It uses stdio only. The command DeerFlow runs is:

```bash
npx -y @knolo/mcp@0.2.6 --config /absolute/path/to/knolo-mcp.json
```

`@knolo/mcp@0.2.6` is the npm release. A mount without a `kar` block exposes `knolo_search`, `knolo_get`, `knolo_verify`, and `knolo_status`. A mount with a `kar` block also exposes `knolo_kar_evaluate`, `knolo_kar_verify`, and `knolo_cortex_verify`. Pins, policy, and the audit directory stay in `knolo-mcp.json`. Tool arguments cannot set the caller.

## What a search returns

`knolo_search` writes an `openclaw-knolo-query-v1` receipt before it returns hits. The offline smoke in `examples/deerflow/smoke.mjs` validates `extensions_config.example.json` and `SKILL.md`, lists the four read-only V5 tools, runs `knolo_search` for `enterprise refunds`, verifies the receipt file on disk, fetches the hit with `knolo_get`, runs `knolo_verify`, and checks that an unwritable `auditDir` fails closed with `AUDIT_UNAVAILABLE`. The smoke does not call a model.

## What a pass means

Verification checks the image bytes, the state root, and the policy root. A valid receipt means that check ran for the query. It does not mean a passage is true, safe, or complete.

`SATISFIED` from `knolo_kar_evaluate` means the evidence requirements in the plan were met. It does not mean a claim is proven.

## Run

```bash
npm run build --workspace @knolo/core
npm run build --workspace @knolo/mcp
node examples/deerflow/smoke.mjs
```

Server configuration is documented in the [`@knolo/mcp` README](../../packages/mcp/README.md).
