import { Injectable } from '@nestjs/common';
import { GroupLine, Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  CreateGroupLineData,
  FindAllGroupLinesParams,
  FindAllGroupLinesResult,
  GroupLineWithCount,
  IGroupLinesRepository,
  UpdateGroupLineData,
} from './group-line-repository.interface';

const NOT_DELETED: Prisma.GroupLineWhereInput = { deletedAt: null };

// Soft-deleted locations are not in the group any more as far as anyone
// can see, so they must not be counted as if they were.
const COUNT_SELECT = {
  _count: {
    select: {
      warehouseLocations: { where: { deletedAt: null } },
      productionLocations: { where: { deletedAt: null } },
    },
  },
} satisfies Prisma.GroupLineInclude;

type GroupLineWithRawCount = GroupLine & {
  _count: { warehouseLocations: number; productionLocations: number };
};

/** Flattens the two per-table counts into the one number the UI shows. */
function withCount(row: GroupLineWithRawCount): GroupLineWithCount {
  const { _count, ...groupLine } = row;
  return {
    ...groupLine,
    locationCount: _count.warehouseLocations + _count.productionLocations,
  };
}

@Injectable()
export class GroupLineRepository implements IGroupLinesRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(
    params: FindAllGroupLinesParams,
  ): Promise<FindAllGroupLinesResult> {
    const where: Prisma.GroupLineWhereInput = {
      ...NOT_DELETED,
      ...(params.search
        ? { name: { contains: params.search, mode: 'insensitive' } }
        : {}),
    };

    const [items, total] = await this.prisma.$transaction([
      this.prisma.groupLine.findMany({
        where,
        include: COUNT_SELECT,
        orderBy: { [params.sortBy]: params.sortOrder },
        skip: (params.page - 1) * params.limit,
        take: params.limit,
      }),
      this.prisma.groupLine.count({ where }),
    ]);

    return { items: items.map(withCount), total };
  }

  async findById(id: string): Promise<GroupLineWithCount | null> {
    const row = await this.prisma.groupLine.findFirst({
      where: { id, ...NOT_DELETED },
      include: COUNT_SELECT,
    });
    return row ? withCount(row) : null;
  }

  async existsByName(name: string, excludeId?: string): Promise<boolean> {
    const count = await this.prisma.groupLine.count({
      where: {
        name,
        ...NOT_DELETED,
        ...(excludeId ? { id: { not: excludeId } } : {}),
      },
    });
    return count > 0;
  }

  create(data: CreateGroupLineData) {
    return this.prisma.groupLine.create({ data });
  }

  update(id: string, data: UpdateGroupLineData) {
    return this.prisma.groupLine.update({ where: { id }, data });
  }

  async softDelete(id: string): Promise<void> {
    // Its locations are released in the same transaction rather than left
    // pointing at a group nobody can see: the foreign key is ON DELETE SET
    // NULL, but a SOFT delete never fires that, so without this the map
    // would keep drawing a box for a group that has been deleted.
    await this.prisma.$transaction([
      this.prisma.warehouseLocation.updateMany({
        where: { groupLineId: id },
        data: { groupLineId: null },
      }),
      this.prisma.productionLocation.updateMany({
        where: { groupLineId: id },
        data: { groupLineId: null },
      }),
      this.prisma.groupLine.update({
        where: { id },
        data: { deletedAt: new Date() },
      }),
    ]);
  }
}
