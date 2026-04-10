/*
  Warnings:

  - You are about to drop the column `natsUserJwt` on the `Application` table. All the data in the column will be lost.
  - You are about to drop the column `natsUserPub` on the `Application` table. All the data in the column will be lost.
  - You are about to drop the column `natsUserSeed` on the `Application` table. All the data in the column will be lost.

*/
-- DropIndex
DROP INDEX "Application_natsUserPub_key";

-- AlterTable
ALTER TABLE "Application" DROP COLUMN "natsUserJwt",
DROP COLUMN "natsUserPub",
DROP COLUMN "natsUserSeed";

-- CreateTable
CREATE TABLE "Environment" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "natsUserPub" TEXT NOT NULL,
    "natsUserSeed" TEXT NOT NULL,
    "natsUserJwt" TEXT NOT NULL,

    CONSTRAINT "Environment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FlagMeta" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "description" TEXT,
    "type" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,

    CONSTRAINT "FlagMeta_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FlagState" (
    "id" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "envId" TEXT NOT NULL,
    "flagMetaId" TEXT NOT NULL,

    CONSTRAINT "FlagState_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Environment_natsUserPub_key" ON "Environment"("natsUserPub");

-- AddForeignKey
ALTER TABLE "Environment" ADD CONSTRAINT "Environment_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FlagMeta" ADD CONSTRAINT "FlagMeta_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FlagState" ADD CONSTRAINT "FlagState_envId_fkey" FOREIGN KEY ("envId") REFERENCES "Environment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FlagState" ADD CONSTRAINT "FlagState_flagMetaId_fkey" FOREIGN KEY ("flagMetaId") REFERENCES "FlagMeta"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
