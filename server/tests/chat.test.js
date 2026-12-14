const request = require('supertest');
const { io: ioClient } = require('socket.io-client');
const { app, server } = require('../src/server');
const Thread = require('../src/models/Thread');
const Message = require('../src/models/Message');
const Listing = require('../src/models/Listing');
const User = require('../src/models/User');
const { createUser, createListing, createThread, auth } = require('./helpers/factory');

describe('starting a conversation', () => {
  it('creates one thread per buyer and listing', async () => {
    const { user: seller } = await createUser();
    const { user: buyer, token } = await createUser();
    const listing = await createListing(seller);

    const first = await request(app).post('/api/threads').set(auth(token)).send({ listingId: listing._id });
    expect(first.status).toBe(201);
    const ids = first.body.data.thread.participants.map((p) => p._id).sort();
    expect(ids).toEqual([String(buyer._id), String(seller._id)].sort());

    const second = await request(app).post('/api/threads').set(auth(token)).send({ listingId: listing._id });
    expect(second.status).toBe(200);
    expect(second.body.data.thread._id).toBe(first.body.data.thread._id);
    expect(await Thread.countDocuments()).toBe(1);
  });

  it("won't let a seller message themselves", async () => {
    const { user: seller, token } = await createUser();
    const listing = await createListing(seller);
    const res = await request(app).post('/api/threads').set(auth(token)).send({ listingId: listing._id });
    expect(res.status).toBe(400);
  });

  it('requires login', async () => {
    expect((await request(app).get('/api/threads')).status).toBe(401);
  });
});

describe('thread permissions', () => {
  let seller, buyer, buyerToken, sellerToken, outsiderToken, thread;

  beforeEach(async () => {
    ({ user: seller, token: sellerToken } = await createUser());
    ({ user: buyer, token: buyerToken } = await createUser());
    ({ token: outsiderToken } = await createUser());
    const listing = await createListing(seller);
    thread = await createThread(listing, buyer);
  });

  const send = (token, body = 'Is this still available?') =>
    request(app).post(`/api/threads/${thread._id}/messages`).set(auth(token)).send({ body });

  it('lets participants send and read messages', async () => {
    expect((await send(buyerToken)).status).toBe(201);
    expect((await send(sellerToken, 'Yes it is')).status).toBe(201);

    const res = await request(app).get(`/api/threads/${thread._id}/messages`).set(auth(buyerToken));
    expect(res.status).toBe(200);
    expect(res.body.data.messages.map((m) => m.body)).toEqual(['Is this still available?', 'Yes it is']);
  });

  it('keeps outsiders from reading or writing', async () => {
    await send(buyerToken);
    const read  = await request(app).get(`/api/threads/${thread._id}/messages`).set(auth(outsiderToken));
    const write = await send(outsiderToken, 'let me in');

    expect(read.status).toBe(403);
    expect(read.body.data).toBeUndefined();
    expect(write.status).toBe(403);
    expect(await Message.countDocuments()).toBe(1);
  });

  it('keeps outsiders from blocking, deleting, or proposing meetups', async () => {
    const base = `/api/threads/${thread._id}`;
    const calls = [
      request(app).patch(`${base}/block`).set(auth(outsiderToken)),
      request(app).patch(`${base}/delete`).set(auth(outsiderToken)),
      request(app).patch(`${base}/meetup`).set(auth(outsiderToken)).send({ address: 'Student Union' }),
      request(app).patch(`${base}/meetup/respond`).set(auth(outsiderToken)).send({ action: 'cancel' }),
      request(app).patch(`${base}/meetup/complete`).set(auth(outsiderToken)),
      request(app).post(`${base}/rate`).set(auth(outsiderToken)).send({ score: 1 }),
    ];
    for (const res of await Promise.all(calls)) expect(res.status).toBe(403);
  });

  it('only lists threads the user is in', async () => {
    const outsider = await request(app).get('/api/threads').set(auth(outsiderToken));
    const mine     = await request(app).get('/api/threads').set(auth(buyerToken));
    expect(outsider.body.data.threads).toHaveLength(0);
    expect(mine.body.data.threads).toHaveLength(1);
  });

  it('counts unread messages and clears them on read', async () => {
    await send(buyerToken);
    await send(buyerToken, 'Hello?');

    const before = await request(app).get('/api/threads/unread-count').set(auth(sellerToken));
    expect(before.body.data.unreadCount).toBe(2);

    await request(app).get(`/api/threads/${thread._id}/messages`).set(auth(sellerToken));
    const after = await request(app).get('/api/threads/unread-count').set(auth(sellerToken));
    expect(after.body.data.unreadCount).toBe(0);
  });

  it('stops all new messages once either side blocks', async () => {
    const block = await request(app).patch(`/api/threads/${thread._id}/block`).set(auth(sellerToken));
    expect(block.body.data.blocked).toBe(true);
    expect((await send(buyerToken)).status).toBe(403);
  });

  it('hides a deleted thread for one side and removes it when both delete', async () => {
    await send(buyerToken);
    await request(app).patch(`/api/threads/${thread._id}/delete`).set(auth(buyerToken));
    expect((await request(app).get('/api/threads').set(auth(buyerToken))).body.data.threads).toHaveLength(0);
    expect((await request(app).get('/api/threads').set(auth(sellerToken))).body.data.threads).toHaveLength(1);

    await request(app).patch(`/api/threads/${thread._id}/delete`).set(auth(sellerToken));
    expect(await Thread.exists({ _id: thread._id })).toBeFalsy();
    expect(await Message.countDocuments()).toBe(0);
  });

  it('rejects empty messages', async () => {
    expect((await send(buyerToken, '   ')).status).toBe(400);
  });
});

describe('meetup and rating flow', () => {
  it('goes from proposal to sold to a single rating per side', async () => {
    const { user: seller, token: sellerToken } = await createUser();
    const { user: buyer, token: buyerToken } = await createUser();
    const listing = await createListing(seller);
    const thread = await createThread(listing, buyer);
    const base = `/api/threads/${thread._id}`;

    // Can't rate before the exchange happens
    expect((await request(app).post(`${base}/rate`).set(auth(buyerToken)).send({ score: 5 })).status).toBe(400);

    await request(app).patch(`${base}/meetup`).set(auth(buyerToken)).send({ address: 'John C. Hitt Library' });

    // The proposer can't confirm their own proposal
    const selfConfirm = await request(app).patch(`${base}/meetup/respond`).set(auth(buyerToken)).send({ action: 'confirm' });
    expect(selfConfirm.status).toBe(400);

    await request(app).patch(`${base}/meetup/respond`).set(auth(sellerToken)).send({ action: 'confirm' });
    expect((await Listing.findById(listing._id)).status).toBe('pending');

    await request(app).patch(`${base}/meetup/complete`).set(auth(buyerToken));
    expect((await Listing.findById(listing._id)).status).toBe('pending'); // waiting on seller
    await request(app).patch(`${base}/meetup/complete`).set(auth(sellerToken));
    expect((await Listing.findById(listing._id)).status).toBe('offMarket');

    const rate = await request(app).post(`${base}/rate`).set(auth(buyerToken)).send({ score: 4, feedback: 'Smooth' });
    expect(rate.status).toBe(201);
    const again = await request(app).post(`${base}/rate`).set(auth(buyerToken)).send({ score: 1 });
    expect(again.status).toBe(409);

    const rated = await User.findById(seller._id);
    expect(rated.ratingCount).toBe(1);
    expect(rated.ratingAvg).toBe(4);
  });
});

describe('real-time messages (Socket.io)', () => {
  let port;
  const sockets = [];

  beforeAll((done) => {
    server.listen(0, () => {
      port = server.address().port;
      done();
    });
  });

  afterEach(() => {
    while (sockets.length) sockets.pop().disconnect();
  });

  afterAll((done) => {
    server.close(done);
  });

  // Sends both the token and the userId, so this works with today's
  // handshake (userId) and with the token-based one from the security PR.
  const connect = (authPayload) =>
    new Promise((resolve, reject) => {
      const socket = ioClient(`http://localhost:${port}`, {
        auth: authPayload,
        transports: ['websocket'],
        forceNew: true,
        reconnection: false,
      });
      sockets.push(socket);
      socket.on('connect', () => resolve(socket));
      socket.on('connect_error', reject);
    });

  // Resolves with the event payload, or null if it doesn't arrive in time
  const nextEvent = (socket, event, ms = 1500) =>
    new Promise((resolve) => {
      const timer = setTimeout(() => resolve(null), ms);
      socket.once(event, (payload) => {
        clearTimeout(timer);
        resolve(payload);
      });
    });

  it('delivers a new message to the recipient', async () => {
    const { user: seller, token: sellerToken } = await createUser();
    const { user: buyer, token: buyerToken } = await createUser();
    const thread = await createThread(await createListing(seller), buyer);

    const sellerSocket = await connect({ token: sellerToken, userId: String(seller._id) });
    const received = nextEvent(sellerSocket, 'newMessage');

    await request(app)
      .post(`/api/threads/${thread._id}/messages`)
      .set(auth(buyerToken))
      .send({ body: 'Still for sale?' });

    const payload = await received;
    expect(payload).not.toBeNull();
    expect(payload.message.body).toBe('Still for sale?');
  });

  // Known bug, being fixed in the server security PR: the server trusts the
  // userId a client claims in the handshake, so anyone can listen to anyone's
  // messages. Enable once that PR merges.
  it.skip("won't deliver someone else's messages to a client that only claims their userId", async () => {
    const { user: seller } = await createUser();
    const { user: buyer, token: buyerToken } = await createUser();
    const thread = await createThread(await createListing(seller), buyer);

    let spy;
    try {
      spy = await connect({ userId: String(seller._id) }); // no token
    } catch {
      return; // refusing the connection outright is also a pass
    }
    const received = nextEvent(spy, 'newMessage', 800);

    await request(app)
      .post(`/api/threads/${thread._id}/messages`)
      .set(auth(buyerToken))
      .send({ body: 'private' });

    expect(await received).toBeNull();
  });
});
