/**
 * A client that sends its images and then hangs up before the request ends
 * must not leave them in Cloudinary. Runs the real multer and storage engine;
 * only the Cloudinary SDK calls are faked.
 */
jest.unmock('../src/config/cloudinary');

const http = require('http');
const { Writable } = require('stream');
const { app } = require('../src/server');
const { cloudinary } = require('../src/config/cloudinary');
const { createUser, auth } = require('./helpers/factory');

const ID = 'knightmarket/listings/hangup';
const BOUNDARY = 'hangup';

it('deletes images already stored when the client hangs up mid-request', async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
  let stored;
  const uploaded = new Promise((resolve) => { stored = resolve; });
  jest.spyOn(cloudinary.uploader, 'upload_stream').mockImplementation((_opts, cb) => new Writable({
    write: (_chunk, _enc, next) => next(),
    final(done) {
      done();
      cb(undefined, { secure_url: `https://res.cloudinary.com/demo/image/upload/v1/${ID}.jpg`, public_id: ID, bytes: 3 });
      stored();
    },
  }));
  const destroy = jest.spyOn(cloudinary.uploader, 'destroy').mockImplementation((_id, _opts, cb) => {
    if (typeof cb === 'function') cb(undefined, { result: 'ok' });
    return Promise.resolve({ result: 'ok' });
  });

  const { token } = await createUser();
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  try {
    const req = http.request({
      port: server.address().port,
      method: 'POST',
      path: '/api/listings',
      headers: { ...auth(token), 'Content-Type': `multipart/form-data; boundary=${BOUNDARY}` },
    });
    req.on('error', () => {}); // the hang-up is ours
    // One complete image part, then the start of a text field that never finishes
    req.write(`--${BOUNDARY}\r\nContent-Disposition: form-data; name="images"; filename="a.jpg"\r\n`
      + `Content-Type: image/jpeg\r\n\r\nabc\r\n--${BOUNDARY}\r\nContent-Disposition: form-data; name="title"\r\n\r\nDesk`);
    await uploaded;
    req.destroy();

    const deadline = Date.now() + 1000;
    while (!destroy.mock.calls.some(([id]) => id === ID) && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(destroy.mock.calls.map(([id]) => id)).toContain(ID);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
