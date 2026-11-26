import { ReceiveTaskStatusWebhookUseCase } from './receive-task-status-webhook.use-case';

// Clearing a Custom Task's pickup node once the AGV lifts its rack cannot
// be exercised against the RCS instance available in development, so these
// cover it directly. The rule: on RCS status 21 (Picked), and only for a
// Custom Task whose first leg is a tracked Warehouse Location, tell RCS
// that node is now empty.

const WRL12 = 'WRL12';
const PT2A = 'PT2A'; // a Production Location — occupancy is not tracked
const ORDER_ID = 'A120261026120000';

const PICKED = '21';
const PICKING = '20';
const RUNNING = '6';
const COMPLETED = '8';
// A second tracked warehouse node, for routes with a stop in the middle.
const WRL13 = 'WRL13';

function build(options: {
  /** taskPath of the Custom Task behind the order; null = not a Custom Task. */
  taskPath?: string | null;
  /** Whether the run matched a CustomTaskRun row at all. */
  matchedCustomTask?: boolean;
  /** Whether the pickup node already carries a "just emptied" stamp. */
  stamped?: boolean;
  /** Make the order a Trolley Activity instead of a Custom Task. */
  trolley?: boolean;
  /** Whether the Trolley Activity has a transit stop not yet stamped. */
  transitUnstamped?: boolean;
  /**
   * What RCS reports for getTaskOrderStatus — step number to node code.
   *
   * The webhook carries no location, so this mapping is the only thing
   * that says WHERE a Picked or Placed actually happened. Undefined makes
   * the call throw, standing in for RCS being unreachable.
   */
  progress?: Record<number, string>;
  /** Whether the drop node already carries the finished-goods flag. */
  alreadyFinishGood?: boolean;
} = {}) {
  const webhookLogsRepository = {
    createLog: jest.fn().mockResolvedValue(undefined),
    findRobotIdByDeviceCode: jest.fn().mockResolvedValue(null),
    updateTaskStatusByTaskId: jest.fn().mockResolvedValue(false),
    updateWarehouseCartTaskStatusByTaskId: jest.fn().mockResolvedValue(false),
    updateCustomTaskRunStatusByTaskId: jest
      .fn()
      .mockResolvedValue(options.matchedCustomTask ?? true),
    updateTrolleyActivityStatusByTaskId: jest
      .fn()
      .mockResolvedValue(options.trolley ?? false),
    findTrolleyActivityPickupByTaskId: jest
      .fn()
      .mockResolvedValue(options.trolley ? WRL12 : null),
    // true when the row had a transit stop and no arrival stamp yet, which
    // is the only case that gets stamped.
    markTrolleyActivityTransitArrivedByTaskId: jest
      .fn()
      .mockResolvedValue(options.transitUnstamped ?? false),
    findCustomTaskRunTaskPathByOrderId: jest
      .fn()
      .mockResolvedValue(
        options.taskPath === undefined ? `${WRL12},${PT2A}` : options.taskPath,
      ),
    // The running notice reads from here; these tests are about clearing
    // the node, so it is stubbed to report no robot and stay quiet.
    findCustomTaskRunNoticeContext: jest.fn().mockResolvedValue(
      options.taskPath === null
        ? null
        : {
            taskPath:
              options.taskPath === undefined
                ? `${WRL12},${PT2A}`
                : options.taskPath,
            requester: 'WRL23L',
            // No robot yet, so the "on its way" notice stays quiet and
            // these tests only see the ones they are about.
            robotName: null,
          },
    ),
  };

  const updateLocation = jest.fn().mockResolvedValue(undefined);
  const warehouseLocationsRepository = {
    findAll: jest.fn().mockResolvedValue({
      items: [
        { id: 'loc-1', iRaypleLocationCode: WRL12, isActive: true, deletedAt: null },
      ],
      total: 1,
    }),
    findActiveByLocationCode: jest
      .fn()
      .mockImplementation((code: string) =>
        Promise.resolve(
          code === WRL12
            ? {
                id: 'loc-1',
                iRaypleLocationCode: WRL12,
                binContent: options.alreadyFinishGood ? 'FINISH_GOOD' : null,
                pickedEmptyAt: options.stamped
                  ? new Date('2026-11-10T07:00:00Z')
                  : null,
              }
            : null,
        ),
      ),
    update: updateLocation,
  };

  const updateStockStatus = jest.fn().mockResolvedValue(undefined);
  const rcsStockStatusService = { updateStockStatus };

  const publish = jest.fn();
  const publishWarehouseNotice = jest.fn();

  const getTaskOrderStatus = options.progress
    ? jest.fn().mockResolvedValue(
        Object.entries(options.progress).map(([seq, qrContent]) => ({
          subTaskSeq: Number(seq),
          qrContent,
        })),
      )
    : jest.fn().mockRejectedValue(new Error('RCS unreachable'));

  const useCase = new ReceiveTaskStatusWebhookUseCase(
    webhookLogsRepository as never,
    { getTaskOrderStatus } as never,
    { publish, publishWarehouseNotice } as never,
    rcsStockStatusService as never,
    warehouseLocationsRepository as never,
  );

  return {
    useCase,
    updateStockStatus,
    updateLocation,
    publish,
    publishWarehouseNotice,
    webhookLogsRepository,
    getTaskOrderStatus,
  };
}

function payload(status: string, subTaskSeq?: string) {
  // subTaskSeq is the only handle on WHERE a step happened -- the payload
  // carries no location, so a test that cares about the node has to send
  // one and give build() a `progress` map to resolve it against.
  return {
    orderId: ORDER_ID,
    deviceCode: 'AMR0001',
    status,
    ...(subTaskSeq ? { subTaskSeq } : {}),
  };
}

// The status an order reports once it has parked at a transit stop and is
// waiting to be told to carry on. This is what the wait is timed from.
const TRANSIT_WAITING = '25';

const PLACED = '23';
const PLACING = '22';

describe('ReceiveTaskStatusWebhookUseCase — the drop node', () => {
  // RCS has no value meaning "finished goods", but it does have one
  // meaning "no empty rack to collect here", and that is true of a node
  // holding them. Leaving the old reading alone was what let a node sit
  // at 2 while finished goods stood on it — an open invitation for the
  // next AMR sent to fetch an empty rack.
  it('tells RCS the node has no empty rack to offer', async () => {
    const { useCase, updateStockStatus } = build({
      taskPath: `${PT2A},${WRL12}`,
      progress: { 2: WRL12 },
    });
    await useCase.execute(payload(PLACED, '2'));
    expect(updateStockStatus).toHaveBeenCalledWith(WRL12, '0');
  });

  it('says nothing to RCS about a node it did not record', async () => {
    const { useCase, updateStockStatus } = build({
      taskPath: `${WRL12},${PT2A}`,
      progress: { 2: PT2A },
    });
    await useCase.execute(payload(PLACED, '2'));
    expect(updateStockStatus).not.toHaveBeenCalled();
  });

  it('records the finished goods on our own row instead', async () => {
    const { useCase, updateLocation } = build({
      taskPath: `${PT2A},${WRL12}`,
      progress: { 2: WRL12 },
    });
    await useCase.execute(payload(PLACED, '2'));
    expect(updateLocation).toHaveBeenCalledWith('loc-1', {
      binContent: 'FINISH_GOOD',
      // A rack is standing here again, so any "just emptied" stamp is over.
      pickedEmptyAt: null,
    });
  });

  it('announces the arrival to the warehouse', async () => {
    const { useCase, publishWarehouseNotice } = build({
      taskPath: `${PT2A},${WRL12}`,
      progress: { 2: WRL12 },
    });
    await useCase.execute(payload(PLACED, '2'));
    expect(publishWarehouseNotice).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'drop-done', nodeCode: WRL12 }),
    );
  });

  it('leaves a production drop alone — its occupancy is not tracked', async () => {
    // Asserted on updateLocation rather than the RCS call, which this path
    // no longer makes for any drop and so could never catch a regression.
    const { useCase, updateLocation, publishWarehouseNotice } = build({
      taskPath: `${WRL12},${PT2A}`,
      progress: { 2: PT2A },
    });
    await useCase.execute(payload(PLACED, '2'));
    expect(updateLocation).not.toHaveBeenCalled();
    expect(publishWarehouseNotice).not.toHaveBeenCalled();
  });

  // The bug: a route with a stop in the middle reports Placed there too,
  // and every one of those was recorded against the LAST leg — lighting
  // up the destination while the AMR was still driving to it, and leaving
  // the node actually holding the rack unchanged.
  it('records the node the rack was actually put down on, not the last leg', async () => {
    const { useCase, updateLocation, publishWarehouseNotice } = build({
      // WRL12 is mid-route here; the route ends somewhere else entirely.
      taskPath: `${PT2A},${WRL12},${WRL13}`,
      progress: { 2: WRL12 },
    });
    await useCase.execute(payload(PLACED, '2'));
    expect(updateLocation).toHaveBeenCalledWith('loc-1', {
      binContent: 'FINISH_GOOD',
      pickedEmptyAt: null,
    });
    expect(publishWarehouseNotice).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'drop-done', nodeCode: WRL12 }),
    );
  });

  it('records nothing when RCS cannot say where the rack went', async () => {
    // Guessing the last leg here is exactly what announced an arrival that
    // had not happened. The COMPLETED pass settles it instead.
    const { useCase, updateLocation, publishWarehouseNotice } = build({
      taskPath: `${PT2A},${WRL13},${WRL12}`,
    });
    await useCase.execute(payload(PLACED, '2'));
    expect(updateLocation).not.toHaveBeenCalled();
    expect(publishWarehouseNotice).not.toHaveBeenCalled();
  });

  it('does nothing while the rack is still being placed', async () => {
    const { useCase, updateLocation } = build({
      taskPath: `${PT2A},${WRL12}`,
    });
    await useCase.execute(payload(PLACING));
    expect(updateLocation).not.toHaveBeenCalled();
  });
});

describe('ReceiveTaskStatusWebhookUseCase — clearing the pickup node', () => {
  it('marks the pickup node empty once the rack is picked', async () => {
    const { useCase, updateStockStatus } = build();
    await useCase.execute(payload(PICKED));
    expect(updateStockStatus).toHaveBeenCalledWith(WRL12, '0');
  });

  it('tells open pages the stock changed', async () => {
    const { useCase, publish } = build();
    await useCase.execute(payload(PICKED));
    expect(publish).toHaveBeenCalledWith('stock');
  });

  it('clears whatever was recorded as standing there', async () => {
    const { useCase, updateLocation } = build();
    await useCase.execute(payload(PICKED));
    expect(updateLocation).toHaveBeenCalledWith('loc-1', {
      binContent: null,
      pickedEmptyAt: expect.any(Date),
    });
  });

  // RCS will not change a node's stock status while one of its own tasks
  // still holds it, so the call above can be refused and the node keeps
  // reporting 2. The stamp is what lets the bin guard know the rack left,
  // and it is the whole reason a finish-good drop no longer waits for this
  // task to finish before it goes.
  it('stamps the node as emptied, not just unrecorded', async () => {
    const { useCase, updateLocation } = build();
    await useCase.execute(payload(PICKED));
    const [, data] = updateLocation.mock.calls[0] as [
      string,
      { pickedEmptyAt: Date | null },
    ];
    expect(data.pickedEmptyAt).toBeInstanceOf(Date);
  });

  it('does nothing while the rack is still being lifted', async () => {
    // 20 is Picking — the rack has not left the node yet.
    const { useCase, updateStockStatus } = build();
    await useCase.execute(payload(PICKING));
    expect(updateStockStatus).not.toHaveBeenCalled();
  });

  it('does nothing for an ordinary in-progress update', async () => {
    const { useCase, updateStockStatus } = build();
    await useCase.execute(payload(RUNNING));
    expect(updateStockStatus).not.toHaveBeenCalled();
  });

  it('leaves a production pickup alone — its occupancy is not tracked', async () => {
    const { useCase, updateStockStatus } = build({
      taskPath: `${PT2A},${WRL12}`,
    });
    await useCase.execute(payload(PICKED));
    expect(updateStockStatus).not.toHaveBeenCalled();
  });

  it('does nothing when the order is not a Custom Task', async () => {
    const { useCase, updateStockStatus } = build({ matchedCustomTask: false });
    await useCase.execute(payload(PICKED));
    expect(updateStockStatus).not.toHaveBeenCalled();
  });

  it('does nothing when no route is on record for the order', async () => {
    const { useCase, updateStockStatus } = build({ taskPath: null });
    await useCase.execute(payload(PICKED));
    expect(updateStockStatus).not.toHaveBeenCalled();
  });

  it('still acks 1000 when the RCS stock call is unavailable', async () => {
    // RCS retries anything but a 1000 ack, so a failure here must not turn
    // into a retry storm over a bookkeeping call.
    const { useCase, updateStockStatus } = build();
    updateStockStatus.mockRejectedValueOnce(new Error('RCS unreachable'));
    await expect(useCase.execute(payload(PICKED))).resolves.toEqual(
      expect.objectContaining({ code: 1000 }),
    );
  });
});

// The override of RCS's reading has to end, or a node RCS later reports as
// holding a fresh empty rack would still look free to drop onto.
describe('ReceiveTaskStatusWebhookUseCase — handing the node back to RCS', () => {
  const COMPLETED = '8';
  const FAILED = '7';

  it('clears the stamp once the collecting task completes', async () => {
    const { useCase, updateLocation } = build({ stamped: true });
    await useCase.execute(payload(COMPLETED));
    expect(updateLocation).toHaveBeenCalledWith('loc-1', {
      pickedEmptyAt: null,
    });
  });

  // A task that died halfway leaves RCS free of the node just the same, and
  // leaving the stamp behind would override RCS for good.
  it('clears it on a failed task too', async () => {
    const { useCase, updateLocation } = build({ stamped: true });
    await useCase.execute(payload(FAILED));
    expect(updateLocation).toHaveBeenCalledWith('loc-1', {
      pickedEmptyAt: null,
    });
  });

  it('leaves the stamp alone while the task is still running', async () => {
    const { useCase, updateLocation } = build({ stamped: true });
    await useCase.execute(payload(RUNNING));
    expect(updateLocation).not.toHaveBeenCalled();
  });

  it('writes nothing when the node was never stamped', async () => {
    const { useCase, updateLocation } = build({ stamped: false });
    await useCase.execute(payload(COMPLETED));
    expect(updateLocation).not.toHaveBeenCalled();
  });

  it('leaves a production pickup alone — it is never stamped', async () => {
    const { useCase, updateLocation } = build({
      taskPath: `${PT2A},${WRL12}`,
      stamped: true,
    });
    await useCase.execute(payload(COMPLETED));
    // Asserted on the clear-stamp write specifically, not on "no write at
    // all": this route ends at WRL12, so completing it also records the
    // finished goods there, which is a different write with its own test.
    expect(updateLocation).not.toHaveBeenCalledWith('loc-1', {
      pickedEmptyAt: null,
    });
  });
});

// The finished-goods flag is ours alone — RCS has no value for it — so
// whatever lifts the rack has to clear it. Until this, only a Custom Task
// pickup did, and a rack collected by a Trolley Task left its flag behind:
// the node then refused every later drop while the floor could plainly see
// it was free.
describe('ReceiveTaskStatusWebhookUseCase — a Trolley Task collecting from a warehouse node', () => {
  it('clears what was recorded as standing there', async () => {
    const { useCase, updateLocation } = build({
      taskPath: null,
      matchedCustomTask: false,
      trolley: true,
    });
    await useCase.execute(payload(PICKED));
    expect(updateLocation).toHaveBeenCalledWith('loc-1', {
      binContent: null,
      pickedEmptyAt: expect.any(Date),
    });
  });

  it('does nothing while the rack is still being lifted', async () => {
    const { useCase, updateLocation } = build({
      taskPath: null,
      matchedCustomTask: false,
      trolley: true,
    });
    await useCase.execute(payload(PICKING));
    expect(updateLocation).not.toHaveBeenCalled();
  });

  it('leaves a trolley pickup that is not a warehouse node alone', async () => {
    const { useCase, updateLocation, webhookLogsRepository } = build({
      taskPath: null,
      matchedCustomTask: false,
      trolley: true,
    });
    webhookLogsRepository.findTrolleyActivityPickupByTaskId.mockResolvedValue(
      PT2A,
    );
    await useCase.execute(payload(PICKED));
    expect(updateLocation).not.toHaveBeenCalled();
  });
});

describe('ReceiveTaskStatusWebhookUseCase — the transit stop', () => {
  it('stamps the arrival when the order reports status 25', async () => {
    const { useCase, webhookLogsRepository } = build({
      trolley: true,
      transitUnstamped: true,
    });
    await useCase.execute(payload(TRANSIT_WAITING));
    expect(
      webhookLogsRepository.markTrolleyActivityTransitArrivedByTaskId,
    ).toHaveBeenCalledWith(ORDER_ID, expect.any(Date));
  });

  it('ignores every other status the order reports', async () => {
    const { useCase, webhookLogsRepository } = build({
      trolley: true,
      transitUnstamped: true,
    });
    await useCase.execute(payload(RUNNING));
    expect(
      webhookLogsRepository.markTrolleyActivityTransitArrivedByTaskId,
    ).not.toHaveBeenCalled();
  });

  // Parked is not finished: the order is still running, it is just not
  // moving, so the activity must not be read as terminal.
  it('leaves the task in progress rather than treating 25 as an ending', async () => {
    const { useCase, webhookLogsRepository } = build({
      trolley: true,
      transitUnstamped: true,
    });
    await useCase.execute(payload(TRANSIT_WAITING));
    expect(
      webhookLogsRepository.updateTrolleyActivityStatusByTaskId,
    ).toHaveBeenCalledWith(ORDER_ID, 'IN_PROGRESS', undefined);
  });

  // The order belongs to a Custom Task or a plain Task, which have no
  // transit stop to arrive at.
  it('ignores status 25 on an order that is not a Trolley Task', async () => {
    const { useCase, webhookLogsRepository } = build({ trolley: false });
    await useCase.execute(payload(TRANSIT_WAITING));
    expect(
      webhookLogsRepository.markTrolleyActivityTransitArrivedByTaskId,
    ).not.toHaveBeenCalled();
  });
});

describe('ReceiveTaskStatusWebhookUseCase -- settling up when the task completes', () => {
  it('records the final node when the Placed event never resolved', async () => {
    const { useCase, updateLocation, publishWarehouseNotice } = build({
      taskPath: `${PT2A},${WRL12}`,
    });
    await useCase.execute(payload(COMPLETED));
    expect(updateLocation).toHaveBeenCalledWith('loc-1', {
      binContent: 'FINISH_GOOD',
      pickedEmptyAt: null,
    });
    expect(publishWarehouseNotice).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'drop-done', nodeCode: WRL12 }),
    );
  });

  // The normal path: Placed landed minutes ago and did the work. The
  // reconciliation must not tell the floor about the same rack twice.
  it('stays quiet when the node already carries the flag', async () => {
    const { useCase, updateLocation, publishWarehouseNotice } = build({
      taskPath: `${PT2A},${WRL12}`,
      alreadyFinishGood: true,
    });
    await useCase.execute(payload(COMPLETED));
    expect(updateLocation).not.toHaveBeenCalled();
    expect(publishWarehouseNotice).not.toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'drop-done' }),
    );
  });

  it('leaves a route that ends at a production point alone', async () => {
    const { useCase, updateLocation } = build({
      taskPath: `${WRL12},${PT2A}`,
    });
    await useCase.execute(payload(COMPLETED));
    expect(updateLocation).not.toHaveBeenCalled();
  });
});
