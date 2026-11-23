import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { GROUP_LINES_REPOSITORY } from '../repositories/group-line-repository.interface';
import type { IGroupLinesRepository } from '../repositories/group-line-repository.interface';

@Injectable()
export class DeleteGroupLineUseCase {
  constructor(
    @Inject(GROUP_LINES_REPOSITORY)
    private readonly groupLinesRepository: IGroupLinesRepository,
  ) {}

  /**
   * Deletes the group even when locations are still in it.
   *
   * Refusing would make the delete button a puzzle — the admin would have
   * to go and unassign every location first, for a grouping that is purely
   * how the map is drawn. The repository releases them instead, so they go
   * back to being drawn on their own.
   */
  async execute(id: string) {
    const existing = await this.groupLinesRepository.findById(id);
    if (!existing) {
      throw new NotFoundException('Group Line not found');
    }

    await this.groupLinesRepository.softDelete(id);
    return { releasedLocations: existing.locationCount };
  }
}
