import { Inject, Injectable, Logger } from '@nestjs/common';
import { CONTROL_TASKS_REPOSITORY } from '../../control-tasks/repositories/control-task-repository.interface';
import type { IControlTasksRepository } from '../../control-tasks/repositories/control-task-repository.interface';
import { TaskOrderService } from '../../tasks/services/task-order.service';
import { FACTORY_MAPS_REPOSITORY } from '../../factory-maps/repositories/factory-map-repository.interface';
import type { IFactoryMapsRepository } from '../../factory-maps/repositories/factory-map-repository.interface';
import { RcsStockStatusService } from '../../rcs-stock-status/rcs-stock-status.service';
import { WAREHOUSE_LOCATIONS_REPOSITORY } from '../../warehouse-locations/repositories/warehouse-location-repository.interface';
import type { IWarehouseLocationsRepository } from '../../warehouse-locations/repositories/warehouse-location-repository.interface';
import { CUSTOM_TASK_RUNS_REPOSITORY } from '../repositories/custom-task-run-repository.interface';
import type { ICustomTaskRunsRepository } from '../repositories/custom-task-run-repository.interface';
import { dispatchTask } from './dispatch-task';
import { resolveCustomTask } from './resolve-custom-task';
import { RealtimeService } from '../../realtime/realtime.service';

/**
 * An operator picks one of their registered Control Tasks and sends it.
 *
 * All this does is turn the code into a route; everything after that —
 * the bin check, the queue, the RCS call, the history row — is
 * dispatchTask, which Manual Task uses too.
 */
@Injectable()
export class ReleaseCustomTaskUseCase {
  private readonly logger = new Logger(ReleaseCustomTaskUseCase.name);

  constructor(
    @Inject(CONTROL_TASKS_REPOSITORY)
    private readonly controlTasksRepository: IControlTasksRepository,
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

  async execute(code: string, operatorId: string) {
    const { preview } = await resolveCustomTask(
      this.controlTasksRepository,
      code,
    );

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
      preview,
      operatorId,
    );
  }
}
