import type { LineStatusWithRaiser } from '../repositories/line-status-repository.interface';

/**
 * The shape Checking Area reads.
 *
 * `label` is the wording of the button that raised this, resolved on the
 * server. It used to be the page's job, back when the four buttons were
 * named the same everywhere — now that each group names its own, working
 * it out on the page would mean giving the warehouse read access to every
 * control task just to find out what four buttons are called.
 *
 * The board still adds the line name itself: it watches every line at
 * once, so the label alone would not say whose.
 */
export interface LineStatusResponse {
  groupName: string;
  kind: string;
  label: string;
  raisedBy: string | null;
  at: string;
}

export function toLineStatusResponse(
  status: LineStatusWithRaiser,
  label: string,
): LineStatusResponse {
  return {
    groupName: status.groupName,
    kind: status.kind,
    label,
    raisedBy: status.raisedBy?.fullName ?? null,
    // updatedAt, not createdAt: the row is replaced in place on every
    // press, so createdAt is when the line first ever announced anything.
    at: status.updatedAt.toISOString(),
  };
}
