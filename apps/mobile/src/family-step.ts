type Target = { projectPath: string; hostId?: string; id: string };
type RouteLike = { name: string; params?: object };
export type StackLike = { index: number; routes: readonly RouteLike[] };

export function familyStep(stack: StackLike | undefined, target: Target): "back" | "push" {
  const previous = stack && stack.index > 0 ? stack.routes[stack.index - 1] : undefined;
  const params = previous?.params as Partial<Target> | undefined;
  return previous?.name === "chat" && params?.id === target.id && params.projectPath === target.projectPath ? "back" : "push";
}
