import { Inject, Injectable } from '@nestjs/common';
import { GroupLineQueryDto } from '../dto/group-line-query.dto';
import { GROUP_LINES_REPOSITORY } from '../repositories/group-line-repository.interface';
import type { IGroupLinesRepository } from '../repositories/group-line-repository.interface';

@Injectable()
export class GetGroupLinesUseCase {
  constructor(
    @Inject(GROUP_LINES_REPOSITORY)
    private readonly groupLinesRepository: IGroupLinesRepository,
  ) {}

  async execute(query: GroupLineQueryDto) {
    const { items, total } = await this.groupLinesRepository.findAll(query);

    return {
      items,
      meta: {
        total,
        page: query.page,
        limit: query.limit,
        totalPages: Math.ceil(total / query.limit),
      },
    };
  }
}
