import {
  BadGatewayException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as http from 'http';
import * as https from 'https';
import { URL } from 'url';
import type { TaskWithRelations } from '../repositories/task-repository.interface';

export interface TaskOrderDetail {
  taskPath: string;
  /**
   * The AMR to run this leg on, as its device serial (Robot
   * .amrDeviceSerialNo) — the same identifier cancelTask calls
   * deviceNumber.
   *
   * Omitted is the normal case and means "RCS picks". Sent, RCS is being
   * told which robot, which is only ever what an operator asked for by
   * hand: nothing in this app chooses a robot on its own.
   */
  deviceNum?: string;
}

export interface TaskOrderPayload {
  modelProcessCode: string;
  priority: number;
  fromSystem: string;
  orderId: string;
  taskOrderDetail: TaskOrderDetail[];
}

/** Payload RCS expects at TASK_CANCEL_ORDER_URL (/ics/out/task/cancelTask). */
export interface CancelTaskOrderPayload {
  orderId: string;
  /** The robot's device serial (Robot.amrDeviceSerialNo); '' if unassigned. */
  deviceNumber: string;
}

/**
 * Payload RCS expects at CONTINUE_TASK (/ics/out/task/continueTask).
 *
 * Just the order id — RCS already knows which node of that order it is
 * holding, so there is nothing else to tell it.
 */
export interface ContinueTaskOrderPayload {
  orderId: string;
}

export interface ExternalOrderInfo {
  OrderId?: string | number;
  orderId?: string | number;
  FixedRobotId?: string | number;
  fixedRobotId?: string | number;
  OrderStatus?: string | number;
  orderStatus?: string | number;
}

export type TaskListItem = Omit<TaskWithRelations, 'status' | 'robot'> & {
  status: string;
  robot: { id: string; name: string } | null;
};

export interface TaskOrderStatusRow {
  subTaskSeq: number;
  qrContent: string;
}

function isTaskOrderStatusLike(item: unknown): item is TaskOrderStatusRow {
  return (
    !!item &&
    typeof item === 'object' &&
    'subTaskSeq' in item &&
    'qrContent' in item
  );
}

// Same envelope-shape uncertainty as the other RCS integrations — walk the
// payload for an array of subtask-progress rows, at any nesting depth. A
// single bare object (not wrapped in an array) is also accepted, since
// getTaskOrderStatus can respond with just the current step.
function findTaskOrderStatusArray(
  payload: unknown,
  depth = 0,
): TaskOrderStatusRow[] | null {
  if (depth > 6 || payload == null) return null;

  if (Array.isArray(payload)) {
    if (payload.length === 0) return payload as TaskOrderStatusRow[];
    const matching = payload.filter(isTaskOrderStatusLike).length;
    if (matching / payload.length >= 0.5) {
      return payload.filter(isTaskOrderStatusLike);
    }
    return null;
  }

  if (typeof payload === 'object') {
    const record = payload as Record<string, unknown>;
    for (const key of ['data', 'list', 'rows', 'result']) {
      if (key in record) {
        const found = findTaskOrderStatusArray(record[key], depth + 1);
        if (found && found.length > 0) return found;
      }
    }
    if (isTaskOrderStatusLike(payload)) return [payload];
    for (const value of Object.values(record)) {
      const found = findTaskOrderStatusArray(value, depth + 1);
      if (found && found.length > 0) return found;
    }
  }

  return null;
}

function isOrderLike(item: unknown): item is ExternalOrderInfo {
  return (
    !!item &&
    typeof item === 'object' &&
    ('OrderId' in item || 'orderId' in item)
  );
}

// Same envelope-shape uncertainty as the device-info endpoint (see
// robot-telemetry.service.ts) — walk the payload for an array that looks
// like a list of orders, at any nesting depth. A majority match (rather than
// every single item) tolerates the odd malformed/legacy entry in the list.
function findOrderArray(
  payload: unknown,
  depth = 0,
): ExternalOrderInfo[] | null {
  if (depth > 6 || payload == null) return null;

  if (Array.isArray(payload)) {
    if (payload.length === 0) return payload as ExternalOrderInfo[];
    const matching = payload.filter(isOrderLike).length;
    if (matching / payload.length >= 0.5) {
      return payload.filter(isOrderLike);
    }
    return null;
  }

  if (typeof payload === 'object') {
    // Check common envelope keys first so a genuine order array isn't
    // shadowed by an unrelated nested array elsewhere in the response.
    const record = payload as Record<string, unknown>;
    for (const key of ['data', 'list', 'orders', 'rows', 'result']) {
      if (key in record) {
        const found = findOrderArray(record[key], depth + 1);
        if (found && found.length > 0) return found;
      }
    }
    for (const value of Object.values(record)) {
      const found = findOrderArray(value, depth + 1);
      if (found && found.length > 0) return found;
    }
  }

  return null;
}

// Node's global fetch() (undici) fails silently against this AMR fleet server
// (see robot-telemetry.service.ts); raw http/https works, so we reuse the
// same low-level request pattern here.
function postJson(
  targetUrl: string,
  payload: unknown,
  timeoutMs: number,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = new URL(targetUrl);
    const client = url.protocol === 'https:' ? https : http;
    const body = JSON.stringify(payload);

    const request = client.request(
      {
        hostname: url.hostname,
        port: url.port || (url.protocol === 'https:' ? 443 : 80),
        path: `${url.pathname}${url.search}`,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body),
        },
        timeout: timeoutMs,
      },
      (response) => {
        let data = '';
        response.setEncoding('utf8');
        response.on('data', (chunk: string) => {
          data += chunk;
        });
        response.on('end', () => {
          const status = response.statusCode ?? 0;
          if (status < 200 || status >= 300) {
            reject(new Error(`responded with status ${status}`));
            return;
          }
          resolve(data);
        });
      },
    );

    request.on('timeout', () =>
      request.destroy(new Error('request timed out')),
    );
    request.on('error', reject);
    request.write(body);
    request.end();
  });
}

@Injectable()
export class TaskOrderService {
  private readonly logger = new Logger(TaskOrderService.name);

  constructor(private readonly configService: ConfigService) {}

  async addTask(payload: TaskOrderPayload): Promise<unknown> {
    const url = this.configService.get<string>('taskOrder.url');
    if (!url) {
      throw new ServiceUnavailableException('Task order URL is not configured');
    }

    this.logger.log(`POST ${url} — payload: ${JSON.stringify(payload)}`);

    let raw: string;
    try {
      raw = await postJson(url, payload, 5000);
    } catch (error) {
      this.logger.error(`Failed to reach task order endpoint: ${error}`);
      throw new BadGatewayException(
        `Failed to reach task order endpoint: ${error}`,
      );
    }

    this.logger.log(
      `Task order response for orderId ${payload.orderId}: ${raw}`,
    );

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      this.logger.error(`Task order endpoint returned invalid JSON: ${raw}`);
      throw new BadGatewayException(
        `Task order endpoint returned invalid JSON: ${error}`,
      );
    }

    this.assertRcsAccepted(parsed, 'Task order endpoint rejected the task');

    return parsed;
  }

  /**
   * Asks RCS to stop an order it is already running — the Cancel button on
   * All Tasks > Task Custom.
   *
   * `deviceNumber` is the robot's own device serial (Robot.amrDeviceSerialNo),
   * which RCS uses to identify which unit to stop. An order that has not been
   * assigned to a robot yet has none, so an empty string is sent and RCS
   * decides whether it can still cancel it.
   *
   * Throws on rejection rather than swallowing it: if RCS will not stop the
   * task, the caller must not go on to record it as cancelled.
   */
  async cancelTask(payload: CancelTaskOrderPayload): Promise<unknown> {
    const url = this.configService.get<string>('taskOrder.cancelUrl');
    if (!url) {
      throw new ServiceUnavailableException(
        'Task cancel URL is not configured',
      );
    }

    this.logger.log(`POST ${url} — payload: ${JSON.stringify(payload)}`);

    let raw: string;
    try {
      raw = await postJson(url, payload, 5000);
    } catch (error) {
      this.logger.error(`Failed to reach task cancel endpoint: ${error}`);
      throw new BadGatewayException(
        `Failed to reach task cancel endpoint: ${error}`,
      );
    }

    this.logger.log(
      `Task cancel response for orderId ${payload.orderId}: ${raw}`,
    );

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      this.logger.error(`Task cancel endpoint returned invalid JSON: ${raw}`);
      throw new BadGatewayException(
        `Task cancel endpoint returned invalid JSON: ${error}`,
      );
    }

    this.assertRcsAccepted(parsed, 'Task cancel endpoint rejected the request');

    return parsed;
  }

  /**
   * Tells RCS to carry on with an order it has parked at a node.
   *
   * Used to end the wait at a Trolley Task's transit stop. Unlike the other
   * calls here this one is driven by a timer rather than a person, so a
   * failure has nobody watching it — the caller is expected to leave the
   * order un-continued and try again rather than swallow the error.
   */
  async continueTask(payload: ContinueTaskOrderPayload): Promise<unknown> {
    const url = this.configService.get<string>('taskOrder.continueUrl');
    if (!url) {
      throw new ServiceUnavailableException(
        'Task continue URL is not configured',
      );
    }

    this.logger.log(`POST ${url} — payload: ${JSON.stringify(payload)}`);

    let raw: string;
    try {
      raw = await postJson(url, payload, 5000);
    } catch (error) {
      this.logger.error(`Failed to reach task continue endpoint: ${error}`);
      throw new BadGatewayException(
        `Failed to reach task continue endpoint: ${error}`,
      );
    }

    this.logger.log(
      `Task continue response for orderId ${payload.orderId}: ${raw}`,
    );

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      this.logger.error(`Task continue endpoint returned invalid JSON: ${raw}`);
      throw new BadGatewayException(
        `Task continue endpoint returned invalid JSON: ${error}`,
      );
    }

    this.assertRcsAccepted(
      parsed,
      'Task continue endpoint rejected the request',
    );

    return parsed;
  }

  /**
   * This RCS server can return HTTP 200 with a body that still signals
   * failure (e.g. { code: 2103, desc: "任务流程模板编号不存在" } when
   * modelProcessCode doesn't match a known template). Its own success code
   * is 1000, not 0 — any other code must be treated as a rejection.
   */
  private assertRcsAccepted(parsed: unknown, message: string): void {
    const RCS_SUCCESS_CODE = 1000;
    if (
      parsed &&
      typeof parsed === 'object' &&
      'code' in parsed &&
      typeof parsed.code === 'number' &&
      (parsed as { code: number }).code !== RCS_SUCCESS_CODE
    ) {
      const desc =
        'desc' in parsed ? String((parsed as { desc: unknown }).desc) : '';
      throw new BadGatewayException(
        `${message} (code ${(parsed as { code: number }).code}): ${desc}`,
      );
    }
  }

  /**
   * Live per-subtask progress for one order, straight from RCS — which
   * node/QR code each subTaskSeq of this order has actually reached so far.
   * The ground truth for "where did this order really end up" (RCS decides
   * its own route for Production->Warehouse Trolley Tasks and never reports
   * its choice back any other way — see ReceiveTaskStatusWebhookUseCase).
   * Resilient by design: a failure returns an empty list rather than
   * throwing, so callers can fall back to leaving a value unset instead of
   * guessing.
   */
  async getTaskOrderStatus(orderId: string): Promise<TaskOrderStatusRow[]> {
    const url = this.configService.get<string>('taskOrder.getStatusUrl');
    if (!url) {
      this.logger.warn('Task order status URL is not configured — skipping');
      return [];
    }

    const payload = { orderId };
    this.logger.log(`POST ${url} — payload: ${JSON.stringify(payload)}`);

    let raw: string;
    try {
      raw = await postJson(url, payload, 5000);
    } catch (error) {
      this.logger.warn(`Failed to reach task order status endpoint: ${error}`);
      return [];
    }

    this.logger.log(
      `Task order status response for orderId ${orderId}: ${raw}`,
    );

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      this.logger.warn(
        `Task order status endpoint returned invalid JSON: ${error}`,
      );
      return [];
    }

    const rows = findTaskOrderStatusArray(parsed) ?? [];
    if (rows.length === 0) {
      this.logger.warn(
        `Task order status response had no recognizable rows for orderId ${orderId}. Raw keys: ${
          parsed && typeof parsed === 'object'
            ? Object.keys(parsed).join(', ')
            : typeof parsed
        }`,
      );
    }

    return rows;
  }

  /**
   * Raw POST to the external order-list endpoint ({ areaId } JSON body).
   * Resilient by design — callers merge this onto our own DB-backed task
   * list, so a failure here should not break that read.
   */
  async getOrderList(areaId: number): Promise<ExternalOrderInfo[]> {
    const url = this.configService.get<string>('taskOrder.getOrderListUrl');
    if (!url) {
      this.logger.warn('Order list URL is not configured — skipping merge');
      return [];
    }

    this.logger.log(`POST ${url} — payload: ${JSON.stringify({ areaId })}`);

    let raw: string;
    try {
      raw = await postJson(url, { areaId }, 5000);
    } catch (error) {
      this.logger.warn(`Failed to reach order list endpoint: ${error}`);
      return [];
    }

    this.logger.log(`Order list response for areaId ${areaId}: ${raw}`);

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      this.logger.warn(`Order list endpoint returned invalid JSON: ${error}`);
      return [];
    }

    const orders = findOrderArray(parsed) ?? [];
    if (orders.length === 0) {
      this.logger.warn(
        `Order list response had no recognizable order array. Raw keys: ${
          parsed && typeof parsed === 'object'
            ? Object.keys(parsed).join(', ')
            : typeof parsed
        }`,
      );
    } else {
      this.logger.log(
        `Order list: found ${orders.length} order(s) — orderIds: ${orders
          .map((o) => o.OrderId ?? o.orderId)
          .join(', ')}`,
      );
    }

    return orders;
  }

  /**
   * Overlays live Robot/Status onto our own tasks by matching taskId against
   * the external OrderId — Task Action, Operator, and Created At stay as
   * recorded in our own database.
   */
  async mergeWithLiveOrders(
    tasks: TaskWithRelations[],
  ): Promise<TaskListItem[]> {
    if (tasks.length === 0) return [];

    const areaId = this.configService.get<number>('taskOrder.areaId') ?? 2;
    const orders = await this.getOrderList(areaId);
    const byOrderId = new Map(
      orders.map((order) => [String(order.OrderId ?? order.orderId), order]),
    );

    this.logger.log(
      `Matching ${tasks.length} task(s) against ${byOrderId.size} live order(s) — taskIds: ${tasks
        .map((t) => t.taskId)
        .join(', ')}`,
    );

    return tasks.map((task) => {
      const order = byOrderId.get(task.taskId);
      if (!order) {
        this.logger.debug(`No live order match for taskId ${task.taskId}`);
        return { ...task, status: task.status, robot: task.robot };
      }

      const fixedRobotId = order.FixedRobotId ?? order.fixedRobotId;
      const orderStatus = order.OrderStatus ?? order.orderStatus;

      return {
        ...task,
        status: orderStatus != null ? String(orderStatus) : task.status,
        robot:
          fixedRobotId != null
            ? { id: String(fixedRobotId), name: String(fixedRobotId) }
            : task.robot,
      };
    });
  }
}
