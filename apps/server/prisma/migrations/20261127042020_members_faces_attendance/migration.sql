-- CreateEnum
CREATE TYPE "AttendanceStatus" AS ENUM ('present', 'away', 'left');

-- CreateTable
CREATE TABLE "members" (
    "id" UUID NOT NULL,
    "upstreamId" TEXT,
    "name" TEXT NOT NULL,
    "status" "AttendanceStatus" NOT NULL,
    "statusSince" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "iconUrl" TEXT,
    "raw" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "members_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "face_descriptors" (
    "id" SERIAL NOT NULL,
    "memberId" UUID NOT NULL,
    "vector" DOUBLE PRECISION[],
    "source" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "face_descriptors_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attendance_events" (
    "id" SERIAL NOT NULL,
    "memberId" UUID NOT NULL,
    "from" "AttendanceStatus",
    "to" "AttendanceStatus" NOT NULL,
    "trigger" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "attendance_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "members_upstreamId_key" ON "members"("upstreamId");

-- CreateIndex
CREATE INDEX "face_descriptors_memberId_idx" ON "face_descriptors"("memberId");

-- CreateIndex
CREATE INDEX "attendance_events_memberId_at_idx" ON "attendance_events"("memberId", "at");

-- AddForeignKey
ALTER TABLE "face_descriptors" ADD CONSTRAINT "face_descriptors_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "members"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_events" ADD CONSTRAINT "attendance_events_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "members"("id") ON DELETE CASCADE ON UPDATE CASCADE;
