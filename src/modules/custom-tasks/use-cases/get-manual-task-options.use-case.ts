import { Inject, Injectable } from '@nestjs/common';
import { CONTROL_TASKS_REPOSITORY } from '../../control-tasks/repositories/control-task-repository.interface';
import type { IControlTasksRepository } from '../../control-tasks/repositories/control-task-repository.interface';
import { MODEL_CODE_PROCESSES_REPOSITORY } from '../../model-code-processes/repositories/model-code-process-repository.interface';
import type { IModelCodeProcessesRepository } from '../../model-code-processes/repositories/model-code-process-repository.interface';
import { ROBOTS_REPOSITORY } from '../../robots/repositories/robot-repository.interface';
import type { IRobotsRepository } from '../../robots/repositories/robot-repository.interface';
import { RobotTelemetryService } from '../../robots/services/robot-telemetry.service';
import { toRobotStatusCategory } from '../../robots/utils/robot-status-category';

// A factory has tens of these, not thousands, and the page shows them all
// in one dropdown — so one page big enough to hold the lot, rather than
// paging a picker.
const ALL = { page: 1, limit: 500 } as const;

/**
 * Everything the Manual Task form needs to be filled in: the legs a route
 * can be built from, the processes it can be run under, and the AMRs free
 * to take it.
 *
 * One endpoint rather than pointing the page at the Control Task, Model
 * Code Process and Robot endpoints it would otherwise need, because those
 * carry the admin permissions. An operator allowed to send a manual task
 * should not have to be allowed to edit the catalogues it is built from.
 */
@Injectable()
export class GetManualTaskOptionsUseCase {
  constructor(
    @Inject(CONTROL_TASKS_REPOSITORY)
    private readonly controlTasksRepository: IControlTasksRepository,
    @Inject(MODEL_CODE_PROCESSES_REPOSITORY)
    private readonly modelCodeProcessesRepository: IModelCodeProcessesRepository,
    @Inject(ROBOTS_REPOSITORY)
    private readonly robotsRepository: IRobotsRepository,
    private readonly robotTelemetryService: RobotTelemetryService,
  ) {}

  async execute() {
    const [routeOptions, processes, robots] = await Promise.all([
      this.controlTasksRepository.findRouteOptions(),
      this.modelCodeProcessesRepository.findAll({
        ...ALL,
        sortBy: 'name',
        sortOrder: 'asc',
      }),
      this.robotsRepository.findAll({
        ...ALL,
        sortBy: 'name',
        sortOrder: 'asc',
      }),
    ]);

    // Live state, not the `state` column: that one is written by the
    // status poller on a timer, and a robot that took a task two seconds
    // ago would still be offered here as free.
    const withTelemetry = await this.robotTelemetryService.mergeByDevice(
      robots.items,
    );

    return {
      production: routeOptions.filter((o) => o.source === 'PRODUCTION'),
      warehouse: routeOptions.filter((o) => o.source === 'WAREHOUSE'),
      // Inactive ones are left out rather than shown disabled: picking one
      // is refused on send anyway, so offering it only wastes the attempt.
      modelCodeProcesses: processes.items
        .filter((process) => process.isActive)
        .map((process) => ({
          id: process.id,
          name: process.name,
          fromSystem: process.fromSystem,
        })),
      /**
       * Only the idle ones.
       *
       * toRobotStatusCategory buckets the free-text state RCS reports:
       * anything in a task is RUNNING, anything charging is CHARGING, and
       * an offline robot is null rather than idle — it is not available,
       * it is simply not being tracked. Offering a busy AMR would be
       * offering a choice RCS has to refuse or queue behind the work it
       * is already doing.
       */
      robots: withTelemetry
        .filter(
          (robot) =>
            robot.isActive && toRobotStatusCategory(robot.state) === 'IDLE',
        )
        .map((robot) => ({
          id: robot.id,
          name: robot.name,
          // What the operator reads on the floor; the device serial RCS
          // wants is resolved on send and never shown.
          status: robot.state,
          battery: robot.battery,
        })),
    };
  }
}
