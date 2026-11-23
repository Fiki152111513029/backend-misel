import { GroupLine } from '@prisma/client';

/**
 * A group plus how many locations are in it.
 *
 * The count rides along because the list is where someone decides whether
 * a group is still worth keeping, and "0 locations" is the answer that
 * makes that decision — fetching it per row from the page would be one
 * request each.
 */
export interface GroupLineWithCount extends GroupLine {
  locationCount: number;
}

export interface CreateGroupLineData {
  name: string;
  color?: string;
  isActive?: boolean;
}

export interface UpdateGroupLineData {
  name?: string;
  color?: string;
  isActive?: boolean;
}

export type GroupLineSortBy = 'name' | 'createdAt';
export type SortOrder = 'asc' | 'desc';

export interface FindAllGroupLinesParams {
  page: number;
  limit: number;
  search?: string;
  sortBy: GroupLineSortBy;
  sortOrder: SortOrder;
}

export interface FindAllGroupLinesResult {
  items: GroupLineWithCount[];
  total: number;
}

export const GROUP_LINES_REPOSITORY = 'GROUP_LINES_REPOSITORY';

export interface IGroupLinesRepository {
  findAll(params: FindAllGroupLinesParams): Promise<FindAllGroupLinesResult>;
  findById(id: string): Promise<GroupLineWithCount | null>;
  existsByName(name: string, excludeId?: string): Promise<boolean>;
  create(data: CreateGroupLineData): Promise<GroupLine>;
  update(id: string, data: UpdateGroupLineData): Promise<GroupLine>;
  softDelete(id: string): Promise<void>;
}
