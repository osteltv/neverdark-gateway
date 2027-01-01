'use strict';

// A stand-in for the gateway server, used by the lifecycle tests.
//
// It answers /api/health, stops on the same stdin contract the real server uses
// (a "shutdown" line, or stdin closing) and records its own pid so a test can
// check that nothing was left running.
//
// FAKE_GATEWAY_MODE=crash  exits immediately, to exercise the startup failure path.

const fs = require('node:fs');
const http = require('node:http');

const port = Number(process.env.PORT);
const mode = process.env.FAKE_GATEWAY_MODE || 'serve';

if (process.env.FAKE_GATEWAY_PID_FILE) {
  fs.writeFileSync(process.env.FAKE_GATEWAY_PID_FILE, String(process.pid));
}

if (mode === 'crash') {
  process.stderr.write('fake gateway: refusing to start\n');
  process.exit(3);
}

const server = http.createServer((request, response) => {
  if (request.url === '/api/health') {
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ ok: true, version: 'fake', pid: process.pid, instance: process.env.NDG_DESKTOP_INSTANCE }));
    return;
  }
  response.writeHead(404, { 'content-type': 'application/json' });
  response.end(JSON.stringify({ error: { message: 'not found' } }));
});

server.listen(port, '127.0.0.1', () => {
  process.stdout.write(`fake gateway listening on ${port}\n`);
  // FAKE_GATEWAY_INSTALL=<path> makes the fixture ask the shell to run an
  // installer, exactly as the real gateway does after verifying one.
  if (process.env.FAKE_GATEWAY_INSTALL) {
    process.stderr.write('NDG_UPDATE_INSTALL bogus.exe\n');
    process.once('message', message => {
      if (message.type === 'installer-started' && message.id === 'test-install')
        process.stdout.write('launch confirmed: ' + message.ok + '\\n');
    });
    process.send({ type: 'install-update', id: 'test-install', path: process.env.FAKE_GATEWAY_INSTALL });
  }
});

let stopping = false;
function stop(reason) {
  if (stopping) return;
  stopping = true;
  process.stdout.write(`fake gateway stopping (${reason})\n`);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 500).unref();
}

process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  if (chunk.includes('shutdown')) stop('stdin');
});
process.stdin.on('end', () => stop('stdin closed'));
process.stdin.on('error', () => undefined);
process.stdin.resume();
