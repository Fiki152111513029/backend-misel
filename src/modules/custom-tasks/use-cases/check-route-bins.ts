import {
  NODE_STATUS_EMPTY,
  NODE_STATUS_FULL,
} from '../../rcs-stock-status/rcs-stock-status.service';
import type { RcsStockStatusService } from '../../rcs-stock-status/rcs-stock-status.service';
import type { IFactoryMapsRepository } from '../../factory-maps/repositories/factory-map-repository.interface';
import type { IWarehouseLocationsRepository } from '../../warehouse-locations/repositories/warehouse-location-repository.interface';
import type { ICustomTaskRunsRepository } from '../repositories/custom-task-run-repository.interface';

/**
 * Whether both ends of a Custom Task's route are ready for it to run.
 *
 *   first leg (pickup) must be FULL (2)  — something has to be there to
 *                                          collect
 *   last leg  (drop)   must be EMPTY (0) — the slot has to be free to put
 *                                          the load down
 *
 * The drop rule is positive and has no exceptions: the node has to read
 * exactly 0, the status an operator sees as "Rak Kosong Belum Ready". Any
 * other reading holds the task — "Rak Kosong Ready" (2) because a rack is
 * standing there, "Finish Good Ready" because finished goods are, and
 * anything else because it is not the one status that means the slot is
 * free. Nothing stands in for that reading, not even our own record of an
 * AMR having just lifted the rack off it.
 *
 * A free slot is also only free once. A task already on the floor has
 * claimed the node it is driving towards, so a second task sent to the
 * same one waits its turn even while that node still reads 0 — without
 * that, three lines all dropping finished goods at one shared warehouse
 * point would all go at once and two of them would arrive at a slot that
 * was taken minutes earlier.
 *
 * Only checked when that end is a Warehouse Location. Legs in the middle
 * are pass-through points the robot drives over, and Production Locations
 * are not tracked this way at all.
 *
 * Reports rather than refuses. Either end being wrong used to reject the
 * send outright, leaving the operator to stand there retrying; now the
 * caller parks the task and CustomTaskBinWatcherService releases it once
 * the condition is met.
 *
 * Deliberately fails open: a code RCS says nothing about (unknown area,
 * RCS unreachable, node not registered there) counts as ready. RCS going
 * quiet must not stop the floor from working.
 */
export type RouteBinVerdict =
  /** Send it now. */
  | { ready: true }
  /** Hold it until `code` reports `needStatus`. */
  | {
      ready: false;
      code: string;
      /** The RCS nodeStatus that would release it: '2' full, '0' empty. */
      needStatus: string;
      role: 'pickup' | 'drop';
    };

export interface RouteBinContext {
  /** iRaypleLocationCodes that are active Warehouse Locations. */
  warehouseCodes: Set<string>;
  /** Latest nodeStatus per location code, as RCS reported it. */
  byCode: Map<string, string | number>;
  /**
   * Codes holding finished goods.
   *
   * RCS reports these as 0 on purpose — its 2 means "empty rack ready to
   * collect", which finished goods are not. But the node is physically
   * occupied, so a drop must still wait: without this, a task would be
   * sent to put a second rack where one already stands.
   */
  finishGoodCodes: Set<string>;
  /**
   * Codes an AMR has just lifted a rack off, while the task that did it is
   * still running.
   *
   * Used on the PICKUP end only, and only ever to block: there is nothing
   * left to collect once the rack has gone, whatever RCS still has
   * recorded.
   *
   * It deliberately does NOT release a drop. RCS refuses a stock-status
   * change on a node one of its own tasks still holds, so the node can
   * keep reading 2 for a while after the rack has left — but a drop is
   * only ever allowed on a positive reading of 0, and our own record of
   * the lift is not that reading. Letting it stand in would send a robot
   * to put a rack down on a slot the operator still sees as occupied.
   */
  recentlyEmptiedCodes: Set<string>;
  /**
   * Drop nodes an already-dispatched task is on its way to fill.
   *
   * The slot is empty right now, which is exactly the trap: RCS reports it
   * as free, and every task sent before the first AMR arrives would be
   * told to go ahead. One rack fits, so the slot belongs to whoever was
   * sent first and the rest queue.
   *
   * Cleared the moment that task reaches a terminal status, because the
   * node then carries whatever it was given and the ordinary readings take
   * over again.
   */
  claimedDropCodes: Set<string>;
}

/**
 * The rule itself, with the lookups already done.
 *
 * Split out so the watcher can evaluate every parked task against a single
 * fetch of warehouse codes and bin statuses, instead of repeating both per
 * task — and so this half can be tested without any of them.
 */
export interface EvaluateOptions {
  /**
   * Treat "RCS said nothing about this code" as not-ready instead of ready.
   *
   * The two callers need opposite answers to the same silence. Sending a
   * new task fails OPEN — RCS going quiet must not stop the floor working.
   * Releasing a task already parked fails CLOSED: it was held because a bin
   * was wrong, and silence is not evidence that it has been put right, so
   * letting it go would send a robot on the trip the hold was preventing.
   */
  requireKnown?: boolean;
}

export function evaluateRouteBins(
  route: string[],
  {
    warehouseCodes,
    byCode,
    finishGoodCodes,
    recentlyEmptiedCodes,
    claimedDropCodes,
  }: RouteBinContext,
  { requireKnown = false }: EvaluateOptions = {},
): RouteBinVerdict {
  if (route.length === 0) return { ready: true };

  const pickup = route[0];
  const drop = route[route.length - 1];

  // Pickup is judged first: a task cannot deliver what it never collected,
  // so that is the condition worth waiting on when both ends are wrong.
  if (warehouseCodes.has(pickup)) {
    const status = byCode.get(pickup);
    const blocked =
      // An AMR has just taken the rack away, so there is nothing to collect
      // whatever RCS still has recorded.
      recentlyEmptiedCodes.has(pickup) ||
      (status === undefined
        ? requireKnown
        : String(status) === NODE_STATUS_EMPTY);
    if (blocked) {
      return {
        ready: false,
        code: pickup,
        needStatus: NODE_STATUS_FULL,
        role: 'pickup',
      };
    }
  }

  // A route that starts and ends on the same node is a round trip: it is
  // collected from and returned to, so the slot it needs free at the end
  // is the very one it empties on the way out. Demanding both would make
  // such a route impossible to send, whatever the bin holds.
  if (drop !== pickup && warehouseCodes.has(drop)) {
    const status = byCode.get(drop);
    const blocked =
      // Already promised to a task that is on its way there. The node is
      // standing empty and RCS says so, but it will not be by the time a
      // second AMR arrives.
      claimedDropCodes.has(drop) ||
      // Finished goods make it occupied whatever RCS says — on screen that
      // node reads "Finish Good Ready", which is not the status a drop is
      // allowed on.
      finishGoodCodes.has(drop) ||
      (status === undefined
        ? requireKnown
        : // Positive, not a list of exclusions: only 0 ("Rak Kosong Belum
          // Ready") lets a drop through. Testing for 2 instead would let
          // any other code RCS might report pass as if the slot were free.
          String(status) !== NODE_STATUS_EMPTY);
    if (blocked) {
      return {
        ready: false,
        code: drop,
        needStatus: NODE_STATUS_EMPTY,
        role: 'drop',
      };
    }
  }

  return { ready: true };
}

interface BinDeps {
  warehouseLocationsRepository: IWarehouseLocationsRepository;
  factoryMapsRepository: IFactoryMapsRepository;
  rcsStockStatusService: RcsStockStatusService;
  customTaskRunsRepository: ICustomTaskRunsRepository;
}

/**
 * The last leg of every Custom Task already on the floor — the slots
 * those tasks are going to fill.
 *
 * Only Custom Tasks. A Trolley Task delivering to a warehouse node also
 * takes the slot, but it books its destination through its own
 * bookkeeping, and reading its route here would double-count it.
 */
async function loadClaimedDropCodes(deps: BinDeps): Promise<Set<string>> {
  const taskPaths =
    await deps.customTaskRunsRepository.findActiveDispatchedTaskPaths();
  const codes = new Set<string>();
  for (const taskPath of taskPaths) {
    const legs = taskPath.split(',').map((leg) => leg.trim());
    const pickup = legs[0];
    const drop = legs[legs.length - 1];
    // A round trip ends where it began: it gives the slot back rather
    // than consuming one, so it claims nothing.
    if (drop && drop !== pickup) codes.add(drop);
  }
  return codes;
}

/** Active Warehouse Location codes and what they hold — no RCS involved. */
async function loadWarehouseCodes(deps: BinDeps): Promise<{
  warehouseCodes: Set<string>;
  finishGoodCodes: Set<string>;
  recentlyEmptiedCodes: Set<string>;
}> {
  const { items } = await deps.warehouseLocationsRepository.findAll({
    page: 1,
    limit: 1000,
    sortBy: 'name',
    sortOrder: 'asc',
  });
  const active = items.filter(
    (location) => location.isActive && !location.deletedAt,
  );
  return {
    warehouseCodes: new Set(
      active.map((location) => location.iRaypleLocationCode),
    ),
    finishGoodCodes: new Set(
      active
        .filter((location) => location.binContent === 'FINISH_GOOD')
        .map((location) => location.iRaypleLocationCode),
    ),
    recentlyEmptiedCodes: new Set(
      active
        .filter((location) => location.pickedEmptyAt != null)
        .map((location) => location.iRaypleLocationCode),
    ),
  };
}

async function loadStockStatus(
  deps: BinDeps,
): Promise<Map<string, string | number>> {
  const { items: maps } = await deps.factoryMapsRepository.findAll({
    page: 1,
    limit: 100,
    sortBy: 'name',
    sortOrder: 'asc',
  });
  const areaIds = maps
    .map((map) => map.areaNumber)
    .filter((areaNumber): areaNumber is number => areaNumber != null);

  // No area means nothing to ask RCS about, so every code stays unknown —
  // which the rule reads as ready, the same fail-open as everywhere else.
  return areaIds.length
    ? deps.rcsStockStatusService.getStockStatusByCode(areaIds)
    : new Map<string, string | number>();
}

/** Both halves, for callers judging many routes against one fetch. */
export async function loadRouteBinContext(
  deps: BinDeps,
): Promise<RouteBinContext> {
  const { warehouseCodes, finishGoodCodes, recentlyEmptiedCodes } =
    await loadWarehouseCodes(deps);
  const [byCode, claimedDropCodes] = await Promise.all([
    loadStockStatus(deps),
    loadClaimedDropCodes(deps),
  ]);
  return {
    warehouseCodes,
    finishGoodCodes,
    recentlyEmptiedCodes,
    claimedDropCodes,
    byCode,
  };
}

export async function checkRouteBins(
  deps: BinDeps,
  route: string[],
): Promise<RouteBinVerdict> {
  if (route.length === 0) return { ready: true };

  const { warehouseCodes, finishGoodCodes, recentlyEmptiedCodes } =
    await loadWarehouseCodes(deps);
  const pickup = route[0];
  const drop = route[route.length - 1];

  // Neither end is a tracked bin, so RCS has nothing to say about this
  // route — skip the call rather than make it and ignore the answer.
  if (!warehouseCodes.has(pickup) && !warehouseCodes.has(drop)) {
    return { ready: true };
  }

  const [byCode, claimedDropCodes] = await Promise.all([
    loadStockStatus(deps),
    loadClaimedDropCodes(deps),
  ]);

  return evaluateRouteBins(route, {
    warehouseCodes,
    finishGoodCodes,
    recentlyEmptiedCodes,
    claimedDropCodes,
    byCode,
  });
}
