-- CreateTable
CREATE TABLE "group_lines" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "color" TEXT NOT NULL DEFAULT '#22C55E',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "group_lines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "group_lines_name_idx" ON "group_lines"("name");

-- CreateIndex
-- Partial, so a soft-deleted group's name can be reused — the same
-- convention every other master table here uses.
CREATE UNIQUE INDEX "group_lines_name_key" ON "group_lines"("name") WHERE "deletedAt" IS NULL;

-- AlterTable
-- Nullable with no default: every existing location stays ungrouped and
-- the map draws it exactly as before.
ALTER TABLE "warehouse_locations" ADD COLUMN "groupLineId" TEXT;
ALTER TABLE "production_locations" ADD COLUMN "groupLineId" TEXT;

-- CreateIndex
CREATE INDEX "warehouse_locations_groupLineId_idx" ON "warehouse_locations"("groupLineId");
CREATE INDEX "production_locations_groupLineId_idx" ON "production_locations"("groupLineId");

-- AddForeignKey
-- SET NULL, not CASCADE: deleting a group must ungroup its locations, never
-- delete them.
ALTER TABLE "warehouse_locations" ADD CONSTRAINT "warehouse_locations_groupLineId_fkey" FOREIGN KEY ("groupLineId") REFERENCES "group_lines"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "production_locations" ADD CONSTRAINT "production_locations_groupLineId_fkey" FOREIGN KEY ("groupLineId") REFERENCES "group_lines"("id") ON DELETE SET NULL ON UPDATE CASCADE;
