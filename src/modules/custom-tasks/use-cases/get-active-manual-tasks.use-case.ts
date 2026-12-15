import { Inject, Injectable } from '@nestjs/common';
import { CUSTOM_TASK_RUNS_REPOSITORY } from '../repositories/custom-task-run-repository.interface';
import type { ICustomTaskRunsRepository } from '../repositories/custom-task-run-repository.interface';

/**
 * Manual Tasks still running — the table under the form.
 *
 * Not paginated and not filtered: there are only ever a handful on the
 * floor at once, and a page whose whole job is watching them should not
 * hide any behind a second page.
 */
@Injectable()
export class GetActiveManualTasksUseCase {
  constructor(
    @Inject(CUSTOM_TASK_RUNS_REPOSITORY)
    private readonly customTaskRunsRepository: ICustomTaskRunsRepository,
  ) {}

  async execute() {
    const runs = await this.customTaskRunsRepository.findActiveManual();
    return runs.map((run) => ({
      id: run.id,
      orderId: run.orderId,
      taskPath: run.taskPath,
      status: run.status,
      // Null until RCS assigns one. The page greys out everything that
      // acts on a robot while this is null — there is nothing to pause.
      robot: run.robot,
      // Set while the run is parked waiting for a bin. It has not reached
      // RCS at all in that state, which is why the table says "Waiting"
      // rather than showing it as running.
      waitingForBinAt: run.waitingForBinAt,
      waitingForCode: run.waitingForCode,
      createdAt: run.createdAt,
    }));
  }
}
