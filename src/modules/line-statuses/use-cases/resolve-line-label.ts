import { LineStatusKind } from '@prisma/client';
import type { AppSettingKey } from '../../app-settings/app-setting.keys';

/**
 * The wording columns one control task carries, plus the group it is in.
 *
 * Structural rather than imported from Prisma so the control-tasks module
 * can hand over a `select`ed subset without this file caring where the
 * rows came from.
 */
export interface LineLabelSource {
  lineLabelRunningLh: string | null;
  lineLabelRunningRh: string | null;
  lineLabelChangeLh: string | null;
  lineLabelChangeRh: string | null;
}

type LabelColumn = keyof LineLabelSource;

const COLUMN: Record<LineStatusKind, LabelColumn> = {
  RUNNING_LH: 'lineLabelRunningLh',
  RUNNING_RH: 'lineLabelRunningRh',
  CHANGE_LH: 'lineLabelChangeLh',
  CHANGE_RH: 'lineLabelChangeRh',
};

const FALLBACK: Record<LineStatusKind, AppSettingKey> = {
  RUNNING_LH: 'line.label.runningLh',
  RUNNING_RH: 'line.label.runningRh',
  CHANGE_LH: 'line.label.changeLh',
  CHANGE_RH: 'line.label.changeRh',
};

/**
 * What this group's button for `kind` says.
 *
 * First non-blank member wins, exactly how the picker resolves a group's
 * colour: the wording is stored on every task in the group because there
 * is no group row to put it on, so a member left blank must not blank out
 * what another member already set.
 *
 * Nothing set anywhere falls through to App Settings, which is what every
 * group did before this was per-group and what they all still do until an
 * admin types into one.
 */
export function resolveLineLabel(
  kind: LineStatusKind,
  tasksInGroup: LineLabelSource[],
  settings: Record<AppSettingKey, string>,
): string {
  for (const task of tasksInGroup) {
    const override = task[COLUMN[kind]]?.trim();
    if (override) return override;
  }
  return settings[FALLBACK[kind]];
}
