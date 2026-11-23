import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';

// Drops rows whose status has never been set — no Trolley Task has ever
// touched that location, so the Factory Map should show its plain node icon
// rather than an "empty" one.
function toStatusEntries(
  rows: { iRaypleLocationCode: string; status: 'EMPTY' | 'FULL' | null }[],
): { code: string; status: 'EMPTY' | 'FULL' }[] {
  return rows
    .filter(
      (row): row is typeof row & { status: 'EMPTY' | 'FULL' } =>
        row.status !== null,
    )
    .map((row) => ({ code: row.iRaypleLocationCode, status: row.status }));
}

export interface LocationCodesResult {
  // All real, named locations in the system — the Factory Map only marks
  // topology nodes whose content matches one of these codes, instead of
  // every alphanumeric-looking node in the raw export (which also includes
  // internal ids like "BASE0000" that aren't meaningful locations).
  codes: string[];
  // Subset of `codes` that belong to a Charger Area specifically, so the
  // Factory Map can render a distinct charger icon for those nodes instead
  // of the generic location icon.
  chargerCodes: string[];
  // Same, but for Parking Area — rendered with its own distinct icon.
  parkingCodes: string[];
  // Warehouse Location codes with their current occupancy (see
  // CreateTrolleyActivityUseCase) — the Factory Map shows a
  // full/empty-trolley icon on these nodes instead of the generic one.
  warehouseLocationStatuses: { code: string; status: 'EMPTY' | 'FULL' }[];
  // Same, but for Production Location codes (a trolley's fixed dropping
  // point in the Warehouse->Production direction).
  productionLocationStatuses: { code: string; status: 'EMPTY' | 'FULL' }[];
  // Every registered Warehouse Location code, whether or not it has ever
  // had a status set. The two `...Statuses` lists above drop rows with a
  // null status, so they cannot answer "is this code already registered?"
  // — which is exactly what the Factory Map form needs in order to leave
  // already-registered racks out of its import picker.
  warehouseCodes: string[];
  // Same, for Production Location.
  productionCodes: string[];
  /**
   * Group Lines and the location codes assigned to each, so the Factory
   * Map can draw one labelled block around them instead of a scatter of
   * identical node icons.
   *
   * Groups with no codes are left out: there is nothing to draw a box
   * around, and an empty group would otherwise render as a zero-sized
   * rectangle somewhere near the origin.
   */
  groups: { id: string; name: string; color: string; codes: string[] }[];
}

@Injectable()
export class GetLocationCodesUseCase {
  constructor(private readonly prisma: PrismaService) {}

  async execute(): Promise<LocationCodesResult> {
    const [
      quarantineAreas,
      eximLocations,
      emptyPalletLocations,
      productionLineAreas,
      chargerAreas,
      parkingAreas,
      warehouseLocations,
      productionLocations,
      groupLines,
    ] = await Promise.all([
      this.prisma.quarantineArea.findMany({
        where: { deletedAt: null },
        select: { iRaypleLocationCode: true },
      }),
      this.prisma.eximLocation.findMany({
        where: { deletedAt: null },
        select: { iRaypleLocationCode: true },
      }),
      this.prisma.emptyPalletLocation.findMany({
        where: { deletedAt: null },
        select: { iRaypleLocationCode: true },
      }),
      this.prisma.productionLineArea.findMany({
        where: { deletedAt: null },
        select: { iRaypleLocationCode: true },
      }),
      this.prisma.chargerArea.findMany({
        where: { deletedAt: null },
        select: { iRaypleLocationCode: true },
      }),
      this.prisma.parkingArea.findMany({
        where: { deletedAt: null },
        select: { iRaypleLocationCode: true },
      }),
      this.prisma.warehouseLocation.findMany({
        where: { deletedAt: null },
        select: {
          iRaypleLocationCode: true,
          status: true,
          groupLineId: true,
        },
      }),
      this.prisma.productionLocation.findMany({
        where: { deletedAt: null },
        select: {
          iRaypleLocationCode: true,
          status: true,
          groupLineId: true,
        },
      }),
      this.prisma.groupLine.findMany({
        where: { deletedAt: null, isActive: true },
        select: { id: true, name: true, color: true },
        orderBy: { name: 'asc' },
      }),
    ]);

    // Built from the locations rather than from the group's own relation:
    // the two location tables are already loaded above, so this costs
    // nothing extra, and it keeps the codes in one list per group whichever
    // table they came from.
    const codesByGroup = new Map<string, string[]>();
    for (const row of [...warehouseLocations, ...productionLocations]) {
      if (!row.groupLineId) continue;
      const bucket = codesByGroup.get(row.groupLineId);
      if (bucket) bucket.push(row.iRaypleLocationCode);
      else codesByGroup.set(row.groupLineId, [row.iRaypleLocationCode]);
    }

    const codes = [
      ...quarantineAreas,
      ...eximLocations,
      ...emptyPalletLocations,
      ...productionLineAreas,
      ...chargerAreas,
      ...parkingAreas,
      ...warehouseLocations,
      ...productionLocations,
    ].map((row) => row.iRaypleLocationCode);

    const chargerCodes = chargerAreas.map((row) => row.iRaypleLocationCode);
    const parkingCodes = parkingAreas.map((row) => row.iRaypleLocationCode);

    return {
      codes: [...new Set(codes)],
      chargerCodes: [...new Set(chargerCodes)],
      parkingCodes: [...new Set(parkingCodes)],
      warehouseLocationStatuses: toStatusEntries(warehouseLocations),
      productionLocationStatuses: toStatusEntries(productionLocations),
      warehouseCodes: [
        ...new Set(warehouseLocations.map((row) => row.iRaypleLocationCode)),
      ],
      productionCodes: [
        ...new Set(productionLocations.map((row) => row.iRaypleLocationCode)),
      ],
      groups: groupLines
        .map((group) => ({
          ...group,
          codes: codesByGroup.get(group.id) ?? [],
        }))
        .filter((group) => group.codes.length > 0),
    };
  }
}
