#!/usr/bin/env node
/**
 * Porta HTTP da ponte (Streamable HTTP, MCP) para clientes que nao falam stdio (ex.: agentes.chat).
 *
 *   node src/http.js                 -> escuta em 127.0.0.1:8796/mcp
 *   PONTE_HTTP_PORT=8796 PONTE_HTTP_HOST=127.0.0.1 PONTE_HTTP_NOME="agentes.chat"
 *
 * Nao mexe no modo stdio: cada sessao HTTP sobe o MESMO servidor de sempre (src/index.js) como
 * processo filho por stdio e repassa listar/chamar ferramentas. O filho vira um agente a mais na
 * ponte (peer do hub), com aba propria. Sessao parada por 30 min e encerrada.
 *
 * Seguranca: exige "Authorization: Bearer <token>". O token fica em ~/.praxedes-bridge-v6/http-token
 * (criado na 1a vez). Quem tem o token controla o Chrome logado: nunca exponha esta porta fora do PC
 * sem um tunel com autenticacao propria.
 */
import { createServer } from 'node:http';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { ListToolsRequestSchema, CallToolRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { CONFIG_DIR } from './token.js';

const PORTA = Number(process.env.PONTE_HTTP_PORT || 8796);
const HOST = process.env.PONTE_HTTP_HOST || '127.0.0.1';
const NOME = process.env.PONTE_HTTP_NOME || 'agentes.chat';
const OCIOSO_MS = 30 * 60_000;
/** Ha tool legitima de mais de 20 min (video no AI Studio, download do Flow). */
const TETO_DA_CHAMADA_MS = 45 * 60_000;
const INDEX = join(dirname(fileURLToPath(import.meta.url)), 'index.js');

function tokenHttp() {
  if (process.env.PONTE_HTTP_TOKEN) return process.env.PONTE_HTTP_TOKEN;
  const arq = join(CONFIG_DIR, 'http-token');
  if (existsSync(arq)) { const t = readFileSync(arq, 'utf8').trim(); if (t) return t; }
  const t = randomBytes(24).toString('hex');
  mkdirSync(CONFIG_DIR, { recursive: true });
  writeFileSync(arq, t + '\n', { encoding: 'utf8', mode: 0o600 });
  return t;
}
const TOKEN = Buffer.from(tokenHttp());

function autorizado(req) {
  const m = /^Bearer\s+(.+)$/i.exec(req.headers.authorization || '');
  if (!m) return false;
  const v = Buffer.from(m[1].trim());
  return v.length === TOKEN.length && timingSafeEqual(v, TOKEN);
}

/** sessionId -> { transport, filho, ultimo } */
const sessoes = new Map();

async function novaSessao() {
  const filho = new Client({ name: NOME, version: '1' });
  await filho.connect(new StdioClientTransport({
    command: process.execPath, args: [INDEX, '--name', NOME], env: { ...process.env }, stderr: 'ignore',
  }));
  const server = new Server({ name: 'praxedes-bridge', version: '1' }, { capabilities: { tools: {} }, instructions: filho.getInstructions() });
  server.setRequestHandler(ListToolsRequestSchema, (r) => filho.listTools(r.params));
  const s = { filho, ultimo: Date.now(), emVoo: 0 };
  server.setRequestHandler(CallToolRequestSchema, async (r, extra) => {
    s.emVoo += 1;
    try { return await filho.callTool(r.params, undefined, { timeout: TETO_DA_CHAMADA_MS, signal: extra?.signal }); }
    finally { s.emVoo -= 1; s.ultimo = Date.now(); }
  });
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: () => randomUUID(),
    onsessioninitialized: (id) => { sessoes.set(id, s); },
  });
  transport.onclose = () => { if (transport.sessionId) fechar(transport.sessionId); };
  s.transport = transport;
  // Processo filho morto: encerra a sessao, e o cliente recebe 404 e abre outra. Antes toda chamada voltava "Not connected".
  filho.onclose = () => { if (transport.sessionId) fechar(transport.sessionId); };
  await server.connect(transport);
  return s;
}

function fechar(id) {
  const s = sessoes.get(id);
  if (!s) return;
  sessoes.delete(id);
  s.filho.close().catch(() => {});
  s.transport.close().catch(() => {});
}

setInterval(() => {
  for (const [id, s] of sessoes) if (!s.emVoo && Date.now() - s.ultimo > OCIOSO_MS) fechar(id);
}, 60_000).unref();

function lerCorpo(req) {
  return new Promise((ok, erro) => {
    const partes = [];
    req.on('data', (c) => partes.push(c));
    req.on('end', () => { const t = Buffer.concat(partes).toString('utf8'); try { ok(t ? JSON.parse(t) : undefined); } catch (e) { erro(e); } });
    req.on('error', erro);
  });
}

const http = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    if (url.pathname === '/saude') { res.writeHead(200, { 'content-type': 'text/plain' }); return res.end('ok'); }
    if (url.pathname !== '/mcp') { res.writeHead(404); return res.end(); }
    if (!autorizado(req)) { res.writeHead(401, { 'content-type': 'application/json' }); return res.end('{"erro":"token ausente ou errado"}'); }
    const id = req.headers['mcp-session-id'];
    const corpo = req.method === 'POST' ? await lerCorpo(req) : undefined;
    let s = id ? sessoes.get(String(id)) : undefined;
    const nova = !s;
    if (nova) {
      const ehInit = req.method === 'POST' && [].concat(corpo || []).some((m) => m && m.method === 'initialize');
      if (!ehInit) { res.writeHead(404, { 'content-type': 'application/json' }); return res.end('{"jsonrpc":"2.0","error":{"code":-32001,"message":"sessao nao encontrada"},"id":null}'); }
      s = await novaSessao();
    }
    s.ultimo = Date.now();
    try { await s.transport.handleRequest(req, res, corpo); }
    finally {
      // `initialize` recusado (ex.: Accept incompleto) nao vira sessao: sem isto o processo filho ficava vivo para sempre.
      if (nova && !s.transport.sessionId) { s.filho.close().catch(() => {}); s.transport.close().catch(() => {}); }
    }
  } catch (e) {
    if (!res.headersSent) { res.writeHead(500, { 'content-type': 'application/json' }); res.end(JSON.stringify({ erro: String(e.message || e) })); }
  }
});

http.listen(PORTA, HOST, () => {
  process.stderr.write(`ponte HTTP em http://${HOST}:${PORTA}/mcp (agente "${NOME}")\n`);
});
