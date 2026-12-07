import { ForbiddenException } from '@nestjs/common';
import { LineStatusKind } from '@prisma/client';
import { RaiseLineStatusUseCase } from './raise-line-status.use-case';

// The group arrives in the request body, so the only thing standing
// between any signed-in operator and announcing a changeover on a line
// they have never worked is the check these cover.

const USER = 'user-1';

// Only the four this feature reads. The real use case asks for every
// setting and picks from the result, so a partial stand-in is enough.
const SETTINGS = {
  'line.label.runningLh': 'SAAT INI RUNNING LH',
  'line.label.runningRh': 'SAAT INI RUNNING RH',
  'line.label.changeLh': 'REQUEST GANTI LH',
  'line.label.changeRh': 'REQUEST GANTI RH',
};

interface AssignedTask {
  groupName: string | null;
  lineStatusEnabled: boolean;
  lineLabelRunningLh?: string | null;
  lineLabelChangeRh?: string | null;
}

function build(assigned: AssignedTask[]) {
  const upsert = jest.fn().mockImplementation((groupName, kind) =>
    Promise.resolve({
      id: 'line-status-1',
      groupName,
      kind,
      raisedById: USER,
      createdAt: new Date('2026-11-06T07:00:00Z'),
      updatedAt: new Date('2026-11-06T07:00:00Z'),
      raisedBy: { id: USER, username: 'opr', fullName: 'Operator Satu' },
    }),
  );
  const publish = jest.fn();

  const useCase = new RaiseLineStatusUseCase(
    { findAll: jest.fn(), upsert, clear: jest.fn() },
    {
      findAssignedToUser: jest.fn().mockResolvedValue(assigned),
    } as never,
    { publish } as never,
    { execute: jest.fn().mockResolvedValue(SETTINGS) } as never,
  );

  return { useCase, upsert, publish };
}

describe('RaiseLineStatusUseCase', () => {
  it('announces for a group the operator works that has the buttons on', async () => {
    const { useCase, upsert, publish } = build([
      { groupName: 'WRL31', lineStatusEnabled: true },
    ]);

    const result = await useCase.execute(
      USER,
      'WRL31',
      LineStatusKind.RUNNING_LH,
    );

    expect(upsert).toHaveBeenCalledWith('WRL31', 'RUNNING_LH', USER);
    expect(publish).toHaveBeenCalledWith('line-status');
    expect(result).toEqual({
      groupName: 'WRL31',
      kind: 'RUNNING_LH',
      label: 'SAAT INI RUNNING LH',
      raisedBy: 'Operator Satu',
      at: '2026-11-06T07:00:00.000Z',
    });
  });

  // The reply is what the phone puts in its confirmation toast, so it has
  // to read as the button the operator actually pressed, not as the
  // factory-wide default that button has been renamed away from.
  it("answers with this group's own wording when it has set some", async () => {
    const { useCase } = build([
      {
        groupName: 'WRL31',
        lineStatusEnabled: true,
        lineLabelRunningLh: 'SAAT INI RUNNING CHA',
      },
    ]);

    const result = await useCase.execute(
      USER,
      'WRL31',
      LineStatusKind.RUNNING_LH,
    );

    expect(result).toMatchObject({ label: 'SAAT INI RUNNING CHA' });
  });

  // Renaming one button must leave the other three alone — that is the
  // whole reason the wording is four columns and not one pair of sides.
  it('leaves the other three buttons on the App Settings wording', async () => {
    const { useCase } = build([
      {
        groupName: 'WRL31',
        lineStatusEnabled: true,
        lineLabelChangeRh: 'REQUEST TOW',
      },
    ]);

    await expect(
      useCase.execute(USER, 'WRL31', LineStatusKind.RUNNING_RH),
    ).resolves.toMatchObject({ label: 'SAAT INI RUNNING RH' });
    await expect(
      useCase.execute(USER, 'WRL31', LineStatusKind.CHANGE_RH),
    ).resolves.toMatchObject({ label: 'REQUEST TOW' });
  });

  // A group's wording is repeated on every task in it, because there is no
  // group row to hold it. A member left blank must not blank out what
  // another member already set.
  it('takes the first member that filled the wording in', async () => {
    const { useCase } = build([
      { groupName: 'WRL31', lineStatusEnabled: true },
      {
        groupName: 'WRL31',
        lineStatusEnabled: true,
        lineLabelRunningLh: 'SAAT INI RUNNING CHA',
      },
    ]);

    await expect(
      useCase.execute(USER, 'WRL31', LineStatusKind.RUNNING_LH),
    ).resolves.toMatchObject({ label: 'SAAT INI RUNNING CHA' });
  });

  it('refuses a group the operator has no task in', async () => {
    const { useCase, upsert } = build([
      { groupName: 'WRL23L', lineStatusEnabled: true },
    ]);

    await expect(
      useCase.execute(USER, 'WRL31', LineStatusKind.CHANGE_RH),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(upsert).not.toHaveBeenCalled();
  });

  // Switching the flag off is how an admin retires the buttons. The picker
  // stops drawing them, but a phone left open on the old page would still
  // have them on screen, so the press has to be refused here too.
  it('refuses a group whose buttons were switched off', async () => {
    const { useCase, upsert } = build([
      { groupName: 'WRL31', lineStatusEnabled: false },
    ]);

    await expect(
      useCase.execute(USER, 'WRL31', LineStatusKind.RUNNING_LH),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(upsert).not.toHaveBeenCalled();
  });

  // "Other" in the picker is the bucket for tasks with no group at all, so
  // it is not a line and cannot be announced for even by name.
  it('refuses when the operator only has ungrouped tasks', async () => {
    const { useCase, upsert } = build([
      { groupName: null, lineStatusEnabled: true },
    ]);

    await expect(
      useCase.execute(USER, 'Other', LineStatusKind.RUNNING_RH),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(upsert).not.toHaveBeenCalled();
  });
});
