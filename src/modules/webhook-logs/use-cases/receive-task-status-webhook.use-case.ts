import { Inject, Injectable, Logger } from '@nestjs/common';
import { TaskStatus, WarehouseBinContent } from '@prisma/client';
import { WEBHOOK_LOGS_REPOSITORY } from '../repositories/webhook-log-repository.interface';
import type { IWebhookLogsRepository } from '../repositories/webhook-log-repository.interface';
import { TaskOrderService } from '../../tasks/services/task-order.service';
import { RealtimeService } from '../../realtime/realtime.service';
import {
  NODE_STATUS_EMPTY,
  RcsStockStatusService,
} from '../../rcs-stock-status/rcs-stock-status.service';
import { WAREHOUSE_LOCATIONS_REPOSITORY } from '../../warehouse-locations/repositories/warehouse-location-repository.interface';
import type { IWarehouseLocationsRepository } from '../../warehouse-locations/repositories/warehouse-location-repository.interface';

// RCS's own OrderStatus codes (see docs/apiwebhook.md and the Mainline
// status mapping) — 8 is the only success code, 3/5/7 are terminal
// failures, everything else (6/9/10/20/21/22/23, or anything we don't
// recognize yet) is treated as still in progress.
const RCS_COMPLETED_CODE = '8';
const RCS_FAILED_CODES = ['3', '5', '7'];

// 21 = Picked: the moment the rack leaves the node it was collected from.
// Not 20 (Picking, still lifting) and not 22/23, which are about putting
// it down somewhere else.
const RCS_PICKED_CODE = '21';

// 23 = Placed: the rack is down at its destination. The counterpart of
// Picked — one empties the node it left, the other fills the one it reached.
const RCS_PLACED_CODE = '23';

// 25 is the status an order reports once it has parked at a Trolley
// Task's transit stop and is waiting to be told to carry on. It is the
// signal the transit wait starts from — not the dispatch, which may be
// minutes earlier.
//
// Not in normalizeStatus's lists above, so it normalizes to IN_PROGRESS,
// which is right: a parked order is still running.
//
// Carried in the webhook rather than polled for: RCS tells us the moment
// it happens, so nothing has to go asking where the robot is.
const RCS_TRANSIT_WAITING_CODE = '25';

function normalizeStatus(rawStatus: string): TaskStatus {
  if (rawStatus === TaskStatus.COMPLETED || rawStatus === RCS_COMPLETED_CODE) {
    return TaskStatus.COMPLETED;
  }
  if (rawStatus === TaskStatus.FAILED || RCS_FAILED_CODES.includes(rawStatus)) {
    return TaskStatus.FAILED;
  }
  if (rawStatus === TaskStatus.PENDING) {
    return TaskStatus.PENDING;
  }
  return TaskStatus.IN_PROGRESS;
}

@Injectable()
export class ReceiveTaskStatusWebhookUseCase {
  private readonly logger = new Logger(ReceiveTaskStatusWebhookUseCase.name);

  constructor(
    @Inject(WEBHOOK_LOGS_REPOSITORY)
    private readonly webhookLogsRepository: IWebhookLogsRepository,
    private readonly taskOrderService: TaskOrderService,
    private readonly realtime: RealtimeService,
    private readonly rcsStockStatusService: RcsStockStatusService,
    @Inject(WAREHOUSE_LOCATIONS_REPOSITORY)
    private readonly warehouseLocationsRepository: IWarehouseLocationsRepository,
  ) {}

  /**
   * Marks a Custom Task's pickup node empty once the AGV has lifted its
   * rack off it.
   *
   * RCS does not clear the node by itself, so without this the slot stays
   * recorded as full long after the rack has gone — which then blocks the
   * next task that wants to drop there, and makes Checking Area disagree
   * with the floor.
   *
   * Only the first leg, and only when it is a Warehouse Location: those
   * are the nodes whose occupancy is tracked at all.
   */
  /** Active Warehouse Location codes — which nodes are tracked at all. */
  private async warehouseCodes(): Promise<Set<string>> {
    const { items } = await this.warehouseLocationsRepository.findAll({
      page: 1,
      limit: 1000,
      sortBy: 'name',
      sortOrder: 'asc',
    });
    return new Set(
      items
        .filter((location) => location.isActive && !location.deletedAt)
        .map((location) => location.iRaypleLocationCode),
    );
  }

  /**
   * Tells the warehouse an AMR is on its way, and what for.
   *
   * Sent from here rather than at dispatch because this is the first point
   * the robot is known — RCS assigns one itself, after accepting the order.
   * It fires on every update for the task; the page ignores repeats of a
   * notice it has already shown, which keeps any "already told them" state
   * out of the database.
   */
  private async notifyWarehouseRunning(orderId: string): Promise<void> {
    const context =
      await this.webhookLogsRepository.findCustomTaskRunNoticeContext(orderId);
    if (!context?.robotName) return;

    const route = context.taskPath.split(',').map((leg) => leg.trim());
    const pickup = route[0];
    const drop = route[route.length - 1];
    const codes = await this.warehouseCodes();

    // Collecting from the warehouse is the more urgent errand, so it wins
    // when a route both starts and ends there.
    const kind = codes.has(pickup)
      ? ('pickup-running' as const)
      : codes.has(drop)
        ? ('drop-running' as const)
        : null;
    if (!kind) return;

    this.realtime.publishWarehouseNotice({
      kind,
      requester: context.requester,
      nodeCode: kind === 'pickup-running' ? pickup : drop,
      robotName: context.robotName,
      orderId,
    });
  }

  /**
   * Marks a Custom Task's drop node full once the AMR has set its rack
   * down there, and tells the warehouse the goods have arrived.
   *
   * Deliberately does not touch RCS. Finished goods are ours to track:
   * RCS only knows "empty" and "an empty rack is here to collect", and the
   * node is already sitting at the first of those — the drop guard will
   * not release a task onto a node RCS reports as anything else. Every
   * value we could send would therefore either be a no-op or a lie that
   * offers the finished goods up to the next AMR wanting an empty rack.
   * What is standing there is recorded on our own row instead, and the
   * drop guard reads that row.
   */
  /**
   * Which node of the route a given step actually happened at.
   *
   * The webhook itself carries no location at all — only orderId, status,
   * deviceCode and subTaskSeq — so the step number has to be turned into
   * a node by asking RCS for the order's own progress, which reports
   * qrContent per subTaskSeq.
   *
   * Returns null when RCS cannot say, which every caller must treat as "I
   * do not know where this happened" rather than guessing a node.
   */
  private async resolveNodeAtStep(
    orderId: string,
    subTaskSeq: string | undefined,
  ): Promise<string | null> {
    if (!subTaskSeq) return null;
    const step = Number(subTaskSeq);
    if (!Number.isFinite(step)) return null;

    try {
      const progress = await this.taskOrderService.getTaskOrderStatus(orderId);
      return progress.find((row) => row.subTaskSeq === step)?.qrContent ?? null;
    } catch {
      // RCS unreachable or answering something unexpected. The callers
      // fall back to doing nothing now and reconciling on COMPLETED.
      return null;
    }
  }

  /**
   * Records finished goods on the node an AMR has just put a rack down on.
   *
   * The node comes from the step RCS reported, NOT from the last leg of
   * the route. Taking the last leg was the bug behind "Finish Good Ready
   * appears while the AMR is still driving": a route with more than two
   * legs reports Placed at its intermediate stops too, and every one of
   * those was being recorded against the final node — which both lit up
   * the destination early and left the node actually holding the rack
   * unchanged.
   *
   * Does nothing when the node is not a tracked Warehouse Location: a
   * placement at a production point is not stock anyone checks.
   */
  private async markFinishGoodAt(
    orderId: string,
    code: string,
    context: { requester: string | null; robotName: string | null },
  ): Promise<void> {
    const location =
      await this.warehouseLocationsRepository.findActiveByLocationCode(code);
    if (!location) return;

    // Already recorded, so this is a repeat delivery of the same event or
    // the COMPLETED reconciliation finding nothing left to do. Returning
    // here is what stops the floor being notified twice for one rack.
    if (location.binContent === WarehouseBinContent.FINISH_GOOD) return;

    await this.warehouseLocationsRepository.update(location.id, {
      binContent: WarehouseBinContent.FINISH_GOOD,
      // A rack is standing here again, so the "just emptied" stamp is over
      // whether or not the task that set it has finished.
      pickedEmptyAt: null,
    });

    // RCS is told 0, not left alone.
    //
    // It has no value meaning "finished goods" — 2 means "an empty rack
    // is standing here, come and collect it", which is the one thing that
    // must not be said about a node holding finished goods, and leaving
    // the old reading in place says exactly that whenever the node was 2
    // before. 0 is the honest answer in RCS's own vocabulary: there is no
    // empty rack to be had here. Which of the two zero states this is --
    // finished goods or genuinely bare — is what our own binContent flag
    // above is for.
    //
    // Fire-and-forget: updateStockStatus swallows its own errors, and a
    // webhook that fails here would be retried by RCS for a correction
    // that is already recorded on our side.
    void this.rcsStockStatusService.updateStockStatus(code, NODE_STATUS_EMPTY);

    this.realtime.publish('stock');

    this.realtime.publishWarehouseNotice({
      kind: 'drop-done',
      requester: context.requester,
      nodeCode: code,
      robotName: context.robotName,
      orderId,
    });
  }

  private async fillDropNode(
    orderId: string,
    subTaskSeq: string | undefined,
  ): Promise<void> {
    const context =
      await this.webhookLogsRepository.findCustomTaskRunNoticeContext(orderId);
    if (!context) return;

    const placed = await this.resolveNodeAtStep(orderId, subTaskSeq);
    // Deliberately no fallback to the last leg. Guessing is what announced
    // an arrival that had not happened; if RCS cannot say where the rack
    // went, the COMPLETED pass below settles it once the trip is really
    // over.
    if (!placed) {
      this.logger.warn(
        `Custom task ${orderId} reported Placed at step ${subTaskSeq ?? '?'}, but RCS did not say which node — waiting for the task to complete before recording it`,
      );
      return;
    }

    await this.markFinishGoodAt(orderId, placed, context);
  }

  /**
   * Last word on where the load ended up, run when the task completes.
   *
   * Two things make this necessary. A Placed event can be missed entirely
   * (RCS retries, a backend restart, a dropped delivery), and one can
   * arrive without RCS being able to resolve its step. Either way the
   * floor would be left looking at a node that never changed. By the time
   * the order is COMPLETED the final leg is where the load is, so it is
   * safe to record it without asking anyone.
   *
   * markFinishGoodAt returns early when the node already carries the flag,
   * so the normal path — Placed resolved correctly minutes ago — costs
   * one read and notifies nobody a second time.
   */
  private async fillFinalDropNode(orderId: string): Promise<void> {
    const context =
      await this.webhookLogsRepository.findCustomTaskRunNoticeContext(orderId);
    if (!context) return;

    const route = context.taskPath.split(',').map((leg) => leg.trim());
    const drop = route[route.length - 1];
    if (!drop) return;

    await this.markFinishGoodAt(orderId, drop, context);
  }

  private async clearPickupNode(
    orderId: string,
    subTaskSeq: string | undefined,
  ): Promise<void> {
    const taskPath =
      await this.webhookLogsRepository.findCustomTaskRunTaskPathByOrderId(
        orderId,
      );
    if (!taskPath) return;

    // The step RCS reported, when it can tell us. A route with more than
    // two legs can lift a rack somewhere other than its first node, and
    // clearing the first node for all of them left the node actually
    // emptied still reading as occupied.
    //
    // Unlike the drop side this one does fall back to the first leg: the
    // overwhelming majority of Picked events are the collection at the
    // start of the route, and clearing a node whose rack has gone is the
    // safe direction to be wrong in — it frees a slot rather than
    // announcing an arrival that has not happened.
    const resolved = await this.resolveNodeAtStep(orderId, subTaskSeq);
    const pickup = resolved ?? taskPath.split(',')[0]?.trim();
    if (!pickup) return;
    await this.recordRackLifted(pickup);
  }

  /**
   * Drops whatever we had recorded as standing on a node an AMR has just
   * collected from.
   *
   * Reached from every task type, not only Custom Tasks. The finished-goods
   * flag is ours alone — RCS has no value for it — so if the rack is taken
   * away by a Trolley Task, a Warehouse Cart Task or by hand, nothing
   * clears it and the node stays blocked for every later drop while the
   * floor can plainly see it is free. The only ways out used to be another
   * Custom Task collecting from the same node, or someone pressing a button
   * on Checking Area.
   */
  private async recordRackLifted(pickup: string): Promise<void> {
    const { items } = await this.warehouseLocationsRepository.findAll({
      page: 1,
      limit: 1000,
      sortBy: 'name',
      sortOrder: 'asc',
    });
    const location = items.find(
      (candidate) =>
        candidate.isActive &&
        !candidate.deletedAt &&
        candidate.iRaypleLocationCode === pickup,
    );
    if (!location) return;

    // updateStockStatus, not setStockStatus: a failed call here must not
    // break webhook processing, and RCS retries the webhook on anything
    // but a 1000 ack.
    await this.rcsStockStatusService.updateStockStatus(
      pickup,
      NODE_STATUS_EMPTY,
    );
    // Whatever was standing here has gone with the AMR, so the node is
    // plainly empty now — not holding finished goods either.
    //
    // pickedEmptyAt is the part RCS cannot be trusted for: it will not
    // accept a stock-status change on a node one of its own running tasks
    // still holds, so the call above can be refused and the node keeps
    // reporting 2 until this task completes. A Custom Task parked on this
    // node as its drop would then sit through the whole trip that emptied
    // it. The stamp lets the bin guard read what we just watched happen,
    // and clearPickupStamp below hands authority back once the task ends.
    await this.warehouseLocationsRepository.update(location.id, {
      binContent: null,
      pickedEmptyAt: new Date(),
    });
    this.realtime.publish('stock');
  }

  /**
   * Hands the node's emptiness back to RCS once the task that collected
   * from it has finished.
   *
   * By then RCS has released its own hold and reports the node correctly,
   * so keeping our override alive any longer would mean overriding a
   * reading that is no longer stale — and an empty rack delivered here
   * afterwards would be invisible to the drop guard.
   */
  private async clearPickupStamp(orderId: string): Promise<void> {
    const taskPath =
      await this.webhookLogsRepository.findCustomTaskRunTaskPathByOrderId(
        orderId,
      );
    if (!taskPath) return;

    const pickup = taskPath.split(',')[0]?.trim();
    if (!pickup) return;

    const location =
      await this.warehouseLocationsRepository.findActiveByLocationCode(pickup);
    if (!location?.pickedEmptyAt) return;

    await this.warehouseLocationsRepository.update(location.id, {
      pickedEmptyAt: null,
    });
    this.realtime.publish('stock');
  }

  async execute(body: Record<string, unknown>) {
    // Always ack 1000 — RCS retries indefinitely (per its own retry policy)
    // until we do, and retrying can't fix a payload we don't recognize or
    // a taskId we don't have. We've already logged the raw payload below for
    // follow-up, so failing the delivery would only cause a retry storm.
    const responsePayload = { code: 1000, desc: '' };

    try {
      // The reference doc spells this "ordeId" in one place — accept both.
      const orderId = this.readString(body, ['orderId', 'ordeId']);
      const deviceCode = this.readString(body, ['deviceCode']);
      const rawStatus = this.readString(body, ['status']);
      // No location in the payload at all — this step number is the only
      // handle on WHERE anything happened. See resolveNodeAtStep.
      const subTaskSeq = this.readString(body, ['subTaskSeq']);

      if (orderId && rawStatus) {
        const status = normalizeStatus(rawStatus);
        const robotId = deviceCode
          ? ((await this.webhookLogsRepository.findRobotIdByDeviceCode(
              deviceCode,
            )) ?? undefined)
          : undefined;

        const matchedTask =
          await this.webhookLogsRepository.updateTaskStatusByTaskId(
            orderId,
            status,
            robotId,
          );
        if (!matchedTask) {
          const matchedCartTask =
            await this.webhookLogsRepository.updateWarehouseCartTaskStatusByTaskId(
              orderId,
              status,
              robotId,
            );
          if (!matchedCartTask) {
            // A Custom Task released from the scan page owns this orderId
            // too — same fall-through chain, so All Tasks > Custom Tasks
            // shows a live status instead of a row stuck on PENDING.
            const matchedCustomTask =
              await this.webhookLogsRepository.updateCustomTaskRunStatusByTaskId(
                orderId,
                status,
                robotId,
              );

            // The rack has just been lifted, so the node it came from is
            // now empty whatever RCS still has recorded for it.
            if (matchedCustomTask) {
              await this.notifyWarehouseRunning(orderId);
              if (rawStatus === RCS_PICKED_CODE) {
                await this.clearPickupNode(orderId, subTaskSeq);
              }
              if (rawStatus === RCS_PLACED_CODE) {
                await this.fillDropNode(orderId, subTaskSeq);
              }
              // The trip is over, so wherever the route ends is where the
              // load is. Catches a Placed that never arrived or could not
              // be resolved; a no-op when it already was.
              if (status === TaskStatus.COMPLETED) {
                await this.fillFinalDropNode(orderId);
              }
              // Terminal either way: RCS has let go of the node, so our
              // override of its reading has to let go with it.
              if (status === TaskStatus.COMPLETED || status === TaskStatus.FAILED) {
                await this.clearPickupStamp(orderId);
              }
            }
            const matchedTrolleyActivity =
              await this.webhookLogsRepository.updateTrolleyActivityStatusByTaskId(
                orderId,
                status,
                robotId,
              );

            // Same bookkeeping as a Custom Task pickup: the rack has left
            // the node, so nothing we recorded as standing there is true
            // any more. Without this, a finished-goods rack collected by a
            // Trolley Task leaves its flag behind and the node refuses
            // every later drop.
            if (matchedTrolleyActivity && rawStatus === RCS_PICKED_CODE) {
              const pickup =
                await this.webhookLogsRepository.findTrolleyActivityPickupByTaskId(
                  orderId,
                );
              if (pickup) await this.recordRackLifted(pickup);
            }

            // The order has parked at its transit stop, so the wait starts
            // now. Stamped from here rather than discovered by polling: RCS
            // reports the step itself, which is both exact and free.
            //
            // The repository only stamps a task that has a stop and has not
            // been stamped yet, so a redelivered webhook cannot push the
            // deadline back — and the return value is what keeps this from
            // announcing a change on every repeat.
            if (rawStatus === RCS_TRANSIT_WAITING_CODE) {
              // Every outcome is logged, including the ones that do
              // nothing. A transit wait that never starts leaves an AMR
              // parked with a trolley on it, and the only visible symptom
              // is a countdown on the operator's card that never begins --
              // which says nothing about why. These three lines are what
              // tell apart "the order is not ours", "it has no stop
              // recorded" and "it was already waiting".
              if (!matchedTrolleyActivity) {
                this.logger.debug(
                  `Status ${RCS_TRANSIT_WAITING_CODE} for order ${orderId}, but it matched no Trolley Task — nothing to time`,
                );
              } else {
                const stamped =
                  await this.webhookLogsRepository.markTrolleyActivityTransitArrivedByTaskId(
                    orderId,
                    new Date(),
                  );
                if (stamped) {
                  this.logger.log(
                    `Trolley task ${orderId} parked at its transit stop (status ${RCS_TRANSIT_WAITING_CODE}) — the wait starts now`,
                  );
                } else {
                  this.logger.warn(
                    `Status ${RCS_TRANSIT_WAITING_CODE} for Trolley Task ${orderId}, but no arrival was stamped — it has no transitLocationCode recorded, or the wait was already running`,
                  );
                }
              }
            }
            // Production->Warehouse activities are submitted without a
            // droppingLocationCode (RCS picks its own destination and never
            // confirms it back to us) — see CreateTrolleyActivityUseCase.
            // Once RCS reports the task truly finished, ask RCS itself where
            // the order actually ended up (rather than trust our own
            // submit-time guess) and record that. The row with the highest
            // subTaskSeq is the furthest/last point the order actually
            // reached. Left unset (no fallback guess) if RCS can't confirm
            // it right now — a later retry of this same webhook, or another
            // completed activity for the same trolley, gets another chance.
            if (matchedTrolleyActivity && status === TaskStatus.COMPLETED) {
              const progress =
                await this.taskOrderService.getTaskOrderStatus(orderId);
              const finalStep = progress.reduce<
                (typeof progress)[number] | null
              >(
                (latest, row) =>
                  !latest || row.subTaskSeq > latest.subTaskSeq ? row : latest,
                null,
              );
              if (finalStep?.qrContent) {
                await this.webhookLogsRepository.setTrolleyActivityDroppingLocation(
                  orderId,
                  finalStep.qrContent,
                );
              }
            }
          }
        }
      }
    } catch {
      // Swallow — the raw payload is logged below regardless, so nothing is
      // lost; we just couldn't act on it automatically this time.
    }

    await this.webhookLogsRepository.createLog({
      method: 'POST',
      endpoint: '/webhooks-logs',
      requestPayload: body,
      responsePayload,
    });

    // Published once the writes above have landed, so a client that
    // refetches on this signal cannot read the row as it was before. RCS
    // pushing to us is what makes the whole task side of the UI live —
    // every task list, Current Queue card and Performance count is waiting
    // on exactly this. Sent even when the payload matched nothing of ours,
    // since the Webhook Logs page shows the raw call either way.
    this.realtime.publish('tasks');
    this.realtime.publish('custom-tasks');
    this.realtime.publish('trolley-activities');

    return responsePayload;
  }

  private readString(
    body: Record<string, unknown>,
    keys: string[],
  ): string | undefined {
    for (const key of keys) {
      const value = body[key];
      if (value != null && value !== '') return String(value);
    }
    return undefined;
  }
}
