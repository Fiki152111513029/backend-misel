import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  ActiveAlarmInfo,
  AlarmDashboardStats,
  CreateRobotAlarmData,
  FindAllRobotAlarmsParams,
  FindAllRobotAlarmsResult,
  IRobotAlarmsRepository,
} from './robot-alarm-repository.interface';

// RCS's own severity scale — 1 = Tip, 2 = Alert, 3 = Emergency.
const EMERGENCY_GRADE = 3;

// Bounded by the 4-day retention window (see RobotAlarmRetentionService) —
// no device's latest alarm event can be older than that.
const RETENTION_WINDOW_MS = 4 * 24 * 60 * 60 * 1000;

/**
 * The alarm types the dashboard counts. Anything else RCS reports is
 * still stored and still listed on the Alarm Logs page, but left out of
 * the board.
 *
 * A fixed list rather than "everything": RCS emits a long tail of types
 * that mean nothing to this floor, and a board that counts all of them
 * reads as permanently on fire.
 */
const COUNTED_ALARM_TYPES = new Set([1, 3, 12, 21, 28]);

interface LatestAlarmRow {
  deviceNum: string | null;
  deviceName: string | null;
  alarmCode: string | null;
  alarmType: number | null;
  alarmDesc: string | null;
  alarmGrade: number | null;
  alarmStatus: number | null;
  areaId: number | null;
  receivedAt: Date;
}

@Injectable()
export class RobotAlarmRepository implements IRobotAlarmsRepository {
  constructor(private readonly prisma: PrismaService) {}

  async create(data: CreateRobotAlarmData): Promise<void> {
    await this.prisma.robotAlarm.create({ data });
  }

  async getDashboardStats(): Promise<AlarmDashboardStats> {
    const latestByKey = await this.getLatestAlarmByKey();
    const activeAlarms: ActiveAlarmInfo[] = [...latestByKey.values()]
      .filter((row) => row.alarmStatus === 0)
      .map((row) => ({
        deviceNum: row.deviceNum,
        deviceName: row.deviceName,
        alarmType: row.alarmType,
        alarmDesc: row.alarmDesc,
        alarmGrade: row.alarmGrade,
        areaId: row.areaId,
        receivedAt: row.receivedAt,
      }));

    const criticalCount = activeAlarms.filter(
      (alarm) => alarm.alarmGrade === EMERGENCY_GRADE,
    ).length;

    const zoneCounts = new Map<number, number>();
    for (const alarm of activeAlarms) {
      if (alarm.areaId === null) continue;
      zoneCounts.set(alarm.areaId, (zoneCounts.get(alarm.areaId) ?? 0) + 1);
    }
    const byZone = [...zoneCounts.entries()]
      .map(([areaId, count]) => ({ areaId, count }))
      .sort((a, b) => b.count - a.count);

    // By device, not by alarm. One robot carrying three alarms is one
    // robot in trouble, and that is the number someone glancing at the
    // board is actually asking for.
    const affectedRobots = new Set<string>();
    for (const alarm of activeAlarms) {
      const name = alarm.deviceName ?? alarm.deviceNum;
      if (name) affectedRobots.add(name);
    }
    const affectedRobotNames = [...affectedRobots].sort();

    return {
      criticalCount,
      byZone,
      activeAlarms,
      affectedRobotCount: affectedRobotNames.length,
      affectedRobotNames,
    };
  }

  // Shared "latest write per (deviceName, alarmCode|alarmType) key wins"
  // walk — findActiveDeviceNames() and getDashboardStats() both need this
  // same resolution, just projecting different fields out of it afterward.
  private async getLatestAlarmByKey(): Promise<Map<string, LatestAlarmRow>> {
    const retentionCutoff = new Date(Date.now() - RETENTION_WINDOW_MS);
    const rows = await this.prisma.robotAlarm.findMany({
      where: {
        receivedAt: { gte: retentionCutoff },
        deviceName: { not: null },
      },
      orderBy: { receivedAt: 'asc' },
      select: {
        deviceNum: true,
        deviceName: true,
        alarmCode: true,
        alarmType: true,
        alarmDesc: true,
        alarmGrade: true,
        alarmStatus: true,
        areaId: true,
        receivedAt: true,
      },
    });

    // Ascending order means the last write per key wins — that's this
    // alarm's most recent known state.
    //
    // Keyed on alarmType, not alarmCode. The two events that have to pair
    // up — the one raising the alarm (alarmStatus 0) and the one clearing
    // it (alarmStatus 1) — are matched by device and type, so the same
    // type reported twice for one device is one alarm, not two.
    //
    // The cost of the coarser key is real and worth stating: two genuinely
    // different alarms that happen to share a type on one robot collapse
    // into a single entry, and whichever clears first clears both.
    const latestByKey = new Map<string, LatestAlarmRow>();
    for (const row of rows) {
      if (row.alarmType === null || !COUNTED_ALARM_TYPES.has(row.alarmType)) {
        continue;
      }
      const key = `${row.deviceName}::${row.alarmType}`;
      latestByKey.set(key, row);
    }
    return latestByKey;
  }

  async findAll(
    params: FindAllRobotAlarmsParams,
  ): Promise<FindAllRobotAlarmsResult> {
    const [items, total] = await this.prisma.$transaction([
      this.prisma.robotAlarm.findMany({
        orderBy: { receivedAt: 'desc' },
        skip: (params.page - 1) * params.limit,
        take: params.limit,
      }),
      this.prisma.robotAlarm.count(),
    ]);
    return { items, total };
  }

  async deleteOlderThan(cutoff: Date): Promise<number> {
    const result = await this.prisma.robotAlarm.deleteMany({
      where: { receivedAt: { lt: cutoff } },
    });
    return result.count;
  }

  findAllForDeviceNameUpTo(deviceName: string, upTo: Date) {
    return this.prisma.robotAlarm.findMany({
      where: { deviceName, receivedAt: { lt: upTo } },
      orderBy: { receivedAt: 'asc' },
    });
  }

  async findActiveDeviceNames(): Promise<string[]> {
    const latestByKey = await this.getLatestAlarmByKey();
    const activeDeviceNames = new Set<string>();
    for (const row of latestByKey.values()) {
      if (row.alarmStatus === 0 && row.deviceName) {
        activeDeviceNames.add(row.deviceName);
      }
    }
    return [...activeDeviceNames];
  }
}
