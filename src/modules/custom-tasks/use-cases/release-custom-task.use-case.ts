import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import { CONTROL_TASKS_REPOSITORY } from '../../control-tasks/repositories/control-task-repository.interface';
import type { IControlTasksRepository } from '../../control-tasks/repositories/control-task-repository.interface';
import { TaskOrderService } from '../../tasks/services/task-order.service';
import { generateOrderId } from '../../tasks/utils/generate-order-id';
import { FACTORY_MAPS_REPOSITORY } from '../../factory-maps/repositories/factory-map-repository.interface';
import type { IFactoryMapsRepository } from '../../factory-maps/repositories/factory-map-repository.interface';
import {
  NODE_STATUS_EMPTY,
  NODE_STATUS_FULL,
  RcsStockStatusService,
} from '../../rcs-stock-status/rcs-stock-status.service';
import { WAREHOUSE_LOCATIONS_REPOSITORY } from '../../warehouse-locations/repositories/warehouse-location-repository.interface';
import type { IWarehouseLocationsRepository } from '../../warehouse-locations/repositories/warehouse-location-repository.interface';
import { CUSTOM_TASK_RUNS_REPOSITORY } from '../repositories/custom-task-run-repository.interface';
import type { ICustomTaskRunsRepository } from '../repositories/custom-task-run-repository.interface';
import { checkRouteBins } from './check-route-bins';
import { resolveCustomTask } from './resolve-custom-task';
import { RealtimeService } from '../../realtime/realtime.service';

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

    // One run of a Control Task at a time. Dispatching the same task again
    // while the first is still on the floor would put two orders on the
    // same route, which RCS has no way to tell apart afterwards — and is
    // almost always a double-tap or an operator who could not see that it
    // was already running. Checked before the RCS calls below because it is
    // a single local query.
    const outstanding =
      await this.customTaskRunsRepository.findActiveByControlTaskId(
        preview.controlTaskId,
      );
    if (outstanding) {
      throw new BadRequestException(
        outstanding.waitingForBinAt
          ? `${preview.code} is already waiting for rack ${outstanding.waitingForCode} to be filled (order ${outstanding.orderId}). It will run on its own once the rack is ready, or cancel it to send a different task.`
          : `${preview.code} is already running (order ${outstanding.orderId}). Wait for it to finish, or cancel it on All Tasks > Task Custom, then send again.`,
      );
    }

    // Neither end being ready refuses the send any more. The task is
    // parked instead, and CustomTaskBinWatcherService dispatches it the
    // moment RCS reports the condition met — so the operator sends once and
    // walks away rather than standing at the terminal retrying.
    const routeBins = await checkRouteBins(
      {
        warehouseLocationsRepository: this.warehouseLocationsRepository,
        factoryMapsRepository: this.factoryMapsRepository,
        rcsStockStatusService: this.rcsStockStatusService,
        customTaskRunsRepository: this.customTaskRunsRepository,
      },
      preview.route,
    );

    // What this task will consume, and what each end has to read before it
    // can: a rack at the pickup, a free slot at the drop.
    const pickup = preview.route[0];
    const drop = preview.route[preview.route.length - 1];
    const needsByCode = new Map<string, string>();
    if (pickup) needsByCode.set(pickup, NODE_STATUS_FULL);
    if (drop && drop !== pickup) needsByCode.set(drop, NODE_STATUS_EMPTY);

    // Queue behind anything that asked first.
    //
    // Bins being ready right now is not enough to go: a task parked on one
    // of these nodes has been waiting since before this one was sent, and
    // dispatching over it would hand the rack it has been waiting for to
    // whoever happened to scan last. findWaitingForBin returns oldest
    // first, so the first match is the earliest claim on the node.
    //
    // Matched on the same node AND the same required reading. A task
    // waiting to collect from a node is not competing with one waiting to
    // drop onto it — those two need opposite things, and parking one
    // behind the other would make each wait for the condition the other is
    // trying to clear.
    const aheadInQueue = routeBins.ready
      ? (await this.customTaskRunsRepository.findWaitingForBin()).find(
          (run) =>
            run.waitingForCode != null &&
            run.waitingForStatus != null &&
            needsByCode.get(run.waitingForCode) === run.waitingForStatus,
        )
      : undefined;

    const hold = routeBins.ready
      ? aheadInQueue
        ? {
            code: aheadInQueue.waitingForCode as string,
            needStatus: aheadInQueue.waitingForStatus as string,
            role: (aheadInQueue.waitingForStatus === NODE_STATUS_FULL
              ? 'pickup'
              : 'drop') as 'pickup' | 'drop',
          }
        : null
      : {
          code: routeBins.code,
          needStatus: routeBins.needStatus,
          role: routeBins.role,
        };

    // The code prefixes the usual %Y%m%d%H%M%S order id, so an order coming
    // back from RCS (or a webhook) says at a glance which Control Task it
    // came from, and two Control Tasks released in the same second cannot
    // collide on the same id.
    const orderId = `${preview.code}${generateOrderId()}`;

    if (hold) {
      // Held, not sent. The row is written first and must succeed: unlike a
      // dispatched task, nothing exists anywhere else to fall back on — if
      // this row is lost the task simply never happens, and the operator
      // would be left believing it was queued.
      const run = await this.customTaskRunsRepository.create({
        orderId,
        controlTaskId: preview.controlTaskId,
        code: preview.code,
        name: preview.name,
        taskPath: preview.taskPath,
        modelProcessCode: preview.modelProcessCode,
        operatorId,
        waitingForCode: hold.code,
        waitingForStatus: hold.needStatus,
        fromSystem: preview.fromSystem,
        priority: preview.priority,
      });

      this.realtime.publish('custom-tasks');

      // Tells the warehouse what to go and do about it. Without this the
      // task sits parked and the only person who knows is the operator who
      // sent it — who cannot fix the bin from where they are.
      this.realtime.publishWarehouseNotice({
        kind: hold.role === 'drop' ? 'drop-held' : 'pickup-held',
        requester: preview.groupName,
        nodeCode: hold.code,
        robotName: null,
        orderId,
      });

      return {
        ...preview,
        orderId,
        runId: run.id,
        releasedAt: null,
        queued: true,
        waitingForCode: hold.code,
        // The scan page words its notice differently depending on which
        // end is blocking — "rack not ready" reads wrong for a full drop.
        waitingFor: hold.role,
      };
    }

    await this.taskOrderService.addTask({
      modelProcessCode: preview.modelProcessCode,
      priority: preview.priority,
      fromSystem: preview.fromSystem,
      orderId,
      taskOrderDetail: [{ taskPath: preview.taskPath }],
    });

    // Recorded only after RCS accepts it, so All Tasks > Custom Tasks
    // lists real dispatches rather than attempts that never got through.
    // The Control Task fields are snapshotted because that task can be
    // edited or deleted later, while this row must keep describing what
    // was actually sent.
    // The run id goes back to the caller so the scan page can offer a
    // Cancel button on the card it just created, without sending the
    // operator off to All Tasks > Task Custom to find the row. Null when
    // the row could not be saved — the task is running either way, there
    // is just nothing here to cancel through.
    let runId: string | null = null;
    try {
      const run = await this.customTaskRunsRepository.create({
        orderId,
        controlTaskId: preview.controlTaskId,
        code: preview.code,
        name: preview.name,
        taskPath: preview.taskPath,
        modelProcessCode: preview.modelProcessCode,
        operatorId,
      });
      runId = run.id;
    } catch (error) {
      // The task is already running in RCS by now, so failing the request
      // would tell the operator it did not work and invite a duplicate.
      // Losing the history row is the lesser problem.
      this.logger.error(
        `Custom task ${orderId} was accepted by RCS but its history row could not be saved: ${error}`,
      );
    }

    // The operator who sent it already sees it, but anyone with the
    // history or a dashboard open should too, without waiting for a tick.
    this.realtime.publish('custom-tasks');

    return {
      ...preview,
      orderId,
      runId,
      releasedAt: new Date(),
      queued: false,
      waitingForCode: null,
      waitingFor: null,
    };
  }
}
