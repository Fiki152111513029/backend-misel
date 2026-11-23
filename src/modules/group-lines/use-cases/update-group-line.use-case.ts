import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { isUniqueConstraintViolation } from '../../../common/utils/prisma-errors';
import { UpdateGroupLineDto } from '../dto/update-group-line.dto';
import { GROUP_LINES_REPOSITORY } from '../repositories/group-line-repository.interface';
import type { IGroupLinesRepository } from '../repositories/group-line-repository.interface';

@Injectable()
export class UpdateGroupLineUseCase {
  constructor(
    @Inject(GROUP_LINES_REPOSITORY)
    private readonly groupLinesRepository: IGroupLinesRepository,
  ) {}

  async execute(id: string, dto: UpdateGroupLineDto) {
    const existing = await this.groupLinesRepository.findById(id);
    if (!existing) {
      throw new NotFoundException('Group Line not found');
    }

    if (dto.name && dto.name !== existing.name) {
      const nameTaken = await this.groupLinesRepository.existsByName(
        dto.name,
        id,
      );
      if (nameTaken) {
        throw new BadRequestException('Group Line name already in use');
      }
    }

    try {
      return await this.groupLinesRepository.update(id, dto);
    } catch (error) {
      if (isUniqueConstraintViolation(error)) {
        throw new BadRequestException('Group Line name already in use');
      }
      throw error;
    }
  }
}
