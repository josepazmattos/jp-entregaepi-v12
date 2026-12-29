// Read only the proof written by the isolated 12.12.6 authentication service.
// API Gateway validates JWTs. No user-supplied flag can create an MFA proof.
import { createHash } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand } from '@aws-sdk/lib-dynamodb';
import { httpError } from '../middleware/auth.js';

const region = process.env.AWS_REGION || 'sa-east-1';
const db = DynamoDBDocumentClient.from(new DynamoDBClient({ region, maxAttempts: 2 }));
export const tokenHash = token => createHash('sha256').update(token).digest('hex');
export function bearer(headers = {}) {
  const value = headers.authorization || headers.Authorization || '';
  if (typeof value !== 'string' || !/^Bearer [A-Za-z0-9_.-]{50,16000}$/.test(value)) {
    throw httpError(401, 'Entre novamente no aplicativo.', 'SESSAO_INVALIDA');
  }
  return value.slice(7);
}
export function createMfaSessions({ client = db, table = process.env.SECURITY_TABLE, clock = () => Date.now() } = {}) {
  return {
    async verified(token, claims) {
      if (!table) throw httpError(503, 'A verificação de segurança está indisponível.', 'SEGURANCA_INDISPONIVEL');
      const { Item: proof } = await client.send(new GetCommand({
        TableName: table, Key: { pk: 'MFA#' + tokenHash(token) }, ConsistentRead: true
      }));
      const now = clock() / 1000;
      return Boolean(proof && proof.kind === 'mfa' && proof.sub === claims.sub &&
        proof.authTime === Number(claims.auth_time) && proof.authTime > 0 &&
        proof.expiresAtEpoch > now && Number(claims.exp) > now);
    }
  };
}
export const mfaSessions = createMfaSessions();
