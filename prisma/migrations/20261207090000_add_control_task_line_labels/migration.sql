-- Per-group wording for the four line-status buttons.
--
-- Nullable with no default on purpose: null reads as "use the App
-- Setting", so every row that exists today keeps saying exactly what it
-- says now, and a group only diverges once someone fills these in.
ALTER TABLE "control_tasks" ADD COLUMN "lineLabelRunningLh" TEXT;
ALTER TABLE "control_tasks" ADD COLUMN "lineLabelRunningRh" TEXT;
ALTER TABLE "control_tasks" ADD COLUMN "lineLabelChangeLh" TEXT;
ALTER TABLE "control_tasks" ADD COLUMN "lineLabelChangeRh" TEXT;
