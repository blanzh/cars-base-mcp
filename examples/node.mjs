import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

const server = fileURLToPath(new URL('../server.mjs', import.meta.url))
const [makeName = 'Abarth', modelName = '695'] = process.argv.slice(2)
const token = process.env.CARS_BASE_TOKEN?.trim() || 'test'
const transport = new StdioClientTransport({
  command: process.execPath,
  args: [server],
  env: { CARS_BASE_TOKEN: token }
})
const client = new Client({ name: 'cars-base-integration-example', version: '1.0.0' })
const pageSize = 25

async function call(name, args = {}) {
  const result = await client.callTool({ name, arguments: args })
  if (result.isError) {
    throw new Error(name + ': ' + (result.content.find(item => item.type === 'text')?.text || 'request failed'))
  }
  return result.structuredContent ?? JSON.parse(result.content[0].text)
}

const matches = (row, value) =>
  [row.id, row.name, row.cyrillic_name].some(
    field => String(field ?? '').toLowerCase() === value.trim().toLowerCase()
  )

// Bounded search, not a catalogue export. Use only the IDs actually returned.
async function find(name, args, value) {
  for (let page = 1; page <= 10; page++) {
    const { data, meta } = await call(name, { ...args, page, pageSize })
    const row = data.find(candidate => matches(candidate, value))
    if (row) return row
    if (!meta.count || page * pageSize >= meta.total) break
  }
  throw new Error('Not found in the accessible catalogue (search limited to 10 pages): ' + value)
}

async function first(name, args) {
  const { data } = await call(name, { ...args, page: 1, pageSize: 1 })
  if (!data.length) throw new Error('No accessible records for ' + name)
  return data[0]
}

try {
  await client.connect(transport)
  const { last_update } = await call('catalog_status')
  const make = await find('list_marks', {}, makeName)
  const model = await find('list_models', { mark_id: String(make.id) }, modelName)
  // Deliberately select the first available variant for this example.
  // Real applications should let the user choose the generation, body and trim.
  const generation = await first('list_generations', { model_id: String(model.id) })
  const body = await first('list_configurations', { generation_id: String(generation.id) })
  const trim = await first('list_modifications', { configuration_id: String(body.id) })
  const { data: details } = await call('get_modification_details', {
    modification_id: String(trim.id)
  })
  if (!details) throw new Error('No accessible details for this modification')
  console.log(JSON.stringify({
    catalogUpdatedAt: last_update,
    make: { id: make.id, name: make.name },
    model: { id: model.id, name: model.name },
    generation: { id: generation.id, name: generation.name, yearFrom: generation.year_from, yearTo: generation.year_to },
    body: { id: body.id, name: body.name, bodyType: body.body_type },
    modification: { id: trim.id, name: trim.name },
    specifications: details.specifications ?? null,
    options: details.options ?? null
  }, null, 2))
} catch (error) {
  // The adapter sanitizes upstream errors; redact the key defensively here as well.
  const message = error instanceof Error ? error.message : 'MCP request failed'
  console.error(token === 'test' ? message : message.replaceAll(token, '[redacted]'))
  process.exitCode = 1
} finally {
  await client.close()
}
