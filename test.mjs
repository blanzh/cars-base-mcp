import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { fileURLToPath } from 'node:url'

async function connect(key) {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [fileURLToPath(new URL('./server.mjs', import.meta.url))],
    env: { ...process.env, CARS_BASE_TOKEN: key },
    stderr: 'pipe'
  })
  const client = new Client({ name: 'cars-base-test', version: '1.0.0' })
  await client.connect(transport)
  return client
}
async function call(client, name, args = {}) {
  const res = await client.callTool({ name, arguments: args })
  assert.ok(!res.isError, JSON.stringify(res))
  const data = JSON.parse(res.content[0].text)
  assert.deepEqual(res.structuredContent, data)
  return data
}
test('MCP initialization, status and bounded demo catalogue traversal', { timeout: 90000 }, async () => {
  const client = await connect('test')
  try {
    const list = await client.listTools()
    assert.equal(list.tools.length, 7)
    assert.ok(list.tools.every(t => t.outputSchema?.type === 'object'))
    assert.ok(list.tools.every(t => t.annotations?.readOnlyHint === true && t.annotations?.destructiveHint === false))
    assert.ok(list.tools.every(t => Object.values(t.inputSchema.properties ?? {}).every(p => p.description)))
    assert.ok(list.tools.every(t => !Object.hasOwn(t.inputSchema.properties ?? {}, 'token')))
    const status = await call(client, 'catalog_status')
    assert.ok(status.counts.modifications > 0)
    const marks = await call(client, 'list_marks', { pageSize: 5 })
    assert.equal(marks.data.length, 5)
    assert.equal(marks.meta.demoMode, true)
    assert.equal(marks.meta.total, 50)
    const secondPage = await call(client, 'list_marks', { page: 2, pageSize: 5 })
    assert.equal(secondPage.meta.page, 2)
    assert.ok(secondPage.data.every(row => !marks.data.some(first => row.id === first.id)))
    const mark = marks.data[0].id
    const models = await call(client, 'list_models', { mark_id: mark, pageSize: 5 })
    assert.ok(models.data.length)
    const generations = await call(client, 'list_generations', { model_id: models.data[0].id, pageSize: 5 })
    assert.ok(generations.data.length)
    const configurations = await call(client, 'list_configurations', { generation_id: generations.data[0].id, pageSize: 5 })
    assert.ok(configurations.data.length)
    const mods = await call(client, 'list_modifications', { configuration_id: configurations.data[0].id, pageSize: 5 })
    assert.ok(mods.data.length)
    const detail = await call(client, 'get_modification_details', { modification_id: mods.data[0].id })
    assert.equal(detail.data.id, mods.data[0].id)
    const unknown = await call(client, 'get_modification_details', { modification_id: 'NONEXISTENT-MCP' })
    assert.equal(unknown.data, null)
    assert.equal(unknown.meta.count, 0)
    const empty = await call(client, 'list_models', { mark_id: 'NONEXISTENT-MCP' })
    assert.deepEqual(empty.data, [])
    assert.equal(empty.meta.total, 0)
    const invalid = await client.callTool({ name: 'list_marks', arguments: { pageSize: 1000 } })
    assert.equal(invalid.isError, true)
  } finally { await client.close() }
})
test('invalid key is rejected without echoing the key', { timeout: 30000 }, async () => {
  const key = 'invalid-cars-base-mcp-test-key'
  const client = await connect(key)
  try {
    const res = await client.callTool({ name: 'list_marks', arguments: {} })
    assert.equal(res.isError, true)
    assert.ok(!JSON.stringify(res).includes(key))
  } finally { await client.close() }
})

test('details with an explicitly null optional group name remain readable', { timeout: 30000 }, async () => {
  const client = await connect('test')
  try {
    // This demo record has historically returned group_name: null.
    const detail = await call(client, 'get_modification_details', {
      modification_id: '24990684__20391264'
    })
    assert.equal(detail.data.id, '24990684__20391264')
    assert.equal(detail.data.model_id, 'ABARTH_695')
    assert.ok(detail.data.group_name == null || typeof detail.data.group_name === 'string')
  } finally { await client.close() }
})
