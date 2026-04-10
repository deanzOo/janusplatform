/*
  Warnings:

  - Added the required column `natsUserJwt` to the `Application` table without a default value. This is not possible if the table is not empty.

*/
-- AlterTable
ALTER TABLE "Application" ADD COLUMN     "natsUserJwt" TEXT NOT NULL;
