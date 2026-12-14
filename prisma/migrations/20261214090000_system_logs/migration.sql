CREATE TABLE "SystemLog" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "category" TEXT NOT NULL, "action" TEXT NOT NULL,
  "severity" TEXT NOT NULL DEFAULT 'info', "outcome" TEXT NOT NULL,
  "actorId" TEXT, "actorName" TEXT NOT NULL, "actorType" TEXT NOT NULL DEFAULT 'admin',
  "workspaceId" INTEGER, "entityType" TEXT, "entityId" TEXT, "summary" TEXT NOT NULL,
  "requestId" TEXT, "correlationId" TEXT, "jobId" TEXT, "route" TEXT,
  "httpMethod" TEXT, "statusCode" INTEGER, "durationMs" INTEGER, "metadata" JSONB
);
CREATE INDEX "SystemLog_occurredAt_id_idx" ON "SystemLog"("occurredAt", "id");
CREATE INDEX "SystemLog_category_occurredAt_idx" ON "SystemLog"("category", "occurredAt");
CREATE INDEX "SystemLog_workspaceId_occurredAt_idx" ON "SystemLog"("workspaceId", "occurredAt");
CREATE INDEX "SystemLog_actorId_occurredAt_idx" ON "SystemLog"("actorId", "occurredAt");
CREATE INDEX "SystemLog_correlationId_idx" ON "SystemLog"("correlationId");
