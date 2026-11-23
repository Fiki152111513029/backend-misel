import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { isUniqueConstraintViolation } from '../../../common/utils/prisma-errors';
import { CreateWarehouseLocationDto } from '../dto/create-warehouse-location.dto';
import { GROUP_LINES_REPOSITORY } from '../../group-lines/repositories/group-line-repository.interface';
import type { IGroupLinesRepository } from '../../group-lines/repositories/group-line-repository.interface';
import { WAREHOUSE_LOCATIONS_REPOSITORY } from '../repositories/warehouse-location-repository.interface';
import type { IWarehouseLocationsRepository } from '../repositories/warehouse-location-repository.interface';

@Injectable()
export class CreateWarehouseLocationUseCase {
  constructor(
    @Inject(WAREHOUSE_LOCATIONS_REPOSITORY)
    private readonly warehouseLocationsRepository: IWarehouseLocationsRepository,
    @Inject(GROUP_LINES_REPOSITORY)
    private readonly groupLinesRepository: IGroupLinesRepository,
  ) {}

  async execute(dto: CreateWarehouseLocationDto) {
    const nameTaken = await this.warehouseLocationsRepository.existsByName(
      dto.name,
    );
    if (nameTaken) {
      throw new BadRequestException('Warehouse Location name already in use');
    }

    const codeTaken =
      await this.warehouseLocationsRepository.existsByLocationCode(
        dto.iRaypleLocationCode,
      );
    if (codeTaken) {
      throw new BadRequestException('iRayple Location Code already in use');
    }

    // Checked here rather than left to the foreign key: a bad id would
    // come back as a Prisma constraint error, which surfaces as a 500 with
    // nothing in it an admin could act on.
    if (dto.groupLineId) {
      const group = await this.groupLinesRepository.findById(dto.groupLineId);
      if (!group) {
        throw new BadRequestException('Group Line not found');
      }
    }

    try {
      return await this.warehouseLocationsRepository.create(dto);
    } catch (error) {
      if (isUniqueConstraintViolation(error)) {
        throw new BadRequestException(
          'A Warehouse Location with this name or code is already in use',
        );
      }
      throw error;
    }
  }
}
