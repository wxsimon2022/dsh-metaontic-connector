/** Stable, host-neutral integration surface. No DSH imports or global credentials. */
import { readFileSync } from 'node:fs'
import { z } from 'zod'
import { setTimeout as delay } from 'node:timers/promises'
import { BASE, KEY_REF, inputSchema, imageSize, models, type Input } from './contracts.js'
import { MediaService, type Consent } from './service.js'
import { ProviderError } from './provider.js'
import { Store } from './store.js'

export const API_VERSION = '1.0' as const
export const packageVersion: string = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version
export { KEY_REF, IMAGE_MODEL, VIDEO_MODEL, inputSchema } from './contracts.js'
export type { Input } from './contracts.js'
export type TaskResult = Awaited<ReturnType<MediaService['get']>>
export type SubmitResult = Awaited<ReturnType<MediaService['submit']>>
export interface WaitOptions { timeoutMs?: number; intervalMs?: number; signal?: AbortSignal }
export type AssetInfo = Awaited<ReturnType<MediaService['asset']>>
export interface ConnectorOptions {
  /** Credentials are resolved per action. Supply your host's credential manager; never serialize the key. */
  getApiKey: () => Promise<string | undefined>
  /** Optional host-owned storage root, not a user/tool argument. */
  storageRoot?: string
  /** Must call the actual host user-consent UI for each new billable submission. */
  authorize?: (request: Readonly<Input>, context: Readonly<{requestId: string; provider: string}>) => Promise<boolean>
}
const SAFE_ERRORS = new Set(['CONFIG_MISSING','REQUEST_ID_CONFLICT','REFERENCE_CONFLICT','REFERENCE_UNAVAILABLE','REFERENCE_TOO_LARGE','REFERENCE_INVALID','CREDENTIAL_CHANGED','TASK_ID_UNAVAILABLE','TASK_INVALID','ASSET_UNAVAILABLE','ASSET_INVALID','ASSET_TOO_LARGE','ASSET_MISSING','ACCOUNT_INVALID','STORAGE_UNSAFE','APPROVAL_UNAVAILABLE','TOOL_NOT_FOUND','HOST_ATTACHMENT_UNSUPPORTED','WAIT_TIMEOUT','REQUEST_CANCELLED'])
export function connectorErrorCode(error: unknown): string {
  if (error instanceof z.ZodError) return 'INVALID_ARGUMENT'
  if (error instanceof ProviderError || error instanceof ConnectorError) return error.code
  if ((error as NodeJS.ErrnoException | null)?.code === 'ENOENT') return 'NOT_FOUND'
  if (error instanceof Error && SAFE_ERRORS.has(error.message)) return error.message
  return 'OPERATION_FAILED'
}
export class ConnectorError extends Error {
  constructor(readonly code: string) { super(code); this.name = 'ConnectorError' }
}
export function validateRequest(raw: unknown) {
  const request = inputSchema.parse(raw)
  if (request.referenceAttachmentId) throw new ConnectorError('HOST_ATTACHMENT_UNSUPPORTED')
  return { request, ...(request.type === 'image' ? { size: imageSize(request) } : {}), billable: true, provider: BASE }
}
export function capabilities(submission: 'none' | 'host-confirmation' | 'mcp-elicitation' = 'none') {
  return { apiVersion: API_VERSION, packageVersion, provider: BASE, media: ['image', 'video'], models: structuredClone(models),
    operations: { validate: true, submit: submission !== 'none', query: true, history: true, asset: true },
    task: { polling: 'query-by-task-id', defaultRetryAfterMs: 5000, states: ['queued','running','delivered','failed','outcome_unknown','delivery_failed'], resubmitUnknown: false },
    authorization: submission, transport: ['local-sdk', 'stdio'], storage: 'local-account-scoped',
    reference: { historyAssetIds: true, arbitraryPaths: false }, charges: 'provider-billed' }
}
const taskId = z.string().uuid()
const pagination = z.object({ offset:z.number().int().min(0).max(10000).default(0), limit:z.number().int().min(1).max(50).default(20) }).strict()
async function guarded<T>(work: () => Promise<T>): Promise<T> {
  try { return await work() } catch (error) { throw new ConnectorError(connectorErrorCode(error)) }
}
/** SDK consumers are trusted local host integration code, not untrusted model tool arguments. */
export function createConnector(options: ConnectorOptions) {
  if (typeof options.getApiKey !== 'function') throw new ConnectorError('CONFIG_MISSING')
  const service = new MediaService(options.getApiKey, new Store(options.storageRoot))
  const approve = options.authorize
  return Object.freeze({
    capabilities: () => capabilities(approve ? 'host-confirmation' : 'none'),
    validate: (raw: unknown) => { try { return validateRequest(raw) } catch(e) { throw new ConnectorError(connectorErrorCode(e)) } },
    health: (probe = false) => guarded(async () => ({...await service.health(probe === true),transport:'local-sdk'})),
    models: () => structuredClone(service.models()),
    submit: (raw: unknown, requestId: string, signal?: AbortSignal) => guarded(async () => {
      const { request } = validateRequest(raw), id = taskId.parse(requestId)
      const consent: Consent = async (input) => {
        if (!approve) return false
        // A consumer cannot mutate the underlying payload while the approval UI is open.
        const snapshot = structuredClone(input)
        Object.freeze(snapshot.referenceAssetIds)
        Object.freeze(snapshot)
        try { return (await approve(snapshot, Object.freeze({requestId:id, provider:BASE}))) === true } catch { return false }
      }
      return service.submit(request, consent, id, undefined, signal)
    }),
    getTask: (id: string) => guarded(() => service.get(taskId.parse(id))),
    waitForTask: (id: string, options: WaitOptions = {}) => guarded(async () => {
      const key = taskId.parse(id), timeout = z.number().int().min(1000).max(300000).parse(options.timeoutMs ?? 180000), interval = z.number().int().min(1000).max(30000).parse(options.intervalMs ?? 5000)
      const deadline = Date.now() + timeout
      for (;;) {
        if (options.signal?.aborted) throw new ConnectorError('REQUEST_CANCELLED')
        if (Date.now() >= deadline) throw new ConnectorError('WAIT_TIMEOUT')
        const task = await service.get(key)
        if (options.signal?.aborted) throw new ConnectorError('REQUEST_CANCELLED')
        if (['delivered','failed','outcome_unknown'].includes(task.status)) return task
        const remaining = deadline-Date.now()
        if (remaining<=0) throw new ConnectorError('WAIT_TIMEOUT')
        try { await delay(Math.min(interval, remaining), undefined, {signal: options.signal}) } catch { throw new ConnectorError('REQUEST_CANCELLED') }
      }
    }),
    listHistory: (page: {offset?: number; limit?: number} = {}) => guarded(async () => {
      const {offset, limit} = pagination.parse(page); return service.history(offset, limit)
    }),
    getAsset: (id: string) => guarded(() => service.asset(taskId.parse(id))),
    readAsset: (id: string) => guarded(() => service.readAsset(taskId.parse(id)))
  })
}
export type Connector = ReturnType<typeof createConnector>
