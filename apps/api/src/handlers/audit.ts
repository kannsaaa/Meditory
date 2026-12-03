import { APIGatewayProxyEventV2 } from 'aws-lambda';
import { QueryCommand } from '@aws-sdk/lib-dynamodb';
import {
  TABLE_NAMES,
  AUDIT_ACTION,
  CANONICAL_DRUG_CATALOG,
  AuditLogEntry,
  AuditSummaryStats,
  GetAuditLogsResponse,
  VerifyAuditChainResponse,
  InventoryItem,
} from '@meditory/shared';
import { docClient, computeAuditSha256 } from '../shared/ddb.js';
import { getAuthenticatedSession, enforceClinicScope } from '../authorizer/index.js';
import { successResponse, badRequest, unauthorized, forbidden } from '../shared/response.js';

function encodeCursor(key?: Record<string, unknown>): string | null {
  if (!key) return null;
  return Buffer.from(JSON.stringify(key), 'utf8').toString('base64url');
}

function decodeCursor(cursor?: string): Record<string, unknown> | undefined {
  if (!cursor) return undefined;
  const raw = Buffer.from(cursor, 'base64url').toString('utf8');
  return JSON.parse(raw) as Record<string, unknown>;
}

/**
 * GET /clinic/audit
 * Returns the immutable audit trail of dispensing and restocking events for the caller's clinic.
 * Supports query params: ?type=ALL|DISPENSE|RESTOCK|ADJUSTMENT&limit=50&cursor=...
 */
export async function auditHandler(event: APIGatewayProxyEventV2) {
  const session = getAuthenticatedSession(event);
  if (!session) {
    return unauthorized();
  }

  const queryFacilityId = event.queryStringParameters?.facilityId;
  if (queryFacilityId) {
    try {
      enforceClinicScope(session, queryFacilityId);
    } catch {
      return forbidden(`Access denied. You cannot view the audit log of clinic ${queryFacilityId}.`);
    }
  }

  const facilityId = queryFacilityId && session.role === 'admin' ? queryFacilityId : session.facilityId;
  const typeParam = (event.queryStringParameters?.type || 'ALL').toUpperCase();
  const validTypes = new Set(['ALL', AUDIT_ACTION.DISPENSE, AUDIT_ACTION.RESTOCK, AUDIT_ACTION.ADJUSTMENT]);
  if (!validTypes.has(typeParam)) {
    return badRequest(`Invalid audit filter type '${typeParam}'.`);
  }

  const rawLimit = event.queryStringParameters?.limit ? parseInt(event.queryStringParameters.limit, 10) : 50;
  const limit = Number.isFinite(rawLimit) ? Math.min(200, Math.max(1, rawLimit)) : 50;

  let exclusiveStartKey: Record<string, unknown> | undefined;
  if (event.queryStringParameters?.cursor) {
    try {
      exclusiveStartKey = decodeCursor(event.queryStringParameters.cursor);
    } catch {
      return badRequest('Invalid pagination cursor.');
    }
  }

  // 1. Fetch paginated audit logs (scanning forward through pages when filtered so page size is honored)
  const logs: AuditLogEntry[] = [];
  let currentStartKey = exclusiveStartKey;
  let lastEvaluatedKey: Record<string, unknown> | undefined;

  do {
    const queryInput: any = {
      TableName: TABLE_NAMES.AUDIT_LOGS,
      KeyConditionExpression: 'facilityId = :fId',
      ExpressionAttributeValues: {
        ':fId': facilityId,
      },
      ScanIndexForward: false,
      Limit: limit - logs.length,
      ExclusiveStartKey: currentStartKey,
    };

    if (typeParam !== 'ALL') {
      queryInput.FilterExpression = '#act = :actionType';
      queryInput.ExpressionAttributeNames = { '#act': 'action' };
      queryInput.ExpressionAttributeValues[':actionType'] = typeParam;
    }

    const pageRes = await docClient.send(new QueryCommand(queryInput));
    const pageItems = (pageRes.Items || []) as AuditLogEntry[];
    logs.push(...pageItems);
    lastEvaluatedKey = pageRes.LastEvaluatedKey as Record<string, unknown> | undefined;
    currentStartKey = lastEvaluatedKey;
  } while (logs.length < limit && lastEvaluatedKey);

  // 2. Compute authoritative facility-wide KPI summary (routine vs emergency dispenses, restocks, totals)
  const criticalDrugIds = new Set<string>(
    CANONICAL_DRUG_CATALOG.filter((d) => d.isCritical).map((d) => d.id)
  );
  try {
    const invRes = await docClient.send(
      new QueryCommand({
        TableName: TABLE_NAMES.INVENTORY,
        KeyConditionExpression: 'facilityId = :fId',
        ExpressionAttributeValues: { ':fId': facilityId },
        ProjectionExpression: 'drugId, isCritical',
      })
    );
    for (const inv of (invRes.Items || []) as Pick<InventoryItem, 'drugId' | 'isCritical'>[]) {
      if (inv.isCritical) criticalDrugIds.add(inv.drugId);
    }
  } catch {
    // fallback to canonical critical drug catalog
  }

  const summary: AuditSummaryStats = {
    totalTransactions: 0,
    totalDispensedUnits: 0,
    routineDispensedUnits: 0,
    emergencyDispensedUnits: 0,
    totalRestockedUnits: 0,
    restockBatchCount: 0,
  };

  let summaryStartKey: Record<string, unknown> | undefined;
  do {
    const sumRes = await docClient.send(
      new QueryCommand({
        TableName: TABLE_NAMES.AUDIT_LOGS,
        KeyConditionExpression: 'facilityId = :fId',
        ExpressionAttributeValues: { ':fId': facilityId },
        ProjectionExpression: '#act, delta, drugId',
        ExpressionAttributeNames: { '#act': 'action' },
        ExclusiveStartKey: summaryStartKey,
      })
    );
    for (const row of (sumRes.Items || []) as Pick<AuditLogEntry, 'action' | 'delta' | 'drugId'>[]) {
      summary.totalTransactions++;
      if (row.action === AUDIT_ACTION.DISPENSE) {
        const units = Math.abs(Number(row.delta) || 0);
        summary.totalDispensedUnits += units;
        if (criticalDrugIds.has(row.drugId)) {
          summary.emergencyDispensedUnits += units;
        } else {
          summary.routineDispensedUnits += units;
        }
      } else if (row.action === AUDIT_ACTION.RESTOCK) {
        const units = Math.max(0, Number(row.delta) || 0);
        summary.totalRestockedUnits += units;
        summary.restockBatchCount++;
      }
    }
    summaryStartKey = sumRes.LastEvaluatedKey as Record<string, unknown> | undefined;
  } while (summaryStartKey);

  const nextCursor = encodeCursor(lastEvaluatedKey);

  const responsePayload: GetAuditLogsResponse = {
    facilityId,
    logs,
    nextCursor,
    hasMore: Boolean(nextCursor),
    summary,
  };

  return successResponse(responsePayload);
}

/**
 * GET /clinic/audit/verify
 * Recomputes SHA-256 digests and verifies chronological hash chaining across all facility audit records.
 */
export async function verifyAuditChainHandler(event: APIGatewayProxyEventV2) {
  const session = getAuthenticatedSession(event);
  if (!session) {
    return unauthorized();
  }

  const queryFacilityId = event.queryStringParameters?.facilityId;
  if (queryFacilityId) {
    try {
      enforceClinicScope(session, queryFacilityId);
    } catch {
      return forbidden(`Access denied. You cannot verify the audit log of clinic ${queryFacilityId}.`);
    }
  }

  const facilityId = queryFacilityId && session.role === 'admin' ? queryFacilityId : session.facilityId;

  const allEntries: AuditLogEntry[] = [];
  let startKey: Record<string, unknown> | undefined;
  do {
    const res = await docClient.send(
      new QueryCommand({
        TableName: TABLE_NAMES.AUDIT_LOGS,
        KeyConditionExpression: 'facilityId = :fId',
        ExpressionAttributeValues: { ':fId': facilityId },
        ScanIndexForward: true, // Chronological order for chain verification
        ExclusiveStartKey: startKey,
      })
    );
    allEntries.push(...((res.Items || []) as AuditLogEntry[]));
    startKey = res.LastEvaluatedKey as Record<string, unknown> | undefined;
  } while (startKey);

  const tamperedEntries: Array<{ id?: string; timestamp: string; reason: string }> = [];
  let verifiedCount = 0;

  for (let i = 0; i < allEntries.length; i++) {
    const entry = allEntries[i];
    if (!entry.sha256Hash) {
      tamperedEntries.push({
        id: entry.id,
        timestamp: entry.timestamp,
        reason: 'Missing SHA-256 integrity digest',
      });
      continue;
    }

    const expectedHash = computeAuditSha256(entry);
    if (entry.sha256Hash !== expectedHash) {
      tamperedEntries.push({
        id: entry.id,
        timestamp: entry.timestamp,
        reason: 'SHA-256 digest mismatch (record modified after commit)',
      });
      continue;
    }

    if (i > 0 && entry.previousHash && entry.previousHash !== 'GENESIS') {
      const prevEntry = allEntries[i - 1];
      if (prevEntry.sha256Hash && entry.previousHash !== prevEntry.sha256Hash) {
        tamperedEntries.push({
          id: entry.id,
          timestamp: entry.timestamp,
          reason: 'Previous hash link mismatch in chronological chain',
        });
        continue;
      }
    }

    verifiedCount++;
  }

  const responsePayload: VerifyAuditChainResponse = {
    valid: tamperedEntries.length === 0,
    facilityId,
    totalChecked: allEntries.length,
    verifiedCount,
    tamperedCount: tamperedEntries.length,
    tamperedEntries,
    verifiedAt: new Date().toISOString(),
  };

  return successResponse(responsePayload);
}
