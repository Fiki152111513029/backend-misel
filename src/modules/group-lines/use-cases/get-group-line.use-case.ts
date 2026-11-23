import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { GROUP_LINES_REPOSITORY } from '../repositories/group-line-repository.interface';
import type { IGroupLinesRepository } from '../repositories/group-line-repository.interface';

@Injectable()
export class GetGroupLineUseCase {
  constructor(
    @Inject(GROUP_LINES_REPOSITORY)
    private readonly groupLinesRepository: IGroupLinesRepository,
  ) {}

  async execute(id: string) {
    const groupLine = await this.groupLinesRepository.findById(id);
    if (!groupLine) {
      throw new NotFoundException('Group Line not found');
    }
    return groupLine;
  }
}
