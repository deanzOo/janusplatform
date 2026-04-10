/*
  Warnings:

  - A unique constraint covering the columns `[name,applicationId]` on the table `Environment` will be added. If there are existing duplicate values, this will fail.
  - A unique constraint covering the columns `[key,applicationId]` on the table `FlagMeta` will be added. If there are existing duplicate values, this will fail.

*/
-- CreateIndex
CREATE UNIQUE INDEX "Environment_name_applicationId_key" ON "Environment"("name", "applicationId");

-- CreateIndex
CREATE UNIQUE INDEX "FlagMeta_key_applicationId_key" ON "FlagMeta"("key", "applicationId");
