import { CustomTaskRun, Prisma, TaskStatus } from '@prisma/client';

export type CustomTaskRunWithRelations = Prisma.CustomTaskRunGetPayload<{
  include: {
    operator: { select: { id: true; fullName: true } };
    robot: { select: { id: true; name: true } };
  };
}>;

// Cancelling needs the robot's device serial, which RCS calls deviceNumber
// — not something the list payload above carries.
export type CustomTaskRunForCancel = Prisma.CustomTaskRunGetPayload<{
  include: { robot: { select: { amrDeviceSerialNo: true } } };
}>;

export interface CreateCustomTaskRunData {
  orderId: string;
  /**
   * Null for a Manual Task — the operator built the route by hand, so
   * there is no registered Control Task for the row to point at. The
   * column has always been nullable; this says when that happens.
   */
  controlTaskId: string | null;
  code: string;
  name: string;
  taskPath: string;
  modelProcessCode: string;
  operatorId: string;
  /** What to dispatch with later; only meaningful on a held run. */
  fromSystem?: string | null;
  priority?: number | null;
  /**
   * Set only when the run is being held back: the pickup code whose bin is
   * empty. The row is created with waitingForBinAt stamped and nothing is
   * sent to RCS until the watcher sees that bin filled.
   */
  waitingForCode?: string | null;
  /** RCS nodeStatus that releases it: '2' pickup filled, '0' drop cleared. */
  waitingForStatus?: string | null;
}

export type CustomTaskRunSortBy = 'createdAt' | 'code' | 'name';
export type SortOrder = 'asc' | 'desc';

/**
 * Which kind of run a listing is about.
 *
 * Both live in the same table and are told apart by `code`: a Manual Task
 * writes MANUAL_CODE, a registered one writes its Control Task's code.
 * Not by controlTaskId being null — that is also true of a registered run
 * whose Control Task has since been deleted.
 */
export type CustomTaskRunKind = 'manual' | 'registered';

export interface FindAllCustomTaskRunsParams {
  page: number;
  limit: number;
  /** Both kinds when left out — what All Tasks > Task Custom shows. */
  kind?: CustomTaskRunKind;
  /** Matches code, name or orderId. */
  search?: string;
  status?: TaskStatus;
  /** Single calendar day (server local time), as YYYY-MM-DD. */
  date?: string;
  sortBy: CustomTaskRunSortBy;
  sortOrder: SortOrder;
}

export interface FindAllCustomTaskRunsResult {
  items: CustomTaskRunWithRelations[];
  total: number;
}

export const CUSTOM_TASK_RUNS_REPOSITORY = 'CUSTOM_TASK_RUNS_REPOSITORY';

export interface ICustomTaskRunsRepository {
  create(data: CreateCustomTaskRunData): Promise<CustomTaskRun>;
  findAll(
    params: FindAllCustomTaskRunsParams,
  ): Promise<FindAllCustomTaskRunsResult>;
  findById(id: string): Promise<CustomTaskRunForCancel | null>;
  /**
   * A run of this Control Task that is still outstanding — PENDING or
   * IN_PROGRESS and not cancelled. Used to stop the same task being
   * dispatched twice while the first one is still on the floor.
   */
  findActiveByControlTaskId(
    controlTaskId: string,
  ): Promise<CustomTaskRun | null>;
  /**
   * Manual Task runs still on the floor, newest first — what the Manual
   * Task page lists under the form.
   *
   * Only manual ones: the page offers controls over the robot running the
   * task, and a page about sending manual tasks has no business handing
   * out a Pause button for somebody else's registered Custom Task.
   */
  findActiveManual(): Promise<CustomTaskRunWithRelations[]>;
  /**
   * Runs held back waiting for their pickup bin, oldest first. FIFO matters:
   * when two tasks wait on the same rack, the one asked for first is the one
   * that gets the pallet.
   */
  findWaitingForBin(): Promise<CustomTaskRun[]>;
  /**
   * The taskPaths of runs already on the floor — accepted by RCS, not yet
   * finished or cancelled, and started since `since`.
   *
   * Read for both ends. The FIRST leg is the rack a task is on its way to
   * collect, the LAST is the slot it is going to fill; each is spoken for
   * from the moment the task is sent, even though the node still reads as
   * though it were free.
   *
   * Held runs are excluded: nothing was sent for them, so they have no
   * claim on anything yet.
   *
   * `since` bounds how long a claim can last, measured from when RCS took
   * the run (`dispatchedAt`), not from when the operator asked for it. A
   * run whose terminal webhook never arrives sits at IN_PROGRESS for good,
   * and without the bound its claim would take that node off the floor
   * permanently — a queued task would wait on a condition that reads
   * satisfied and never be released.
   *
   * The distinction is not academic: a run parked on an empty rack is
   * created when the operator scans and dispatched whenever the forklift
   * gets to it. Bounding on creation time made every such run arrive on
   * the floor with an already-expired claim, so the next task queued on
   * that rack was released behind it and both AMRs drove to one pallet.
   */
  findActiveDispatchedTaskPaths(since: Date): Promise<string[]>;
  /**
   * Moves a parked run onto a different condition — used when the end that
   * blocks it changes while it waits (its pickup fills, but the drop has
   * since filled too).
   */
  updateWait(
    id: string,
    waitingForCode: string,
    waitingForStatus: string,
  ): Promise<void>;
  /**
   * Clears the wait stamp once the run has been accepted by RCS, so the
   * watcher stops considering it.
   */
  markDispatched(id: string): Promise<CustomTaskRun>;
  /** Marks the run cancelled: FAILED plus a cancelledAt stamp. */
  cancel(id: string): Promise<CustomTaskRunWithRelations>;
}
