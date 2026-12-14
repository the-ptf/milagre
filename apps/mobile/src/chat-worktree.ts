export function starterWorktreeId(worktrees: Record<string, { id: number; path: string }>, projectPath: string | undefined): number | undefined {
  const candidates = Object.values(worktrees);
  return (candidates.find((item) => item.path === projectPath) || candidates[0])?.id;
}

export function resolvedWorktreeId(chatWorktreeId: number | undefined, worktreeParam: string | undefined, starterId: number | undefined): number {
  return chatWorktreeId ?? (worktreeParam ? Number(worktreeParam) : (starterId ?? -1));
}
