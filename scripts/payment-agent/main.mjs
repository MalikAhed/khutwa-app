import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

const orders = '/api/owner/payment-requests';
const statements = '/api/owner/teachers/statements';
const key = z.string().regex(/^(?:KW-\d{6,16}|[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})$/i);
const reference = z.string().trim().min(1).max(120);
const positiveInteger = z.number().int().positive();
const month = z.string().regex(/^20\d\d-(?:0[1-9]|1[0-2])$/);
const query = args => new URLSearchParams(Object.entries(args).map(([k,v]) => [k,String(v)])).toString();

async function request(path, body) {
  const origin = new URL(process.env.KHUTWA_PAYMENT_ORIGIN || 'https://khutwaa.pages.dev');
  if (origin.protocol !== 'https:' || origin.href !== origin.origin + '/') throw Error('Configure an HTTPS origin without credentials, path, query or fragment.');
  const token = process.env.KHUTWA_PAYMENT_AGENT_TOKEN;
  if (!token || /\s/.test(token)) throw Error('Configure KHUTWA_PAYMENT_AGENT_TOKEN with the issued payment agent key.');
  const response = await fetch(new URL(path,origin), {
    method:body ? 'POST' : 'GET', redirect:'error', signal:AbortSignal.timeout(30000),
    headers:{Authorization:'Bearer '+token, 'Content-Type':'application/json'},
    body:JSON.stringify(body),
  });
  if (!response.ok) {
    const guidance = {401:'Check the configured key.',403:'Check key permissions.',404:'No matching record.',409:'Review the current record before retrying.',422:'Check the supplied fields and amount.'};
    throw Error('Payment service HTTP '+response.status+'. '+(guidance[response.status] || 'Read the current order or statement before retrying.'));
  }
  const data = await response.text();
  if (data.includes(token)) throw Error('The service returned unexpected credential data.');
  return JSON.parse(data);
}

const operations = {
  list_orders: {
    description:'List pending orders or verified receipts. Use nextCursor to continue.',
    schema:{status:z.enum(['pending','verified']).optional(),cursor:z.string().max(512).optional(),limit:positiveInteger.max(100).optional()},
    run:args => request(orders+'?'+query(args)),
  },
  get_order: {
    description:'Read an order by WhatsApp order code or request UUID.',
    schema:{key}, run:({key}) => request(orders+'/'+key),
  },
  get_receipt: {
    description:'Read the saved receipt for a verified order by WhatsApp order code or request UUID.',
    schema:{key}, async run({key}) {
      const order = await request(orders+'/'+key);
      if (order.status !== 'verified') throw Error('Payment is pending. No verified receipt is available.');
      return order;
    },
  },
  verify_payment: {
    description:'Record an owner-confirmed incoming transfer and grant annual access. Supply the actual provider, amount in agorot and transfer reference. Student messages identify orders only.',
    schema:{key,provider:z.enum(['bank','palpay','jawwal-pay']),amountMinor:positiveInteger.max(100000000),reference:reference.max(128),differenceReason:z.string().trim().min(1).max(500).optional()},
    run:({key,...fields}) => request(orders+'/'+key+'/verify',{...fields,duration:'year'}),
  },
  get_statements: {
    description:'Read the monthly teacher statement preview or prepared statement and payout status.',
    schema:{month}, run:args => request(statements+'?'+query(args)),
  },
  prepare_statements: {
    description:'Prepare teacher statements for a completed calendar month in Palestine.',
    schema:{month}, run:args => request(statements,args),
  },
  record_payout: {
    description:'Record a completed external teacher transfer against its prepared monthly statement. Supply the transferred amount in agorot, reference and reviewed statement throughSaleId.',
    schema:{month,teacherId:positiveInteger,throughSaleId:positiveInteger,amountMinor:positiveInteger,reference},
    run:({teacherId,...fields}) => request('/api/owner/teachers/'+teacherId+'/payouts',{...fields,reviewedBalance:true}),
  },
};

function safeError(error) {
  if (error instanceof z.ZodError) return 'Invalid fields: '+error.issues.map(issue=>issue.path.join('.') || 'arguments').join(', ');
  if (error instanceof SyntaxError) return 'Expected valid JSON.';
  return error.message;
}

async function start() {
  const [command,input,...extra] = process.argv.slice(2);
  if (!command || command === '--help') {
    console.log('node scripts/payment-agent/main.mjs <command> <JSON object>\nCommands: '+Object.keys(operations).join(', ')+', mcp');
    return;
  }
  if (command === 'mcp' && input === undefined) {
    const server = new McpServer({name:'khutwa-payments',version:'1.0.0'});
    for (const [name,operation] of Object.entries(operations)) {
      server.registerTool(name,{description:operation.description,inputSchema:z.strictObject(operation.schema)},async args=>{
        try { return {content:[{type:'text',text:JSON.stringify(await operation.run(args))}]}; }
        catch (error) { return {isError:true,content:[{type:'text',text:safeError(error)}]}; }
      });
    }
    await server.connect(new StdioServerTransport());
    return;
  }
  if (!Object.hasOwn(operations,command) || extra.length) throw Error('Use --help to list commands.');
  const operation = operations[command];
  const args = z.strictObject(operation.schema).parse(JSON.parse(input || '{}'));
  console.log(JSON.stringify(await operation.run(args),null,2));
}

start().catch(error=>{ console.error(safeError(error)); process.exitCode=1; });
