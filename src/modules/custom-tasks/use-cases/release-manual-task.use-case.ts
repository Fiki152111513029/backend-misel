import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import { CONTROL_TASKS_REPOSITORY } from '../../control-tasks/repositories/control-task-repository.interface';
import type { IControlTasksRepository } from '../../control-tasks/repositories/control-task-repository.interface';
import { validateRoute } from '../../control-tasks/use-cases/validate-route';
import { FACTORY_MAPS_REPOSITORY } from '../../factory-maps/repositories/factory-map-repository.interface';
import type { IFactoryMapsRepository } from '../../factory-maps/repositories/factory-map-repository.interface';
import { MODEL_CODE_PROCESSES_REPOSITORY } from '../../model-code-processes/repositories/model-code-process-repository.interface';
import type { IModelCodeProcessesRepository } from '../../model-code-processes/repositories/model-code-process-repository.interface';
import { RcsStockStatusService } from '../../rcs-stock-status/rcs-stock-status.service';
import { ROBOTS_REPOSITORY } from '../../robots/repositories/robot-repository.interface';
import type { IRobotsRepository } from '../../robots/repositories/robot-repository.interface';
import { RealtimeService } from '../../realtime/realtime.service';
import { TaskOrderService } from '../../tasks/services/task-order.service';
import { WAREHOUSE_LOCATIONS_REPOSITORY } from '../../warehouse-locations/repositories/warehouse-location-repository.interface';
import type { IWarehouseLocationsRepository } from '../../warehouse-locations/repositories/warehouse-location-repository.interface';
import { CUSTOM_TASK_RUNS_REPOSITORY } from '../repositories/custom-task-run-repository.interface';
import type { ICustomTaskRunsRepository } from '../repositories/custom-task-run-repository.interface';
import { dispatchTask } from './dispatch-task';
import { MANUAL_CODE } from './manual-task.constants';
import { DEFAULT_PRIORITY } from './resolve-custom-task';

/**
 * Send an AMR along a route the operator built by hand.
 *
 * The counterpart to releasing a registered Control Task: same journey,
 * same rules, but the route comes from the form instead of a row an admin
 * set up beforehand. It exists for the jobs nobody registered — a one-off
 * move, a rack in the wrong place, a trial run of a route before anyone
 * commits it to a Control Task.
 *
 * Deliberately NOT a way around the bin rules. Everything after the route
 * is settled is dispatchTask, the same code the registered path runs, so a
 * hand-built route waits for its drop slot exactly as a registered one
 * does.
 */
@Injectable()
export class ReleaseManualTaskUseCase {
  private readonly logger = new Logger(ReleaseManualTaskUseCase.name);

  constructor(
    @Inject(CONTROL_TASKS_REPOSITORY)
    private readonly controlTasksRepository: IControlTasksRepository,
    @Inject(MODEL_CODE_PROCESSES_REPOSITORY)
    private readonly modelCodeProcessesRepository: IModelCodeProcessesRepository,
    @Inject(ROBOTS_REPOSITORY)
    private readonly robotsRepository: IRobotsRepository,
    @Inject(CUSTOM_TASK_RUNS_REPOSITORY)
    private readonly customTaskRunsRepository: ICustomTaskRunsRepository,
    @Inject(WAREHOUSE_LOCATIONS_REPOSITORY)
    private readonly warehouseLocationsRepository: IWarehouseLocationsRepository,
    @Inject(FACTORY_MAPS_REPOSITORY)
    private readonly factoryMapsRepository: IFactoryMapsRepository,
    private readonly rcsStockStatusService: RcsStockStatusService,
    private readonly taskOrderService: TaskOrderService,
    private readonly realtime: RealtimeService,
  ) {}

  async execute(
    routes: { start: string; end: string }[],
    modelCodeProcessId: string,
    operatorId: string,
    /** Run it on this AMR. Undefined leaves the choice to RCS. */
    robotId?: string,
  ) {
    // Flattened for the check and for the bin rules, which read the first
    // leg as where the first shelf is collected and the last as where the
    // final one is put down. The pairs are kept separately below for the
    // RCS payload.
    //
    // The same check a Control Task's route gets when an admin saves one.
    // Shared on purpose: an unknown code is rejected by RCS either way,
    // and finding that out here names the leg rather than leaving the
    // operator with a bare failure.
    const legs = await validateRoute(
      this.controlTasksRepository,
      routes.flatMap((leg) => [leg.start, leg.end]),
    );

    const modelCodeProcess =
      await this.modelCodeProcessesRepository.findById(modelCodeProcessId);
    if (!modelCodeProcess) {
      throw new BadRequestException('Model Code Process not found');
    }
    if (!modelCodeProcess.isActive) {
      throw new BadRequestException(
        `Model Code Process "${modelCodeProcess.name}" is inactive`,
      );
    }

    // Resolved from our own robot id rather than taken as a device
    // serial from the request: this is the field that tells RCS which
    // machine to move, and it must name one an admin actually registered.
    let deviceNum: string | null = null;
    if (robotId) {
      const robot = await this.robotsRepository.findById(robotId);
      if (!robot || robot.deletedAt) {
        throw new BadRequestException('Robot not found');
      }
      if (!robot.isActive) {
        throw new BadRequestException(`Robot "${robot.name}" is inactive`);
      }
      deviceNum = robot.amrDeviceSerialNo;
    }

    return dispatchTask(
      {
        customTaskRunsRepository: this.customTaskRunsRepository,
        warehouseLocationsRepository: this.warehouseLocationsRepository,
        factoryMapsRepository: this.factoryMapsRepository,
        rcsStockStatusService: this.rcsStockStatusService,
        taskOrderService: this.taskOrderService,
        realtime: this.realtime,
        logger: this.logger,
      },
      {
        // No Control Task behind it, which is the one thing that makes
        // this path differ downstream: nothing to guard against a second
        // run of, because there is no task for a second run to be of.
        controlTaskId: null,
        code: MANUAL_CODE,
        name: 'Manual Task',
        // No line asked for it, so a held-bin notice reads as coming from
        // the warehouse generally rather than naming a line that never
        // requested anything.
        groupName: null,
        route: legs,
        // What the history row and the tables show: the whole journey as
        // one string, however many shelves it moves.
        taskPath: legs.join(','),
        // What RCS is actually sent: one row per shelf.
        taskPaths: routes.map((leg) => `${leg.start.trim()},${leg.end.trim()}`),
        // Null when the operator left the choice to RCS, which is the
        // normal case and the only thing a registered task ever does.
        deviceNum,
        modelProcessCode: modelCodeProcess.name,
        fromSystem: modelCodeProcess.fromSystem,
        priority: DEFAULT_PRIORITY,
      },
      operatorId,
    );
  }
}
