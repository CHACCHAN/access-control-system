-- CreateTable
CREATE TABLE "upstream_jobs" (
    "id" SERIAL NOT NULL,
    "kind" TEXT NOT NULL,
    "memberId" UUID NOT NULL,
    "payload" JSONB NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'pending',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "upstream_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "upstream_jobs_state_id_idx" ON "upstream_jobs"("state", "id");

-- CreateIndex
CREATE INDEX "upstream_jobs_memberId_kind_state_idx" ON "upstream_jobs"("memberId", "kind", "state");

-- AddForeignKey
ALTER TABLE "upstream_jobs" ADD CONSTRAINT "upstream_jobs_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "members"("id") ON DELETE CASCADE ON UPDATE CASCADE;
