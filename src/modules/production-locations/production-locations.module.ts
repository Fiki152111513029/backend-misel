import { Module } from '@nestjs/common';
import { GroupLinesModule } from '../group-lines/group-lines.module';
import { ProductionLocationController } from './controllers/production-location.controller';
import { PRODUCTION_LOCATIONS_REPOSITORY } from './repositories/production-location-repository.interface';
import { ProductionLocationRepository } from './repositories/production-location.repository';
import { CreateProductionLocationUseCase } from './use-cases/create-production-location.use-case';
import { BulkDeleteProductionLocationsUseCase } from './use-cases/bulk-delete-production-locations.use-case';
import { DeleteProductionLocationUseCase } from './use-cases/delete-production-location.use-case';
import { GetProductionLocationUseCase } from './use-cases/get-production-location.use-case';
import { GetProductionLocationsUseCase } from './use-cases/get-production-locations.use-case';
import { UpdateProductionLocationUseCase } from './use-cases/update-production-location.use-case';
import { ExportProductionLocationsUseCase } from './use-cases/export-production-locations.use-case';
import { ImportProductionLocationsUseCase } from './use-cases/import-production-locations.use-case';

@Module({
  // The create/update use-cases check that a Group Line exists before
  // pointing a location at it.
  imports: [GroupLinesModule],
  controllers: [ProductionLocationController],
  providers: [
    {
      provide: PRODUCTION_LOCATIONS_REPOSITORY,
      useClass: ProductionLocationRepository,
    },
    CreateProductionLocationUseCase,
    GetProductionLocationsUseCase,
    GetProductionLocationUseCase,
    UpdateProductionLocationUseCase,
    DeleteProductionLocationUseCase,
    BulkDeleteProductionLocationsUseCase,
    ExportProductionLocationsUseCase,
    ImportProductionLocationsUseCase,
  ],
  exports: [PRODUCTION_LOCATIONS_REPOSITORY],
})
export class ProductionLocationsModule {}
