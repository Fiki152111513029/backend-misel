import { BadRequestException } from '@nestjs/common';
import { ReleaseManualTaskUseCase } from './release-manual-task.use-case';

// What is new on this path is everything before the dispatch: the route
// came from a form rather than a row, so the legs and the process have to
// be checked here. The dispatch itself is covered by
// release-custom-task.use-case.spec — both paths run the same function,
// and the one thing that differs there is covered below.

const ROUTES = [{ start: 'T1B', end: 'PH1' }];

function build(
  overrides: {
    legs?: string[];
    process?: { id: string; name: string; isActive: boolean } | null;
    robot?: {
      id: string;
      name: string;
      amrDeviceSerialNo: string;
      isActive: boolean;
      deletedAt: Date | null;
    } | null;
  } = {},
) {
  const controlTasksRepository = {
    // The legs a route may be built from. T1B and PH1 are known; anything
    // else in a test's route is the mistyped code being checked for.
    findRouteOptions: jest.fn().mockResolvedValue([
      { iRaypleLocationCode: 'T1B', name: 'Trolley 1B', source: 'PRODUCTION' },
      { iRaypleLocationCode: 'PH1', name: 'Pre-heat 1', source: 'PRODUCTION' },
    ]),
  };

  const modelCodeProcessesRepository = {
    findById: jest.fn().mockResolvedValue(
      overrides.process === undefined
        ? { id: 'm1', name: 'liftshelf122', fromSystem: 'MES', isActive: true }
        : overrides.process,
    ),
  };

  const robotsRepository = {
    findById: jest.fn().mockResolvedValue(
      overrides.robot === undefined
        ? {
            id: 'robot-1',
            name: 'AMR01',
            amrDeviceSerialNo: 'SN-01',
            isActive: true,
            deletedAt: null,
          }
        : overrides.robot,
    ),
  };

  const create = jest.fn().mockResolvedValue({ id: 'run-123' });
  const customTaskRunsRepository = {
    create,
    findActiveByControlTaskId: jest.fn(),
    findWaitingForBin: jest.fn().mockResolvedValue([]),
    findActiveDispatchedTaskPaths: jest.fn().mockResolvedValue([]),
  };

  // No warehouse leg on these routes, so the bin check short-circuits
  // without reaching RCS — what happens when it does not is the other
  // spec's subject.
  const warehouseLocationsRepository = {
    findAll: jest.fn().mockResolvedValue({ items: [], total: 0 }),
  };
  const factoryMapsRepository = {
    findAll: jest.fn().mockResolvedValue({ items: [], total: 0 }),
  };
  const rcsStockStatusService = {
    getStockStatusByCode: jest.fn().mockResolvedValue(new Map()),
  };

  const addTask = jest.fn().mockResolvedValue({ code: 1000 });
  const realtime = { publish: jest.fn(), publishWarehouseNotice: jest.fn() };

  const useCase = new ReleaseManualTaskUseCase(
    controlTasksRepository as never,
    modelCodeProcessesRepository as never,
    robotsRepository as never,
    customTaskRunsRepository as never,
    warehouseLocationsRepository as never,
    factoryMapsRepository as never,
    rcsStockStatusService as never,
    { addTask } as never,
    realtime as never,
  );

  return { useCase, create, addTask, customTaskRunsRepository };
}

describe('ReleaseManualTaskUseCase', () => {
  it('sends the typed route to RCS', async () => {
    const { useCase, addTask } = build();

    const result = await useCase.execute(ROUTES, 'm1', 'operator-1');

    expect(addTask).toHaveBeenCalledWith(
      expect.objectContaining({
        taskOrderDetail: [{ taskPath: 'T1B,PH1' }],
        modelProcessCode: 'liftshelf122',
        // The order id says at a glance that this one was typed rather
        // than picked off a registered task.
        orderId: expect.stringMatching(/^MNL\d{14}$/) as unknown as string,
      }),
    );
    expect(result).toMatchObject({ taskPath: 'T1B,PH1', queued: false });
  });

  // "Double Shelf Transport" in the form: two shelves under one order.
  // Each pair is its own taskOrderDetail row, but the history row records
  // the whole journey as one string.
  it('sends one detail row per route pair', async () => {
    const { useCase, create, addTask } = build();

    await useCase.execute(
      [
        { start: 'T1B', end: 'PH1' },
        { start: 'PH1', end: 'T1B' },
      ],
      'm1',
      'operator-1',
    );

    expect(addTask).toHaveBeenCalledWith(
      expect.objectContaining({
        taskOrderDetail: [{ taskPath: 'T1B,PH1' }, { taskPath: 'PH1,T1B' }],
      }),
    );
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ taskPath: 'T1B,PH1,PH1,T1B' }),
    );
  });

  // The history row is what All Tasks lists and what the webhook updates,
  // so a manual run has to be written down like any other. It just has no
  // Control Task to point at.
  it('records the run with no control task behind it', async () => {
    const { useCase, create } = build();

    await useCase.execute(ROUTES, 'm1', 'operator-1');

    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ controlTaskId: null, code: 'MNL' }),
    );
  });

  // The guard that stops a Control Task running twice keys off its id.
  // With no id there is nothing to look up, and asking anyway would be a
  // query whose answer could only be misleading.
  it('does not look for an outstanding run of a control task', async () => {
    const { useCase, customTaskRunsRepository } = build();

    await useCase.execute(ROUTES, 'm1', 'operator-1');

    expect(
      customTaskRunsRepository.findActiveByControlTaskId,
    ).not.toHaveBeenCalled();
  });

  // The field RCS reads is deviceNum, and it sits beside taskPath on each
  // detail row rather than at the top of the payload.
  it('names the chosen AMR on every detail row', async () => {
    const { useCase, addTask } = build();

    await useCase.execute(
      [
        { start: 'T1B', end: 'PH1' },
        { start: 'PH1', end: 'T1B' },
      ],
      'm1',
      'operator-1',
      'robot-1',
    );

    expect(addTask).toHaveBeenCalledWith(
      expect.objectContaining({
        taskOrderDetail: [
          { taskPath: 'T1B,PH1', deviceNum: 'SN-01' },
          { taskPath: 'PH1,T1B', deviceNum: 'SN-01' },
        ],
      }),
    );
  });

  // RCS would read an empty string as a device actually called "", so no
  // choice has to mean no key at all.
  it('leaves deviceNum off entirely when no robot was chosen', async () => {
    const { useCase, addTask } = build();

    await useCase.execute(ROUTES, 'm1', 'operator-1');

    expect(addTask).toHaveBeenCalledWith(
      expect.objectContaining({ taskOrderDetail: [{ taskPath: 'T1B,PH1' }] }),
    );
  });

  it('refuses a robot that has been deactivated', async () => {
    const { useCase, addTask } = build({
      robot: {
        id: 'robot-1',
        name: 'AMR01',
        amrDeviceSerialNo: 'SN-01',
        isActive: false,
        deletedAt: null,
      },
    });

    await expect(
      useCase.execute(ROUTES, 'm1', 'operator-1', 'robot-1'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(addTask).not.toHaveBeenCalled();
  });

  // Caught here rather than left to RCS, which answers a mistyped leg with
  // a bare rejection that names nothing.
  it('refuses a leg that is not a known location', async () => {
    const { useCase, addTask } = build();

    await expect(
      useCase.execute([{ start: 'T1B', end: 'NOPE' }], 'm1', 'operator-1'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(addTask).not.toHaveBeenCalled();
  });

  it('refuses a process that has been deactivated', async () => {
    const { useCase, addTask } = build({
      process: { id: 'm1', name: 'liftshelf122', isActive: false },
    });

    await expect(
      useCase.execute(ROUTES, 'm1', 'operator-1'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(addTask).not.toHaveBeenCalled();
  });

  it('refuses a process that no longer exists', async () => {
    const { useCase, addTask } = build({ process: null });

    await expect(
      useCase.execute(ROUTES, 'm1', 'operator-1'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(addTask).not.toHaveBeenCalled();
  });
});
