import { Module } from '@nestjs/common';
import { GroupLinesModule } from '../group-lines/group-lines.module';
import { WarehouseLocationController } from './controllers/warehouse-location.controller';
import { WAREHOUSE_LOCATIONS_REPOSITORY } from './repositories/warehouse-location-repository.interface';
import { WarehouseLocationRepository } from './repositories/warehouse-location.repository';
import { CreateWarehouseLocationUseCase } from './use-cases/create-warehouse-location.use-case';
import { BulkDeleteWarehouseLocationsUseCase } from './use-cases/bulk-delete-warehouse-locations.use-case';
import { DeleteWarehouseLocationUseCase } from './use-cases/delete-warehouse-location.use-case';
import { GetWarehouseLocationUseCase } from './use-cases/get-warehouse-location.use-case';
import { GetWarehouseLocationsUseCase } from './use-cases/get-warehouse-locations.use-case';
import { UpdateWarehouseLocationUseCase } from './use-cases/update-warehouse-location.use-case';
import { ExportWarehouseLocationsUseCase } from './use-cases/export-warehouse-locations.use-case';
import { ImportWarehouseLocationsUseCase } from './use-cases/import-warehouse-locations.use-case';

@Module({
  // The create/update use-cases check that a Group Line exists before
  // pointing a location at it.
  imports: [GroupLinesModule],
  controllers: [WarehouseLocationController],
  providers: [
    {
      provide: WAREHOUSE_LOCATIONS_REPOSITORY,
      useClass: WarehouseLocationRepository,
    },
    CreateWarehouseLocationUseCase,
    GetWarehouseLocationsUseCase,
    GetWarehouseLocationUseCase,
    UpdateWarehouseLocationUseCase,
    DeleteWarehouseLocationUseCase,
    BulkDeleteWarehouseLocationsUseCase,
    ExportWarehouseLocationsUseCase,
    ImportWarehouseLocationsUseCase,
  ],
  exports: [WAREHOUSE_LOCATIONS_REPOSITORY],
})
export class WarehouseLocationsModule {}
