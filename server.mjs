#!/usr/bin/env node
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'

const API = 'https://api.cars-base.ru'
const token = process.env.CARS_BASE_TOKEN?.trim() || 'test'
const MAX_RESPONSE = 256 * 1024

// No user-supplied URLs, credentials in tool arguments, file downloads, SQL, or writes.
async function callApi(path, params = {}, authenticated = true) {
  const url = new URL(path, API)
  if (url.origin !== API) throw new Error('Invalid endpoint')
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) url.searchParams.set(key, String(value))
  }
  if (authenticated) url.searchParams.set('token', token)
  try {
    const response = await fetch(url, {
      method: 'GET', redirect: 'error', headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(15000)
    })
    if (!response.ok) {
      await response.body?.cancel()
      if (response.status === 401 || response.status === 403) {
        return { error: 'Access denied. Check the configured Cars Base API key and subscription.' }
      }
      if (response.status === 429) return { error: 'Rate limited. Wait before retrying.' }
      return { error: `Cars Base API returned HTTP ${response.status}.` }
    }
    const reader = response.body?.getReader()
    if (!reader) return { error: 'Empty API response.' }
    const chunks = []
    let size = 0
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        size += value.byteLength
        if (size > MAX_RESPONSE) {
          await reader.cancel()
          return { error: 'Response exceeds the MCP size limit. Request fewer rows.' }
        }
        chunks.push(Buffer.from(value))
      }
    } finally {
      reader.releaseLock()
    }
    const data = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    if (data?.error) return { error: 'API rejected the request. Check the selected identifiers and access key.' }
    // Never include key material in errors or tool results, even if an upstream response echoed it.
    const serialized = JSON.stringify(data).replaceAll(token === 'test' ? '\u0000' : token, '[redacted]')
    return { serialized, structured: JSON.parse(serialized) }
  } catch {
    // Fetch exceptions can include the URL (which contains the key). Never expose them.
    return { error: 'Cars Base API is unavailable or did not return valid JSON. Try again later.' }
  }
}

const server = new McpServer({ name: 'cars-base', version: '0.1.2' })
const id = z.string().trim().min(1).max(160).regex(/^[A-Za-z0-9_\-.:]+$/)
const page = {
  page: z.number().int().min(1).max(100000).default(1).describe('One-based page number; increment by 1 to fetch subsequent pages of the same parent ID.'),
  pageSize: z.number().int().min(1).max(25).default(10).describe('Maximum rows per page, 1–25; defaults to 10. Keep pageSize fixed while paging.')
}
const hints = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true }

// Output schemas describe stable fields without dropping extra upstream catalogue attributes.
// Missing attributes are omitted by the API, not inferred by the adapter.
const outputId = z.union([z.string(), z.number()]).describe('Exact catalogue identifier; convert to a string when passing to another tool.')
const integer = z.number().int().nonnegative()
const timing = { duration_ms: z.number().nonnegative().describe('Server-side request duration in milliseconds.'), cached: z.boolean().optional() }
const listMeta = z.looseObject({
  total: integer.describe('Total matching rows accessible with the current key.'),
  count: integer.describe('Number of rows in this page.'),
  page: z.number().int().min(1),
  pageSize: z.number().int().min(1).max(25),
  next_after_id: outputId.nullable().describe('Last row ID, or null for an empty page. This adapter uses page numbers, not cursor inputs.'),
  demoMode: z.boolean().describe('True when results are restricted to the free demo.'),
  ...timing
})
const listOutput = row => z.looseObject({ data: z.array(row).max(25), meta: listMeta })
// Optional upstream fields can be absent or explicitly null. Preserve both.
const label = z.string().nullish()
const year = z.union([z.number().int(), z.string()]).nullish()
const makeRow = z.looseObject({ id: outputId, name: label, cyrillic_name: label, country: label, year_from: year, year_to: year })
const modelRow = z.looseObject({ id: outputId, mark_id: outputId, name: label, cyrillic_name: label, year_from: year, year_to: year })
const generationRow = z.looseObject({ id: outputId, model_id: outputId, mark_id: outputId, name: label, year_from: year, year_to: year })
const configurationRow = z.looseObject({ id: outputId, generation_id: outputId, model_id: outputId, mark_id: outputId, name: label, body_type: label, doors_count: z.union([z.number(), z.string()]).nullish() })
const modificationFields = { id: outputId, configuration_id: outputId, generation_id: outputId, model_id: outputId, mark_id: outputId, name: label, group_name: label }
const modRow = z.looseObject(modificationFields)
const optionalAttributes = z.record(z.string(), z.unknown()).nullish()
const detailOutput = z.looseObject({
  data: z.looseObject({
    ...modificationFields,
    specifications: optionalAttributes.describe('Available human-readable technical specifications, such as power, displacement and transmission.'),
    specifications_raw: optionalAttributes.describe('Available original source specification fields and codes.'),
    options: optionalAttributes.describe('Available equipment fields; absent flags do not establish that an option is unavailable.')
  }).nullable().describe('One modification record, or null if the ID is unknown or outside the accessible catalogue.'),
  meta: z.looseObject({ count: z.number().int().min(0).max(1), ...timing })
})
const statusOutput = z.looseObject({
  last_update: z.string().nullable().describe('Latest configuration update timestamp from the full catalogue; null if unavailable.'),
  counts: z.looseObject({
    marks: integer, models: integer, generations: integer, configurations: integer, modifications: integer
  }).describe('Whole-catalogue aggregate counts, not the count of the accessible demo.'),
  meta: z.looseObject(timing)
})
const access = 'Read-only HTTPS lookup; uses the configured API key or the 50-make demo. Invalid access is a tool error; on rate limit, wait before retrying.'
const paging = 'Returns data and meta sorted by ID ascending; an unknown/inaccessible parent yields an empty data array. Increase page until count is 0 or page × pageSize reaches total; do not use next_after_id as input. Maximum 25 rows per call.'
const firstPaging = 'Returns data and meta sorted by ID ascending. Increase page until count is 0 or page × pageSize reaches total; do not use next_after_id as input. Maximum 25 rows per call.'
const list = (name, title, description, schema, row, execute, first = false) =>
  register(name, title, description + ' ' + (first ? firstPaging : paging) + ' ' + access, schema, listOutput(row), execute)

function register(name, title, description, schema, outputSchema, execute) {
  server.registerTool(name, { title, description, inputSchema: schema, outputSchema, annotations: hints }, async args => {
    let result
    try { result = await execute(args) } catch { result = { error: 'Invalid Cars Base request.' } }
    if (result.error) return { isError: true, content: [{ type: 'text', text: result.error }] }
    // Keep the existing text JSON for older clients and add MCP structuredContent.
    // Validate without returning an upstream payload or schema error containing sensitive data.
    if (!outputSchema.safeParse(result.structured).success) {
      return { isError: true, content: [{ type: 'text', text: 'Cars Base API returned an unexpected response format. Try again later.' }] }
    }
    return { content: [{ type: 'text', text: result.serialized }], structuredContent: result.structured }
  })
}
register('catalog_status', 'Catalogue status',
  'Return the whole Cars Base catalogue status: latest configuration update and aggregate counts for makes, models, generations, configurations and modifications. Use to check freshness or overall coverage, not individual vehicle availability (use list_marks and its descendants). Public read-only lookup without an API key; counts include the full catalogue, not just the demo. On rate limit or temporary outage, wait and retry.',
  {}, statusOutput, () => callApi('/status', {}, false))
list('list_marks', 'List makes',
  'List vehicle makes (brands) with their IDs, names, and available country or production years. Start here when given a brand name; once its ID is found, use list_models for that make instead of requesting makes again.',
  page, makeRow, args => callApi('/marks', { ...args, sort_by: 'id' }), true)
list('list_models', 'List models',
  'List vehicle models for one make, including model IDs, names and available production years. Use after list_marks to resolve a model name; use list_generations for years or generation variants of a chosen model. mark_id is the make ID returned by list_marks, not its display name.',
  { mark_id: id.describe('Exact ID from list_marks.data[].id, for example BMW. Do not substitute a brand display name.'), ...page },
  modelRow, args => callApi('/models', { ...args, sort_by: 'id' }))
list('list_generations', 'List generations',
  'List generations (including restylings) of one model, with IDs and available names and production-year ranges. Use to select the generation matching a vehicle year, then list_configurations for its body variants. Do not use a make ID or a guessed year as model_id.',
  { model_id: id.describe('Exact model ID from list_models.data[].id, for example BMW_3ER.'), ...page },
  generationRow, args => callApi('/generations', { ...args, sort_by: 'id' }))
list('list_configurations', 'List configurations',
  'List body configurations for one generation, including IDs, available body types, names and door counts. Use to distinguish sedan, wagon, SUV or other body variants; use list_modifications to select engine/transmission/trim within a chosen configuration.',
  { generation_id: id.describe('Exact generation ID from list_generations.data[].id; use the returned ID, not a generation label or model ID.'), ...page },
  configurationRow, args => callApi('/configurations', { ...args, sort_by: 'id' }))
list('list_modifications', 'List modifications',
  'List vehicle modifications/trims within one body configuration, including IDs, available names and trim groups. Use to find the desired engine, transmission or trim by its record; for technical specifications and equipment of one selected variant, use get_modification_details instead.',
  { configuration_id: id.describe('Exact body configuration ID from list_configurations.data[].id; not the generation ID.'), ...page },
  modRow, args => callApi('/modifications', { ...args, sort_by: 'id' }))
register('get_modification_details', 'Modification details',
  'Return one selected modification with available technical specifications, original specification codes and equipment flags. Use after list_modifications when asked for power, dimensions, transmission or options, not for listing or comparing all trims. Unknown or inaccessible IDs return data:null and meta.count:0; absent fields are not inferred. ' + access,
  { modification_id: id.describe('Exact modification ID from list_modifications.data[].id, often a composite identifier; preserve it verbatim.') },
  detailOutput, ({ modification_id }) => callApi(`/modifications/${encodeURIComponent(modification_id)}/details`))

await server.connect(new StdioServerTransport())
