-- CreateTable
CREATE TABLE "Tenant" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "natsAccountPub" TEXT NOT NULL,
    "natsAccountSeed" TEXT NOT NULL,
    "natsAccountJwt" TEXT NOT NULL,
    "natsUserPub" TEXT NOT NULL,
    "natsUserSeed" TEXT NOT NULL,
    "natsUserJwt" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Tenant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Application" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "natsUserPub" TEXT NOT NULL,
    "natsUserSeed" TEXT NOT NULL,

    CONSTRAINT "Application_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Tenant_natsAccountPub_key" ON "Tenant"("natsAccountPub");

-- CreateIndex
CREATE UNIQUE INDEX "Tenant_natsUserPub_key" ON "Tenant"("natsUserPub");

-- CreateIndex
CREATE UNIQUE INDEX "Application_natsUserPub_key" ON "Application"("natsUserPub");

-- AddForeignKey
ALTER TABLE "Application" ADD CONSTRAINT "Application_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
