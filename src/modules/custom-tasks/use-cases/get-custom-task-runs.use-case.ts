import { Inject, Injectable } from '@nestjs/common';
import { CustomTaskRunQueryDto } from '../dto/custom-task-run-query.dto';
import { CUSTOM_TASK_RUNS_REPOSITORY } from '../repositories/custom-task-run-repository.interface';
import type {
  CustomTaskRunKind,
  ICustomTaskRunsRepository,
} from '../repositories/custom-task-run-repository.interface';

@Injectable()
export class GetCustomTaskRunsUseCase {
  constructor(
    @Inject(CUSTOM_TASK_RUNS_REPOSITORY)
    private readonly customTaskRunsRepository: ICustomTaskRunsRepository,
  ) {}

  /**
   * `kind` is fixed by the route rather than read off the query, so the
   * Manual Task history cannot be widened into the registered one by
   * adding a parameter — the two are behind different permissions.
   */
  async execute(query: CustomTaskRunQueryDto, kind?: CustomTaskRunKind) {
    const { items, total } = await this.customTaskRunsRepository.findAll({
      ...query,
      kind,
    });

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
