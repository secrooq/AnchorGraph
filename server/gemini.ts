import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type {
  EdgeRelation,
  GraphEdge,
  GraphNode,
  InteractionKind,
  InteractionRecord,
  LlmProviderId,
  LlmProviderStatus,
  NodeType,
  Project,
} from '../src/types.ts';

interface ResolvedProvider {
  provider: LlmProviderId;
  label: string;
  model: string;
  apiKey?: string;
  endpointUrl?: string;
  extraHeaders?: Record<string, string>;
  vertexProject?: string;
  vertexLocation?: string;
}

const SUPPORTED_PROVIDERS: LlmProviderStatus['supportedProviders'] = [
  {
    id: 'gemini',
    label: 'Google Gemini',
    envVars: ['GEMINI_API_KEY'],
    defaultModel: 'gemini-2.5-flash',
  },
  {
    id: 'openai',
    label: 'OpenAI',
    envVars: ['OPENAI_API_KEY'],
    defaultModel: 'gpt-4o-mini',
  },
  {
    id: 'vertex',
    label: 'Google Vertex AI',
    envVars: ['GOOGLE_CLOUD_PROJECT', 'GOOGLE_CLOUD_LOCATION', 'GOOGLE_VERTEX_API_KEY'],
    defaultModel: 'gemini-2.5-flash',
  },
  {
    id: 'bedrock',
    label: 'AWS Bedrock',
    envVars: ['BEDROCK_API_KEY', 'AWS_REGION'],
    defaultModel: 'amazon.nova-lite-v1:0',
  },
  {
    id: 'groq',
    label: 'Groq',
    envVars: ['GROQ_API_KEY'],
    defaultModel: 'llama-3.3-70b-versatile',
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    envVars: ['OPENROUTER_API_KEY'],
    defaultModel: 'openai/gpt-4o-mini',
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    envVars: ['DEEPSEEK_API_KEY'],
    defaultModel: 'deepseek-chat',
  },
  {
    id: 'cloudflare',
    label: 'Cloudflare Workers AI',
    envVars: ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID'],
    defaultModel: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
  },
  {
    id: 'custom',
    label: 'Custom / Local (Ollama, vLLM, LiteLLM)',
    envVars: ['LLM_PROVIDER=custom', 'LLM_BASE_URL', 'LLM_MODEL'],
    defaultModel: 'llama3.1:8b',
  },
];

function cleanEnv(name: string): string {
  const val = (process.env[name] || '').trim();
  if (!val || /^MY_[A-Z0-9_]+$/.test(val)) return '';
  return val;
}

function buildProviderConfig(forced?: LlmProviderId): ResolvedProvider | null {
  const explicit = forced ?? (cleanEnv('LLM_PROVIDER').toLowerCase() as LlmProviderId | '');
  const overrideModel = cleanEnv('LLM_MODEL');

  const tryGemini = (): ResolvedProvider | null => {
    const apiKey = cleanEnv('GEMINI_API_KEY');
    if (!apiKey) return null;
    return {
      provider: 'gemini',
      label: 'Google Gemini',
      model: overrideModel || 'gemini-2.5-flash',
      apiKey,
    };
  };

  const tryVertex = (): ResolvedProvider | null => {
    const project = cleanEnv('GOOGLE_CLOUD_PROJECT');
    const location = cleanEnv('GOOGLE_CLOUD_LOCATION') || 'us-central1';
    const apiKey = cleanEnv('GOOGLE_VERTEX_API_KEY');
    if (!project && !apiKey) return null;
    return {
      provider: 'vertex',
      label: 'Google Vertex AI',
      model: overrideModel || 'gemini-2.5-flash',
      apiKey: apiKey || undefined,
      vertexProject: project || undefined,
      vertexLocation: location,
    };
  };

  const tryOpenAi = (): ResolvedProvider | null => {
    const apiKey = cleanEnv('OPENAI_API_KEY');
    if (!apiKey) return null;
    return {
      provider: 'openai',
      label: 'OpenAI',
      model: overrideModel || 'gpt-4o-mini',
      apiKey,
      endpointUrl: 'https://api.openai.com/v1/chat/completions',
    };
  };

  const tryOpenRouter = (): ResolvedProvider | null => {
    const apiKey = cleanEnv('OPENROUTER_API_KEY');
    if (!apiKey) return null;
    return {
      provider: 'openrouter',
      label: 'OpenRouter',
      model: overrideModel || 'openai/gpt-4o-mini',
      apiKey,
      endpointUrl: 'https://openrouter.ai/api/v1/chat/completions',
      extraHeaders: {
        'HTTP-Referer': cleanEnv('APP_URL') || 'https://github.com/secrooq/AnchorGraph',
        'X-Title': 'AnchorGraph',
      },
    };
  };

  const tryGroq = (): ResolvedProvider | null => {
    const apiKey = cleanEnv('GROQ_API_KEY');
    if (!apiKey) return null;
    return {
      provider: 'groq',
      label: 'Groq',
      model: overrideModel || 'llama-3.3-70b-versatile',
      apiKey,
      endpointUrl: 'https://api.groq.com/openai/v1/chat/completions',
    };
  };

  const tryDeepSeek = (): ResolvedProvider | null => {
    const apiKey = cleanEnv('DEEPSEEK_API_KEY');
    if (!apiKey) return null;
    return {
      provider: 'deepseek',
      label: 'DeepSeek',
      model: overrideModel || 'deepseek-chat',
      apiKey,
      endpointUrl: 'https://api.deepseek.com/chat/completions',
    };
  };

  const tryCloudflare = (): ResolvedProvider | null => {
    const apiKey = cleanEnv('CLOUDFLARE_API_TOKEN');
    const accountId = cleanEnv('CLOUDFLARE_ACCOUNT_ID');
    if (!apiKey || !accountId) return null;
    if (!/^[a-zA-Z0-9_-]{8,64}$/.test(accountId)) return null;
    return {
      provider: 'cloudflare',
      label: 'Cloudflare Workers AI',
      model: overrideModel || '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
      apiKey,
      endpointUrl: `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/v1/chat/completions`,
    };
  };

  const tryBedrock = (): ResolvedProvider | null => {
    const apiKey = cleanEnv('BEDROCK_API_KEY');
    const region = cleanEnv('AWS_REGION') || 'us-east-1';
    if (!apiKey) return null;
    if (!/^[a-z]{2}-[a-z0-9-]+-\d$/.test(region)) return null;
    return {
      provider: 'bedrock',
      label: 'AWS Bedrock',
      model: overrideModel || 'amazon.nova-lite-v1:0',
      apiKey,
      endpointUrl: `https://bedrock-runtime.${region}.amazonaws.com/openai/v1/chat/completions`,
    };
  };

  const tryCustom = (): ResolvedProvider | null => {
    const baseUrl = cleanEnv('LLM_BASE_URL');
    if (!baseUrl) return null;
    try {
      const parsed = new URL(baseUrl);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
      const cleanBase = baseUrl.replace(/\/+$/, '');
      const endpointUrl = cleanBase.endsWith('/chat/completions')
        ? cleanBase
        : `${cleanBase}/chat/completions`;
      return {
        provider: 'custom',
        label: 'Custom OpenAI-Compatible',
        model: overrideModel || 'llama3.1:8b',
        apiKey: cleanEnv('LLM_API_KEY') || undefined,
        endpointUrl,
      };
    } catch {
      return null;
    }
  };

  if (explicit === 'gemini') return tryGemini();
  if (explicit === 'vertex') return tryVertex();
  if (explicit === 'openai') return tryOpenAi();
  if (explicit === 'openrouter') return tryOpenRouter();
  if (explicit === 'groq') return tryGroq();
  if (explicit === 'deepseek') return tryDeepSeek();
  if (explicit === 'cloudflare') return tryCloudflare();
  if (explicit === 'bedrock') return tryBedrock();
  if (explicit === 'custom') return tryCustom();

  // Auto-detect configured provider in priority order
  return (
    tryGemini() ||
    tryOpenAi() ||
    tryOpenRouter() ||
    tryGroq() ||
    tryDeepSeek() ||
    tryCloudflare() ||
    tryBedrock() ||
    tryVertex() ||
    tryCustom()
  );
}

export function getActiveProviderStatus(): LlmProviderStatus {
  const resolved = buildProviderConfig();
  return {
    activeProvider: resolved?.provider ?? 'none',
    activeLabel: resolved?.label ?? 'Deterministic Local SQLite (No LLM Key)',
    activeModel: resolved?.model ?? null,
    configured: Boolean(resolved),
    supportedProviders: SUPPORTED_PROVIDERS,
  };
}

function requireProvider(): ResolvedProvider {
  const resolved = buildProviderConfig();
  if (!resolved) {
    throw new Error(
      'No AI provider key is configured on the server. Set GEMINI_API_KEY, OPENAI_API_KEY, OPENROUTER_API_KEY, GROQ_API_KEY, DEEPSEEK_API_KEY, CLOUDFLARE_API_TOKEN + CLOUDFLARE_ACCOUNT_ID, BEDROCK_API_KEY + AWS_REGION, GOOGLE_CLOUD_PROJECT (Vertex AI), or LLM_BASE_URL in .env. Deterministic graph assembly works without any LLM key.'
    );
  }
  return resolved;
}

function createGoogleGenAiClient(resolved: ResolvedProvider): GoogleGenAI {
  if (resolved.provider === 'vertex') {
    return new GoogleGenAI({
      vertexai: true,
      project: resolved.vertexProject,
      location: resolved.vertexLocation,
      apiKey: resolved.apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return new GoogleGenAI({
    apiKey: resolved.apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function callOpenAiCompatibleChat(params: {
  resolved: ResolvedProvider;
  systemInstruction: string;
  userPrompt: string;
  jsonMode: boolean;
}): Promise<string> {
  const { resolved, systemInstruction, userPrompt, jsonMode } = params;
  if (!resolved.endpointUrl) {
    throw new Error(`Missing endpoint URL for provider ${resolved.provider}.`);
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(resolved.extraHeaders ?? {}),
  };
  if (resolved.apiKey) {
    headers.Authorization = `Bearer ${resolved.apiKey}`;
  }

  const body: Record<string, unknown> = {
    model: resolved.model,
    temperature: 0.1,
    messages: [
      { role: 'system', content: systemInstruction },
      { role: 'user', content: userPrompt },
    ],
  };

  if (jsonMode && resolved.provider !== 'bedrock') {
    body.response_format = { type: 'json_object' };
  }

  const res = await fetch(resolved.endpointUrl, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });

  const payload = (await res.json().catch(() => ({}))) as {
    error?: { message?: string } | string;
    choices?: Array<{ message?: { content?: string } }>;
  };

  if (!res.ok) {
    const errMsg =
      typeof payload.error === 'string'
        ? payload.error
        : payload.error?.message || `${resolved.label} returned HTTP ${res.status}`;
    throw new Error(`${resolved.label} error: ${errMsg}`);
  }

  return (payload.choices?.[0]?.message?.content ?? '').trim();
}

function stripJsonCodeFences(raw: string): string {
  const trimmed = raw.trim();
  const match = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return match ? match[1].trim() : trimmed;
}

export interface ExtractedGraphDelta {
  summary: string;
  matchedExistingNodeIds: string[];
  newNodes: Array<{
    tempId: string;
    type: NodeType;
    label: string;
    summary: string;
    details: string;
    filePath: string | null;
    pinned: boolean;
  }>;
  edges: Array<{
    sourceRef: string;
    targetRef: string;
    relation: EdgeRelation;
    rationale: string;
  }>;
  supersedes: Array<{
    oldNodeId: string;
    replacementRef: string;
    reason: string;
  }>;
  extractionTokensUsed: number;
  providerLabel: string;
}

function estimateHeuristicTokens(text: string): number {
  const clean = (text || '').trim();
  if (!clean) return 0;
  return Math.max(1, Math.ceil(clean.length / 4));
}

export async function extractInteractionGraph(
  input: {
    agentName: string;
    userId: string;
    sessionId: string;
    kind: InteractionKind;
    commandOrPrompt: string;
    rawOutput: string;
  },
  existingNodes: GraphNode[]
): Promise<ExtractedGraphDelta> {
  const resolved = requireProvider();

  const currentCatalog = existingNodes
    .filter((n) => n.status === 'current')
    .slice(0, 80)
    .map((n) => ({
      id: n.id,
      type: n.type,
      label: n.label,
      summary: n.summary,
      filePath: n.filePath,
      userId: n.userId,
    }));

  const systemInstruction =
    'You are a single-pass memory compiler for AI agents. Extract compact memories, link entities, and identify outdated facts that should be superseded so memory stays fresh. Return valid JSON only.';

  const prompt = `In a single pass, turn this interaction into compact, current memories for a knowledge graph.

Currently Active Project Memories (reuse existing IDs when referencing the same entity, and flag any outdated/contradicted node in "supersedes"):
${JSON.stringify(currentCatalog, null, 2)}

New Interaction:
- User Identity: ${input.userId}
- Agent / Tool: ${input.agentName}
- Session ID: ${input.sessionId}
- Kind: ${input.kind}
- Command or Prompt:
${input.commandOrPrompt}
- Confirmed Outcome / Output:
${input.rawOutput}

Instructions:
1. Write a compact 1-2 sentence factual "summary" of what was decided, changed, or verified.
2. List any existing active node IDs directly referenced or updated in "matchedExistingNodeIds".
3. Propose only genuinely NEW compact memories in "newNodes" (1 to 4 high-signal nodes). Set "pinned": true ONLY for durable invariants or critical pitfalls.
4. Detect stale facts! If this interaction replaces, migrates away from, fixes, or contradicts an existing active node, add an entry in "supersedes" with "oldNodeId", "replacementRef" (new tempId or existing node ID), and "reason". Leave "supersedes" empty if nothing was replaced.
5. Propose directed "edges" connecting existing node IDs or new tempIds using: MODIFIES, DECIDES, DEPENDS_ON, FIXES, CAUSES, EXECUTES, SUPERSEDES, REFERENCES.
6. Stay strictly grounded in the input. Never invent files or outcomes not present.

Return strict JSON matching this shape:
{
  "summary": "string",
  "matchedExistingNodeIds": ["node_id"],
  "newNodes": [{ "tempId": "new_1", "type": "architecture|decision|file|command|bug|agent_run", "label": "string", "summary": "string", "details": "string", "filePath": "", "pinned": false }],
  "edges": [{ "sourceRef": "new_1", "targetRef": "node_id", "relation": "REFERENCES", "rationale": "string" }],
  "supersedes": [{ "oldNodeId": "node_id", "replacementRef": "new_1", "reason": "string" }]
}`;

  let rawText = '{}';

  if (resolved.provider === 'gemini' || resolved.provider === 'vertex') {
    const ai = createGoogleGenAiClient(resolved);
    const response = await ai.models.generateContent({
      model: resolved.model,
      contents: prompt,
      config: {
        systemInstruction,
        ...(resolved.provider === 'gemini' && resolved.model.startsWith('gemini-3')
          ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
          : {}),
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            summary: {
              type: Type.STRING,
              description: 'Concise 1-2 sentence factual summary of the interaction and confirmed outcome.',
            },
            matchedExistingNodeIds: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: 'Existing node IDs referenced by this interaction.',
            },
            newNodes: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  tempId: { type: Type.STRING },
                  type: { type: Type.STRING },
                  label: { type: Type.STRING },
                  summary: { type: Type.STRING },
                  details: { type: Type.STRING },
                  filePath: { type: Type.STRING },
                  pinned: { type: Type.BOOLEAN },
                },
                required: ['tempId', 'type', 'label', 'summary', 'details', 'filePath', 'pinned'],
              },
            },
            edges: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  sourceRef: { type: Type.STRING },
                  targetRef: { type: Type.STRING },
                  relation: { type: Type.STRING },
                  rationale: { type: Type.STRING },
                },
                required: ['sourceRef', 'targetRef', 'relation', 'rationale'],
              },
            },
            supersedes: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  oldNodeId: { type: Type.STRING },
                  replacementRef: { type: Type.STRING },
                  reason: { type: Type.STRING },
                },
                required: ['oldNodeId', 'replacementRef', 'reason'],
              },
            },
          },
          required: ['summary', 'matchedExistingNodeIds', 'newNodes', 'edges', 'supersedes'],
        },
      },
    });
    rawText = (response.text ?? '{}').trim();
  } else {
    rawText = await callOpenAiCompatibleChat({
      resolved,
      systemInstruction,
      userPrompt: prompt,
      jsonMode: true,
    });
  }

  const parsed = JSON.parse(stripJsonCodeFences(rawText)) as {
    summary?: string;
    matchedExistingNodeIds?: string[];
    newNodes?: Array<{
      tempId: string;
      type: string;
      label: string;
      summary: string;
      details: string;
      filePath?: string;
      pinned?: boolean;
    }>;
    edges?: Array<{
      sourceRef: string;
      targetRef: string;
      relation: string;
      rationale: string;
    }>;
    supersedes?: Array<{
      oldNodeId: string;
      replacementRef: string;
      reason: string;
    }>;
  };

  const extractionTokensUsed =
    estimateHeuristicTokens(systemInstruction) +
    estimateHeuristicTokens(prompt) +
    estimateHeuristicTokens(rawText);

  return {
    summary: parsed.summary || 'Indexed interaction into project memory graph.',
    matchedExistingNodeIds: Array.isArray(parsed.matchedExistingNodeIds)
      ? parsed.matchedExistingNodeIds
      : [],
    newNodes: (parsed.newNodes ?? []).slice(0, 5).map((n, idx) => ({
      tempId: n.tempId || `new_${idx + 1}`,
      type: n.type as NodeType,
      label: n.label || 'Untitled Node',
      summary: n.summary || '',
      details: n.details || '',
      filePath: n.filePath && n.filePath.trim().length > 0 ? n.filePath.trim() : null,
      // AI-extracted facts require human approval before becoming pinned invariants
      pinned: Boolean(n.pinned),
    })),
    edges: (parsed.edges ?? []).slice(0, 12).map((e) => ({
      sourceRef: e.sourceRef,
      targetRef: e.targetRef,
      relation: e.relation as EdgeRelation,
      rationale: e.rationale || '',
    })),
    supersedes: (parsed.supersedes ?? []).slice(0, 6).map((s) => ({
      oldNodeId: s.oldNodeId,
      replacementRef: s.replacementRef,
      reason: s.reason || 'Superseded by newer verified decision',
    })),
    extractionTokensUsed,
    providerLabel: `${resolved.label} (${resolved.model})`,
  };
}

export async function synthesizeOnboardingBrief(params: {
  project: Project;
  nodes: GraphNode[];
  edges: GraphEdge[];
  interactions: InteractionRecord[];
  targetAgent: string;
  userId: string;
  focusArea: string;
}): Promise<{ markdown: string; referencedNodeIds: string[] }> {
  const resolved = requireProvider();

  const activeNodes = params.nodes.filter((n) => n.status === 'current');
  const activeIds = new Set(activeNodes.map((n) => n.id));
  const activeEdges = params.edges.filter(
    (e) => activeIds.has(e.sourceId) && activeIds.has(e.targetId)
  );

  const graphContext = {
    project: {
      name: params.project.name,
      repo: params.project.repoSlug,
      domain: params.project.domain,
      description: params.project.description,
      userScope: params.userId,
    },
    pinnedInvariants: activeNodes
      .filter((n) => n.pinned)
      .map((n) => ({
        id: n.id,
        type: n.type,
        userId: n.userId,
        label: n.label,
        filePath: n.filePath,
        summary: n.summary,
        details: n.details,
      })),
    otherCurrentNodes: activeNodes
      .filter((n) => !n.pinned)
      .slice(0, 40)
      .map((n) => ({
        id: n.id,
        type: n.type,
        userId: n.userId,
        label: n.label,
        filePath: n.filePath,
        summary: n.summary,
        agentSource: n.agentSource,
      })),
    relationships: activeEdges.slice(0, 50).map((e) => ({
      source: e.sourceId,
      relation: e.relation,
      target: e.targetId,
      rationale: e.rationale,
    })),
    recentInteractions: params.interactions.slice(0, 8).map((i) => ({
      agent: i.agentName,
      userId: i.userId,
      kind: i.kind,
      summary: i.summary,
      timestamp: i.createdAt,
    })),
  };

  const systemInstruction =
    'You synthesize compact, zero-hallucination architectural and domain handoff briefs strictly from current, identity-scoped knowledge graph facts.';

  const prompt = `Generate a compact, token-efficient onboarding brief for an incoming AI agent.

Target Agent: ${params.targetAgent}
Identity Scope: ${params.userId}
Focus Area: ${params.focusArea || 'Current workspace invariants and active state'}

Verified Current Memory Graph (superseded facts already excluded):
${JSON.stringify(graphContext, null, 2)}

Format Requirements:
- Keep it crisp and token-efficient so it drops directly into ${params.targetAgent} without bloating context.
- Sections:
  1. Active Context Summary (2 sentences max)
  2. Non-Negotiable Invariants (bullets citing [node_id] and exact file paths/records)
  3. Key Modules & Dependencies (from graph edges)
  4. Known Pitfalls to Avoid
  5. Latest Verified Handoff State
- Cite exact [node_id]s. Never include superseded facts or fabricate files.`;

  let markdown = '';

  if (resolved.provider === 'gemini' || resolved.provider === 'vertex') {
    const ai = createGoogleGenAiClient(resolved);
    const response = await ai.models.generateContent({
      model: resolved.model,
      contents: prompt,
      config: {
        systemInstruction,
        ...(resolved.provider === 'gemini' && resolved.model.startsWith('gemini-3')
          ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
          : {}),
      },
    });
    markdown = (response.text ?? '').trim();
  } else {
    markdown = await callOpenAiCompatibleChat({
      resolved,
      systemInstruction,
      userPrompt: prompt,
      jsonMode: false,
    });
  }

  const cited = Array.from(
    new Set((markdown.match(/node_[a-zA-Z0-9_]+/g) ?? []).filter((id) => activeIds.has(id)))
  );

  return { markdown, referencedNodeIds: cited };
}

export async function answerFromAssembledContext(params: {
  project: Project;
  query: string;
  promptPacket: string;
  allowedNodeIds?: string[];
}): Promise<{ answer: string; citedNodeIds: string[] }> {
  const resolved = requireProvider();

  const systemInstruction =
    'You answer questions strictly from a compact, token-budgeted memory packet. Every factual claim MUST cite its exact [node_id] from the packet. Never hallucinate or invent unrecorded facts.';

  const userPrompt = `User / Agent Request: "${params.query}"

Assembled Token-Budgeted Memory Packet (ONLY current, identity-scoped facts):
${params.promptPacket}

Answer concisely and factually using ONLY the assembled packet above. Cite specific [node_id]s inline for every claim. If the assembled memory packet does not contain an answer, explicitly state what is missing rather than guessing.`;

  let answer = '';
  if (resolved.provider === 'gemini' || resolved.provider === 'vertex') {
    const ai = createGoogleGenAiClient(resolved);
    const response = await ai.models.generateContent({
      model: resolved.model,
      contents: userPrompt,
      config: {
        systemInstruction,
        ...(resolved.provider === 'gemini' && resolved.model.startsWith('gemini-3')
          ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
          : {}),
      },
    });
    answer = (response.text ?? '').trim();
  } else {
    answer = await callOpenAiCompatibleChat({
      resolved,
      systemInstruction,
      userPrompt,
      jsonMode: false,
    });
  }

  const allowedSet = new Set(params.allowedNodeIds ?? []);
  const rawMatches = answer.match(/node_[a-zA-Z0-9_]+/g) ?? [];
  const citedNodeIds = Array.from(
    new Set(allowedSet.size > 0 ? rawMatches.filter((id) => allowedSet.has(id)) : rawMatches)
  );

  return { answer, citedNodeIds };
}
