import { Inject, Injectable } from '@nestjs/common';
import { GetAppSettingsUseCase } from '../../app-settings/use-cases/get-app-settings.use-case';
import { CONTROL_TASKS_REPOSITORY } from '../../control-tasks/repositories/control-task-repository.interface';
import type {
  ControlTaskLineLabels,
  IControlTasksRepository,
} from '../../control-tasks/repositories/control-task-repository.interface';
import { LINE_STATUSES_REPOSITORY } from '../repositories/line-status-repository.interface';
import type { ILineStatusesRepository } from '../repositories/line-status-repository.interface';
import { resolveLineLabel } from './resolve-line-label';
import { toLineStatusResponse } from './to-line-status-response';

/**
 * What every line is currently saying, for the Checking Area board.
 *
 * Not scoped to the caller: the whole point is that the warehouse sees all
 * the lines at once, which is the opposite of the Custom Task picker.
 */
@Injectable()
export class GetLineStatusesUseCase {
  constructor(
    @Inject(LINE_STATUSES_REPOSITORY)
    private readonly lineStatusesRepository: ILineStatusesRepository,
    @Inject(CONTROL_TASKS_REPOSITORY)
    private readonly controlTasksRepository: IControlTasksRepository,
    private readonly getAppSettings: GetAppSettingsUseCase,
  ) {}

  async execute() {
    // Three reads rather than a join: the statuses live in their own table
    // keyed by a free-text group name, so there is no relation to join on.
    const [statuses, labelSources, settings] = await Promise.all([
      this.lineStatusesRepository.findAll(),
      this.controlTasksRepository.findLineLabelSources(),
      this.getAppSettings.execute(),
    ]);

    const byGroup = new Map<string, ControlTaskLineLabels[]>();
    for (const task of labelSources) {
      if (!task.groupName) continue;
      const group = byGroup.get(task.groupName);
      if (group) group.push(task);
      else byGroup.set(task.groupName, [task]);
    }

    return statuses.map((status) =>
      toLineStatusResponse(
        status,
        // An empty list is normal, not a fault: the group may have been
        // renamed or retired since it last announced, and the row stays
        // until someone clears it. It falls back to App Settings.
        resolveLineLabel(
          status.kind,
          byGroup.get(status.groupName) ?? [],
          settings,
        ),
      ),
    );
  }
}
