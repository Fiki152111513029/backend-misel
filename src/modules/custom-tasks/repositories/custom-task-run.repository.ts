import { Injectable } from '@nestjs/common';
import { Prisma, TaskStatus } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { MANUAL_CODE } from '../use-cases/manual-task.constants';
import {
  CreateCustomTaskRunData,
  FindAllCustomTaskRunsParams,
  FindAllCustomTaskRunsResult,
  ICustomTaskRunsRepository,
} from './custom-task-run-repository.interface';

const WITH_RELATIONS = {
  operator: { select: { id: true, fullName: true } },
  robot: { select: { id: true, name: true } },
} satisfies Prisma.CustomTaskRunInclude;

/**
 * YYYY-MM-DD as a local-time date — `new Date('2026-09-29')` parses as UTC
 * midnight, which lands on the previous day east of UTC.
 */
function parseLocalDateOnly(date: string): Date {
  const [year, month, day] = date.split('-').map(Number);
  return new Date(year, month - 1, day);
}

@Injectable()
export class CustomTaskRunRepository implements ICustomTaskRunsRepository {
  constructor(private readonly prisma: PrismaService) {}

  create({
    waitingForCode,
    waitingForStatus,
    ...data
  }: CreateCustomTaskRunData) {
    return this.prisma.customTaskRun.create({
      data: {
        ...data,
        // Stamped together: the code says which rack, the timestamp is what
        // the watcher and the UI test for.
        waitingForCode: waitingForCode ?? null,
        waitingForStatus: waitingForCode ? (waitingForStatus ?? null) : null,
        waitingForBinAt: waitingForCode ? new Date() : null,
        // A row written without a wait stamp was created because RCS had
        // just accepted the task, so it is already on the floor and its
        // claim on both route ends starts now. A held row claims nothing
        // until the watcher sends it.
        dispatchedAt: waitingForCode ? null : new Date(),
      },
    });
  }

  findActiveManual() {
    return this.prisma.customTaskRun.findMany({
      where: {
        // The prefix the manual path writes, and the one thing that tells
        // a manual run from a registered one — controlTaskId is null for
        // a manual run, but also for a registered run whose Control Task
        // has since been deleted.
        code: MANUAL_CODE,
        status: { in: [TaskStatus.PENDING, TaskStatus.IN_PROGRESS] },
        cancelledAt: null,
      },
      include: WITH_RELATIONS,
      orderBy: { createdAt: 'desc' },
    });
  }

  findWaitingForBin() {
    return this.prisma.customTaskRun.findMany({
      where: {
        waitingForBinAt: { not: null },
        waitingForCode: { not: null },
        // A held run was never sent to RCS, so only a cancel can end it —
        // but a status filter still guards against a row left inconsistent
        // by a crash between dispatch and markDispatched.
        status: TaskStatus.PENDING,
        cancelledAt: null,
      },
      orderBy: { createdAt: 'asc' },
    });
  }

  async findActiveDispatchedTaskPaths(since: Date): Promise<string[]> {
    const runs = await this.prisma.customTaskRun.findMany({
      where: {
        status: { in: [TaskStatus.PENDING, TaskStatus.IN_PROGRESS] },
        cancelledAt: null,
        // Dispatched only. A run still holding a wait stamp was never sent
        // to RCS, so no AMR is driving anywhere for it and it cannot be
        // holding a node against anyone.
        waitingForBinAt: null,
        // Old enough to be stuck rather than running. See the interface:
        // a claim that never expires turns one lost webhook into a node
        // nobody can ever use again.
        //
        // Measured from when RCS took it, not from createdAt. A run that
        // sat parked on an empty rack for longer than the window would
        // otherwise be dispatched already expired, claiming neither end —
        // which is exactly how two tasks queued on one rack both went.
        dispatchedAt: { gte: since },
      },
      select: { taskPath: true },
    });
    return runs.map((run) => run.taskPath);
  }

  async updateWait(
    id: string,
    waitingForCode: string,
    waitingForStatus: string,
  ): Promise<void> {
    await this.prisma.customTaskRun.update({
      where: { id },
      data: { waitingForCode, waitingForStatus },
    });
  }

  markDispatched(id: string) {
    return this.prisma.customTaskRun.update({
      where: { id },
      data: {
        waitingForBinAt: null,
        waitingForCode: null,
        waitingForStatus: null,
        // The run leaves the queue and goes on the floor at this instant,
        // however long it waited to get here. Its claim on both ends of
        // the route runs from now.
        dispatchedAt: new Date(),
      },
    });
  }

  findById(id: string) {
    return this.prisma.customTaskRun.findUnique({
      where: { id },
      include: { robot: { select: { amrDeviceSerialNo: true } } },
    });
  }

  findActiveByControlTaskId(controlTaskId: string) {
    return this.prisma.customTaskRun.findFirst({
      where: {
        controlTaskId,
        status: { in: [TaskStatus.PENDING, TaskStatus.IN_PROGRESS] },
        // A cancelled run is stored as FAILED, so the status filter already
        // excludes it — but a late webhook can flip one back to IN_PROGRESS,
        // and a task someone deliberately cancelled must not keep blocking.
        cancelledAt: null,
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  cancel(id: string) {
    return this.prisma.customTaskRun.update({
      where: { id },
      data: { status: TaskStatus.FAILED, cancelledAt: new Date() },
      include: WITH_RELATIONS,
    });
  }

  async findAll(
    params: FindAllCustomTaskRunsParams,
  ): Promise<FindAllCustomTaskRunsResult> {
    let createdAt: Prisma.DateTimeFilter | undefined;
    if (params.date) {
      const since = parseLocalDateOnly(params.date);
      const until = new Date(since);
      until.setDate(until.getDate() + 1);
      createdAt = { gte: since, lt: until };
    }

    const where: Prisma.CustomTaskRunWhereInput = {
      ...(params.kind === 'manual'
        ? { code: MANUAL_CODE }
        : params.kind === 'registered'
          ? { code: { not: MANUAL_CODE } }
          : {}),
      ...(params.search
        ? {
            OR: [
              { code: { contains: params.search, mode: 'insensitive' } },
              { name: { contains: params.search, mode: 'insensitive' } },
              { orderId: { contains: params.search, mode: 'insensitive' } },
            ],
          }
        : {}),
      ...(params.status ? { status: params.status } : {}),
      ...(createdAt ? { createdAt } : {}),
    };

    const [items, total] = await this.prisma.$transaction([
      this.prisma.customTaskRun.findMany({
        where,
        include: WITH_RELATIONS,
        orderBy: { [params.sortBy]: params.sortOrder },
        skip: (params.page - 1) * params.limit,
        take: params.limit,
      }),
      this.prisma.customTaskRun.count({ where }),
    ]);

    return { items, total };
  }
}
