/*
  Warnings:

  - A unique constraint covering the columns `[apiKeyPrefix]` on the table `Tenant` will be added. If there are existing duplicate values, this will fail.

*/
-- AlterTable
ALTER TABLE "Tenant" ADD COLUMN     "apiKeyHash" TEXT,
ADD COLUMN     "apiKeyPrefix" TEXT;

-- CreateIndex
CREATE INDEX "FlagState_envId_idx" ON "FlagState"("envId");

-- CreateIndex
CREATE INDEX "FlagState_flagMetaId_idx" ON "FlagState"("flagMetaId");

-- CreateIndex
CREATE UNIQUE INDEX "Tenant_apiKeyPrefix_key" ON "Tenant"("apiKeyPrefix");
