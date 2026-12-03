import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';
import {
  DynamoDBClient,
  CreateTableCommand,
  DescribeTableCommand,
  ResourceNotFoundException,
} from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { TABLE_NAMES, INDEX_NAMES, AuditLogEntry } from '@meditory/shared';

let envLoaded = false;

/**
 * Loads monorepo root .env when running locally so DYNAMODB_ENDPOINT, JWT_SECRET, etc. are available
 * regardless of whether the process started in workspace root or apps/api.
 */
export function loadEnv(): void {
  if (envLoaded) return;
  envLoaded = true;

  const candidates = [
    path.resolve(process.cwd(), '.env'),
    path.resolve(process.cwd(), '../../.env'),
    path.resolve(__dirname, '../../../../.env'),
    path.resolve(__dirname, '../../../.env'),
  ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      dotenv.config({ path: candidate });
      break;
    }
  }
}

loadEnv();

let lastAuditTimestampMs = 0;

/**
 * Generates a strictly monotonic, collision-safe ISO-8601 timestamp string
 * for Meditory_AuditLogs sort keys under rapid or batched writes.
 */
export function nextUniqueAuditTimestamp(baseMs: number = Date.now()): string {
  const monotonicMs = Math.max(baseMs, lastAuditTimestampMs + 1);
  lastAuditTimestampMs = monotonicMs;
  const iso = new Date(monotonicMs).toISOString();
  const microSuffix = String(Math.floor(Math.random() * 1000)).padStart(3, '0');
  return `${iso.slice(0, -1)}${microSuffix}Z`;
}

/**
 * Generates a unique audit transaction identifier
 */
export function generateAuditId(timestamp: string): string {
  const compact = timestamp.replace(/[-:T.Z]/g, '').slice(0, 14);
  const rand = crypto.randomBytes(2).toString('hex').toUpperCase();
  return `AUD-${compact}-${rand}`;
}

/**
 * Computes a deterministic SHA-256 digest over an audit log entry's canonical fields.
 */
export function computeAuditSha256(entry: Omit<AuditLogEntry, 'sha256Hash'>): string {
  const canonical = JSON.stringify({
    id: entry.id || '',
    facilityId: entry.facilityId,
    timestamp: entry.timestamp,
    action: entry.action,
    delta: entry.delta,
    previousQuantity: entry.previousQuantity,
    newQuantity: entry.newQuantity,
    drugId: entry.drugId,
    drugName: entry.drugName,
    workerId: entry.workerId,
    workerName: entry.workerName,
    dispensedTo: entry.dispensedTo || '',
    patientName: entry.patientName || '',
    notes: entry.notes || '',
    batchNumber: entry.batchNumber || '',
    previousHash: entry.previousHash || 'GENESIS',
  });
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

/**
 * Fetches the most recent SHA-256 digest for a facility's audit chain (returns 'GENESIS' if empty).
 */
export async function getLatestAuditHash(facilityId: string): Promise<string> {
  try {
    const res = await docClient.send(
      new QueryCommand({
        TableName: TABLE_NAMES.AUDIT_LOGS,
        KeyConditionExpression: 'facilityId = :fId',
        ExpressionAttributeValues: { ':fId': facilityId },
        ScanIndexForward: false,
        Limit: 1,
        ProjectionExpression: 'sha256Hash',
      })
    );
    const latest = res.Items?.[0] as { sha256Hash?: string } | undefined;
    return latest?.sha256Hash || 'GENESIS';
  } catch {
    return 'GENESIS';
  }
}

/**
 * Builds a complete, SHA-256 signed audit log entry ready for DynamoDB persistence.
 */
export function signAuditEntry<T extends Omit<AuditLogEntry, 'id' | 'sha256Hash'>>(
  entry: T,
  previousHash: string = 'GENESIS'
): T & { id: string; previousHash: string; sha256Hash: string } {
  const id = generateAuditId(entry.timestamp);
  const payload = {
    ...entry,
    id,
    previousHash,
  };
  const sha256Hash = computeAuditSha256(payload);
  return {
    ...payload,
    sha256Hash,
  };
}

export { TABLE_NAMES, INDEX_NAMES };

export const isLocal =
  process.env.USE_AWS === 'true' || process.env.TARGET_AWS === 'true'
    ? false
    : !!process.env.DYNAMODB_ENDPOINT || !process.env.AWS_LAMBDA_FUNCTION_NAME;
export const localEndpoint = process.env.DYNAMODB_ENDPOINT || 'http://localhost:8000';

/**
 * DynamoDB Client with Dual-Mode configuration:
 * 1. If running locally or DYNAMODB_ENDPOINT is provided, connects to local Docker container.
 * 2. Otherwise connects to real AWS using standard credential provider chain.
 */
export const ddbClient = new DynamoDBClient({
  region: process.env.AWS_REGION || 'ap-south-1',
  ...(isLocal
    ? {
        endpoint: localEndpoint,
        credentials: {
          accessKeyId: 'localMockKey',
          secretAccessKey: 'localMockSecret',
        },
      }
    : {}),
});

/**
 * DynamoDB DocumentClient with automatic object unmarshalling
 */
export const docClient = DynamoDBDocumentClient.from(ddbClient, {
  marshallOptions: {
    removeUndefinedValues: true,
    convertClassInstanceToMap: true,
  },
  unmarshallOptions: {
    wrapNumbers: false,
  },
});

/**
 * Creates a table if it doesn't already exist
 */
async function createTableIfNotExists(command: CreateTableCommand): Promise<void> {
  const tableName = command.input.TableName!;
  try {
    await ddbClient.send(new DescribeTableCommand({ TableName: tableName }));
    console.log(`[DDB] Table '${tableName}' already exists.`);
  } catch (error) {
    if (error instanceof ResourceNotFoundException || (error as { name?: string }).name === 'ResourceNotFoundException') {
      await ddbClient.send(command);
      console.log(`[DDB] Table '${tableName}' created successfully.`);
    } else {
      throw error;
    }
  }
}

/**
 * Ensures all clean domain tables are created
 */
export async function ensureTablesExist(): Promise<void> {
  // 1. Facilities Table (PK: id)
  await createTableIfNotExists(
    new CreateTableCommand({
      TableName: TABLE_NAMES.FACILITIES,
      KeySchema: [{ AttributeName: 'id', KeyType: 'HASH' }],
      AttributeDefinitions: [{ AttributeName: 'id', AttributeType: 'S' }],
      BillingMode: 'PAY_PER_REQUEST',
    })
  );

  // 2. Workers Table (PK: email)
  await createTableIfNotExists(
    new CreateTableCommand({
      TableName: TABLE_NAMES.WORKERS,
      KeySchema: [{ AttributeName: 'email', KeyType: 'HASH' }],
      AttributeDefinitions: [{ AttributeName: 'email', AttributeType: 'S' }],
      BillingMode: 'PAY_PER_REQUEST',
    })
  );

  // 3. Inventory Table (PK: facilityId, SK: drugId, GSI: DrugLookupIndex)
  await createTableIfNotExists(
    new CreateTableCommand({
      TableName: TABLE_NAMES.INVENTORY,
      KeySchema: [
        { AttributeName: 'facilityId', KeyType: 'HASH' },
        { AttributeName: 'drugId', KeyType: 'RANGE' },
      ],
      AttributeDefinitions: [
        { AttributeName: 'facilityId', AttributeType: 'S' },
        { AttributeName: 'drugId', AttributeType: 'S' },
        { AttributeName: 'status', AttributeType: 'S' },
      ],
      GlobalSecondaryIndexes: [
        {
          IndexName: INDEX_NAMES.INVENTORY_BY_DRUG,
          KeySchema: [
            { AttributeName: 'drugId', KeyType: 'HASH' },
            { AttributeName: 'status', KeyType: 'RANGE' },
          ],
          Projection: {
            ProjectionType: 'ALL',
          },
        },
      ],
      BillingMode: 'PAY_PER_REQUEST',
    })
  );

  // 4. Audit Logs Table (PK: facilityId, SK: timestamp)
  await createTableIfNotExists(
    new CreateTableCommand({
      TableName: TABLE_NAMES.AUDIT_LOGS,
      KeySchema: [
        { AttributeName: 'facilityId', KeyType: 'HASH' },
        { AttributeName: 'timestamp', KeyType: 'RANGE' },
      ],
      AttributeDefinitions: [
        { AttributeName: 'facilityId', AttributeType: 'S' },
        { AttributeName: 'timestamp', AttributeType: 'S' },
      ],
      BillingMode: 'PAY_PER_REQUEST',
    })
  );

  // 5. Inter-Clinic Requisitions Table (PK: id, GSIs: DonorIndex, RequesterIndex)
  await createTableIfNotExists(
    new CreateTableCommand({
      TableName: TABLE_NAMES.REQUISITIONS,
      KeySchema: [{ AttributeName: 'id', KeyType: 'HASH' }],
      AttributeDefinitions: [
        { AttributeName: 'id', AttributeType: 'S' },
        { AttributeName: 'donorFacilityId', AttributeType: 'S' },
        { AttributeName: 'requesterFacilityId', AttributeType: 'S' },
        { AttributeName: 'createdAt', AttributeType: 'S' },
      ],
      GlobalSecondaryIndexes: [
        {
          IndexName: INDEX_NAMES.REQUISITIONS_BY_DONOR,
          KeySchema: [
            { AttributeName: 'donorFacilityId', KeyType: 'HASH' },
            { AttributeName: 'createdAt', KeyType: 'RANGE' },
          ],
          Projection: { ProjectionType: 'ALL' },
        },
        {
          IndexName: INDEX_NAMES.REQUISITIONS_BY_REQUESTER,
          KeySchema: [
            { AttributeName: 'requesterFacilityId', KeyType: 'HASH' },
            { AttributeName: 'createdAt', KeyType: 'RANGE' },
          ],
          Projection: { ProjectionType: 'ALL' },
        },
      ],
      BillingMode: 'PAY_PER_REQUEST',
    })
  );
}

