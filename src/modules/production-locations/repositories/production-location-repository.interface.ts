import { ProductionLocation, ProductionLocationStatus } from '@prisma/client';

export interface CreateProductionLocationData {
  name: string;
  iRaypleLocationCode: string;
  isActive?: boolean;
  /** Which Group Line draws this location on the map; null for none. */
  groupLineId?: string | null;
}

export interface UpdateProductionLocationData {
  name?: string;
  iRaypleLocationCode?: string;
  isActive?: boolean;
  /**
   * Which Group Line draws this location on the map.
   *
   * undefined leaves it alone, null takes it out of its group — the two
   * go straight to Prisma, which draws the same distinction.
   */
  groupLineId?: string | null;
  status?: ProductionLocationStatus;
}

export type ProductionLocationSortBy = 'name' | 'createdAt';
export type SortOrder = 'asc' | 'desc';

export interface FindAllProductionLocationsParams {
  page: number;
  limit: number;
  search?: string;
  sortBy: ProductionLocationSortBy;
  sortOrder: SortOrder;
}

/**
 * A location with the Group Line it belongs to, if any.
 *
 * The group rides along rather than being looked up per row: the table
 * shows its name and its colour swatch, and the Factory Map needs the
 * colour to draw the block.
 */
export interface ProductionLocationWithGroup extends ProductionLocation {
  groupLine: { id: string; name: string; color: string } | null;
}

export interface FindAllProductionLocationsResult {
  items: ProductionLocationWithGroup[];
  total: number;
}

export const PRODUCTION_LOCATIONS_REPOSITORY = 'PRODUCTION_LOCATIONS_REPOSITORY';

export interface IProductionLocationsRepository {
  findAll(
    params: FindAllProductionLocationsParams,
  ): Promise<FindAllProductionLocationsResult>;
  findById(id: string): Promise<ProductionLocation | null>;
  existsByName(name: string, excludeId?: string): Promise<boolean>;
  existsByLocationCode(code: string, excludeId?: string): Promise<boolean>;
  existsActiveByLocationCode(code: string): Promise<boolean>;
  findActiveByLocationCode(code: string): Promise<ProductionLocation | null>;
  create(data: CreateProductionLocationData): Promise<ProductionLocation>;
  update(
    id: string,
    data: UpdateProductionLocationData,
  ): Promise<ProductionLocation>;
  softDelete(id: string): Promise<void>;
  /**
   * Soft-deletes several rows in one statement and reports how many it
   * actually touched.
   *
   * The count matters: ids that are already deleted, or were never there,
   * are silently not matched, so it is the only way the caller can tell a
   * partly-stale selection from a complete one.
   */
  softDeleteMany(ids: string[]): Promise<number>;
}
