import * as path from 'path';
import * as cdk from 'aws-cdk-lib';
import { Construct } from 'constructs';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as nodejs from 'aws-cdk-lib/aws-lambda-nodejs';
import * as apigwv2 from 'aws-cdk-lib/aws-apigatewayv2';
import {
  HttpLambdaAuthorizer,
  HttpLambdaResponseType,
} from 'aws-cdk-lib/aws-apigatewayv2-authorizers';
import { HttpLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import * as cloudwatch from 'aws-cdk-lib/aws-cloudwatch';
import { TABLE_NAMES, INDEX_NAMES } from '@meditory/shared';

export class MeditoryStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    // =========================================================================
    // 1. Amazon DynamoDB Multi-Table Schema (100% Free-Tier & On-Demand)
    // =========================================================================

    // 1.1 Health Facilities Table (Clinic directory, location, contact)
    const facilitiesTable = new dynamodb.Table(this, 'FacilitiesTable', {
      tableName: TABLE_NAMES.FACILITIES,
      partitionKey: { name: 'id', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      pointInTimeRecovery: true,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    // 1.2 Healthcare Workers Table (Staff credentials, facility tenancy)
    const workersTable = new dynamodb.Table(this, 'WorkersTable', {
      tableName: TABLE_NAMES.WORKERS,
      partitionKey: { name: 'email', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      pointInTimeRecovery: true,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    // 1.3 Clinic Shelf Inventory Table (Primary shelf items + Inter-clinic lookup GSI)
    const inventoryTable = new dynamodb.Table(this, 'InventoryTable', {
      tableName: TABLE_NAMES.INVENTORY,
      partitionKey: { name: 'facilityId', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'drugId', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      pointInTimeRecovery: true,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    // Global Secondary Index for emergency medicine discovery across clinics
    inventoryTable.addGlobalSecondaryIndex({
      indexName: INDEX_NAMES.INVENTORY_BY_DRUG,
      partitionKey: { name: 'drugId', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'status', type: dynamodb.AttributeType.STRING },
      projectionType: dynamodb.ProjectionType.ALL,
    });

    // 1.4 Clinic Audit Logs Table (Append-only transaction trail)
    const auditLogsTable = new dynamodb.Table(this, 'AuditLogsTable', {
      tableName: TABLE_NAMES.AUDIT_LOGS,
      partitionKey: { name: 'facilityId', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'timestamp', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      pointInTimeRecovery: true,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    // 1.5 Inter-Clinic Requisitions Table (Two-Way Handshake)
    const requisitionsTable = new dynamodb.Table(this, 'RequisitionsTable', {
      tableName: TABLE_NAMES.REQUISITIONS,
      partitionKey: { name: 'id', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      pointInTimeRecovery: true,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    requisitionsTable.addGlobalSecondaryIndex({
      indexName: INDEX_NAMES.REQUISITIONS_BY_DONOR,
      partitionKey: { name: 'donorFacilityId', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'createdAt', type: dynamodb.AttributeType.STRING },
      projectionType: dynamodb.ProjectionType.ALL,
    });

    requisitionsTable.addGlobalSecondaryIndex({
      indexName: INDEX_NAMES.REQUISITIONS_BY_REQUESTER,
      partitionKey: { name: 'requesterFacilityId', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'createdAt', type: dynamodb.AttributeType.STRING },
      projectionType: dynamodb.ProjectionType.ALL,
    });

    // =========================================================================
    // 2. Common Lambda Function Environment & Bundling Configuration
    // =========================================================================
    const commonLambdaProps: Partial<nodejs.NodejsFunctionProps> = {
      runtime: lambda.Runtime.NODEJS_20_X,
      timeout: cdk.Duration.seconds(10),
      memorySize: 256,
      environment: {
        NODE_ENV: 'production',
        JWT_SECRET: process.env.JWT_SECRET || '',
        APP_URL: process.env.APP_URL || '',
        SMTP_HOST: process.env.SMTP_HOST || '',
        SMTP_PORT: process.env.SMTP_PORT || '587',
        SMTP_USER: process.env.SMTP_USER || '',
        SMTP_PASS: process.env.SMTP_PASS || '',
        TABLE_FACILITIES: facilitiesTable.tableName,
        TABLE_WORKERS: workersTable.tableName,
        TABLE_INVENTORY: inventoryTable.tableName,
        TABLE_AUDIT_LOGS: auditLogsTable.tableName,
        TABLE_REQUISITIONS: requisitionsTable.tableName,
      },
      bundling: {
        minify: true,
        sourceMap: true,
        target: 'node20',
        externalModules: ['@aws-sdk/*'],
      },
    };

    const handlersDir = path.join(__dirname, '../src/handlers');

    // =========================================================================
    // 3. Serverless Lambda Handlers (Business Logic)
    // =========================================================================

    // 3.0 Public Health Probe & Lambda Authorizer
    const healthFn = new nodejs.NodejsFunction(this, 'HealthHandler', {
      ...commonLambdaProps,
      entry: path.join(handlersDir, 'health.ts'),
      handler: 'healthHandler',
      description: 'Meditory Public Health Check endpoint',
    });

    const authorizerFn = new nodejs.NodejsFunction(this, 'LambdaAuthorizer', {
      ...commonLambdaProps,
      entry: path.join(__dirname, '../src/authorizer/index.ts'),
      handler: 'handler',
      description: 'Meditory JWT Bearer & HttpOnly Cookie Lambda Authorizer',
    });

    // 3.1 Authentication Handlers
    const authFn = new nodejs.NodejsFunction(this, 'AuthHandler', {
      ...commonLambdaProps,
      entry: path.join(handlersDir, 'auth.ts'),
      handler: 'loginHandler',
      description: 'Meditory Staff Login handler',
    });

    const logoutFn = new nodejs.NodejsFunction(this, 'LogoutHandler', {
      ...commonLambdaProps,
      entry: path.join(handlersDir, 'auth.ts'),
      handler: 'logoutHandler',
      description: 'Meditory Staff Logout cookie-clear handler',
    });

    const meFn = new nodejs.NodejsFunction(this, 'MeHandler', {
      ...commonLambdaProps,
      entry: path.join(handlersDir, 'auth.ts'),
      handler: 'meHandler',
      description: 'Meditory Staff Session verification handler',
    });

    // 3.2 Inventory Query Handler
    const inventoryFn = new nodejs.NodejsFunction(this, 'InventoryHandler', {
      ...commonLambdaProps,
      entry: path.join(handlersDir, 'inventory.ts'),
      handler: 'inventoryHandler',
      description: 'Meditory Clinic Inventory with IPHS priority sorting',
    });

    // 3.3 Dispense Handler (Atomic ConditionExpression: qty >= :dispenseQty)
    const dispenseFn = new nodejs.NodejsFunction(this, 'DispenseHandler', {
      ...commonLambdaProps,
      entry: path.join(handlersDir, 'dispense.ts'),
      handler: 'dispenseHandler',
      description: 'Meditory 1-tap and custom quantity dispensing with CloudWatch EMF metrics',
    });

    // 3.4 Restock Handler (Atomic increment & status calculation)
    const restockFn = new nodejs.NodejsFunction(this, 'RestockHandler', {
      ...commonLambdaProps,
      entry: path.join(handlersDir, 'restock.ts'),
      handler: 'restockHandler',
      description: 'Meditory Restock handler with audit log trail',
    });

    // 3.5 Inter-Clinic Referral Locator Handler
    const locatorFn = new nodejs.NodejsFunction(this, 'LocatorHandler', {
      ...commonLambdaProps,
      entry: path.join(handlersDir, 'locator.ts'),
      handler: 'locatorHandler',
      description: 'Meditory Inter-Clinic Emergency Referral Locator',
    });

    // 3.6 Audit Trail Handler
    const auditFn = new nodejs.NodejsFunction(this, 'AuditHandler', {
      ...commonLambdaProps,
      entry: path.join(handlersDir, 'audit.ts'),
      handler: 'auditHandler',
      description: 'Meditory Clinic Audit Trail query handler',
    });

    const auditVerifyFn = new nodejs.NodejsFunction(this, 'AuditVerifyHandler', {
      ...commonLambdaProps,
      entry: path.join(handlersDir, 'audit.ts'),
      handler: 'verifyAuditChainHandler',
      description: 'Meditory Clinic Audit SHA-256 chain verification handler',
    });

    // 3.7 Inter-Clinic Requisition Handlers (Two-Way Handshake)
    const createRequisitionFn = new nodejs.NodejsFunction(this, 'CreateRequisitionHandler', {
      ...commonLambdaProps,
      entry: path.join(handlersDir, 'requisitions.ts'),
      handler: 'createRequisitionHandler',
      description: 'Meditory Create Inter-Clinic Requisition handler',
    });

    const listRequisitionsFn = new nodejs.NodejsFunction(this, 'ListRequisitionsHandler', {
      ...commonLambdaProps,
      entry: path.join(handlersDir, 'requisitions.ts'),
      handler: 'getRequisitionsHandler',
      description: 'Meditory List Incoming & Outgoing Requisitions handler',
    });

    const respondRequisitionFn = new nodejs.NodejsFunction(this, 'RespondRequisitionHandler', {
      ...commonLambdaProps,
      entry: path.join(handlersDir, 'requisitions.ts'),
      handler: 'respondRequisitionHandler',
      description: 'Meditory Approve or Reject Inter-Clinic Requisition handler',
    });

    const handshakeDispenseFn = new nodejs.NodejsFunction(this, 'HandshakeDispenseHandler', {
      ...commonLambdaProps,
      entry: path.join(handlersDir, 'requisitions.ts'),
      handler: 'handshakeDispenseHandler',
      description: 'Meditory Handshake PIN Verified Dispatch handler',
    });

    const confirmIntakeFn = new nodejs.NodejsFunction(this, 'ConfirmIntakeHandler', {
      ...commonLambdaProps,
      entry: path.join(handlersDir, 'requisitions.ts'),
      handler: 'confirmIntakeHandler',
      description: 'Meditory Confirm Inter-Clinic Delivery Intake handler',
    });

    // 3.8 Clinic Doctors Directory Handler
    const doctorsFn = new nodejs.NodejsFunction(this, 'DoctorsHandler', {
      ...commonLambdaProps,
      entry: path.join(handlersDir, 'doctors.ts'),
      handler: 'doctorsHandler',
      description: 'Meditory Clinic Doctors and Facilities Directory',
    });

    // 3.9 Offline Batch Sync Handler
    const syncFn = new nodejs.NodejsFunction(this, 'SyncHandler', {
      ...commonLambdaProps,
      entry: path.join(handlersDir, 'sync.ts'),
      handler: 'syncBatchHandler',
      description: 'Meditory Offline Batch Sync Handler',
    });

    // 3.10 Clinic Registration & Admin Approval Handlers
    const registerFacilityFn = new nodejs.NodejsFunction(this, 'RegisterFacilityHandler', {
      ...commonLambdaProps,
      entry: path.join(handlersDir, 'registration.ts'),
      handler: 'registerFacilityHandler',
      description: 'Meditory Public Clinic Self-Registration handler',
    });

    const listRegistrationsFn = new nodejs.NodejsFunction(this, 'ListRegistrationsHandler', {
      ...commonLambdaProps,
      entry: path.join(handlersDir, 'registration.ts'),
      handler: 'getPendingRegistrationsHandler',
      description: 'Meditory District Admin List Registrations handler',
    });

    const approveRegistrationFn = new nodejs.NodejsFunction(this, 'ApproveRegistrationHandler', {
      ...commonLambdaProps,
      entry: path.join(handlersDir, 'registration.ts'),
      handler: 'approveRegistrationHandler',
      description: 'Meditory District Admin Approve & Provision Clinic handler',
    });

    const rejectRegistrationFn = new nodejs.NodejsFunction(this, 'RejectRegistrationHandler', {
      ...commonLambdaProps,
      entry: path.join(handlersDir, 'registration.ts'),
      handler: 'rejectRegistrationHandler',
      description: 'Meditory District Admin Reject Clinic Application handler',
    });

    // =========================================================================
    // 4. Least-Privilege IAM Grants (Zero Security Over-Privileging)
    // =========================================================================
    workersTable.grantReadData(authFn);
    facilitiesTable.grantReadData(authFn);

    facilitiesTable.grantReadData(meFn);

    inventoryTable.grantReadData(inventoryFn);
    facilitiesTable.grantReadData(inventoryFn);

    inventoryTable.grantReadWriteData(dispenseFn);
    auditLogsTable.grantReadWriteData(dispenseFn);

    inventoryTable.grantReadWriteData(restockFn);
    auditLogsTable.grantReadWriteData(restockFn);

    inventoryTable.grantReadData(locatorFn);
    facilitiesTable.grantReadData(locatorFn);
    workersTable.grantReadData(locatorFn);

    auditLogsTable.grantReadData(auditFn);
    inventoryTable.grantReadData(auditFn);
    auditLogsTable.grantReadData(auditVerifyFn);

    requisitionsTable.grantReadWriteData(createRequisitionFn);
    inventoryTable.grantReadData(createRequisitionFn);
    facilitiesTable.grantReadData(createRequisitionFn);

    requisitionsTable.grantReadData(listRequisitionsFn);

    requisitionsTable.grantReadWriteData(respondRequisitionFn);
    inventoryTable.grantReadData(respondRequisitionFn);

    requisitionsTable.grantReadWriteData(handshakeDispenseFn);
    inventoryTable.grantReadWriteData(handshakeDispenseFn);
    auditLogsTable.grantReadWriteData(handshakeDispenseFn);

    requisitionsTable.grantReadWriteData(confirmIntakeFn);
    inventoryTable.grantReadWriteData(confirmIntakeFn);
    auditLogsTable.grantReadWriteData(confirmIntakeFn);

    facilitiesTable.grantReadData(doctorsFn);
    workersTable.grantReadData(doctorsFn);

    inventoryTable.grantReadWriteData(syncFn);
    auditLogsTable.grantReadWriteData(syncFn);

    facilitiesTable.grantReadWriteData(registerFacilityFn);
    workersTable.grantReadWriteData(registerFacilityFn);

    facilitiesTable.grantReadData(listRegistrationsFn);

    facilitiesTable.grantReadWriteData(approveRegistrationFn);
    workersTable.grantReadWriteData(approveRegistrationFn);
    inventoryTable.grantReadWriteData(approveRegistrationFn);

    facilitiesTable.grantReadWriteData(rejectRegistrationFn);

    // =========================================================================
    // 5. Amazon API Gateway HTTP API (v2) with Lambda Authorizer & CORS
    // =========================================================================
    const httpAuthorizer = new HttpLambdaAuthorizer('MeditoryAuthorizer', authorizerFn, {
      responseTypes: [HttpLambdaResponseType.SIMPLE],
      identitySource: [],
      resultsCacheTtl: cdk.Duration.seconds(0),
    });

    const httpApi = new apigwv2.HttpApi(this, 'MeditoryHttpApi', {
      apiName: 'Meditory-API',
      description: 'Meditory Clinic-to-Clinic Serverless HTTP API',
      corsPreflight: {
        allowOrigins: [
          'http://localhost:3000',
          'http://localhost:3001',
          'http://localhost:3005',
          'https://*.vercel.app',
          'https://*.amplifyapp.com',
          ...(process.env.APP_URL ? [process.env.APP_URL] : []),
        ],
        allowMethods: [
          apigwv2.CorsHttpMethod.GET,
          apigwv2.CorsHttpMethod.POST,
          apigwv2.CorsHttpMethod.PUT,
          apigwv2.CorsHttpMethod.DELETE,
          apigwv2.CorsHttpMethod.OPTIONS,
        ],
        allowHeaders: ['Content-Type', 'Authorization', 'Cookie', 'X-Requested-With'],
        allowCredentials: true,
      },
    });

    // Integrations
    const healthIntegration = new HttpLambdaIntegration('HealthIntegration', healthFn);
    const authIntegration = new HttpLambdaIntegration('AuthIntegration', authFn);
    const logoutIntegration = new HttpLambdaIntegration('LogoutIntegration', logoutFn);
    const meIntegration = new HttpLambdaIntegration('MeIntegration', meFn);
    const inventoryIntegration = new HttpLambdaIntegration('InventoryIntegration', inventoryFn);
    const dispenseIntegration = new HttpLambdaIntegration('DispenseIntegration', dispenseFn);
    const restockIntegration = new HttpLambdaIntegration('RestockIntegration', restockFn);
    const locatorIntegration = new HttpLambdaIntegration('LocatorIntegration', locatorFn);
    const auditIntegration = new HttpLambdaIntegration('AuditIntegration', auditFn);
    const auditVerifyIntegration = new HttpLambdaIntegration('AuditVerifyIntegration', auditVerifyFn);
    const createRequisitionIntegration = new HttpLambdaIntegration('CreateRequisitionIntegration', createRequisitionFn);
    const listRequisitionsIntegration = new HttpLambdaIntegration('ListRequisitionsIntegration', listRequisitionsFn);
    const respondRequisitionIntegration = new HttpLambdaIntegration('RespondRequisitionIntegration', respondRequisitionFn);
    const handshakeDispenseIntegration = new HttpLambdaIntegration('HandshakeDispenseIntegration', handshakeDispenseFn);
    const confirmIntakeIntegration = new HttpLambdaIntegration('ConfirmIntakeIntegration', confirmIntakeFn);
    const doctorsIntegration = new HttpLambdaIntegration('DoctorsIntegration', doctorsFn);
    const syncIntegration = new HttpLambdaIntegration('SyncIntegration', syncFn);
    const registerFacilityIntegration = new HttpLambdaIntegration('RegisterFacilityIntegration', registerFacilityFn);
    const listRegistrationsIntegration = new HttpLambdaIntegration('ListRegistrationsIntegration', listRegistrationsFn);
    const approveRegistrationIntegration = new HttpLambdaIntegration('ApproveRegistrationIntegration', approveRegistrationFn);
    const rejectRegistrationIntegration = new HttpLambdaIntegration('RejectRegistrationIntegration', rejectRegistrationFn);

    // Route Definitions (supporting both standard and /api prefix paths)
    const routeMappings: Array<{
      path: string;
      method: apigwv2.HttpMethod;
      integration: HttpLambdaIntegration;
      isPublic?: boolean;
    }> = [
      // Public endpoints
      { path: '/health', method: apigwv2.HttpMethod.GET, integration: healthIntegration, isPublic: true },
      { path: '/auth/login', method: apigwv2.HttpMethod.POST, integration: authIntegration, isPublic: true },
      { path: '/facilities/register', method: apigwv2.HttpMethod.POST, integration: registerFacilityIntegration, isPublic: true },

      // Protected endpoints (guarded by Lambda Authorizer)
      { path: '/auth/me', method: apigwv2.HttpMethod.GET, integration: meIntegration },
      { path: '/auth/logout', method: apigwv2.HttpMethod.POST, integration: logoutIntegration },
      { path: '/clinic/inventory', method: apigwv2.HttpMethod.GET, integration: inventoryIntegration },
      { path: '/clinic/dispense', method: apigwv2.HttpMethod.POST, integration: dispenseIntegration },
      { path: '/clinic/restock', method: apigwv2.HttpMethod.POST, integration: restockIntegration },
      { path: '/clinic/audit', method: apigwv2.HttpMethod.GET, integration: auditIntegration },
      { path: '/clinic/audit/verify', method: apigwv2.HttpMethod.GET, integration: auditVerifyIntegration },
      { path: '/clinic/doctors', method: apigwv2.HttpMethod.GET, integration: doctorsIntegration },
      { path: '/clinic/sync-batch', method: apigwv2.HttpMethod.POST, integration: syncIntegration },
      { path: '/network/stock-locator', method: apigwv2.HttpMethod.GET, integration: locatorIntegration },
      { path: '/requisitions/request', method: apigwv2.HttpMethod.POST, integration: createRequisitionIntegration },
      { path: '/requisitions', method: apigwv2.HttpMethod.GET, integration: listRequisitionsIntegration },
      { path: '/requisitions/respond', method: apigwv2.HttpMethod.POST, integration: respondRequisitionIntegration },
      { path: '/requisitions/handshake-dispense', method: apigwv2.HttpMethod.POST, integration: handshakeDispenseIntegration },
      { path: '/requisitions/confirm-intake', method: apigwv2.HttpMethod.POST, integration: confirmIntakeIntegration },
      { path: '/admin/registrations', method: apigwv2.HttpMethod.GET, integration: listRegistrationsIntegration },
      { path: '/admin/registrations/approve', method: apigwv2.HttpMethod.POST, integration: approveRegistrationIntegration },
      { path: '/admin/registrations/reject', method: apigwv2.HttpMethod.POST, integration: rejectRegistrationIntegration },
    ];

    for (const r of routeMappings) {
      const routeAuth = r.isPublic ? undefined : httpAuthorizer;
      httpApi.addRoutes({
        path: r.path,
        methods: [r.method],
        integration: r.integration,
        authorizer: routeAuth,
      });
      httpApi.addRoutes({
        path: `/api${r.path}`,
        methods: [r.method],
        integration: r.integration,
        authorizer: routeAuth,
      });
    }

    // =========================================================================
    // 6. Amazon CloudWatch Metric Alarms (Emergency Medicine Alerts)
    // =========================================================================
    const emergencyStockMetric = new cloudwatch.Metric({
      namespace: 'Meditory/Clinics',
      metricName: 'StockLevel',
      dimensionsMap: {
        DrugId: 'DRUG-ASV-01',
      },
      statistic: 'Minimum',
      period: cdk.Duration.minutes(1),
    });

    new cloudwatch.Alarm(this, 'EmergencyMedicineDepletedAlarm', {
      alarmName: 'Meditory-AntiSnakeVenom-Depleted',
      alarmDescription: 'Alerts when Anti-Snake Venom stock reaches 0 in any monitored facility',
      metric: emergencyStockMetric,
      threshold: 1,
      comparisonOperator: cloudwatch.ComparisonOperator.LESS_THAN_OR_EQUAL_TO_THRESHOLD,
      evaluationPeriods: 1,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
    });

    // =========================================================================
    // 7. Stack CloudFormation Outputs
    // =========================================================================
    new cdk.CfnOutput(this, 'ApiEndpointUrl', {
      value: httpApi.url ?? '',
      description: 'Amazon API Gateway HTTP API Base URL',
      exportName: 'MeditoryApiEndpointUrl',
    });

    new cdk.CfnOutput(this, 'FacilitiesTableNameOutput', {
      value: facilitiesTable.tableName,
      description: 'DynamoDB Facilities Table Name',
    });

    new cdk.CfnOutput(this, 'InventoryTableNameOutput', {
      value: inventoryTable.tableName,
      description: 'DynamoDB Inventory Table Name',
    });
  }
}
