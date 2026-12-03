import { APIGatewayProxyEventV2 } from 'aws-lambda';
import { successResponse } from '../shared/response.js';

/**
 * GET /health
 * Public health check endpoint for API Gateway and load balancer probes.
 */
export async function healthHandler(_event?: APIGatewayProxyEventV2) {
  return successResponse({
    status: 'ok',
    service: 'meditory-api',
    timestamp: new Date().toISOString(),
  });
}
