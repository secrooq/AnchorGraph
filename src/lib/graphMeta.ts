import type { EdgeRelation, InteractionKind, NodeType } from '../types';

export interface NodeTypeStyle {
  label: string;
  short: string;
  stroke: string;
  fillLight: string;
  fillDark: string;
  textClass: string;
  dotClass: string;
}

export const NODE_TYPE_META: Record<NodeType, NodeTypeStyle> = {
  architecture: {
    label: 'Architecture',
    short: 'ARCH',
    stroke: '#2563EB',
    fillLight: '#EFF6FF',
    fillDark: '#1E293B',
    textClass: 'text-blue-700 dark:text-blue-400',
    dotClass: 'bg-blue-600 dark:bg-blue-400',
  },
  decision: {
    label: 'Decision',
    short: 'DEC',
    stroke: '#7C3AED',
    fillLight: '#F5F3FF',
    fillDark: '#231F38',
    textClass: 'text-violet-700 dark:text-violet-400',
    dotClass: 'bg-violet-600 dark:bg-violet-400',
  },
  file: {
    label: 'File',
    short: 'FILE',
    stroke: '#0F766E',
    fillLight: '#F0FDFA',
    fillDark: '#132A2E',
    textClass: 'text-teal-700 dark:text-teal-400',
    dotClass: 'bg-teal-600 dark:bg-teal-400',
  },
  command: {
    label: 'Command',
    short: 'CMD',
    stroke: '#B45309',
    fillLight: '#FFFBEB',
    fillDark: '#2B2214',
    textClass: 'text-amber-700 dark:text-amber-400',
    dotClass: 'bg-amber-600 dark:bg-amber-400',
  },
  bug: {
    label: 'Bug / Pitfall',
    short: 'BUG',
    stroke: '#DC2626',
    fillLight: '#FEF2F2',
    fillDark: '#31191D',
    textClass: 'text-red-700 dark:text-red-400',
    dotClass: 'bg-red-600 dark:bg-red-400',
  },
  agent_run: {
    label: 'Agent Run',
    short: 'RUN',
    stroke: '#475569',
    fillLight: '#F8FAFC',
    fillDark: '#1E293B',
    textClass: 'text-slate-700 dark:text-slate-300',
    dotClass: 'bg-slate-600 dark:bg-slate-400',
  },
};

export const ALL_NODE_TYPES: NodeType[] = [
  'architecture',
  'decision',
  'file',
  'command',
  'bug',
  'agent_run',
];

export const ALL_RELATIONS: EdgeRelation[] = [
  'MODIFIES',
  'DECIDES',
  'DEPENDS_ON',
  'FIXES',
  'CAUSES',
  'EXECUTES',
  'SUPERSEDES',
  'REFERENCES',
];

export const INTERACTION_KIND_LABEL: Record<InteractionKind, string> = {
  agent_result: 'Agent Result',
  command: 'Command',
  decision: 'Decision',
  error: 'Error / Bug',
};

export function formatRelativeTime(iso: string): string {
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return iso;
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 14) return `${diffDay}d ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function formatTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}
