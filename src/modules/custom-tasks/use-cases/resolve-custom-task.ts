import { BadRequestException, NotFoundException } from '@nestjs/common';
import type {
  ControlTaskWithRelations,
  IControlTasksRepository,
} from '../../control-tasks/repositories/control-task-repository.interface';

// Every RCS task order this app sends uses priority 6 (see
// ReleaseWarehouseCartTaskUseCase) — a Custom Task is no different.
export const DEFAULT_PRIORITY = 6;

export interface CustomTaskPreview {
  /**
   * Null for a Manual Task, which has no registered Control Task behind
   * it — the operator typed the route. Everything downstream treats that
   * as "nothing to guard against a second run of", since there is no task
   * for a second run to be of.
   */
  controlTaskId: string | null;
  code: string;
  name: string;
  /** The line that owns this task — what warehouse notices name as asking. */
  groupName: string | null;
  route: string[];
  taskPath: string;
  /**
   * One entry per taskOrderDetail row RCS is sent.
   *
   * A registered Control Task is one journey and leaves this unset, so it
   * goes as a single row built from taskPath. A Manual Task may be several
   * at once — "double shelf" is two shelves moved under one order — and
   * each pair becomes its own row. `route` stays the flat list of every
   * leg, because the bin rules read its first and last.
   */
  taskPaths?: string[];
  /**
   * Run it on this AMR, by device serial. Unset means RCS chooses, which
   * is what every registered Control Task does — only Manual Task offers
   * the operator a say.
   */
  deviceNum?: string | null;
  modelProcessCode: string;
  fromSystem: string;
  priority: number;
}

/**
 * Turns a scanned code into everything the RCS task order needs, rejecting
 * anything that would be dispatched but then bounced: a retired Control Task,
 * or one whose Model Code Process has since been deactivated. Shared by the
 * lookup (what the operator confirms on screen) and the release (what is
 * actually sent), so the confirmation screen can never show one thing and
 * submit another.
 */
export async function resolveCustomTask(
  repository: IControlTasksRepository,
  code: string,
): Promise<{
  controlTask: ControlTaskWithRelations;
  preview: CustomTaskPreview;
}> {
  const controlTask = await repository.findByCode(code.trim());
  if (!controlTask) {
    throw new NotFoundException(`No Control Task found for "${code.trim()}"`);
  }
  if (!controlTask.isActive) {
    throw new BadRequestException(
      `Control Task "${controlTask.code}" is inactive`,
    );
  }

  const modelCodeProcess = controlTask.modelCodeProcess;
  if (!modelCodeProcess || !modelCodeProcess.isActive) {
    throw new BadRequestException(
      'This Control Task has no active Model Code Process assigned',
    );
  }

  if (controlTask.route.length === 0) {
    throw new BadRequestException('This Control Task has an empty route');
  }

  return {
    controlTask,
    preview: {
      controlTaskId: controlTask.id,
      code: controlTask.code,
      name: controlTask.name,
      groupName: controlTask.groupName,
      route: controlTask.route,
      taskPath: controlTask.route.join(','),
      modelProcessCode: modelCodeProcess.name,
      fromSystem: modelCodeProcess.fromSystem,
      priority: DEFAULT_PRIORITY,
    },
  };
}
