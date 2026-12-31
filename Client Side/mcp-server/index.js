#!/usr/bin/env node
// Lets an MCP client, such as Claude, use the resume tools. Start the resume API first.
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

const API = (process.env.RESUME_API_URL || 'http://127.0.0.1:8000').replace(/\/$/, '');

async function call(route, options) {
  const response = await fetch(API + route, options);
  if (response.ok) return response;
  const body = await response.json().catch(() => ({}));
  throw new Error(body.error || body.detail || `The resume API answered ${response.status}.`);
}

async function withFile(filePath, fields = {}) {
  const form = new FormData();
  form.append('file', new Blob([await readFile(filePath)]), path.basename(filePath));
  for (const [name, value] of Object.entries(fields)) form.append(name, value);
  return { method: 'POST', body: form };
}

const json = (body) => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const text = (value) => ({ content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }] });

const server = new McpServer({ name: 'elevatr-resume', version: '2.0.0' });

server.tool('list_templates', 'List the resume layouts', {}, async () => text(await (await call('/templates')).json()));

server.tool('read_resume', 'Read a PDF or DOCX resume into structured fields', { file_path: z.string() },
  async ({ file_path }) => text(await (await call('/upload_resume', await withFile(file_path))).json()));

server.tool('check_resume', 'Compare a PDF resume with a job description: score, evidence, gaps and readability', { file_path: z.string(), job_description: z.string() },
  async ({ file_path, job_description }) => text(await (await call('/analyze-resume', await withFile(file_path, { job_description }))).json()));

server.tool('build_resume', 'Build a PDF resume from structured fields and save it. Refuses to replace an existing file.',
  { resume: z.record(z.any()).describe('Same shape as read_resume returns'), template: z.string().default('modern'), output_path: z.string() },
  async ({ resume, template, output_path }) => {
    const response = await call('/generate_resume', json({ template, data: resume }));
    await writeFile(output_path, Buffer.from(await response.arrayBuffer()), { flag: 'wx' });
    return text(`Saved to ${output_path}`);
  });

await server.connect(new StdioServerTransport());
