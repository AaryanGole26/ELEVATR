#!/usr/bin/env node
// Lets a desktop MCP client use the resume tools on files from this computer. Start the resume API first.
// The agents' own server, which needs no files, is part of the resume API at /mcp.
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

const server = new McpServer({ name: 'elevatr-resume', version: '2.1.0' });

server.tool('list_templates', 'List the resume layouts', {}, async () => text(await (await call('/templates')).json()));

server.tool('extract_resume_data', 'Read a PDF or DOCX resume into structured fields', { file_path: z.string() },
  async ({ file_path }) => text(await (await call('/upload_resume', await withFile(file_path))).json()));

server.tool('check_resume', 'Compare a PDF resume with a job description: score, evidence, gaps and readability', { file_path: z.string(), job_description: z.string() },
  async ({ file_path, job_description }) => text(await (await call('/analyze-resume', await withFile(file_path, { job_description }))).json()));

server.tool('generate_resume', 'Build a PDF resume from structured fields and save it. Refuses to replace an existing file.',
  { resume_data: z.record(z.any()).describe('Same shape as extract_resume_data returns'), template: z.string().default('modern'), output_path: z.string() },
  async ({ resume_data, template, output_path }) => {
    const response = await call('/generate_resume', json({ template, data: resume_data }));
    await writeFile(output_path, Buffer.from(await response.arrayBuffer()), { flag: 'wx' });
    return text(`Saved to ${output_path}`);
  });

server.tool('run_hiring_workflow', 'Run every hiring agent on a PDF resume: score, fairness, skill gaps, courses, interview questions and a review, with a trace of each step', { file_path: z.string(), job_description: z.string() },
  async ({ file_path, job_description }) => {
    const lines = (await (await call('/agents/run', await withFile(file_path, { job_description }))).text()).trim().split('\n');
    const last = JSON.parse(lines.at(-1));
    if (!last.result) throw new Error(last.error || 'The agents stopped before they finished.');
    return text(last.result);
  });

await server.connect(new StdioServerTransport());
