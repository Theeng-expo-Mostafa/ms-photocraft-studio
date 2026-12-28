import express from 'express';
import assert from 'node:assert/strict';
import http from 'node:http';
import { it } from 'node:test';
import { writeChatResponse } from '../server/chatResponse.js';

it('keeps a slow Rust-style client alive with JSON whitespace and final payload', async () => {
  const app = express();
  app.get('/test', (_req,res) => writeChatResponse(res, async () => {
    await new Promise(r => setTimeout(r, 2500));
    return { ok: true, reply: '128x128' };
  }, 250));
  const server=app.listen(0,'127.0.0.1');
  try {
    await new Promise<void>(r=>server.once('listening',r));
    const port=(server.address() as {port:number}).port;
    const chunks: Buffer[]=[];
    await new Promise<void>((resolve,reject)=>{
      const request=http.get({host:'127.0.0.1',port,path:'/test'},res=>{
        assert.equal(res.headers['transfer-encoding'],'chunked');
        res.on('data',b=>chunks.push(b));
        res.on('end',resolve);res.on('error',reject);
      });
      request.setTimeout(1200,()=>request.destroy(new Error('native-style read timeout')));
      request.on('error',reject);
    });
    assert.ok(chunks.length>1);
    assert.equal(JSON.parse(Buffer.concat(chunks).toString()).reply,'128x128');
  } finally { await new Promise<void>(r=>server.close(()=>r())); }
});
