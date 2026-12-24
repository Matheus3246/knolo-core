import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { createKnowledgeImageV5 } from '../../packages/core/dist/index.js';
import { createHash } from 'node:crypto';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../..');

const EXPECTED_TOOLS = [
  'knolo_get',
  'knolo_search',
  'knolo_status',
  'knolo_verify',
];

function sha256Hex(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function validateExampleConfig() {
  const raw = JSON.parse(
    readFileSync(path.join(here, 'extensions_config.example.json'), 'utf8')
  );
  const server = raw?.mcpServers?.knolo;
  assert.ok(server && typeof server === 'object', 'missing mcpServers.knolo');
  assert.equal(server.enabled, true);
  assert.equal(server.type, 'stdio');
  assert.equal(server.command, 'npx');
  assert.deepEqual(server.args.slice(0, 3), [
    '-y',
    '@knolo/mcp@0.2.6',
    '--config',
  ]);
  assert.equal(typeof server.args[3], 'string');

  const skill = readFileSync(path.join(here, 'SKILL.md'), 'utf8');
  assert.match(skill, /knolo_search/);
  assert.match(skill, /knolo_get/);
  assert.match(skill, /knolo_verify/);
  assert.match(skill, /openclaw-knolo-query-v1/);
}

function createFixture(workDir) {
  const policy = {
    version: 1,
    default: 'deny',
    rules: [
      {
        effect: 'allow',
        action: 'query',
        principal: 'deerflow:reader',
        kind: 'chunk',
      },
      {
        effect: 'allow',
        action: 'read',
        principal: 'deerflow:reader',
        kind: 'chunk',
      },
    ],
  };
  const image = createKnowledgeImageV5({
    actor: 'deerflow-smoke',
    sequence: 1,
    policy,
    objects: [
      {
        kind: 'chunk',
        bytes: new TextEncoder().encode(
          'Annual enterprise refunds are available within 30 days.'
        ),
        meta: { source: 'refunds.md' },
      },
      {
        kind: 'chunk',
        bytes: new TextEncoder().encode(
          'Standard support responds within one business day.'
        ),
        meta: { source: 'support.md' },
      },
    ],
  });
  const imagePath = path.join(workDir, 'pack.v5');
  const policyPath = path.join(workDir, 'policy.json');
  const auditDir = path.join(workDir, 'audit');
  const configPath = path.join(workDir, 'knolo-mcp.json');
  writeFileSync(imagePath, image.bytes);
  writeFileSync(policyPath, JSON.stringify(policy, null, 2));
  const cfg = {
    agentId: 'deerflow',
    auditDir,
    maxHits: 10,
    mounts: [
      {
        id: 'research-pack',
        path: imagePath,
        sha256: sha256Hex(image.bytes),
        stateRoot: image.stateRoot,
        policyPath,
        agents: ['deerflow'],
        principal: 'deerflow:reader',
      },
    ],
  };
  writeFileSync(configPath, JSON.stringify(cfg, null, 2));
  return { configPath, auditDir, cfg };
}

function startMcpClient(configPath) {
  const cmd = process.env.KNOLO_MCP_COMMAND?.trim() || process.execPath;
  const args = process.env.KNOLO_MCP_ARGS?.trim()
    ? JSON.parse(process.env.KNOLO_MCP_ARGS)
    : [path.join(repoRoot, 'packages/mcp/bin/knolo-mcp.mjs')];

  const child = spawn(cmd, [...args, '--config', configPath], {
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const rl = readline.createInterface({ input: child.stdout });
  const pending = new Map();
  let nextId = 1;

  rl.on('line', (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    const msg = JSON.parse(trimmed);
    if (msg.id !== undefined && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(JSON.stringify(msg.error)));
      else resolve(msg.result);
    }
  });

  function request(method, params = {}) {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      child.stdin.write(
        `${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`
      );
    });
  }

  function notify(method, params = {}) {
    child.stdin.write(
      `${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`
    );
  }

  async function init() {
    await request('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'knolo-deerflow-smoke', version: '1.0.0' },
    });
    notify('notifications/initialized', {});
  }

  async function close() {
    rl.close();
    child.stdin.end();
    await new Promise((resolve) => {
      child.once('exit', resolve);
      setTimeout(() => {
        child.kill();
        resolve();
      }, 2000);
    });
  }

  return { init, request, close };
}

function parseToolResult(res, name) {
  const text = (res.content || [])
    .filter((c) => c.type === 'text')
    .map((c) => c.text)
    .join('\n');
  if (res.isError) throw new Error(`${name} error: ${text}`);
  return JSON.parse(text);
}

async function run() {
  validateExampleConfig();

  const workDir = mkdtempSync(path.join(os.tmpdir(), 'knolo-deerflow-smoke-'));
  try {
    const { configPath, auditDir, cfg } = createFixture(workDir);
    const client = startMcpClient(configPath);
    try {
      await client.init();
      const listed = await client.request('tools/list', {});
      const names = listed.tools.map((t) => t.name).sort();
      assert.deepEqual(names, EXPECTED_TOOLS);

      const searchData = parseToolResult(
        await client.request('tools/call', {
          name: 'knolo_search',
          arguments: { query: 'enterprise refunds', limit: 4 },
        }),
        'knolo_search'
      );
      assert.equal(searchData.hits.length, 1);
      const hit = searchData.hits[0];
      assert.match(hit.excerpt, /Annual enterprise refunds/);

      const receiptId = searchData.receipts[0]?.receiptId;
      assert.ok(receiptId, 'missing receiptId');
      const receipt = JSON.parse(
        readFileSync(path.join(auditDir, `${receiptId}.json`), 'utf8')
      );
      assert.equal(receipt.version, 'openclaw-knolo-query-v1');

      const getData = parseToolResult(
        await client.request('tools/call', {
          name: 'knolo_get',
          arguments: {
            imageId: hit.imageId,
            stateRoot: hit.stateRoot,
            objectId: hit.objectId,
          },
        }),
        'knolo_get'
      );
      assert.match(getData.content, /Annual enterprise refunds/);

      const verifyData = parseToolResult(
        await client.request('tools/call', {
          name: 'knolo_verify',
          arguments: { imageId: hit.imageId },
        }),
        'knolo_verify'
      );
      assert.equal(verifyData.results.length, 1);
      assert.equal(verifyData.results[0].valid, true);
      assert.equal(verifyData.results[0].stateRoot, hit.stateRoot);

      await client.close();

      // Isolated fail-closed AUDIT_UNAVAILABLE check
      const blocker = path.join(workDir, 'not-a-directory');
      writeFileSync(blocker, 'blocked');
      const blockedConfig = path.join(workDir, 'knolo-mcp-blocked.json');
      writeFileSync(
        blockedConfig,
        JSON.stringify({ ...cfg, auditDir: path.join(blocker, 'audit') })
      );
      const blockedClient = startMcpClient(blockedConfig);
      let combined = '';
      try {
        await blockedClient.init();
        const res = await blockedClient.request('tools/call', {
          name: 'knolo_search',
          arguments: { query: 'refunds', limit: 1 },
        });
        combined = (res.content || []).map((c) => c.text || '').join('\n');
      } catch (err) {
        combined = err instanceof Error ? err.message : String(err);
      } finally {
        await blockedClient.close();
      }
      assert.match(combined, /AUDIT_UNAVAILABLE/);

      console.log(
        JSON.stringify({
          configValidated: true,
          tools: names,
          objectId: hit.objectId,
          receiptId,
          verified: true,
          auditFailureChecked: true,
          modelCalled: false,
        })
      );
    } finally {
      await client.close();
    }
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
