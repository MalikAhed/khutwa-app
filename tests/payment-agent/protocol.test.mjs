import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const entry = fileURLToPath(new URL('../../scripts/payment-agent/main.mjs',import.meta.url));
const require = createRequire(entry);
const {Client} = require('@modelcontextprotocol/sdk/client/index.js');
const {StdioClientTransport} = require('@modelcontextprotocol/sdk/client/stdio.js');

test('stdio tools share the scoped HTTPS client and refuse unsafe request settings',async t=>{
  const token = 'disposable-test-key';
  const preload = `
    globalThis.fetch = async (url, options) => {
      if (url.origin !== 'https://fixture.invalid' || options.redirect !== 'error' ||
        options.headers.Authorization !== 'Bearer disposable-test-key') throw Error('Invalid request settings');
      if (url.pathname.endsWith('/verify')) {
        const body = JSON.parse(options.body);
        if (options.method !== 'POST' || body.duration !== 'year' || body.amountMinor !== 1500 ||
          body.provider !== 'bank' || body.reference !== 'FIX-1') throw Error('Invalid transfer');
        return Response.json({status:'verified',grantId:'test-grant'});
      }
      return new Response('disposable-test-key', {status:409});
    };
  `;
  async function connect(origin) {
    const client = new Client({name:'test',version:'1'});
    const transport = new StdioClientTransport({
      command:process.execPath, args:['--import','data:text/javascript,'+encodeURIComponent(preload),entry,'mcp'],
      env:{KHUTWA_PAYMENT_ORIGIN:origin,KHUTWA_PAYMENT_AGENT_TOKEN:token},
    });
    await client.connect(transport);
    t.after(()=>client.close());
    return client;
  }
  const client = await connect('https://fixture.invalid');
  assert.deepEqual((await client.listTools()).tools.map(tool=>tool.name).sort(),[
    'get_order','get_receipt','get_statements','list_orders','prepare_statements','record_payout','verify_payment',
  ]);
  const result = await client.callTool({name:'verify_payment',arguments:{key:'KW-000123',provider:'bank',amountMinor:1500,reference:'FIX-1'}});
  assert.equal(JSON.parse(result.content[0].text).grantId,'test-grant');
  const conflict = await client.callTool({name:'get_order',arguments:{key:'KW-000123'}});
  assert.equal(conflict.isError,true);
  assert.match(conflict.content[0].text,/409/);
  assert.ok(!conflict.content[0].text.includes(token));
  const insecure = await connect('http://fixture.invalid');
  const denied = await insecure.callTool({name:'list_orders',arguments:{}});
  assert.equal(denied.isError,true);
  assert.match(denied.content[0].text,/HTTPS origin/);
});
