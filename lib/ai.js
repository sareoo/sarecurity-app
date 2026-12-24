// Multi-provider AI client for Sarecurity.
//
// Every AI feature (analysis, Q&A, translation, briefings, reports) goes through chat(),
// which returns { text, model } so the UI can quote exactly which model produced each output.
//
// Provider kinds:
//   anthropic        – Claude via the official @anthropic-ai/sdk
//   gemini           – Google Gemini generateContent REST API
//   openai           – any OpenAI-compatible /chat/completions endpoint (OpenAI, Mistral, Groq,
//                      DeepSeek, xAI, Cohere compat, Perplexity, OpenRouter, Together, Ollama,
//                      LM Studio, vLLM, LocalAI, llama.cpp, Azure OpenAI v1 …)
//   azure-deployment – Azure OpenAI / Microsoft Foundry deployment URLs (api-version)
//   azure-models     – Azure AI Foundry Models inference endpoint
const AnthropicSDK = require('@anthropic-ai/sdk');
const Anthropic = AnthropicSDK.default || AnthropicSDK;
const { toText } = require('./feeds');

// group: shown as <optgroup>; endpoint: default base URL; model: placeholder suggestion only.
const PROVIDERS = [
  { id: 'openai', label: 'OpenAI', group: 'Cloud', kind: 'openai', endpoint: 'https://api.openai.com/v1', model: 'e.g. gpt-4o-mini', key: true },
  { id: 'anthropic', label: 'Anthropic (Claude)', group: 'Cloud', kind: 'anthropic', endpoint: 'https://api.anthropic.com', model: 'claude-opus-5-5', defaultModel: 'claude-opus-5-5', key: true },
  { id: 'gemini', label: 'Google Gemini', group: 'Cloud', kind: 'gemini', endpoint: 'https://generativelanguage.googleapis.com', model: 'e.g. gemini-2.5-flash', key: true },
  { id: 'mistral', label: 'Mistral AI', group: 'Cloud', kind: 'openai', endpoint: 'https://api.mistral.ai/v1', model: 'e.g. mistral-large-latest', key: true },
  { id: 'xai', label: 'xAI (Grok)', group: 'Cloud', kind: 'openai', endpoint: 'https://api.x.ai/v1', model: 'e.g. grok-3-mini', key: true },
  { id: 'deepseek', label: 'DeepSeek', group: 'Cloud', kind: 'openai', endpoint: 'https://api.deepseek.com/v1', model: 'e.g. deepseek-chat', key: true },
  { id: 'cohere', label: 'Cohere', group: 'Cloud', kind: 'openai', endpoint: 'https://api.cohere.ai/compatibility/v1', model: 'e.g. command-a-03-2025', key: true },
  { id: 'perplexity', label: 'Perplexity', group: 'Cloud', kind: 'openai', endpoint: 'https://api.perplexity.ai', model: 'e.g. sonar', key: true, noModelList: true },
  { id: 'groq', label: 'Groq', group: 'Cloud', kind: 'openai', endpoint: 'https://api.groq.com/openai/v1', model: 'e.g. llama-3.3-70b-versatile', key: true },
  { id: 'together', label: 'Together AI', group: 'Cloud', kind: 'openai', endpoint: 'https://api.together.xyz/v1', model: 'e.g. meta-llama/Llama-3.3-70B-Instruct-Turbo', key: true },
  { id: 'openrouter', label: 'OpenRouter (many models)', group: 'Cloud', kind: 'openai', endpoint: 'https://openrouter.ai/api/v1', model: 'e.g. anthropic/claude-opus-5-5', key: true },
  { id: 'azure-openai', label: 'Azure OpenAI / Foundry deployment', group: 'Microsoft Azure', kind: 'azure-deployment', endpoint: '', endpointHint: 'https://<resource>.openai.azure.com', model: 'your deployment name', key: true, apiVersion: '2024-10-21', noModelList: true },
  { id: 'foundry-models', label: 'Azure AI Foundry Models', group: 'Microsoft Azure', kind: 'azure-models', endpoint: '', endpointHint: 'https://<resource>.services.ai.azure.com', model: 'model deployment name', key: true, apiVersion: '2024-05-01-preview', noModelList: true },
  { id: 'openai-v1', label: 'Azure OpenAI (v1 API)', group: 'Microsoft Azure', kind: 'openai', azureV1: true, endpoint: '', endpointHint: 'https://<resource>.openai.azure.com', model: 'your deployment name', key: true },
  { id: 'ollama', label: 'Ollama', group: 'Local / self-hosted', kind: 'openai', endpoint: 'http://localhost:11434/v1', model: 'e.g. llama3.1', key: false, local: true },
  { id: 'lmstudio', label: 'LM Studio', group: 'Local / self-hosted', kind: 'openai', endpoint: 'http://localhost:1234/v1', model: 'loaded model id', key: false, local: true },
  { id: 'custom', label: 'Other OpenAI-compatible (vLLM, LocalAI, llama.cpp, LiteLLM…)', group: 'Local / self-hosted', kind: 'openai', endpoint: 'http://localhost:8000/v1', model: 'model id', key: false, local: true },
  { id: 'nano', label: 'Gemini Nano (on-device)', group: 'On-device', kind: 'nano', endpoint: '', model: 'Gemini Nano', defaultModel: 'Gemini Nano', key: false, local: true, noModelList: true, browserOnly: true },
];
const byId = Object.fromEntries(PROVIDERS.map((p) => [p.id, p]));
const providerOf = (id) => byId[id] || byId.openai;
const providerLabel = (id) => providerOf(id).label;

// Merge the saved per-provider profile with the provider's defaults.
function resolveConfig(aiSettings) {
  const p = providerOf(aiSettings.provider);
  const prof = (aiSettings.profiles || {})[p.id] || {};
  return {
    provider: p.id,
    p,
    endpoint: (prof.endpoint || p.endpoint || '').trim().replace(/\/+$/, ''),
    model: (prof.model || p.defaultModel || '').trim(),
    apiVersion: (prof.apiVersion || p.apiVersion || '').trim(),
    apiKey: (prof.apiKey || '').trim(),
  };
}

function isReady(aiSettings) {
  if (!aiSettings || !aiSettings.enabled) return false;
  const c = resolveConfig(aiSettings);
  if (c.p.browserOnly) return false; // Gemini Nano runs in the browser, not on the server
  return !!(c.endpoint && c.model && (c.apiKey || !c.p.key));
}

function check(cfg) {
  if (cfg.p.kind === 'nano') throw new Error('Gemini Nano runs on-device in the browser. Open the app in a supported Chrome browser or choose another AI provider for server-side tasks.');
  if (!cfg.endpoint) throw new Error(`Enter the ${cfg.p.label} endpoint URL in Settings → AI`);
  if (!cfg.model) throw new Error(`Enter a model name for ${cfg.p.label} in Settings → AI`);
  if (cfg.p.key && !cfg.apiKey) throw new Error(`Enter your ${cfg.p.label} API key in Settings → AI`);
}

async function httpJson(url, { method = 'POST', headers = {}, body, timeoutMs, label }) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url, {
      method,
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
      signal: ctrl.signal,
    });
    const text = await r.text();
    let data = null;
    try { data = JSON.parse(text); } catch {}
    if (!r.ok) {
      const e = data && (data.error || data);
      const msg = (e && (e.message || e.code || (typeof e === 'string' ? e : ''))) || text.slice(0, 300) || r.statusText;
      throw new Error(`${label} request failed (HTTP ${r.status}): ${msg}`);
    }
    return data || {};
  } catch (e) {
    if (e.name === 'AbortError') throw new Error(`${label} request timed out after ${Math.round(timeoutMs / 1000)}s`);
    if (e instanceof TypeError && e.message === 'fetch failed') {
      const why = (e.cause && (e.cause.code || e.cause.message)) || 'network error';
      throw new Error(`Could not reach ${label} at ${new URL(url).origin} (${why}). Is the server running and the URL right?`);
    }
    throw e;
  } finally {
    clearTimeout(t);
  }
}

const splitSystem = (messages) => ({
  system: messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n'),
  rest: messages.filter((m) => m.role !== 'system'),
});

// ---- provider implementations ---------------------------------------------
function openaiBase(cfg) {
  if (cfg.p.azureV1 && !/\/openai\/v1/i.test(cfg.endpoint)) return new URL(cfg.endpoint).origin + '/openai/v1';
  return cfg.endpoint;
}
function openaiHeaders(cfg) {
  if (cfg.p.azureV1) return { 'api-key': cfg.apiKey };
  return cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}` } : {};
}

async function chatOpenAI(cfg, messages, timeoutMs) {
  const base = openaiBase(cfg);
  const url = /\/chat\/completions/i.test(base) ? base : `${base}/chat/completions`;
  const data = await httpJson(url, { headers: openaiHeaders(cfg), body: { model: cfg.model, messages }, timeoutMs, label: cfg.p.label });
  const msg = data.choices && data.choices[0] && data.choices[0].message;
  let text = msg && msg.content;
  if (Array.isArray(text)) text = text.map((p) => p.text || '').join('');
  return { text, model: data.model || cfg.model };
}

async function chatAzure(cfg, messages, timeoutMs) {
  let url, body = { messages };
  if (/\/chat\/completions/i.test(cfg.endpoint)) {
    url = cfg.endpoint;
    if (!/\/deployments\//i.test(url)) body.model = cfg.model;
  } else {
    const origin = new URL(cfg.endpoint).origin;
    const v = encodeURIComponent(cfg.apiVersion);
    if (cfg.p.kind === 'azure-models') {
      url = `${origin}/models/chat/completions?api-version=${v}`;
      body.model = cfg.model;
    } else {
      url = `${origin}/openai/deployments/${encodeURIComponent(cfg.model)}/chat/completions?api-version=${v}`;
    }
  }
  const data = await httpJson(url, { headers: { 'api-key': cfg.apiKey }, body, timeoutMs, label: cfg.p.label });
  const msg = data.choices && data.choices[0] && data.choices[0].message;
  return { text: msg && msg.content, model: data.model || cfg.model };
}

// Claude models that accept the server-side refusal fallback ("default" routes by refusal category).
const CLAUDE_FALLBACK_MODELS = /^claude-(fable-5-[12]|opus-5|opus-5-5|sonnet-5-5)$/;

function anthropicClient(cfg, timeoutMs) {
  const isDefault = /^https:\/\/api\.anthropic\.com$/i.test(cfg.endpoint);
  return new Anthropic({ apiKey: cfg.apiKey, baseURL: isDefault ? undefined : cfg.endpoint, timeout: timeoutMs, maxRetries: 2 });
}

function anthropicError(e) {
  if (e instanceof Anthropic.AuthenticationError) return new Error('Anthropic rejected the API key (401). Check the key in Settings → AI.');
  if (e instanceof Anthropic.PermissionDeniedError) return new Error(`Anthropic: permission denied (403): ${e.message}`);
  if (e instanceof Anthropic.NotFoundError) return new Error(`Anthropic: not found (404). Is the model name right? ${e.message}`);
  if (e instanceof Anthropic.RateLimitError) return new Error('Anthropic rate limit reached (429). Try again shortly.');
  if (e instanceof Anthropic.APIConnectionError) return new Error(`Could not reach Anthropic: ${e.message}`);
  if (e instanceof Anthropic.APIError) return new Error(`Anthropic API error ${e.status || ''}: ${e.message}`);
  return e;
}

async function chatAnthropic(cfg, messages, timeoutMs) {
  const client = anthropicClient(cfg, timeoutMs);
  const { system, rest } = splitSystem(messages);
  const params = { model: cfg.model, max_tokens: 16000, messages: rest };
  if (system) params.system = system;
  let res;
  try {
    res = CLAUDE_FALLBACK_MODELS.test(cfg.model)
      ? await client.beta.messages.create({ ...params, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' })
      : await client.messages.create(params);
  } catch (e) {
    throw anthropicError(e);
  }
  if (res.stop_reason === 'refusal') {
    const cat = res.stop_details && res.stop_details.category;
    throw new Error(`Claude (“${res.model}”) declined this request${cat ? ` (category: ${cat})` : ''}.`);
  }
  const text = (res.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
  return { text, model: res.model || cfg.model }; // res.model reflects a fallback model if one served the turn
}

async function chatGemini(cfg, messages, timeoutMs) {
  const { system, rest } = splitSystem(messages);
  const model = cfg.model.replace(/^models\//, '');
  const body = {
    contents: rest.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
  };
  if (system) body.systemInstruction = { parts: [{ text: system }] };
  const data = await httpJson(`${cfg.endpoint}/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    headers: { 'x-goog-api-key': cfg.apiKey }, body, timeoutMs, label: 'Google Gemini',
  });
  const cand = data.candidates && data.candidates[0];
  if (!cand) {
    const reason = data.promptFeedback && data.promptFeedback.blockReason;
    throw new Error(`Gemini returned no answer${reason ? ` (blocked: ${reason})` : ''}`);
  }
  const text = ((cand.content && cand.content.parts) || []).map((p) => p.text || '').join('');
  if (!text && cand.finishReason) throw new Error(`Gemini stopped without text (finish reason: ${cand.finishReason})`);
  return { text, model: data.modelVersion || model };
}

async function chat(cfg, messages, { timeoutMs } = {}) {
  check(cfg);
  const t = timeoutMs || (cfg.p.local ? 300000 : 150000); // local models can be slow
  let out;
  switch (cfg.p.kind) {
    case 'anthropic': out = await chatAnthropic(cfg, messages, t); break;
    case 'gemini': out = await chatGemini(cfg, messages, t); break;
    case 'nano': throw new Error('Gemini Nano runs on-device in the browser. Open the app in a supported Chrome browser or choose another AI provider for server-side tasks.');
    case 'azure-deployment':
    case 'azure-models': out = await chatAzure(cfg, messages, t); break;
    default: out = await chatOpenAI(cfg, messages, t);
  }
  if (!out.text || !String(out.text).trim()) throw new Error(`${cfg.p.label} returned an empty response`);
  return { text: String(out.text).trim(), model: out.model, provider: cfg.provider, providerLabel: cfg.p.label };
}

async function listModels(cfg) {
  if (cfg.p.kind === 'nano') return ['Gemini Nano'];
  if (cfg.p.noModelList) throw new Error(`${cfg.p.label} doesn't offer a model list here. Type the ${cfg.p.kind.startsWith('azure') ? 'deployment' : 'model'} name.`);
  if (!cfg.endpoint) throw new Error('Enter the endpoint URL first');
  if (cfg.p.key && !cfg.apiKey) throw new Error('Enter and save the API key first');
  if (cfg.p.kind === 'anthropic') {
    const client = anthropicClient(cfg, 30000);
    const ids = [];
    try { for await (const m of client.models.list()) ids.push(m.id); } catch (e) { throw anthropicError(e); }
    return ids;
  }
  if (cfg.p.kind === 'gemini') {
    const data = await httpJson(`${cfg.endpoint}/v1beta/models?pageSize=1000`, { method: 'GET', headers: { 'x-goog-api-key': cfg.apiKey }, timeoutMs: 30000, label: 'Google Gemini' });
    return (data.models || []).filter((m) => (m.supportedGenerationMethods || []).includes('generateContent')).map((m) => m.name.replace(/^models\//, ''));
  }
  const data = await httpJson(`${openaiBase(cfg)}/models`, { method: 'GET', headers: openaiHeaders(cfg), timeoutMs: 30000, label: cfg.p.label });
  return (data.data || data.models || []).map((m) => m.id || m.name).filter(Boolean).sort();
}

// ---- Sarecurity AI features -------------------------------------------------
const ANALYST =
  'You are a senior cyber threat intelligence analyst. You write precise, factual, concise analysis for a security operations team. ' +
  'Only use information in the supplied material; if something is not stated, say "Not stated" or leave the list empty. Never invent CVEs or IOCs.';
const BRIEFING_ANALYST =
  'You are a helpful analyst who writes clear, precise, factual briefings for a professional audience. ' +
  'Only use information in the supplied material; if something is not stated, say "Not stated" or leave it out. Never invent facts, dates, figures, CVEs or indicators.';

function parseJsonLoose(s) {
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try { return JSON.parse(s.slice(start, end + 1)); } catch { return null; }
}

const SEVERITIES = ['Critical', 'High', 'Medium', 'Low', 'Informational'];
const arr = (v, n = 25) => (Array.isArray(v) ? v.map(String).map((s) => s.trim()).filter(Boolean).slice(0, n) : []);
const articleBody = (a, max = 14000) => (toText(a.fullContent) || toText(a.content) || a.summary || '').slice(0, max);
const header = (a) => `Source: ${a.feedTitle || ''}\nTitle: ${a.title}\nPublished: ${a.published}\nLink: ${a.link || ''}`;
const stamp = (r) => ({ model: r.model, provider: r.provider, providerLabel: r.providerLabel });

function analyzeMessages(article, context) {
  const prompt = `Analyse this security news item and respond with ONLY a JSON object, no markdown fences, using exactly these keys:
{
  "summary": "2-4 sentence plain-English summary",
  "severity": "Critical | High | Medium | Low | Informational",
  "category": "e.g. Ransomware, Vulnerability, Data Breach, Phishing, APT, Malware, Policy, Other",
  "threat_actors": [], "cves": [], "affected": ["products, vendors or sectors"],
  "iocs": ["indicators of compromise explicitly mentioned"],
  "recommendations": ["concrete defensive actions"],
  "mentions": { "companies": [], "products": [], "people": [], "places": [] },
  "tags": ["3-6 short lowercase topic tags, e.g. ransomware, healthcare, microsoft"],
  "relevance": "one sentence on why a security team should or should not care"
}

${header(article)}

Content:
${articleBody(article)}${context ? `\n\n${context}` : ''}`;
  return [{ role: 'system', content: ANALYST }, { role: 'user', content: prompt }];
}

function parseAnalyzeResult(text, r) {
  const base = { ...stamp(r), analyzedAt: new Date().toISOString() };
  const j = parseJsonLoose(text);
  if (!j) return { ...base, summary: text, severity: null, raw: true };
  const sev = SEVERITIES.find((s) => s.toLowerCase() === String(j.severity || '').toLowerCase()) || null;
  const m = j.mentions || {};
  return {
    ...base,
    summary: String(j.summary || ''),
    severity: sev,
    category: j.category ? String(j.category) : null,
    threat_actors: arr(j.threat_actors),
    cves: arr(j.cves),
    affected: arr(j.affected),
    iocs: arr(j.iocs, 50),
    recommendations: arr(j.recommendations),
    mentions: { companies: arr(m.companies), products: arr(m.products), people: arr(m.people), places: arr(m.places) },
    tags: arr(j.tags, 8).map((t) => t.toLowerCase().slice(0, 40)),
    relevance: j.relevance ? String(j.relevance) : null,
  };
}

async function analyzeArticle(cfg, article, context) {
  const r = await chat(cfg, analyzeMessages(article, context));
  return parseAnalyzeResult(r.text, r);
}

function askMessages(article, question, context) {
  return [
    { role: 'system', content: ANALYST + ' Answer in concise Markdown.' },
    { role: 'user', content: `${header(article)}\n\nContent:\n${articleBody(article)}${context ? `\n\n${context}` : ''}\n\n---\nQuestion / instruction: ${question}` },
  ];
}

function parseAskResult(text, r) {
  return { answer: text, ...stamp(r) };
}

async function ask(cfg, article, question, context) {
  const r = await chat(cfg, askMessages(article, question, context));
  return parseAskResult(r.text, r);
}

function translateMessages(article, lang) {
  return [
    { role: 'system', content: 'You are a professional translator. Translate faithfully, keep technical terms, CVE IDs, product names and IOCs unchanged. Output Markdown only.' },
    { role: 'user', content: `Translate the following article into ${lang}. Start with the translated title as a "## " heading, then the body as paragraphs.\n\nTitle: ${article.title}\n\n${articleBody(article, 12000)}` },
  ];
}

function parseTranslateResult(text, r) {
  return { markdown: text, ...stamp(r) };
}

async function translate(cfg, article, lang) {
  const r = await chat(cfg, translateMessages(article, lang), { timeoutMs: cfg.p.local ? 600000 : 240000 });
  return parseTranslateResult(r.text, r);
}

function itemList(articles) {
  return articles
    .slice(0, 60)
    .map((a, i) => `${i + 1}. [${a.feedTitle || 'source'}] ${a.title} (${a.published.slice(0, 10)})\n   ${(a.ai && a.ai.summary) || (toText(a.fullContent) || a.summary).slice(0, 400)}${a.note ? `\n   Analyst note: ${a.note.slice(0, 300)}` : ''}`)
    .join('\n');
}

function reportMessages(articles, instructions, system = ANALYST, context = '') {
  const prompt = `${instructions || `Write an intelligence report in Markdown covering the ${articles.length} selected items.
Structure:
## Executive summary  (3-5 bullet points)
## Analysis  (group related items into themes)
## Indicators and vulnerabilities  (CVEs / IOCs only if they appear below)
## Recommended actions  (prioritised, numbered)`}
Reference items by their number in square brackets, e.g. [3]. Be concise; merge duplicate stories.${context ? `\n\n${context}` : ''}

Items:
${itemList(articles)}`;
  return [{ role: 'system', content: system }, { role: 'user', content: prompt }];
}

function parseReportResult(text, r) {
  return { markdown: text, ...stamp(r) };
}

async function report(cfg, articles, instructions, system = ANALYST, context = '') {
  const r = await chat(cfg, reportMessages(articles, instructions, system, context), { timeoutMs: cfg.p.local ? 600000 : 240000 });
  return parseReportResult(r.text, r);
}

// Styles and lengths offered for AI briefings (the Briefing modal and digest briefings).
const BRIEF_STYLES = ['standard', 'executive', 'technical', 'threat', 'actions'];
const BRIEF_LENGTHS = ['concise', 'standard', 'detailed'];
const BRIEF_STYLE_GUIDANCE = {
  executive: 'Write for a busy executive: lead with business impact and the bottom line, and keep technical jargon to a minimum.',
  technical: 'Write for a technical security audience: include technical specifics, affected products, exploitation details, CVEs and IOCs when they appear in the material.',
  threat: 'Focus on threat intelligence: threat actors, campaigns, malware, exploited vulnerabilities, indicators of compromise and affected sectors, when present.',
  actions: 'Put a prioritised Recommended actions section first, then explain the supporting findings.',
};
const BRIEF_LENGTH_GUIDANCE = {
  concise: 'Keep the briefing concise: at most 2-3 bullets per section and only the most important items.',
  detailed: 'Be thorough: give fuller detail and supporting specifics for each important item.',
};

function briefingMessages(articles, scopeLabel, instructions, opts) {
  const own = String(instructions || '').trim().slice(0, 3000);
  const o = opts || {};
  const style = BRIEF_STYLES.includes(o.style) ? o.style : 'standard';
  const length = BRIEF_LENGTHS.includes(o.length) ? o.length : 'standard';
  const guide = [BRIEF_STYLE_GUIDANCE[style], BRIEF_LENGTH_GUIDANCE[length]].filter(Boolean).join(' ');
  const base = own || `Write a briefing in Markdown covering ${articles.length} recent items (${scopeLabel}).
Structure:
## Summary  (3-5 bullet points)
## Key points  (group related items into themes)
## Details  (specific names, figures, dates or identifiers only if they appear below)
## Recommended actions  (prioritised, numbered)`;
  const prompt = guide ? `${base}\n\n${guide}` : base;
  return reportMessages(articles, prompt, BRIEFING_ANALYST, String(o.cveContext || '').trim());
}

async function briefing(cfg, articles, scopeLabel, instructions, opts) {
  const r = await chat(cfg, briefingMessages(articles, scopeLabel, instructions, opts), { timeoutMs: cfg.p.local ? 600000 : 240000 });
  return parseReportResult(r.text, r);
}

const CVE_ANALYST =
  'You are a senior vulnerability and threat intelligence analyst writing triage briefings for a security operations team. ' +
  'Only use the CVE data supplied below; never invent CVE IDs, CVSS scores, vendors, dates, exploit status or affected products. ' +
  'If a detail is not stated, say so or leave it out. Prefer actively exploited (CISA KEV) and ransomware-linked issues.';

function cveItemList(cves) {
  return cves.slice(0, 40).map((c, i) => {
    const bits = [
      `${i + 1}. ${c.id}`,
      c.kevName ? `(${c.kevName})` : '',
      `- Severity: ${c.severity || 'Unknown'}${c.score != null ? ` (CVSS ${c.score})` : ''}`,
      c.kev ? `- CISA KEV${c.kevAdded ? `, added ${c.kevAdded}` : ''}${c.kevDue ? `, remediation due ${c.kevDue}` : ''}${c.ransomware ? ', known ransomware campaign use' : ''}` : '',
      c.kevAction ? `- Required action: ${c.kevAction}` : '',
      (c.kevVendor || c.vendor || c.kevProduct || c.product) ? `- Vendor/product: ${[c.kevVendor || c.vendor, c.kevProduct || c.product].filter(Boolean).join(' ')}` : '',
      (c.affected && c.affected.length) ? `- Affected: ${c.affected.slice(0, 5).join('; ')}` : '',
      (c.cwes && c.cwes.length) ? `- Weakness: ${c.cwes.slice(0, 5).join(', ')}` : '',
      c.published ? `- Date: ${String(c.published).slice(0, 10)}` : '',
    ].filter(Boolean);
    return bits.join(' ') + `\n   ${String(c.description || '').slice(0, 420)}`;
  }).join('\n');
}

function parseJsonAny(s) {
  const text = String(s || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  try { return JSON.parse(text); } catch {}
  const obj = parseJsonLoose(text);
  if (obj) return obj;
  const a = text.indexOf('['), b = text.lastIndexOf(']');
  if (a !== -1 && b > a) { try { return JSON.parse(text.slice(a, b + 1)); } catch {} }
  return null;
}

const INTELLIGENCE_EDITOR =
  'You are a senior cyber threat intelligence editor. You write accurate, specific, headline-style titles that combine related news coverage and alert names. ' +
  'Only use facts in the supplied material; never invent facts, figures, dates, CVEs, products or quotes. Keep headlines neutral and informative.';

// Turn locally grouped story clusters into combined AI headlines/summaries.
// clusters: [{ id, alerts: [name], articles: [{ title, feedTitle, published, summary, severity, alerts }] }]
function intelligenceMessages(clusters) {
  const list = clusters.slice(0, 40).map((c) => {
    const heads = (c.articles || []).slice(0, 8).map((a) => {
      const bits = [
        `[${a.feedTitle || 'source'}] ${a.title || ''}`,
        a.published ? `(${String(a.published).slice(0, 10)})` : '',
        a.severity ? `[severity: ${a.severity}]` : '',
        a.alerts && a.alerts.length ? `[alerts: ${a.alerts.join(', ')}]` : '',
      ].filter(Boolean).join(' ');
      return `   - ${bits}${a.summary ? `\n     ${String(a.summary).slice(0, 300)}` : ''}`;
    }).join('\n');
    return `${c.id}${c.alerts && c.alerts.length ? ` (alerts: ${c.alerts.join(', ')})` : ''}:\n${heads}`;
  }).join('\n\n');
  const prompt = `Below are ${clusters.length} story clusters built from the "All articles" list. Each cluster contains similar articles and the alert names they triggered. For every cluster write ONE combined headline and a short summary.

Return ONLY a JSON object with this exact shape, no markdown fences:
{"stories":[{"id":"<cluster id>","title":"<combined headline>","summary":"<1-2 sentence summary>"}]}

Rules:
- Include every cluster id exactly once, using the id shown before the colon.
- The headline must combine the shared story across all articles in the cluster rather than copying one article title. When alert names are relevant, weave them in naturally (for example, mention that coverage triggered a ransomware alert). Max 110 characters, no quotes or markdown.
- The summary is 1-2 concise factual sentences, max 320 characters, combining what the articles say. Mention alerts only when supported by the alert names given.
- Never invent names, numbers, CVEs, dates or claims. If details conflict or are missing, stay general.

Clusters:
${list}`;
  return [{ role: 'system', content: INTELLIGENCE_EDITOR }, { role: 'user', content: prompt }];
}

function parseIntelligenceResult(text, r) {
  const parsed = parseJsonAny(text);
  const raw = Array.isArray(parsed) ? parsed : (parsed && Array.isArray(parsed.stories) ? parsed.stories : []);
  const stories = raw.map((s) => ({
    id: String(s && s.id != null ? s.id : '').trim(),
    title: String(s && s.title != null ? s.title : '').replace(/\s+/g, ' ').trim().slice(0, 180),
    summary: String(s && s.summary != null ? s.summary : '').replace(/\s+/g, ' ').trim().slice(0, 500),
  })).filter((s) => s.id && s.title);
  return { stories, ...stamp(r) };
}

async function intelligence(cfg, clusters) {
  const r = await chat(cfg, intelligenceMessages(clusters), { timeoutMs: cfg.p.local ? 600000 : 240000 });
  return parseIntelligenceResult(r.text, r);
}

function cveBriefingMessages(cves, instructions, opts) {
  const own = String(instructions || '').trim().slice(0, 3000);
  const o = opts || {};
  const style = BRIEF_STYLES.includes(o.style) ? o.style : 'standard';
  const length = BRIEF_LENGTHS.includes(o.length) ? o.length : 'standard';
  const guide = [BRIEF_STYLE_GUIDANCE[style], BRIEF_LENGTH_GUIDANCE[length]].filter(Boolean).join(' ');
  const base = own || `Write a vulnerability triage briefing in Markdown covering the ${cves.length} CVE entries below.
Structure:
## Executive summary  (3-5 bullet points)
## Highest priority  (ranked; explain why each matters, with CVE IDs)
## Actively exploited in the wild  (CISA KEV and ransomware-linked entries, if any)
## Recommended actions  (prioritised, numbered: patch, mitigate, detect, verify exposure)`;
  const prompt = `${base}${guide ? `\n\n${guide}` : ''}
Reference each entry by its number in square brackets, e.g. [3], and include its CVE ID the first time you mention it. Never invent CVEs, scores, dates or affected products that are not listed.

CVE entries:
${cveItemList(cves)}`;
  return [{ role: 'system', content: CVE_ANALYST }, { role: 'user', content: prompt }];
}

async function cveBriefing(cfg, cves, instructions, opts) {
  const r = await chat(cfg, cveBriefingMessages(cves, instructions, opts), { timeoutMs: cfg.p.local ? 600000 : 240000 });
  return parseReportResult(r.text, r);
}

function testMessages() {
  return [{ role: 'user', content: 'Reply with exactly: OK' }];
}

async function test(cfg) {
  const r = await chat(cfg, testMessages(), { timeoutMs: cfg.p.local ? 120000 : 45000 });
  return { reply: r.text.slice(0, 200), ...stamp(r) };
}

// Public provider list for the settings UI (on-device Gemini Nano is configured separately).
const publicProviders = () => PROVIDERS.filter((p) => !p.browserOnly).map(({ id, label, group, kind, endpoint, endpointHint, model, key, local, apiVersion, noModelList, browserOnly }) =>
  ({ id, label, group, kind, endpoint, endpointHint, model, key, local: !!local, browserOnly: !!browserOnly, apiVersion: apiVersion || null, modelList: !noModelList }));

module.exports = {
  PROVIDERS, publicProviders, providerLabel, resolveConfig, isReady,
  chat, listModels, analyzeArticle, ask, translate, report, briefing, intelligence, cveBriefing, test,
  analyzeMessages, parseAnalyzeResult, askMessages, parseAskResult, translateMessages, parseTranslateResult,
  reportMessages, parseReportResult, briefingMessages, cveBriefingMessages, intelligenceMessages, parseIntelligenceResult,
  testMessages,
  BRIEF_STYLES, BRIEF_LENGTHS,
};
