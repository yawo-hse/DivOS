#!/usr/bin/env node
/**
 * Локальный приёмник логов зоны хода из браузера (Blazor на localhost).
 * Запуск из корня репо: node tools/zone-debug-relay.mjs
 * Пишет в .client-debug/zone-debug.jsonl (агент может читать файл).
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const outDir = path.join(repoRoot, '.client-debug');
const outFile = path.join(outDir, 'zone-debug.jsonl');
const PORT = Number(process.env.DIVOS_ZONE_DEBUG_PORT || 9876);

fs.mkdirSync(outDir, { recursive: true });

const server = http.createServer((req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    });
    res.end();
    return;
  }
  if (req.method !== 'POST' || req.url !== '/zone-debug') {
    res.writeHead(404);
    res.end('not found');
    return;
  }
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    try {
      fs.appendFileSync(outFile, `${body.trim()}\n`);
      res.writeHead(204, { 'Access-Control-Allow-Origin': '*' });
      res.end();
    } catch (e) {
      res.writeHead(500, { 'Access-Control-Allow-Origin': '*' });
      res.end(String(e));
    }
  });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`DivOS zone-debug relay → ${outFile}`);
  console.log(`POST http://127.0.0.1:${PORT}/zone-debug`);
});