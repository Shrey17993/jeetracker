/**
 * Select the next task without inventing a new priority order.
 *
 * The input order is authoritative (normally the order supplied by the
 * website planner). Tasks already due are considered before future-dated
 * tasks, so deferring one item cannot keep it ahead of work due now. If
 * nothing is due, the first future task remains visible as the next item.
 */
export interface ScheduledTask {
  done: boolean;
  dueDate?: string | null;
}

export function selectNextScheduledTask<T extends ScheduledTask>(
  tasks: readonly T[],
  today: string,
): T | null {
  const pending = tasks.filter(task => !task.done);
  return pending.find(task => !task.dueDate || task.dueDate <= today) ?? pending[0] ?? null;
}
