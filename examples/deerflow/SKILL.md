---
name: knolo-verified-retrieval
description: Query pinned Knolo V5 Knowledge Images over @knolo/mcp, verify digests, and cite verifiable evidence receipts in DeerFlow research reports.
---

# Knolo Verified Retrieval for DeerFlow Subagents

Use the `knolo` stdio MCP server (`@knolo/mcp@0.2.6`) whenever a task requires grounded retrieval from a pinned Knolo V5 Knowledge Image.

## Workflow

1. **Inspect mounts (`knolo_status`):** Confirm the caller-visible mounts and pinned `stateRoot` values before querying.
2. **Search (`knolo_search`):** Query pinned mounts with a concise query string. Every search writes an `openclaw-knolo-query-v1` receipt to `auditDir` before returning hits. Record the returned `receiptId`, `imageId`, `stateRoot`, and `objectId`.
3. **Read full evidence (`knolo_get`):** Fetch the exact chunk text using the `imageId`, `stateRoot`, and `objectId` returned by `knolo_search`. Never paraphrase an unread hit.
4. **Verify pins (`knolo_verify`):** Confirm `valid: true` and matching `stateRoot` for each cited `imageId`.
5. **Cite in reports:** Include `imageId`, `stateRoot`, `objectId`, and `receiptId` alongside quoted passages. If `knolo_verify` fails (`IMAGE_INVALID`) or `knolo_search` fails closed (`AUDIT_UNAVAILABLE`), stop and report the failure instead of guessing.

## Epistemic Boundary

A valid `openclaw-knolo-query-v1` receipt and `knolo_verify` pass prove that the pinned image bytes, `stateRoot`, and policy were verified for that query. They do **not** prove that a passage is universally true, complete, or sufficient. On KAR-enabled mounts, `SATISFIED` means declared evidence requirements were met, not that a claim is proven.
