import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { isUniqueConstraintViolation } from '../../../common/utils/prisma-errors';
import { CreateGroupLineDto } from '../dto/create-group-line.dto';
import { GROUP_LINES_REPOSITORY } from '../repositories/group-line-repository.interface';
import type { IGroupLinesRepository } from '../repositories/group-line-repository.interface';

@Injectable()
export class CreateGroupLineUseCase {
  constructor(
    @Inject(GROUP_LINES_REPOSITORY)
    private readonly groupLinesRepository: IGroupLinesRepository,
  ) {}

  async execute(dto: CreateGroupLineDto) {
    const nameTaken = await this.groupLinesRepository.existsByName(dto.name);
    if (nameTaken) {
      throw new BadRequestException('Group Line name already in use');
    }

    try {
      return await this.groupLinesRepository.create(dto);
    } catch (error) {
      // The partial unique index is the real guard; the check above only
      // turns the common case into a readable message.
      if (isUniqueConstraintViolation(error)) {
        throw new BadRequestException('Group Line name already in use');
      }
      throw error;
    }
  }
}
