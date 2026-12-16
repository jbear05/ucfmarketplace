/**
 * Upload behavior that only shows with the real multer and storage engine;
 * only the Cloudinary SDK calls are faked. A client that hangs up before the
 * request ends must not leave images in Cloudinary, nor get them back from its
 * daily budget.
 */
jest.unmock('../src/config/cloudinary');

const http = require('http');
const { Writable } = require('stream');
const request = require('supertest');
const { app } = require('../src/server');
const { cloudinary } = require('../src/config/cloudinary');
const { createUser, auth } = require('./helpers/factory');

const BOUNDARY = 'hangup';
let stored; // public ids Cloudinary has stored
let destroy;
let server;
let answered; // resolves when the server answers the request in flight

const until = async (check) => {
  const deadline = Date.now() + 2000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error('timed out');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};

beforeEach(async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
  stored = [];
  jest.spyOn(cloudinary.uploader, 'upload_stream').mockImplementation((_opts, cb) => new Writable({
    write: (_chunk, _enc, next) => next(),
    final(done) {
      done();
      const id = `knightmarket/listings/hangup${stored.length}`;
      cb(undefined, { secure_url: `https://res.cloudinary.com/demo/image/upload/v1/${id}.jpg`, public_id: id, bytes: 3 });
      stored.push(id);
    },
  }));
  destroy = jest.spyOn(cloudinary.uploader, 'destroy').mockImplementation((_id, _opts, cb) => {
    if (typeof cb === 'function') cb(undefined, { result: 'ok' });
    return Promise.resolve({ result: 'ok' });
  });

  server = http.createServer((req, res) => {
    const end = res.end;
    let finished;
    answered = new Promise((resolve) => { finished = resolve; });
    res.end = function endAndNotify(...args) {
      finished();
      return end.apply(this, args);
    };
    app(req, res);
  });
  await new Promise((resolve) => server.listen(0, resolve));
});

afterEach(() => {
  server.closeAllConnections();
  server.close();
});

// Sends `images` complete image parts and the start of a text field that never
// finishes, hangs up once Cloudinary has stored them, and waits for the answer
const hangUp = async (token, images) => {
  const before = stored.length;
  const req = http.request({
    port: server.address().port,
    method: 'POST',
    path: '/api/listings',
    headers: { ...auth(token), 'Content-Type': `multipart/form-data; boundary=${BOUNDARY}` },
  });
  req.on('error', () => {}); // the hang-up is ours
  const image = `--${BOUNDARY}\r\nContent-Disposition: form-data; name="images"; filename="a.jpg"\r\n`
    + 'Content-Type: image/jpeg\r\n\r\nabc\r\n';
  req.write(`${image.repeat(images)}--${BOUNDARY}\r\nContent-Disposition: form-data; name="title"\r\n\r\nDesk`);
  await until(() => stored.length === before + images);
  req.destroy();
  await answered;
};

it('deletes images already stored when the client hangs up mid-request', async () => {
  const { token } = await createUser();
  await hangUp(token, 1);
  await until(() => destroy.mock.calls.length > 0);
  expect(destroy.mock.calls.map(([id]) => id)).toContain(stored[0]);
});

it('keeps the images of a hung request counted against the daily budget', async () => {
  const { token } = await createUser();
  for (let i = 0; i < 10; i++) await hangUp(token, 10);
  const res = await request(app).post('/api/listings').set(auth(token)).field('title', 'One more');
  expect(res.status).toBe(429);
});

it('keeps the whole reservation of a request whose body never fully arrived', async () => {
  // Uploads still in flight at the hang-up can finish, and be deleted, before
  // the answer, so what is left in req.files undercounts what was uploaded
  const { token } = await createUser();
  for (let i = 0; i < 10; i++) await hangUp(token, 1);
  const res = await request(app).post('/api/listings').set(auth(token)).field('title', 'One more');
  expect(res.status).toBe(429);
});

it('rejects bracketed field names before req.body is built', async () => {
  // `title[99999999]` would otherwise become an array that long, and the
  // validators would block the server walking it
  const { token } = await createUser();
  const res = await request(app).post('/api/listings').set(auth(token)).field('title[1000000]', 'Desk');
  expect(res.status).toBe(400);
  expect(res.body.message).toMatch(/^Upload rejected/);
});
