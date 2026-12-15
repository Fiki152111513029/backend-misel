-- When RCS accepted the run, as opposed to when the operator asked for it.
--
-- The node-claim window used to be measured from createdAt. For a run that
-- was parked waiting on a rack those two are far apart, so a run that had
-- waited longer than the window went out already expired and claimed
-- nothing -- and the next task queued on the same rack was released behind
-- it, sending two AMRs to one pallet.
ALTER TABLE "custom_task_runs" ADD COLUMN "dispatchedAt" TIMESTAMP(3);

-- Backfill. A row that is not currently held was sent to RCS at some point,
-- and its creation time is the closest record of when: for every such row
-- that was not parked first, the two are the same instant anyway. Rows still
-- holding a wait stamp were never sent, so they correctly stay null.
UPDATE "custom_task_runs"
SET "dispatchedAt" = "createdAt"
WHERE "waitingForBinAt" IS NULL;

CREATE INDEX "custom_task_runs_dispatchedAt_idx" ON "custom_task_runs"("dispatchedAt");
